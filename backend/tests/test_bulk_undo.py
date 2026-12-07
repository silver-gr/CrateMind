"""«Αναίρεση» of a bulk edit (services/bulk_edit.undo_batch): exact restore, later edits kept, one transaction."""
from __future__ import annotations

import json

from sqlalchemy import event, func
from sqlmodel import Session, select

from app.models import AuditLog, Track, TrackDJProfile, TrackTag
from app.services import facets, search
from tests.test_bulk_tagging import _batch, _engine, _purpose_value, _tracks, _voice


def _undo(client, batch_id):
    return client.post(f"/api/tracks/batch-profile/{batch_id}/undo")


def _state():
    with Session(_engine()) as session:
        return (
            sorted((r.track_id, r.tag_id) for r in session.exec(select(TrackTag)).all()),
            sorted(
                (p.track_id, p.energy, p.valence, p.set_role, p.personal_status)
                for p in session.exec(select(TrackDJProfile)).all()
            ),
        )


def _tags(track_id):
    with Session(_engine()) as session:
        return sorted(session.exec(select(TrackTag.tag_id).where(TrackTag.track_id == track_id)).all())


def test_undo_restores_profile_and_tags_exactly(client):
    ids = _tracks(3, profile={"energy": 5})
    (other,) = _tracks(1, title="Other {i}", profile={"energy": 5})
    value = _purpose_value()
    before = _state()
    r = _batch(client, {"track_ids": ids, "profile": {"energy": 8}, "add_tag_ids": [value]})
    batch_id = r.json()["batch_id"]
    assert isinstance(batch_id, int)
    assert _state() != before
    commits = []
    listener = lambda _conn: commits.append(1)  # noqa: E731
    event.listen(_engine(), "commit", listener)
    try:
        r = _undo(client, batch_id)
    finally:
        event.remove(_engine(), "commit", listener)
    assert r.status_code == 200, r.text
    assert len(commits) == 1
    body = r.json()
    assert body["restored"] == 3 and body["kept"] == 0
    assert body["changes"] == [{"track_id": i, "patch": {"energy": 5}} for i in ids]
    assert body["tag_track_ids"] == ids
    assert _state() == before
    with Session(_engine()) as session:
        assert search.search(session, "χαλαρωση") == []  # the search index followed
        assert {t.id for t in search.search(session, "energy:5")} == set(ids) | {other}
        rows = session.exec(
            select(AuditLog).where(AuditLog.action == "bulk_edit_undo", AuditLog.entity_type == "track")
        ).all()
        assert [row.entity_id for row in rows] == ids
        assert json.loads(rows[0].before_json) == {"energy": 8, "tags_removed": [value]}
        assert json.loads(rows[0].after_json) == {"energy": 5, "batch": batch_id}


def test_undo_twice_and_unknown_batches_are_refused_in_greek(client):
    ids = _tracks(1, profile={"energy": 5})
    batch_id = _batch(client, {"track_ids": ids, "profile": {"energy": 8}}).json()["batch_id"]
    assert _undo(client, batch_id).status_code == 200
    after = _state()
    r = _undo(client, batch_id)
    assert r.status_code == 409 and r.json()["detail"] == "Αυτή η μαζική αλλαγή έχει ήδη αναιρεθεί."
    with Session(_engine()) as session:
        track_row = session.exec(select(AuditLog.id).where(AuditLog.action == "batch_update")).first()
    for unknown in (999999, track_row):  # no such row, and a row that is no batch header
        r = _undo(client, unknown)
        assert r.status_code == 404 and r.json()["detail"] == "Η μαζική αλλαγή δεν βρέθηκε."
    assert _state() == after


def test_an_edit_that_changes_nothing_has_no_batch(client):
    ids = _tracks(2, profile={"energy": 8})
    r = _batch(client, {"track_ids": ids, "profile": {"energy": 8}})
    assert r.status_code == 200 and r.json()["batch_id"] is None
    with Session(_engine()) as session:
        assert session.execute(select(func.count()).select_from(AuditLog)).scalar_one() == 0


def test_the_edit_counts_the_tracks_it_changed_as_the_undo_does(client):
    ids = _tracks(4, profile={"energy": 8})
    others = _tracks(2, title="Other {i}", profile={"energy": 5})
    r = _batch(client, {"track_ids": ids + others, "profile": {"energy": 8}})
    body = r.json()
    assert body["updated"] == 6 and body["track_ids"] == ids + others  # the scope, as before
    assert body["changed"] == 2
    assert _undo(client, body["batch_id"]).json()["restored"] == 2
    unchanged = _batch(client, {"track_ids": ids, "profile": {"energy": 8}}).json()
    assert unchanged["changed"] == 0 and unchanged["batch_id"] is None


def test_later_hand_edits_survive_the_undo(client):
    t1, t2, t3 = _tracks(3, profile={"energy": 5})
    value = _purpose_value()
    batch_id = _batch(client, {"track_ids": [t1, t2, t3], "profile": {"energy": 8}, "add_tag_ids": [value]}).json()["batch_id"]
    assert client.patch(f"/api/tracks/{t2}/profile", json={"energy": 3}).status_code == 200
    with Session(_engine()) as session:
        facets.apply_tag_changes(session, t3, [], [value])
    r = _undo(client, batch_id)
    body = r.json()
    assert body["restored"] == 3 and body["kept"] == 2
    with Session(_engine()) as session:
        assert [session.get(TrackDJProfile, t).energy for t in (t1, t2, t3)] == [5, 3, 5]
    assert _tags(t1) == [] and _tags(t2) == [] and _tags(t3) == []
    assert {c["track_id"] for c in body["changes"]} == {t1, t3}
    assert body["tag_track_ids"] == [t1, t2]


