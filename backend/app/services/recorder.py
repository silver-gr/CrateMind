"""Set recording: the master bus as a 24-bit stereo WAV, or as AAC 256 kbps through an ffmpeg child, in the export folder.

The router picks the folder through the export guard (outside every library root). A WAV part's header sizes are
patched after every chunk, so a crash or a quit leaves a valid WAV up to the last chunk written. An AAC part is an MP4
that ffmpeg writes while the set plays, fragmented while written (`+hybrid_fragmented` when this ffmpeg has it: a plain
MP4 once ffmpeg finishes it; else a plain fragmented MP4), so a crash leaves a file that plays up to about the last
second. A recording that outlasts a WAV part (`MAX_DATA_BYTES`, ~4 h) or an encoder continues at once in a next file:
nothing stops a recording for a size limit, and a dead encoder never loses what the page already handed over.

This module only ever creates new files in the export folder (exclusive create, never an overwrite): each part, and
beside it a small JSON file with the time it started (`set_video.write_sidecar`). The exceptions are all its own files:
ffmpeg's `-y` over the empty file this module has just reserved for it; the unlink of that reservation when ffmpeg never
started; the unlink of a dead encoder's file that is still 0 bytes, with its start file. Outside the export folder it
only appends to its own ffmpeg log in CrateMind's cache folder. One recording at a time.

Plan and measurements: .omc/plans/2026-12-10-live-aac-recording.md, .omc/research/live-aac-recording-2026-12-10/.
"""
from __future__ import annotations

import collections
import contextlib
import math
import os
import re
import shutil
import struct
import subprocess
import sys
import threading
import time
import uuid
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from functools import lru_cache
from pathlib import Path
from typing import BinaryIO

import numpy as np

CHANNELS = 2
SAMPLE_BYTES = 3
HEADER_BYTES = 44
# One WAV part's data: whole 6-byte frames, under RIFF's 32-bit size and under FAT32's 4 GiB - 1 file size
# (3 h 51 min at 48 kHz, 4 h 12 min at 44.1 kHz). The chunk that would not fit opens the next part.
MAX_DATA_BYTES = 3_999_999_996
MIN_FREE_TO_START = 2 * 1024**3
MIN_FREE_WHILE_RECORDING = 200 * 1024**2
# The only files this module (and the reveal bridge) will name or delete.
RECORDING_NAME = re.compile(r"CrateMind-recording-[0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{2}-[0-9]{2}(-[0-9]+)?\.(wav|m4a)")
FSYNC_EVERY = 10  # WAV chunks (~10 s): a power loss never leaves a header ahead of the data on disk
AAC_KBPS = 256
AAC_RATES = (44100, 48000)  # any other context rate is resampled: AudioToolbox's AAC does not open at 96 kHz
AAC_OUT_RATE = 48000
FRAGMENT_US = 1_000_000
# An encoder whose oldest queued block has waited this long is dead (a healthy one costs ~1% of one core).
ENCODER_STALL_S = 20.0
OVERLAP_S = 5.0  # the last seconds given to a dead encoder, written again into the next part
ENCODER_CLOSE_S = 5.0  # measured: stdin closed → exit in 0.045 s for a 2-hour file
SHUTDOWN_CLOSE_S = 2.0  # bootstrap gives the whole shutdown 6 s, of which uvicorn may take 4
AAC_SYNC_EVERY_S = 2.0
PROBE_TIMEOUT_S = 3.0  # each of the two probes at an AAC REC; ~0.05 s measured
FFMPEG_LOG_MAX = 1024**2

