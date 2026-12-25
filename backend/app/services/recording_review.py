"""«Αναφορά ηχογράφησης»: an honest review of a finished set recording (the master bus as WAV or AAC in the export folder).

One ffmpeg pass reads the recording (never writes it): ebur128 logs the short-term loudness every 100 ms and the
integrated loudness, range and true peak at the end, and the same decode is piped out as float samples, whose peaks
are read per 100 ms block here. From those blocks: the moments that clip (a peak within 0.1 dB of full scale), the
stretches pinned at the safety limiter's -1 dBFS sample-peak ceiling (`frontend/src/lib/audio/masterBus.ts`), the time
over that ceiling, and the silences (under -60 dBFS for more than a second; digital zero told apart). The measurement
is kept as a small JSON file in CrateMind's own cache folder (`cache/recording-reviews/<file name>.json`, keyed by the
file's size and modified time), never beside the recording and never in a table: no schema change.

The plays are read when the report is asked for, so a play deleted from «Ιστορικό» since leaves the report. The plays
inside the recording's time window give the tracks as bands and each transition window (the incoming track's start
to the outgoing track's end): each track's own level (the median while it plays alone) and the lowest inside the
window; a jump between the two tracks or a dip inside the window of 3 LU or more is flagged with its time (a dip
across a pause between two plays only when no silence was found there: a pause is a play that dropped under -40 dB,
not always a silence). Where the recording started is read from a start file beside it when one exists
(`<stem>.json` with `started_at`), else from the file: a WAV's last write less its length, an AAC file converted at
the stop before live AAC by its creation less its length, each only when it lands inside the minute the
name carries; else that minute itself, and the report says the times are approximate.

One measurement runs at a time, in a thread of its own, at a lower priority, with progress and a stop, and waits
while a two-deck set plays (`deck_rescue.deck_playing`, as the analysis does).
"""
from __future__ import annotations

import json
import math
import os
import re
import statistics
import subprocess
import threading
import time
import wave
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from pathlib import Path

import numpy as np

from .recorder import RECORDING_NAME, RecordingError

METHOD = 1
BLOCK_S = 0.1
CURVE_STEP_S = 3.0  # one short-term loudness value (the 3 s window ending there) every 3 s
SILENCE_DBFS = -60.0
SILENCE_MIN_S = 1.0
CLIP_DBFS = -0.1
CEILING_DBFS = -1.0  # the safety limiter's sample-peak ceiling
PINNED_DBFS = -1.5  # peaks within half a dB of the ceiling: the limiter is holding the sound down
OVER_DBFS = -0.95  # peaks above the ceiling (a little room for rounding)
PINNED_MIN_S = 10.0
MERGE_GAP_S = 1.0
PINNED_GAP_S = 5.0  # one long squeeze with short breaths is one moment, not ten
GAP_S = 1.0  # the outgoing track ended this long before the incoming one came in: a pause, not a blend
STEP_LU = 3.0
LEVEL_MIN_POINTS = 4  # 12 s of a track alone
DIP_LU = 3.0
SILENT_LUFS = -70.0
NAME_SLACK_BEFORE_S = 5
NAME_SLACK_AFTER_S = 65
MOMENTS_MAX = 200  # full-scale peaks listed (clips, or the AAC encoder's peaks); every other moment always is
PAUSE_POLL_S = 0.2
TIMEOUT_S = 3 * 3600

BAD_NAME = "Μη έγκυρη εγγραφή."
NOT_FOUND = "Δεν βρέθηκε το αρχείο της εγγραφής."
NO_FFMPEG = "Δεν βρέθηκε το ffmpeg· η αναφορά δεν γίνεται."
BUSY = "Αναλύεται ήδη μια εγγραφή· περίμενε να τελειώσει ή σταμάτησέ την."
RECORDING_NOW = "Η εγγραφή συνεχίζεται ακόμα· η αναφορά γίνεται όταν σταματήσει."
FINISHING = "Μια εγγραφή κλείνει ακόμα· δοκίμασε ξανά σε λίγα δευτερόλεπτα."
FAILED = "Η ανάλυση της εγγραφής απέτυχε· το αρχείο δεν διαβάστηκε ολόκληρο."
NOT_MEASURED = "Η εγγραφή δεν έχει αναλυθεί ακόμα."

