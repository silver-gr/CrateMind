"""Collaboration EP folders on the artist pages: a track in one belongs to each artist the folder names.

Plan: .omc/plans/2026-11-29-collab-artists.md (stage 1). Every name here is invented.
"""
from __future__ import annotations

import json
from datetime import UTC, datetime

import pytest
from sqlmodel import select

from app.models import ArtistProfile, ArtistReview, Track, TrackName
from app.services import artist_intelligence, names_show, names_store, names_switch
from app.services.artist_catalog import _named, joint_members, rebuild_artist_profiles


@pytest.fixture(autouse=True)
def quiet_queue(monkeypatch):
    names_store._reset_queue()
    monkeypatch.setattr(names_store, "_ensure_dispatcher", lambda: None)
    monkeypatch.setattr(names_show, "reindex_changed", lambda session, track_ids=None, *, commit=True: 0)
    yield
    names_store._reset_queue()


def _track(db, n, artist, key=None):
    t = Track(absolute_path=f"/lib/{n}.mp3", artist=artist, title=f"T{n}", artist_normalized=key)
    db.add(t)
    db.flush()
    return t


def _row(db, track, folder, acts, rules="N24", status="sure"):
    facts = {"acts": [{"name": a, "key": names_store.act_key(a), "role": "primary" if i == 0 else "collaborator"}
                      for i, a in enumerate(acts)]}
    db.add(TrackName(track_id=track.id, artist=" & ".join(acts), title=track.title, folder=folder, status=status,
                     rules=rules, facts_json=json.dumps(facts)))


def _ep(db, start, count, folder, acts, rules="N12", key=None):
    tracks = [_track(db, n, " & ".join(acts), key) for n in range(start, start + count)]
    for t in tracks:
        _row(db, t, folder, acts, rules)
    return tracks


def _solo(db, n, name, key=None):
    t = _track(db, n, name, key)
    _row(db, t, name, [name])
    return t


def _on(db):
    db.commit()
    names_switch.set_on(db, True)


def _profiles(db):
    db.expire_all()
    return {p.normalized_name: p for p in db.exec(select(ArtistProfile)).all()}


def _keys(db):
    return {t.id: t.artist_normalized for t in db.exec(select(Track).order_by(Track.id)).all()}


def _confirm(db, profile, genre="Darkpsy"):
    profile.primary_subgenre = genre
    profile.last_enriched_at = datetime.now(UTC)
    db.add(profile)
    db.flush()
    db.add(ArtistReview(artist_id=profile.id, baseline_json="{}", state="confirmed", confirmed_choice="manual",
                        confirmed_at=datetime.now(UTC)))


# ---------------------------------------------------------------- the engine's EP rule, end to end
def _file(db, tmp_path, rel, artist, title, album=""):
    t = Track(absolute_path=str(tmp_path / "lib" / rel), file_name=rel.rsplit("/", 1)[-1], artist=artist, title=title,
              raw_artist=artist, raw_title=title, raw_album=album, raw_track_no="", raw_state="ok")
    db.add(t)
    db.commit()
    return t


def test_the_engines_ep_folder_gives_the_first_members_key_and_both_counts(db, tmp_path):
    ep = [_file(db, tmp_path, f"Nobra & Dyvel/Tidal EP/0{n}.mp3", "Nobra & Dyvel", f"Song {n}", "Tidal EP")
          for n in range(1, 5)]
    nobra = _file(db, tmp_path, "Nobra/Solo.mp3", "Nobra", "Solo")
    dyvel = _file(db, tmp_path, "Dyvel/Solo.mp3", "Dyvel", "Solo")
    names_store.run(db)
    names_switch.set_on(db, True)
    rows = {r.track_id: r for r in db.exec(select(TrackName)).all()}
    # A renamed rule id or folder fails here, before the rebuild reads the stored rows.
    assert all(rows[t.id].folder == "Nobra & Dyvel" and "N12" in rows[t.id].rules.split() for t in ep)
    # In step with the engine's folder step: one act's folder is the folder of its name.
    for t in (nobra, dyvel):
        acts = [a for a in json.loads(rows[t.id].facts_json)["acts"] if a["role"] in ("primary", "collaborator")]
        assert len(acts) == 1
        assert names_store.act_key(names_store.folder_of(acts[0]["name"])) == names_store.act_key(rows[t.id].folder)

    rebuild_artist_profiles(db)

    keys = _keys(db)
    assert {keys[t.id] for t in ep} == {"act:nobra"} and keys[dyvel.id] == "act:dyvel"
    profiles = _profiles(db)
    assert (profiles["act:nobra"].track_count, profiles["act:nobra"].canonical_name) == (5, "Nobra")
    assert (profiles["act:dyvel"].track_count, profiles["act:dyvel"].canonical_name) == (5, "Dyvel")
    assert "act:nobraanddyvel" not in profiles


