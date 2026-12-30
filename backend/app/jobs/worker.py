"""Background job runner — a simple threaded worker over a jobs table.

Deliberately avoids Celery/RQ (overkill for a local single-user tool). Regular
jobs use threads; CPU-heavy audio analysis uses a spawned process.
"""
from __future__ import annotations

import json
import logging
import os
import tempfile
from contextlib import contextmanager, suppress
from contextvars import copy_context
import multiprocessing as mp
import multiprocessing.connection as mp_connection
import threading
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Optional

from sqlalchemy.engine import Engine
from sqlmodel import Session, select

from ..config import get_settings
from ..db import get_engine
from ..runtime_profile import RuntimeProfile, get_runtime_profile
from ..services.dataset_access import maintenance_coordinator
from ..models import Job
from ..services import artist_intelligence, duplicate_detector, fingerprint, scanner
from ..services.artist_catalog import rebuild_artist_profiles

logger = logging.getLogger(__name__)
_ANALYSIS_LOCK = threading.Lock()
_analysis_process: mp.Process | None = None
_analysis_job_id: int | None = None
_analysis_engine: Engine | None = None
_analysis_reservation = None
_analysis_plan_path: str | None = None
_scan_analysis_process: mp.Process | None = None
# The running scan «Διακοπή» can stop: its job, its stop flag (read by the walk), and the plan file of its
# new-track analysis child while that runs. All under _ANALYSIS_LOCK.
_scan_job: tuple[str, int] | None = None
_scan_stop = threading.Event()
_scan_plan_path: str | None = None
# How long a stopped analysis may finish the tracks it is on before its child is terminated.
STOP_GRACE_S = 20.0

# A dispatch lock closes the idle-check -> create -> start race. Ownership is
# local to the API process; uvicorn reload terminates that process and its
# daemon workers. No persisted heartbeat or daemon queue is required.
submission_lock = threading.RLock()
_active_threads: dict[tuple[str, int], threading.Thread] = {}
_starting_jobs: dict[tuple[str, int], float] = {}
_START_GRACE_SECONDS = 30


def _job_key(job_id: int) -> tuple[str, int]:
    return str(get_engine().url), job_id


def create_job(session: Session, kind: str) -> Job:
    if kind != "names":
        from ..services import names_store

        names_store.yield_to(kind)  # a scan or analysis stops a running names run; it is never refused by one
    with submission_lock:
        job = Job(kind=kind, status="pending")
        session.add(job)
        session.commit()
        session.refresh(job)
        _starting_jobs[_job_key(job.id)] = time.monotonic()
        return job


def active_job_ids() -> set[int]:
    with submission_lock:
        database = str(get_engine().url)
        owned = {job_id for (source, job_id), thread in _active_threads.items()
                 if source == database and thread.is_alive()}
        now = time.monotonic()
        for key, started in list(_starting_jobs.items()):
            if now - started > _START_GRACE_SECONDS:
                _starting_jobs.pop(key, None)
            elif key[0] == database:
                owned.add(key[1])
        analysis = active_analyze_job_id()
        if analysis is not None:
            owned.add(analysis)
        return owned


def recover_orphan_jobs(session: Session) -> int:
    """Make interrupted jobs terminal without invalidating owned live work."""
    with submission_lock:
        owned = active_job_ids()
        jobs = session.exec(select(Job).where(Job.status.in_(("pending", "running")))).all()
        recovered = 0
        for job in jobs:
            if job.id in owned:
                continue
            job.status = "error"
            job.error = "Η εργασία διακόπηκε. Δοκίμασε ξανά· όσα αποθηκεύτηκαν διατηρούνται."
            job.updated_at = datetime.now(UTC)
            session.add(job)
            recovered += 1
        if recovered:
            session.commit()
        return recovered


def _worker_failed(job_id: int, error: str, *, engine: Engine) -> None:
    with Session(engine) as session:
        job = session.get(Job, job_id)
        if job is not None and job.status in {"pending", "running"}:
            _finish(session, job, "error", error=error)


def _start_thread(target, args: tuple) -> None:
    job_id = args[0]
    engine = get_engine()
    key = str(engine.url), job_id

    reservation = maintenance_coordinator.start_operation(f"job:{job_id}")
    context = copy_context()

    def run():
        try:
            target(*args)
        except Exception as exc:
            logger.exception("background_job_failed job_id=%s", job_id)
            _worker_failed(job_id, str(exc), engine=engine)
        finally:
            # Unexpected returns must also be terminal. Unregister only after
            # recording completion so a concurrent idle check sees owned work.
            try:
                _worker_failed(job_id, "Η εργασία σταμάτησε πριν ολοκληρωθεί. Δοκίμασε ξανά.", engine=engine)
            finally:
                with submission_lock:
                    _active_threads.pop(key, None)

    def run_reserved():
        with reservation:
            run()

    with submission_lock:
        _starting_jobs.pop(key, None)
        try:
            thread = threading.Thread(target=lambda: context.run(run_reserved), daemon=True)
            _active_threads[key] = thread
            thread.start()
        except Exception as exc:
            reservation.close()
            _active_threads.pop(key, None)
            _worker_failed(job_id, str(exc), engine=engine)
            raise


def _queue_names(cause: str) -> None:
    """«Καθαρά ονόματα»: a finished scan or analysis only asks for a names run (nothing while the switch is
    off). The job that calls this is already finished; a failure to queue must never fail it."""
    try:
        from ..services import names_store

        names_store.request_run(cause)
    except Exception:  # noqa: BLE001
        logger.exception("names_queue_failed cause=%s", cause)


