"""Per-set transitions: routes, audit, cascade and backup (hermetic fixtures only)."""
from __future__ import annotations

import itertools
import json

import pytest
from sqlalchemy import text
from sqlmodel import Session, select

from app.models import AuditLog, DJSet, SetTrack, SetTransition, Track, TrackDJProfile
from app.services.set_transitions import PRESETS, PairInput, ProfileHints, resolve_auto

_paths = itertools.count()


def _engine():
    from app.db import get_engine
    return get_engine()


def _track(**kw) -> int:
    n = next(_paths)
    with Session(_engine(), expire_on_commit=False) as session:
        track = Track(absolute_path=f"/x/st-{n}.wav", file_name=f"st-{n}.wav", missing=False, **kw)
        session.add(track)
        session.commit()
        return track.id


def _set(client, track_ids: list[int], title: str = "Set") -> int:
    set_id = client.post("/api/sets", json={"title": title}).json()["id"]
    for tid in track_ids:
        assert client.post(f"/api/sets/{set_id}/tracks", json={"track_id": tid}).status_code == 200
    return set_id


@pytest.fixture
def three(client):
    a = _track(bpm=140.0, key_text="9A", duration=300.0)
    b = _track(bpm=141.0, key_text="9A", duration=280.0)
    c = _track(bpm=160.0, key_text="3B", duration=260.0)
    with Session(_engine()) as session:
        session.add(TrackDJProfile(track_id=c, transition_role="safe_blend"))
        session.commit()
    return _set(client, [a, b, c]), (a, b, c)


def _body(a: int, b: int, **kw) -> dict:
    return {"from_track_id": a, "to_track_id": b, "preset": "blend", "bars": 8,
            "volume_curve": "overlap", "eq_curve": "three_band", "filter_curve": "none", **kw}


def _list(client, set_id: int) -> list[dict]:
    response = client.get(f"/api/sets/{set_id}/transitions")
    assert response.status_code == 200
    return response.json()["transitions"]


def test_list_returns_auto_for_unsaved_pairs(client, three):
    set_id, (a, b, c) = three
    rows = _list(client, set_id)
    assert [(r["from_track_id"], r["to_track_id"]) for r in rows] == [(a, b), (b, c)]
    expected = [
        resolve_auto(PairInput(140.0, 141.0, "9A", "9A", None, None)),
        resolve_auto(PairInput(141.0, 160.0, "9A", "3B", None, ProfileHints(None, None))),
    ]
    for row, want in zip(rows, expected):
        assert row["persisted"] is False and row["id"] is None and row["updated_at"] is None
        assert row["set_id"] == set_id
        assert row["preset"] == "auto"
        assert row["resolved_preset"] in PRESETS and row["resolved_preset"] == want.preset
        assert row["out_anchor_s"] is None and row["in_anchor_s"] is None
        assert row["reasons"] and row["reasons"] == list(want.reasons)
        assert (row["bars"], row["volume_curve"], row["eq_curve"], row["filter_curve"], row["loop_beats"],
                row["tempo_match"]) == (want.bars, want.volume_curve, want.eq_curve, want.filter_curve,
                                        want.loop_beats, want.tempo_match)
    # c carries the older transition_role "safe_blend": Auto does not read it, so the clash keeps the short swap
    assert [(r["resolved_preset"], r["bars"]) for r in rows] == [("bass_swap", 48), ("bass_swap", 8)]
    assert rows[1]["reasons"] == ["key_clash", "bpm_far"]
    assert client.get("/api/sets/9999/transitions").status_code == 404


def test_both_routes_take_the_library_profile(client, three):
    set_id, (a, b, _c) = three
    url = f"/api/sets/{set_id}/transitions"
    plain = _list(client, set_id)
    for profile in ("dj", "therapy"):
        assert client.get(url, params={"profile": profile}).json()["transitions"] == plain
    for profile in ("dj", "therapy"):
        saved = client.post(url, params={"profile": profile}, json=_body(a, b, preset="auto"))
        assert saved.status_code == 200 and saved.json()["resolved_preset"] == "bass_swap"
    assert client.get(url, params={"profile": "other"}).status_code == 422
    assert client.post(url, params={"profile": "DJ"}, json=_body(a, b, preset="auto")).status_code == 422


