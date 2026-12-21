"""«Εισαγωγή αρχείου…»: check, preview and apply of one file a user downloaded himself.

`check` reads the file and the library and writes nothing in the library. Its preview is kept in memory, is single-use,
expires after 15 minutes and carries a digest of what it was computed from: the active library, the service, the
account, the switches, the file's sha256 and the lists each incoming list resolves to. No file names its account, so
the preview also says, by label, how many of the file's records each account of the service already holds in its
lists (`ingest.account_overlap`). `apply` recomputes that digest
inside its write transaction and refuses with «Κάτι άλλαξε από τον έλεγχο — κάνε ξανά έλεγχο.» when it differs. It is
refused while a job (scan, analysis and the rest) or another import runs; no job can start between that check and the
commit (`worker.submission_lock`, as «Αφαίρεση από τη συλλογή» holds it). It takes a deep-verified paired backup
(origin "file_import"), writes in one BEGIN IMMEDIATE (`ingest.write`), then asks for the names run; `library_stamp`
moves by itself with the commit. The report (counts and the lists written) is one AuditLog row.

`start` runs `apply` on its own thread and answers within APPLY_WAIT: a large import takes minutes, and the Mac app's
web view drops a request that gets no answer for about a minute. `outcome` gives the run's state until it expires.

Errors cross the boundary as allowlisted codes with Greek messages (`ImportError_.code`).
"""
from __future__ import annotations

import hashlib
import json
import logging
import math
import secrets
import sqlite3
import threading
import time
from contextvars import copy_context
from dataclasses import dataclass

from .. import canonical_library as canonical
from .. import identity_library
from . import accounts, ingest, readers

logger = logging.getLogger(__name__)
PREVIEW_SECONDS = 15 * 60
MAX_PREVIEWS = 4
_previews: dict[str, dict] = {}
_previews_lock = threading.Lock()
_importing = threading.Lock()
APPLY_WAIT = 15.0                       # seconds the POST waits for its import before it answers 202
APPLY_THREAD = "streaming-file-import"  # the thread an import runs on (tests join it by name)
_runs: dict[str, dict] = {}             # preview id -> its import: "done", then "report" or "refusal"; under _previews_lock

MESSAGES = {
    "no_library": (409, "Οι «Πηγές» δεν έχουν ενεργοποιηθεί ακόμη· πάτησε πρώτα «Ενεργοποίηση»."),
    "nothing_chosen": (422, "Διάλεξε τι θα πάρεις από το αρχείο: Likes, λίστες ή και τα δύο."),
    "nothing_in_file": (422, "Το αρχείο δεν έχει ούτε Likes ούτε λίστες, οπότε δεν μπαίνει τίποτα."),
    "unsupported": (422, "Για αυτή την υπηρεσία δεν υπάρχει ακόμη εισαγωγή αρχείου."),
    "service_mismatch": (422, "Το αρχείο είναι από άλλη υπηρεσία από αυτή που διάλεξες· διάλεξε την υπηρεσία του αρχείου."),
    "unknown_account": (404, "Ο λογαριασμός δεν βρέθηκε· διάλεξέ τον ξανά."),
    "bad_snapshot": (422, "Μια από τις παλιότερες λίστες Likes που διάλεξες δεν βρέθηκε· κάνε ξανά έλεγχο."),
    "unknown_older": (404, "Ο παλιότερος λογαριασμός δεν βρέθηκε· κάνε ξανά έλεγχο."),
    "older_taken": (409, "Αυτόν τον παλιότερο λογαριασμό τον συνεχίζει ήδη άλλος λογαριασμός· διάλεξε εκείνον."),
    "older_other": (409, "Αυτός ο λογαριασμός συνεχίζει ήδη άλλον παλιότερο λογαριασμό."),
    "expired": (409, "Ο έλεγχος έληξε ή χρησιμοποιήθηκε ήδη — κάνε ξανά έλεγχο."),
    "stale": (409, "Κάτι άλλαξε από τον έλεγχο — κάνε ξανά έλεγχο."),
    "unanswered": (409, "Απάντησε πρώτα σε κάθε λίστα που ρωτά, με διαφορετική λίστα για την καθεμία."),
    "older_likes": (409, "Τα Likes του αρχείου είναι παλιότερα από όσα υπάρχουν ή δεν έχουν ημερομηνίες· "
                         "επιβεβαίωσε ότι θέλεις να τα αντικαταστήσουν."),
    "busy_job": (409, "Εκτελείται άλλη εργασία (σάρωση, ανάλυση ή άλλη). Περίμενε να τελειώσει και δοκίμασε ξανά."),
    "busy_import": (409, "Τρέχει ήδη μια εισαγωγή αρχείου."),
    "unknown_import": (404, "Δεν βρέθηκε αυτή η εισαγωγή. Πάτα ξανά «Έλεγχος» για να δεις αν έγινε."),
    "backup": (503, "Το αντίγραφο ασφαλείας δεν έγινε ή δεν επαληθεύτηκε, οπότε δεν άλλαξε τίποτα."),
    "failed": (500, "Η εισαγωγή σταμάτησε από σφάλμα· η συλλογή έμεινε όπως ήταν."),
}