def _run_names(job_id: int, cause: str, cancelled) -> None:
    from ..services import names_store

    names_store.run_job(job_id, cause, cancelled)


def start_names(job_id: int, cause: str, cancelled) -> None:
    """«Καθαρά ονόματα»: run one names job (created by names_store's queue through create_job) in its thread."""
    _start_thread(_run_names, (job_id, cause, cancelled))


def _finish(session: Session, job: Job, status: str, message: str = "", error: str = "") -> None:
    job.status = status
    job.message = message or None
    job.error = error or None
    job.updated_at = datetime.now(UTC)
    session.add(job)
    session.commit()


def _lower_priority() -> None:
    """Best effort: keep deck playback ahead of DSP; ffmpeg children inherit it."""
    if os.name == "nt":
        import ctypes
        from ctypes import wintypes
        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel32.GetCurrentProcess.restype = wintypes.HANDLE
        kernel32.SetPriorityClass.argtypes = (wintypes.HANDLE, wintypes.DWORD)
        kernel32.SetPriorityClass.restype = wintypes.BOOL
        below_normal_priority_class = 0x00004000
        if not kernel32.SetPriorityClass(kernel32.GetCurrentProcess(), below_normal_priority_class):
            logger.warning("analysis_priority_unchanged error=%s", ctypes.get_last_error())
        return
    try:
        os.nice(10)
    except OSError as exc:
        logger.warning("analysis_priority_unchanged error=%s", exc)


def _exit_with_parent(parent) -> None:
    parent.join()
    # The parent owns the dataset lease; never keep writing after it is gone.
    os._exit(1)


def _child_setup() -> None:
    """Prepare a spawned analysis child. A no-op in the API process itself."""
    parent = mp.parent_process()
    if parent is None:
        return
    # POSIX spawn children inherit fd 1, the desktop backend's framed stdout
    # protocol pipe; send any stray child output to stderr instead.
    try:
        os.dup2(2, 1)
    except OSError as exc:  # an invalid fd 2 (Windows) must not kill the child
        logger.warning("analysis_child_stdout_unchanged error=%s", exc)
    threading.Thread(target=_exit_with_parent, args=(parent,), daemon=True,
                     name="analysis-parent").start()
    if get_runtime_profile() is RuntimeProfile.DESKTOP_CORE:
        _lower_priority()


def _analyze_scan_tracks(job_id: int, track_ids: list[int], tempo_range: str = "psy",
                         root_ranges: dict[str, str] | None = None) -> dict:
    """Run local detection in a spawned process, with its own database session."""
    from ..services import audio_analysis
    logger.info("scan_analysis_child stage=audio-import-done job_id=%s", job_id)
    with Session(get_engine()) as session:
        job = session.get(Job, job_id)
        logger.info("scan_analysis_child stage=engine-ready job_id=%s", job_id)
        result = audio_analysis.analyze_all(
            session, track_ids=track_ids, local_only=True, only_unprocessed=True, job=job,
            tempo_range=tempo_range, root_ranges=root_ranges or {},
        )
    logger.info("scan_analysis_child stage=analysis-done job_id=%s", job_id)
    return result


def _fingerprint_scan_tracks(job_id: int, track_ids: list[int]) -> dict:
    """«Fingerprint στα νέα tracks», in the scan's analysis child after the analysis of the same tracks: so at its
    lowered priority, stopped by the scan's stop file, and held back while a deck plays. Nothing without fpcalc."""
    from ..desktop_runtime import child_diagnostics
    from ..services import audio_analysis

    fpcalc = get_settings().fpcalc
    if not fpcalc:
        return {}
    engine = get_engine()

    def wait() -> None:
        child_diagnostics.progress()
        audio_analysis._wait_for_decks(engine, job_id)

    began = time.monotonic() - audio_analysis._held_total
    with Session(engine) as session:
        result = fingerprint.fingerprint_new(session, track_ids, fpcalc, job=session.get(Job, job_id),
                                             stop=audio_analysis.stop_requested, wait=wait)
    return {**result, "fingerprints_seconds": round(time.monotonic() - audio_analysis._held_total - began, 1)} if result else {}


def _fingerprint_note(result: dict) -> str:
    """Job-message part for the fingerprints the scan made for its new tracks (nothing for none)."""
    return f", fingerprints {result['fingerprints']}" if result.get("fingerprints") else ""


def _grid_note(result: dict) -> str:
    """Job-message suffix for the beat grids, track structures, re-analysed keys, loudness, file-quality
    measurements, sound vectors, sound families («Οικογένειες ήχου», their number when the run grouped them) and list
    waveforms («Κυματομορφές λίστας», the strip files the last phase made) a run made, then the files those phases
    could not read (nothing for a zero)."""
    grids, structures, keys = result.get("grids", 0), result.get("structures", 0), result.get("keys", 0)
    loudness, quality, sounds = result.get("loudness", 0), result.get("quality", 0), result.get("sounds", 0)
    families = result.get("families", 0)
    strips = result.get("strips", 0)
    failed = sum(result.get(k, 0) for k in ("grids_failed", "structures_failed", "keys_failed", "loudness_failed",
                                            "quality_failed", "sounds_failed", "families_failed", "strips_failed"))
    return ((f", beatgrids {grids}" if grids else "") + (f", structures {structures}" if structures else "")
            + (f", keys {keys}" if keys else "") + (f", loudness {loudness}" if loudness else "")
            + (f", quality {quality}" if quality else "") + (f", sounds {sounds}" if sounds else "")
            + (f", families {families}" if families else "")
            + (f", waveforms {strips}" if strips else "")
            + (f", phase failures {failed}" if failed else ""))