def test_two_texture_neighbours_get_the_full_length_in_the_dj_profile_only(client):
    """«Μελωδία» reaches Auto only in the DJ profile: therapy rates it on ten steps with another meaning."""
    a = _track(bpm=140.0, key_text="9A", duration=300.0)
    b = _track(bpm=141.0, key_text="3B", duration=300.0)
    c = _track(bpm=141.0, key_text="9A", duration=300.0)
    with Session(_engine()) as session:
        for track_id, melody in ((a, 2), (b, 3), (c, 8)):
            session.add(TrackDJProfile(track_id=track_id, melody=melody))
        session.commit()
    set_id = _set(client, [a, b, c])
    url = f"/api/sets/{set_id}/transitions"
    rows = _list(client, set_id)
    assert [(r["resolved_preset"], r["bars"]) for r in rows] == [
        ("bass_swap", 48), ("bass_swap", 8)]  # b -> c: only one side is «υφή»
    assert rows[0]["reasons"] == ["key_clash", "texture_pair", "bpm_close"]
    assert rows[1]["reasons"] == ["key_clash", "bpm_close"]
    therapy = client.get(url, params={"profile": "therapy"}).json()["transitions"]
    assert [r["bars"] for r in therapy] == [8, 8]
    assert therapy[0]["reasons"] == ["key_clash", "bpm_close"]
    # a saved Auto row without anchors is resolved again on every read, so it follows the ratings too
    assert client.post(url, json=_body(a, b, preset="auto")).json()["bars"] == 48
    assert client.post(url, params={"profile": "therapy"}, json=_body(a, b, preset="auto")).json()["bars"] == 8
    with Session(_engine()) as session:
        session.get(TrackDJProfile, b).melody = 5
        session.commit()
    assert _list(client, set_id)[0]["bars"] == 8


_PLAYED = ("preset", "resolved_preset", "bars", "volume_curve", "eq_curve", "filter_curve", "loop_beats",
           "tempo_match", "out_anchor_s", "in_anchor_s")


@pytest.mark.parametrize("anchors", [(200.5, 0.25), (200.5, None), (None, 0.0)])
def test_a_tuned_auto_row_plays_what_was_saved(client, three, anchors):
    """The rows saved as «Αυτόματο» before the recipes hold 8 bars, overlap, three_band: they stay that blend,
    whatever the resolver answers for the pair today, and after a change of tempo too."""
    set_id, (a, b, _c) = three
    out_s, in_s = anchors
    saved = client.post(f"/api/sets/{set_id}/transitions",
                        json=_body(a, b, preset="auto", out_anchor_s=out_s, in_anchor_s=in_s))
    assert saved.status_code == 200, saved.text
    out = saved.json()
    assert out["persisted"] is True and isinstance(out["id"], int) and out["updated_at"]
    assert out["reasons"] == []  # today's Auto would pick «Αλλαγή μπάσου»: its reasons are not this blend's
    want = ("auto", "blend", 8, "overlap", "three_band", "none", None, True, out_s, in_s)
    assert tuple(out[name] for name in _PLAYED) == want
    with Session(_engine()) as session:
        session.get(Track, b).bpm = 98.0
        session.commit()
    first = _list(client, set_id)[0]
    assert tuple(first[name] for name in _PLAYED) == want
    assert (first["id"], first["updated_at"]) == (out["id"], out["updated_at"])


@pytest.mark.parametrize("stored, name", [
    (dict(bars=4, volume_curve="smooth", eq_curve="none", tempo_match=False), "fade"),
    (dict(bars=16, volume_curve="smooth", eq_curve="bass_swap_center"), "afterglow"),
    (dict(bars=1, volume_curve="center_cut", eq_curve="bass_cut_quick", tempo_match=False), "slam"),
    (dict(bars=4, volume_curve="overlap", eq_curve="bass_swap_start", filter_curve="hpf_in", loop_beats=4), "surge"),
    (dict(bars=20, volume_curve="carry", eq_curve="bass_swap_beat"), "bass_swap"),
])
def test_a_tuned_auto_row_is_named_by_its_curves(client, three, stored, name):
    set_id, (a, b, _c) = three
    assert client.post(f"/api/sets/{set_id}/transitions",
                       json=_body(a, b, preset="auto", out_anchor_s=120.0, in_anchor_s=0.0, **stored)).status_code == 200
    first = _list(client, set_id)[0]
    assert (first["preset"], first["resolved_preset"]) == ("auto", name)
    assert {key: first[key] for key in stored} == stored


