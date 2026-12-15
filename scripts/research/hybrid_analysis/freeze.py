"""Freeze an offline v6 catalog copy for the research harness (no audio decode).

Use a standalone copy outside any app data folder or active dataset. The ordered
selection is a JSON array with id, absolute path and optional bpm, bpm_cohort and
challenges. BPM defaults to the measured structure BPM. Only current own grids
with a measured bar-line score and demonstrably matching structure are supported.
"""

import argparse
import hashlib
import json
import os
import sqlite3
import struct
from bisect import bisect_left
from contextlib import closing
from datetime import UTC, datetime
from itertools import pairwise
from math import isfinite
from pathlib import Path
from stat import S_ISREG
from tempfile import NamedTemporaryFile

from .native import events


def _check(ok, message):
    if not ok:
        raise ValueError(message)


def _number(value, low, high):
    return type(value) in (int, float) and low <= value <= high


def _signature(st):
    return st.st_dev, st.st_ino, st.st_size, st.st_mtime_ns, st.st_ctime_ns


def _offline(path):
    live_names = {"gr.x3lixi.cratemind", "gr.x3lixi.cratemind.preview", "cratemind.preview"}
    _check(
        path.name.lower() != "cratemind.sqlite"
        and not live_names.intersection(p.lower() for p in path.parts),
        "use a private database copy outside the app data folder",
    )
    _check(
        not any(
            (p / "active.json").exists() or (p / "desktop-config.json").exists()
            for p in path.parents
        ),
        "use a standalone copy outside any active dataset",
    )
    _check(
        not any(os.path.lexists(str(path) + suffix) for suffix in ("-wal", "-shm", "-journal")),
        "database sidecar present; use a standalone offline backup",
    )
    st = path.stat()
    _check(S_ISREG(st.st_mode) and st.st_nlink == 1, "database must be a regular, independent copy")
    return _signature(st)


def _audio_hash(path, row):
    before = path.stat()
    _check(
        S_ISREG(before.st_mode) and before.st_size > 0 and before.st_size == row["file_size"],
        "audio file does not match stored size",
    )
    with path.open("rb", buffering=0) as stream:
        _check(
            _signature(os.fstat(stream.fileno())) == _signature(before),
            "audio changed while opening",
        )
        # Same size and overlapping head/tail calculation as services/hashing.py.
        edge = 256 * 1024
        quick = hashlib.sha256(str(before.st_size).encode())
        quick.update(stream.read(edge))
        if before.st_size > edge:
            stream.seek(before.st_size - edge)
            quick.update(stream.read(edge))
        _check(
            quick.hexdigest() == row["quick_hash"], "audio file does not match stored quick hash"
        )
        if row["full_hash"] is None:
            _check(row["modified_time"] == before.st_mtime, "recording changed since the scan")
        stream.seek(0)
        full = hashlib.file_digest(stream, "sha256").hexdigest()
        _check(
            _signature(os.fstat(stream.fileno())) == _signature(before) == _signature(path.stat()),
            "audio changed while hashing",
        )
    _check(
        row["full_hash"] is None or full == row["full_hash"],
        "audio file does not match stored full hash",
    )
    return full


def _clock(grid, structure, duration):
    bpm, anchor = grid["bpm"], grid["anchor_s"]
    _check(
        _number(bpm, 1, 1000) and _number(anchor, -1, duration),
        "invalid stored grid tempo or anchor",
    )
    raw = grid["beats"]
    _check(
        (raw is None and grid["straight"] == 1)
        or (
            isinstance(raw, bytes) and len(raw) >= 8 and len(raw) % 4 == 0 and grid["straight"] == 0
        ),
        "invalid stored grid representation",
    )
    factors = (0.5, 1.0, 2.0) if raw is None else (0.5, 1.0)
    factors = [f for f in factors if round(bpm * f, 2) == structure["bpm"]]
    _check(len(factors) == 1, "structure BPM does not identify a supported grid octave")
    factor = factors[0]
    sections = structure["sections"]
    _check(
        sections and all(type(s.get("beats")) is int and s["beats"] > 0 for s in sections),
        "missing measured section beat counts",
    )
    count = sum(s["beats"] for s in sections)
    start = sections[0]["start_s"]
    _check(
        64 <= count <= 40000 and _number(start, -0.005, duration), "invalid measured clock extent"
    )
    if raw is None:
        period = 60 / (bpm * factor)
        index = round((start - anchor) / period)
        times = [anchor + k * period for k in range(index, index + count)]
        downbeat = 0
    else:
        times = [t for (t,) in struct.iter_unpack("<f", raw)]
        _check(
            all(isfinite(t) for t in times) and all(a < b for a, b in pairwise(times)),
            "invalid grid beat list",
        )
        downbeat = grid["first_downbeat_index"]
        _check(
            type(downbeat) is int and 0 <= downbeat < len(times), "missing or invalid list downbeat"
        )
        if factor == 0.5:
            times, downbeat = times[downbeat % 2 :: 2], downbeat // 2
        right = bisect_left(times, start)
        index = min(
            (max(0, right - 1), min(right, len(times) - 1)), key=lambda i: abs(times[i] - start)
        )
        times = times[index : index + count]
    _check(
        index >= 0
        and len(times) == count
        and 0 <= duration - times[-1] <= 180 / structure["bpm"] + 0.15,
        "measured clock does not cover the recording",
    )
    offset = 0
    for section in sections:
        _check(
            abs(times[offset] - section["start_s"]) <= 0.000501,
            "section starts do not match the stored grid",
        )
        for change in section.get("changes", []):
            at = change["offset_beats"]
            _check(
                type(at) is int
                and 0 < at < section["beats"]
                and abs(times[offset + at] - change["start_s"]) <= 0.000501,
                "change times do not match the stored grid",
            )
        offset += section["beats"]
    for t in structure["anchors"] + structure["phrases"]:
        right = bisect_left(times, t)
        candidates = times[max(0, right - 1) : right + 1]
        _check(
            any(abs(beat - t) <= 0.000501 for beat in candidates),
            "anchor or phrase does not match the stored grid",
        )
    return times, downbeat - index


