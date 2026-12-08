"""«Πακέτο για YouTube»: a set recording's tracklist as YouTube chapters, and an MP4 of the recording with one still picture.

Read-only towards everything but the export folder: the tracklist reads `play_events` and the tracks' shown names; the
video is a NEW file beside the recording (`<recording>-youtube.mp4`, then `-2`, …: never an overwrite), written as a
`.part.mp4` first and linked into its name only once it checks out. The recording itself is only read. Nothing is
uploaded anywhere: the MP4 stays in the export folder for the user to upload himself.

When a recording started is kept in a small JSON file beside it (`<stem>.json`, written by `recorder.start`); a
recording made before that file existed falls back to its name's minute (and, for a WAV, its last write less its
length), and the tracklist says the times are approximate.

The video follows the owner's own recipe (2026-12-05): one still picture at 2 frames a second, libx264 `-tune
stillimage -crf 18`, yuv420p, 2560 × 1440, `-shortest -movflags +faststart`, and the audio COPIED when MP4 can carry it
(the AAC recordings); a WAV recording cannot be copied into MP4 and becomes AAC 320 kbps.
"""
from __future__ import annotations

import json
import os
import re
import subprocess
import tempfile
import threading
import time
import uuid
import wave
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from functools import lru_cache
from pathlib import Path

from .recorder import RECORDING_NAME, RecordingError, _aac_encoder

SIDECAR_VERSION = 1
VIDEO_W, VIDEO_H = 2560, 1440
FRAMERATE = 2
WAV_AAC_KBPS = 320
MIN_CHAPTER_S = 10  # YouTube: every chapter at least 10 s
MIN_CHAPTERS = 3  # YouTube shows chapters only from three
MAX_IMAGE_BYTES = 25 * 1024 * 1024
STALL_S = 120  # no progress line from ffmpeg this long: the render is given up
NAME_FALLBACK_SLACK_S = 65  # a WAV's last write less its length must fall inside its name's minute (plus slack)

NOT_FOUND = "Δεν βρέθηκε το αρχείο της εγγραφής."
BAD_NAME = "Μη έγκυρο όνομα εγγραφής."
NO_FFMPEG = "Δεν βρέθηκε το ffmpeg· το βίντεο δεν φτιάχνεται χωρίς αυτό."
NO_H264 = "Το ffmpeg αυτής της εγκατάστασης δεν έχει κωδικοποιητή H.264· το βίντεο δεν φτιάχνεται."
RECORDING = "Γίνεται εγγραφή. Το βίντεο φτιάχνεται όταν τελειώσει."
CONVERTING = "Μια εγγραφή μετατρέπεται ακόμα σε AAC. Δοκίμασε ξανά σε λίγο."
BUSY = "Φτιάχνεται ήδη ένα βίντεο. Περίμενε να τελειώσει ή σταμάτησέ το."
BAD_IMAGE = "Η εικόνα πρέπει να είναι PNG ή JPEG, έως 25 MB."
FAILED = "Το βίντεο δεν φτιάχτηκε· η εγγραφή έμεινε όπως ήταν."
STALLED = "Το ffmpeg σταμάτησε να προχωρά· το βίντεο δεν φτιάχτηκε."
STILL_FAILED = "Δεν φτιάχτηκε η εικόνα του βίντεο από την κυματομορφή."


def sidecar_path(recording: Path) -> Path:
    """`CrateMind-recording-….json` beside the recording: one per recording, kept when the WAV becomes AAC (same stem)."""
    return recording.with_name(recording.stem + ".json")


def write_sidecar(recording: Path, started_at: datetime, sample_rate: int) -> None:
    """A new file (exclusive create) beside a recording that has just started; a failure only costs exact chapter times."""
    data = {"version": SIDECAR_VERSION, "started_at": started_at.astimezone(UTC).isoformat(timespec="milliseconds"),
            "sample_rate": sample_rate}
    try:
        with open(sidecar_path(recording), "x", encoding="utf-8") as handle:
            json.dump(data, handle)
    except OSError:
        pass


def _name_minute(name: str) -> datetime | None:
    """The local minute a recording's name carries, as UTC."""
    match = re.match(r"CrateMind-recording-(\d{4}-\d{2}-\d{2}_\d{2}-\d{2})", name)
    if not match:
        return None
    return datetime.strptime(match.group(1), "%Y-%m-%d_%H-%M").astimezone().astimezone(UTC)


def _wav_seconds(path: Path) -> float | None:
    try:
        with wave.open(str(path), "rb") as w:
            return w.getnframes() / w.getframerate()
    except (OSError, wave.Error, EOFError, ZeroDivisionError):
        return None


