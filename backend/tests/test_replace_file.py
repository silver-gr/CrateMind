"""«Αντικατάσταση αρχείου»: a track's work moves to another file of the same track, and a file saved over an old
one is measured again. Every row and file is built by hand."""
from __future__ import annotations

import json
import shutil
from datetime import UTC, datetime

import pytest
from sqlmodel import Session, select

from app.models import (AuditLog, DJSet, DropVerdict, DuplicateGroup, DuplicateGroupTrack, Fingerprint, Job,
                        PlayEvent, SetTrack, SetTransition, Tag, Track, TrackBeatgrid, TrackCue, TrackDJProfile,
                        TrackDownbeat, TrackPairNote, TrackStructure, TrackTag)
from app.services import relink, replace_file, scanner
from app.services.backup import verify_backup
from tests.conftest import make_wav

URL = "/api/duplicates/replace"


def _session():
    from app.db import get_engine

    return Session(get_engine(), expire_on_commit=False)


def _track(session, name, **values):
    track = Track(absolute_path=f"/lib/{name}", file_name=name, extension="mp3", title=name, **values)
    session.add(track)
    session.flush()
    return track


def _pair(session, new_duration=460.0):
    """A preview with the user's work on it, the full version beside it, and a neighbour in a set."""
    old = _track(session, "preview.mp3", duration=150.0, play_count=3, key_manual="8A",
                 bpm_consensus=145.0, bpm_consensus_sources="manual:145", analyzed_at=datetime.now(UTC))
    new = _track(session, "full.flac", duration=new_duration, bpm_consensus=144.9, bpm_consensus_sources="grid")
    other = _track(session, "other.mp3", duration=400.0)
    dj_set, tag, group = DJSet(title="Set"), Tag(name="acid"), DuplicateGroup(reason="audio")
    session.add_all([dj_set, tag, group])
    session.flush()
    session.add_all([
        TrackDJProfile(track_id=old.id, energy=9, personal_status="weapon"), TrackTag(track_id=old.id, tag_id=tag.id),
        TrackCue(track_id=old.id, position_ms=10_000, kind="entry"), TrackCue(track_id=old.id, position_ms=140_000, kind="cue"),
        TrackDownbeat(track_id=old.id, downbeat_s=0.5), DropVerdict(track_id=old.id, start_s=60.0, verdict=True, revision=1),
        SetTrack(set_id=dj_set.id, position=0, track_id=old.id), SetTrack(set_id=dj_set.id, position=1, track_id=other.id),
        SetTransition(set_id=dj_set.id, from_track_id=old.id, to_track_id=other.id, preset="custom", bars=16,
                      volume_curve="linear", eq_curve="none", filter_curve="none", out_anchor_s=120.0, in_anchor_s=8.0,
                      curve_points={"volume": {"out": [[0, 1], [1, 0]]}}),
        TrackPairNote(from_track_id=other.id, to_track_id=old.id, rating=5), PlayEvent(track_id=old.id),
        Fingerprint(track_id=old.id, chromaprint="old"), TrackStructure(track_id=old.id, version=1),
        TrackBeatgrid(track_id=old.id, source="cratemind", bpm=145.0),
        Fingerprint(track_id=new.id, chromaprint="new"), TrackBeatgrid(track_id=new.id, source="cratemind", bpm=144.9),
        DuplicateGroupTrack(group_id=group.id, track_id=old.id), DuplicateGroupTrack(group_id=group.id, track_id=new.id),
    ])
    session.commit()
    return old.id, new.id, other.id, group.id


@pytest.fixture
def measured(monkeypatch):
    """The preview begins 90 s into the full version."""
    monkeypatch.setattr(replace_file, "offset", lambda old, new: 90.0)


def test_the_counted_tables_are_the_users_work():
    assert {(table, column) for _, table, column in replace_file.MOVES} == set(relink._TASTE)


def test_preview_counts_what_moves_and_gives_the_offset(client, measured):
    with _session() as session:
        old_id, new_id, _, _ = _pair(session)
    found = client.get(URL, params={"old_id": old_id, "new_id": new_id}).json()
    assert found["moves"] == {"profile": 1, "tags": 1, "cues": 2, "downbeat": 1, "drops": 1, "sets": 1, "lists": 0,
                              "transitions": 1, "pair_notes": 1, "plays": 3}
    assert (found["offset_s"], found["timed"], found["left_out"]) == (90.0, 5, 0)
    assert (found["bpm_by_hand"], found["key_by_hand"], found["kept_own"]) == (True, True, [])
    assert found["old"]["absolute_path"] == "/lib/preview.mp3" and found["new"]["duration"] == 460.0