@pytest.mark.parametrize("bars, changed, want", [
    (48, {}, ["same_key", "bpm_close"]),
    (16, {}, ["same_key", "bpm_close"]),       # the planner fits a window to the intro: still today's choice
    (48, {"key_manual": "3B"}, []),            # today's 8 bars for a clash do not explain the stored 48
    (8, {"key_manual": "3B"}, ["key_clash", "bpm_close"]),
    (48, {"bpm": 98.0}, []),                   # today's echo_tail does not explain a bass swap
    (48, {"bpm": None}, []),
])
def test_a_tuned_auto_row_gives_reasons_only_while_they_explain_it(client, three, bars, changed, want):
    """The pill's tooltip is why Auto chose the type, so a pair that changed since the save gives no reason
    for the stored one; what plays is the stored row either way."""
    set_id, (a, b, _c) = three
    stored = dict(bars=bars, volume_curve="carry", eq_curve="bass_swap_beat", out_anchor_s=120.0, in_anchor_s=0.0)
    assert client.post(f"/api/sets/{set_id}/transitions", json=_body(a, b, preset="auto", **stored)).status_code == 200
    with Session(_engine()) as session:
        for name, value in changed.items():
            setattr(session.get(Track, b), name, value)
        session.commit()
    first = _list(client, set_id)[0]
    assert (first["resolved_preset"], first["bars"], first["tempo_match"]) == ("bass_swap", bars, True)
    assert first["reasons"] == want


@pytest.mark.parametrize("side, switch, cuts", [
    ("to", "can_cut_into", True), ("from", "can_cut_out_of", True),
    ("from", "can_cut_into", False), ("to", "can_cut_out_of", False),
])
def test_a_cut_switch_counts_on_its_own_side_of_the_pair(client, side, switch, cuts):
    """Out of the tempo range the profile's cut switches choose the type: into the next track, out of the first."""
    a, b = _track(bpm=98.0, key_text="9A", duration=300.0), _track(bpm=160.0, key_text="9A", duration=300.0)
    with Session(_engine()) as session:
        session.add(TrackDJProfile(track_id=b if side == "to" else a, **{switch: True}))
        session.commit()
    set_id = _set(client, [a, b])
    want = (("cut_on_one", ["bpm_out_of_range", "same_key", "profile_cut"]) if cuts
            else ("echo_tail", ["bpm_out_of_range", "same_key"]))
    unsaved = _list(client, set_id)[0]
    saved = client.post(f"/api/sets/{set_id}/transitions", json=_body(a, b, preset="auto")).json()
    listed = client.post("/api/transitions/auto", json={"track_ids": [a, b]}).json()["transitions"][0]
    for row in (unsaved, saved, listed):
        assert (row["resolved_preset"], row["reasons"]) == want and row["tempo_match"] is False


def test_a_tuned_auto_row_no_preset_names_falls_back_to_the_resolver(client, three):
    set_id, (a, b, _c) = three
    for curves in (dict(volume_curve="linear"), dict(volume_curve="center_cut", eq_curve="none")):  # the 2nd is a cut's
        out = client.post(f"/api/sets/{set_id}/transitions",
                          json=_body(a, b, preset="auto", out_anchor_s=120.0, in_anchor_s=0.5, **curves)).json()
        assert tuple(out[name] for name in _PLAYED) == (
            "auto", "bass_swap", 48, "carry", "bass_swap_beat", "none", None, True, 120.0, 0.5)


