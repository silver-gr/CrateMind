"""«Αφαίρεση από τη συλλογή»: records only. What is counted, what goes with a track, what stays, the
backup before a write, the refusals, and that no audio file is ever touched. Every row and file is built by hand."""
from __future__ import annotations

import ast
import json
import sqlite3
from datetime import UTC, datetime
from pathlib import Path

import pytest
from sqlalchemy import text
from sqlmodel import Session, SQLModel, select

from app.models import (
    AuditLog,
    DJSet,
    DropVerdict,
    DuplicateGroup,
    DuplicateGroupTrack,
    Fingerprint,
    Job,
    NameDecision,
    PlayEvent,
    PlaylistTrack,
    SavedSearch,
    SetTrack,
    SetTransition,
    SoundCloudMatchCandidate,
    SoundCloudTrack,
    Tag,
    TagWrite,
    Track,
    TrackBeatgrid,
    TrackCue,
    TrackDJProfile,
    TrackDownbeat,
    TrackName,
    TrackPairNote,
    TrackSound,
    TrackSoundCloudMatch,
    TrackStructure,
    TrackTag,
)
from app.services import library_paths, library_removal, scanner
from app.services.backup import verify_backup
from app.services.library_paths import LibraryRootMapping
from tests.conftest import make_wav

URL = "/api/library-removal"


def _engine():
    import app.db as dbmod

    return dbmod.get_engine()


def _track(session: Session, name: str, **fields) -> int:
    fields = {"absolute_path": fields.pop("path", f"/music/{name}.mp3"), "file_name": f"{name}.mp3",
              "title": f"title {name}", "artist": f"artist {name}", **fields}
    track = Track(**fields)
    session.add(track)
    session.commit()
    import app.db as dbmod

    dbmod.reindex_track(session, track.id)
    return track.id


def _everything(session: Session, track_id: int, other_id: int) -> dict:
    """One row in every table that references tracks.id, for `track_id` (pair rows with `other_id`)."""
    dj_set = DJSet(title="Set")
    tag = Tag(name=f"tag-{track_id}")
    group = DuplicateGroup(reason="same title")
    crate = SavedSearch(name="Imported", query="playlist:1")
    sc = SoundCloudTrack(soundcloud_track_id=900 + track_id, title="sc", raw_json="{}", fetched_at="2026-01-01")
    session.add_all([dj_set, tag, group, sc, crate])
    session.flush()
    now = datetime(2026, 11, 1, tzinfo=UTC)
    session.add_all([
        TrackDJProfile(track_id=track_id, energy=8, personal_status="weapon", notes="keep me"),
        TrackTag(track_id=track_id, tag_id=tag.id),
        PlaylistTrack(search_id=crate.id, track_id=track_id),
        TrackCue(track_id=track_id, position_ms=1000, kind="cue"),
        TrackDownbeat(track_id=track_id, downbeat_s=0.5),
        DropVerdict(track_id=track_id, start_s=16, verdict=True, revision=1),
        DropVerdict(track_id=track_id, start_s=32, verdict=False, revision=2),
        TrackBeatgrid(track_id=track_id, source="cratemind", bpm=140.0, straight=True, anchor_s=0.1),
        TrackStructure(track_id=track_id, version=4, data="{}"),
        TrackSound(track_id=track_id, method="sound-v1", vector=b"\0\0\0\0"),
        Fingerprint(track_id=track_id, chromaprint="AQAA"),
        TrackName(track_id=track_id, artist="A", title="T"),
        NameDecision(kind="track", track_id=track_id, value="A | T"),
        SetTrack(set_id=dj_set.id, position=0, track_id=other_id),
        SetTrack(set_id=dj_set.id, position=1, track_id=track_id, note="the drop"),
        SetTrack(set_id=dj_set.id, position=2, track_id=other_id),
        SetTransition(set_id=dj_set.id, from_track_id=other_id, to_track_id=track_id, preset="blend", bars=16,
                      volume_curve="[]", eq_curve="[]", filter_curve="[]"),
        SetTransition(set_id=dj_set.id, from_track_id=track_id, to_track_id=other_id, preset="blend", bars=16,
                      volume_curve="[]", eq_curve="[]", filter_curve="[]"),
        TrackPairNote(from_track_id=other_id, to_track_id=track_id, rating=5),
        TrackPairNote(from_track_id=track_id, to_track_id=other_id, rating=2),
        PlayEvent(track_id=track_id, set_id=dj_set.id, played_at=now),
        PlayEvent(track_id=other_id, played_at=now),
        DuplicateGroupTrack(group_id=group.id, track_id=track_id, role="duplicate"),
        DuplicateGroupTrack(group_id=group.id, track_id=other_id, role=None),
        TrackSoundCloudMatch(track_id=track_id, soundcloud_track_id=sc.soundcloud_track_id, confidence=1.0,
                             method="manual", reasons_json="[]", matched_at="2026-01-01"),
        SoundCloudMatchCandidate(track_id=track_id, soundcloud_track_id=sc.soundcloud_track_id, score=0.9,
                                 reasons_json="[]", evaluated_at="2026-01-01"),
        TagWrite(batch_id="b", track_id=track_id, path="/music/x.mp3", fields_json="{}", frames_json="{}", size=1,
                 mtime_ns_before=1, block_sha256_before="0", audio_sha256="0"),
    ])
    session.commit()
    return {"set": dj_set.id, "group": group.id, "tag": tag.id}