def recording_seconds(path: Path, ffprobe: str | None) -> float | None:
    if path.suffix == ".wav":
        return _wav_seconds(path)
    from .recorder import _probe_seconds

    return _probe_seconds(ffprobe, path)


def recording_start(path: Path, seconds: float | None) -> tuple[datetime | None, bool]:
    """(UTC start, approximate). The sidecar's time is exact; without it a WAV's last write less its length when that
    falls inside the name's minute, else the name's minute itself."""
    try:
        data = json.loads(sidecar_path(path).read_text(encoding="utf-8"))
        started = datetime.fromisoformat(data["started_at"])
        if started.tzinfo is not None:
            return started.astimezone(UTC), False
    except (OSError, ValueError, KeyError, TypeError):
        pass
    minute = _name_minute(path.name)
    if minute is None:
        return None, True
    if path.suffix == ".wav" and seconds is not None:
        try:
            guess = datetime.fromtimestamp(path.stat().st_mtime, UTC) - timedelta(seconds=seconds)
        except OSError:
            guess = None
        if guess is not None and minute - timedelta(seconds=5) <= guess <= minute + timedelta(seconds=NAME_FALLBACK_SLACK_S):
            return guess, True
    return minute, True


def recording_file(folder: Path, name: str) -> Path:
    if type(name) is not str or not RECORDING_NAME.fullmatch(name):
        raise RecordingError(422, BAD_NAME)
    path = folder / name
    if path.is_symlink() or not path.is_file():
        raise RecordingError(404, NOT_FOUND)
    return path


def list_recordings(folder: Path, ffprobe: str | None) -> list[dict]:
    """The recordings in the export folder, newest first (by name: the name carries the start minute)."""
    try:
        names = [entry.name for entry in folder.iterdir() if RECORDING_NAME.fullmatch(entry.name)]
    except OSError:
        return []
    out = []
    for name in sorted(names, reverse=True):
        path = folder / name
        if path.is_symlink() or not path.is_file():
            continue
        if path.suffix == ".wav" and path.with_suffix(".m4a").exists():
            continue  # a conversion under way: the AAC file is the recording once it checks out
        seconds = recording_seconds(path, ffprobe)
        started, approximate = recording_start(path, seconds)
        out.append({"file": name, "seconds": seconds, "started_at": started.isoformat() if started else None,
                    "approximate": approximate, "audio": "aac" if path.suffix == ".m4a" else "wav",
                    "bytes": path.stat().st_size})
    return out


# --- the tracklist ---------------------------------------------------------------------------------------------------


@dataclass
class Chapter:
    seconds: float
    track_id: int
    label: str


def stamp(seconds: float) -> str:
    """YouTube's stamps: m:ss under an hour, h:mm:ss from an hour up."""
    whole = max(0, int(seconds))
    hours, rest = divmod(whole, 3600)
    minutes, secs = divmod(rest, 60)
    return f"{hours}:{minutes:02d}:{secs:02d}" if hours else f"{minutes}:{secs:02d}"


def chapters(plays: list[tuple[float, float | None, int, str]], length: float | None) -> list[Chapter]:
    """Chapters from plays as (start, end, track id, label), times in seconds from the recording's start.

    A play counts when it was heard inside the recording (it ends after the start, and starts before the end). Sorted
    by start, clamped at 0; the same track twice in a row is one chapter; a chapter shorter than `MIN_CHAPTER_S` gives
    way to the next one; the first starts at 0:00 (YouTube needs it there)."""
    heard = sorted(
        (max(0.0, start), track_id, label) for start, end, track_id, label in plays
        if (end is None or end > 0) and (length is None or start < length))
    out: list[Chapter] = []
    for start, track_id, label in heard:
        if out and out[-1].track_id == track_id:
            continue
        if out and start - out[-1].seconds < MIN_CHAPTER_S:
            out.pop()
            if out and out[-1].track_id == track_id:
                continue
        out.append(Chapter(start, track_id, label))
    if length is not None and len(out) > 1 and length - out[-1].seconds < MIN_CHAPTER_S:
        out.pop()
    if out:
        out[0].seconds = 0.0
    return out


def chapter_text(items: list[Chapter]) -> str:
    return "\n".join(f"{stamp(item.seconds)} {item.label}" for item in items)


def _utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def _label(artist: str | None, title: str | None, track) -> str:
    title = (title or "").strip() or Path(track.absolute_path or "").stem or f"#{track.id}"
    artist = (artist or "").strip()
    return f"{artist} - {title}" if artist else title