class ImportError_(Exception):
    def __init__(self, code: str, message: str | None = None, status: int | None = None):
        default_status, default_message = MESSAGES.get(code, MESSAGES["failed"])
        super().__init__(message or default_message)
        self.code, self.status, self.message = code, status or default_status, message or default_message


@dataclass(frozen=True)
class Request:
    service: str
    account_id: str | None       # an existing account
    new_label: str | None        # or the label of a new one
    likes: bool
    lists: bool
    supersedes: tuple[str, ...]
    continues: str = ""          # N of «Παλιότερος λογαριασμός N» the file continues, "" for none


def _library():
    path = identity_library.database_path()
    if not path.is_file():
        raise ImportError_("no_library")
    return path


def _read(request: Request, name: str, data: bytes) -> tuple[list[readers.RemoteList], dict]:
    """Every list of the file, and the rows it counts without importing them (a TuneMyMusic file's albums and artists).
    A TuneMyMusic CSV says its service itself, and it must be the one chosen."""
    if request.service not in ("spotify", "soundcloud"):
        raise ImportError_("unsupported")
    found = readers.read_tunemymusic(data)
    if found is not None:
        if found.service != request.service:
            mine, chosen = (identity_library.PROVIDERS[s]["label"] for s in (found.service, request.service))
            raise ImportError_("service_mismatch", f"Το αρχείο είναι εξαγωγή {mine} από το TuneMyMusic, ενώ διάλεξες "
                                                   f"{chosen}· διάλεξε {mine} και κάνε ξανά έλεγχο.")
        return found.lists, {"album_rows": found.albums, "artist_rows": found.artists}
    lists = readers.read_exportify(name, data) if request.service == "spotify" else readers.read_soundcloud(data)
    return lists, {"album_rows": 0, "artist_rows": 0}


def _account(request: Request) -> dict:
    if request.account_id is not None:
        account = accounts.get(request.account_id)
        if account is None or account["service"] != request.service:
            raise ImportError_("unknown_account")
        return account
    return {"id": None, "service": request.service, "label": accounts.check_new(request.service, request.new_label)}


def _continuation(db, request: Request, account: dict) -> tuple[set[str], bool]:
    """The older accounts this import continues, as stored strings that never leave the server, and whether they come
    from the library (the account already continues them, so the dialog shows them fixed). `continues` is the neutral N
    of «Παλιότερος λογαριασμός N», mapped in this same read."""
    older = list(ingest.older_accounts(db, request.service))
    taken = ingest.continuations(db, request.service)
    mine = taken.pop(account["id"], set()) if account["id"] else set()
    chosen = set()
    if request.continues:
        n = int(request.continues) if request.continues.isascii() and request.continues.isdigit() else 0
        if not 1 <= n <= len(older):
            raise ImportError_("unknown_older")
        chosen = {older[n - 1]}
    if mine and not chosen <= mine:
        raise ImportError_("older_other")
    if chosen & set().union(*taken.values()):
        raise ImportError_("older_taken")
    return mine or chosen, bool(mine)


