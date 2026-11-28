"""«Είναι ένας καλλιτέχνης» / «Είναι δύο καλλιτέχνες»: the owner's answer for one artist folder, read only by
the artist pages. Plan: .omc/plans/2026-11-29-collab-artists.md (stage 2). Every name here is invented.
"""
from __future__ import annotations

import hashlib
import json
from dataclasses import replace

import pytest
from sqlmodel import Session, select

from app.models import ArtistProfile, NameDecision, Track, TrackName
from app.services import names_decisions, names_show, names_store, names_switch
from app.services.artist_catalog import joint_members, rebuild_artist_profiles


@pytest.fixture(autouse=True)
def quiet_queue(monkeypatch):
    names_store._reset_queue()
    monkeypatch.setattr(names_store, "_ensure_dispatcher", lambda: None)
    monkeypatch.setattr(names_show, "reindex_changed", lambda session, track_ids=None, *, commit=True: 0)
    yield
    names_store._reset_queue()


@pytest.fixture
def runs(monkeypatch):
    asked: list[str] = []
    monkeypatch.setattr(names_store, "request_run", lambda cause, force=False: asked.append(cause) or True)
    return asked


def _rows(db, start, count, folder, acts, rules):
    out = []
    for n in range(start, start + count):
        t = Track(absolute_path=f"/lib/{n}.mp3", artist=" & ".join(acts), title=f"T{n}", raw_state="ok")
        db.add(t)
        db.flush()
        facts = {"acts": [{"name": a, "key": names_store.act_key(a), "role": "primary" if i == 0 else "collaborator"}
                          for i, a in enumerate(acts)]}
        db.add(TrackName(track_id=t.id, artist=" & ".join(acts), title=t.title, folder=folder, rules=rules,
                         facts_json=json.dumps(facts)))
        out.append(t)
    return out


def _library(db):
    """An EP folder written in two orders, and a one-track pair the engine keeps whole (N25)."""
    ep = _rows(db, 1, 3, "Jumpa & Rugo", ["Jumpa", "Rugo"], "N12") + _rows(db, 4, 2, "Jumpa & Rugo", ["Rugo", "Jumpa"], "N12s")
    pair = _rows(db, 6, 1, "Baby Dok & The Dentyst", ["Baby Dok", "The Dentyst"], "N25 N25q")
    db.commit()
    names_switch.set_on(db, True)
    return ep, pair


def _counts(db):
    db.expire_all()
    return {p.normalized_name: p.track_count for p in db.exec(select(ArtistProfile)).all() if p.track_count}


def _names(db):
    db.expire_all()
    return [r.model_dump() for r in db.exec(select(TrackName).order_by(TrackName.track_id)).all()]


def test_one_and_two_move_the_artist_pages_only_and_undo_restores_both(db, runs):
    ep, pair = _library(db)
    rebuild_artist_profiles(db)
    start = {"act:jumpa": 5, "act:rugo": 5, "act:babydokandthedentyst": 1}
    assert _counts(db) == start
    names_before = _names(db)

    one = names_decisions.artist_split(db, ep[4].id, "one")  # asked from a track of the other written order
    two = names_decisions.artist_split(db, pair[0].id, "two")
    assert runs == [f"decision:{one['id']}", f"decision:{two['id']}"]
    assert (one["kind"], one["scope"], one["value"]) == ("artist_split", "folder:jumpaandrugo", "one")
    rebuild_artist_profiles(db)
    assert _counts(db) == {"act:jumpaandrugo": 5, "act:babydok": 1, "act:thedentyst": 1}
    assert {t.artist_normalized for t in db.exec(select(Track)).all()} == {"act:jumpaandrugo", "act:babydok"}
    assert _names(db) == names_before  # no name, folder, status or rule changed

    for answer in (one, two):
        assert names_decisions.undo(db, answer["id"])["ok"] is True
    rebuild_artist_profiles(db)
    assert _counts(db) == start and _names(db) == names_before
    assert len(db.exec(select(NameDecision).where(NameDecision.kind == "artist_split")).all()) == 2  # revoked, kept


