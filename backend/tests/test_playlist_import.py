"""The playlist picker sends text. All catalog rows and all paths here are synthetic."""
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, select

from app.app_factory import create_app
from app.db import get_engine
from app.jobs import worker
from app.models import AuditLog, DJSet, PlaylistTrack, SavedSearch, SetTrack, Track
from app.runtime_profile import RuntimeProfile

PREVIEW = "/api/playlist-import/preview"
CREATE = "/api/playlist-import/create"


def _add(*paths):
    with Session(get_engine(), expire_on_commit=False) as session:
        tracks = [Track(absolute_path=str(path), file_name=Path(path).name) for path in paths]
        session.add_all(tracks)
        session.commit()
        return [track.id for track in tracks]


def _preview(client, text):
    response = client.post(PREVIEW, json={"text": text})
    assert response.status_code == 200, response.text
    return response.json()


def _body(client, text, target="set"):
    return {"text": text, "token": _preview(client, text)["token"], "target": target, "name": "  Δοκιμή  "}


def test_preview_only_reads_and_explains(client, tmp_path):
    folder = tmp_path / "lib"
    folder.mkdir(exist_ok=True)
    file = folder / "Αθήνα.wav"
    file.write_bytes(b"untouched")
    before = file.stat().st_mtime_ns
    first, *_ = _add(file, folder / "mix.wav", folder / "other" / "mix.wav")
    text = f"\ufeff#EXTM3U\r\n#EXTINF:120,Title\r\n{file}\r\nΑθήνα.wav\r\nmix.wav\r\nmissing.wav\r\nhttps://invalid.test/x\r\n"
    preview = _preview(client, text)
    assert [r["status"] for r in preview["entries"]] == ["exact", "relative", "ambiguous", "missing", "unsupported"]
    assert [r["line"] for r in preview["entries"]] == [3, 4, 5, 6, 7]
    assert [r["track_id"] for r in preview["entries"]] == [first, first, None, None, None]
    assert preview["entries"][1]["matched_path"] == str(file)
    assert len(preview["token"]) == 64
    with Session(get_engine()) as session:
        for cls in (DJSet, SavedSearch, SetTrack, PlaylistTrack):
            assert not session.exec(select(cls)).all()
    assert file.read_bytes() == b"untouched" and file.stat().st_mtime_ns == before


def test_create_set_and_crate_from_one_playlist(client, tmp_path):
    a, b = [tmp_path / "lib" / filename for filename in ("Πρώτο.mp3", "Second.wav")]
    first, second, _ = _add(a, b, tmp_path / "lib" / "extra.wav")
    body = _body(client, f"#EXTM3U\n{b}\n{a}\n{b}\nabsent.wav\n")
    created = client.post(CREATE, json=body).json()
    assert created == {"id": created["id"], "target": "set", "name": "Δοκιμή", "count": 3, "query": None}
    tracks = client.get(f"/api/sets/{created['id']}").json()["tracks"]
    assert [(r["position"], r["track"]["id"]) for r in tracks] == [(0, second), (1, first), (2, second)]
    exported = client.post("/api/export/m3u", json={"set_id": created["id"]}).json()
    lines = Path(exported["path"]).read_text(encoding="utf-8")
    assert [e["track_id"] for e in _preview(client, lines)["entries"]] == [second, first, second]
    crate = client.post(CREATE, json={**body, "target": "crate"}).json()
    assert crate == {"target": "crate", "id": crate["id"], "query": f"playlist:{crate['id']}", "name": "Δοκιμή", "count": 2}
    assert client.get("/api/searches").json()[0]["count"] == 2
    assert {t["id"] for t in client.get(f"/api/searches/{crate['id']}/tracks").json()} == {first, second}
    with Session(get_engine()) as session:
        assert len(session.exec(select(AuditLog).where(AuditLog.action == "playlist.import")).all()) == 2
    assert client.delete(f"/api/searches/{crate['id']}").status_code == 200
    assert client.get("/api/tracks/count", params={"q": crate["query"]}).json()["count"] == 0
    assert len(client.get(f"/api/sets/{created['id']}").json()["tracks"]) == 3


@pytest.mark.parametrize("target", ["crate", "set"])
def test_create_refuses_changed_preview_or_empty_selection(client, target):
    _add("/synthetic/song.wav")
    body = _body(client, "song.wav", target)
    assert client.post(CREATE, json={**body, "name": "   "}).status_code == 422
    assert client.post(CREATE, json={**body, "text": "song.wav\nsong.wav"}).status_code == 409
    _add("/other/song.wav")
    assert client.post(CREATE, json=body).status_code == 409
    assert client.post(CREATE, json=_body(client, "song.wav", target)).status_code == 422
    assert client.post(PREVIEW, json={"text": "#EXTM3U\n#EXT-X-ENDLIST"}).status_code == 422
    assert not client.get("/api/sets").json() and not client.get("/api/searches").json()


@pytest.mark.parametrize("target", ["crate", "set"])
def test_a_failed_write_leaves_no_partial_list(client, target, monkeypatch):
    from app.services import audit

    _add("/synthetic/song.wav")
    body = _body(client, "song.wav", target)

    def fail(session, *args, **kwargs):
        session.flush()
        raise RuntimeError("interrupted import")

    monkeypatch.setattr(audit, "log", fail)
    with pytest.raises(RuntimeError, match="interrupted import"):
        client.post(CREATE, json=body)
    with Session(get_engine()) as session:
        for cls in (DJSet, SavedSearch, SetTrack, PlaylistTrack):
            assert not session.exec(select(cls)).all()


@pytest.mark.parametrize("target", ["crate", "set"])
def test_desktop_analysis_stays_on_the_thirty_imported_tracks(db, monkeypatch, tmp_path, target):
    from app.config import get_settings

    monkeypatch.setenv("CRATEMIND_FFMPEG_PATH", str(tmp_path / "ffmpeg"))
    get_settings.cache_clear()
    plans = []

    def capture(job_id, force=False, limit=None, plan_path=None):
        plans.append(worker.read_analysis_plan(plan_path))
        return True

    monkeypatch.setattr(worker, "start_analyze", capture)
    with TestClient(create_app(RuntimeProfile.DESKTOP_CORE)) as client:
        paths = [tmp_path / "lib" / f"artist {n}" / f"track {n}.mp3" for n in range(33)]
        ids = _add(*paths)
        text = "\n".join(str(p) for p in paths[1:31] + [paths[1]]) + "\nno-match.wav"
        body = _body(client, text, target)
        result = client.post(CREATE, json=body).json()
        assert result["count"] == (30 if target == "crate" else 31)
        scope = {"track_ids": ids[1:31]}
        if target == "crate":
            assert client.post("/api/scan/analyze", json={"query": result["query"], "dry_run": True}).json() == {"matched": 30}
        assert client.post("/api/scan/analyze", json={**scope, "dry_run": True}).json() == {"matched": 30}
        response = client.post("/api/scan/analyze", json=scope)
        assert response.status_code == 200, response.text
        assert len(plans) == 1 and plans[0]["scoped"] and plans[0]["track_ids"] == ids[1:31]


def test_changed_recording_under_same_catalog_path_requires_a_new_preview(client):
    track_id, = _add("/synthetic/loop.wav")
    body = _body(client, "/synthetic/loop.wav", "crate")
    with Session(get_engine()) as session:
        track = session.get(Track, track_id)
        track.quick_hash = "changed"
        session.add(track)
        session.commit()
    assert client.post(CREATE, json=body).status_code == 409
    assert not client.get("/api/searches").json()