def _survey(db, path, request: Request, account: dict, lists, file_sha256: str) -> dict:
    offered = {s["id"]: s["owner"] for s in ingest.likes_snapshots(db, request.service, owners=True)}
    supersedes = sorted(request.supersedes) if request.likes else []
    if not set(supersedes) <= set(offered):
        raise ImportError_("bad_snapshot")
    continued, fixed = _continuation(db, request, account)
    if continued and any(l.kind == "likes" for l in lists):   # the older account's Likes stop counting as Likes too
        supersedes = sorted(set(supersedes) | {c for c, owner in offered.items() if owner in continued})
    resolution = ingest.resolve(db, request.service, account["id"], lists, continued)
    stat = path.stat()
    material = {"library": [str(path.resolve()), stat.st_ino], "service": request.service,
                "account": account["id"] or "new:" + account["label"].casefold(), "likes": request.likes,
                "lists": request.lists, "supersedes": supersedes, "file": file_sha256, "continues": sorted(continued),
                "resolution": [[r["index"], r["kind"], r["name"], r["candidates"], r["target"], r["continues"], r["ask"]]
                               for r in resolution]}
    return {"resolution": resolution, "supersedes": supersedes, "digest": ingest.digest(material),
            "continued": continued, "fixed": fixed}


def _continued(db, request: Request, lists, survey: dict, actions: list[str]) -> dict | None:
    """The preview's account of a continuation: the older account's label (never its string) and the counts, as they
    stand before the answers, of lists continued, created and still asking, older lists the file does not name (they
    stay as they are), and CrateMind stand-ins that leave the view with the lists they stood for or stay because they
    were changed by hand."""
    if not survey["continued"]:
        return None
    from ..collection_consolidation import continued as leaving, projection
    from ..identity_library import superseded_lists
    labels = ingest.older_accounts(db, request.service)
    resolution = survey["resolution"]
    new = {r["continues"] for r, action in zip(resolution, actions) if action == "continue"}
    if any(l.kind == "likes" and l.complete for l in lists):
        new |= set(survey["supersedes"])
    named = new | {c for r in resolution if r["older"] for c in r["candidates"]}
    pool = ingest.older_lists(db, request.service, survey["continued"])
    view, current = projection(db), superseded_lists(db)
    before, after = leaving(db, view, current), leaving(db, view, set(current) | new)
    return {"label": " · ".join(label for string, label in labels.items() if string in survey["continued"]),
            "fixed": survey["fixed"], "continued": actions.count("continue"), "created": actions.count("create"),
            "asking": sum(r["older"] for r, action in zip(resolution, actions) if action == "ask"),
            "left": len(set(pool) - named), "standins_hidden": len(after["hidden"] - before["hidden"]),
            "standins_kept": len(after["kept"] - before["kept"])}


def check(request: Request, name: str, data: bytes) -> dict:
    if not (request.likes or request.lists):
        raise ImportError_("nothing_chosen")
    path = _library()
    account = _account(request)
    every, other = _read(request, name, data)
    lists = [l for l in every if (request.likes if l.kind == "likes" else request.lists)]
    if not lists:   # an apply would back up, write nothing and report success
        raise ImportError_("nothing_in_file", None if request.likes and request.lists else
                           f"Το αρχείο δεν έχει {'Likes' if request.likes else 'λίστες'}, οπότε δεν μπαίνει τίποτα.")
    file_sha256 = hashlib.sha256(data).hexdigest()
    with identity_library.connect(path) as db:
        survey = _survey(db, path, request, account, lists, file_sha256)
        plan = ingest.entity_plan(db, request.service, lists)
        # A list that asks has no target yet; until the answer it reads as a new list, which replaces nothing, but the
        # older-Likes yes is reported for any list the answer could name.
        actions = ["ask" if r["ask"] else action
                   for r, action in zip(survey["resolution"], ingest.list_actions(db, lists, survey["resolution"]))]
        older = ingest.older_likes_possible(db, lists, survey["resolution"], survey["supersedes"])
        overlap = ingest.account_overlap(db, request.service, {e.entity_id for l in every for e in l.entries}, accounts.read(),
                                         every)
        continued = _continued(db, request, lists, survey, actions)
    preview_id = secrets.token_urlsafe(16)
    with _previews_lock:
        now = time.monotonic()
        for key in [k for k, v in _previews.items() if v["expires"] <= now]:
            del _previews[key]
        while len(_previews) >= MAX_PREVIEWS:
            del _previews[min(_previews, key=lambda k: _previews[k]["expires"])]
        _previews[preview_id] = {"expires": now + PREVIEW_SECONDS, "request": request, "account": account, "lists": lists,
                                 "file": file_sha256, "digest": survey["digest"], "other": other}
    likes_incomplete = any(l.kind == "likes" and not l.complete for l in lists)
    return {
        "preview_id": preview_id, "expires_in": PREVIEW_SECONDS, "service": request.service, "account": account["label"],
        "counts": {"records_added": sum(s["action"] == "add" for s in plan.values()),
                   "records_updated": sum(s["action"] == "merge" for s in plan.values()),
                   "records_unchanged": sum(s["action"] == "same" for s in plan.values()),
                   "rows_skipped": sum(l.skipped for l in lists), **other},
        "lists": [{"index": r["index"], "kind": l.kind, "name": l.name, "positions": len(l.entries), "skipped": l.skipped,
                   "complete": l.complete, "action": action, "options": r["options"], "older": r["older"],
                   "replaces": r["replaces"] if action in ("continue", "rewrite") else None}
                  for r, l, action in zip(survey["resolution"], lists, actions)],
        "older_likes": older,
        "supersedes": len(survey["supersedes"]) if not likes_incomplete else 0,
        "supersedes_kept": bool(survey["supersedes"]) and likes_incomplete,
        "overlap": overlap,
        "continued": continued,
    }