_SHORT_TERM = re.compile(r"\bt:\s*([0-9.]+)\s+TARGET:\S+ LUFS\s+M:\s*(-?[0-9.inf]+)\s+S:\s*(-?[0-9.inf]+)")
_SUMMARY_I = re.compile(r"^\s*I:\s*(\S+)\s+LUFS", re.MULTILINE)
_SUMMARY_LRA = re.compile(r"^\s*LRA:\s*(\S+)\s+LU", re.MULTILINE)
_SUMMARY_PEAK = re.compile(r"^\s*Peak:\s*(\S+)\s+dBFS", re.MULTILINE)
_NAME_MINUTE = re.compile(r"CrateMind-recording-([0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{2}-[0-9]{2})", re.ASCII)


# --- the recording's file and start ---------------------------------------------------------------------------------


def recording_file(folder: Path, name: str) -> Path:
    if type(name) is not str or not RECORDING_NAME.fullmatch(name):
        raise RecordingError(422, BAD_NAME)
    path = folder / name
    if path.is_symlink() or not path.is_file():
        raise RecordingError(404, NOT_FOUND)
    return path


def name_minutes(name: str) -> list[datetime]:
    """The local minute the name carries, as UTC (two in the hour a clock goes back, none for a date that is not)."""
    match = _NAME_MINUTE.match(name)
    if not match:
        return []
    out: list[datetime] = []
    try:
        local = datetime.strptime(match.group(1), "%Y-%m-%d_%H-%M")
        for fold in (0, 1):
            moment = local.replace(fold=fold).astimezone().astimezone(UTC)
            if moment not in out:
                out.append(moment)
    except (ValueError, OSError, OverflowError):
        return []
    return out


def recording_seconds(path: Path, ffprobe: str | None) -> float | None:
    if path.suffix == ".wav":
        try:
            with wave.open(str(path), "rb") as w:
                return w.getnframes() / w.getframerate()
        except (OSError, wave.Error, EOFError, RuntimeError, ZeroDivisionError):
            return None
    from .recorder import _probe_seconds

    return _probe_seconds(ffprobe, path)


def recording_start(path: Path, seconds: float | None) -> tuple[datetime | None, str]:
    """(UTC start, how it is known): "exact" from a start file beside the recording, "file" from the file's own
    times (within about two seconds), "minute" from the name alone (within a minute), "unknown"."""
    try:
        data = json.loads(path.with_name(path.stem + ".json").read_text(encoding="utf-8"))
        started = datetime.fromisoformat(data["started_at"])
        if started.tzinfo is not None:
            return started.astimezone(UTC), "exact"
    except (OSError, ValueError, KeyError, TypeError):
        pass
    minutes = name_minutes(path.name)
    if not minutes:
        return None, "unknown"
    if seconds is not None:
        try:
            info = path.stat()
            # A WAV is last written at its stop; an AAC file without a start file was converted at the stop (before
            # live AAC). A live AAC file always has its start file.
            moment = info.st_mtime if path.suffix == ".wav" else getattr(info, "st_birthtime", None)
            guess = datetime.fromtimestamp(moment, UTC) - timedelta(seconds=seconds) if moment else None
        except (OSError, OverflowError, ValueError):
            guess = None
        for minute in minutes:
            if guess is not None and (minute - timedelta(seconds=NAME_SLACK_BEFORE_S) <= guess
                                      <= minute + timedelta(seconds=NAME_SLACK_AFTER_S)):
                return guess, "file"
    return minutes[0], "minute"


# --- the measurement ------------------------------------------------------------------------------------------------


def _db(value: float) -> float:
    return 20 * math.log10(value) if value > 0 else -math.inf