def _analysis_result(result: dict) -> dict:
    """What the window of results reads from an analysis (`jobs.result`; frontend/src/lib/analysisParts.ts)."""
    return {"parts": result.get("parts", []), "families": result.get("families", 0),
            "unreachable": result.get("unreachable", {}), "unresolved": result.get("unresolved", 0),
            "stopped": bool(result.get("stopped"))}


def _scan_result(stats: dict, analysis: dict, *, mode: str, seconds: float, note: str, failed: list[str]) -> dict:
    """What the same window reads from a scan (frontend/src/lib/scanResult.ts): what the walk found, then what the
    analysis of its new tracks did and their fingerprints. `note`: where a stop caught it, in Greek. `failed`: later
    steps that broke («artists», «analysis»), which never fail the scan itself. A moved file is counted once, as moved:
    the message's counts have it as added and missing too."""
    moved = stats.get("merged_moved", 0)
    asked, made = analysis.get("fingerprints_asked", 0), analysis.get("fingerprints", 0)
    return {
        "scan": {"mode": mode, "scanned": stats.get("scanned", 0), "added": max(0, stats["added"] - moved), "updated": stats["updated"],
                 "unchanged": stats["unchanged"], "missing": stats.get("left_missing", stats["missing"]),
                 "duplicates": stats.get("skipped_duplicates", 0), "moved": moved,
                 "seconds": round(seconds, 1), "warnings": list(stats.get("warnings") or []), "note": note or None,
                 "failed": failed},
        **_analysis_result(analysis), "stopped": bool(note),
        "fingerprints": {"asked": asked, "done": made, "failed": 0 if analysis.get("fingerprints_stopped") else asked - made,
                         "seconds": analysis.get("fingerprints_seconds", 0)} if asked else None,
    }


def write_analysis_plan(plan: dict) -> str:
    """Write the analysis plan (window, folder windows, track ids) for a spawned
    child, keeping its spawn arguments constant-size. The child deletes it."""
    fd, path = tempfile.mkstemp(prefix="cratemind-analysis-", suffix=".json")
    with os.fdopen(fd, "w", encoding="utf-8") as handle:
        json.dump(plan, handle)
    return path


def read_analysis_plan(path: str) -> dict:
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    finally:
        Path(path).unlink(missing_ok=True)


def stop_file(plan_path: str) -> Path:
    """The file whose existence asks the analysis child started with `plan_path` to stop between tracks."""
    return Path(plan_path + ".stop")


def fingerprint_mark(plan_path: str) -> Path:
    """The file the scan's analysis child started with `plan_path` creates as its fingerprint step begins, so a stop
    that terminates the child there still names that step: the job row may show the decks' pause by then."""
    return Path(plan_path + ".fingerprints")


class ScanChildEnded(RuntimeError):
    """The scan's analysis child gave no result. `in_fingerprints`: it had begun its fingerprint step."""

    def __init__(self, message: str, in_fingerprints: bool):
        super().__init__(message)
        self.in_fingerprints = in_fingerprints


def stopped_message(job: Job) -> str:
    # Steps across every phase (first pass, grid, key, LUFS), not tracks: a full run counts about 3 per track.
    return f"Διακόπηκε στο βήμα {job.processed} από {job.total}"


def _send_scan_analysis(connection, job_id: int, plan_path: str) -> None:
    logger.info("scan_analysis_child stage=target-start job_id=%s", job_id)
    _child_setup()
    logger.info("scan_analysis_child stage=setup-done job_id=%s", job_id)
    try:
        plan = read_analysis_plan(plan_path)
        from ..services import audio_analysis

        audio_analysis.stop_on_file(stop_file(plan_path))  # the scan's «Διακοπή» (request_scan_stop)
        track_ids = plan["track_ids"]
        logger.info("scan_analysis_child stage=ids-read job_id=%s tracks=%s", job_id, len(track_ids))
        result = _analyze_scan_tracks(job_id, track_ids, plan["tempo_range"], plan["root_ranges"])
        if plan.get("fingerprint") and not result.get("stopped"):
            logger.info("scan_analysis_child stage=fingerprints job_id=%s", job_id)
            with suppress(OSError):  # without it a stop in this step reads as one in the analysis: words only
                fingerprint_mark(plan_path).touch()
            result = {**result, **_fingerprint_scan_tracks(job_id, track_ids)}
        logger.info("scan_analysis_child stage=sending job_id=%s", job_id)
        connection.send({"result": result})
    except Exception as exc:
        logger.exception("scan_analysis_process_failed job_id=%s", job_id)
        connection.send({"error": str(exc)})
    finally:
        connection.close()


def _child_exited(process) -> RuntimeError:
    process.join(timeout=1)
    logger.error("scan_analysis_child_exited pid=%s exit_code=%s", process.pid, process.exitcode)
    return RuntimeError(f"analysis process exited (exit code {process.exitcode}) before returning results")


