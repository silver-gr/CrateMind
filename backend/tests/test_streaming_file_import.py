"""«Εισαγωγή αρχείου…» (plan 2026-12-20, slice 3): accounts, the two file readers, the additive writer, the liked-flag
rule with supersession, label resolution, and the lineage and consolidation predicate.

Every library and every file here is made up under tmp_path: the catalog through the app's own models, the identity
library through the activation (`identity_activation.build`, the scan's sync path), the export files written from the
public shapes (Exportify's CSV headers, the plan's SoundCloud JSON). No real export, account or library is read.
"""
from __future__ import annotations

import csv
import io
import json
import os
import sqlite3
import stat
import zipfile
from contextlib import closing, contextmanager
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, select

import app.config as cfg
import app.db as dbmod
from app.library_exchange import operations as exchange
from app.models import AuditLog, Track
from app.services import (canonical_library, collection_consolidation, collection_lineage, identity_activation,
                          library_collections, library_completeness, library_stamp, manual_identity, names_store,
                          provider_resolution)
from app.services.backup import verify_backup
from app.services.streaming_sync import accounts, imports, readers

HEAD = ["Track URI", "Track Name", "Artist Name(s)", "Album Name", "Duration (ms)", "Added At", "ISRC"]


def _uri(n: int) -> str:
    return f"spotify:track:madeup{n:016d}"


def _row(n: int, added: str = "2026-12-01T10:00:00Z", **blank) -> list[str]:
    values = {"uri": _uri(n), "title": f"Song {n}", "artist": f"Made Up {n}", "album": f"Album {n}",
              "ms": str(300000 + n * 1000), "added": added, "isrc": f"XX0000000{n:03d}"}
    values.update({k: "" for k in blank})
    return list(values.values())


def _csv(rows, head=HEAD) -> bytes:
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(head)
    writer.writerows(rows)
    return out.getvalue().encode()


def _zip(files: dict[str, bytes]) -> bytes:
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as archive:
        for name, body in files.items():
            archive.writestr(name, body)
    return out.getvalue()


def _identity_path(tmp_path: Path) -> Path:
    return tmp_path / "identity.sqlite"


@pytest.fixture
def library(client, tmp_path):
    """Four made-up local tracks and their activated identity library (the `client` fixture's catalog)."""
    lib = tmp_path / "lib"
    lib.mkdir(exist_ok=True)
    with Session(dbmod.get_engine()) as session:
        for n in range(1, 5):
            (lib / f"{n}.mp3").write_bytes(b"made-up audio")
            session.add(Track(absolute_path=str(lib / f"{n}.mp3"), file_name=f"{n}.mp3", artist=f"Made Up {n}",
                              title=f"Song {n}", duration=300.0 + n))
        session.commit()
    identity_activation.build(_identity_path(tmp_path), tmp_path / "test.sqlite")
    yield client
    library_stamp.close_watchers()


@pytest.fixture
def requested(monkeypatch):
    calls = []
    monkeypatch.setattr(names_store, "request_run", lambda cause, **_: calls.append(cause) or True)
    return calls


def _check(client, name, data, *, service="spotify", account_id="", new_label="", likes=True, lists=True, supersedes=()):
    return client.post("/api/streaming/imports/check", files={"file": (name, data)}, data={
        "service": service, "account_id": account_id, "new_label": new_label, "likes": str(likes).lower(),
        "lists": str(lists).lower(), "supersedes": json.dumps(list(supersedes))})


def _apply(client, preview, answers=None, confirm_older=False):
    return client.post("/api/streaming/imports/apply", json={
        "preview_id": preview["preview_id"], "answers": answers or {}, "confirm_older": confirm_older})


def _import(client, name, data, **kwargs):
    checked = _check(client, name, data, **kwargs)
    assert checked.status_code == 200, checked.text
    applied = _apply(client, checked.json())
    assert applied.status_code == 200, applied.text
    return checked.json(), applied.json()


def _account(client, label="Κύριος", service="spotify") -> str:
    response = client.post("/api/streaming/accounts", json={"service": service, "label": label})
    assert response.status_code == 200, response.text
    return response.json()["id"]


def _db(tmp_path):
    db = sqlite3.connect(_identity_path(tmp_path))
    db.row_factory = sqlite3.Row
    return closing(db)