def _runs(mask: np.ndarray, block_s: float, merge_gap_s: float = 0.0) -> list[tuple[float, float]]:
    """(start, end) in seconds of each run of True blocks, runs closer than `merge_gap_s` joined."""
    if not mask.size:
        return []
    padded = np.concatenate(([False], mask, [False]))
    edges = np.flatnonzero(np.diff(padded.astype(np.int8)))
    runs: list[list[float]] = []
    for start, end in zip(edges[::2], edges[1::2]):
        s, e = start * block_s, end * block_s
        if runs and s - runs[-1][1] <= merge_gap_s + 1e-9:
            runs[-1][1] = e
        else:
            runs.append([s, e])
    return [(round(s, 2), round(e, 2)) for s, e in runs]


def analyse_blocks(peaks: np.ndarray, block_s: float = BLOCK_S) -> dict:
    """The sample peak (linear, the louder channel) of every block → clips, pinned stretches, silences, totals."""
    peaks = np.asarray(peaks, dtype=np.float64)
    with np.errstate(divide="ignore"):
        level = 20 * np.log10(peaks)
    clips = [(s, e, round(float(level[int(round(s / block_s)):int(round(e / block_s))].max()), 2))
             for s, e in _runs(level >= CLIP_DBFS, block_s, MERGE_GAP_S)]
    held = level >= PINNED_DBFS
    # A stretch is joined across short breaths, so it also says how long the limiter held inside it: that, summed, is
    # part of `seconds_at_ceiling`, while the stretches' lengths are not.
    pinned = [(s, e, round(float(np.count_nonzero(held[int(round(s / block_s)):int(round(e / block_s))])) * block_s, 1))
              for s, e in _runs(held, block_s, PINNED_GAP_S) if e - s >= PINNED_MIN_S]
    silences = []
    for s, e in _runs(level < SILENCE_DBFS, block_s):
        if e - s > SILENCE_MIN_S:
            stretch = peaks[int(round(s / block_s)):int(round(e / block_s))]
            silences.append((s, e, bool(stretch.size and not stretch.any())))
    return {
        "clips": clips,
        "pinned": pinned,
        "silences": silences,
        "seconds_at_ceiling": round(float(np.count_nonzero(held)) * block_s, 1),
        "seconds_over_ceiling": round(float(np.count_nonzero(level > OVER_DBFS)) * block_s, 1),
        "seconds_clipped": round(float(np.count_nonzero(level >= CLIP_DBFS)) * block_s, 1),
        "sample_peak_dbfs": round(float(level.max()), 2) if level.size and math.isfinite(level.max()) else None,
    }


def short_term_curve(log: str, step_s: float = CURVE_STEP_S) -> list[float | None]:
    """ebur128's short-term loudness at every `step_s` (the window that ends there); None under its -70 LUFS gate."""
    values: dict[int, float] = {}
    for match in _SHORT_TERM.finditer(log):
        t, s = float(match.group(1)), match.group(3)
        k = round(t / step_s)
        if k >= 1 and abs(t - k * step_s) < BLOCK_S / 2:
            try:
                value = float(s)
            except ValueError:
                continue
            values[k] = value
    if not values:
        return []
    return [round(values[k], 1) if k in values and values[k] > SILENT_LUFS else None
            for k in range(1, max(values) + 1)]


def parse_summary(log: str) -> dict:
    _, found, summary = log.rpartition("Summary:")
    if not found:
        raise ValueError("missing loudness summary")

    def number(pattern: re.Pattern, text: str) -> float | None:
        hit = pattern.search(text)
        try:
            value = float(hit.group(1)) if hit else None
        except ValueError:
            return None
        return value if value is not None and math.isfinite(value) else None

    integrated = number(_SUMMARY_I, summary)
    peaks = [float(v) for v in _SUMMARY_PEAK.findall(summary) if _finite(v)]
    return {"integrated_lufs": integrated if integrated is not None and integrated > SILENT_LUFS else None,
            "loudness_range_lu": number(_SUMMARY_LRA, summary),
            "true_peak_dbtp": peaks[-1] if peaks else None}