def _record(db, pick):
    ident = pick["id"]
    row = db.execute(
        """
        SELECT t.duration, t.file_size, t.modified_time, t.quick_hash, t.full_hash, s.version, s.quality, s.data,
               s.created_at, d.downbeat_s FROM tracks t JOIN track_structures s ON t.id = s.track_id
        LEFT JOIN track_downbeats d ON d.track_id = t.id WHERE t.id = ? AND t.missing = 0
    """,
        (ident,),
    ).fetchall()
    grids = db.execute(
        "SELECT * FROM track_beatgrids WHERE track_id = ? AND source = 'cratemind'", (ident,)
    ).fetchall()
    _check(len(row) == len(grids) == 1, "missing or ambiguous native structure and grid")
    row, grid = row[0], dict(grids[0])
    _check(
        row["version"] in (6, 7) and row["data"] and _number(row["duration"], 30, 1200),
        "expected a v6 or v7 structure with track duration",
    )
    _check(
        grid["source_version"] == 3
        and grid["source_uuid"] == "playback-zero-v1"
        and grid["edited"] == 0
        and _number(grid["confidence"], 0.8, 1)
        and _number(grid["downbeat_confidence"], 0, 1),
        "expected a current confident CrateMind grid",
    )

    # SQLite stores app timestamps as naive UTC. A rescan can refresh the
    # track's hashes while leaving the old grid and structure mutually consistent.
    def timestamp(value):
        date = datetime.fromisoformat(value)
        return (date if date.tzinfo else date.replace(tzinfo=UTC)).timestamp()

    measured = timestamp(row["created_at"])
    _check(measured >= timestamp(grid["imported_at"]), "structure predates the stored grid")
    _check(_number(row["modified_time"], 0, measured), "structure predates the scanned recording")
    structure = dict(json.loads(row["data"]), track_id=ident, version=6, quality=row["quality"])
    times, downbeat = _clock(grid, structure, row["duration"])
    if grid["beats"] is not None:
        grid["beats"] = grid["beats"].hex()
    clock = {
        "grid": grid,
        "user_downbeat_s": row["downbeat_s"],
        "measured_downbeat": downbeat,
        "beat_times_s": times,
    }
    revision = hashlib.sha256(
        json.dumps(clock, sort_keys=True, allow_nan=False).encode()
    ).hexdigest()
    bpm = pick.get("bpm", structure["bpm"])
    _check(_number(bpm, 1, 1000), "invalid selection BPM")
    path = Path(pick["path"])
    _check(path.is_absolute(), "selection needs an absolute audio path")
    path = path.resolve(strict=True)
    record = {
        "id": ident,
        "path": str(path),
        "duration_s": row["duration"],
        "bpm": bpm,
        "beat_times_s": times,
        "structure": structure,
        "grid_revision": revision,
        "grid_confidence": grid["confidence"],
        "downbeat_confidence": grid["downbeat_confidence"],
    }
    projected = events(record)
    _check(
        sum(e["kind"] == "fill_end" for e in projected) == len(structure["fills"]),
        "fill ends do not fit measured grid",
    )
    record["audio_sha256"] = _audio_hash(path, row)
    for key in ("bpm_cohort", "challenges"):
        if key in pick:
            record[key] = pick[key]
    return record


def freeze(offline_db: Path, selection: Path, output: Path) -> None:
    _check(not offline_db.is_symlink(), "database copy must not be a symlink")
    offline_db = offline_db.resolve(strict=True)
    initial = _offline(offline_db)
    picks = json.loads(selection.read_text(encoding="utf-8"))
    _check(isinstance(picks, list) and picks, "selection must be a nonempty array")
    rows = []
    with closing(sqlite3.connect(offline_db.as_uri() + "?mode=ro&immutable=1", uri=True)) as db:
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA trusted_schema = OFF")
        for pick in picks:
            _check(
                isinstance(pick, dict) and type(pick.get("id")) is int and pick["id"] > 0,
                "invalid selection track id",
            )
            rows.append(_record(db, pick))
    _check(_offline(offline_db) == initial, "offline database changed during export")
    _check(
        len({r["id"] for r in rows}) == len({r["audio_sha256"] for r in rows}) == len(rows),
        "duplicate track or recording",
    )
    text = json.dumps(rows, allow_nan=False, ensure_ascii=False, separators=(",", ":")) + "\n"
    with NamedTemporaryFile(mode="w", encoding="utf-8", dir=output.parent) as staged:
        staged.write(text)
        staged.flush()
        os.link(
            staged.name, output
        )  # Atomic and refuses an existing output, including an input file.


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for option in ("--offline-db", "--selection", "--output"):
        parser.add_argument(option, required=True, type=Path)
    args = parser.parse_args()
    try:
        freeze(args.offline_db, args.selection, args.output)
    except (OSError, sqlite3.Error, ValueError, TypeError, KeyError, AttributeError) as exc:
        parser.exit(
            2,
            f"Unable to freeze private manifest ({type(exc).__name__}). Check the offline snapshot and selection.\n",
        )


if __name__ == "__main__":
    main()