def _recv_from_child(receiver, process):
    try:
        return receiver.recv()
    except (EOFError, OSError) as exc:  # Windows reports a broken pipe as OSError
        raise _child_exited(process) from exc


def _receive_from_child(receiver, process, timeout: float | None = None):
    """Return the child's one message, or fail once the child has exited.

    Never block on the pipe alone: on Windows, pickling the sender for a spawned
    child duplicates its write handle into this process until the child
    unpickles it, so a child that dies or stalls before then never yields EOF.
    """
    deadline = None if timeout is None else time.monotonic() + timeout
    while True:
        wait_for = 5.0
        if deadline is not None:
            wait_for = min(wait_for, deadline - time.monotonic())
            if wait_for <= 0:
                raise TimeoutError(f"analysis process {process.pid} sent nothing within {timeout} s")
        ready = mp_connection.wait([receiver, process.sentinel], timeout=wait_for)
        if receiver in ready:
            return _recv_from_child(receiver, process)
        if process.sentinel in ready:
            try:
                pending = receiver.poll()  # the message may have raced the exit
            except (EOFError, OSError):
                pending = False
            if pending:
                return _recv_from_child(receiver, process)
            raise _child_exited(process)


def _analyze_scan_additions(job_id: int, track_ids: list[int], tempo_range: str = "psy",
                            root_ranges: dict[str, str] | None = None, fingerprint: bool = False) -> dict:
    global _scan_analysis_process

    # Keep the spawn payload constant-size: on Windows, start() writes it to a
    # ~4 KB pipe that only the child drains, so a large list could block start()
    # forever if the child dies first. The child reads (and deletes) this file.
    global _scan_plan_path
    plan_path = write_analysis_plan({"tempo_range": tempo_range, "root_ranges": root_ranges or {},
                                    "track_ids": track_ids, "scoped": False, **({"fingerprint": True} if fingerprint else {})})
    context = mp.get_context("spawn")
    receiver, sender = context.Pipe(duplex=False)
    process = context.Process(
        target=_send_scan_analysis, args=(sender, job_id, plan_path), daemon=True,
    )
    try:
        process.start()  # outside _ANALYSIS_LOCK, so shutdown never waits on it
        with _ANALYSIS_LOCK:
            _scan_analysis_process = process
            _scan_plan_path = plan_path
            if _scan_stop.is_set():  # «Διακοπή» came while the child was starting
                stop_file(plan_path).touch()
        sender.close()
        # stop_analysis_processes() terminates the child, which fires its sentinel.
        response = _receive_from_child(receiver, process)
        if "error" in response:
            raise RuntimeError(response["error"])
        return response["result"]
    except Exception as exc:
        raise ScanChildEnded(str(exc), fingerprint_mark(plan_path).exists()) from exc
    finally:
        receiver.close()
        sender.close()
        if process.pid is not None:
            process.join(timeout=1)
            if process.is_alive():
                process.terminate()
            process.join()
        Path(plan_path).unlink(missing_ok=True)  # the child never got to read it
        with _ANALYSIS_LOCK:
            if _scan_analysis_process is process:
                _scan_analysis_process = None
            _scan_plan_path = None
            stop_file(plan_path).unlink(missing_ok=True)  # under the lock, so a stop request cannot leave it behind
            fingerprint_mark(plan_path).unlink(missing_ok=True)


SCAN_STOPPED = "Διακόπηκε η σάρωση"  # the frontend reads a message that starts with «Διακόπηκε» as a stopped job


_RESUME = "Ό,τι έμεινε από την ανάλυση το συμπληρώνει η «Ανάλυση · μόνο νέα»"


def _stopped_in_analysis(job: Job) -> str:
    return (f"{SCAN_STOPPED} στην ανάλυση των νέων κομματιών (βήμα {job.processed} από {job.total}). "
            f"Όσα αναλύθηκαν κρατήθηκαν. {_RESUME}")


def _stopped_in_fingerprints(job: Job) -> str:
    return (f"{SCAN_STOPPED} στα fingerprints των νέων κομματιών (βήμα {job.processed} από {job.total}). "
            "Η ανάλυσή τους ολοκληρώθηκε και όσα fingerprints έγιναν κρατήθηκαν. "
            "Τα υπόλοιπα τα φτιάχνει το «Fingerprint» στις Ρυθμίσεις › «Συλλογή» › «Ανάλυση αρχείων ήχου»")


def _stopped_after_walk(job: Job, in_fingerprints: bool) -> str:
    """Where a stop caught the scan's new-track step: its analysis, or the fingerprints that follow it (the child
    says so in its result, or, when it was terminated, its `fingerprint_mark` or the job's message names the step)."""
    if in_fingerprints or (job.message or "").startswith(fingerprint.NEW_TRACKS_MESSAGE.split(" ", 1)[0] + " "):
        return _stopped_in_fingerprints(job)
    return _stopped_in_analysis(job)