def _finite(text: str) -> bool:
    try:
        return math.isfinite(float(text))
    except ValueError:
        return False


def ffmpeg_command(ffmpeg: str, path: Path, sample_rate: int | None) -> list[str]:
    # The output rate is always named: every time below is counted at it, and an ebur128 that resamples to 48 kHz
    # (older builds did) would otherwise stretch every time of a 44.1 kHz recording by 8.8%.
    return [ffmpeg, "-nostdin", "-hide_banner", "-nostats", "-v", "info", "-i", str(path), "-map", "0:a:0", "-vn",
            "-af", "ebur128=peak=true:framelog=info", "-f", "f32le", "-ac", "2", "-ar", str(sample_rate or 48000),
            "pipe:1"]


def probe_rate(ffprobe: str | None, path: Path) -> int | None:
    if path.suffix == ".wav":
        try:
            with wave.open(str(path), "rb") as w:
                return w.getframerate()
        except (OSError, wave.Error, EOFError, RuntimeError):
            pass
    if not ffprobe:
        return None
    try:
        out = subprocess.run([ffprobe, "-v", "error", "-select_streams", "a:0", "-show_entries", "stream=sample_rate",
                              "-of", "csv=p=0", str(path)], capture_output=True, encoding="utf-8", errors="replace", timeout=60,
                             stdin=subprocess.DEVNULL,
                             creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)).stdout.strip()
        rate = int(out.splitlines()[0]) if out else 0
        return rate if 8000 <= rate <= 384000 else None
    except (OSError, subprocess.SubprocessError, ValueError):
        return None


class Stopped(Exception):
    pass


def measure(path: Path, ffmpeg: str, ffprobe: str | None, seconds: float | None = None,
            progress=lambda share: None, stopped=lambda: False, paused=lambda: False) -> dict:
    """One read of the recording → the measurement (no plays). Raises Stopped, or RecordingError on a failed read.
    While `paused()` the read waits between chunks (ffmpeg then waits on the full pipe)."""
    rate = probe_rate(ffprobe, path)
    command = ffmpeg_command(ffmpeg, path, rate)
    rate = rate or 48000
    block = max(1, int(round(rate * BLOCK_S)))
    process = subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                               creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    try:  # below the decks and the page: a review is never in a hurry
        os.setpriority(os.PRIO_PROCESS, process.pid, 10)
    except (AttributeError, OSError):
        pass
    log: list[str] = []
    reader = threading.Thread(target=lambda: log.extend(line.decode("utf-8", "replace") for line in process.stderr),
                              daemon=True)
    reader.start()
    peaks: list[np.ndarray] = []
    carry = np.zeros(0, dtype=np.float32)
    frame_bytes = 4 * 2
    chunk_blocks = 600  # one minute at a time
    read_frames = 0
    try:
        while True:
            if stopped():
                raise Stopped()
            while paused():
                if stopped():
                    raise Stopped()
                time.sleep(PAUSE_POLL_S)
            raw = process.stdout.read(block * chunk_blocks * frame_bytes)
            if not raw:
                break
            samples = np.frombuffer(raw[: len(raw) - len(raw) % frame_bytes], dtype="<f4")
            samples = np.abs(np.nan_to_num(samples, nan=0.0, posinf=1e3, neginf=1e3))
            frames = samples.reshape(-1, 2).max(axis=1)
            read_frames += frames.size
            joined = np.concatenate((carry, frames)) if carry.size else frames
            whole = joined.size - joined.size % block
            if whole:
                peaks.append(joined[:whole].reshape(-1, block).max(axis=1))
            carry = joined[whole:]
            if seconds:
                progress(min(0.99, read_frames / rate / seconds))
        if carry.size:
            peaks.append(np.array([carry.max()], dtype=np.float32))
        process.wait(timeout=TIMEOUT_S)
        reader.join(timeout=60)
    except BaseException:
        process.kill()
        process.wait()
        raise
    finally:
        for stream in (process.stdout, process.stderr):
            try:
                stream.close()
            except OSError:
                pass
    text = "".join(log)
    if process.returncode != 0:
        raise RecordingError(409, FAILED)
    try:
        summary = parse_summary(text)
    except ValueError as error:
        raise RecordingError(409, FAILED) from error
    blocks = np.concatenate(peaks) if peaks else np.zeros(0, dtype=np.float32)
    total = round(read_frames / rate, 2)
    return {"method": METHOD, "seconds": total, "sample_rate": rate, **summary,
            "curve_step_s": CURVE_STEP_S, "curve": short_term_curve(text), **analyse_blocks(blocks)}