def _references(session: Session, track_id: int) -> dict[str, int]:
    out = {}
    for (table, column) in library_removal.RULES:
        n = session.execute(text(f'SELECT COUNT(*) FROM "{table}" WHERE "{column}" = :id'), {"id": track_id}).scalar_one()
        out[f"{table}.{column}"] = n
    return out


def _state(session: Session) -> tuple:
    session.expire_all()
    rows = {}
    for (name,) in session.execute(text(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != 'jobs'")).all():
        rows[name] = [tuple(row) for row in session.execute(text(f'SELECT * FROM "{name}" ORDER BY 1, 2'))]
    return tuple(sorted(rows.items()))


def _bundles(tmp_path: Path) -> list[Path]:
    return sorted((tmp_path / "bk").glob("cratemind-*"))


def _remove(session: Session, **scope) -> dict:
    dry = library_removal.run(session, dry_run=True, **scope)
    return library_removal.run(session, dry_run=False, expected=dry["count"], **scope)


# --- the rules cover the schema ---------------------------------------------------

def test_every_reference_to_a_track_has_a_rule(db):
    declared = {(table.name, fk.parent.name) for table in SQLModel.metadata.tables.values()
                for fk in table.foreign_keys if fk.column.table.name == "tracks"}
    assert declared == set(library_removal.RULES)
    assert library_removal._track_refs(db) == set(library_removal.RULES)
    assert set(library_removal.RULES.values()) == {"archive", "drop", "unlink"}


def test_an_unknown_reference_refuses_before_anything_is_counted(db):
    kept = _track(db, "kept", missing=True)
    db.execute(text("CREATE TABLE later_feature (id INTEGER PRIMARY KEY, track_id INTEGER REFERENCES tracks (id))"))
    db.commit()
    with pytest.raises(library_removal.RemovalError) as refused:
        library_removal.run(db, "missing", dry_run=True)
    # Greek for the user, with no table or column name on screen (those go to the log).
    assert refused.value.status == 500 and refused.value.message == library_removal.UNKNOWN_DATA
    assert "later_feature" not in refused.value.message and "track_id" not in refused.value.message
    assert db.get(Track, kept) is not None


# --- no audio file is touched --------------------------------------------------------

# Names that write to, move or delete a file. The service may use none of them, on any path.
FILE_VERBS = {"open", "unlink", "remove", "rmdir", "rmtree", "rename", "renames", "replace", "move", "copy", "copy2",
              "copyfile", "copytree", "write_text", "write_bytes", "touch", "truncate", "mkdir", "makedirs", "chmod",
              "utime", "symlink_to", "hardlink_to", "link"}
FILE_MODULES = {"os", "shutil", "pathlib", "tempfile", "io", "subprocess", "mutagen"}


def test_the_service_has_no_way_to_change_a_file():
    source = Path(library_removal.__file__).read_text(encoding="utf-8")
    offenders = []
    for node in ast.walk(ast.parse(source)):
        if isinstance(node, ast.Name) and node.id in FILE_VERBS | FILE_MODULES:
            offenders.append(f"{node.lineno} {node.id}")
        elif isinstance(node, ast.Attribute) and node.attr in FILE_VERBS:
            offenders.append(f"{node.lineno} .{node.attr}")
        elif isinstance(node, ast.Import):
            offenders += [f"{node.lineno} import {a.name}" for a in node.names if a.name.split(".")[0] in FILE_MODULES]
        elif isinstance(node, ast.ImportFrom):
            names = {(node.module or "").split(".")[0], (node.module or "").split(".")[-1], *(a.name for a in node.names)}
            offenders += [f"{node.lineno} from {node.module} import {name}" for name in sorted(names & (FILE_MODULES | {"tag_writer"}))]
    assert offenders == []


def test_a_removal_leaves_the_file_exactly_as_it_was_and_the_next_scan_lists_it_bare(db, tmp_path):
    lib = tmp_path / "lib"
    wav = make_wav(lib / "Artist - Song.wav", freq_seed=3)
    other = make_wav(lib / "Other - Thing.wav", freq_seed=5)
    scanner.scan(db, [lib])
    track = db.exec(select(Track).where(Track.file_name == "Artist - Song.wav")).one()
    track_id = track.id
    db.add(TrackDJProfile(track_id=track_id, energy=8, personal_status="weapon"))
    db.commit()
    before = {path: (path.read_bytes(), path.stat().st_mtime_ns, path.stat().st_ino, path.stat().st_size)
              for path in (wav, other)}
    folder_before = sorted(p.name for p in lib.iterdir())

    dry = library_removal.run(db, "tracks", track_ids=[track_id], dry_run=True)
    assert (dry["count"], dry["returning"], dry["missing"], dry["lost"]["rated"]) == (1, 1, 0, 1)
    done = library_removal.run(db, "tracks", track_ids=[track_id], dry_run=False, expected=1)

    assert done["removed"] == 1 and done["track_ids"] == [track_id]
    assert sorted(p.name for p in lib.iterdir()) == folder_before
    for path, (data, mtime, inode, size) in before.items():
        stat = path.stat()
        assert (path.read_bytes(), stat.st_mtime_ns, stat.st_ino, stat.st_size) == (data, mtime, inode, size)
    db.expire_all()
    assert db.exec(select(Track.file_name)).all() == ["Other - Thing.wav"]

    # The file is still in a music folder that is switched on: the next scan lists it again, as a new track.
    assert scanner.scan(db, [lib])["added"] == 1
    db.expire_all()
    back = db.exec(select(Track).where(Track.file_name == "Artist - Song.wav")).one()
    assert db.get(TrackDJProfile, back.id) is None
    assert wav.read_bytes() == before[wav][0] and wav.stat().st_mtime_ns == before[wav][1]


# --- what goes and what stays -----------------------------------------------------------

def test_a_removed_track_takes_every_row_that_names_it_and_nothing_else(db, tmp_path):
    other = _track(db, "other")
    gone = _track(db, "gone")
    untouched = _track(db, "untouched")
    db.add(TrackDJProfile(track_id=untouched, energy=3))
    made = _everything(db, gone, other)
    assert all(_references(db, gone).values())
    other_refs = _references(db, other)

    dry = library_removal.run(db, "tracks", track_ids=[gone], dry_run=True)
    assert dry["lost"] == {
        "rated": 1, "tagged": 1, "with_cues": 1, "with_downbeat": 1, "with_grid": 1, "in_sets": 1, "set_rows": 1,
        "sets": 1, "transitions": 2, "pair_notes": 2, "plays": 1, "played": 1, "name_answers": 1, "source_links": 1,
        "drop_answers": 2,
    }
    assert _bundles(tmp_path) == []          # a count takes no backup and writes nothing
    # A grid row that only records "no grid could be made" is not a grid the user loses.
    db.add(TrackBeatgrid(track_id=other, source="cratemind"))
    db.commit()
    assert library_removal.run(db, "tracks", track_ids=[other], dry_run=True)["lost"]["with_grid"] == 0
    done = library_removal.run(db, "tracks", track_ids=[gone], dry_run=False, expected=1)

    db.expire_all()
    assert db.get(Track, gone) is None
    refs = _references(db, gone)
    assert not any(refs.values()), refs
    assert db.execute(text("SELECT COUNT(*) FROM track_search WHERE rowid = :id"), {"id": gone}).scalar_one() == 0
    assert db.execute(text("PRAGMA foreign_key_check")).all() == []
    # The other track keeps its own rows; only the pair rows it shared with the removed track went.
    after = _references(db, other)
    assert after["set_tracks.track_id"] == other_refs["set_tracks.track_id"] == 2
    assert after["play_events.track_id"] == 1
    assert after["track_pair_notes.from_track_id"] == after["set_transitions.to_track_id"] == 0
    assert db.get(TrackDJProfile, untouched).energy == 3
    # The set keeps its other rows in order; the tag write stays without its track; the tag itself stays.
    assert [(row.position, row.track_id) for row in db.exec(select(SetTrack).order_by(SetTrack.position)).all()] == [
        (0, other), (2, other)]
    assert db.exec(select(TagWrite)).one().track_id is None
    assert db.get(Tag, made["tag"]) is not None and db.get(DJSet, made["set"]) is not None
    # One copy left in a group that waited for review: resolved, with that copy kept.
    assert db.get(DuplicateGroup, made["group"]).status == "resolved"
    assert [(row.track_id, row.role) for row in db.exec(select(DuplicateGroupTrack)).all()] == [(other, "master")]
    assert done["set_ids"] == [made["set"]] and done["warning"] is None

    # The batch: a header with the bundle's path, and the track's row with the user's work that went with it.
    header = db.get(AuditLog, done["batch_id"])
    assert (header.action, header.entity_type) == ("library_removal", "library_removal")
    assert json.loads(header.after_json)["backup"] == done["backup"]
    row = db.exec(select(AuditLog).where(AuditLog.action == "library_removal", AuditLog.entity_type == "track")).one()
    kept = json.loads(row.before_json)
    assert row.entity_id == gone and kept["track"]["absolute_path"] == "/music/gone.mp3"
    assert kept["track_dj_profile"][0]["notes"] == "keep me" and kept["set_tracks"][0]["note"] == "the drop"
    assert kept["track_tags"][0]["tag_name"] == f"tag-{gone}"
    assert sorted((answer["start_s"], answer["verdict"], answer["revision"]) for answer in kept["drop_verdicts"]) == [
        (16.0, 1, 1), (32.0, 0, 2),
    ]
    assert {name for name, rule in ((t, r) for (t, _c), r in library_removal.RULES.items()) if rule == "archive"} <= set(kept)
    assert not {"fingerprints", "track_beatgrids", "track_structures", "track_sounds", "track_names"} & set(kept)
    assert json.loads(row.after_json) == {"batch": header.id, "scope": "tracks", "path": "/music/gone.mp3"}

    # The bundle was taken before the write: it verifies, and it still holds the track and its rating.
    bundle = Path(done["backup"])
    assert _bundles(tmp_path) == [bundle]
    verify_backup(bundle)
    with sqlite3.connect(f"{(bundle / 'catalog.sqlite').as_uri()}?mode=ro", uri=True) as copy:
        assert copy.execute("SELECT title FROM tracks WHERE id = ?", (gone,)).fetchone() == ("title gone",)
        assert copy.execute("SELECT energy FROM track_dj_profile WHERE track_id = ?", (gone,)).fetchone() == (8,)


def test_a_group_left_empty_goes_and_a_group_with_two_copies_stays_in_review(db):
    a, b, c, d = (_track(db, name) for name in "abcd")
    pair, triple = DuplicateGroup(reason="x"), DuplicateGroup(reason="y")
    db.add_all([pair, triple])
    db.flush()
    db.add_all([DuplicateGroupTrack(group_id=pair.id, track_id=a), DuplicateGroupTrack(group_id=pair.id, track_id=b),
                DuplicateGroupTrack(group_id=triple.id, track_id=a), DuplicateGroupTrack(group_id=triple.id, track_id=c),
                DuplicateGroupTrack(group_id=triple.id, track_id=d)])
    db.commit()
    pair_id, triple_id = pair.id, triple.id

    _remove(db, scope="tracks", track_ids=[a, b])

    db.expire_all()
    assert db.get(DuplicateGroup, pair_id) is None
    assert db.get(DuplicateGroup, triple_id).status == "needs_review"
    assert sorted(row.track_id for row in db.exec(select(DuplicateGroupTrack)).all()) == [c, d]


# --- count first, then exactly that count --------------------------------------------------

def test_a_different_count_writes_nothing_and_takes_no_backup(db, tmp_path):
    first, second = _track(db, "one", missing=True), _track(db, "two", missing=True)
    before = _state(db)
    for wrong in (0, 1, 3, None):
        with pytest.raises(library_removal.RemovalError) as refused:
            library_removal.run(db, "missing", dry_run=False, expected=wrong)
        assert refused.value.status == 409 and "2 κομμάτια" in refused.value.message
    assert _state(db) == before and _bundles(tmp_path) == []
    assert library_removal.run(db, "missing", dry_run=False, expected=2)["track_ids"] == [first, second]


def test_the_same_count_of_other_tracks_writes_nothing(db, tmp_path):
    back, stays = _track(db, "back", missing=True), _track(db, "stays", missing=True)
    later = _track(db, "later")
    dry = library_removal.run(db, "missing", dry_run=True)
    assert dry["count"] == 2 and dry["digest"]
    # Before the user confirms, a scan finds one file again and misses another: still two, but not the two counted.
    db.execute(text("UPDATE tracks SET missing = 0 WHERE id = :id"), {"id": back})
    db.execute(text("UPDATE tracks SET missing = 1 WHERE id = :id"), {"id": later})
    db.commit()
    before = _state(db)
    with pytest.raises(library_removal.RemovalError) as refused:
        library_removal.run(db, "missing", dry_run=False, expected=2, digest=dry["digest"])
    assert refused.value.status == 409
    assert _state(db) == before and _bundles(tmp_path) == []
    fresh = library_removal.run(db, "missing", dry_run=True)
    assert fresh["digest"] != dry["digest"]
    done = library_removal.run(db, "missing", dry_run=False, expected=2, digest=fresh["digest"])
    assert done["track_ids"] == [stays, later] and db.get(Track, back) is not None


def test_nothing_to_remove_takes_no_backup_and_no_batch(db, tmp_path):
    _track(db, "present")
    before = _state(db)
    assert library_removal.run(db, "missing", dry_run=False, expected=0)["removed"] == 0
    assert library_removal.run(db, "tracks", track_ids=[987654], dry_run=False, expected=0)["removed"] == 0
    assert _state(db) == before and _bundles(tmp_path) == []


def test_without_a_verified_backup_nothing_is_written(db, tmp_path, monkeypatch):
    _track(db, "gone", missing=True)
    before = _state(db)

    def no_space(*_args, **_kwargs):
        raise OSError("Insufficient free space for backup")

    monkeypatch.setattr(library_removal, "create_backup", no_space)
    with pytest.raises(library_removal.RemovalError) as refused:
        library_removal.run(db, "missing", dry_run=False, expected=1)
    assert refused.value.status == 503 and "ελεύθερος χώρος" in refused.value.message

    def broken(_bundle):
        raise ValueError("checksum mismatch")

    monkeypatch.undo()
    monkeypatch.setattr(library_removal, "verify_backup", broken)
    with pytest.raises(library_removal.RemovalError) as refused:
        library_removal.run(db, "missing", dry_run=False, expected=1)
    assert refused.value.status == 503 and "Δεν αφαιρέθηκε τίποτα" in refused.value.message
    assert _state(db) == before


def test_a_failure_inside_the_write_rolls_everything_back(db, monkeypatch):
    gone, other = _track(db, "gone"), _track(db, "other")
    _everything(db, gone, other)
    before = _state(db)
    monkeypatch.setattr(library_removal, "_settle_duplicate_groups",
                        lambda *_: (_ for _ in ()).throw(RuntimeError("late failure")))
    with pytest.raises(RuntimeError, match="late failure"):
        library_removal.run(db, "tracks", track_ids=[gone], dry_run=False, expected=1)
    assert _state(db) == before


# --- the three scopes ------------------------------------------------------------------------

OFF = LibraryRootMapping("off-key", "/downloads", "posix", "/downloads", enabled=False)
ON = LibraryRootMapping("on-key", "/music", "posix", "/music", enabled=True)
WINDOWS_OFF = LibraryRootMapping("win-key", "D:\\Samples", "windows", None, enabled=False)


@pytest.fixture
def folders(monkeypatch):
    monkeypatch.setattr(library_paths, "mapping_context", lambda mappings=None: ((ON, OFF, WINDOWS_OFF), True))


def test_missing_takes_every_missing_track_and_no_other(db):
    gone = [_track(db, "m1", missing=True), _track(db, "m2", missing=True)]
    here = _track(db, "here")
    dry = library_removal.run(db, "missing", dry_run=True)
    assert (dry["count"], dry["missing"], dry["returning"]) == (2, 2, 0)
    assert _remove(db, scope="missing")["track_ids"] == gone
    db.expire_all()
    assert db.exec(select(Track.id)).all() == [here]


def test_a_switched_off_folder_gives_up_its_tracks_and_only_them(db, folders):
    inside = [_track(db, "d1", path="/downloads/a/d1.mp3"), _track(db, "d2", path="/downloads/d2.mp3", missing=True)]
    sibling = _track(db, "sib", path="/downloads-old/x.mp3")       # a folder that only starts with the same letters
    music = _track(db, "m", path="/music/m.mp3")
    windows = _track(db, "w", path="D:\\samples\\Kick.wav")        # a Windows folder compares without case

    assert library_removal.overview(db) == {"missing": 1, "folders": [
        {"root_key": "on-key", "path": "/music", "enabled": True, "count": 1},
        {"root_key": "off-key", "path": "/downloads", "enabled": False, "count": 2},
        {"root_key": "win-key", "path": "D:\\Samples", "enabled": False, "count": 1}]}
    dry = library_removal.run(db, "folder", root_key="off-key", dry_run=True)
    assert (dry["count"], dry["returning"], dry["missing"]) == (2, 0, 1)   # a switched-off folder is never scanned
    assert _remove(db, scope="folder", root_key="off-key")["track_ids"] == inside
    assert _remove(db, scope="folder", root_key="win-key")["track_ids"] == [windows]
    db.expire_all()
    assert db.exec(select(Track.id).order_by(Track.id)).all() == [sibling, music]


def test_a_folder_that_is_on_or_unknown_is_refused(db, folders):
    _track(db, "m", path="/music/m.mp3")
    for key, status, words in (("on-key", 409, "Αφαίρεσέ τον πρώτα"), ("nope", 404, "δεν βρέθηκε"), (None, 422, "δεν βρέθηκε")):
        with pytest.raises(library_removal.RemovalError) as refused:
            library_removal.run(db, "folder", root_key=key, dry_run=True)
        assert refused.value.status == status and words in refused.value.message
    with pytest.raises(library_removal.RemovalError):
        library_removal.run(db, "everything", dry_run=True)


def test_selected_tracks_say_which_files_the_next_scan_brings_back(db, folders):
    in_music = _track(db, "m", path="/music/m.mp3")
    gone_file = _track(db, "g", path="/music/g.mp3", missing=True)
    in_off = _track(db, "d", path="/downloads/d.mp3")
    outside = _track(db, "o", path="/elsewhere/o.mp3")
    dry = library_removal.run(db, "tracks", track_ids=[in_music, gone_file, in_off, outside, 424242], dry_run=True)
    assert (dry["count"], dry["returning"], dry["missing"]) == (4, 1, 1)


def test_without_folder_mappings_the_configured_roots_decide(db, tmp_path):
    inside = _track(db, "in", path=str(tmp_path / "lib" / "a" / "in.mp3"))
    lookalike = _track(db, "look", path=str(tmp_path / "lib2" / "look.mp3"))
    dry = library_removal.run(db, "tracks", track_ids=[inside, lookalike], dry_run=True)
    assert (dry["count"], dry["returning"]) == (2, 1)
    assert library_removal.overview(db) == {"missing": 0, "folders": []}


def test_a_selection_past_the_bound_variable_limit_is_removed_in_one_go(db, low_variable_limit):
    with Session(low_variable_limit) as session:
        session.add_all([Track(absolute_path=f"/music/{n}.mp3", missing=True) for n in range(150)])
        session.commit()
        ids = list(session.exec(select(Track.id)).all())
        assert _remove(session, scope="tracks", track_ids=ids)["removed"] == 150
        assert session.exec(select(Track.id)).all() == []


# --- refusals ------------------------------------------------------------------------------------

@pytest.mark.parametrize("kind", ["scan", "analyze", "names", "fingerprint", "artist_enrich"])
@pytest.mark.parametrize("status", ["pending", "running"])
def test_it_refuses_while_any_job_waits_or_runs(db, monkeypatch, kind, status):
    from app.jobs import worker

    monkeypatch.setattr(worker, "recover_orphan_jobs", lambda _session: 0)   # the job has no thread in this test
    _track(db, "gone", missing=True)
    job = Job(kind=kind, status=status)
    db.add(job)
    db.commit()
    before = _state(db)
    for dry_run in (True, False):
        with pytest.raises(library_removal.RemovalError) as refused:
            library_removal.run(db, "missing", dry_run=dry_run, expected=1)
        assert refused.value.status == 409 and f"#{job.id}" in refused.value.message
    assert _state(db) == before
    job.status = "done"
    db.add(job)
    db.commit()
    assert library_removal.run(db, "missing", dry_run=False, expected=1)["removed"] == 1


def test_it_refuses_a_track_that_is_loaded_on_a_deck(db):
    loaded, also, free = _track(db, "loaded", missing=True), _track(db, "also", missing=True), _track(db, "free")
    before = _state(db)
    for dry_run in (True, False):
        with pytest.raises(library_removal.RemovalError) as refused:
            library_removal.run(db, "missing", deck_track_ids=[loaded, free], dry_run=dry_run, expected=2)
        assert refused.value.status == 409
        assert "«artist loaded – title loaded» είναι φορτωμένο σε deck" in refused.value.message
    with pytest.raises(library_removal.RemovalError) as refused:
        library_removal.run(db, "missing", deck_track_ids=[loaded, also], dry_run=True)
    assert "και 1 κομμάτι ακόμη είναι φορτωμένα σε decks. Βγάλε τα από τα decks" in refused.value.message
    assert _state(db) == before
    assert library_removal.run(db, "missing", deck_track_ids=[free], dry_run=False, expected=2)["removed"] == 2


def test_a_job_cannot_start_between_the_check_and_the_commit(db, monkeypatch):
    """The whole run holds worker.submission_lock, the lock every job start takes."""
    from app.jobs import worker

    _track(db, "gone", missing=True)
    held = []
    real = library_removal._delete

    def spy(*args, **kwargs):
        held.append(worker.submission_lock._is_owned())
        return real(*args, **kwargs)

    monkeypatch.setattr(library_removal, "_delete", spy)
    library_removal.run(db, "missing", dry_run=False, expected=1)
    assert held == [True]


# --- the identity library ----------------------------------------------------------------------------

def test_the_identity_library_retires_the_removed_track_and_keeps_no_pointer(db, tmp_path, monkeypatch):
    from app.services import canonical_library as canonical
    from app.services.identity_sync import sync_local_rows
    from tests.test_identity_sync import installed_identity, local_row

    path = installed_identity(tmp_path, monkeypatch)
    gone = _track(db, "gone", path="/library/Song.mp3")
    stays = _track(db, "stays", path="/library/Other.mp3")
    with canonical.connect(path) as identity:
        identity.execute("BEGIN IMMEDIATE")
        sync_local_rows(identity, [local_row(gone), local_row(stays, absolute_path="/library/Other.mp3")])

    done = _remove(db, scope="tracks", track_ids=[gone])

    assert done["warning"] is None
    with canonical.connect(path) as identity:
        retired = identity.execute("SELECT * FROM entities WHERE id = ?", (f"local:{gone}",)).fetchone()
        metadata = json.loads(retired["metadata_json"])
        assert retired["local_track_id"] is None and json.loads(retired["normalized_json"])["local_track_id"] is None
        assert metadata["catalog_current"] is False
        assert metadata["asset_lifecycle"]["state"] == "retired"
        assert metadata["asset_lifecycle"]["original_catalog_track_id"] == gone
        assert metadata["asset_lifecycle"]["original_path"] == "/library/Song.mp3"
        kept = identity.execute("SELECT * FROM entities WHERE id = ?", (f"local:{stays}",)).fetchone()
        assert kept["local_track_id"] == stays and "asset_lifecycle" not in json.loads(kept["metadata_json"])
        events = identity.execute(
            "SELECT recording_id FROM canonical_events WHERE action = 'authorized_missing_asset_retired'").fetchall()
        assert [row[0] for row in events] == [retired["recording_id"]]
    # The bundle taken before the write holds the identity library as it was.
    with sqlite3.connect(f"{(Path(done['backup']) / 'identity.sqlite').as_uri()}?mode=ro", uri=True) as copy:
        assert copy.execute("SELECT local_track_id FROM entities WHERE id = ?", (f"local:{gone}",)).fetchone() == (gone,)


def test_a_failed_identity_step_keeps_the_removal_and_says_so(db, monkeypatch):
    gone = _track(db, "gone", missing=True)
    monkeypatch.setattr(library_removal, "_retire_identity", lambda *_: (_ for _ in ()).throw(sqlite3.OperationalError("locked")))
    done = library_removal.run(db, "missing", dry_run=False, expected=1)
    assert done["removed"] == 1 and "ταυτοτήτων" in done["warning"]
    db.expire_all()
    assert db.get(Track, gone) is None


def test_no_identity_library_is_no_error(db):
    _track(db, "gone", missing=True)
    assert library_removal.run(db, "missing", dry_run=False, expected=1)["warning"] is None


# --- the routes ------------------------------------------------------------------------------------------

def test_removal_routes_count_write_and_refuse(client, tmp_path):
    with Session(_engine()) as session:
        gone = _track(session, "gone", missing=True, artist="Findable Artist")
        here = _track(session, "here")
        crate_set = DJSet(title="Night")
        session.add(crate_set)
        session.flush()
        session.add_all([SetTrack(set_id=crate_set.id, position=0, track_id=gone),
                         SetTrack(set_id=crate_set.id, position=1, track_id=here),
                         PlayEvent(track_id=gone, played_at=datetime(2026, 11, 1, tzinfo=UTC))])
        session.commit()
        set_id = crate_set.id
    cover = tmp_path / "cache" / "artwork"
    cover.mkdir(parents=True, exist_ok=True)
    for name in (f"{gone}.jpg", f"{gone}.none", f"{here}.jpg"):
        (cover / name).write_bytes(b"x")

    assert client.get(URL).json() == {"missing": 1, "folders": []}
    assert len(client.get("/api/tracks").json()) == 2 and len(client.get("/api/tracks?q=findable").json()) == 1

    assert client.post(URL, json={"scope": "missing"}).status_code == 422          # no confirmed count
    assert client.post(URL, json={"scope": "all", "dry_run": True}).status_code == 422
    loaded = client.post(URL, json={"scope": "missing", "dry_run": True, "deck_track_ids": [gone]})
    assert loaded.status_code == 409 and "φορτωμένο σε deck" in loaded.json()["detail"]
    dry = client.post(URL, json={"scope": "missing", "dry_run": True}).json()
    assert (dry["count"], dry["lost"]["in_sets"], dry["lost"]["plays"], dry["removed"], dry["backup"]) == (1, 1, 1, 0, None)
    stale = client.post(URL, json={"scope": "missing", "expected": 2})
    assert stale.status_code == 409 and "Δεν αφαιρέθηκε τίποτα" in stale.json()["detail"]
    assert len(client.get("/api/tracks").json()) == 2

    other = client.post(URL, json={"scope": "missing", "expected": 1, "digest": "0" * 16})  # one track, not the counted one
    assert other.status_code == 409 and len(client.get("/api/tracks").json()) == 2
    done = client.post(URL, json={"scope": "missing", "expected": 1, "digest": dry["digest"]}).json()
    assert (done["removed"], done["track_ids"], done["set_ids"]) == (1, [gone], [set_id])
    assert Path(done["backup"]).is_dir() and Path(done["backup"]).parent == tmp_path / "bk"

    # The list (also its cached blank form), the search, the set and the history follow.
    assert [row["id"] for row in client.get("/api/tracks").json()] == [here]
    assert client.get("/api/tracks?q=findable").json() == []
    assert client.get(f"/api/tracks/{gone}").status_code == 404
    assert [row["track"]["id"] for row in client.get(f"/api/sets/{set_id}").json()["tracks"]] == [here]
    assert client.get("/api/history").json()["plays"] == []
    assert client.get(URL).json() == {"missing": 0, "folders": []}
    # The removed track's cached cover is gone (its id can be given out again); the other track's stays.
    assert sorted(p.name for p in cover.iterdir()) == [f"{here}.jpg"]

    # A present track: the artists' counts follow its removal (a missing track was never counted there).
    client.post("/api/artists/rebuild")
    assert [(row["name"], row["track_count"]) for row in client.get("/api/artists/names").json()] == [("artist here", 1)]
    one = client.post(URL, json={"scope": "tracks", "track_ids": [here], "dry_run": True}).json()
    assert (one["count"], one["missing"]) == (1, 0)
    assert client.post(URL, json={"scope": "tracks", "track_ids": [here], "expected": 1}).json()["removed"] == 1
    assert client.get("/api/tracks").json() == []
    assert client.get("/api/artists/names").json() == []
