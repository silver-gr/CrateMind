import hashlib
import json
import os
import sqlite3
import struct
import subprocess
import sys
from contextlib import closing
from pathlib import Path

import pytest

from scripts.research.hybrid_analysis.allin1 import load_manifest
from scripts.research.hybrid_analysis.freeze import freeze
from scripts.research.hybrid_analysis.native import events


def _build_library(tmp_path, *, beat_list=False):
    audio = tmp_path / "synthetic.wav"
    audio.write_bytes(bytes(range(251)) * 1100)
    os.utime(audio, (1_700_000_000, 1_700_000_000))
    payload = audio.read_bytes()
    quick = hashlib.sha256(
        str(len(payload)).encode() + payload[:262144] + payload[-262144:]
    ).hexdigest()
    full = hashlib.sha256(payload).hexdigest()
    catalog = tmp_path / "offline.sqlite"
    if beat_list:
        raw = struct.pack("<240f", *(i * 0.25 + (i % 3) * 0.0007 for i in range(240)))
        times = list(struct.unpack("<240f", raw)[1::2])[:119]
        downbeat, grid_bpm, anchor = 1, 240.0, times[0]
    else:
        raw, downbeat, grid_bpm, anchor = None, 0, 60.0, 0.0
        times = [k * 0.5 for k in range(119)]
    at = lambda k: round(times[k], 3)
    data = {
        "sections": [
            {"start_s": at(0), "beats": 32, "bass": False, "level": 0.3},
            {
                "start_s": at(32),
                "beats": 87,
                "bass": True,
                "level": 0.8,
                "role": "groove",
                "entrance_drop": True,
                "changes": [
                    {"start_s": at(40), "offset_beats": 8, "kind": "high_up", "role": "groove"}
                ],
            },
        ],
        "anchors": [at(32)],
        "phrases": [at(0), at(32), at(64), at(96)],
        "fills": [{"start_s": at(60), "beats": 4}],
        "bpm": 120.0,
    }
    with closing(sqlite3.connect(catalog)) as db, db:
        db.executescript("""
            CREATE TABLE tracks (id INTEGER, duration REAL, file_size INTEGER, modified_time REAL, quick_hash TEXT, full_hash TEXT, missing INTEGER);
            CREATE TABLE track_structures (track_id INTEGER, version INTEGER, quality REAL, data TEXT, created_at TEXT);
            CREATE TABLE track_beatgrids (track_id INTEGER, source TEXT, source_version INTEGER, source_uuid TEXT,
                edited INTEGER, confidence REAL, downbeat_confidence REAL, imported_at TEXT, bpm REAL, anchor_s REAL,
                beats BLOB, straight INTEGER, first_downbeat_index INTEGER);
            CREATE TABLE track_downbeats (track_id INTEGER, downbeat_s REAL);
        """)
        db.execute(
            "INSERT INTO tracks VALUES (1, 60, ?, ?, ?, ?, 0)",
            (len(payload), audio.stat().st_mtime, quick, full if beat_list else None),
        )
        db.execute(
            "INSERT INTO track_structures VALUES (1, 6, 0.9, ?, '2026-01-02T00:00:00')",
            (json.dumps(data),),
        )
        db.execute(
            """
            INSERT INTO track_beatgrids VALUES (1, 'cratemind', 3, 'playback-zero-v1', 0, 0.9, 0.6, '2026-01-01T00:00:00',
                                              ?, ?, ?, ?, ?)
        """,
            (grid_bpm, anchor, raw, int(not beat_list), downbeat),
        )
    selection = tmp_path / "selected.json"
    selection.write_text(
        json.dumps(
            [
                {
                    "id": 1,
                    "path": str(audio),
                    "bpm": 121.0,
                    "bpm_cohort": "moderate",
                    "challenges": ["fill"],
                }
            ]
        )
    )
    return catalog, selection, audio, data, times


def _update(path, sql, args=()):
    with closing(sqlite3.connect(path)) as db, db:
        db.execute(sql, args)


@pytest.mark.parametrize("beat_list, version", [(False, 6), (True, 6), (True, 7)])
def test_offline_cli_projects_both_grid_formats_without_modifying_inputs(tmp_path, beat_list, version):
    catalog, selection, audio, data, times = _build_library(tmp_path, beat_list=beat_list)
    if version == 7:
        _update(catalog, "ALTER TABLE track_structures ADD COLUMN entrances TEXT")
        _update(catalog, "UPDATE track_structures SET version = 7, entrances = ?", ('{"set":1,"rows":[]}',))
    originals = [p.read_bytes() for p in (catalog, selection, audio)]
    output = tmp_path / "manifest.json"
    command = [
        sys.executable,
        "-B",
        "-m",
        "scripts.research.hybrid_analysis.freeze",
        "--offline-db",
        str(catalog),
        "--selection",
        str(selection),
        "--output",
        str(output),
    ]
    subprocess.run(
        command, cwd=Path(__file__).resolve().parents[4], check=True, capture_output=True
    )
    (record,) = load_manifest(output)
    assert record["beat_times_s"] == times
    assert record["structure"] == dict(data, track_id=1, version=6, quality=0.9)
    assert record["audio_sha256"] == hashlib.sha256(originals[2]).hexdigest()
    assert record["grid_confidence"] == 0.9 and record["downbeat_confidence"] == 0.6
    assert (record["bpm"], record["bpm_cohort"], record["challenges"]) == (
        121.0,
        "moderate",
        ["fill"],
    )
    assert output.stat().st_mode & 0o777 == 0o600
    assert [p.read_bytes() for p in (catalog, selection, audio)] == originals
    projected = events(record)
    assert [e["time_s"] for e in projected if e["kind"] == "fill_end"] == [times[64]]
    assert [e["label"] for e in projected if e["kind"] == "section"] == ["intro", "drop"]
    with pytest.raises(FileExistsError):
        freeze(catalog, selection, output)
    _update(catalog, "UPDATE track_beatgrids SET downbeat_confidence = 0.7")
    revised = output.with_name("revised.json")
    freeze(catalog, selection, revised)
    assert load_manifest(revised)[0]["grid_revision"] != record["grid_revision"]


