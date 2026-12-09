"""Rekordbox XML export («Εξαγωγή για Rekordbox (XML)»): sets, crates and a Library selection as one
`cratemind-rekordbox.xml` (DJ_PLAYLISTS 1.0.0) in the export folder, so they can be taken to Rekordbox and Pioneer CDJs.

The format, from public documentation (sources in the module's tests and in AGENTS.md):
- pyrekordbox's «XML Database Format» page and its `rbxml.py` (attribute list, `file://localhost/` + a
  percent-encoded path, Rating 0/51/…/255, POSITION_MARK Type 0 cue … 4 loop, Num 0-7 hot cues and -1 memory cues,
  TEMPO Inizio/Bpm/Metro/Battito, PLAYLISTS NODE Type 0 folder / 1 playlist, KeyType 0 = TrackID);
- a file Rekordbox 5.6.1 itself wrote (dj-data-converter's `test-resources/rekordbox.xml`): Tonality in classical
  names («Cm», «Am»), AverageBpm and Bpm with two decimals, Inizio and Start with three, a hot cue carries
  Red/Green/Blue and is written a second time as a memory cue without a colour.

What is written, per track: the names the lists show (`export_names`), the key the app shows in classical names,
the tempo the app shows, the beat grid the decks use (`served_grid.choose`, folded onto that tempo and moved by the
user's downbeat, `deck_grid`: twin of `buildBeatGrid` in frontend/src/lib/beatGrid.ts), and every cue: each a
memory cue, and the eight on the deck's pads also hot cues A-H with the pad's colour. A track without a stored
grid gets no TEMPO (Rekordbox analyses it itself); an estimate from BPM and entry cue is never written.

Read-only on the catalog and the music folders (a file's existence is checked, nothing more): the one file written
is the export, published atomically like the M3U8's.
"""
from __future__ import annotations

import math
import os
import re
import tempfile
import xml.etree.ElementTree as ET
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from urllib.parse import quote

import numpy as np
from sqlmodel import Session, select

from ..models import Track, TrackBeatgrid, TrackCue, TrackDJProfile, TrackDownbeat
from . import export_names, served_grid
from .musical_key import to_camelot
from .recommender import shown_key
from .taste_profile import ENERGY_BAND_NAMES, OLD_ROLE_LABEL, ROLE_LABEL, band_of, role_parts
from .tempo import effective_bpm

# Never Rekordbox's own «rekordbox.xml» (its «Export Collection in xml format» default): the export replaces its own
# file in a folder the user may share with Rekordbox's exports, and Rekordbox's «rekordbox xml» setting takes any name.
FILE_NAME = "cratemind-rekordbox.xml"
URL_PREFIX = "file://localhost"
# The playlists' folder in Rekordbox's «rekordbox xml» tree.
FOLDER = "CrateMind"

# --- the decks' grid (twin of buildBeatGrid's stored-grid branches, frontend/src/lib/beatGrid.ts) -------------------

SAME_TEMPO = 0.03
OCTAVES = (0.25, 0.5, 1, 2, 4)


def _js_round(x: float) -> int:
    """JavaScript's Math.round (halves go up), which the frontend uses."""
    return math.floor(x + 0.5)


def _fold_period(period: float, bpm: float | None) -> float:
    if bpm is None or not math.isfinite(bpm) or bpm <= 0:
        return period
    grid = 60 / period
    best = 1.0
    for x in OCTAVES:
        if abs(grid * x - bpm) < abs(grid * best - bpm):
            best = x
    return period / best if abs(grid * best - bpm) / bpm <= SAME_TEMPO else period


def _shift_anchor(anchor: float, r: float, period: float) -> float:
    bar = 4 * period
    a = r + _js_round((anchor - r) / bar) * bar
    return a + bar if a < min(0, anchor) - 1e-6 else a