def _tables(tmp_path, *, drop_imported_at=False) -> dict:
    with _db(tmp_path) as db:
        names = [r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")]
        out = {}
        for name in names:
            rows = [dict(r) for r in db.execute(f'SELECT * FROM "{name}"')]
            if name == "collections" and drop_imported_at:
                for row in rows:
                    provenance = json.loads(row["provenance_json"])
                    provenance.pop("imported_at", None)
                    row["provenance_json"] = json.dumps(provenance, sort_keys=True)
            out[name] = sorted(json.dumps(r, sort_keys=True, ensure_ascii=False) for r in rows)
        return out


def _file_lists(tmp_path) -> dict[str, dict]:
    with _db(tmp_path) as db:
        return {r["id"]: {**dict(r), "provenance": json.loads(r["provenance_json"]),
                          "members": [tuple(m) for m in db.execute(
                              "SELECT entity_id, added_at FROM memberships WHERE collection_id=? ORDER BY position", (r["id"],))]}
                for r in db.execute("SELECT * FROM collections WHERE json_extract(provenance_json,'$.route')='file-import'")}


# --- accounts ---------------------------------------------------------------------------------------------------------

def test_accounts_live_in_a_user_only_file_and_an_unreadable_one_is_an_error(library, tmp_path):
    first = _account(library, "Κύριος")
    assert library.get("/api/streaming/accounts").json() == {"accounts": [{"id": first, "service": "spotify", "label": "Κύριος"}]}
    renamed = library.post(f"/api/streaming/accounts/{first}", json={"label": "  Δεύτερος   λογαριασμός "})
    assert renamed.json()["label"] == "Δεύτερος λογαριασμός"
    duplicate = library.post("/api/streaming/accounts", json={"service": "spotify", "label": "δεύτερος ΛΟΓΑΡΙΑΣΜΌΣ"})
    assert duplicate.status_code == 409 and duplicate.json()["code"] == "settings"
    assert library.post("/api/streaming/accounts", json={"service": "spotify", "label": "\u0007"}).status_code == 409
    path = tmp_path / accounts.FILE_NAME
    assert stat.S_IMODE(path.stat().st_mode) == 0o600
    assert json.loads(path.read_text())["version"] == 1
    # Damaged content is an error everywhere it is needed, and nothing writes over it.
    path.write_text("{not json")
    for response in (library.get("/api/streaming/accounts"),
                     library.post("/api/streaming/accounts", json={"service": "soundcloud", "label": "Άλλος"})):
        assert response.status_code == 409 and response.json() == {"detail": accounts.UNREADABLE, "code": "settings"}
    assert path.read_text() == "{not json"


@contextmanager
def _desktop(monkeypatch, root: Path):
    from app.app_factory import create_app

    for name in ("CRATEMIND_DB_PATH", "CRATEMIND_BACKUP_DIR", "CRATEMIND_OUTPUT_DIR", "CRATEMIND_IDENTITY_DB_PATH"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("CRATEMIND_DATASET_ROOT", str(root))
    monkeypatch.setenv("CRATEMIND_RUNTIME_PROFILE", "desktop-core")
    cfg.get_settings.cache_clear()
    app = create_app()
    monkeypatch.setattr(dbmod, "_engine", None)
    monkeypatch.setattr(dbmod, "_settings", cfg.get_settings())
    try:
        with TestClient(app) as client:
            yield client
    finally:
        dbmod.get_engine().dispose()
        monkeypatch.setattr(dbmod, "_engine", None)
        cfg.get_settings.cache_clear()
        library_stamp.close_watchers()


def test_the_desktop_app_imports_a_file_and_keeps_its_accounts_outside_the_dataset(tmp_path, monkeypatch, requested):
    root = tmp_path / "app-data"
    exchange.initialize_empty(root)
    with _desktop(monkeypatch, root) as client:
        with Session(dbmod.get_engine()) as session:
            session.add(Track(absolute_path="/made-up/1.mp3", file_name="1.mp3", artist="Made Up 1", title="Song 1", duration=301.0))
            session.commit()
        assert client.post("/api/identity/activate").status_code == 200
        account = _account(client, "Σπίτι")
        assert client.post(f"/api/streaming/accounts/{account}", json={"label": "Σπίτι 2"}).status_code == 200
        _, report = _import(client, "liked.csv", _csv([_row(1), _row(2)]), account_id=account)
        assert report["counts"]["lists_create"] == 1 and report["account"] == "Σπίτι 2"
        assert client.get("/api/streaming/accounts").json()["accounts"][0]["label"] == "Σπίτι 2"
    # Per user, never inside a dataset generation, so no backup or exchange bundle carries it.
    assert (root / accounts.FILE_NAME).is_file()
    assert not list(root.glob("datasets/**/" + accounts.FILE_NAME))


# --- the readers ------------------------------------------------------------------------------------------------------

def test_exportify_reads_a_zip_and_skips_a_row_with_no_usable_id():
    data = _zip({"liked.csv": _csv([_row(1), _row(2)]),
                 "Night_Drive (1).csv": _csv([_row(3), ["spotify:local:x:y:z:1", "Local", "", "", "", "", ""], _row(4)]),
                 "__MACOSX/._liked.csv": b"resource fork", ".DS_Store": b""})
    likes, playlist = readers.read_exportify("export.zip", data)
    assert (likes.kind, likes.name, likes.complete, [e.entity_id for e in likes.entries]) == ("likes", "Likes", True, [_uri(1), _uri(2)])
    assert likes.entries[0].added_at == "2026-12-01T10:00:00Z"
    assert likes.entries[0].metadata["service_url"] == "https://open.spotify.com/track/madeup0000000000000001"
    assert (playlist.kind, playlist.name, playlist.skipped, playlist.complete) == ("playlist", "Night Drive", 1, False)
    greek = _csv([_row(5)], head=["URI κομματιού", "Όνομα κομματιού", "Όνομα/τα καλλιτέχνη", "Όνομα άλμπουμ",
                                  "Διάρκεια κομματιού (ms)", "Προστέθηκε στις", "ISRC"])
    assert readers.read_exportify("Mine.csv", greek)[0].entries[0].metadata["title"] == "Song 5"
    with pytest.raises(readers.FileError) as refused:
        readers.read_exportify("x.csv", b"a,b\n1,2\n")
    assert refused.value.code == "not_exportify"


def test_the_soundcloud_export_reads_wrapper_dates_playlists_and_reposts():
    track = lambda n, **extra: {"id": n, "title": f"Song {n}", "user": {"username": "Made Up Uploads"},  # noqa: E731
                                "permalink_url": f"https://soundcloud.com/made-up/{n}", "duration": 300000 + n, **extra}
    data = json.dumps({"format": "cratemind-soundcloud-export", "version": 1,
                       "likes": [{"liked_at": "2026-11-02T09:00:00Z", "track": track(11, publisher_metadata={"artist": "Made Up 11"})},
                                 {"liked_at": "2026-11-01T09:00:00Z", "track": {"id": 12}}],
                       "playlists": [{"id": 900, "title": "Set Ideas", "sharing": "private", "tracks": [track(13), None]}],
                       "reposts": [{"reposted_at": "2026-10-01T00:00:00Z", "track": track(14)}]}).encode()
    likes, reposts, playlist = readers.read_soundcloud(data)
    assert [e.entity_id for e in likes.entries] == ["soundcloud:tracks:11", "soundcloud:tracks:12"] and likes.complete
    assert likes.entries[0].added_at == "2026-11-02T09:00:00Z"
    assert likes.entries[0].metadata["performer"] == "Made Up 11" and likes.entries[0].metadata["uploader"] == "Made Up Uploads"
    assert likes.entries[1].metadata == {"source_item_id": "soundcloud:tracks:12", "service": "soundcloud",
                                         "remote_id": "12", "type": "track"}  # an id alone is still a record
    assert (reposts.kind, reposts.entries[0].added_at) == ("reposts", "2026-10-01T00:00:00Z")
    assert (playlist.remote_id, playlist.relationships, playlist.skipped, playlist.complete) == ("900", ["private"], 1, False)
    with pytest.raises(readers.FileError):
        readers.read_soundcloud(b'{"format": "something-else", "version": 1}')


@pytest.mark.parametrize("files,code", [
    ({"../liked.csv": _csv([_row(1)])}, "bad_archive"),
    ({"/abs/liked.csv": _csv([_row(1)])}, "bad_archive"),
    ({"nested/../../x.csv": _csv([_row(1)])}, "bad_archive"),
    ({"liked.csv": _csv([_row(1)]), "notes.txt": b"hello"}, "bad_archive"),
])
def test_an_archive_with_an_unknown_or_escaping_member_is_refused(library, files, code):
    response = _check(library, "export.zip", _zip(files), new_label="Κύριος")
    assert response.status_code == 422 and response.json()["code"] == code


def test_oversize_uploads_and_members_are_refused(library, monkeypatch):
    monkeypatch.setattr(readers, "MAX_UPLOAD", 100)
    response = _check(library, "liked.csv", _csv([_row(n) for n in range(1, 10)]), new_label="Κύριος")
    assert response.status_code == 413 and response.json()["code"] == "too_large"
    monkeypatch.setattr(readers, "MAX_UPLOAD", 10**8)
    monkeypatch.setattr(readers, "MAX_MEMBER", 100)
    response = _check(library, "export.zip", _zip({"liked.csv": _csv([_row(n) for n in range(1, 10)])}), new_label="Κύριος")
    assert response.status_code == 413 and response.json()["code"] == "too_large"


# --- the writer -------------------------------------------------------------------------------------------------------

def test_a_file_imports_once_and_the_same_file_again_changes_only_imported_at(library, tmp_path, requested):
    before_stamp = library_stamp.library_stamp()
    data = _zip({"liked.csv": _csv([_row(1), _row(2), _row(9)]), "Night_Drive.csv": _csv([_row(3), _row(9), _row(9)])})
    untouched = _tables(tmp_path)
    assert _check(library, "export.zip", data, new_label="Κύριος").status_code == 200
    assert _tables(tmp_path) == untouched and library.get("/api/streaming/accounts").json() == {"accounts": []}  # a check writes nothing
    checked, report = _import(library, "export.zip", data, new_label="Κύριος")
    assert checked["counts"] == {"records_added": 4, "records_updated": 0, "records_unchanged": 0, "rows_skipped": 0}
    assert [(l["name"], l["action"]) for l in checked["lists"]] == [("Likes", "create"), ("Night Drive", "create")]
    assert report["counts"]["lists_create"] == 2 and requested == ["links"]
    assert library_stamp.library_stamp() != before_stamp
    lists = _file_lists(tmp_path)
    account = library.get("/api/streaming/accounts").json()["accounts"][0]["id"]
    for cid, value in lists.items():
        assert cid.startswith(f"spotify:file:{account}:")
        assert {k: value["provenance"][k] for k in ("route", "service", "account", "account_label", "complete")} == {
            "route": "file-import", "service": "spotify", "account": account, "account_label": "Κύριος", "complete": True}
    night = next(v for v in lists.values() if v["name"] == "Night Drive")
    assert night["kind"] == "source_snapshot" and night["track_count"] == 3
    assert [m[0] for m in night["members"]] == [_uri(3), _uri(9), _uri(9)]  # a repeated entry stays twice
    # The verified paired bundle came first, written for this cause, and the report is one audit row.
    manifest = verify_backup(tmp_path / "bk" / report["backup"])
    assert manifest["origin"] == "file_import" and set(manifest["databases"]) == {"catalog", "identity"}
    with Session(dbmod.get_engine()) as session:
        audits = session.exec(select(AuditLog).where(AuditLog.action == "file_import")).all()
    assert len(audits) == 1 and json.loads(audits[0].after_json)["counts"]["records_added"] == 4
    assert account not in audits[0].after_json.replace(night["id"], "").replace(
        next(cid for cid in lists if cid != night["id"]), "")

    before = _tables(tmp_path, drop_imported_at=True)
    stamps = {cid: v["provenance"]["imported_at"] for cid, v in lists.items()}
    checked, report = _import(library, "export.zip", data, account_id=account)
    assert checked["counts"]["records_unchanged"] == 4 and report["counts"]["lists_unchanged"] == 2
    assert _tables(tmp_path, drop_imported_at=True) == before
    assert all(_file_lists(tmp_path)[cid]["provenance"]["imported_at"] > stamp for cid, stamp in stamps.items())


def test_a_sparser_file_loses_no_field_and_a_new_link_keeps_the_old_one(library, tmp_path, requested):
    track = {"id": 21, "title": "Song 21", "user": {"username": "Made Up Uploads"}, "duration": 321000,
             "permalink_url": "https://soundcloud.com/made-up/old-name", "genre": "Made Up Genre",
             "publisher_metadata": {"artist": "Made Up 21", "isrc": "XX0000000021"}}
    rich = {"format": "cratemind-soundcloud-export", "version": 1, "likes": [{"liked_at": "2026-12-01T00:00:00Z", "track": track}]}
    _import(library, "export.json", json.dumps(rich).encode(), service="soundcloud", new_label="SC")
    with _db(tmp_path) as db:
        before = json.loads(db.execute("SELECT metadata_json FROM entities WHERE id='soundcloud:tracks:21'").fetchone()[0])
    account = library.get("/api/streaming/accounts").json()["accounts"][0]["id"]
    thin = {"format": "cratemind-soundcloud-export", "version": 1, "likes": [{"liked_at": "2026-12-01T00:00:00Z", "track": {
        "id": 21, "title": "Song 21 (Made Up Edit)", "permalink_url": "https://soundcloud.com/made-up/new-name"}}]}
    checked, _ = _import(library, "export.json", json.dumps(thin).encode(), service="soundcloud", account_id=account)
    assert checked["counts"]["records_updated"] == 1
    with _db(tmp_path) as db:
        row = db.execute("SELECT * FROM entities WHERE id='soundcloud:tracks:21'").fetchone()
    after = json.loads(row["metadata_json"])
    for key, value in before.items():
        if key == "service_url":
            continue
        assert after[key] == value, key  # every field of the richer record is still there
    assert after["alternatives"]["title"] == ["Song 21 (Made Up Edit)"]  # a conflict is kept, never lost
    assert row["permalink"] == after["service_url"] == "https://soundcloud.com/made-up/new-name"
    assert after["alternatives"]["service_url"] == ["https://soundcloud.com/made-up/old-name"]


def _decisions_library(tmp_path):
    """Hand work on records a file then re-observes: a hand link, an undone link, a rejection and a hand-kept name."""
    with canonical_library.connect(_identity_path(tmp_path)) as db:
        db.execute("BEGIN IMMEDIATE")
        for left, right in (("local:1", _uri(1)), ("local:2", _uri(2)), ("local:3", _uri(3))):
            assert db.execute("SELECT 1 FROM entities WHERE id=?", (right,)).fetchone()
        for left, right in (("local:1", _uri(1)), ("local:2", _uri(2))):
            preview = manual_identity.comparison(db, left, right)
            manual_identity.link(db, left, right, preview["token"], db.execute(
                "SELECT recording_id FROM entities WHERE id=?", (left,)).fetchone()[0], mirror_legacy=False)
        manual_identity.undo(db, "local:2", _uri(2))
        preview = manual_identity.comparison(db, "local:3", _uri(3))
        manual_identity.reject(db, "local:3", _uri(3), preview["token"])
        rid = db.execute("SELECT recording_id FROM entities WHERE id='local:1'").fetchone()[0]
        canonical_library.review(db, rid, "keep_local")


def _decisions(tmp_path):
    with _db(tmp_path) as db:
        hand = [tuple(r) for r in db.execute(
            "SELECT recording_id,title,artist,version,release,state FROM canonical_recordings "
            "WHERE state IN ('human','kept_local','rejected') ORDER BY recording_id")]
        credits = [tuple(r) for r in db.execute(
            "SELECT ra.* FROM recording_artists ra JOIN canonical_recordings c ON c.recording_id=ra.recording_id "
            "WHERE c.state IN ('human','kept_local','rejected') ORDER BY ra.recording_id, ra.credit_order")]
        groups = {r[0]: r[1] for r in db.execute("SELECT id, recording_id FROM entities")}
    tables = _tables(tmp_path)
    return {"hand": hand, "credits": credits, "groups": groups,
            **{name: tables[name] for name in ("identity_acceptances", "canonical_blocks")}}


def test_hand_work_the_ledger_rejections_and_undone_pairs_are_untouched(library, tmp_path, requested):
    _import(library, "liked.csv", _csv([_row(1, isrc=""), _row(2, isrc=""), _row(3, isrc="")]), new_label="Κύριος")
    _decisions_library(tmp_path)
    before = _decisions(tmp_path)
    assert before["hand"] and before["identity_acceptances"] and before["canonical_blocks"]
    assert any('"revoked_at": null' not in row for row in before["identity_acceptances"])
    account = library.get("/api/streaming/accounts").json()["accounts"][0]["id"]
    # The same records again, now with their ISRC and two new tracks: the records change, the decisions do not.
    checked, _ = _import(library, "liked.csv", _csv([_row(1), _row(2), _row(3), _row(7), _row(8)]), account_id=account)
    assert checked["counts"]["records_updated"] == 3 and checked["counts"]["records_added"] == 2
    after = _decisions(tmp_path)
    assert {k: after[k] for k in after if k != "groups"} == {k: before[k] for k in before if k != "groups"}
    assert {sid: after["groups"][sid] for sid in before["groups"]} == before["groups"]  # no recording moved


def test_an_incomplete_file_removes_nothing_and_never_unlikes(library, tmp_path, requested):
    _import(library, "export.zip", _zip({"liked.csv": _csv([_row(1), _row(2)]), "Mix.csv": _csv([_row(3), _row(4)])}),
            new_label="Κύριος")
    before = {cid: v["members"] for cid, v in _file_lists(tmp_path).items()}
    account = library.get("/api/streaming/accounts").json()["accounts"][0]["id"]
    broken = ["", "No Id", "", "", "", "2026-12-02T00:00:00Z", ""]
    checked, report = _import(library, "export.zip", _zip({"liked.csv": _csv([_row(1), broken]), "Mix.csv": _csv([_row(4), broken])}),
                              account_id=account)
    assert [l["action"] for l in checked["lists"]] == ["kept_incomplete", "kept_incomplete"]
    assert checked["counts"]["rows_skipped"] == 2 and report["counts"]["lists_kept_incomplete"] == 2
    assert {cid: v["members"] for cid, v in _file_lists(tmp_path).items()} == before
    with _db(tmp_path) as db:
        rows = library_completeness.index(db)
    assert rows[_uri(2)]["spotify_like"]  # still liked


def test_a_list_that_could_be_two_asks_which_one_and_never_guesses(library, tmp_path, requested):
    _import(library, "Night_Drive.csv", _csv([_row(n) for n in range(1, 6)]), new_label="Κύριος", likes=False)
    old = next(iter(_file_lists(tmp_path)))
    account = library.get("/api/streaming/accounts").json()["accounts"][0]["id"]
    renamed = _check(library, "Night_Drive_Two.csv", _csv([_row(n) for n in range(1, 7)]), account_id=account, likes=False).json()
    question = renamed["lists"][0]
    assert question["action"] == "ask" and [o["value"] for o in question["options"]] == [old]
    assert question["options"][0]["name"] == "Night Drive" and question["options"][0]["positions"] == 5
    refused = _apply(library, renamed)
    assert refused.status_code == 409 and refused.json()["code"] == "unanswered"
    renamed = _check(library, "Night_Drive_Two.csv", _csv([_row(n) for n in range(1, 7)]), account_id=account, likes=False).json()
    assert _apply(library, renamed, answers={"0": old}).status_code == 200
    lists = _file_lists(tmp_path)
    assert list(lists) == [old] and lists[old]["name"] == "Night Drive Two" and lists[old]["track_count"] == 6
    # Two files of one name in one archive both ask: each claims the same list.
    both = _check(library, "export.zip", _zip({"Night_Drive_Two.csv": _csv([_row(1)]), "Night_Drive_Two (1).csv": _csv([_row(2)])}),
                  account_id=account, likes=False).json()
    assert [l["action"] for l in both["lists"]] == ["ask", "ask"]
    assert _apply(library, both, answers={"0": old, "1": old}).json()["code"] == "unanswered"


def test_an_older_or_undated_likes_file_needs_an_explicit_yes(library, tmp_path, requested):
    _import(library, "liked.csv", _csv([_row(1, "2026-12-10T00:00:00Z"), _row(2, "2026-12-11T00:00:00Z")]), new_label="Κύριος")
    account = library.get("/api/streaming/accounts").json()["accounts"][0]["id"]
    older = _csv([_row(1, "2026-01-01T00:00:00Z"), _row(3, "2026-01-02T00:00:00Z")])
    checked = _check(library, "liked.csv", older, account_id=account).json()
    assert checked["older_likes"] is True and checked["lists"][0]["action"] == "rewrite"
    refused = _apply(library, checked)
    assert refused.status_code == 409 and refused.json()["code"] == "older_likes"
    checked = _check(library, "liked.csv", _csv([_row(1, ""), _row(3, "")]), account_id=account).json()
    assert checked["older_likes"] is True  # no dates at all
    assert _apply(library, checked, confirm_older=True).status_code == 200
    assert [m[0] for m in next(iter(_file_lists(tmp_path).values()))["members"]] == [_uri(1), _uri(3)]


def test_a_superseded_likes_list_no_longer_makes_a_track_liked(library, tmp_path, requested):
    # An older Likes snapshot, as the offline build left one (no route, a plain account string).
    with canonical_library.connect(_identity_path(tmp_path)) as db:
        db.execute("BEGIN IMMEDIATE")
        _import_free_record(db, _uri(4))
        db.execute("INSERT INTO collections VALUES (?,?,?,?,?,?)", ("spotify:made-up:old-likes", "liked.csv", "spotify", "likes", 1,
                                                                    json.dumps({"account": "account1", "relationships": ["liked_tracks"]})))
        db.execute("INSERT INTO memberships VALUES (?,?,?,?,?)", ("spotify:made-up:old-likes", 0, _uri(4), "2026-01-01T00:00:00Z", "{}"))
    snapshots = library.get("/api/streaming/likes-snapshots", params={"service": "spotify"}).json()["items"]
    assert snapshots == [{"id": "spotify:made-up:old-likes", "name": "liked.csv", "positions": 1, "account": "account1", "date": "2026-01-01"}]
    _import(library, "liked.csv", _csv([_row(1, "2026-12-01T00:00:00Z")]), new_label="Κύριος", supersedes=["spotify:made-up:old-likes"])
    with _db(tmp_path) as db:
        rows = library_completeness.index(db)
        old = provider_resolution.recording(db, _uri(4))
    assert not rows[_uri(4)]["spotify_like"] and rows[_uri(4)]["collection_count"] == 1  # still a list, no longer a like
    assert rows[_uri(1)]["spotify_like"]
    assert old["providers"][0]["liked_in"] == []


def _import_free_record(db, sid):
    from app.services.identity_matching import normalized_item
    from app.services.identity_sync import _store_observation
    _store_observation(db, normalized_item({"id": sid, "service": "spotify", "title": "Song 4", "artist": "Made Up 4", "kind": "track"}),
                       {"source_item_id": sid, "availability": "unknown"})


def test_imported_lists_stay_out_of_lineage_and_consolidation_but_not_out_of_browsing(library, tmp_path, requested):
    same = _csv([_row(1), _row(2), _row(3)])
    _import(library, "Same.csv", same, new_label="Κύριος", likes=False)
    _import(library, "Same.csv", same, new_label="Δεύτερος", likes=False)
    imported = set(_file_lists(tmp_path))
    with canonical_library.connect(_identity_path(tmp_path)) as db:
        db.execute("BEGIN IMMEDIATE")
        native = library_collections.create(db, "My Copy", source_id=sorted(imported)[0], detailed=False)["id"]
        report = collection_consolidation.refresh_derived(db)
        relationships = collection_lineage.relationships(db)
        plan = collection_consolidation.automatic_plan(db)
        for call in (lambda: collection_consolidation.preview(db, [*imported], sorted(imported)[0]),
                     lambda: collection_consolidation.apply_group(db, {"kind": "exact", "ids": sorted(imported), "selected": sorted(imported)[0],
                                                                       "hashes": {c: collection_consolidation.fingerprint(db, c) for c in imported}}, "b")):
            with pytest.raises(ValueError, match="από αρχείο υπηρεσίας"):
                call()
        browse = library_collections.list_collections(db, all_sources=True)
    assert report["consolidation"]["decisions"] == []
    assert not {cid for r in relationships for cid in (r["source_id"], r["destination_id"])} & imported
    assert not {cid for g in plan["groups"] for cid in g["ids"]} & imported
    assert not {cid for b in plan["blocked_pairs"] for cid in b["ids"]} & imported
    assert imported <= {c["id"] for c in browse["items"]} and native in {c["id"] for c in browse["items"]}
    response = library.post("/api/identity/collections/consolidation/preview", json={"ids": sorted(imported), "selected": sorted(imported)[0]})
    assert response.status_code == 409 and response.json()["detail"] == collection_consolidation.FILE_IMPORT_REFUSED


def test_no_response_label_shows_an_account_id(library, tmp_path, requested):
    _import(library, "liked.csv", _csv([_row(1), _row(2)]), new_label="Κύριος")
    account = library.get("/api/streaming/accounts").json()["accounts"][0]["id"]
    cid = next(iter(_file_lists(tmp_path)))
    library.post(f"/api/streaming/accounts/{account}", json={"label": "Μετονομασμένος"})
    with _db(tmp_path) as db:
        rid = db.execute("SELECT recording_id FROM entities WHERE id=?", (_uri(2),)).fetchone()[0]
    responses = [library.get("/api/identity/collection-browser", params={"all_sources": "true"}),
                 library.get("/api/identity/collection", params={"id": cid}),
                 library.get("/api/identity/collections"),
                 library.get("/api/identity/completeness", params={"scope": "all"}),
                 library.get("/api/identity/collections/history", params={"id": cid}),
                 library.get("/api/identity/canonical/item", params={"id": rid}),
                 library.get("/api/identity/item", params={"id": _uri(2)}),
                 library.get("/api/streaming/likes-snapshots", params={"service": "spotify"})]
    for response in responses:
        assert response.status_code == 200, response.text
        assert account not in response.text.replace(cid, ""), response.request.url
    browser = responses[0].json()["items"][0]
    assert browser["source_accounts"] == ["Μετονομασμένος"] and browser["provenance"]["account"] == "Μετονομασμένος"
    assert "account_label" not in browser["provenance"]
    # Filtering by the label shown finds the list.
    assert library.get("/api/identity/collection-browser", params={"account": "Μετονομασμένος"}).json()["total"] == 1
    # Without the settings file the label stored at import is shown.
    (tmp_path / accounts.FILE_NAME).unlink()
    assert library.get("/api/identity/collections").json()[0]["source_accounts"] == ["Κύριος"]


def test_a_stale_an_expired_or_a_used_preview_is_refused(library, tmp_path, requested, monkeypatch):
    data = _csv([_row(1)])
    account = _account(library)
    first = _check(library, "liked.csv", data, account_id=account).json()
    second = _check(library, "liked.csv", data, account_id=account).json()
    assert _apply(library, second).status_code == 200
    again = _apply(library, second)
    assert again.status_code == 409 and again.json()["code"] == "expired"  # single use
    stale = _apply(library, first)  # the Likes list it would create now exists
    assert stale.status_code == 409 and stale.json() == {"detail": "Κάτι άλλαξε από τον έλεγχο — κάνε ξανά έλεγχο.", "code": "stale"}
    monkeypatch.setattr(imports, "PREVIEW_SECONDS", -1)  # the 15 minutes are over
    late = _check(library, "liked.csv", data, account_id=account).json()
    assert _apply(library, late).json()["code"] == "expired"


def test_an_import_is_refused_while_a_job_runs_and_with_every_switch_off(library, tmp_path, requested, monkeypatch):
    assert _check(library, "liked.csv", _csv([_row(1)]), new_label="Κύριος", likes=False, lists=False).json()["code"] == "nothing_chosen"
    preview = _check(library, "liked.csv", _csv([_row(1)]), new_label="Κύριος").json()
    with monkeypatch.context() as patch:
        patch.setattr("app.api.scan._active_job", lambda _session: object())
        refused = _apply(library, preview)
    assert refused.status_code == 409 and refused.json()["code"] == "busy_job"
    assert requested == [] and not _file_lists(tmp_path)
    assert _apply(library, preview).status_code == 200  # a refusal for a job leaves the preview usable


def test_a_library_without_sources_is_told_to_activate_them(client):
    response = _check(client, "liked.csv", _csv([_row(1)]), new_label="Κύριος")
    assert response.status_code == 409 and response.json()["code"] == "no_library"
    assert not os.path.exists(Path(cfg.get_settings().db_file).with_name(accounts.FILE_NAME))