START_REFUSED = "Λιγότερα από 2 GB ελεύθερα στον φάκελο export· η εγγραφή δεν ξεκίνησε."
DISK_FULL = "Ο δίσκος σχεδόν γέμισε· η εγγραφή σταμάτησε και το αρχείο κρατήθηκε."
DISK_ERROR = "Σφάλμα εγγραφής στον δίσκο· η εγγραφή σταμάτησε και το αρχείο κρατήθηκε."
NO_NAME = "Δεν βρέθηκε ελεύθερο όνομα αρχείου για την εγγραφή."
NOTE_WAV_NEXT = "Το WAV έφτασε τα 4 GB· η εγγραφή συνεχίζει χωρίς κενό στο {name}."
NOTE_AAC_AGAIN = "Ο κωδικοποιητής AAC σταμάτησε· η εγγραφή συνεχίζει στο {name}."
NOTE_AAC_TO_WAV = "Ο κωδικοποιητής AAC σταμάτησε ξανά· η εγγραφή συνεχίζει ως WAV στο {name}."
NOTE_END_TO_WAV = "Ο κωδικοποιητής AAC δεν έκλεισε σωστά το {old}· τα τελευταία δευτερόλεπτα γράφτηκαν και στο {name}."
NOTE_NO_ENCODER = "Ο κωδικοποιητής AAC (ffmpeg) δεν ξεκίνησε· η εγγραφή γράφεται ως WAV."
OVERLAP_NOTE = " Έως {seconds} δευτερόλεπτα ακούγονται και στα δύο αρχεία."
TAIL_LOST = ("Τα τελευταία δευτερόλεπτα της εγγραφής ίσως δεν γράφτηκαν: ο δίσκος δεν δέχτηκε το αρχείο τους. "
             "Κρατήθηκε ό,τι είχε ήδη γραφτεί.")

_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)


class RecordingError(Exception):
    def __init__(self, status: int, detail: str):
        super().__init__(detail)
        self.status = status
        self.detail = detail


def wav_header(sample_rate: int, data_bytes: int) -> bytes:
    block = CHANNELS * SAMPLE_BYTES
    return struct.pack("<4sI4s4sIHHIIHH4sI", b"RIFF", 36 + data_bytes, b"WAVE", b"fmt ", 16, 1, CHANNELS,
                       sample_rate, sample_rate * block, block, SAMPLE_BYTES * 8, b"data", data_bytes)


def _clip(raw: bytes) -> tuple[np.ndarray, int]:
    """Interleaved little-endian float32 → the same clipped to ±1, and how many samples were beyond it."""
    x = np.nan_to_num(np.frombuffer(raw, dtype="<f4"), nan=0.0, posinf=1.0, neginf=-1.0)
    clipped = int(np.count_nonzero(np.abs(x) > 1.0))
    return np.clip(x, -1.0, 1.0).astype("<f4", copy=False), clipped


def _pcm24(x: np.ndarray) -> bytes:
    ints = np.round(x * 8388607.0).astype("<i4")
    return ints.view(np.uint8).reshape(-1, 4)[:, :3].tobytes()


def pcm24(raw: bytes) -> tuple[bytes, int]:
    """Interleaved little-endian float32 → 24-bit PCM bytes, and how many samples were beyond ±1 (clipped)."""
    x, clipped = _clip(raw)
    return _pcm24(x), clipped


def _free_bytes(folder: Path) -> int:
    return shutil.disk_usage(folder).free


def _now() -> datetime:
    return datetime.now()


def _stems(folder: Path):
    """The names a new part may take, by the local minute it opens: the plain one, then `-2` … `-99`."""
    stem = f"CrateMind-recording-{_now():%Y-%m-%d_%H-%M}"
    yield str(folder / stem)
    for n in range(2, 100):
        yield str(folder / f"{stem}-{n}")


def _create(folder: Path, ext: str) -> tuple[Path, BinaryIO]:
    """The first free name (no `.wav`, `.m4a` or start file of that stem exists), created exclusively."""
    for stem in _stems(folder):
        if any(os.path.lexists(stem + taken) for taken in (".wav", ".m4a", ".json")):
            continue
        path = Path(stem + ext)
        try:
            handle = open(path, "xb")
        except FileExistsError:
            continue
        return path, handle
    raise RecordingError(409, NO_NAME)