def test_a_saved_auto_row_without_anchors_follows_the_resolver(client, three):
    set_id, (a, b, _c) = three
    saved = client.post(f"/api/sets/{set_id}/transitions", json=_body(a, b, preset="auto")).json()
    assert tuple(saved[name] for name in _PLAYED) == (
        "auto", "bass_swap", 48, "carry", "bass_swap_beat", "none", None, True, None, None)
    with Session(_engine()) as session:
        session.get(Track, b).bpm = 98.0
        session.commit()
    first = _list(client, set_id)[0]
    assert tuple(first[name] for name in _PLAYED) == (
        "auto", "echo_tail", 8, "echo_line", "none", "none", None, False, None, None)
    assert "bpm_out_of_range" in first["reasons"]
    assert first["id"] == saved["id"] and first["updated_at"] == saved["updated_at"]


def test_upsert_round_trip_and_validation(client, three):
    set_id, (a, b, c) = three
    url = f"/api/sets/{set_id}/transitions"
    first = client.post(url, json=_body(a, b))
    assert first.status_code == 200, first.text
    out = first.json()
    assert out["persisted"] is True and out["preset"] == "blend" and out["bars"] == 8
    assert out["resolved_preset"] is None and out["reasons"] == []
    again = client.post(url, json=_body(a, b, bars=4, loop_beats=16, tempo_match=False)).json()
    assert again["id"] == out["id"] and again["bars"] == 4 and again["loop_beats"] == 16
    assert again["tempo_match"] is False
    stored = _list(client, set_id)[0]
    assert stored["persisted"] is True and stored["bars"] == 4 and stored["id"] == out["id"]
    none = client.post(url, json=_body(b, c, preset="none", bars=0, volume_curve="center_cut",
                                      eq_curve="none")).json()
    assert none["preset"] == "none" and none["bars"] == 0
    # The hand-picked presets and their curves are stored as sent (their specs live in the frontend).
    for hand in (dict(preset="echo_out", bars=16, volume_curve="echo_out", eq_curve="none"),
                 dict(preset="long_blend", bars=32, volume_curve="fade_cut", eq_curve="bass_swap_staged"),
                 dict(preset="lull_drop", bars=16, volume_curve="lull_drop", eq_curve="none",
                      filter_curve="hpf_out"),
                 dict(preset="band_by_band", bars=16, volume_curve="overlap", eq_curve="band_by_band"),
                 dict(preset="bass_swap", bars=64, volume_curve="carry", eq_curve="bass_swap_beat"),
                 dict(preset="journey", bars=32, volume_curve="ring", eq_curve="bass_swap_ring",
                      filter_curve="lpf_tail"),
                 dict(preset="borrowed_drop", bars=8, volume_curve="enter_build", eq_curve="none"),
                 dict(preset="top_first", bars=16, volume_curve="overlap", eq_curve="top_first"),
                 dict(preset="cut_on_one", bars=2, volume_curve="enter_end", eq_curve="bass_out_last"),
                 dict(preset="echo_tail", bars=8, volume_curve="echo_line", eq_curve="none"),
                 dict(preset="short_lull", bars=4, volume_curve="enter_end", eq_curve="none",
                      filter_curve="hpf_half_out")):
        kept = client.post(url, json=_body(b, c, **hand)).json()
        assert {k: kept[k] for k in hand} == hand and kept["resolved_preset"] is None
    for bad in (
        _body(a, b, bars=65),
        _body(a, b, bars=-1),
        _body(a, b, loop_beats=3),
        _body(a, b, bars=1, loop_beats=16),
        _body(a, b, preset="none", bars=2),
        _body(a, b, preset="fade", bars=0),
        _body(a, b, preset="bogus"),
        _body(a, b, volume_curve="bogus"),
        _body(a, b, out_anchor_s=300.0),     # from-track duration is 300 s
        _body(a, b, in_anchor_s=280.0),      # to-track duration is 280 s
        _body(a, b, out_anchor_s=-0.5),
    ):
        assert client.post(url, json=bad).status_code == 422, bad
    nan = json.dumps(_body(a, b, out_anchor_s=float("nan")))  # json.dumps writes a bare NaN
    assert client.post(url, content=nan, headers={"content-type": "application/json"}).status_code == 422
    outsider = _track(bpm=120.0)
    assert client.post(url, json=_body(a, outsider)).status_code == 404
    assert client.post("/api/sets/9999/transitions", json=_body(a, b)).status_code == 404
    assert client.delete(f"/api/sets/9999/transitions/{a}/{b}").status_code == 404
    assert _list(client, set_id)[0]["bars"] == 4


