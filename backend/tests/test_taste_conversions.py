"""Optional conversions from retired profile fields: what is counted, what is written,
the backup before a write, the batch record and its undo. Every row is built by hand."""
from __future__ import annotations

import sqlite3
from pathlib import Path

from sqlalchemy import func, text
from sqlmodel import Session, select

from app.models import AuditLog, Tag, Track, TrackDJProfile, TrackTag
from app.services import facets, search, taste_conversions
from app.services.backup import verify_backup

DJ = {"profile": "dj"}
SOURCES = ("intensity", "breakdown_profile", "transition_role")


def _engine():
    import app.db as dbmod

    return dbmod.get_engine()


def _track(session: Session, name: str, **profile) -> int:
    track = Track(absolute_path=f"/tc/{name}.mp3", title=f"tc {name}")
    session.add(track)
    session.commit()
    session.add(TrackDJProfile(track_id=track.id, **profile))
    session.commit()
    return track.id


def _value_id(session: Session, value: str) -> int:
    return session.exec(select(Tag.id).where(Tag.name == f"character:{value}")).one()


def _values_of(session: Session, track_id: int) -> list[str]:
    rows = session.exec(
        select(Tag.name).join(TrackTag, TrackTag.tag_id == Tag.id).where(TrackTag.track_id == track_id)
    ).all()
    return sorted(name.removeprefix("character:") for name in rows)


def _profile(track_id: int) -> TrackDJProfile:
    with Session(_engine()) as session:
        return session.get(TrackDJProfile, track_id)


def _sources() -> dict[int, tuple]:
    with Session(_engine()) as session:
        rows = session.execute(text(
            "SELECT track_id, intensity, breakdown_profile, transition_role FROM track_dj_profile ORDER BY track_id"
        )).all()
        return {row[0]: tuple(row[1:]) for row in rows}


def _audit_count() -> int:
    with Session(_engine()) as session:
        return session.execute(select(func.count()).select_from(AuditLog)).scalar_one()


def _state() -> tuple:
    """Everything a conversion may write: profiles, vocabulary links, audit rows."""
    with Session(_engine()) as session:
        profiles = session.execute(text(
            "SELECT track_id, energy, set_role FROM track_dj_profile ORDER BY track_id")).all()
        links = session.execute(text("SELECT track_id, tag_id FROM track_tags ORDER BY 1, 2")).all()
        return ([tuple(r) for r in profiles], [tuple(r) for r in links], _audit_count())


def _bundles(tmp_path: Path) -> list[Path]:
    return sorted((tmp_path / "bk").glob("cratemind-*"))


def _count(client, kind: str) -> int:
    answer = client.post(f"/api/taste-conversions/{kind}", json={**DJ, "dry_run": True})
    assert answer.status_code == 200, answer.text
    return answer.json()["count"]


def _run(client, kind: str) -> dict:
    answer = client.post(f"/api/taste-conversions/{kind}", json={**DJ, "expected": _count(client, kind)})
    assert answer.status_code == 200, answer.text
    return answer.json()


def _seed_all() -> dict[str, int]:
    """One convertible track per rule, plus tracks every rule must leave alone."""
    with Session(_engine()) as session:
        facets.seed_preset(session, "dj")
        ids = {
            "energy": _track(session, "energy", intensity=7),
            "energy_rated": _track(session, "energy_rated", intensity=8, energy=5),
            "melodic": _track(session, "melodic", breakdown_profile="long melodic break"),
            "cinematic": _track(session, "cinematic", breakdown_profile="cinematic"),
            "short": _track(session, "short", breakdown_profile="short break"),
            "bridge_empty": _track(session, "bridge_empty", transition_role="bridge", set_role=""),
            "bridge_null": _track(session, "bridge_null", transition_role="safe_blend, Bridge"),
            "bridge_peak": _track(session, "bridge_peak", transition_role="bridge", set_role="peak"),
        }
        return ids