class _WavPart:
    kind = "wav"

    def __init__(self, path: Path, handle: BinaryIO, rate: int):
        self.path, self.file, self.rate = path, handle, rate
        self.data_bytes = 0
        self.chunks = 0
        handle.write(wav_header(rate, 0))
        handle.flush()

    def write(self, pcm: bytes) -> bool:
        """False, writing nothing, when the chunk does not fit. An empty part takes any chunk (the route allows at most
        64 MB), so the chunk that opened it can never be refused twice."""
        if self.data_bytes and self.data_bytes + len(pcm) > MAX_DATA_BYTES:
            return False
        size = self.data_bytes + len(pcm)
        # The size moves only once the chunk and its header are written: a failed write is never acknowledged.
        try:
            self.file.seek(HEADER_BYTES + self.data_bytes)
            self.file.write(pcm)
            self.file.seek(4)
            self.file.write(struct.pack("<I", 36 + size))
            self.file.seek(40)
            self.file.write(struct.pack("<I", size))
            self.file.flush()
            if (self.chunks + 1) % FSYNC_EVERY == 0:
                os.fsync(self.file.fileno())
        except OSError:
            try:  # back to the last good header and data
                self.file.seek(4)
                self.file.write(struct.pack("<I", 36 + self.data_bytes))
                self.file.seek(40)
                self.file.write(struct.pack("<I", self.data_bytes))
                self.file.truncate(HEADER_BYTES + self.data_bytes)
            except OSError:
                pass
            raise
        self.data_bytes = size
        self.chunks += 1
        return True

    def close(self) -> None:
        """A flush error at the end loses nothing that the last patched header claims. Closing twice is harmless."""
        if self.file.closed:
            return
        try:
            self.file.flush()
            os.fsync(self.file.fileno())
        except OSError:
            pass
        finally:
            self.file.close()


class _AacPart:
    """An ffmpeg child encoding this part. The chunk route only queues (`write` never blocks); the feeder thread does
    the blocking writes into ffmpeg's stdin, and a block leaves the queue only once its write returned."""

    kind = "aac"

    def __init__(self, path: Path, rate: int, command: list[str], log: Path | None):
        self.path, self.rate = path, rate
        self.cap = round(OVERLAP_S * rate) * 8
        stderr: int | BinaryIO = subprocess.DEVNULL
        handle = None
        if log is not None:
            try:
                mode = "ab"
                with contextlib.suppress(OSError):
                    if log.stat().st_size > FFMPEG_LOG_MAX:
                        mode = "wb"
                handle = open(log, mode)
                stderr = handle
            except OSError:
                handle = None
        try:
            # Binary pipes (no text=True), a regular file for stderr: no pipe to fill, never the backend's own handle.
            self.process = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=stderr,
                                            creationflags=_NO_WINDOW)
        finally:
            if handle is not None:
                handle.close()  # the child keeps its own
        self.cond = threading.Condition()
        self.queue: collections.deque[tuple[float, bytes]] = collections.deque()
        self.tail = b""
        self.failed: str | None = None
        self.closing = False
        self.abandoned = False
        self.ended = threading.Event()
        self.feeder = threading.Thread(target=self._feed, name="recording-encoder", daemon=True)
        self.feeder.start()
        if os.name == "posix":
            threading.Thread(target=self._sync, name="recording-sync", daemon=True).start()

    def _feed(self) -> None:
        try:
            stdin = self.process.stdin
            while True:
                with self.cond:
                    while not self.queue and not self.closing and not self.abandoned:
                        self.cond.wait()
                    if self.abandoned:
                        return
                    if not self.queue:
                        break
                    block = self.queue[0][1]
                try:  # the only blocking write, outside the condition
                    stdin.write(block)
                    stdin.flush()
                except (OSError, ValueError):
                    with self.cond:
                        self.failed = self.failed or "pipe"
                    return
                with self.cond:
                    if self.abandoned:
                        return
                    self.queue.popleft()
                    self.tail = (self.tail + block)[-self.cap:]
            try:
                stdin.close()
            except OSError:
                with self.cond:
                    self.failed = self.failed or "pipe"
        except Exception:  # a feeder bug shows as a dead part, never as a silent stall
            with self.cond:
                self.failed = self.failed or "feeder"

    def _sync(self) -> None:
        """What ffmpeg wrote reaches the disk every few seconds; nothing waits on it, so a slow disk is no stall."""
        while not self.ended.wait(AAC_SYNC_EVERY_S):
            try:
                fd = os.open(self.path, os.O_RDONLY)
                try:
                    os.fsync(fd)
                finally:
                    os.close(fd)
            except OSError:
                pass

    def write(self, data: bytes) -> None:
        with self.cond:
            self.queue.append((time.monotonic(), data))
            self.cond.notify_all()

    def dead(self) -> str | None:
        with self.cond:
            if self.failed:
                return self.failed
            head = self.queue[0][0] if self.queue else None
        if self.process.poll() is not None:
            return "exited"
        if head is not None and time.monotonic() - head > ENCODER_STALL_S:
            return "stalled"
        return None

    def abandon(self) -> tuple[bytes, int]:
        """Kills the encoder (its file keeps every flushed fragment) and hands back what the next part must hold: the
        last `OVERLAP_S` given to it and everything still queued, with how many frames of that it was given."""
        with contextlib.suppress(OSError):
            self.process.kill()
        with contextlib.suppress(subprocess.TimeoutExpired):
            self.process.wait(1)
        with self.cond:
            if self.abandoned:
                return b"", 0
            self.abandoned = True
            seed = self.tail + b"".join(block for _, block in self.queue)
            given = len(self.tail) // 8
            self.tail = b""
            self.queue.clear()
            self.cond.notify_all()
        self.ended.set()
        self.feeder.join(1)
        if not self.feeder.is_alive():
            with contextlib.suppress(OSError, ValueError):
                self.process.stdin.close()
        return seed, given

    def close(self, timeout: float) -> bool:
        """Closes stdin once the queue is written and waits for ffmpeg to finish the file (never SIGTERM: ffmpeg hangs
        on its open pipe). Killed on timeout. True only for a clean end."""
        deadline = time.monotonic() + timeout
        with self.cond:
            self.closing = True
            self.cond.notify_all()
        try:
            self.feeder.join(max(0.0, deadline - time.monotonic()))
            try:
                code = self.process.wait(max(0.0, deadline - time.monotonic()))
            except subprocess.TimeoutExpired:
                with contextlib.suppress(OSError):
                    self.process.kill()
                return False
            with self.cond:
                return code == 0 and self.failed is None and not self.queue
        finally:
            self.ended.set()