def test_rejects_live_paths_sidecars_and_hardlinks(tmp_path):
    catalog, selection, *_ = _build_library(tmp_path)
    output = tmp_path / "manifest.json"
    sidecar = catalog.with_name(f"{catalog.name}-wal")
    sidecar.write_bytes(b"not a standalone database")
    with pytest.raises(ValueError, match="sidecar"):
        freeze(catalog, selection, output)
    sidecar.unlink()
    active = tmp_path / "active.json"
    active.touch()
    with pytest.raises(ValueError, match="active dataset"):
        freeze(catalog, selection, output)
    active.unlink()
    hardlink = tmp_path / "another.sqlite"
    hardlink.hardlink_to(catalog)
    with pytest.raises(ValueError, match="independent copy"):
        freeze(hardlink, selection, output)
    hardlink.unlink()
    known_live = catalog.rename(tmp_path / "cratemind.sqlite")
    with pytest.raises(ValueError, match="private database copy"):
        freeze(known_live, selection, output)
    assert not output.exists()


def test_rejects_audio_identity_changes_before_manifest_creation(tmp_path):
    catalog, selection, audio, *_ = _build_library(tmp_path, beat_list=True)
    output = tmp_path / "manifest.json"
    original = audio.read_bytes()
    audio.write_bytes(original + b"x")
    with pytest.raises(ValueError, match="stored size"):
        freeze(catalog, selection, output)
    audio.write_bytes(b"x" + original[1:])
    with pytest.raises(ValueError, match="quick hash"):
        freeze(catalog, selection, output)
    audio.write_bytes(original)
    _update(catalog, "UPDATE tracks SET full_hash = ?", ("f" * 64,))
    with pytest.raises(ValueError, match="full hash"):
        freeze(catalog, selection, output)
    assert not output.exists()


def test_rejects_unproven_grid_even_if_track_and_version_match(tmp_path):
    catalog, selection, _, data, _ = _build_library(tmp_path, beat_list=True)
    output = tmp_path / "manifest.json"
    _update(catalog, "UPDATE track_beatgrids SET imported_at = '2026-01-03T00:00:00'")
    with pytest.raises(ValueError, match="predates"):
        freeze(catalog, selection, output)
    _update(catalog, "UPDATE track_beatgrids SET imported_at = '2026-01-01T00:00:00'")
    data["sections"][1]["start_s"] += 0.01
    _update(catalog, "UPDATE track_structures SET data = ?", (json.dumps(data),))
    with pytest.raises(ValueError, match="section starts"):
        freeze(catalog, selection, output)
    _update(catalog, "UPDATE track_beatgrids SET confidence = 0.2")
    with pytest.raises(ValueError, match="current confident CrateMind grid"):
        freeze(catalog, selection, output)
    assert not output.exists()


def test_record_weak_bar_score_separately_from_tempo_confidence(tmp_path):
    catalog, selection, *_ = _build_library(tmp_path)
    output = tmp_path / "manifest.json"
    _update(catalog, "UPDATE track_beatgrids SET downbeat_confidence = 0.4")
    freeze(catalog, selection, output)
    assert load_manifest(output)[0]["downbeat_confidence"] == 0.4


def test_offline_export_requires_current_file_stamp_without_a_full_hash(tmp_path):
    catalog, selection, _, _, _ = _build_library(tmp_path)
    output = tmp_path / "manifest.json"
    _update(catalog, "UPDATE tracks SET modified_time = modified_time - 60")
    with pytest.raises(ValueError, match="changed since"):
        freeze(catalog, selection, output)
    assert not output.exists()


def test_rescan_cannot_pair_new_bytes_with_an_old_structure(tmp_path):
    catalog, selection, audio, *_ = _build_library(tmp_path, beat_list=True)
    time_after_analysis = 1_800_000_000
    os.utime(audio, (time_after_analysis, time_after_analysis))
    _update(catalog, "UPDATE tracks SET modified_time = ?", (time_after_analysis,))
    with pytest.raises(ValueError, match="predates the scanned recording"):
        freeze(catalog, selection, tmp_path / "manifest.json")