def test_overview_counts_only_empty_targets(db):
    from app.services.facet_presets import DJ_PRESET

    assert set(taste_conversions.BREAK_WORDS.values()) <= set(DJ_PRESET[0]["values"])
    assert DJ_PRESET[0]["key"] == taste_conversions.VOCABULARY_KEY

    yes_energy = _track(db, "i7", intensity=7)
    _track(db, "e0", intensity=6, energy=0)       # a stored 0 is a rating
    _track(db, "e5", intensity=8, energy=5)
    _track(db, "i0", intensity=0)                 # a 0 is never copied
    _track(db, "inull")
    real = _track(db, "real", intensity=7)
    db.execute(text("UPDATE track_dj_profile SET intensity = 7.5 WHERE track_id = :id"), {"id": real})
    db.commit()

    melodic = _track(db, "melodic", breakdown_profile="long melodic break")
    cinematic = _track(db, "cinematic", breakdown_profile=" Cinematic ")
    _track(db, "short", breakdown_profile="short break")
    _track(db, "none", breakdown_profile="no break")
    _track(db, "dramatic", breakdown_profile="dramatic")
    held = _track(db, "held", breakdown_profile="cinematic")
    fake = _track(db, "fake", breakdown_profile="fakeout")

    b_null = _track(db, "b_null", transition_role="bridge")
    b_empty = _track(db, "b_empty", transition_role="safe_blend, Bridge", set_role="")
    b_blank = _track(db, "b_blank", transition_role="bridge", set_role=" , ")
    _track(db, "b_peak", transition_role="bridge", set_role="peak")
    _track(db, "b_tempo", transition_role="tempo_bridge")

    # Without the vocabulary the break row is blocked and still says how many tracks hold such a word.
    blocked = taste_conversions.plan(db, "break_character")
    assert (blocked.blocked, blocked.items, blocked.source_count, blocked.vocabulary_label) == (
        "no_vocabulary", [], 4, None)
    assert [part["count"] for part in blocked.parts] == [0, 0, 0]

    facets.seed_preset(db, "dj")
    facets.apply_tag_changes(db, held, [_value_id(db, "υπνωτικό")], [])

    assert taste_conversions.plan(db, "intensity_energy").items == [(yes_energy, 7)]
    plan = taste_conversions.plan(db, "break_character")
    assert plan.blocked is None and plan.vocabulary_label == "Χαρακτήρας" and plan.source_count == 4
    assert plan.items == sorted([
        (melodic, _value_id(db, "μελωδικό break")), (cinematic, _value_id(db, "κινηματογραφικό break")),
        (fake, _value_id(db, "fakeout")),
    ])
    assert plan.parts == [
        {"source": "long melodic break", "target": "μελωδικό break", "missing": False, "count": 1},
        {"source": "cinematic", "target": "κινηματογραφικό break", "missing": False, "count": 1},
        {"source": "fakeout", "target": "fakeout", "missing": False, "count": 1},
    ]
    assert taste_conversions.plan(db, "bridge_role").items == [
        (b_null, "bridge"), (b_empty, "bridge"), (b_blank, "bridge")]

    # A value the DJ deleted is missing: its tracks are counted in the part and never written.
    facets.delete_value(db, _value_id(db, "fakeout"), force=True)
    facet = facets.get_by_key(db, "character")
    facets.update_facet(db, facet.id, label="Ύφος")
    plan = taste_conversions.plan(db, "break_character")
    assert plan.vocabulary_label == "Ύφος"
    assert [track_id for track_id, _value in plan.items] == [melodic, cinematic]
    assert plan.parts[2] == {"source": "fakeout", "target": "fakeout", "missing": True, "count": 1}

    overview = taste_conversions.overview(db)
    assert [(row["kind"], row["count"]) for row in overview["conversions"]] == [
        ("intensity_energy", 1), ("break_character", 2), ("bridge_role", 3)]
    assert overview["batches"] == []