def _encoder_command(ffmpeg: str, path: Path, rate: int, encoder: str, hybrid: bool) -> list[str]:
    return [ffmpeg, "-hide_banner", "-nostdin", "-loglevel", "error", "-nostats",
            "-f", "f32le", "-ar", str(rate), "-ac", "2", "-i", "pipe:0", "-vn",
            "-c:a", encoder, "-b:a", f"{AAC_KBPS}k", *([] if rate in AAC_RATES else ["-ar", str(AAC_OUT_RATE)]),
            "-movflags", "+hybrid_fragmented" if hybrid else "+empty_moov+default_base_moof",
            "-frag_duration", str(FRAGMENT_US), "-flush_packets", "1", "-f", "mp4", "-y", str(path)]


_hybrid_known: dict[str, bool] = {}


def _hybrid(ffmpeg: str) -> bool:
    """Does this ffmpeg's MP4 muxer have `hybrid_fragmented`? Only a successful read is kept; a failure answers False
    (the plain fragmented flags) for this recording."""
    if ffmpeg in _hybrid_known:
        return _hybrid_known[ffmpeg]
    try:
        out = subprocess.run([ffmpeg, "-hide_banner", "-h", "muxer=mp4"], capture_output=True, encoding="utf-8", errors="replace",
                             timeout=PROBE_TIMEOUT_S, stdin=subprocess.DEVNULL, creationflags=_NO_WINDOW).stdout
    except (OSError, subprocess.SubprocessError, ValueError):
        return False
    _hybrid_known[ffmpeg] = "hybrid_fragmented" in (out or "")
    return _hybrid_known[ffmpeg]