def _away_note(result: dict) -> str:
    """Job-message parts ("; …", like the scan's warnings) for the folders whose files an analysis could not
    reach: which folder, how many tracks were left as they were, and what to do. Greek; never holds "; " inside."""
    away = sorted((result.get("unreachable") or {}).items(), key=lambda item: -item[1])
    parts = [f"; {folder}: ο φάκελος δεν είναι διαθέσιμος και "
             + ("1 κομμάτι έμεινε" if count == 1 else f"{count} κομμάτια έμειναν")
             + " χωρίς ανάλυση (σύνδεσε τον δίσκο και τρέξε «Ανάλυση · μόνο νέα»)" for folder, count in away[:3]]
    if len(away) > 3:
        left = sum(count for _folder, count in away[3:])
        parts.append(f"; άλλοι {len(away) - 3} φάκελοι δεν είναι διαθέσιμοι ({left} κομμάτια χωρίς ανάλυση)")
    if odd := result.get("unresolved"):                    # no folder is away: nothing to connect
        parts.append("; " + ("1 κομμάτι έμεινε" if odd == 1 else f"{odd} κομμάτια έμειναν") + " χωρίς ανάλυση γιατί η διαδρομή"
                     " του αρχείου δεν βρέθηκε μέσα στους φακέλους μουσικής (δες τους στις Ρυθμίσεις)")
    return "".join(parts)


@contextmanager
def _stoppable_scan(job_id: int):
    """While it is open, `request_scan_stop(job_id)` reaches this scan; the flag never outlives the job."""
    global _scan_job
    with _ANALYSIS_LOCK:
        _scan_job = _job_key(job_id)
        _scan_stop.clear()
    try:
        yield
    finally:
        with _ANALYSIS_LOCK:
            _scan_job = None
            _scan_stop.clear()


def _run_scan(job_id: int, roots: Optional[list[str]], mode: str = "full", tempo_range: str = "psy",
              root_ranges: dict[str, str] | None = None, allow_mass_missing: bool = False,
              fingerprint_new: bool = False) -> None:
    settings = get_settings()
    with _stoppable_scan(job_id), Session(get_engine()) as session:
        job = session.get(Job, job_id)
        if job is None:
            return
        job.status = "running"
        job.message = "checking file changes" if mode == "delta" else "scanning library"
        session.add(job)
        session.commit()
        began = time.monotonic()
        try:
            root_paths = [Path(r) for r in roots] if roots else settings.roots
            # A music folder that is set but not reachable is left out of `settings.roots`: say which, not nothing.
            away = [] if roots else [f"{root}: ο φάκελος δεν είναι συνδεδεμένος και δεν σαρώθηκε" for root in settings.away_roots]
            stats = scanner.scan(session, root_paths, settings.ffprobe, job, mode=mode,
                                 allow_mass_missing=allow_mass_missing, stop=_scan_stop.is_set)
            if away:
                stats["warnings"] = away + list(stats.get("warnings") or [])
        except Exception as exc:  # noqa: BLE001 - surface scan failure to the job row
            session.rollback()
            _finish(session, job, "error", error=str(exc))
            return

        walked = time.monotonic() - began
        broken: list[str] = []
        analysis: dict = {}

        # The scan is done and fully committed. Rebuilding artist profiles is a
        # derived post-step; if it fails, the scan itself still succeeded, so
        # report done (with a note) rather than flipping the scan to error.
        msg = (f"added {stats['added']}, updated {stats['updated']}, "
               f"unchanged {stats['unchanged']}, missing {stats['missing']}, "
               f"skipped duplicates {stats.get('skipped_duplicates', 0)}")
        if stats.get("merged_moved"):
            msg += f", merged moved {stats['merged_moved']}"
        try:
            if mode == "full" or stats["added"] or stats["updated"] or stats["missing"]:
                rebuild_artist_profiles(session)
        except Exception as exc:  # noqa: BLE001
            session.rollback()  # discard the partial rebuild; scan already committed
            msg += f" (artist rebuild failed: {exc})"
            broken.append("artists")

        # The scan's new tracks, and the known ones whose audio was replaced in place (scanner._forget_analysis).
        added_ids = stats.get("added_track_ids", []) + stats.get("reanalyse_track_ids", [])
        stopped = ""
        if stats.get("stopped") or (added_ids and _scan_stop.is_set()):
            # Nothing was marked missing by a walk that did not finish; the new tracks wait for «μόνο νέα».
            stopped = (f"{SCAN_STOPPED} στα {stats['scanned']} αρχεία. Όσα διαβάστηκαν κρατήθηκαν και κανένα κομμάτι δεν"
                       f" σημειώθηκε ότι λείπει. Τρέξε ξανά τη σάρωση για τα υπόλοιπα. {_RESUME}" if stats.get("stopped")
                       else f"{SCAN_STOPPED} πριν από την ανάλυση των νέων κομματιών. {_RESUME}")
        elif added_ids:
            try:
                job.message = f"analyzing {len(added_ids)} new tracks"
                job.total = len(added_ids)
                job.processed = 0
                session.add(job)
                session.commit()
                # Keep the scan active through detection so other jobs cannot
                # overlap it. DSP stays outside the API server process.
                result = analysis = _analyze_scan_additions(job_id, added_ids, tempo_range, root_ranges,
                                                            **({"fingerprint": True} if fingerprint_new else {}))
                msg += f", analyzed {result['analyzed']}, analysis failed {result['failed']}{_grid_note(result)}"
                msg += _fingerprint_note(result) + _away_note(result)
                if result.get("stopped"):
                    session.refresh(job)
                    stopped = _stopped_after_walk(job, bool(result.get("fingerprints_stopped")))
            except Exception as exc:  # imported tracks remain committed
                session.rollback()
                if _scan_stop.is_set():  # its child was terminated after the grace period
                    session.refresh(job)
                    stopped = _stopped_after_walk(job, getattr(exc, "in_fingerprints", False))
                else:
                    # The detail stays in the log; the job message is shown in the UI.
                    logger.exception("scan_analysis_failed job_id=%s", job_id)
                    msg += " (new-track analysis failed)"
                    broken.append("analysis")
        # Warnings go last: the Settings page reads each "; " part whole (frontend/src/lib/relink.ts).
        if stats.get("warnings"):
            msg += "; " + "; ".join(stats["warnings"])
        if stopped:
            # The Greek head, then " · added …": the frontend translates the counts after it as usual (labels.ts).
            msg = f"{stopped} · {msg}"
        job.result = _scan_result(stats, analysis, mode=mode, seconds=walked, note=stopped, failed=broken)
        _finish(session, job, "done", msg)
        _queue_names("scan")