def test_conversion_routes_count_write_and_refuse(client, tmp_path):
    ids = _seed_all()
    sources = _sources()
    at_launch = _bundles(tmp_path)
    overview = client.get("/api/taste-conversions")
    assert overview.status_code == 200, overview.text
    assert [(row["kind"], row["count"]) for row in overview.json()["conversions"]] == [
        ("intensity_energy", 1), ("break_character", 2), ("bridge_role", 2)]

    # Refusals, each before anything is written.
    before = _state()
    therapy = {"profile": "therapy", "dry_run": True}
    for body in (therapy, {"profile": "therapy", "expected": 1}):
        answer = client.post("/api/taste-conversions/intensity_energy", json=body)
        assert (answer.status_code, answer.json()["detail"]) == (
            409, "Οι μετατροπές παλιών πεδίων υπάρχουν μόνο στο προφίλ DJ.")
    unknown = client.post("/api/taste-conversions/chaos", json={**DJ, "dry_run": True})
    assert (unknown.status_code, unknown.json()["detail"]) == (404, "Άγνωστη μετατροπή.")
    stale = client.post("/api/taste-conversions/intensity_energy", json={**DJ, "expected": 5})
    assert stale.status_code == 409 and "τώρα 1 κομμάτι" in stale.json()["detail"]
    bare = client.post("/api/taste-conversions/intensity_energy", json=DJ)
    assert (bare.status_code, bare.json()["detail"]) == (422, "Λείπει ο αριθμός κομματιών που επιβεβαίωσες.")
    assert _state() == before and _bundles(tmp_path) == at_launch

    # The count is what is then written, track by track.
    counted = _count(client, "intensity_energy")
    done = client.post("/api/taste-conversions/intensity_energy", json={**DJ, "expected": counted}).json()
    assert (done["count"], done["written"], done["field"]) == (counted, 1, "energy")
    assert done["changes"] == [{"track_id": ids["energy"], "value": 7}]
    assert _profile(ids["energy"]).energy == 7 and _profile(ids["energy_rated"]).energy == 5

    counted = _count(client, "bridge_role")
    done = client.post("/api/taste-conversions/bridge_role", json={**DJ, "expected": counted}).json()
    assert (done["written"], done["field"]) == (2, "set_role")
    assert done["changes"] == [{"track_id": ids["bridge_empty"], "value": "bridge"},
                               {"track_id": ids["bridge_null"], "value": "bridge"}]
    assert _profile(ids["bridge_null"]).set_role == "bridge" and _profile(ids["bridge_peak"]).set_role == "peak"

    done = _run(client, "break_character")
    assert (done["written"], done["field"]) == (2, None)
    # The vocabulary names its tracks too: the page tells the Library whose tags to read again.
    assert sorted(change["track_id"] for change in done["changes"]) == sorted([ids["melodic"], ids["cinematic"]])
    with Session(_engine()) as session:
        assert _values_of(session, ids["melodic"]) == ["μελωδικό break"]
        assert _values_of(session, ids["cinematic"]) == ["κινηματογραφικό break"]
        assert _values_of(session, ids["short"]) == []
        rows = session.exec(select(AuditLog).where(AuditLog.action == "taste_conversion")).all()
        assert len([row for row in rows if row.entity_type == "taste_conversion"]) == 3
        assert len([row for row in rows if row.entity_type == "track"]) == 5
    assert _sources() == sources  # no source was touched

    # A second run finds nothing, takes no backup and records no batch.
    after, bundles = _state(), _bundles(tmp_path)
    for kind in taste_conversions.KINDS:
        assert _count(client, kind) == 0
        again = client.post(f"/api/taste-conversions/{kind}", json={**DJ, "expected": 0})
        assert again.status_code == 200 and again.json()["written"] == 0 and again.json()["batch_id"] is None
    assert _state() == after and _bundles(tmp_path) == bundles

    batches = client.get("/api/taste-conversions").json()["batches"]
    assert [(row["kind"], row["count"], row["undo_count"], row["kept"]) for row in batches] == [
        ("break_character", 2, 2, 0), ("bridge_role", 2, 2, 0), ("intensity_energy", 1, 1, 0)]
    assert all(row["created_at"].endswith("+00:00") for row in batches)


def test_break_conversion_refuses_without_the_vocabulary(client):
    with Session(_engine()) as session:
        _track(session, "cinematic", breakdown_profile="cinematic")
    row = client.get("/api/taste-conversions").json()["conversions"][1]
    assert (row["blocked"], row["count"], row["source_count"]) == ("no_vocabulary", 0, 1)
    before = _state()
    for body in ({**DJ, "dry_run": True}, {**DJ, "expected": 0}):
        answer = client.post("/api/taste-conversions/break_character", json=body)
        assert answer.status_code == 409 and "Λείπει το λεξιλόγιο «Χαρακτήρας»" in answer.json()["detail"]
    assert _state() == before


def test_backup_is_made_verified_and_holds_the_state_before(client, tmp_path):
    with Session(_engine()) as session:
        track_id = _track(session, "energy", intensity=7)
    done = _run(client, "intensity_energy")
    bundle = Path(done["backup"])
    assert bundle.is_dir() and bundle.parent == (tmp_path / "bk").resolve()
    verify_backup(bundle)
    with sqlite3.connect(f"{(bundle / 'catalog.sqlite').as_uri()}?mode=ro", uri=True) as snapshot:
        assert snapshot.execute(
            "SELECT energy, intensity FROM track_dj_profile WHERE track_id = ?", (track_id,)).fetchone() == (None, 7)
    assert _profile(track_id).energy == 7
    with Session(_engine()) as session:
        header = session.get(AuditLog, done["batch_id"])
        assert str(bundle) in header.after_json