# --- the plays and the transitions ----------------------------------------------------------------------------------


@dataclass
class Span:
    play_id: int
    track_id: int
    deck: str | None
    start: float  # seconds into the recording (may be negative: playing when REC was pressed)
    end: float | None
    label: str = ""
    extra: dict = field(default_factory=dict)


def _points(curve: list[float | None], step: float, lo: float, hi: float) -> list[float | None]:
    """The curve's values whose 3 s window lies inside [lo, hi]."""
    out = []
    for i, value in enumerate(curve):
        t = (i + 1) * step
        if t - step >= lo - 1e-6 and t <= hi + 1e-6:
            out.append(value)
    return out


def track_levels(spans: list[Span], curve: list[float | None], seconds: float, step: float = CURVE_STEP_S) -> list[float | None]:
    """Each play's own level: the median short-term loudness while it plays alone (no other play overlapping), at
    least 12 s of it; None when it never plays alone that long. A median of the whole solo stretch is not moved by a
    breakdown, as a 30 s window before a hand-over was (measured on twelve stand-in sets of the owner's tracks: the
    30 s windows flagged 10 hand-overs that were fine; the medians none)."""
    ordered = sorted(spans, key=lambda s: (s.start, s.play_id))
    levels = []
    for n, span in enumerate(ordered):
        lo = max(span.start, ordered[n - 1].end if n and ordered[n - 1].end is not None else -math.inf, 0.0)
        later = [s.start for s in ordered[n + 1:]]
        hi = min(span.end if span.end is not None else (later[0] if later else seconds), min(later, default=math.inf), seconds)
        heard = [v for v in _points(curve, step, lo, hi) if v is not None]
        levels.append(round(statistics.median(heard), 1) if len(heard) >= LEVEL_MIN_POINTS else None)
    return levels


def transitions(spans: list[Span], curve: list[float | None], seconds: float, step: float = CURVE_STEP_S,
                silences=()) -> list[dict]:
    """Each hand-over between two plays that follow each other (by start): its window (the incoming track's start to
    the outgoing track's end), each track's own level (`track_levels`), and the second-lowest 3 s value inside the
    window (one value alone may be a beat's gap). Flags: the incoming track 3 LU or more louder or quieter than the
    outgoing one, and a dip of 3 LU or more under the quieter of the two inside the window. Across a pause (the
    outgoing track ended over a second before the incoming one came in) the dip is left to the silence when one of
    `silences` ((start, end, …) in seconds) lies in the pause; otherwise it stays: a play ends when its deck drops
    under -40 dB, so a pause can be a quiet hole that is no silence."""
    ordered = sorted(spans, key=lambda s: (s.start, s.play_id))
    levels = dict(zip((s.play_id for s in ordered), track_levels(ordered, curve, seconds, step)))
    result = []
    for out, inc in zip(ordered, ordered[1:]):
        if out.track_id == inc.track_id:
            continue
        out_end = out.end if out.end is not None else inc.start
        w0, w1 = min(inc.start, out_end), max(inc.start, out_end)
        if w1 < 0 or w0 > seconds:
            continue
        before, after = levels[out.play_id], levels[inc.play_id]
        # Every 3 s value whose window touches the hand-over (one value for a cut).
        inside = sorted(SILENT_LUFS if v is None else v for i, v in enumerate(curve)
                        if (i + 1) * step > w0 and (i + 1) * step - step < max(w1, w0 + 1e-6))
        lowest = inside[min(1, len(inside) - 1)] if inside else None
        jump = round(after - before, 1) if before is not None and after is not None else None
        dip = None
        if lowest is not None and before is not None and after is not None:
            dip = round(min(before, after) - lowest, 1)
        gap = round(inc.start - out_end, 1) if inc.start - out_end > GAP_S else None
        flags = []
        if jump is not None and abs(jump) >= STEP_LU:
            flags.append("jump" if jump > 0 else "drop")
        silent = gap is not None and any(s < inc.start and e > out_end for s, e, *_ in silences)
        if dip is not None and dip >= DIP_LU and not silent:
            flags.append("dip")
        result.append({"start": round(w0, 1), "end": round(w1, 1), "from_play": out.play_id, "to_play": inc.play_id,
                       "from": out.label, "to": inc.label, "before_lufs": before, "after_lufs": after,
                       "lowest_lufs": lowest, "change_lu": jump, "dip_lu": dip, "gap_s": gap, "flags": flags})
    return result


