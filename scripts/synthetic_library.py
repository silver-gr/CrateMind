#!/usr/bin/env python3
"""A made-up library of N tracks in a NEW folder, for speed and size measurements. No audio file is made or read.

    NO_CRATEMIND_ENV_FILE=1 backend/.venv/bin/python scripts/synthetic_library.py <new folder> <tracks> [--identity]

Writes `<folder>/cratemind.sqlite` (tracks with tags, measured BPM/key/LUFS, raw tags, half of them rated, a beat grid
and a structure for most, a made-up sound vector for «Παρόμοιος ήχος», grouped into «Οικογένειες ήχου») and, with `--identity`, an `identity.sqlite` beside it (one local entity and recording per
track, a SoundCloud source for a third). Every name is generated; nothing is read from any other library. It refuses a
folder that already exists, and sets every CRATEMIND_* path itself, so it cannot reach the developer's `.env` or data.
Print: seconds per step. The server for the folder is started with the same variables (see `env_for`)."""
from __future__ import annotations

import argparse
import json
import os
import random
import sqlite3
import struct
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

SYLLABLES = ["ka", "ze", "mi", "ro", "tal", "ven", "dor", "ash", "lu", "ny", "ex", "ori", "qua", "sen", "bru", "tik",
             "ama", "nol", "vy", "ech", "ul", "dra", "fen", "gor", "hyl", "ix", "jun", "kel", "mor", "pax"]
WORDS = ["Night", "Drift", "Signal", "Forest", "Machine", "Echo", "Ritual", "Orbit", "Pulse", "Shadow", "Mirror",
         "Garden", "Storm", "Fractal", "Ocean", "Spirit", "Engine", "Dream", "Circuit", "Dawn", "Vortex", "Temple",
         "Ember", "Static", "Nebula", "Serpent", "Crystal", "Thunder", "Whisper", "Horizon"]
GENRES = ["Psytrance", "Full On", "Forest", "Darkpsy", "Progressive", "Hi-Tech", "Goa", "Techno"]
SUBSTYLES = ["fullon", "forest", "darkpsy", "progressive", "hitech", "goa", None, None]
KEYS = ["A minor", "C major", "F# minor", "D minor", "G major", "E minor", "B minor", "Eb major"]
STATUSES = ["unknown", "unknown", "approved", "approved", "weapon", "candidate", "avoid", "retired"]
ROLES = [None, None, None, "opener", "bridge", "reset", "closer"]


def _quality(tid: int, now: str) -> dict:
    """A made-up file-quality verdict (services/audio_quality.py), from its own random stream so the rest of the
    library stays what it was."""
    pick = random.Random(tid * 7919).random()
    # Combinations the detector can give: a 320 with a 128's wall, clipping over its 200 events a minute, an honest 128.
    verdict, cutoff, kbps, clips = (("transcode", 16_538, 320, 0.0) if pick < 0.04
                                    else ("clipped", 20_069, 320, 240.0) if pick < 0.07
                                    else ("low", 16_624, 128, 0.0) if pick < 0.10 else ("ok", 20_069, 320, 0.0))
    return {"quality": verdict, "quality_cutoff_hz": cutoff, "quality_kbps": kbps, "quality_clips": clips,
            "quality_errors": 0, "quality_method": 1, "quality_measured_at": now}


def env_for(folder: Path) -> dict[str, str]:
    """The variables that tie a backend process to this folder alone."""
    return {
        "NO_CRATEMIND_ENV_FILE": "1", "CRATEMIND_DATASET_ROOT": "", "CRATEMIND_SCAN_ROOTS": "[]",
        "CRATEMIND_LIBRARY_ROOTS": str(folder / "Music"), "CRATEMIND_DB_PATH": str(folder / "cratemind.sqlite"),
        "CRATEMIND_BACKUP_DIR": str(folder / "backups"), "CRATEMIND_OUTPUT_DIR": str(folder / "exports"),
        "CRATEMIND_DJAY_LIBRARY": str(folder / "no-djay" / "MediaLibrary.db"),
        "CRATEMIND_DJAY_METADATA": str(folder / "no-djay" / "Metadata"),
        "CRATEMIND_TRAKTOR_COLLECTION": str(folder / "no-traktor" / "collection.nml"),
    }