# ---------------------------------------------------------------- who the members are
def test_two_written_orders_give_one_first_artist(db):
    a = _ep(db, 1, 3, "Jumpa & Rugo", ["Jumpa", "Rugo"])
    b = _ep(db, 4, 2, "Jumpa & Rugo", ["Rugo", "Jumpa"], rules="N12s N3")
    _on(db)
    rebuild_artist_profiles(db)
    assert set(_keys(db).values()) == {"act:jumpa"}
    profiles = _profiles(db)
    assert profiles["act:jumpa"].track_count == 5 and profiles["act:rugo"].track_count == 5
    assert joint_members(db)[b[0].id] == joint_members(db)[a[0].id] == [("act:jumpa", "Jumpa"), ("act:rugo", "Rugo")]


def test_a_member_with_one_own_track_and_five_ep_tracks_keeps_its_own_name(db):
    _solo(db, 1, "Ixo")
    _ep(db, 2, 5, "Ixo & Flow", ["Ixo", "Flow"])
    _on(db)
    rebuild_artist_profiles(db)
    profiles = _profiles(db)
    assert (profiles["act:ixo"].canonical_name, profiles["act:ixo"].track_count) == ("Ixo", 6)
    assert (profiles["act:flow"].canonical_name, profiles["act:flow"].track_count) == ("Flow", 5)


def test_a_folder_that_names_none_of_the_main_acts_keeps_its_own_key(db):
    tracks = _ep(db, 1, 2, "Kelvar & Mintrel", ["Kelvaro", "Mintrell"])  # a typed credit in another spelling
    _on(db)
    rebuild_artist_profiles(db)
    assert joint_members(db) == {}
    assert {_keys(db)[t.id] for t in tracks} == {"act:kelvarandmintrel"}


def test_a_short_name_inside_a_longer_one_is_no_member():
    assert _named("Baron Vex & Aro", ["Baron", "Aro", "Vex"]) == [("act:aro", "Aro")]
    assert _named("Aro & Baron Vex", ["Aro & Baron Vex"]) == [("act:aroandbaronvex", "Aro & Baron Vex")]
    assert _named("Aro & Baron Vex & Cid", ["Cid", "Baron Vex", "Aro"]) == [
        ("act:aro", "Aro"), ("act:baronvex", "Baron Vex"), ("act:cid", "Cid")]
    assert _named("Aro & Aro", ["Aro"]) == [("act:aro", "Aro")]
    assert _named("Aro", [""]) == []


def test_a_decided_album_with_a_one_act_track_leaves_no_joint_artist(db):
    both = _ep(db, 1, 2, "Ossa & Pexlo", ["Ossa", "Pexlo"])
    alone = _track(db, 3, "Ossa")
    _row(db, alone, "Ossa & Pexlo", ["Ossa"], "N12")
    _on(db)
    rebuild_artist_profiles(db)
    assert set(_keys(db).values()) == {"act:ossa"}
    profiles = _profiles(db)
    assert profiles["act:ossa"].track_count == 3 and profiles["act:pexlo"].track_count == 2
    assert "act:ossaandpexlo" not in profiles and len(both) == 2


def test_other_folders_and_rows_stay_as_they_were(db):
    pair = _ep(db, 1, 1, "Baby Dok & The Dentyst", ["Baby Dok", "The Dentyst"], rules="N25 N25q")
    x = _track(db, 2, "Vectra x Seppo")
    _row(db, x, "Vectra x Seppo", ["Vectra x Seppo"], "N24 N25q")
    loose = _track(db, 3, "Kelvaro & Mintrel")
    _row(db, loose, "Kelvaro", ["Kelvaro", "Mintrel"], "N24")
    lookalike = _track(db, 4, "Ana & Bo")
    _row(db, lookalike, "Ana & Bo", ["Ana", "Bo"], "N120 XN12")  # the rule id is a whole token, never a part of one
    open_ = _track(db, 5, "Who & Whom")
    _row(db, open_, "Who & Whom", ["Who", "Whom"], "N12", status="open")
    none = _track(db, 6, "")
    _row(db, none, "Unknown Artist", [], "N12", status="none")
    _on(db)
    rebuild_artist_profiles(db)
    assert joint_members(db) == {}
    keys = _keys(db)
    assert [keys[t.id] for t in (pair[0], x, loose, lookalike, open_, none)] == [
        "act:babydokandthedentyst", "act:vectraxseppo", "act:kelvaro", "act:anaandbo", None, None]


def test_switch_off_lists_no_members_and_keeps_todays_keys(db):
    tracks = _ep(db, 1, 3, "Ixo & Flow", ["Ixo", "Flow"])
    db.commit()
    assert joint_members(db) == {}
    rebuild_artist_profiles(db)
    assert {_keys(db)[t.id] for t in tracks} == {"ixo"}
    assert set(_profiles(db)) == {"ixo"}


# ---------------------------------------------------------------- the joint profile and the carry
def _stage5(db, own_tracks=1):
    """The library as stage 5 left it: the EP's tracks carry the joint key, whose profile holds a confirmed genre."""
    for n in range(1, own_tracks + 1):
        _solo(db, n, "Ixo", key="act:ixo")
    ep = _ep(db, 10, 5, "Ixo & Flow", ["Ixo", "Flow"], key="act:ixoandflow")
    joint = ArtistProfile(normalized_name="act:ixoandflow", canonical_name="Ixo & Flow", track_count=5)
    db.add(joint)
    db.flush()
    _confirm(db, joint, "Forest")
    return joint, ep