def moments(measured: dict, spans: list[Span], moves: list[dict], lossy: bool = False) -> list[dict]:
    """Every flagged moment, in time order, with the tracks heard around it (the ones playing at its start). Only the
    first MOMENTS_MAX full-scale peaks are listed (`peaks_cut` counts the rest); every other moment always is. In an AAC recording a peak at full scale may be the encoder's own overshoot (measured on a stand-in: up to 0.7 dB
    at 256 kbps, 3 dB at 128 kbps over the WAV it was made from), so there it is a "codec_peak", not a clip."""
    seconds = measured.get("seconds") or 0.0

    def around(t: float) -> list[str]:
        return [s.label for s in sorted(spans, key=lambda s: s.start)
                if s.start <= t + 0.5 and (s.end if s.end is not None else math.inf) >= t - 0.5]

    out = []
    for s, e, peak in measured.get("clips", [])[:MOMENTS_MAX]:
        out.append({"kind": "codec_peak" if lossy else "clip", "start": s, "end": e, "value": peak,
                    "tracks": around(s)})
    for s, e, *held in measured.get("pinned", []):  # a measurement kept before 1.3.1 has no time at the ceiling
        out.append({"kind": "pinned", "start": s, "end": e, "value": round(e - s, 1), "tracks": around(s),
                    "at_ceiling": held[0] if held else None})
    for s, e, zero in measured.get("silences", []):
        edge = "start" if s <= 0.05 else "end" if e >= seconds - 0.15 else None
        out.append({"kind": "silence", "start": s, "end": e, "value": round(e - s, 1), "digital_zero": zero,
                    "edge": edge, "tracks": around(s)})
    for move in moves:
        for flag in move["flags"]:
            out.append({"kind": flag, "start": move["start"], "end": move["end"],
                        "value": move["dip_lu"] if flag == "dip" else move["change_lu"],
                        "tracks": [move["from"], move["to"]]})
    out.sort(key=lambda m: (m["start"], m["kind"]))
    return out


def peaks_cut(measured: dict) -> int:
    return max(0, len(measured.get("clips", [])) - MOMENTS_MAX)