def _take(preview_id: str) -> dict:
    with _previews_lock:
        preview = _previews.pop(preview_id, None)  # single use, whatever happens next
    if preview is None or preview["expires"] <= time.monotonic():
        raise ImportError_("expired")
    return preview


def _settle(db, path, preview: dict, answers: dict, confirm_older: bool):
    request, account, lists = preview["request"], preview["account"], preview["lists"]
    survey = _survey(db, path, request, account, lists, preview["file"])
    if survey["digest"] != preview["digest"]:
        raise ImportError_("stale")
    try:
        decided = ingest.decide(survey["resolution"], answers)
    except ingest.AnswerError as exc:
        raise ImportError_("unanswered") from exc
    actions = ingest.list_actions(db, lists, decided)
    if ingest.older_likes(db, lists, decided, actions, survey["supersedes"]) and not confirm_older:
        raise ImportError_("older_likes")
    return survey, decided, actions


def _require_idle(session) -> None:
    from ...api.scan import _active_job
    if _active_job(session) is not None:
        raise ImportError_("busy_job")


def _backup(path):
    from ... import db as dbmod
    from ...config import get_settings
    from ..backup import create_backup, verify_backup
    settings = get_settings()
    try:
        # Never reuse an unchanged bundle: the dialog and the docs name this copy «Πριν από εισαγωγή αρχείου υπηρεσίας».
        bundle = create_backup(settings.db_file, settings.backup_path, identity_path=path, keep=settings.backup_keep,
                               reuse=False, migration_revision=dbmod.STARTUP_MIGRATION_REVISION, origin="file_import")
        manifest = verify_backup(bundle)
    except (OSError, ValueError, sqlite3.Error) as exc:
        raise ImportError_("backup") from exc
    if "identity" not in manifest["databases"]:
        raise ImportError_("backup")
    return bundle


def apply(session, preview_id: str, answers: dict[str, str], confirm_older: bool) -> dict:
    from ...jobs import worker
    from ...models import AuditLog
    from .. import names_store
    if not _importing.acquire(blocking=False):
        raise ImportError_("busy_import")
    try:
        with worker.submission_lock:   # no job starts between the idle check and the commit
            _require_idle(session)
            preview = _take(preview_id)
            path = _library()
            with identity_library.connect(path) as db:
                _settle(db, path, preview, answers, confirm_older)   # refuse before any backup
            session.rollback()  # this request holds no catalog connection while the backup copies
            bundle = _backup(path)
            account = preview["account"]
            if account["id"] is None:
                account = accounts.create(account["service"], account["label"])
            elif (account := accounts.get(account["id"])) is None:  # its current label goes into the lists
                raise ImportError_("unknown_account")
            with canonical.connect(path) as db:
                db.execute("BEGIN IMMEDIATE")
                survey, decided, actions = _settle(db, path, preview, answers, confirm_older)
                report = ingest.write(db, preview["request"].service, account, preview["lists"], decided, actions,
                                      survey["supersedes"], preview["file"])
    except (ImportError_, accounts.SettingsError):
        raise
    except Exception as exc:
        logger.error("streaming file import failed: %s", type(exc).__name__)
        raise ImportError_("failed") from exc
    finally:
        _importing.release()
    names_store.request_run("links")
    report = {**report, "counts": {**report["counts"], **preview["other"]}, "service": preview["request"].service,
              "account": account["label"], "backup": bundle.name}
    try:
        session.add(AuditLog(action="file_import", entity_type="streaming_file",
                             after_json=json.dumps({k: v for k, v in report.items() if k != "account"}, ensure_ascii=False)))
        session.commit()
    except Exception as exc:  # the import is committed; a missing audit row never undoes it
        session.rollback()
        logger.error("streaming file import audit failed: %s", type(exc).__name__)
    return report