def tracklist(session, folder: Path, name: str, ffprobe: str | None) -> dict:
    from sqlalchemy import func
    from sqlmodel import select

    from ..models import PlayEvent, Track
    from .canonical_library import overlay

    path = recording_file(folder, name)
    seconds = recording_seconds(path, ffprobe)
    started, approximate = recording_start(path, seconds)
    notes: list[str] = []
    items: list[Chapter] = []
    if started is not None:
        end = started + timedelta(seconds=seconds if seconds is not None else 24 * 3600)
        day = timedelta(days=1)
        played = func.julianday(PlayEvent.played_at)
        rows = session.exec(
            select(PlayEvent, Track).join(Track, Track.id == PlayEvent.track_id)
            .where(played >= func.julianday((started - day).strftime("%Y-%m-%d %H:%M:%S")),
                   played <= func.julianday(end.strftime("%Y-%m-%d %H:%M:%S.%f")))
        ).all()
        # The names the lists show (the history page's own projection): «Καθαρά ονόματα» when it is on, and the tidy
        # titles («(Original Mix)» hidden) in any case. An export keeps stored names; a YouTube description is a list.
        shown = overlay([track.model_dump(mode="json") for track in {t.id: t for _e, t in rows}.values()], session)
        names = {row["id"]: (row.get("artist"), row.get("title")) for row in shown}
        plays = []
        for event, track in rows:
            begin = _utc(event.played_at)
            if begin is None:
                continue
            finish = _utc(event.ended_at)
            artist, title = names.get(track.id, (track.artist, track.title))
            plays.append(((begin - started).total_seconds(),
                          (finish - started).total_seconds() if finish is not None else None,
                          track.id, _label(artist, title, track)))
        items = chapters(plays, seconds)
    if approximate:
        notes.append("Η ώρα έναρξης αυτής της εγγραφής δεν κρατήθηκε (εγγραφή παλαιότερης έκδοσης): οι χρόνοι είναι "
                     "κατά προσέγγιση, έως ένα λεπτό. Διόρθωσέ τους πριν τους αντιγράψεις.")
    if not items:
        notes.append("Δεν βρέθηκαν tracks του «Ιστορικού» μέσα στην εγγραφή. Γράψε τη λίστα με το χέρι.")
    elif len(items) < MIN_CHAPTERS:
        notes.append("Το YouTube δείχνει κεφάλαια μόνο με τρία ή περισσότερα· εδώ είναι λιγότερα.")
    return {"file": name, "seconds": seconds, "started_at": started.isoformat() if started else None,
            "approximate": approximate, "chapters": [{"seconds": c.seconds, "track_id": c.track_id, "label": c.label}
                                                     for c in items],
            "text": chapter_text(items), "youtube_ready": len(items) >= MIN_CHAPTERS, "notes": notes}


# --- the still picture and the video ---------------------------------------------------------------------------------


def waveform_png(ffmpeg: str | None, path: Path, width: int = 2400, height: int = 480) -> bytes:
    """The whole recording's waveform as a white PNG on a transparent ground (the page tints it)."""
    if not ffmpeg:
        raise RecordingError(409, NO_FFMPEG)
    command = [ffmpeg, "-hide_banner", "-nostdin", "-loglevel", "error", "-i", str(path), "-filter_complex",
               f"aformat=channel_layouts=mono,showwavespic=s={width}x{height}:colors=white:draw=full", "-frames:v", "1",
               "-f", "image2pipe", "-c:v", "png", "-"]
    try:
        done = subprocess.run(command, capture_output=True, timeout=10 * 60)
    except (OSError, subprocess.SubprocessError) as error:
        raise RecordingError(409, STILL_FAILED) from error
    if done.returncode != 0 or not done.stdout.startswith(b"\x89PNG"):
        raise RecordingError(409, STILL_FAILED)
    return done.stdout


def image_kind(data: bytes) -> str | None:
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if data.startswith(b"\xff\xd8\xff"):
        return "jpg"
    return None


@lru_cache(maxsize=4)
def _encoders(ffmpeg: str) -> str:
    try:
        return subprocess.run([ffmpeg, "-hide_banner", "-encoders"], capture_output=True, text=True, timeout=20).stdout
    except (OSError, subprocess.SubprocessError):
        return ""