def _utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def spans_for(session, start: datetime, seconds: float) -> list[Span]:
    """The plays heard inside the recording's window, as seconds into it, named as the lists name them."""
    from sqlalchemy import func
    from sqlmodel import select

    from ..models import PlayEvent, Track
    from .canonical_library import overlay

    end = start + timedelta(seconds=seconds)
    lo, hi = start - timedelta(hours=2), end
    rows = session.exec(
        select(PlayEvent, Track).join(Track, Track.id == PlayEvent.track_id)
        .where(func.julianday(PlayEvent.played_at) >= func.julianday(lo.strftime("%Y-%m-%d %H:%M:%S")))
        .where(func.julianday(PlayEvent.played_at) <= func.julianday(hi.strftime("%Y-%m-%d %H:%M:%S")))
    ).all()
    tracks: dict[int, dict] = {}
    for _event, track in rows:
        tracks.setdefault(track.id, track.model_dump(mode="json"))
    overlay(list(tracks.values()), session)
    spans = []
    for event, track in rows:
        played = _utc(event.played_at)
        if played is None:
            continue
        ended = _utc(event.ended_at)
        if ended is None and event.played_seconds:
            ended = played + timedelta(seconds=event.played_seconds)
        if (ended or played) < start or played > end:
            continue
        shown = tracks[track.id]
        artist, title = (shown.get("artist") or "").strip(), (shown.get("title") or "").strip()
        label = f"{artist} - {title}" if artist and title else title or artist or Path(track.absolute_path).stem
        spans.append(Span(event.id, track.id, event.deck,
                          round((played - start).total_seconds(), 1),
                          round((ended - start).total_seconds(), 1) if ended else None, label))
    return sorted(spans, key=lambda s: (s.start, s.play_id))


# --- the kept measurements ------------------------------------------------------------------------------------------


def cache_folder() -> Path:
    from ..config import get_settings

    return get_settings().db_file.parent / "cache" / "recording-reviews"


def signature(path: Path) -> list[int]:
    info = path.stat()
    return [info.st_size, info.st_mtime_ns]