def test_a_second_answer_replaces_the_first_and_one_row_covers_every_written_order(db, runs):
    ep, _ = _library(db)
    names_decisions.artist_split(db, ep[0].id, "one")
    assert joint_members(db) == {}
    names_decisions.artist_split(db, ep[4].id, "two")
    assert set(joint_members(db)) == {t.id for t in ep}
    rows = db.exec(select(NameDecision).where(NameDecision.kind == "artist_split").order_by(NameDecision.id)).all()
    assert [(r.value, r.revoked_at is None) for r in rows] == [("one", False), ("two", True)]


def test_the_answers_list_reads_in_greek_and_shows_no_reach(db, runs):
    ep, pair = _library(db)
    one = names_decisions.artist_split(db, ep[0].id, "one")
    two = names_decisions.artist_split(db, pair[0].id, "two")
    names_store.write_run_record({"state": "done", "reach": {str(one["id"]): 0, str(two["id"]): 0}, "open": [],
                                  "patterns": []})
    items = {a["id"]: a for a in names_decisions.answers(db)["items"]}
    assert items[one["id"]]["text"] == "«Jumpa & Rugo»: ένας καλλιτέχνης"
    assert items[two["id"]]["text"] == "«Baby Dok & The Dentyst»: δύο καλλιτέχνες"
    assert items[one["id"]]["reach"] is None and items[two["id"]]["reach"] is None and items[one["id"]]["undoable"]
    for t in ep:  # the folder is gone: the answer stays listed, without an internal key
        db.delete(db.get(TrackName, t.id))
    db.commit()
    gone = {a["id"]: a for a in names_decisions.answers(db)["items"]}[one["id"]]["text"]
    assert gone == "Φάκελος που δεν υπάρχει πια: ένας καλλιτέχνης" and "jumpaandrugo" not in gone


def test_why_tells_the_members_and_whether_the_track_is_split(db, runs):
    ep, pair = _library(db)
    solo = _rows(db, 7, 1, "Ossa", ["Ossa"], "N24")[0]
    db.commit()
    assert names_show.why(db, ep[4].id)["artist_split"] == {
        "folder": "Jumpa & Rugo", "members": ["Jumpa", "Rugo"], "split": True}
    assert names_show.why(db, pair[0].id)["artist_split"] == {
        "folder": "Baby Dok & The Dentyst", "members": ["Baby Dok", "The Dentyst"], "split": False}
    assert names_show.why(db, solo.id)["artist_split"] is None
    names_decisions.artist_split(db, ep[0].id, "one")
    assert names_show.why(db, ep[4].id)["artist_split"]["split"] is False
    names_switch.set_on(db, False)
    assert names_show.why(db, ep[4].id)["artist_split"] is None  # off: the artist pages split nothing


# ---------------------------------------------------------------- the run: the digest line, and the engine never sees it
def _file(db, tmp_path, rel, artist, title, album=""):
    t = Track(absolute_path=str(tmp_path / "lib" / rel), file_name=rel.rsplit("/", 1)[-1], artist=artist, title=title,
              raw_artist=artist, raw_title=title, raw_album=album, raw_track_no="", raw_state="ok")
    db.add(t)
    db.commit()
    return t


def _digest_before(snap) -> str:
    """names_store.input_digest as it was before the artist_split line (main 2b7f539)."""
    from app.services.names import digest as engine_digest

    h = hashlib.sha256()

    def add(value) -> None:
        h.update(repr(value).encode("utf-8") + b"\n")

    add(("store", names_store.STORE_VERSION, engine_digest(), names_store.engine_ruleset(), snap.basis, snap.cold))
    for t in snap.inputs:
        add(replace(t, previous_artist="", previous_title="", previous_source_artist="", previous_source_title=""))
        e = snap.evidence.get(t.id) or {}
        add((e.get("stored_artist"), e.get("stored_title")))
    add(snap.references)
    add(sorted(snap.decisions, key=lambda d: (d.kind, d.scope)))
    add(sorted((k, v) for k, v in snap.decision_ids.items()))
    add(sorted(snap.accepted.items()))
    add((snap.unread, snap.stale_key_decisions))
    return h.hexdigest()