def _name(rng: random.Random) -> str:
    parts = ["".join(rng.choice(SYLLABLES) for _ in range(rng.randint(2, 3))).capitalize()
             for _ in range(rng.choice([1, 1, 1, 2]))]
    return " ".join(parts)


def _artists(rng: random.Random, tracks: int) -> list[str]:
    """Names with a long tail: about one artist per six tracks, a few with hundreds."""
    names: list[str] = []
    seen: set[str] = set()
    while len(names) < max(8, tracks // 6):
        name = _name(rng)
        if name.lower() not in seen:
            seen.add(name.lower())
            names.append(name)
    return names


def _columns(db: sqlite3.Connection, table: str) -> list[str]:
    return [row[1] for row in db.execute(f"PRAGMA table_info({table})")]


def _insert(db: sqlite3.Connection, table: str, rows: list[dict]) -> None:
    if not rows:
        return
    keys = list(rows[0])
    unknown = set(keys) - set(_columns(db, table))
    if unknown:
        raise SystemExit(f"{table} has no column {sorted(unknown)}: the generator is older than the schema")
    db.executemany(f"INSERT INTO {table} ({','.join(keys)}) VALUES ({','.join('?' for _ in keys)})",
                   [tuple(row[k] for k in keys) for row in rows])


def build(folder: Path, count: int, identity: bool, seed: int = 7) -> dict[str, float]:
    if folder.exists():
        raise SystemExit(f"{folder} exists: give a new folder")
    folder.mkdir(parents=True)
    for key in [k for k in os.environ if k.startswith("CRATEMIND_")]:
        del os.environ[key]
    os.environ.update(env_for(folder))
    sys.path.insert(0, str(ROOT / "backend"))
    from app import db as dbmod
    from app.services import artist_catalog, canonical_library, sound_families, sound_features
    from app.services.artist_normalizer import normalize_primary_artist_name
    from sqlmodel import Session

    spent: dict[str, float] = {}
    dbmod.init_db()
    rng = random.Random(seed)
    artists = _artists(rng, count)
    weights = [1 / (i + 1) ** 0.8 for i in range(len(artists))]
    now = "2026-12-01 10:00:00.000000"
    music = folder / "Music"
    tracks, profiles, grids, structures, sounds = [], [], [], [], []
    # «Παρόμοιος ήχος»: one made-up sound per genre, each track near its genre's (no audio is read). Its own
    # generator, so every other row is what it was before the sounds were added.
    sound_rng = random.Random(seed + 1)
    centres = {genre: [sound_rng.gauss(0, 1) for _ in range(sound_features.DIM)] for genre in GENRES}
    mark = time.perf_counter()
    for tid in range(1, count + 1):
        artist = rng.choices(artists, weights)[0]
        title = f"{rng.choice(WORDS)} {rng.choice(WORDS)}"
        roll = rng.random()
        if roll < 0.15:
            title += f" ({rng.choice(artists)} Remix)"
        elif roll < 0.3:
            title += " (Original Mix)"
        shown = artist if rng.random() > 0.08 else f"{artist} & {rng.choice(artists)}"
        album = f"{rng.choice(WORDS)} {rng.choice(['EP', 'LP', 'Vol. 2', 'Compilation'])}"
        bpm = round(rng.uniform(136, 152), 2)
        tagged = rng.random() < 0.6
        key = rng.choice(KEYS)
        name = f"{tid:05d} {shown} - {title}.mp3"
        path = str(music / artist / album / name)
        duration = round(rng.uniform(300, 560), 3)
        tracks.append({
            "id": tid, "absolute_path": path, "normalized_path": path.lower(), "volume_root": str(music),
            "file_name": name, "extension": ".mp3", "file_size": int(duration * 40_000),
            "modified_time": 1.76e9 + tid, "created_time": 1.76e9 + tid, "duration": duration, "bitrate": 320_000,
            "sample_rate": 44_100, "channels": 2, "codec": "mp3", "container": "mp3",
            "artist": shown, "artist_normalized": normalize_primary_artist_name(shown), "title": title,
            "album": album, "label": f"{rng.choice(WORDS)} Records", "year": rng.randint(2005, 2026),
            "genre": rng.choice(GENRES), "comment": "made-up track", "bpm": bpm if tagged else None,
            "key_text": key if tagged else None, "raw_artist": shown, "raw_title": title, "raw_album": album,
            "raw_track_no": str(tid % 12 + 1), "raw_state": "ok", "bpm_analyzed": bpm,
            "bpm_analyzed_raw": bpm, "bpm_analyzed_confidence": 0.9, "bpm_analyzed_method": "librosa",
            "key_analyzed": key, "key_analyzed_confidence": round(rng.uniform(0.4, 1), 2),
            "key_analyzed_method": "cqt-3", "analyzed_at": now, "bpm_consensus": bpm,
            "bpm_consensus_sources": "analyzed", "bpm_grid": bpm if rng.random() < 0.85 else None,
            "loudness_lufs": round(rng.uniform(-12, -6), 1), "loudness_peak_db": -0.3, "loudness_measured_at": now,
            **_quality(tid, now),
            "quick_hash": f"{tid:032x}", "play_count": rng.choice([0, 0, 0, 1, 3, 9]), "imported_at": now,
            "last_scanned_at": now, "missing": 0,
        })
        if rng.random() < 0.5:
            profiles.append({
                "track_id": tid, "energy": rng.choice([2, 4, 6, 8, 10]), "darkness": rng.choice([2, 4, 6, 8, 10]),
                "melody": rng.choice([2, 5, 8]), "set_role": rng.choice(ROLES), "psy_substyle": rng.choice(SUBSTYLES),
                "personal_status": rng.choice(STATUSES), "human_confirmed": 1, "updated_at": now,
            })
        if rng.random() < 0.9:
            listed = rng.random() < 0.1
            beats = struct.pack("<2000f", *[i * 60 / bpm for i in range(2000)]) if listed else None
            grids.append({
                "track_id": tid, "source": "cratemind", "source_uuid": "tl-1", "bpm": bpm, "straight": 0 if listed else 1,
                "anchor_s": 0.12, "first_downbeat_index": 0, "beats": beats, "residual_ms": 1.2, "confidence": 0.9,
                "edited": 0, "source_version": 2, "imported_at": now,
                "downbeat_confidence": round(rng.uniform(0.3, 1), 2),
            })
            beat_seconds = 60 / bpm
            beats_per_section = int(duration / beat_seconds) // (8 * 4) * 4
            sections = [
                {"start_s": round(i * beats_per_section * beat_seconds, 3), "beats": beats_per_section,
                 "bass": i % 3 != 0, "level": 1.0 if i % 3 != 0 else 0.2}
                for i in range(8)
            ]
            structures.append({
                "track_id": tid, "version": 4, "quality": 0.8, "created_at": now,
                "data": json.dumps({"bpm": bpm, "sections": sections,
                                    "anchors": [sections[i]["start_s"] for i in range(1, len(sections), 3)],
                                    "phrases": [round(beat * beat_seconds, 3) for beat in range(0, 8 * beats_per_section, 32)]}),
            })
        if sound_rng.random() < 0.9:
            centre = centres[tracks[-1]["genre"]]
            vector = [c + sound_rng.gauss(0, 0.6) for c in centre]
            vector[-1] = 1.0                                 # groove_known: every made-up track has a BPM
            sounds.append({"track_id": tid, "method": sound_features.METHOD, "created_at": now, "bpm": bpm,
                           "vector": struct.pack(f"<{sound_features.DIM}f", *vector)})
    spent["rows_in_memory"] = time.perf_counter() - mark

    mark = time.perf_counter()
    engine = dbmod.get_engine()
    raw = sqlite3.connect(folder / "cratemind.sqlite")
    with raw:
        _insert(raw, "tracks", tracks)
        _insert(raw, "track_dj_profile", profiles)
        _insert(raw, "track_beatgrids", grids)
        _insert(raw, "track_structures", structures)
        _insert(raw, "track_sounds", sounds)
    raw.close()
    spent["insert"] = time.perf_counter() - mark

    with Session(engine) as session:
        mark = time.perf_counter()
        dbmod.reindex_all(session)
        spent["reindex_all"] = time.perf_counter() - mark
        mark = time.perf_counter()
        artist_catalog.rebuild_artist_profiles(session)
        session.commit()
        spent["artist_rebuild"] = time.perf_counter() - mark
        mark = time.perf_counter()
        sound_families.assign(session)                     # «Οικογένειες ήχου», as the analysis step would
        spent["sound_families"] = time.perf_counter() - mark

    if identity:
        mark = time.perf_counter()
        ident = sqlite3.connect(folder / "identity.sqlite")
        ident.executescript(
            "CREATE TABLE entities(id TEXT PRIMARY KEY,service TEXT NOT NULL,title TEXT,artist TEXT,duration_ms REAL,"
            "local_track_id INTEGER,permalink TEXT,recording_id TEXT,status TEXT NOT NULL,"
            "metadata_json TEXT NOT NULL,normalized_json TEXT NOT NULL);"
            "CREATE INDEX entities_recording ON entities(recording_id);"
            "CREATE INDEX entities_local ON entities(local_track_id);"
            "CREATE TABLE candidates(left_id TEXT,right_id TEXT,score REAL,evidence_json TEXT);")
        ident.executescript(canonical_library.SCHEMA)
        local = json.dumps({"catalog_current": 1})
        entities, recordings = [], []
        for row in tracks:
            rid = f"rec:{row['id']}"
            entities.append((f"local:{row['id']}", "local", row["title"], row["artist"], row["duration"] * 1000,
                             row["id"], None, rid, "ACCEPTED", local, json.dumps({"artist": row["artist"]})))
            recordings.append((rid, row["title"], row["artist"], "", "", "derived", "{}", "{}", now))
            if row["id"] % 3 == 0:
                meta = {"availability": "available", "uploader": row["artist"],
                        "popularity": {"playback_count": row["id"] * 7, "likes_count": row["id"]}}
                entities.append((f"soundcloud:tracks:{row['id']}", "soundcloud", row["title"], row["artist"],
                                 row["duration"] * 1000, None, f"https://soundcloud.example/{row['id']}", rid,
                                 "ACCEPTED", json.dumps(meta), json.dumps({"artist": row["artist"]})))
        with ident:
            ident.executemany("INSERT INTO entities VALUES (?,?,?,?,?,?,?,?,?,?,?)", entities)
            ident.executemany("INSERT INTO canonical_recordings VALUES (?,?,?,?,?,?,?,?,?)", recordings)
        ident.close()
        spent["identity_file"] = time.perf_counter() - mark
    engine.dispose()
    return spent


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("folder", type=Path)
    parser.add_argument("tracks", type=int)
    parser.add_argument("--identity", action="store_true")
    args = parser.parse_args()
    spent = build(args.folder.resolve(), args.tracks, args.identity)
    print(json.dumps({"tracks": args.tracks, "identity": args.identity,
                      "seconds": {k: round(v, 2) for k, v in spent.items()}}))


if __name__ == "__main__":
    main()