def kept(path: Path) -> dict | None:
    """The kept measurement of this file as it is now; None when there is none or the file changed since."""
    try:
        data = json.loads((cache_folder() / f"{path.name}.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if not isinstance(data, dict) or data.get("method") != METHOD or data.get("signature") != signature(path):
        return None
    return data


def keep(path: Path, measured: dict) -> None:
    folder = cache_folder()
    folder.mkdir(parents=True, exist_ok=True)
    target = folder / f"{path.name}.json"
    partial = target.with_name(target.name + ".part")
    partial.write_text(json.dumps(measured, separators=(",", ":")), encoding="utf-8")
    os.replace(partial, target)


# --- the list and the report ----------------------------------------------------------------------------------------


def list_recordings(folder: Path, ffprobe: str | None) -> list[dict]:
    """The recordings in the export folder, newest first, each with its start and whether it has a report."""
    try:
        names = [entry.name for entry in folder.iterdir() if RECORDING_NAME.fullmatch(entry.name)]
    except OSError:
        return []
    from . import recorder

    live = recorder.live_path()  # the file being written now has no report yet
    out = []
    for name in sorted(names, reverse=True):
        path = folder / name
        try:
            if path.is_symlink() or not path.is_file():
                continue
            if live is not None and live.name == name and live.parent.resolve() == folder.resolve():
                continue
            if path.suffix == ".wav" and path.with_suffix(".m4a").exists():
                continue  # files from before live AAC: a conversion's WAV
            measured = kept(path)  # its length is on record: no probe of an AAC file on every visit
            seconds = measured["seconds"] if measured else recording_seconds(path, ffprobe)
            started, known = recording_start(path, seconds)
            out.append({"file": name, "seconds": seconds, "started_at": started.isoformat() if started else None,
                        "start_known": known, "audio": "aac" if path.suffix == ".m4a" else "wav",
                        "measured": measured is not None})
        except OSError:
            continue
    return out


def report(session, folder: Path, name: str, ffprobe: str | None) -> dict:
    path = recording_file(folder, name)
    measured = kept(path)
    if measured is None:
        raise RecordingError(404, NOT_MEASURED)
    started, known = recording_start(path, measured["seconds"])
    spans = spans_for(session, started, measured["seconds"]) if started else []
    moves = transitions(spans, measured["curve"], measured["seconds"], measured.get("curve_step_s", CURVE_STEP_S),
                        measured["silences"])
    inside = [m for m in measured["silences"] if 0.05 < m[0] and m[1] < measured["seconds"] - 0.15]
    return {
        "file": name, "audio": "aac" if path.suffix == ".m4a" else "wav",
        "started_at": started.isoformat() if started else None, "start_known": known,
        **{k: measured[k] for k in ("seconds", "integrated_lufs", "loudness_range_lu", "true_peak_dbtp",
                                     "sample_peak_dbfs", "seconds_at_ceiling", "seconds_over_ceiling",
                                     "seconds_clipped", "curve_step_s", "curve")},
        "ceiling_dbfs": CEILING_DBFS, "step_lu": STEP_LU,
        "silence_count": len(inside), "silence_seconds": round(sum(e - s for s, e, _ in inside), 1),
        "plays": [{"play_id": s.play_id, "track_id": s.track_id, "deck": s.deck, "start": s.start, "end": s.end,
                   "label": s.label, "level_lufs": level}
                  for s, level in zip(spans, track_levels(spans, measured["curve"], measured["seconds"],
                                                          measured.get("curve_step_s", CURVE_STEP_S)))],
        "transitions": moves,
        "moments": moments(measured, spans, moves, lossy=path.suffix == ".m4a"),
        "peaks_cut": peaks_cut(measured),
    }


# --- the job --------------------------------------------------------------------------------------------------------


@dataclass
class _Job:
    file: str
    state: str = "running"  # running, done, failed, stopped
    progress: float = 0.0
    error: str | None = None
    stop: threading.Event = field(default_factory=threading.Event)
    thread: threading.Thread | None = None


_lock = threading.Lock()
_job: _Job | None = None


def _status(job: _Job | None) -> dict:
    if job is None:
        return {"state": "idle", "file": None, "progress": 0.0, "error": None}
    return {"state": job.state, "file": job.file, "progress": round(job.progress, 3), "error": job.error}


def status() -> dict:
    with _lock:
        return _status(_job)


def running() -> bool:
    with _lock:
        return _job is not None and _job.state == "running"


def start(folder: Path, name: str, ffmpeg: str | None, ffprobe: str | None) -> dict:
    global _job
    from . import recorder

    path = recording_file(folder, name)
    if not ffmpeg:
        raise RecordingError(409, NO_FFMPEG)
    live = recorder.live_path()
    if live is not None and live.resolve() == path.resolve():
        raise RecordingError(409, RECORDING_NOW)
    if recorder.finishing() or (path.suffix == ".wav" and path.with_suffix(".m4a").exists()):
        raise RecordingError(409, FINISHING)
    with _lock:
        if _job is not None and _job.state == "running":
            raise RecordingError(409, BUSY)
        job = _job = _Job(file=name)
    job.thread = threading.Thread(target=_run, args=(job, path, ffmpeg, ffprobe), name="recording-review", daemon=True)
    job.thread.start()
    return status()


def stop() -> dict:
    with _lock:
        job = _job
    if job is not None and job.state == "running":
        job.stop.set()
        if job.thread is not None:
            job.thread.join(timeout=10)
    return status()


def _run(job: _Job, path: Path, ffmpeg: str, ffprobe: str | None) -> None:
    try:
        before = signature(path)
        seconds = recording_seconds(path, ffprobe)

        def progress(share: float) -> None:
            job.progress = share

        from ..api import deck_rescue

        measured = measure(path, ffmpeg, ffprobe, seconds, progress, job.stop.is_set,
                           paused=lambda: deck_rescue.deck_playing())
        if signature(path) != before:  # the file changed while it was read: nothing is kept
            raise RecordingError(409, FAILED)
        measured["signature"] = before
        keep(path, measured)
        job.progress, job.state = 1.0, "done"
    except Stopped:
        job.state = "stopped"
    except RecordingError as error:
        job.state, job.error = "failed", error.detail
    except Exception:  # noqa: BLE001 - a review never takes the backend down; the page shows the Greek reason
        job.state, job.error = "failed", FAILED