def test_the_work_moves_to_the_new_file_at_the_measured_offset(client, measured):
    with _session() as session:
        old_id, new_id, other_id, group_id = _pair(session)
    done = client.post(URL, json={"old_id": old_id, "new_id": new_id}).json()
    assert (done["old_id"], done["new_id"], done["offset_s"], done["moved_timed"], done["left_out"]) == (old_id, new_id, 90.0, 5, 0)
    assert verify_backup(done["backup"])["origin"] == "replace_file"
    with _session() as session:
        assert session.get(Track, old_id) is None
        new = session.get(Track, new_id)
        # The user's own: plays, a key and a BPM set by hand. The file's own stay the new file's.
        assert (new.play_count, new.key_manual, new.bpm_consensus_sources, new.duration) == (3, "8A", "manual:145", 460.0)
        assert new.analyzed_at is None                       # the old file's analysis date is not carried
        assert session.get(TrackDJProfile, new_id).personal_status == "weapon"
        assert sorted(c.position_ms for c in session.exec(select(TrackCue).where(TrackCue.track_id == new_id))) == [100_000, 230_000]
        assert session.exec(select(TrackDownbeat).where(TrackDownbeat.track_id == new_id)).one().downbeat_s == 90.5
        assert session.exec(select(DropVerdict).where(DropVerdict.track_id == new_id)).one().start_s == 150.0
        transition = session.exec(select(SetTransition)).one()
        assert (transition.from_track_id, transition.out_anchor_s, transition.in_anchor_s) == (new_id, 210.0, 8.0)
        assert transition.curve_points
        assert session.exec(select(SetTrack.track_id).order_by(SetTrack.position)).all() == [new_id, other_id]
        assert session.exec(select(TrackPairNote)).one().to_track_id == new_id
        assert session.exec(select(PlayEvent)).one().track_id == new_id
        assert session.exec(select(TrackTag)).one().track_id == new_id
        # Analysis is of a file: the new one keeps its own, and the old one's is not carried.
        assert session.exec(select(Fingerprint)).one().chromaprint == "new"
        assert session.exec(select(TrackBeatgrid)).one().bpm == 144.9
        assert session.exec(select(TrackStructure)).all() == []
        assert session.get(DuplicateGroup, group_id).status == "resolved"
        assert [(link.track_id, link.role) for link in session.exec(select(DuplicateGroupTrack))] == [(new_id, "master")]
        actions = {row.action: row for row in session.exec(select(AuditLog))}
        assert json.loads(actions["merge_moved_track"].after_json)["reason"] == replace_file.REASON
        assert json.loads(actions["replace_file"].after_json)["replaced"] == old_id


def test_what_lands_outside_the_new_file_is_left_out(client, monkeypatch):
    """The new file is shorter and nothing was measured: times stay, and what lies past its end goes."""
    monkeypatch.setattr(replace_file, "offset", lambda old, new: None)
    with _session() as session:
        old_id, new_id, _, _ = _pair(session, new_duration=100.0)
    found = client.get(URL, params={"old_id": old_id, "new_id": new_id}).json()
    assert (found["offset_s"], found["timed"], found["left_out"]) == (None, 5, 2)
    done = client.post(URL, json={"old_id": old_id, "new_id": new_id}).json()
    assert (done["offset_s"], done["moved_timed"], done["left_out"]) == (None, 3, 2)
    with _session() as session:
        assert [c.position_ms for c in session.exec(select(TrackCue))] == [10_000]
        transition = session.exec(select(SetTransition)).one()
        assert (transition.out_anchor_s, transition.curve_points, transition.in_anchor_s) == (None, None, 8.0)
        left = json.loads(session.exec(select(AuditLog).where(AuditLog.action == "replace_file")).one().before_json)["left_out"]
        assert {(row["table"]) for row in left} == {"track_cues", "set_transitions"}