def start(preview_id: str, answers: dict[str, str], confirm_older: bool) -> dict | None:
    """«Εφαρμογή»: `apply` on its own thread, waited for up to APPLY_WAIT. Returns the report, raises the refusal, or
    returns None while it still runs (`outcome` answers then). The thread carries the request's maintenance admission,
    so a restore or a transfer waits for the import as it waited for the request."""
    from ...db import get_engine
    from ..dataset_access import maintenance_coordinator
    if _importing.locked():
        raise ImportError_("busy_import")   # the running import keeps its lock; this one writes nothing
    engine = get_engine()
    reservation = maintenance_coordinator.start_operation("streaming-file-import")
    run = {"done": threading.Event(), "report": None, "refusal": None, "expires": math.inf}
    try:
        with _previews_lock:
            earlier = _live_run(preview_id)
            if earlier is not None and earlier["refusal"] is None:   # still running, or used: its report stays readable
                raise ImportError_("expired" if earlier["done"].is_set() else "busy_import")
            _runs[preview_id] = run
        threading.Thread(target=copy_context().run, args=(_work, run, reservation, engine, preview_id, answers, confirm_older),
                         name=APPLY_THREAD, daemon=True).start()
    except BaseException:
        reservation.close()
        with _previews_lock:
            if _runs.get(preview_id) is run:
                del _runs[preview_id]
        raise
    run["done"].wait(APPLY_WAIT)
    return _result(run)


def _work(run: dict, reservation, engine, preview_id: str, answers: dict[str, str], confirm_older: bool) -> None:
    """The import thread: its own catalog session (the request's ends with the request); every end is kept for
    `outcome`, after the session, the import lock and the admission are released."""
    from sqlmodel import Session
    try:
        with reservation, Session(engine, expire_on_commit=False) as session:
            run["report"] = apply(session, preview_id, answers, confirm_older)
    except ImportError_ as exc:
        run["refusal"] = (exc.code, exc.message, exc.status)
    except accounts.SettingsError as exc:   # as the routes answer it
        run["refusal"] = ("settings", str(exc), 409)
    except Exception as exc:  # noqa: BLE001 - an unexpected end is the 'failed' refusal
        logger.error("streaming file import failed: %s", type(exc).__name__)
        run["refusal"] = ("failed", None, None)
    finally:
        run["expires"] = time.monotonic() + PREVIEW_SECONDS
        run["done"].set()


def _live_run(preview_id: str) -> dict | None:
    """A run kept like a preview: PREVIEW_SECONDS after it ended. The caller holds _previews_lock."""
    now = time.monotonic()
    for key in [k for k, r in _runs.items() if r["expires"] <= now]:
        del _runs[key]
    return _runs.get(preview_id)


def _result(run: dict) -> dict | None:
    if not run["done"].is_set():
        return None
    if run["refusal"] is not None:
        raise ImportError_(*run["refusal"])
    return run["report"]


def outcome(preview_id: str) -> dict | None:
    """The import a POST started for this preview: None while it runs, then its report or its refusal, as often as
    it is asked until it expires."""
    with _previews_lock:
        run = _live_run(preview_id)
    if run is None:
        raise ImportError_("unknown_import")
    return _result(run)


def snapshots(service: str) -> list[dict]:
    """«Συνεχίζει τα παλιότερα στοιχεία;»: the older Likes lists of `service`."""
    path = _library()
    with identity_library.connect(path) as db:
        return ingest.likes_snapshots(db, service)