@lru_cache(maxsize=4)
def _aac_encoder(ffmpeg: str) -> str:
    """AudioToolbox's AAC on macOS when this ffmpeg has it, else ffmpeg's own (every ffmpeg has it)."""
    try:
        listed = subprocess.run([ffmpeg, "-hide_banner", "-encoders"], capture_output=True, encoding="utf-8", errors="replace",
                                timeout=PROBE_TIMEOUT_S, stdin=subprocess.DEVNULL, creationflags=_NO_WINDOW).stdout
    except (OSError, subprocess.SubprocessError, ValueError):
        return "aac"
    return "aac_at" if re.search(r"\baac_at\b", listed or "") else "aac"


def _probe_seconds(ffprobe: str | None, path: Path) -> float | None:
    if not ffprobe:
        return None
    try:
        out = subprocess.run([ffprobe, "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)],
                             capture_output=True, encoding="utf-8", errors="replace", timeout=60, stdin=subprocess.DEVNULL,
                             creationflags=_NO_WINDOW).stdout.strip()
        return float(out)
    except (OSError, subprocess.SubprocessError, ValueError):
        return None


@dataclass
class _Session:
    id: str
    folder: Path
    sample_rate: int
    ffmpeg: str | None = None  # None for a WAV recording
    encoder: str = "aac"
    hybrid: bool = False
    log: Path | None = None
    started: datetime = field(default_factory=lambda: datetime.now(UTC))
    part: _WavPart | _AacPart | None = None
    files: list[str] = field(default_factory=list)
    notes: list[dict] = field(default_factory=list)
    frames: int = 0
    next_seq: int = 0
    clipped: int = 0
    deaths: int = 0
    lost: bool = False  # a stop's WAV tail could not be written


_lock = threading.Lock()  # guards `_session`, its counters and `_finishing`; a part is never closed under it
_session: _Session | None = None
_finishing = 0


def _open_part(s: _Session, kind: str, seed: bytes = b"", given: int = 0, note: str | None = None,
               old: str | None = None) -> None:
    """Opens the next part (or the first), writes its start file and hands it `seed`, the audio it must begin with."""
    rate = s.sample_rate
    start_frames = s.frames - len(seed) // 8
    part: _WavPart | _AacPart | None = None
    try:
        if kind == "aac" and s.ffmpeg:
            path, handle = _create(s.folder, ".m4a")
            handle.close()
            try:
                part = _AacPart(path, rate, _encoder_command(s.ffmpeg, path, rate, s.encoder, s.hybrid), s.log)
            except OSError:
                with contextlib.suppress(OSError):
                    if path.stat().st_size == 0:
                        path.unlink()
                note = NOTE_NO_ENCODER if note is None else NOTE_AAC_TO_WAV
        if part is None:
            path, handle = _create(s.folder, ".wav")
            try:
                part = _WavPart(path, handle, rate)
            except OSError:
                handle.close()
                raise
    except OSError as error:
        raise RecordingError(409, DISK_ERROR) from error
    from .set_video import write_sidecar

    write_sidecar(part.path, s.started + timedelta(seconds=start_frames / rate), s.sample_rate,
                  follows=s.files[-1] if s.files else None, overlap_s=round(given / rate, 3) or None)
    s.part = part
    s.files.append(part.path.name)
    if seed:
        if isinstance(part, _WavPart):
            part.write(_pcm24(np.frombuffer(seed, dtype="<f4")))
        else:
            part.write(seed)
    if note is not None:  # only once the seed it may name is written
        text = note.format(name=part.path.name, old=old)
        if math.ceil(given / rate) >= 1:
            text += OVERLAP_NOTE.format(seconds=math.ceil(given / rate))
        s.notes.append({"text": text, "level": "info" if note is NOTE_WAV_NEXT else "warning"})


def _drop_if_empty(s: _Session, part: _AacPart) -> bool:
    """A dead encoder's file that is still 0 bytes goes, with its start file (best effort: Windows may still hold a
    just-killed file). True when it is gone."""
    try:
        if part.path.stat().st_size != 0:
            return False
    except OSError:
        return False
    with contextlib.suppress(OSError):
        os.unlink(part.path)
    if os.path.lexists(part.path):
        return False  # the start file stays with the audio file it describes
    with contextlib.suppress(OSError):
        os.unlink(part.path.with_name(part.path.stem + ".json"))
    if s.files and s.files[-1] == part.path.name:
        s.files.pop()
    return True


def _replace_encoder(s: _Session, why: str) -> None:
    """A dead encoder's part ends; the next part opens at once with what the dead one may not have written."""
    part = s.part
    assert isinstance(part, _AacPart)
    seed, given = part.abandon()
    with contextlib.suppress(OSError, ValueError):
        print(f"CrateMind recorder: the AAC encoder of {part.path.name} ended ({why}, exit {part.process.returncode})",
              file=sys.stderr, flush=True)
    if _drop_if_empty(s, part) and not s.files:
        given = 0  # the dropped file was the recording's only one: nothing is heard in two files
    s.deaths += 1
    again = s.deaths == 1 and bool(s.ffmpeg)  # a crash or a kill rarely repeats; a second death goes to WAV
    try:
        _open_part(s, "aac" if again else "wav", seed, given, NOTE_AAC_AGAIN if again else NOTE_AAC_TO_WAV)
    except RecordingError:
        raise
    except Exception:
        _open_part(s, "wav", seed, given, NOTE_AAC_TO_WAV)


def _quick_close(s: _Session) -> None:
    """Shutdown, and a start over an open session: the stop path with `SHUTDOWN_CLOSE_S`, so an encoder that will not
    finish still hands its queue and last seconds to a WAV tail (≈2 s with a stalled encoder, measured)."""
    try:
        _close(s, SHUTDOWN_CLOSE_S)
    except Exception:
        pass


def _close(s: _Session, timeout: float) -> dict:
    """Stop and an ending: the part is finished; an encoder that will not finish hands its last seconds to a WAV."""
    part = s.part
    try:
        if isinstance(part, _AacPart):
            if part.dead() or not part.close(timeout):
                seed, given = part.abandon()
                if seed:
                    # An encoder that wrote nothing leaves no file: the WAV holds everything and overlaps nothing.
                    dropped = _drop_if_empty(s, part)
                    try:
                        _open_part(s, "wav", seed, 0 if dropped else given,
                                   NOTE_NO_ENCODER if dropped else NOTE_END_TO_WAV, old=part.path.name)
                        s.part.close()
                    except (OSError, RecordingError):
                        s.lost = True  # the disk refused the tail: STOP must not report a success
                        if s.part is not part:
                            with contextlib.suppress(Exception):
                                s.part.close()
        elif part is not None:
            part.close()
    except (OSError, RecordingError):
        pass  # what is on disk stays
    return _status(s)


def _status(s: _Session) -> dict:
    # `file`/`path`: the recording's first file left on disk (an ending right after a dropped 0-byte part has none).
    first = s.files[0] if s.files else s.part.path.name
    return {"id": s.id, "file": first, "path": str(s.folder / first), "files": list(s.files),
            "current": s.part.path.name, "format": s.part.kind, "seconds": s.frames / s.sample_rate,
            "clipped": s.clipped, "notes": list(s.notes)}


def start(folder: Path, sample_rate: int, fmt: str = "wav", ffmpeg: str | None = None, log: Path | None = None) -> dict:
    """`folder` is the guarded export folder. AAC without ffmpeg (or whose encoder does not start) records WAV and says
    so in `notes`: a recording is never refused for that."""
    global _session
    with _lock:
        old, _session = _session, None
    if old is not None:  # a reloaded page never strands a file
        _quick_close(old)
    aac = fmt == "aac"
    encoder, hybrid = "aac", False
    if aac and ffmpeg:  # the two probes, outside the lock: ≤ PROBE_TIMEOUT_S each, ~0.1 s on the first AAC REC
        encoder, hybrid = _aac_encoder(ffmpeg), _hybrid(ffmpeg)
    stray = None
    try:
        with _lock:
            stray, _session = _session, None
            if _free_bytes(folder) < MIN_FREE_TO_START:
                raise RecordingError(409, START_REFUSED)
            s = _Session(id=uuid.uuid4().hex, folder=folder, sample_rate=sample_rate,
                         ffmpeg=ffmpeg if aac else None, encoder=encoder, hybrid=hybrid, log=log)
            _open_part(s, "aac" if aac and ffmpeg else "wav", note=NOTE_NO_ENCODER if aac and not ffmpeg else None)
            _session = s
            return _status(s)
    finally:
        if stray is not None:
            _quick_close(stray)


def active() -> bool:
    """Is a set recording being written right now?"""
    return _session is not None


def live_path() -> Path | None:
    """The part being written now, else None."""
    s = _session
    return s.part.path if s is not None and s.part is not None else None


def finishing() -> bool:
    """Is a stopped recording's file being closed right now? (`active()` does not cover it.) «Εγκατάσταση τώρα» asks
    before it closes the app while one is (desktop_runtime/native_actions.py)."""
    return _finishing > 0


def _current(rid: str) -> _Session:
    if _session is None or _session.id != rid:
        raise RecordingError(404, "Η εγγραφή δεν είναι ενεργή.")
    return _session


def _finish_detached(s: _Session) -> dict:
    """Closes a session the caller detached under the lock and counted in `_finishing`."""
    global _finishing
    try:
        return _close(s, ENCODER_CLOSE_S)
    finally:
        with _lock:
            _finishing -= 1


def append(rid: str, seq: int, raw: bytes) -> dict:
    global _session, _finishing
    with _lock:
        s = _current(rid)
        if seq < s.next_seq:  # a retry of a chunk already written
            return _status(s)
        if seq > s.next_seq:
            raise RecordingError(409, "Χάθηκε ένα κομμάτι της εγγραφής.")
        if len(raw) % (4 * CHANNELS):
            raise RecordingError(422, "Μη έγκυρο κομμάτι ήχου.")
        ending = None
        frames = clipped = 0
        try:
            if isinstance(s.part, _AacPart) and (why := s.part.dead()):
                _replace_encoder(s, why)  # the route's one bounded wait (≤ ~2 s), once per encoder death
            x, clipped = _clip(raw)
            frames = len(x) // CHANNELS
            pcm = _pcm24(x) if isinstance(s.part, _WavPart) else b""
            estimate = len(pcm) if isinstance(s.part, _WavPart) else frames * AAC_KBPS * 125 // s.sample_rate
            if _free_bytes(s.folder) - estimate < MIN_FREE_WHILE_RECORDING:
                ending = DISK_FULL
            elif isinstance(s.part, _WavPart):
                if not s.part.write(pcm):  # the part is full: the chunk goes, whole, into the next one
                    s.part.close()
                    _open_part(s, "wav", note=NOTE_WAV_NEXT)
                    s.part.write(pcm)
            else:
                s.part.write(x.tobytes())
        except (OSError, RecordingError):
            ending = DISK_ERROR
        if ending is None:  # the counters move only after a successful write
            s.frames += frames
            s.clipped += clipped
            s.next_seq += 1
            return _status(s)
        _session = None
        _finishing += 1
    _finish_detached(s)
    raise RecordingError(409, ending)


def stop(rid: str) -> dict:
    global _session, _finishing
    with _lock:
        s = _current(rid)
        _session = None
        _finishing += 1
    status = _finish_detached(s)
    if s.lost:
        raise RecordingError(409, TAIL_LOST)
    return status


def shutdown() -> None:
    """The app is closing: the open recording's file is finished as a stop finishes it, with `SHUTDOWN_CLOSE_S` (an AAC
    part not done by then is killed, its fragmented file keeps all but its last fragment, and its queue and last
    seconds go to a WAV tail). Idempotent."""
    global _session, _finishing
    with _lock:
        s, _session = _session, None
        if s is None:
            return
        _finishing += 1
    try:
        _quick_close(s)
    except Exception:
        pass
    finally:
        with _lock:
            _finishing -= 1