def test_the_joint_profile_and_its_review_survive_at_no_tracks(db):
    joint, _ = _stage5(db)
    joint_id = joint.id
    _on(db)
    rebuild_artist_profiles(db)
    kept = _profiles(db)["act:ixoandflow"]
    assert (kept.id, kept.track_count, kept.primary_subgenre) == (joint_id, 0, "Forest")
    review = db.get(ArtistReview, joint_id)
    assert review.state == "confirmed" and review.confirmed_choice == "manual"


def test_a_first_member_without_a_profile_copies_the_joint_finding(db):
    joint, _ = _stage5(db, own_tracks=0)
    _on(db)
    stats = rebuild_artist_profiles(db)
    profiles = _profiles(db)
    ixo = profiles["act:ixo"]
    assert stats["artists_carried"] == 1 and ixo.id != joint.id
    assert ixo.primary_subgenre == "Forest" and db.get(ArtistReview, ixo.id).state == "confirmed"
    assert profiles["act:flow"].primary_subgenre is None and db.get(ArtistReview, profiles["act:flow"].id) is None


def test_an_empty_profile_of_the_first_member_is_filled_and_the_joint_keeps_its_own(db):
    joint, _ = _stage5(db)
    empty = ArtistProfile(normalized_name="act:ixo", canonical_name="Ixo", track_count=1)
    db.add(empty)
    _on(db)
    empty_id = empty.id
    stats = rebuild_artist_profiles(db)
    profiles = _profiles(db)
    ixo = profiles["act:ixo"]
    assert stats["artists_carried"] == 1 and ixo.id == empty_id and ixo.track_count == 6
    assert ixo.primary_subgenre == "Forest" and db.get(ArtistReview, ixo.id).confirmed_choice == "manual"
    assert profiles["act:ixoandflow"].primary_subgenre == "Forest" and db.get(ArtistReview, joint.id) is not None
    assert rebuild_artist_profiles(db)["artists_carried"] == 0  # once: the keys no longer move


@pytest.mark.parametrize("held", ["finding", "review"])
def test_a_profile_with_a_finding_or_a_review_is_left_alone(db, held):
    _stage5(db)
    own = ArtistProfile(normalized_name="act:ixo", canonical_name="Ixo", track_count=1)
    db.add(own)
    db.flush()
    if held == "finding":
        own.primary_subgenre = "Twilight"
    else:
        db.add(ArtistReview(artist_id=own.id, baseline_json="{}", state="failed", error="x"))
    _on(db)
    stats = rebuild_artist_profiles(db)
    ixo = _profiles(db)["act:ixo"]
    assert stats["artists_carried"] == 0 and ixo.track_count == 6
    assert ixo.primary_subgenre == ("Twilight" if held == "finding" else None)
    review = db.get(ArtistReview, ixo.id)
    assert (review is None) if held == "finding" else (review.state == "failed")


def test_on_off_on_keeps_both_sets(db):
    joint, ep = _stage5(db)
    _on(db)
    rebuild_artist_profiles(db)
    on_keys = _keys(db)
    ids = {k: p.id for k, p in _profiles(db).items()}
    reviews = sorted(r.artist_id for r in db.exec(select(ArtistReview)).all())

    names_switch.set_on(db, False)
    rebuild_artist_profiles(db)
    assert {_keys(db)[t.id] for t in ep} == {"ixo"}
    off = _profiles(db)
    assert off["act:ixo"].track_count == off["act:flow"].track_count == off["act:ixoandflow"].track_count == 0
    assert off["ixo"].track_count == 6 and "flow" not in off

    names_switch.set_on(db, True)
    rebuild_artist_profiles(db)
    assert _keys(db) == on_keys
    profiles = _profiles(db)
    assert {k: profiles[k].id for k in ids} == ids  # nothing deleted, re-keyed or re-created
    assert profiles["act:ixo"].track_count == 6 and profiles["act:flow"].track_count == 5
    assert set(reviews) <= {r.artist_id for r in db.exec(select(ArtistReview)).all()}


# ---------------------------------------------------------------- research examples
def test_a_member_with_no_track_of_its_own_gets_the_ep_tracks_as_examples(db):
    _ep(db, 1, 5, "Ixo & Flow", ["Ixo", "Flow"])
    _on(db)
    rebuild_artist_profiles(db)
    flow = _profiles(db)["act:flow"]
    assert db.exec(select(Track).where(Track.artist_normalized == "act:flow")).all() == []
    payload, name, _ = artist_intelligence._prepare(db, flow.id, False, "")
    assert name == "Flow" and payload["normalized_name"] == "flow"
    assert [e["title"] for e in payload["library_examples"]] == ["T1", "T2", "T3"]
    assert {e["artist_credit"] for e in payload["library_examples"]} == {"Ixo & Flow"}