def test_delete_resets_to_auto(client, three):
    set_id, (a, b, _c) = three
    assert client.post(f"/api/sets/{set_id}/transitions", json=_body(a, b, preset="slam", bars=1,
                                                                      volume_curve="center_cut",
                                                                      eq_curve="bass_cut_quick")).status_code == 200
    url = f"/api/sets/{set_id}/transitions/{a}/{b}"
    assert client.delete(url).json() == {"removed": True}
    assert client.delete(url).json() == {"removed": False}
    first = _list(client, set_id)[0]
    assert first["persisted"] is False and first["preset"] == "auto" and first["resolved_preset"] == "bass_swap"


def test_reorder_keeps_transition_by_pair(client, three):
    set_id, (a, b, c) = three
    assert client.post(f"/api/sets/{set_id}/transitions",
                       json=_body(a, b, preset="slam", bars=1, volume_curve="center_cut",
                                  eq_curve="bass_cut_quick")).status_code == 200
    reorder = f"/api/sets/{set_id}/tracks/reorder"
    assert client.patch(reorder, json={"ordered_track_ids": [c, a, b]}).status_code == 200
    rows = _list(client, set_id)
    assert [(r["from_track_id"], r["to_track_id"], r["persisted"]) for r in rows] == [
        (c, a, False), (a, b, True)]
    assert rows[1]["preset"] == "slam"
    # The pair is no longer adjacent: its row is kept but ignored on read.
    assert client.patch(reorder, json={"ordered_track_ids": [b, a, c]}).status_code == 200
    assert [r["persisted"] for r in _list(client, set_id)] == [False, False]
    with Session(_engine()) as session:
        assert len(session.exec(select(SetTransition)).all()) == 1


def test_track_delete_cascades(client, three):
    set_id, (a, b, c) = three
    url = f"/api/sets/{set_id}/transitions"
    assert client.post(url, json=_body(a, b)).status_code == 200
    assert client.post(url, json=_body(b, c)).status_code == 200
    with Session(_engine()) as session:
        session.exec(text("PRAGMA foreign_keys=ON"))
        # set_tracks.track_id has no cascade: remove the membership first.
        session.exec(text("DELETE FROM set_tracks WHERE track_id = :i").bindparams(i=a))
        session.exec(text("DELETE FROM tracks WHERE id = :i").bindparams(i=a))
        session.commit()
        remaining = session.exec(select(SetTransition)).all()
        assert [(r.from_track_id, r.to_track_id) for r in remaining] == [(b, c)]


def test_audit_rows_written(client, three):
    set_id, (a, b, _c) = three
    assert client.post(f"/api/sets/{set_id}/transitions", json=_body(a, b)).status_code == 200
    assert client.post(f"/api/sets/{set_id}/transitions", json=_body(a, b, bars=4)).status_code == 200
    assert client.delete(f"/api/sets/{set_id}/transitions/{a}/{b}").json() == {"removed": True}
    with Session(_engine()) as session:
        rows = session.exec(select(AuditLog).where(AuditLog.entity_type == "set_transition")
                            .order_by(AuditLog.id)).all()
    assert [r.action for r in rows] == ["set_transition_update", "set_transition_update",
                                        "set_transition_delete"]
    assert rows[0].before_json is None and '"bars": 8' in rows[0].after_json
    assert '"bars": 8' in rows[1].before_json and '"bars": 4' in rows[1].after_json
    assert '"bars": 4' in rows[2].before_json and rows[2].after_json is None