def test_a_track_without_a_profile_goes_back_to_the_defaults(client):
    (t1,) = _tracks(1)
    batch_id = _batch(client, {"track_ids": [t1], "profile": {"energy": 8, "personal_status": "approved"}}).json()["batch_id"]
    r = _undo(client, batch_id)
    assert r.json()["changes"] == [{"track_id": t1, "patch": {"energy": None, "personal_status": "unknown"}}]
    with Session(_engine()) as session:
        prof = session.get(TrackDJProfile, t1)
        assert (prof.energy, prof.personal_status) == (None, "unknown")


def test_an_older_word_comes_back_although_no_editor_offers_it(client):
    (t1,) = _tracks(1, profile={"set_role": "peak"})
    batch_id = _batch(client, {"track_ids": [t1], "profile": {"set_role": "opener"}}).json()["batch_id"]
    assert _undo(client, batch_id).status_code == 200
    with Session(_engine()) as session:
        assert session.get(TrackDJProfile, t1).set_role == "peak"


def test_single_value_replacement_is_put_back_only_while_the_new_value_stands(client):
    t1, t2, t3 = _tracks(3)
    a, b = _voice()
    _batch(client, {"track_ids": [t1, t2], "add_tag_ids": [a]})
    batch_id = _batch(client, {"track_ids": [t1, t2, t3], "add_tag_ids": [b]}).json()["batch_id"]
    with Session(_engine()) as session:
        facets.apply_tag_changes(session, t2, [], [b])  # by hand since: t2 holds no value
    body = _undo(client, batch_id).json()
    assert _tags(t1) == [a] and _tags(t2) == [] and _tags(t3) == []
    assert body["kept"] == 1 and body["restored"] == 2


def test_removed_values_are_linked_again_unless_something_changed(client):
    t1, t2, t3, t4 = _tracks(4)
    a, b = _voice()
    plain = _purpose_value()
    _batch(client, {"track_ids": [t1, t2, t3], "add_tag_ids": [a]})
    _batch(client, {"track_ids": [t4], "add_tag_ids": [plain]})
    batch_id = _batch(client, {"track_ids": [t1, t2, t3, t4], "remove_tag_ids": [a, plain]}).json()["batch_id"]
    with Session(_engine()) as session:
        facets.apply_tag_changes(session, t2, [b], [])  # another value of the single-value vocabulary since
        facets.apply_tag_changes(session, t3, [a], [])  # put back by hand since
    body = _undo(client, batch_id).json()
    assert (_tags(t1), _tags(t2), _tags(t3), _tags(t4)) == ([a], [b], [a], [plain])
    assert body["restored"] == 2 and body["kept"] == 2


def test_a_value_deleted_since_is_not_invented_again(client):
    (t1,) = _tracks(1)
    a, _b = _voice()
    _batch(client, {"track_ids": [t1], "add_tag_ids": [a]})
    batch_id = _batch(client, {"track_ids": [t1], "remove_tag_ids": [a]}).json()["batch_id"]
    with Session(_engine()) as session:
        facets.delete_value(session, a, force=True)
    r = _undo(client, batch_id)
    assert r.status_code == 200 and r.json()["restored"] == 0 and r.json()["kept"] == 1
    assert _tags(t1) == []


def test_a_track_record_that_left_the_library_is_never_touched(client):
    t1, t2 = _tracks(2, profile={"energy": 5})
    batch_id = _batch(client, {"track_ids": [t1, t2], "profile": {"energy": 8}}).json()["batch_id"]
    with Session(_engine()) as session:
        # t1's record was removed and its id given to another track that happens to hold the written value
        session.add(AuditLog(action="library_removal", entity_type="track", entity_id=t1))
        session.commit()
        assert session.get(Track, t1) is not None
    body = _undo(client, batch_id).json()
    assert body["restored"] == 1 and body["kept"] == 1
    with Session(_engine()) as session:
        assert [session.get(TrackDJProfile, t).energy for t in (t1, t2)] == [8, 5]


def test_only_the_named_batch_is_undone(client):
    ids = _tracks(2, profile={"energy": 5})
    first = _batch(client, {"track_ids": ids[:1], "profile": {"energy": 8}}).json()["batch_id"]
    second = _batch(client, {"track_ids": ids[1:], "profile": {"energy": 2}}).json()["batch_id"]
    assert first != second
    assert _undo(client, first).json()["restored"] == 1
    with Session(_engine()) as session:
        assert [session.get(TrackDJProfile, t).energy for t in ids] == [5, 2]
    assert _undo(client, second).json()["restored"] == 1


def test_query_scope_undo(client):
    _tracks(40, title="Ambient {i}", profile={"valence": 4})
    before = _state()
    r = _batch(client, {"query": "ambient", "profile": {"valence": 9}}).json()
    assert r["updated"] == 40
    assert _undo(client, r["batch_id"]).json()["restored"] == 40
    assert _state() == before