def test_the_new_files_own_profile_stays(client, measured):
    with _session() as session:
        old_id, new_id, _, _ = _pair(session)
        session.add(TrackDJProfile(track_id=new_id, energy=4, personal_status="test"))
        session.commit()
    assert client.get(URL, params={"old_id": old_id, "new_id": new_id}).json()["kept_own"] == ["profile"]
    assert client.post(URL, json={"old_id": old_id, "new_id": new_id}).status_code == 200
    with _session() as session:
        assert session.get(TrackDJProfile, new_id).personal_status == "test"


def test_refusals_change_nothing(client, measured, monkeypatch):
    from app.jobs import worker

    monkeypatch.setattr(worker, "recover_orphan_jobs", lambda _session: 0)   # the job has no thread in this test
    with _session() as session:
        old_id, new_id, other_id, _ = _pair(session)
        missing = _track(session, "gone.mp3", missing=True)
        session.commit()
        missing_id = missing.id
    assert client.post(URL, json={"old_id": old_id, "new_id": old_id}).status_code == 422
    assert client.post(URL, json={"old_id": old_id, "new_id": 99_999}).status_code == 404
    assert client.post(URL, json={"old_id": old_id, "new_id": missing_id}).status_code == 409
    on_deck = client.post(URL, json={"old_id": old_id, "new_id": new_id, "deck_track_ids": [old_id]})
    assert on_deck.status_code == 409 and "deck" in on_deck.json()["detail"]
    with _session() as session:
        session.add(Job(kind="scan", status="running"))
        session.commit()
    assert client.post(URL, json={"old_id": old_id, "new_id": new_id}).status_code == 409
    with _session() as session:
        assert session.get(Track, old_id) is not None
        assert session.exec(select(TrackCue).where(TrackCue.track_id == old_id)).all()
        assert session.exec(select(AuditLog)).all() == []


def test_an_old_file_that_is_gone_can_still_hand_over_its_work(client):
    """No file to measure against: the offset is unknown and the times stay."""
    with _session() as session:
        old_id, new_id, _, _ = _pair(session)
        session.get(Track, old_id).missing = True
        session.commit()
    done = client.post(URL, json={"old_id": old_id, "new_id": new_id}).json()
    assert (done["offset_s"], done["moved_timed"]) == (None, 5)
    with _session() as session:
        assert sorted(c.position_ms for c in session.exec(select(TrackCue))) == [10_000, 140_000]


def test_a_file_saved_over_an_old_one_waits_for_the_analysis_again(db, tmp_path):
    ffprobe = shutil.which("ffprobe")
    if not ffprobe:
        pytest.skip("UNKNOWN: no ffprobe on PATH, so the scanner reads no duration to compare")
    lib = tmp_path / "lib"
    path = make_wav(lib / "a.wav", seconds=2.0, freq_seed=1)
    scanner.scan(db, [lib], ffprobe=ffprobe)
    track = db.exec(select(Track)).one()
    track.analyzed_at, track.bpm_grid = datetime.now(UTC), 145.0
    db.add_all([track, Fingerprint(track_id=track.id, chromaprint="old"), TrackStructure(track_id=track.id, version=1),
                TrackBeatgrid(track_id=track.id, source="cratemind", bpm=145.0),
                TrackBeatgrid(track_id=track.id, source="djay", bpm=145.0),
                TrackCue(track_id=track.id, position_ms=500, kind="cue")])
    db.commit()

    make_wav(path, seconds=2.0, freq_seed=1)                 # rewritten with the same audio: nothing is forgotten
    assert scanner.scan(db, [lib], ffprobe=ffprobe)["reanalyse_track_ids"] == []
    db.refresh(track)
    assert track.analyzed_at is not None and db.exec(select(Fingerprint)).one()

    make_wav(path, seconds=6.0, freq_seed=3)                 # the full version saved in its place
    assert scanner.scan(db, [lib], ffprobe=ffprobe)["reanalyse_track_ids"] == [track.id]
    db.refresh(track)
    assert (track.analyzed_at, track.bpm_grid) == (None, None)
    assert db.exec(select(Fingerprint)).all() == [] and db.exec(select(TrackStructure)).all() == []
    assert [grid.source for grid in db.exec(select(TrackBeatgrid))] == ["djay"]      # an imported grid is not ours to drop
    assert db.exec(select(TrackCue)).one().position_ms == 500                         # the user's work stays