def _run_fingerprint(job_id: int) -> None:
    settings = get_settings()
    with Session(get_engine()) as session:
        job = session.get(Job, job_id)
        if job is None:
            return
        job.status = "running"
        session.add(job)
        session.commit()
        try:
            n = fingerprint.fingerprint_all(session, settings.fpcalc)
            _finish(session, job, "done", f"fingerprinted {n}")
        except Exception as exc:  # noqa: BLE001
            logger.exception("fingerprint_job_failed job_id=%s", job_id)
            session.rollback()
            _finish(session, job, "error", error=str(exc))


def _run_analyze(job_id: int, force: bool, limit: Optional[int], plan_path: Optional[str] = None) -> None:
    logger.info("analysis_child stage=target-start job_id=%s", job_id)
    _child_setup()
    plan = read_analysis_plan(plan_path) if plan_path else {}
    from ..services import audio_analysis
    logger.info("analysis_child stage=audio-import-done job_id=%s", job_id)
    audio_analysis.stop_on_file(stop_file(plan_path) if plan_path else None)
    # A scoped job re-analyses exactly its tracks, primary-only.
    scoped = bool(plan.get("scoped"))
    on_load = bool(plan.get("on_load"))
    if scoped:
        # «Ανάλυση στη φόρτωση» fills in only what its one track lacks, as a scan does for its new tracks.
        force, limit = not on_load, None
    if on_load:
        audio_analysis.ignore_decks()
    # Desktop never contacts providers; its environment disables them too.
    local_only = scoped or get_runtime_profile() is RuntimeProfile.DESKTOP_CORE
    with Session(get_engine()) as session:
        job = session.get(Job, job_id)
        if job is None:
            return
        job.status = "running"
        session.add(job)
        session.commit()
        try:
            result = audio_analysis.analyze_all(
                session, force=force, limit=limit, job=job, only_unprocessed=not force,
                local_only=local_only, track_ids=plan.get("track_ids"),
                tempo_range=plan.get("tempo_range", "psy"), root_ranges=plan.get("root_ranges") or {},
                **({"parts": plan["parts"]} if plan.get("parts") else {}),
            )
            if not scoped:                                  # the window of results reads it; a scoped run ends in a toast
                job.result = _analysis_result(result)
            if result.get("stopped"):
                _finish(session, job, "done", stopped_message(job))
                return
            if local_only:
                _finish(session, job, "done",
                        f"analyzed {result['analyzed']}, failed {result['failed']}{_grid_note(result)}{_away_note(result)}")
                return
            _finish(
                session,
                job,
                "done",
                (
                    f"analyzed {result['analyzed']}, failed {result['failed']}, "
                    f"essentia {result['validated']}, "
                    f"validation failed {result['validation_failed']}, "
                    f"disagreements {result['disagreements']}, "
                    f"reccobeats {result['reccobeats_analyzed']}, "
                    f"reccobeats failed {result['reccobeats_failed']}, "
                    f"getsongbpm {result['getsongbpm_matched']}, "
                    f"getsongbpm failed {result['getsongbpm_failed']}, "
                    f"consensus {result['consensus']}, "
                    f"review {result['needs_review']}, "
                    f"cyanite submitted {result['cyanite_submitted']}, "
                    f"cyanite finished {result['cyanite_finished']}, "
                    f"cyanite failed {result['cyanite_failed']}, "
                    f"cyanite skipped {result['cyanite_skipped']}{_grid_note(result)}{_away_note(result)}"
                ),
            )
        except Exception as exc:  # noqa: BLE001
            logger.exception("analysis_job_failed job_id=%s", job_id)
            session.rollback()
            _finish(session, job, "error", error=str(exc))


def _run_duplicates(job_id: int) -> None:
    with Session(get_engine()) as session:
        job = session.get(Job, job_id)
        if job is None:
            return
        job.status = "running"
        session.add(job)
        session.commit()
        try:
            result = duplicate_detector.detect(session)
            _finish(session, job, "done", f"groups {result['groups_created']}")
        except Exception as exc:  # noqa: BLE001
            _finish(session, job, "error", error=str(exc))


def _artists(n: int) -> str:
    """«1 καλλιτέχνη», «7 καλλιτέχνες» (the accusative, as the end messages use it)."""
    return f"{n} {'καλλιτέχνη' if n == 1 else 'καλλιτέχνες'}"