def test_a_run_record_from_before_gives_done_once_then_unchanged(db, tmp_path):
    for n in range(1, 4):
        _file(db, tmp_path, f"Nobra & Dyvel/Tidal EP/0{n}.mp3", "Nobra & Dyvel", f"Song {n}", "Tidal EP")
    assert names_store.run(db).state == "done"
    record = names_store.read_run_record()
    old = _digest_before(names_store.snapshot(db, with_off=False))
    assert old != record["input_digest"]  # the line is written also with no answer
    names_store.write_run_record({**record, "input_digest": old})

    first = names_store.run(db, cause="launch")
    assert (first.state, first.written) == ("done", 0)
    assert names_store.run(db, cause="launch").state == "unchanged"


def test_the_engine_gives_the_same_result_with_and_without_an_answer(db, tmp_path, runs):
    ep = [_file(db, tmp_path, f"Nobra & Dyvel/Tidal EP/0{n}.mp3", "Nobra & Dyvel", f"Song {n}", "Tidal EP")
          for n in range(1, 4)]
    _file(db, tmp_path, "Nobra/Solo.mp3", "Nobra", "Solo")
    names_store.run(db)
    before, names_before = names_store.snapshot(db), _names(db)

    answer = names_decisions.artist_split(db, ep[0].id, "one")
    after = names_store.snapshot(db)
    assert after.decisions == before.decisions and after.decision_ids == before.decision_ids
    assert after.artist_split == (("folder:nobraanddyvel", "one"),) and after.digest != before.digest
    result = names_store.run(db, cause=f"decision:{answer['id']}")
    assert (result.state, result.written) == ("done", 0) and _names(db) == names_before  # done: the rebuild follows

    names_decisions.undo(db, answer["id"])
    assert names_store.snapshot(db).digest == before.digest
    assert names_store.run(db).state == "done" and _names(db) == names_before


# ---------------------------------------------------------------- the route
def test_the_route_answers_and_refuses_in_greek(client, runs):
    import app.db as dbmod

    with Session(dbmod.get_engine()) as session:
        ep, pair = _library(session)
        open_ = _rows(session, 7, 1, "Who & Whom", ["Who", "Whom"], "N12")[0]
        session.get(TrackName, open_.id).status = "open"
        session.commit()
        ep_id, open_id = ep[0].id, open_.id
    given = client.post(f"/api/names/tracks/{ep_id}/artist-split", json={"value": "one"})
    assert given.status_code == 200
    assert (given.json()["kind"], given.json()["value"], given.json()["text"]) == (
        "artist_split", "one", "«Jumpa & Rugo»: ένας καλλιτέχνης")
    assert client.get(f"/api/names/tracks/{ep_id}").json()["artist_split"] == {
        "folder": "Jumpa & Rugo", "members": ["Jumpa", "Rugo"], "split": False}
    assert [a["id"] for a in client.get("/api/names/answers").json()["items"]] == [given.json()["id"]]
    assert client.post(f"/api/names/answers/{given.json()['id']}/undo").status_code == 200
    assert client.get(f"/api/names/tracks/{ep_id}").json()["artist_split"]["split"] is True
    for track_id in (open_id, 999):
        refused = client.post(f"/api/names/tracks/{track_id}/artist-split", json={"value": "two"})
        assert refused.status_code == 404 and refused.json()["detail"] == "Αυτό το κομμάτι δεν έχει φάκελο καλλιτέχνη."
    assert client.post(f"/api/names/tracks/{ep_id}/artist-split", json={"value": "three"}).status_code == 422
