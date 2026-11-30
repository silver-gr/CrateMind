"""The profile routes refuse a value outside its range or list, unless it is the stored one."""
from __future__ import annotations

from sqlmodel import Session

from app.models import Track, TrackDJProfile


def _track(profile: dict | None = None, path: str = "/a.mp3") -> int:
    import app.db as dbmod

    with Session(dbmod.get_engine()) as session:
        track = Track(absolute_path=path, title=path)
        session.add(track)
        session.commit()
        if profile is not None:
            session.add(TrackDJProfile(track_id=track.id, **profile))
            session.commit()
        return track.id


def _stored(track_id: int) -> TrackDJProfile | None:
    import app.db as dbmod

    with Session(dbmod.get_engine()) as session:
        return session.get(TrackDJProfile, track_id)


def _patch(client, track_id: int, body: dict):
    return client.patch(f"/api/tracks/{track_id}/profile", json=body)


def test_a_rating_outside_0_to_10_is_refused_and_nothing_is_written(client):
    track_id = _track({"energy": 6})
    for value in (11, -1):
        assert _patch(client, track_id, {"energy": value}).status_code == 422
    assert _stored(track_id).energy == 6
    plain = _track(path="/b.mp3")
    assert _patch(client, plain, {"darkness": 11}).status_code == 422
    assert _stored(plain) is None


def test_every_step_from_0_to_10_stays_legal(client):
    track_id = _track()
    for value in (0, 7, 10):  # an old 0, therapy's ten steps
        r = _patch(client, track_id, {"energy": value})
        assert r.status_code == 200, r.text
        assert r.json()["energy"] == value


def test_tempo_bridge_score_is_not_range_checked(client):
    assert _patch(client, _track(), {"tempo_bridge_score": 25}).status_code == 200


def test_a_status_outside_the_list_is_refused_in_greek(client):
    track_id = _track({"personal_status": "approved"})
    r = _patch(client, track_id, {"personal_status": "bogus"})
    assert r.status_code == 422
    assert r.json()["detail"] == "Η κατάσταση δεν είναι μία από τις επιλογές."
    assert _patch(client, track_id, {"personal_status": None}).status_code == 422
    assert _patch(client, track_id, {"personal_status": ""}).status_code == 422
    assert _stored(track_id).personal_status == "approved"
    assert _patch(client, _track(path="/b.mp3"), {"personal_status": None}).status_code == 422
    assert _patch(client, track_id, {"personal_status": "weapon"}).status_code == 200


def test_a_stored_old_status_can_be_sent_back_unchanged(client):
    track_id = _track({"personal_status": "needs_review"})
    r = _patch(client, track_id, {"personal_status": "needs_review", "energy": 4})
    assert r.status_code == 200, r.text
    assert r.json()["energy"] == 4


def test_roles_only_the_four_are_accepted_unless_stored(client):
    plain = _track()
    r = _patch(client, plain, {"set_role": "peak"})
    assert r.status_code == 422
    assert "άνοιγμα, γέφυρα, ανάσα, κλείσιμο" in r.json()["detail"]
    assert _stored(plain) is None
    for role in ("opener", "bridge,opener", "reset", "closer"):
        assert _patch(client, plain, {"set_role": role}).status_code == 200, role
    assert _patch(client, plain, {"set_role": "bridge,peak"}).status_code == 422
    assert _patch(client, plain, {"set_role": None}).status_code == 200
    assert _stored(plain).set_role is None

    old = _track({"set_role": "peak"}, path="/b.mp3")
    assert _patch(client, old, {"set_role": "peak", "notes": "x"}).status_code == 200
    assert _patch(client, old, {"set_role": "builder"}).status_code == 422
    assert _stored(old).set_role == "peak"


def test_voice_and_floor_risk_words(client):
    track_id = _track()
    assert _patch(client, track_id, {"vocal_density": "vocal"}).status_code == 200
    assert _patch(client, track_id, {"vocal_density": "loud"}).status_code == 422
    assert _patch(client, track_id, {"vocal_density": None}).status_code == 200
    for value in ("risky", "ok", None):
        assert _patch(client, track_id, {"crowd_risk": value}).status_code == 200, value
    assert _patch(client, track_id, {"crowd_risk": "yes"}).status_code == 422
    old = _track({"crowd_risk": "high", "vocal_density": "dense"}, path="/b.mp3")
    assert _patch(client, old, {"crowd_risk": "high", "vocal_density": "dense", "energy": 2}).status_code == 200


def test_the_bulk_edit_gets_the_same_checks_and_writes_nothing(client):
    first, second = _track({"energy": 4}), _track({"energy": 4}, path="/b.mp3")
    ids = [first, second]
    r = client.post("/api/tracks/batch-profile", json={"track_ids": ids, "profile": {"energy": 11}})
    assert r.status_code == 422
    # the first track would pass alone; the second's refusal must roll it back
    old = _track({"set_role": "peak"}, path="/c.mp3")
    r = client.post("/api/tracks/batch-profile", json={"track_ids": [old, first], "profile": {"set_role": "peak", "energy": 8}})
    assert r.status_code == 422
    assert [_stored(i).energy for i in ids] == [4, 4]
    assert _stored(old).energy is None
    r = client.post("/api/tracks/batch-profile", json={"track_ids": ids, "profile": {"set_role": "bridge"}})
    assert r.status_code == 200, r.text
    assert [_stored(i).set_role for i in ids] == ["bridge", "bridge"]


def test_the_prefill_route_gets_the_same_checks(client):
    track_id = _track()
    assert client.post(f"/api/artists/tracks/{track_id}/accept-prefill", json={"set_role": "peak"}).status_code == 422
    assert client.post(f"/api/artists/tracks/{track_id}/accept-prefill", json={"energy": 12}).status_code == 422
    assert client.post(f"/api/artists/tracks/{track_id}/accept-prefill", json={"energy": 6}).status_code == 200