def artist_research_message(result: dict) -> str:
    """The end of an artist research run in Greek: findings, failures with the commonest reason, the earlier findings
    a «research again» run kept, and why and how much work was left over. An ordinary run that found nobody without a
    finding says so, and how many artists «Νέα έρευνα για όλους» would take."""
    waiting = result.get("again_waiting")
    if waiting is not None:
        text = "Δεν υπάρχει καλλιτέχνης χωρίς εύρημα."
        if waiting:
            text += f" Η «Νέα έρευνα για όλους» θα ερευνούσε ξανά {_artists(waiting)}."
        return text
    text = f"Ευρήματα έτοιμα για έλεγχο: {result['updated']} · αποτυχίες: {result['failed']}"
    if result.get("reason"):
        text += f" (συχνότερος λόγος: {result['reason']})"
    if result.get("kept"):
        text += f" · Για {_artists(result['kept'])} κρατήθηκε το προηγούμενο εύρημα"
    left = result["remaining"]
    halt = result.get("halt") or ("limit" if result["stopped"] else None)
    if halt == "stop":
        text += f" · Η έρευνα διακόπηκε μετά από {result['processed']} καλλιτέχνες· δεν ερευνήθηκαν {left} καλλιτέχνες."
    elif halt == "breaker":
        text += f" · Η έρευνα σταμάτησε μόνη της: {result['breaker']}· δεν ερευνήθηκαν {left} καλλιτέχνες."
    elif halt == "limit":
        text += f" · Η έρευνα σταμάτησε στο όριο της εργασίας· δεν ερευνήθηκαν {left} καλλιτέχνες."
    return text


def _run_artist_enrich(job_id: int, limit: Optional[int], force: bool = False, comparison: bool = False,
                       again: bool = False) -> None:
    try:
        with Session(get_engine()) as session:
            job = session.get(Job, job_id)
            if job is None:
                return
            job.status = "running"
            session.add(job)
            session.commit()
            try:
                result = artist_intelligence.enrich_artist_profiles(
                    session, limit=limit, force=force, job=job, comparison=comparison, again=again,
                )
                message = artist_research_message(result)
                _finish(session, job, "error" if result["failed"] else "done", message,
                        error=message if result["failed"] else None)
            except Exception as exc:  # noqa: BLE001
                _finish(session, job, "error", error=str(exc))
    finally:
        artist_intelligence.clear_stop(job_id)


def _run_djay_import(job_id: int) -> None:
    from ..services import audit, djay_import
    with Session(get_engine()) as session:
        job = session.get(Job, job_id)
        if job is None:
            return
        job.status = "running"
        session.add(job)
        session.commit()
        try:
            report = djay_import.run_import(session, job)
            audit.log(session, "djay_import", "djay", None, after=report)
            _finish(session, job, "done",
                    f"matched {report['matched']}, added {report['added']}, "
                    f"updated {report['updated']}, unchanged {report['unchanged']}")
        except djay_import.DjayImportError as exc:
            session.rollback()
            _finish(session, job, "error", error=str(exc))
        except Exception as exc:  # noqa: BLE001
            logger.exception("djay_import_failed job_id=%s", job_id)
            session.rollback()
            _finish(session, job, "error", error=str(exc))


def start_scan(job_id: int, roots: Optional[list[str]] = None, mode: str = "full", tempo_range: str = "psy",
               root_ranges: dict[str, str] | None = None, allow_mass_missing: bool = False,
               fingerprint: bool = False) -> None:
    _start_thread(_run_scan, (job_id, roots, mode, tempo_range, root_ranges, allow_mass_missing, fingerprint))


def start_fingerprint(job_id: int) -> None:
    _start_thread(_run_fingerprint, (job_id,))


def active_analyze_job_id() -> int | None:
    with _ANALYSIS_LOCK:
        # Owned until its monitor has written the final state, also after the child has exited.
        if (_analysis_process is not None
                and (_analysis_engine is None or str(_analysis_engine.url) == str(get_engine().url))):
            return _analysis_job_id
        return None


ANALYSIS_MONITOR = "analysis-monitor"  # the thread that waits for the analysis child (tests join it by name)


def _monitor_analyze_process(process: mp.Process, job_id: int, engine: Engine, reservation=None,
                             plan_path: Optional[str] = None, scoped: bool = False) -> None:
    global _analysis_process, _analysis_job_id, _analysis_engine, _analysis_plan_path

    process.join()
    exit_code = process.exitcode
    if plan_path:
        Path(plan_path).unlink(missing_ok=True)  # the child never got to read it
    stopped = False
    with _ANALYSIS_LOCK:
        if plan_path:  # under the lock, so a stop request cannot leave its file behind
            stopped = stop_file(plan_path).exists()
            stop_file(plan_path).unlink(missing_ok=True)
    if exit_code:
        logger.error("analysis_worker_exited job_id=%s exit_code=%s", job_id, exit_code)
    try:
        if stopped:  # terminated after the grace period; a child that stopped by itself already finished the job
            with Session(engine) as session:
                job = session.get(Job, job_id)
                if job is not None and job.status in {"pending", "running"}:
                    _finish(session, job, "done", stopped_message(job))
        # «Μόνο νέα» skips tracks analysed before, so a scoped job resumes only by re-running it.
        resume = "ξανάτρεξε «Ανάλυση» στην ίδια επιλογή ή crate" if scoped else "συνέχισε με «Ανάλυση · μόνο νέα»"
        _worker_failed(job_id, f"Η ανάλυση σταμάτησε πριν ολοκληρωθεί (κωδικός {exit_code}). Όσα αποθηκεύτηκαν διατηρούνται· {resume}.", engine=engine)
    finally:
        with _ANALYSIS_LOCK:  # released only now, so orphan recovery never overwrites the final state
            if _analysis_process is process:
                _analysis_process = None
                _analysis_job_id = None
                _analysis_engine = None
                _analysis_plan_path = None
        if reservation is not None:
            reservation.close()
        _queue_names("analysis")  # here, in the app's own process: the child that analysed has exited