def test_a_failed_backup_writes_nothing(client, monkeypatch):
    ids = _seed_all()
    before = _state()

    def no_space(*_args, **_kwargs):
        raise OSError("Insufficient free space: need 1 bytes for backup/restore")

    def not_verified(*_args, **_kwargs):
        raise ValueError("Backup checksum mismatch: catalog")

    monkeypatch.setattr(taste_conversions, "create_backup", no_space)
    for kind in taste_conversions.KINDS:
        answer = client.post(f"/api/taste-conversions/{kind}", json={**DJ, "expected": _count(client, kind)})
        assert (answer.status_code, answer.json()["detail"]) == (
            503, "Δεν υπάρχει αρκετός ελεύθερος χώρος για αντίγραφο ασφαλείας. Δεν γράφτηκε τίποτα.")
    monkeypatch.undo()
    monkeypatch.setattr(taste_conversions, "verify_backup", not_verified)
    answer = client.post("/api/taste-conversions/intensity_energy", json={**DJ, "expected": 1})
    assert (answer.status_code, answer.json()["detail"]) == (
        503, "Το αντίγραφο ασφαλείας δεν έγινε ή δεν επαληθεύτηκε. Δεν γράφτηκε τίποτα.")
    assert _state() == before and _profile(ids["energy"]).energy is None

    # The undo refuses the same way and leaves the batch as it is.
    monkeypatch.undo()
    batch = _run(client, "intensity_energy")["batch_id"]
    written = _state()
    monkeypatch.setattr(taste_conversions, "create_backup", no_space)
    answer = client.post(f"/api/taste-conversions/batches/{batch}/undo", json={**DJ, "expected": 1})
    assert answer.status_code == 503
    assert _state() == written and _profile(ids["energy"]).energy == 7


def test_break_conversion_writes_vocabulary_values_and_reindexes(client):
    with Session(_engine()) as session:
        facets.seed_preset(session, "dj")
        facet = facets.get_by_key(session, "character")
        facets.update_facet(session, facet.id, multi=False)  # a single-value vocabulary works the same
        track_id = _track(session, "cinematic", breakdown_profile="cinematic")
        value_id = _value_id(session, "κινηματογραφικό break")
        assert search.search(session, "κινηματογραφικό") == []
    done = _run(client, "break_character")
    assert done["parts"][1] == {
        "source": "cinematic", "target": "κινηματογραφικό break", "missing": False, "count": 1}
    with Session(_engine()) as session:
        assert session.get(TrackTag, (track_id, value_id)) is not None
        assert [track.id for track in search.search(session, "κινηματογραφικό")] == [track_id]
        row = session.exec(select(AuditLog).where(
            AuditLog.action == "taste_conversion", AuditLog.entity_type == "track")).one()
        assert (row.before_json, row.entity_id) == ("{}", track_id)
        assert f'"tags_added": [{value_id}]' in row.after_json and f'"batch": {done["batch_id"]}' in row.after_json
    undone = client.post(f"/api/taste-conversions/batches/{done['batch_id']}/undo", json={**DJ, "expected": 1})
    assert undone.status_code == 200, undone.text
    assert (undone.json()["cleared"], undone.json()["field"]) == (1, None)
    assert undone.json()["changes"] == [{"track_id": track_id, "value": None}]
    with Session(_engine()) as session:
        assert session.get(TrackTag, (track_id, value_id)) is None
        assert search.search(session, "κινηματογραφικό") == []
        assert session.get(TrackDJProfile, track_id).breakdown_profile == "cinematic"