def _median(xs: list[float]) -> float:
    s = sorted(xs)
    if not s:
        return math.nan
    return s[(len(s) - 1) >> 1] if len(s) % 2 else (s[len(s) // 2 - 1] + s[len(s) // 2]) / 2


def _fill_gaps(beats: list[float], down: int) -> tuple[list[float], int]:
    if len(beats) < 2:
        return list(beats), max(0, down)
    ref = _median([b - a for a, b in zip(beats, beats[1:]) if b - a > 0])
    times = [beats[0]]
    mapped = 0 if down == 0 else -1
    for i in range(1, len(beats)):
        n = max(1, _js_round((beats[i] - beats[i - 1]) / ref)) if ref > 0 else 1
        for k in range(1, n):
            times.append(beats[i - 1] + (beats[i] - beats[i - 1]) * k / n)
        times.append(beats[i])
        if i == down:
            mapped = len(times) - 1
    return times, 0 if mapped < 0 else mapped


def _nearest(times: list[float], t: float) -> int:
    lo, hi = 0, len(times)
    while lo < hi:
        mid = (lo + hi) >> 1
        if times[mid] < t:
            lo = mid + 1
        else:
            hi = mid
    if lo <= 0:
        return 0
    if lo >= len(times):
        return len(times) - 1
    return lo - 1 if t - times[lo - 1] <= times[lo] - t else lo


@dataclass(frozen=True)
class DeckGrid:
    """A stored grid as the decks play it: `straight` (beat n at anchor + n·period, n = 0 a downbeat) or a list of
    beat times whose `down`-th beat is a downbeat."""
    kind: str
    anchor: float = 0.0
    period: float = 0.0
    times: tuple[float, ...] = ()
    down: int = 0


def deck_grid(source: str, bpm_grid: float | None, straight: bool, anchor_s: float | None,
              first_downbeat_index: int | None, beats: list[float] | None, bpm: float | None,
              downbeat_s: float | None) -> DeckGrid | None:
    """`buildBeatGrid(dto, bpm, entry, downbeat)` for a stored grid; None where the deck would only estimate one."""
    d = downbeat_s if downbeat_s is not None and math.isfinite(downbeat_s) else None
    if bpm_grid is None or not math.isfinite(bpm_grid) or bpm_grid <= 0:
        return None
    if straight and anchor_s is not None and math.isfinite(anchor_s):
        period = _fold_period(60 / bpm_grid, bpm)
        anchor = anchor_s if d is None else _shift_anchor(anchor_s, anchor_s + _js_round((d - anchor_s) / period) * period, period)
        return DeckGrid("straight", anchor=anchor, period=period)
    if not straight and beats and len(beats) >= 2:
        if source == "cratemind":
            times, down = list(beats), max(0, first_downbeat_index or 0)
        else:
            times, down = _fill_gaps(beats, first_downbeat_index or 0)
        if d is not None:
            j = _nearest(times, d)
            down = j + _js_round((down - j) / 4) * 4
            if down < 0:
                down += 4
        return DeckGrid("list", times=tuple(times), down=down)
    return None


# --- the grid as Rekordbox TEMPO elements ------------------------------------------------------------------------

# How far (seconds) a written beat may sit from the deck's beat. Rekordbox keeps a tempo to 0.01 BPM, so a steady
# grid gets a new TEMPO (same tempo, the exact beat) wherever that rounding would carry the beats this far off.
BEAT_TOLERANCE_S = 0.002
# A straight grid is written up to the track's end; without a known length, this far.
NO_DURATION_S = 20 * 60


@dataclass(frozen=True)
class Tempo:
    inizio: float
    bpm: float
    battito: int


def _beat_times(grid: DeckGrid, duration: float | None) -> tuple[np.ndarray, int]:
    """Every beat from 0:00 to the end and the index (into that array, may be negative) of a downbeat."""
    if grid.kind == "straight":
        end = duration if duration and duration > 0 else NO_DURATION_S
        first = math.ceil((0 - grid.anchor) / grid.period - 1e-9)
        last = math.floor((end - grid.anchor) / grid.period)
        n = np.arange(first, last + 1, dtype=float)
        return grid.anchor + n * grid.period, -first
    times = np.asarray(grid.times, dtype=float)
    keep = times >= 0
    skipped = int(np.argmax(keep)) if keep.any() else len(times)
    return times[keep], grid.down - skipped


def _r3(t: float) -> float:
    """A time as Inizio writes it (three decimals)."""
    return round(float(t), 3)


def _fits(times: np.ndarray, s: int, e: int, last: bool = False) -> float | None:
    """The tempo (0.01 BPM) of a TEMPO from beat s (at its written Inizio) that keeps beats s..e within
    BEAT_TOLERANCE_S of the beats, else None.

    A run that hands over to another TEMPO at beat e takes the hundredth at or below the tempo that lands beat e on
    the next Inizio exactly, so its drawn beats never run early: the run's beat after its last one falls on or after
    the next Inizio and is not drawn. Rounded to the nearest hundredth, a run's beats could run early and its last
    drawn beat land 0-3 ms before the next Inizio: two beats in one place. The run that reaches the track's end
    (`last`) hands over to nothing and takes the nearest hundredth, so a steady grid stays one TEMPO."""
    start, stop = _r3(times[s]), _r3(times[e])
    period = (stop - start) / (e - s)
    if period <= 0:
        return None
    exact = 60 / period
    bpm = round(exact, 2) if last else math.floor(exact * 100 + 1e-6) / 100
    if bpm <= 0:
        return None
    k = np.arange(e - s + 1)
    if np.max(np.abs(times[s:e + 1] - (start + k * 60 / bpm))) > BEAT_TOLERANCE_S:
        return None
    return bpm


def tempos(grid: DeckGrid | None, duration: float | None) -> list[Tempo]:
    """The grid as TEMPO elements: steady runs of beats, each starting on a beat with its place in the bar (1-4)."""
    if grid is None:
        return []
    times, down = _beat_times(grid, duration)
    if len(times) < 2:
        return []
    end = len(times) - 1
    out: list[Tempo] = []
    s = 0
    while s < end:
        if _fits(times, s, end, last=True) is not None:
            good = end  # one tempo holds to the end
        else:
            # The longest run from beat s that one tempo holds: double, then halve back to the edge.
            good, step = s + 1, 1
            if _fits(times, s, good) is None:
                s += 1  # two beats that go backwards: skip the first
                continue
            while good + step < end and _fits(times, s, good + step) is not None:
                good += step
                step *= 2
            while step > 1:
                step //= 2
                if good + step < end and _fits(times, s, good + step) is not None:
                    good += step
        bpm = _fits(times, s, good, last=good == end)
        out.append(Tempo(_r3(times[s]), bpm, (s - down) % 4 + 1))
        s = good
    return out


# --- cues --------------------------------------------------------------------------------------------------------

# The pads' colours as Rekordbox's Red/Green/Blue: pad n takes `cueColor(n)` (frontend/src/components/PlayerCues.tsx:
# cyan, chartreuse, violet, again from pad 4), the dark theme's --cm-cyan, --cm-chartreuse and --cm-violet
# (frontend/src/index.css) in sRGB. Twin test: tests/test_export_rekordbox_twin.py.
PAD_RGB = ((62, 216, 231), (178, 228, 107), (185, 149, 246))
KIND_NAME = {"entry": "Entry", "exit": "Exit"}
PADS = 8


def pad_slots(cues: list[TrackCue], saved: list | None) -> list[int | None]:
    """The cue on each of the deck's eight pads: the page's saved layout (`loadCuePadSlots` in
    frontend/src/lib/cuePads.ts: a valid layout keeps its holes, a deleted cue leaves one), else the first eight
    cues in time order. Twin: the "pads" of backend/tests/fixtures/twins/deck_grid_vectors.json."""
    ids = {cue.id for cue in cues}
    if (isinstance(saved, list) and len(saved) == PADS
            and all(x is None or (type(x) is int and x > 0) for x in saved)
            and len({x for x in saved if x is not None}) == len([x for x in saved if x is not None])):
        return [x if x is not None and x in ids else None for x in saved]
    order = sorted(cues, key=lambda c: (c.position_ms, c.id))
    return [order[i].id if i < len(order) else None for i in range(PADS)]


# --- the file ----------------------------------------------------------------------------------------------------

_KINDS = {"mp3": "MP3 File", "wav": "WAV File", "aif": "AIFF File", "aiff": "AIFF File", "flac": "FLAC File",
          "m4a": "M4A File", "mp4": "M4A File", "aac": "M4A File"}
_CLASSIC = {**{f"{n}A": k for n, k in zip(range(1, 13), (
    "G#m", "Ebm", "Bbm", "Fm", "Cm", "Gm", "Dm", "Am", "Em", "Bm", "F#m", "C#m"))},
            **{f"{n}B": k for n, k in zip(range(1, 13), (
                "B", "F#", "Db", "Ab", "Eb", "Bb", "F", "C", "G", "D", "A", "E"))}}
_NOT_XML = re.compile("[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]")


def tonality(key: str | None) -> str:
    """A key in Rekordbox's classical names («8A» and «A minor» are «Am»); a text no reader takes is left out."""
    code = to_camelot(key)
    return _CLASSIC.get(code, "") if code else ""


def location(path: str) -> str:
    """`file://localhost/` and the path, each segment percent-encoded as UTF-8 («Μουσική», spaces, &, #, %);
    a Windows drive («C:») keeps its colon and backslashes become slashes."""
    p = path.replace("\\", "/")
    drive = re.match(r"^([A-Za-z]:)(/.*)$", p)
    if drive:
        return f"{URL_PREFIX}/{drive[1]}{quote(drive[2], safe='/')}"
    return URL_PREFIX + quote(p if p.startswith("/") else "/" + p, safe="/")


def _text(value) -> str:
    return _NOT_XML.sub("", str(value)) if value is not None else ""


def _summary(prof: TrackDJProfile | None) -> str:
    """«Ρόλος: άνοιγμα · Ενέργεια: ώθηση», as the Markdown set report names them (DJ profile only)."""
    if prof is None:
        return ""
    parts = []
    roles = role_parts(prof.set_role)
    if roles:
        parts.append(f"Ρόλος: {', '.join(ROLE_LABEL.get(r) or OLD_ROLE_LABEL.get(r, r) for r in roles)}")
    band = band_of("energy", prof.energy)
    if band is not None:
        parts.append(f"Ενέργεια: {ENERGY_BAND_NAMES[band - 1]}")
    return " · ".join(parts)


@dataclass
class Report:
    """What an export wrote, for the page's toast and the tests."""
    tracks: int = 0
    playlists: int = 0
    grids: int = 0
    cues: int = 0
    hot_cues: int = 0
    missing: list[int] = field(default_factory=list)


def _bpm_text(value: float) -> str:
    return f"{value:.2f}"


def build(session: Session, playlists: list[tuple[str, list[Track]]], names: export_names.Names | None,
          pads: dict[int, list] | None = None, dj: bool = True,
          resolve=None, version: str = "") -> tuple[bytes, Report]:
    """The XML for `playlists` (name, tracks in order; a track in several is one COLLECTION entry) and a report.
    `pads`: the page's saved pad layouts by track id. `dj`: the DJ profile (Comments name the role and energy band).
    `resolve(logical path) -> Path`: where the file is on this machine (library_paths.resolve_source_path)."""
    report = Report(playlists=len(playlists))
    unique: dict[int, Track] = {}
    for _, tracks in playlists:
        for t in tracks:
            unique.setdefault(t.id, t)
    ids = list(unique)
    grids: dict[int, list[TrackBeatgrid]] = {}
    cues: dict[int, list[TrackCue]] = {}
    downbeats: dict[int, float] = {}
    profiles: dict[int, TrackDJProfile] = {}
    for chunk in (ids[i:i + 500] for i in range(0, len(ids), 500)):
        for row in session.exec(select(TrackBeatgrid).where(TrackBeatgrid.track_id.in_(chunk)).order_by(TrackBeatgrid.id)):
            grids.setdefault(row.track_id, []).append(row)
        for row in session.exec(select(TrackCue).where(TrackCue.track_id.in_(chunk))):
            cues.setdefault(row.track_id, []).append(row)
        for row in session.exec(select(TrackDownbeat).where(TrackDownbeat.track_id.in_(chunk))):
            downbeats[row.track_id] = row.downbeat_s
        if dj:
            for row in session.exec(select(TrackDJProfile).where(TrackDJProfile.track_id.in_(chunk))):
                profiles[row.track_id] = row

    root = ET.Element("DJ_PLAYLISTS", {"Version": "1.0.0"})
    ET.SubElement(root, "PRODUCT", {"Name": "CrateMind", "Version": version, "Company": ""})
    collection = ET.SubElement(root, "COLLECTION", {"Entries": str(len(unique))})
    for t in unique.values():
        path = t.absolute_path
        if resolve is not None:
            try:
                path = str(resolve(t.absolute_path))
            except (OSError, ValueError):
                pass
        if not Path(path).is_file():
            report.missing.append(t.id)
        artist, title = export_names.of(t, names)
        tempo = effective_bpm(t)
        added = t.imported_at.date().isoformat() if isinstance(t.imported_at, datetime) else ""
        comment = _summary(profiles.get(t.id)) if dj else ""
        attrs = {
            "TrackID": str(t.id), "Name": _text(title or t.file_name), "Artist": _text(artist),
            "Composer": "", "Album": _text(t.album), "Grouping": "", "Genre": _text(t.genre),
            "Kind": _KINDS.get((t.extension or Path(path).suffix).lower().lstrip("."),
                               f"{(t.extension or '').lstrip('.').upper()} File"),
            "Size": str(t.file_size or 0), "TotalTime": str(int(t.duration or 0)),
            "DiscNumber": "0", "TrackNumber": "0", "Year": str(t.year or 0),
            "AverageBpm": _bpm_text(tempo) if tempo else "0.00", "DateAdded": added,
            "BitRate": str(round((t.bitrate or 0) / 1000)),  # stored in bit/s (ffprobe), Rekordbox reads kbit/s
            "SampleRate": str(t.sample_rate or 0),
            "Comments": _text(comment or t.comment), "PlayCount": str(t.play_count or 0), "Rating": "0",
            "Location": location(path), "Remixer": "", "Tonality": tonality(shown_key(t).key),
            "Label": _text(t.label), "Mix": "",
        }
        node = ET.SubElement(collection, "TRACK", attrs)
        row = served_grid.choose(grids.get(t.id, []))
        grid = None
        if row is not None:
            beats = np.frombuffer(row.beats, dtype="<f4").astype(float).tolist() if row.beats is not None else None
            grid = deck_grid(row.source, row.bpm, row.straight, row.anchor_s, row.first_downbeat_index, beats,
                             tempo, downbeats.get(t.id))
        written = tempos(grid, t.duration)
        if written:
            report.grids += 1
        for tp in written:
            ET.SubElement(node, "TEMPO", {"Inizio": f"{tp.inizio:.3f}", "Bpm": _bpm_text(tp.bpm),
                                          "Metro": "4/4", "Battito": str(tp.battito)})
        track_cues = sorted(cues.get(t.id, []), key=lambda c: (c.position_ms, c.id))
        by_id = {c.id: c for c in track_cues}
        slots = pad_slots(track_cues, (pads or {}).get(t.id))
        for num, cue_id in enumerate(slots):
            cue = by_id.get(cue_id) if cue_id is not None else None
            if cue is None:
                continue
            red, green, blue = PAD_RGB[num % len(PAD_RGB)]
            ET.SubElement(node, "POSITION_MARK", {
                "Name": _text(cue.label or KIND_NAME.get(cue.kind, "")), "Type": "0",
                "Start": f"{cue.position_ms / 1000:.3f}", "Num": str(num),
                "Red": str(red), "Green": str(green), "Blue": str(blue)})
            report.hot_cues += 1
        for cue in track_cues:
            ET.SubElement(node, "POSITION_MARK", {
                "Name": _text(cue.label or KIND_NAME.get(cue.kind, "")), "Type": "0",
                "Start": f"{cue.position_ms / 1000:.3f}", "Num": "-1"})
            report.cues += 1

    lists = ET.SubElement(root, "PLAYLISTS")
    top = ET.SubElement(lists, "NODE", {"Type": "0", "Name": "ROOT", "Count": "1"})
    folder = ET.SubElement(top, "NODE", {"Type": "0", "Name": FOLDER, "Count": str(len(playlists))})
    for name, tracks in playlists:
        playlist = ET.SubElement(folder, "NODE", {"Name": _text(name), "Type": "1", "KeyType": "0",
                                                  "Entries": str(len(tracks))})
        for t in tracks:
            ET.SubElement(playlist, "TRACK", {"Key": str(t.id)})
    report.tracks = len(unique)
    ET.indent(root, space="  ")
    declaration = b'<?xml version="1.0" encoding="UTF-8"?>\n'
    return declaration + ET.tostring(root, encoding="utf-8") + b"\n", report


def write(data: bytes, dest: Path, overwrite: bool = False) -> Path:
    """Publish `data` at `dest` atomically (a replace when `overwrite`, else no clobber), as the M3U8 export does."""
    if dest.exists() and not overwrite:
        raise FileExistsError(f"{dest} exists (pass overwrite=true to replace)")
    dest.parent.mkdir(parents=True, exist_ok=True)
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(mode="wb", dir=dest.parent, delete=False) as handle:
            temporary = Path(handle.name)
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        if overwrite:
            os.replace(temporary, dest)
        else:
            os.link(temporary, dest)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)
    return dest