def video_codec(ffmpeg: str) -> list[str] | None:
    """The owner's libx264 settings; another H.264 encoder only where this ffmpeg has no libx264 (the Windows build,
    an LGPL one, may have none): a modest fixed bitrate, since a still picture needs little."""
    listed = _encoders(ffmpeg)
    if re.search(r"\blibx264\b", listed):
        # psy-trellis off (stillimage sets 0.7): with it every repeated frame re-coded the picture's fine grain, about
        # 8 KB a frame, 90 MB over 90 minutes; without it 0.5 KB, and the picture measured closer to its source.
        return ["-c:v", "libx264", "-tune", "stillimage", "-crf", "18", "-pix_fmt", "yuv420p", "-x264-params", "psy-rd=1.0,0.0"]
    for name in ("h264_videotoolbox", "h264_mf", "libopenh264"):
        if re.search(rf"\b{name}\b", listed):
            return ["-c:v", name, "-b:v", "400k", "-pix_fmt", "yuv420p"]
    return None


def video_command(ffmpeg: str, still: Path, source: Path, target: Path, codec: list[str], seconds: float | None = None) -> list[str]:
    """The owner's recipe: the still looped at 2 frames a second, scaled down only when larger than 2560 × 1440, centred
    on black; the audio copied from an AAC recording, AAC 320 kbps from a WAV. The loop stops a second after the
    recording's length: `-shortest` alone ran a 12 s WAV's video to 43 s (the encoders' buffering), and a picture a
    second longer than the sound leaves the sound the shorter stream, so no audio packet is cut."""
    loop = ["-t", f"{seconds + 1:.3f}"] if seconds else []
    fit = (f"scale=w='min({VIDEO_W},iw)':h='min({VIDEO_H},ih)':force_original_aspect_ratio=decrease,"
           f"pad={VIDEO_W}:{VIDEO_H}:(ow-iw)/2:(oh-ih)/2:black,setsar=1")
    audio = ["-c:a", "copy"] if source.suffix == ".m4a" else ["-c:a", _aac_encoder(ffmpeg), "-b:a", f"{WAV_AAC_KBPS}k"]
    return [ffmpeg, "-hide_banner", "-nostdin", "-loglevel", "error", "-n",
            "-loop", "1", "-framerate", str(FRAMERATE), *loop, "-i", str(still), "-i", str(source),
            "-map", "0:v", "-map", "1:a", "-vf", fit, *codec, *audio,
            "-shortest", "-movflags", "+faststart", "-progress", "pipe:1", "-nostats", "-f", "mp4", str(target)]


def video_name(recording: Path, n: int) -> str:
    return f"{recording.stem}-youtube{'' if n < 2 else f'-{n}'}.mp4"


@dataclass
class _Job:
    id: str
    source: str
    output: str
    total: float | None
    copy_audio: bool
    state: str = "running"  # running, done, failed, stopped
    done_seconds: float = 0.0
    message: str | None = None
    process: subprocess.Popen | None = None
    stop: threading.Event = field(default_factory=threading.Event)
    thread: threading.Thread | None = None


_lock = threading.Lock()
_job: _Job | None = None


def rendering() -> bool:
    """Is a set video being made right now? «Εγκατάσταση τώρα» asks before it closes the app while one is."""
    job = _job
    return job is not None and job.state == "running"


def _status(job: _Job | None) -> dict:
    if job is None:
        return {"state": "idle"}
    share = None
    if job.total:
        share = 1.0 if job.state == "done" else min(0.99, job.done_seconds / job.total)
    return {"state": job.state, "id": job.id, "source": job.source, "output": job.output, "seconds": job.total,
            "done_seconds": job.done_seconds, "share": share, "copy_audio": job.copy_audio, "message": job.message}


def status() -> dict:
    return _status(_job)


def _free_name(folder: Path, recording: Path) -> str:
    for n in range(1, 100):
        name = video_name(recording, n)
        if not (folder / name).exists() and not (folder / (Path(name).stem + ".part.mp4")).exists():
            return name
    raise RecordingError(409, "Δεν βρέθηκε ελεύθερο όνομα αρχείου για το βίντεο.")


def start(folder: Path, name: str, image: bytes | None, ffmpeg: str | None, ffprobe: str | None) -> dict:
    """Starts the render in a thread of its own; the answer is the job's status. Refused while a recording runs or
    converts, while another video is made, and without ffmpeg or an H.264 encoder."""
    from . import recorder

    global _job
    path = recording_file(folder, name)
    if image is not None and (len(image) > MAX_IMAGE_BYTES or image_kind(image) is None):
        raise RecordingError(422, BAD_IMAGE)
    if not ffmpeg:
        raise RecordingError(409, NO_FFMPEG)
    codec = video_codec(ffmpeg)
    if codec is None:
        raise RecordingError(409, NO_H264)
    if recorder.active():
        raise RecordingError(409, RECORDING)
    if recorder.converting():
        raise RecordingError(409, CONVERTING)
    with _lock:
        if rendering():
            raise RecordingError(409, BUSY)
        output = _free_name(folder, path)
        job = _Job(id=uuid.uuid4().hex, source=name, output=output, total=recording_seconds(path, ffprobe),
                   copy_audio=path.suffix == ".m4a")
        job.thread = threading.Thread(target=_run, args=(job, folder, path, image, ffmpeg, ffprobe, codec),
                                      name="set-video", daemon=True)
        _job = job
        job.thread.start()
        return _status(job)