def test_backup_round_trip(client, three):
    from app.services.backup import _export_metadata
    from app.services.legacy_import import import_metadata

    set_id, (a, b, c) = three
    assert client.post(f"/api/sets/{set_id}/transitions",
                       json=_body(a, b, preset="slam", bars=1, volume_curve="center_cut",
                                  eq_curve="bass_cut_quick", out_anchor_s=250.0)).status_code == 200
    with Session(_engine()) as session:
        payload = _export_metadata(session)
        paths = {t.id: t.absolute_path for t in session.exec(select(Track)).all()}
    assert len(payload["set_transitions"]) == 1
    exported = payload["set_transitions"][0]
    assert (exported["set_id"], exported["from_track_id"], exported["to_track_id"]) == (set_id, a, b)
    assert exported["preset"] == "slam" and exported["out_anchor_s"] == 250.0

    # Old ids differ from local ids: the importer must remap set and both tracks.
    old = {a: 900, b: 901, c: 902}
    legacy = {
        "version": 2,
        "tracks": [{"id": old[t], "absolute_path": paths[t]} for t in (a, b, c)]
        + [{"id": 999, "absolute_path": "/gone/missing.wav"}],
        "sets": [{"id": 70, "title": "Set"}, {"id": 71, "title": "Imported"}],
        "set_tracks": [{"set_id": 71, "position": i, "track_id": old[t]} for i, t in enumerate((a, b, c))],
        "set_transitions": [
            {**exported, "set_id": 70, "from_track_id": 901, "to_track_id": 902},  # existing set: skipped
            {**exported, "set_id": 71, "from_track_id": 900, "to_track_id": 901},  # imported
            {**exported, "set_id": 71, "from_track_id": 901, "to_track_id": 999},  # unmatched track
            {**exported, "set_id": 71, "from_track_id": 901, "to_track_id": 902, "bars": 99},  # invalid
            {**exported, "set_id": 71, "from_track_id": 901, "to_track_id": 902, "out_anchor_s": 280.0},  # past end
        ],
    }
    with Session(_engine()) as session:
        result = import_metadata(session, legacy)
        assert result["sets"] == 1 and result["set_transitions"] == 1
        assert result["skipped_set_transitions"] == 3
        new_set = session.exec(select(DJSet).where(DJSet.title == "Imported")).one()
        imported = session.exec(select(SetTransition).where(SetTransition.set_id == new_set.id)).all()
        assert [(r.from_track_id, r.to_track_id, r.preset, r.out_anchor_s) for r in imported] == [
            (a, b, "slam", 250.0)]
        assert len(session.exec(select(SetTransition).where(SetTransition.set_id == set_id)).all()) == 1
        assert len(session.exec(select(SetTrack).where(SetTrack.set_id == new_set.id)).all()) == 3
        new_set_id = new_set.id
    rows = _list(client, new_set_id)
    assert [(r["from_track_id"], r["to_track_id"], r["persisted"]) for r in rows] == [(a, b, True), (b, c, False)]
    with Session(_engine()) as session:
        again = import_metadata(session, legacy)
    assert again["set_transitions"] == 0 and again["sets"] == 0


def test_metadata_import_keeps_a_long_recipe_and_a_tuned_auto_row(client, three):
    from app.services.backup import _export_metadata
    from app.services.legacy_import import import_metadata

    set_id, (a, b, c) = three
    url = f"/api/sets/{set_id}/transitions"
    assert client.post(url, json=_body(a, b, preset="bass_swap", bars=64, volume_curve="carry",
                                       eq_curve="bass_swap_beat", out_anchor_s=150.0, in_anchor_s=0.0)).status_code == 200
    assert client.post(url, json=_body(b, c, preset="auto", out_anchor_s=200.0, in_anchor_s=0.0)).status_code == 200
    before = _list(client, set_id)
    with Session(_engine()) as session:
        payload = _export_metadata(session)
    payload["sets"] = [{**row, "title": "Imported"} for row in payload["sets"]]
    with Session(_engine()) as session:
        result = import_metadata(session, payload)
        assert (result["set_transitions"], result["skipped_set_transitions"]) == (2, 0)
        imported = session.exec(select(DJSet).where(DJSet.title == "Imported")).one().id
    assert [tuple(row[name] for name in _PLAYED) for row in _list(client, imported)] == [
        tuple(row[name] for name in _PLAYED) for row in before]