def start_analyze(job_id: int, force: bool = False, limit: Optional[int] = None,
                  plan_path: Optional[str] = None) -> bool:
    """Spawn the analysis child. The window, folder windows and any track ids
    travel in the plan file, so the spawn arguments stay constant-size."""
    global _analysis_process, _analysis_job_id, _analysis_engine, _analysis_reservation, _analysis_plan_path

    engine = get_engine()
    key = str(engine.url), job_id
    # Read before the spawn: the child deletes the plan once it has read it.
    scoped = bool(plan_path and json.loads(Path(plan_path).read_text(encoding="utf-8")).get("scoped"))
    with submission_lock:
        with _ANALYSIS_LOCK:
            if _analysis_process is not None and _analysis_process.is_alive():
                _starting_jobs.pop(key, None)
                return False
            reservation = maintenance_coordinator.start_operation(f"analysis:{job_id}")
            try:
                process = mp.get_context("spawn").Process(
                    target=_run_analyze,
                    args=(job_id, force, limit, plan_path),
                    daemon=True,
                )
                process.start()
            except Exception as exc:
                reservation.close()
                _starting_jobs.pop(key, None)
                _worker_failed(job_id, str(exc), engine=engine)
                raise
            _analysis_process = process
            _analysis_job_id = job_id
            _analysis_engine = engine
            _analysis_reservation = reservation
            _analysis_plan_path = plan_path
        _starting_jobs.pop(key, None)

        # Process ownership remains visible even if a monitor cannot start;
        # the monitor then runs inline below and releases it.
        try:
            threading.Thread(
                target=_monitor_analyze_process, args=(process, job_id, engine, reservation, plan_path),
                kwargs={"scoped": scoped}, daemon=True, name=ANALYSIS_MONITOR,
            ).start()
        except RuntimeError:
            logger.exception("analysis_monitor_start_failed job_id=%s", job_id)
            # No unmonitored writer may escape maintenance accounting.
            process.terminate()
            process.join()
            _monitor_analyze_process(process, job_id, engine, reservation, plan_path, scoped=scoped)
            return False
        return True


def request_analysis_stop(job_id: int) -> bool:
    """Ask the running analysis job `job_id` to stop after the tracks it is on (finished tracks stay saved), and
    terminate its child if it is still running STOP_GRACE_S later. False when it is not the running analysis."""
    with _ANALYSIS_LOCK:
        process, plan_path = _analysis_process, _analysis_plan_path
        if (process is None or not process.is_alive() or _analysis_job_id != job_id or plan_path is None
                or (_analysis_engine is not None and str(_analysis_engine.url) != str(get_engine().url))):
            return False
        stop_file(plan_path).touch()

    def force():
        process.join(STOP_GRACE_S)
        if process.is_alive():
            logger.warning("analysis_stop_forced job_id=%s", job_id)
            process.terminate()

    threading.Thread(target=force, daemon=True, name="analysis-stop").start()
    return True


def request_scan_stop(job_id: int) -> bool:
    """Ask the running scan `job_id` to stop: the walk ends before its next file, and its new-track analysis after
    the tracks it is on (terminated STOP_GRACE_S later if still running). What was read and analysed stays saved.
    False when it is not the running scan."""
    with _ANALYSIS_LOCK:
        if _scan_job != _job_key(job_id):
            return False
        _scan_stop.set()
        process, plan_path = _scan_analysis_process, _scan_plan_path
        if process is None or plan_path is None or not process.is_alive():
            return True
        stop_file(plan_path).touch()

    def force():
        process.join(STOP_GRACE_S)
        if process.is_alive():
            logger.warning("scan_analysis_stop_forced job_id=%s", job_id)
            process.terminate()

    threading.Thread(target=force, daemon=True, name="scan-stop").start()
    return True


def stop_analysis_processes(timeout: float) -> None:
    """Terminate both analysis children, waiting up to `timeout` seconds in
    total, so none outlives the dataset lease. Idempotent."""
    with _ANALYSIS_LOCK:
        processes = [process for process in (_analysis_process, _scan_analysis_process)
                     if process is not None]
    deadline = time.monotonic() + timeout
    for process in processes:
        if process.is_alive():
            process.terminate()
    for process in processes:
        process.join(max(0.0, deadline - time.monotonic()))
    # The monitor/scan thread records the end of the job and only then closes
    # its reservation; let it, so shutdown can release the lease cleanly.
    while processes and maintenance_coordinator.active_operations and time.monotonic() < deadline:
        time.sleep(0.02)


def start_djay_import(job_id: int) -> None:
    _start_thread(_run_djay_import, (job_id,))


def start_duplicates(job_id: int) -> None:
    _start_thread(_run_duplicates, (job_id,))


def start_artist_enrich(job_id: int, limit: Optional[int] = None, force: bool = False, comparison: bool = False,
                        again: bool = False) -> None:
    _start_thread(_run_artist_enrich, (job_id, limit, force, comparison, again))


def __getattr__(name: str):
    # Preserve the web test/extension hook without eagerly importing DSP.
    if name == "audio_analysis":
        from ..services import audio_analysis
        return audio_analysis
    raise AttributeError(name)