def stop() -> dict:
    """Stops a render under way; its partial file is deleted. Nothing to stop answers the last status."""
    job = _job
    if job is not None and job.state == "running":
        job.stop.set()
        process = job.process
        if process is not None and process.poll() is None:
            process.terminate()
        if job.thread is not None:
            job.thread.join(timeout=15)
    return status()


def _still(job: _Job, workdir: Path, path: Path, image: bytes | None, ffmpeg: str) -> Path:
    if image is not None:
        still = workdir / f"still.{image_kind(image)}"
        still.write_bytes(image)
        return still
    # No picture from the page: the recording's waveform on black, made by ffmpeg alone.
    still = workdir / "still.png"
    command = [ffmpeg, "-hide_banner", "-nostdin", "-loglevel", "error", "-i", str(path), "-filter_complex",
               f"aformat=channel_layouts=mono,showwavespic=s=2240x560:colors=0x5ee7ff:draw=full,"
               f"pad={VIDEO_W}:{VIDEO_H}:(ow-iw)/2:(oh-ih)/2:0x0b0d12", "-frames:v", "1", str(still)]
    job.process = subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    job.process.wait()
    if job.process.returncode != 0 or not still.is_file():
        raise RecordingError(409, STILL_FAILED)
    return still


def _encode(job: _Job, command: list[str]) -> bool:
    """Runs ffmpeg, reading its progress lines; False when stopped or stalled."""
    process = subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                               text=True, bufsize=1)
    job.process = process
    last = [time.monotonic()]

    def watch():
        while process.poll() is None:
            if job.stop.is_set() or time.monotonic() - last[0] > STALL_S:
                if not job.stop.is_set():
                    job.message = STALLED
                process.terminate()
                return
            time.sleep(0.5)

    watcher = threading.Thread(target=watch, daemon=True)
    watcher.start()
    assert process.stdout is not None
    for line in process.stdout:
        last[0] = time.monotonic()
        key, _, value = line.strip().partition("=")
        if key == "out_time_us" and value.lstrip("-").isdigit():
            job.done_seconds = max(job.done_seconds, int(value) / 1e6)
    process.wait()
    watcher.join(timeout=2)
    return process.returncode == 0 and not job.stop.is_set() and job.message is None


def _place(partial: Path, target: Path) -> bool:
    """Gives the finished file its name, never over a file that has it: a hard link where the disk has them, else a
    rename after a check (exFAT, say, has no links)."""
    try:
        os.link(partial, target)
    except FileExistsError:
        return False
    except OSError:
        if target.exists():
            return False
        os.rename(partial, target)
        return True
    partial.unlink(missing_ok=True)
    return True


def _run(job: _Job, folder: Path, path: Path, image: bytes | None, ffmpeg: str, ffprobe: str | None, codec: list[str]):
    from .recorder import _probe_seconds

    partial = folder / (Path(job.output).stem + ".part.mp4")
    try:
        with tempfile.TemporaryDirectory(prefix="cratemind-set-video-") as tmp:
            still = _still(job, Path(tmp), path, image, ffmpeg)
            if job.stop.is_set():
                raise RecordingError(409, "stopped")
            ok = _encode(job, video_command(ffmpeg, still, path, partial, codec, job.total))
        if ok and job.total is not None:
            probed = _probe_seconds(ffprobe, partial)
            ok = probed is None or abs(probed - job.total) <= 2.0
        if not ok or not partial.is_file():
            raise RecordingError(409, job.message or FAILED)
        for n in range(1, 100):
            target = folder / video_name(path, n)
            if _place(partial, target):
                job.output = target.name
                break
        else:
            raise RecordingError(409, FAILED)
        job.state = "done"
        job.done_seconds = job.total or job.done_seconds
    except (RecordingError, OSError, subprocess.SubprocessError) as error:
        partial.unlink(missing_ok=True)
        if job.stop.is_set():
            job.state, job.message = "stopped", None
        else:
            job.state = "failed"
            job.message = error.detail if isinstance(error, RecordingError) else FAILED
    finally:
        job.process = None