def test_undo_restores_exactly_and_keeps_later_changes(client, tmp_path):
    ids = _seed_all()
    with Session(_engine()) as session:
        ids["energy_two"] = _track(session, "energy_two", intensity=3)
    sources = _sources()
    batch = {kind: _run(client, kind)["batch_id"] for kind in taste_conversions.KINDS}

    # The DJ changes one value of each kind after the conversion.
    assert client.patch(f"/api/tracks/{ids['energy_two']}/profile", json={"energy": 9}).status_code == 200
    assert client.patch(f"/api/tracks/{ids['bridge_null']}/profile", json={"set_role": "closer"}).status_code == 200
    with Session(_engine()) as session:
        facets.apply_tag_changes(session, ids["melodic"], [], [_value_id(session, "μελωδικό break")])

    unknown = client.post("/api/taste-conversions/batches/999999/undo", json={**DJ, "dry_run": True})
    assert (unknown.status_code, unknown.json()["detail"]) == (404, "Η μετατροπή δεν βρέθηκε.")
    therapy = client.post(f"/api/taste-conversions/batches/{batch['bridge_role']}/undo",
                          json={"profile": "therapy", "dry_run": True})
    assert therapy.status_code == 409

    for kind in taste_conversions.KINDS:
        url = f"/api/taste-conversions/batches/{batch[kind]}/undo"
        dry = client.post(url, json={**DJ, "dry_run": True}).json()
        assert (dry["count"], dry["kept"], dry["cleared"], dry["backup"]) == (1, 1, 0, None)
        stale = client.post(url, json={**DJ, "expected": 2})
        assert stale.status_code == 409 and "τώρα 1 κομμάτι" in stale.json()["detail"]
        bare = client.post(url, json=DJ)
        assert bare.status_code == 422
        done = client.post(url, json={**DJ, "expected": 1})
        assert done.status_code == 200, done.text
        assert (done.json()["cleared"], done.json()["kept"]) == (1, 1)
        verify_backup(Path(done.json()["backup"]))
        if kind == "intensity_energy":
            assert done.json()["changes"] == [{"track_id": ids["energy"], "value": None}]
        if kind == "bridge_role":
            assert done.json()["changes"] == [{"track_id": ids["bridge_empty"], "value": ""}]
        again = client.post(url, json={**DJ, "expected": 0})
        assert (again.status_code, again.json()["detail"]) == (409, "Αυτή η μετατροπή έχει ήδη αναιρεθεί.")

    assert _profile(ids["energy"]).energy is None          # back to empty
    assert _profile(ids["energy_two"]).energy == 9         # changed since: kept
    assert _profile(ids["bridge_empty"]).set_role == ""    # the exact prior value, not NULL
    assert _profile(ids["bridge_null"]).set_role == "closer"
    with Session(_engine()) as session:
        assert _values_of(session, ids["cinematic"]) == []
        assert _values_of(session, ids["melodic"]) == []
        undo_rows = session.exec(select(AuditLog).where(AuditLog.action == "taste_conversion_undo")).all()
        assert len([row for row in undo_rows if row.entity_type == "taste_conversion"]) == 3
        assert len([row for row in undo_rows if row.entity_type == "track"]) == 3
    assert _sources() == sources

    # The batches leave the list, and an undone batch's tracks can be converted again where the target is empty.
    overview = client.get("/api/taste-conversions").json()
    assert overview["batches"] == []
    assert [row["count"] for row in overview["conversions"]] == [1, 2, 1]


def test_a_track_already_converted_is_not_taken_again(client):
    with Session(_engine()) as session:
        track_id = _track(session, "energy", intensity=7)
    batch = _run(client, "intensity_energy")["batch_id"]
    assert client.patch(f"/api/tracks/{track_id}/profile", json={"energy": None}).status_code == 200
    assert _profile(track_id).energy is None
    assert _count(client, "intensity_energy") == 0  # the DJ emptied it: his choice wins

    # Nothing is left to clear, so an undo only marks the batch and frees the track.
    row = client.get("/api/taste-conversions").json()["batches"][0]
    assert (row["id"], row["undo_count"], row["kept"]) == (batch, 0, 1)
    audits = _audit_count()
    done = client.post(f"/api/taste-conversions/batches/{batch}/undo", json={**DJ, "expected": 0})
    assert done.status_code == 200 and (done.json()["cleared"], done.json()["backup"]) == (0, None)
    assert _audit_count() == audits + 1
    assert _count(client, "intensity_energy") == 1


def test_desktop_core_profile_serves_the_routes(db, tmp_path):
    from fastapi.testclient import TestClient

    from app.app_factory import create_app
    from app.runtime_profile import RuntimeProfile

    track_id = _track(db, "energy", intensity=4)
    db.rollback()
    with TestClient(create_app(RuntimeProfile.DESKTOP_CORE)) as desktop:
        assert desktop.get("/api/taste-conversions").status_code == 200
        dry = desktop.post("/api/taste-conversions/intensity_energy", json={**DJ, "dry_run": True})
        assert dry.status_code == 200 and dry.json()["count"] == 1
        done = desktop.post("/api/taste-conversions/intensity_energy", json={**DJ, "expected": 1})
        assert done.status_code == 200, done.text
        assert done.json()["written"] == 1
        verify_backup(Path(done.json()["backup"]))
        undone = desktop.post(f"/api/taste-conversions/batches/{done.json()['batch_id']}/undo",
                              json={**DJ, "expected": 1})
        assert undone.status_code == 200, undone.text
    assert _profile(track_id).energy is None


def test_only_the_routes_call_the_conversions():
    """Nothing runs a conversion by itself: no launch, scan, job or profile-read path imports the module."""
    import app

    root = Path(app.__file__).parent
    users = sorted(
        str(path.relative_to(root)) for path in root.rglob("*.py")
        if path.name != "taste_conversions.py" and "taste_conversions" in path.read_text(encoding="utf-8")
    )
    assert users == ["app_factory.py"]  # which only mounts api/taste_conversions.py
