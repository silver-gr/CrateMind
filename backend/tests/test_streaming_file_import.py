"""«Εισαγωγή αρχείου…» (plan 2026-12-20, slices 3 and 3b): accounts, the file readers (Exportify, the SoundCloud JSON,
TuneMyMusic), the additive writer, the liked-flag rule with supersession, label resolution, the account overlap, and the
lineage and consolidation predicate.

Every library and every file here is made up under tmp_path: the catalog through the app's own models, the identity
library through the activation (`identity_activation.build`, the scan's sync path), the export files written from the
public shapes (Exportify's CSV headers, the plan's SoundCloud JSON, TuneMyMusic's two CSV headers with made-up values).
No real export, account or library is read.
"""
from __future__ import annotations

import csv
import io
import json
import os
import sqlite3
import stat
import threading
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
from app.services.streaming_sync import accounts, imports, ingest, readers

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

LOCAL = ["spotify:local:Made+Up:Album:Local+Song:301", "Local Song", "", "", "", "", ""]  # a local file: not a track


def test_exportify_reads_a_zip_and_skips_a_row_that_is_not_a_track():
    data = _zip({"liked.csv": _csv([_row(1), _row(2)]),
                 "Night_Drive (1).csv": _csv([_row(3), LOCAL, ["", "No Id", "", "", "", "", ""], _row(4)]),
                 "__MACOSX/._liked.csv": b"resource fork", ".DS_Store": b""})
    likes, playlist = readers.read_exportify("export.zip", data)
    assert (likes.kind, likes.name, likes.complete, [e.entity_id for e in likes.entries]) == ("likes", "Likes", True, [_uri(1), _uri(2)])
    assert likes.entries[0].added_at == "2026-12-01T10:00:00Z"
    assert likes.entries[0].metadata["service_url"] == "https://open.spotify.com/track/madeup0000000000000001"
    # Rows that were read but are not Spotify tracks are left out and counted; the list is still read in full.
    assert (playlist.kind, playlist.name, playlist.skipped, playlist.complete) == ("playlist", "Night Drive", 2, True)
    assert [e.entity_id for e in playlist.entries] == [_uri(3), _uri(4)]
    # Only a row that cannot be read makes a list incomplete: one cut short, or malformed quoting.
    cut, = readers.read_exportify("Mix.csv", _csv([_row(1), [_uri(2), "Song 2"]]))
    assert (cut.skipped, cut.complete, [e.entity_id for e in cut.entries]) == (1, False, [_uri(1)])
    quoted, = readers.read_exportify("Mix.csv", _csv([_row(1)]) + b'"Bad"quote,x,,,,,\n')
    assert (quoted.complete, [e.entity_id for e in quoted.entries]) == (False, [_uri(1)])
    # A browser's name for a second download of the Likes file is still the Likes list.
    again, = readers.read_exportify("Liked_Songs (1).csv", _csv([_row(1)]))
    assert (again.kind, again.name, again.relationships) == ("likes", "Likes", ["liked_tracks"])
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
                       "playlists": [{"id": 900, "title": "Set Ideas", "sharing": "private", "tracks": [track(13), None]},
                                     {"id": 901, "title": "Odd", "tracks": [track(15), "not a track"]}],
                       "reposts": [{"reposted_at": "2026-10-01T00:00:00Z", "track": track(14)}]}).encode()
    likes, reposts, playlist, odd = readers.read_soundcloud(data)
    assert [e.entity_id for e in likes.entries] == ["soundcloud:tracks:11", "soundcloud:tracks:12"] and likes.complete
    assert likes.entries[0].added_at == "2026-11-02T09:00:00Z"
    assert likes.entries[0].metadata["performer"] == "Made Up 11" and likes.entries[0].metadata["uploader"] == "Made Up Uploads"
    assert likes.entries[1].metadata == {"source_item_id": "soundcloud:tracks:12", "service": "soundcloud",
                                         "remote_id": "12", "type": "track"}  # an id alone is still a record
    assert (reposts.kind, reposts.entries[0].added_at) == ("reposts", "2026-10-01T00:00:00Z")
    # A missing (deleted) track is left out and counted, and the list is still complete; an entry that is not a JSON
    # object cannot be read, so its list is incomplete.
    assert (playlist.remote_id, playlist.relationships, playlist.skipped, playlist.complete) == ("900", ["private"], 1, True)
    assert (odd.skipped, odd.complete, [e.entity_id for e in odd.entries]) == (1, False, ["soundcloud:tracks:15"])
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
    assert checked["counts"] == {"records_added": 4, "records_updated": 0, "records_unchanged": 0, "rows_skipped": 0,
                                 "album_rows": 0, "artist_rows": 0}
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
    cut = [_uri(5), "Song 5"]   # a row cut short, as a truncated file leaves it
    malformed = b'"Song"6,x,,,,,\n'
    checked, report = _import(library, "export.zip", _zip({"liked.csv": _csv([_row(1), cut]), "Mix.csv": _csv([_row(4)]) + malformed}),
                              account_id=account)
    assert [l["action"] for l in checked["lists"]] == ["kept_incomplete", "kept_incomplete"]
    assert checked["counts"]["rows_skipped"] == 1 and report["counts"]["lists_kept_incomplete"] == 2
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
    # Another account's imported Likes are its current Likes, not an older snapshot: never offered, refused if named.
    _import(library, "liked.csv", _csv([_row(2, "2026-12-01T00:00:00Z")]), new_label="Δεύτερος")
    other = next(iter(_file_lists(tmp_path)))
    snapshots = library.get("/api/streaming/likes-snapshots", params={"service": "spotify"})
    assert snapshots.json()["items"] == [{"id": "spotify:made-up:old-likes", "name": "liked.csv", "positions": 1,
                                          "account": "Παλιότερος λογαριασμός 1", "date": "2026-01-01"}]
    assert "account1" not in snapshots.text   # an older list's stored account string is never shown
    refused = _check(library, "liked.csv", _csv([_row(1, "2026-12-01T00:00:00Z")]), new_label="Κύριος", supersedes=[other])
    assert refused.status_code == 422 and refused.json()["code"] == "bad_snapshot"
    _import(library, "liked.csv", _csv([_row(1, "2026-12-01T00:00:00Z")]), new_label="Κύριος", supersedes=["spotify:made-up:old-likes"])
    with _db(tmp_path) as db:
        rows = library_completeness.index(db)
        old = provider_resolution.recording(db, _uri(4))
    assert not rows[_uri(4)]["spotify_like"] and rows[_uri(4)]["collection_count"] == 1  # still a list, no longer a like
    assert rows[_uri(1)]["spotify_like"] and rows[_uri(2)]["spotify_like"]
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


def test_a_file_with_nothing_the_switches_take_is_refused(library, tmp_path, requested):
    """An empty choice would back up, write nothing and still report «Η εισαγωγή έγινε»."""
    cases = [("Night_Drive.csv", _csv([_row(1)]), "spotify", True, False, "Το αρχείο δεν έχει Likes, οπότε δεν μπαίνει τίποτα."),
             ("liked.csv", _csv([_row(1)]), "spotify", False, True, "Το αρχείο δεν έχει λίστες, οπότε δεν μπαίνει τίποτα."),
             ("tunemymusic.csv", _tmm([_tmm_row(1, "Playlist", "Mix", service="soundcloud"), _tmm_row(2, "Album", service="soundcloud")],
                                      "soundcloud"), "soundcloud", True, False, "Το αρχείο δεν έχει Likes, οπότε δεν μπαίνει τίποτα."),
             ("tunemymusic.csv", _tmm([_tmm_row(3, "Artist")]), "spotify", True, True,
              "Το αρχείο δεν έχει ούτε Likes ούτε λίστες, οπότε δεν μπαίνει τίποτα.")]
    for name, data, service, likes, lists, detail in cases:
        response = _check(library, name, data, service=service, new_label="Κύριος", likes=likes, lists=lists)
        assert response.status_code == 422 and response.json() == {"detail": detail, "code": "nothing_in_file"}, name
    assert not _file_lists(tmp_path) and library.get("/api/streaming/accounts").json() == {"accounts": []} and requested == []


def test_a_merge_keeps_the_uploader_the_offline_builder_wrote_as_the_artist(library, tmp_path, requested):
    from app.services.identity_matching import normalized_item
    from app.services.identity_sync import _store_observation
    sid, link = "soundcloud:tracks:4242", "https://soundcloud.com/made-up-channel/song-4242"
    # A SoundCloud record shaped as the offline builder writes one: no performer, so the artist column holds the uploader
    # (`item.artist or item.uploader`) while the normalized artist is empty, and the whole provider payload is kept.
    with canonical_library.connect(_identity_path(tmp_path)) as db:
        db.execute("BEGIN IMMEDIATE")
        _store_observation(db, normalized_item({"id": sid, "service": "soundcloud", "title": "Song 4242", "uploader": "Made Up Channel",
                                                "duration_ms": 300000, "kind": "track", "permalink": link}),
                           {"source_item_id": sid, "service": "soundcloud", "remote_id": 4242, "type": "track", "title": "Song 4242",
                            "uploader": "Made Up Channel", "duration_ms": 300000, "service_url": link, "popularity": {"playback_count": 12},
                            "raw_metadata": {"id": 4242, "title": "Song 4242", "playback_count": 12, "user": {"username": "Made Up Channel"},
                                             "artwork_url": "https://i1.sndcdn.com/artworks-made-up-old.jpg"}})
        db.execute("UPDATE entities SET artist='Made Up Channel' WHERE id=?", (sid,))

    def artist():
        with _db(tmp_path) as db:
            return db.execute("SELECT artist FROM entities WHERE id=?", (sid,)).fetchone()[0]
    track = {"id": 4242, "title": "Song 4242", "user": {"username": "Made Up Channel"}, "duration": 300000, "permalink_url": link,
             "artwork_url": "https://i1.sndcdn.com/artworks-made-up-new.jpg"}
    export = {"format": "cratemind-soundcloud-export", "version": 1, "likes": [{"liked_at": "2026-12-01T00:00:00Z", "track": track}]}
    checked, _ = _import(library, "export.json", json.dumps(export).encode(), service="soundcloud", new_label="SC")
    assert checked["counts"]["records_updated"] == 1 and artist() == "Made Up Channel"
    checked, _ = _import(library, "tunemymusic.csv", _tmm([["Song 4242 (Made Up Edit)", "", "", "", "Favorite", "", "4242"]], "soundcloud"),
                         service="soundcloud", new_label="SC 2")
    assert checked["counts"]["records_updated"] == 1 and artist() == "Made Up Channel"


def test_a_library_without_sources_is_told_to_activate_them(client):
    response = _check(client, "liked.csv", _csv([_row(1)]), new_label="Κύριος")
    assert response.status_code == 409 and response.json()["code"] == "no_library"
    assert not os.path.exists(Path(cfg.get_settings().db_file).with_name(accounts.FILE_NAME))


# --- TuneMyMusic (slice 3b) and the completeness of a list -------------------------------------------------------------

TMM_HEAD = ["Track name", "Artist name", "Album", "Playlist name", "Type", "ISRC"]
TMM_ID = {"spotify": "Spotify - id", "soundcloud": "Soundcloud - id"}
LIKED_HEAD = ["title", "artist", "album", "duration_ms", "isrc", "year"]


def _remote(n: int, service: str = "spotify") -> str:
    return _uri(n).rsplit(":", 1)[1] if service == "spotify" else str(100000 + n)


def _tmm(rows, service: str | None = "spotify") -> bytes:
    """A TuneMyMusic library export: no dates, no durations; a SoundCloud file leaves the artist empty."""
    return _csv(rows, head=TMM_HEAD + ([TMM_ID[service]] if service else []))


def _tmm_row(n: int, kind: str = "Favorite", playlist: str = "", service: str = "spotify", remote: str | None = None) -> list[str]:
    artist = f"Made Up {n}" if service == "spotify" else ""
    return [f"Song {n}", artist, "", playlist, kind, "", _remote(n, service) if remote is None else remote]


def _sid(n: int) -> str:
    return f"soundcloud:tracks:{100000 + n}"


def test_a_tunemymusic_library_file_gives_the_likes_and_each_playlist_in_row_order(library, tmp_path, requested):
    rows = [_tmm_row(1), _tmm_row(5, "Playlist", "Night Drive"), _tmm_row(2), _tmm_row(6, "Album"),
            _tmm_row(3, "Playlist", "Night Drive"), _tmm_row(7, "Artist"), _tmm_row(8, remote="madeup21characters000"),
            _tmm_row(4, "Playlist", "Warm Up"), _tmm_row(3), _tmm_row(9, "Album")]
    checked, report = _import(library, "tunemymusic.csv", _tmm(rows), new_label="Κύριος")
    assert checked["counts"] == {"records_added": 5, "records_updated": 0, "records_unchanged": 0, "rows_skipped": 1,
                                 "album_rows": 2, "artist_rows": 1}
    assert [(l["kind"], l["name"], l["positions"], l["complete"], l["action"]) for l in checked["lists"]] == [
        ("likes", "Likes", 3, True, "create"), ("playlist", "Night Drive", 2, True, "create"), ("playlist", "Warm Up", 1, True, "create")]
    assert {k: report["counts"][k] for k in ("album_rows", "artist_rows", "lists_create")} == {"album_rows": 2, "artist_rows": 1, "lists_create": 3}
    lists = {v["name"]: v for v in _file_lists(tmp_path).values()}
    assert lists["Likes"]["kind"] == "likes" and [m for m in lists["Likes"]["members"]] == [(_uri(1), None), (_uri(2), None), (_uri(3), None)]
    assert [m[0] for m in lists["Night Drive"]["members"]] == [_uri(5), _uri(3)]
    assert lists["Night Drive"]["provenance"]["relationships"] == ["saved_playlist_ownership_unknown"]
    with _db(tmp_path) as db:
        stored = {r[0] for r in db.execute("SELECT id FROM entities WHERE service='spotify'")}
        record = json.loads(db.execute("SELECT metadata_json FROM entities WHERE id=?", (_uri(1),)).fetchone()[0])
    assert not {_uri(6), _uri(7), _uri(9)} & stored   # album and artist rows are counted, never imported
    assert record == {"source_item_id": _uri(1), "service": "spotify", "remote_id": _uri(1), "type": "track", "title": "Song 1",
                      "performer": "Made Up 1", "availability": "unknown", "service_url": f"https://open.spotify.com/track/{_remote(1)}"}

    # The "liked songs only" export of the same account: one Likes list, ids from the track links, durations kept.
    account = library.get("/api/streaming/accounts").json()["accounts"][0]["id"]
    liked = _csv([["Song 3", "Made Up 3", "Album 3", "303000", "XX0000000003", "2020", f"https://open.spotify.com/track/{_remote(3)}"],
                  ["Song 10", "Made Up 10", "", "310000", "", "2021", f"https://open.spotify.com/track/{_remote(10)}"],
                  ["Local", "", "", "1000", "", "", ""]], head=LIKED_HEAD + ["track_url"])
    checked = _check(library, "liked.csv", liked, account_id=account, lists=False).json()
    assert [(l["name"], l["positions"], l["skipped"], l["complete"], l["action"]) for l in checked["lists"]] == [("Likes", 2, 1, True, "rewrite")]
    assert checked["older_likes"] is True   # an undated Likes file replaces the stored one only with the yes
    assert _apply(library, checked).json()["code"] == "older_likes"
    checked = _check(library, "liked.csv", liked, account_id=account, lists=False).json()
    assert _apply(library, checked, confirm_older=True).status_code == 200
    assert [m[0] for m in _file_lists(tmp_path)[lists["Likes"]["id"]]["members"]] == [_uri(3), _uri(10)]
    with _db(tmp_path) as db:
        record = json.loads(db.execute("SELECT metadata_json FROM entities WHERE id=?", (_uri(10),)).fetchone()[0])
    assert record["duration_ms"] == 310000


def test_a_tunemymusic_soundcloud_file_reads_its_ids_and_names_no_artist(library, tmp_path, requested):
    rows = [_tmm_row(1, service="soundcloud"), _tmm_row(2, "Playlist", "Set Ideas", service="soundcloud"),
            _tmm_row(3, service="soundcloud"), _tmm_row(4, "Artist", service="soundcloud")]
    checked, _ = _import(library, "tunemymusic.csv", _tmm(rows, "soundcloud"), service="soundcloud", new_label="SC")
    assert [(l["name"], l["positions"]) for l in checked["lists"]] == [("Likes", 2), ("Set Ideas", 1)]
    assert (checked["counts"]["records_added"], checked["counts"]["artist_rows"]) == (3, 1)
    likes = next(v for v in _file_lists(tmp_path).values() if v["kind"] == "likes")
    assert [m[0] for m in likes["members"]] == [_sid(1), _sid(3)]
    with _db(tmp_path) as db:
        record = json.loads(db.execute("SELECT metadata_json FROM entities WHERE id=?", (_sid(1),)).fetchone()[0])
    assert record == {"source_item_id": _sid(1), "service": "soundcloud", "remote_id": "100001", "title": "Song 1"}
    # The SoundCloud "liked songs only" export has no track links, so no ids: it asks for the library export.
    response = _check(library, "liked.csv", _csv([["Song 1", "Made Up", "", "300000", "", "2020"]], head=LIKED_HEAD),
                      service="soundcloud", new_label="SC 2")
    assert response.status_code == 422 and response.json() == {"detail": readers.LIKED_ONLY.args[0], "code": "tmm_liked_only"}
    assert "ολόκληρη τη βιβλιοθήκη" in response.json()["detail"]


def test_a_tunemymusic_file_without_ids_or_of_the_other_service_is_refused(library, tmp_path, requested):
    youtube = _check(library, "tunemymusic.csv", _tmm([_tmm_row(1)[:-1]], service=None), new_label="Κύριος")
    assert youtube.status_code == 422 and youtube.json()["code"] == "tmm_no_ids"
    assert "YouTube Music" in youtube.json()["detail"] and "Google Takeout" in youtube.json()["detail"]
    soundcloud = _tmm([_tmm_row(1, service="soundcloud")], "soundcloud")
    mismatch = _check(library, "tunemymusic.csv", soundcloud, service="spotify", new_label="Κύριος")
    assert mismatch.status_code == 422 and mismatch.json() == {
        "detail": "Το αρχείο είναι εξαγωγή SoundCloud από το TuneMyMusic, ενώ διάλεξες Spotify· διάλεξε SoundCloud και κάνε ξανά έλεγχο.",
        "code": "service_mismatch"}
    liked = _csv([["Song 1", "Made Up 1", "", "301000", "", "2020", f"https://open.spotify.com/track/{_remote(1)}"]],
                 head=LIKED_HEAD + ["track_url"])
    assert _check(library, "liked.csv", liked, service="soundcloud", new_label="SC").json()["code"] == "service_mismatch"
    assert not _file_lists(tmp_path) and library.get("/api/streaming/accounts").json() == {"accounts": []}


def test_a_thin_tunemymusic_row_never_blanks_or_replaces_a_richer_record(library, tmp_path, requested):
    _import(library, "liked.csv", _csv([_row(1), _row(2)]), new_label="Κύριος")
    track = {"id": 100021, "title": "Song 21", "user": {"username": "Made Up Uploads"}, "duration": 3600000, "genre": "Made Up Genre",
             "permalink_url": "https://soundcloud.com/made-up/song-21", "publisher_metadata": {"artist": "Made Up 21", "isrc": "XX0000000021"}}
    rich = {"format": "cratemind-soundcloud-export", "version": 1, "likes": [{"liked_at": "2026-12-01T00:00:00Z", "track": track}]}
    _import(library, "export.json", json.dumps(rich).encode(), service="soundcloud", new_label="SC")

    def records():
        with _db(tmp_path) as db:
            return {r["id"]: (json.loads(r["metadata_json"]), json.loads(r["normalized_json"]), r["permalink"])
                    for r in db.execute("SELECT * FROM entities WHERE id IN (?,?,?)", (_uri(1), _uri(2), _sid(21)))}
    before = records()
    # Same ids, thinner rows (a new account, so its Likes list is new): no artist, album, ISRC, duration or date.
    thin = [["Song 1", "", "", "", "Favorite", "", _remote(1)], ["Song 2 (Made Up Mix)", "", "", "", "Favorite", "", _remote(2)]]
    checked, _ = _import(library, "tunemymusic.csv", _tmm(thin), new_label="Δεύτερος")
    assert (checked["counts"]["records_unchanged"], checked["counts"]["records_updated"]) == (1, 1)
    checked, _ = _import(library, "tunemymusic.csv", _tmm([["Song 21", "", "", "", "Favorite", "", "100021"]], "soundcloud"),
                         service="soundcloud", new_label="SC 2")
    assert checked["counts"]["records_unchanged"] == 1
    after = records()
    assert after[_uri(1)] == before[_uri(1)] and after[_sid(21)] == before[_sid(21)]   # nothing new, nothing written
    assert after[_sid(21)][1]["kind"] == "long_form"   # no guess from the title alone over the stored kind
    metadata, normalized, permalink = after[_uri(2)]
    for key, value in before[_uri(2)][0].items():
        assert metadata[key] == value, key   # every richer field kept
    assert metadata["alternatives"] == {"title": ["Song 2 (Made Up Mix)"]}   # the differing title kept beside it
    assert (normalized["artist"], normalized["duration_ms"], normalized["isrc"], permalink) == (
        before[_uri(2)][1]["artist"], before[_uri(2)][1]["duration_ms"], before[_uri(2)][1]["isrc"], before[_uri(2)][2])


def _sc_export(*tracks) -> bytes:
    return json.dumps({"format": "cratemind-soundcloud-export", "version": 1, "playlists": [
        {"id": 900, "title": "Set Ideas", "tracks": [{"id": n, "title": f"Song {n}"} if n else None for n in tracks]}]}).encode()


@pytest.mark.parametrize("service,name,first,second,expected", [
    ("spotify", "Mix.csv", _csv([_row(1), LOCAL, _row(2)]), _csv([_row(2), LOCAL, _row(3)]), [_uri(2), _uri(3)]),
    ("soundcloud", "export.json", _sc_export(31, None, 32), _sc_export(32, None, 33),
     ["soundcloud:tracks:32", "soundcloud:tracks:33"]),
    ("spotify", "tunemymusic.csv", _tmm([_tmm_row(1, "Playlist", "Mix"), _tmm_row(9, "Playlist", "Mix", remote="tooshort"), _tmm_row(2, "Playlist", "Mix")]),
     _tmm([_tmm_row(2, "Playlist", "Mix"), _tmm_row(9, "Playlist", "Mix", remote="tooshort"), _tmm_row(3, "Playlist", "Mix")]), [_uri(2), _uri(3)]),
])
def test_a_row_that_is_not_a_track_leaves_the_list_complete_and_a_reimport_updates_it(library, tmp_path, requested,
                                                                                     service, name, first, second, expected):
    checked, _ = _import(library, name, first, service=service, new_label="Κύριος", likes=False)
    assert [(l["skipped"], l["complete"], l["action"]) for l in checked["lists"]] == [(1, True, "create")]
    account = library.get("/api/streaming/accounts").json()["accounts"][0]["id"]
    checked, report = _import(library, name, second, service=service, account_id=account, likes=False)
    assert [(l["skipped"], l["complete"], l["action"]) for l in checked["lists"]] == [(1, True, "rewrite")]
    stored, = _file_lists(tmp_path).values()
    assert [m[0] for m in stored["members"]] == expected and stored["provenance"]["complete"] is True


def test_a_tunemymusic_row_that_cannot_be_read_leaves_every_list_as_it_was(library, tmp_path, requested):
    rows = [_tmm_row(1), _tmm_row(2, "Playlist", "Mix")]
    _import(library, "tunemymusic.csv", _tmm(rows), new_label="Κύριος")
    before = {cid: v["members"] for cid, v in _file_lists(tmp_path).items()}
    account = library.get("/api/streaming/accounts").json()["accounts"][0]["id"]
    for broken in (_tmm([_tmm_row(1), _tmm_row(3, "Playlist", "Mix"), ["Song 4", "Made Up 4", ""]]),   # a cut row
                   _tmm([_tmm_row(1), _tmm_row(3, "Playlist", "Mix"), _tmm_row(4, "Made Up Type")])):   # an unknown type
        checked, _ = _import(library, "tunemymusic.csv", broken, account_id=account)
        assert [(l["name"], l["complete"], l["action"]) for l in checked["lists"]] == [
            ("Likes", False, "kept_incomplete"), ("Mix", False, "kept_incomplete")]
        assert {cid: v["members"] for cid, v in _file_lists(tmp_path).items()} == before


def test_the_check_shows_how_much_of_the_file_each_account_already_holds_by_label(library, tmp_path, requested):
    _import(library, "liked.csv", _csv([_row(1), _row(2), _row(4)]), new_label="Κύριος")
    _import(library, "Mix.csv", _csv([_row(2)]), new_label="Δεύτερος", likes=False)
    third = _account(library, "Τρίτος")
    _account(library, "Άλλη υπηρεσία", service="soundcloud")
    # An older Likes snapshot, as the offline build left one (no route, a plain account name).
    with canonical_library.connect(_identity_path(tmp_path)) as db:
        db.execute("BEGIN IMMEDIATE")
        _import_free_record(db, _uri(6))
        db.execute("INSERT INTO collections VALUES (?,?,?,?,?,?)", ("spotify:made-up:old-likes", "liked.csv", "spotify", "likes", 1,
                                                                    json.dumps({"account": "account-old", "relationships": ["liked_tracks"]})))
        db.execute("INSERT INTO memberships VALUES (?,?,?,?,?)", ("spotify:made-up:old-likes", 0, _uri(6), None, "{}"))
    response = _check(library, "tunemymusic.csv", _tmm([_tmm_row(1), _tmm_row(2), _tmm_row(6, "Playlist", "Mix")]),
                      account_id=third, lists=False)
    assert response.status_code == 200, response.text
    overlap = response.json()["overlap"]
    assert overlap == {"total": 3, "lists": 1, "accounts": [
        {"label": "Κύριος", "older": False, "held": 2, "percent": 66},
        {"label": "Δεύτερος", "older": False, "held": 1, "percent": 33},
        {"label": "Τρίτος", "older": False, "held": 0, "percent": 0},
        {"label": "Παλιότερος λογαριασμός 1", "older": True, "held": 1, "percent": 33, "number": 1, "suggested": False,
         "taken": False, "matched": 0}]}
    ids = [a["id"] for a in library.get("/api/streaming/accounts").json()["accounts"]]
    assert not any(account in json.dumps(response.json(), ensure_ascii=False) for account in [*ids, "account-old"])


# --- one account's lists across formats, the Exportify Likes file and the rehearsal's follow-ups ---------------------

ADDED_BY = HEAD + ["Added By"]


def _added(n: int, by: str = "") -> list[str]:
    return _row(n) + [by]


def test_a_list_name_is_compared_without_case_punctuation_or_spacing():
    key = ingest.name_key
    assert key("Rock & Roll: Best Of!") == key("Rock_Roll_Best_Of") == key("  rock roll   best of ") == "rock roll best of"
    assert key("Ψυχ-Βραδιά (2026)") == key("ψυχ_βραδιά_2026") == "ψυχ βραδιά 2026"   # Greek letters are letters
    assert key("🔥") == "🔥" and key("🔥") != key("🌙")   # a name with no letter or digit is compared as it is


def test_an_exportify_archive_then_a_tunemymusic_file_asks_only_where_a_name_is_ambiguous(library, tmp_path, requested):
    # Exportify writes each list's name into a file name: punctuation dropped, spaces as underscores.
    archive = _zip({"liked.csv": _csv([_row(1), _row(2)]), "Rock_Roll_Best_Of.csv": _csv([_row(3), _row(4)]),
                    "Ψυχ_Βραδιά.csv": _csv([_row(5)]), "Night_Drive.csv": _csv([_row(6), _row(7)]),
                    "Chill.csv": _csv([_row(8)]), "chill.csv": _csv([_row(9)])})
    _import(library, "export.zip", archive, new_label="Κύριος")
    stored = {v["name"]: cid for cid, v in _file_lists(tmp_path).items()}
    assert set(stored) == {"Likes", "Rock Roll Best Of", "Ψυχ Βραδιά", "Night Drive", "Chill", "chill"}
    account = library.get("/api/streaming/accounts").json()["accounts"][0]["id"]
    # TuneMyMusic writes the same lists under their original names.
    tmm = _tmm([_tmm_row(1), _tmm_row(2), _tmm_row(3, "Playlist", "Rock & Roll: Best Of!"),
                _tmm_row(4, "Playlist", "Rock & Roll: Best Of!"), _tmm_row(5, "Playlist", "Ψυχ-Βραδιά"),
                _tmm_row(6, "Playlist", "Night Drive"), _tmm_row(8, "Playlist", "CHILL"), _tmm_row(10, "Playlist", "Brand New")])
    checked = _check(library, "tunemymusic.csv", tmm, account_id=account).json()
    assert [(l["name"], l["action"]) for l in checked["lists"]] == [
        # The same records in the same order are unchanged, although the file has no dates: the stored dates stay.
        ("Likes", "unchanged"), ("Rock & Roll: Best Of!", "unchanged"), ("Ψυχ-Βραδιά", "unchanged"), ("Night Drive", "rewrite"),
        ("CHILL", "ask"), ("Brand New", "create")]
    chill = checked["lists"][4]
    assert sorted(o["value"] for o in chill["options"]) == sorted([stored["Chill"], stored["chill"]])
    assert _apply(library, checked, answers={"4": stored["Chill"]}, confirm_older=True).status_code == 200
    after = {cid: v["name"] for cid, v in _file_lists(tmp_path).items()}
    # The stored names follow the file; a rename is not a new list.
    assert after == {stored["Likes"]: "Likes", stored["Rock Roll Best Of"]: "Rock & Roll: Best Of!",
                     stored["Ψυχ Βραδιά"]: "Ψυχ-Βραδιά", stored["Night Drive"]: "Night Drive", stored["Chill"]: "CHILL",
                     stored["chill"]: "chill", next(cid for cid, name in after.items() if name == "Brand New"): "Brand New"}


def test_a_file_without_dates_keeps_the_dates_and_the_ownership_an_earlier_file_gave(library, tmp_path, requested):
    """TuneMyMusic writes no «date added» and cannot say whose list it is: updating a list from it must not erase them."""
    archive = _zip({"liked.csv": _csv([_row(1, "2026-10-01T10:00:00Z"), _row(2, "2026-11-01T10:00:00Z")]),
                    "Night_Drive.csv": _csv([_row(3, "2026-09-01T10:00:00Z"), _row(4, "2026-09-02T10:00:00Z"),
                                             _row(3, "2026-09-03T10:00:00Z")])})
    _import(library, "export.zip", archive, new_label="Κύριος")
    account = library.get("/api/streaming/accounts").json()["accounts"][0]["id"]
    lists = {v["name"]: cid for cid, v in _file_lists(tmp_path).items()}
    tmm = _tmm([_tmm_row(2), _tmm_row(1), _tmm_row(9),
                _tmm_row(3, "Playlist", "Night Drive"), _tmm_row(5, "Playlist", "Night Drive"), _tmm_row(3, "Playlist", "Night Drive")])
    checked = _check(library, "tunemymusic.csv", tmm, account_id=account).json()
    assert [l["action"] for l in checked["lists"]] == ["rewrite", "rewrite"] and checked["older_likes"] is True
    assert _apply(library, checked, confirm_older=True).status_code == 200
    with closing(sqlite3.connect(_identity_path(tmp_path))) as db:
        stored = lambda cid: db.execute(  # noqa: E731
            "SELECT entity_id,added_at FROM memberships WHERE collection_id=? ORDER BY position", (cid,)).fetchall()
        # The file's order, each record with the date it already had; a record new to the list has none.
        assert stored(lists["Likes"]) == [(_uri(2), "2026-11-01T10:00:00Z"), (_uri(1), "2026-10-01T10:00:00Z"), (_uri(9), None)]
        # A record that appears twice keeps its two dates in order.
        assert stored(lists["Night Drive"]) == [(_uri(3), "2026-09-01T10:00:00Z"), (_uri(5), None), (_uri(3), "2026-09-03T10:00:00Z")]
    # The same undated file again changes nothing.
    again = _check(library, "tunemymusic.csv", tmm, account_id=account).json()
    assert [l["action"] for l in again["lists"]] == ["unchanged", "unchanged"]

    # A SoundCloud export says a list is private; a TuneMyMusic file that updates it cannot, so the word stays.
    export = json.dumps({"format": "cratemind-soundcloud-export", "version": 1, "playlists": [
        {"id": 900, "title": "Set Ideas", "sharing": "private", "tracks": [{"id": 100001, "title": "Song 1"}]}]}).encode()
    _import(library, "export.json", export, service="soundcloud", new_label="SC", likes=False)
    sc = next(a["id"] for a in library.get("/api/streaming/accounts").json()["accounts"] if a["service"] == "soundcloud")
    update = _tmm([_tmm_row(1, "Playlist", "Set Ideas", "soundcloud"), _tmm_row(2, "Playlist", "Set Ideas", "soundcloud")], "soundcloud")
    assert _import(library, "tunemymusic.csv", update, service="soundcloud", account_id=sc, likes=False)
    private = next(v for v in _file_lists(tmp_path).values() if v["name"] == "Set Ideas")
    assert private["provenance"]["relationships"] == ["private"] and private["provenance"]["source_remote_id"] == "900"


def test_a_soundcloud_export_with_list_ids_then_a_tunemymusic_file_without_them_asks_only_for_twin_names(
        library, tmp_path, requested):
    track = lambda n: {"id": 100000 + n, "title": f"Song {n}"}  # noqa: E731
    export = lambda *playlists: json.dumps({"format": "cratemind-soundcloud-export", "version": 1, "playlists": [  # noqa: E731
        {"id": remote, "title": title, "tracks": [track(n) for n in tracks]} for remote, title, tracks in playlists]}).encode()
    original = export((900, "Set Ideas", [1, 2]), (901, "Warm-Up / Peak Time", [3]), (902, "Twins", [4]), (903, "Twins", [5]))
    _import(library, "export.json", original, service="soundcloud", new_label="SC", likes=False)
    stored = {v["provenance"]["source_remote_id"]: cid for cid, v in _file_lists(tmp_path).items()}
    account = library.get("/api/streaming/accounts").json()["accounts"][0]["id"]
    # TuneMyMusic writes no list ids, and one list for the two playlists named alike.
    tmm = _tmm([_tmm_row(1, "Playlist", "Set Ideas", "soundcloud"), _tmm_row(2, "Playlist", "Set Ideas", "soundcloud"),
                _tmm_row(6, "Playlist", "warm up peak time", "soundcloud"), _tmm_row(4, "Playlist", "Twins", "soundcloud")],
               "soundcloud")
    checked = _check(library, "tunemymusic.csv", tmm, service="soundcloud", account_id=account, likes=False).json()
    assert [(l["name"], l["action"]) for l in checked["lists"]] == [
        ("Set Ideas", "unchanged"), ("warm up peak time", "rewrite"), ("Twins", "ask")]
    # The preview names the list an update replaces, with its positions (the dialog shows old → new); its name is
    # «renamed» only when it differs under the key the matching compares.
    replaced = checked["lists"][1]["replaces"]
    assert (replaced["value"], replaced["name"], replaced["positions"], replaced["renamed"]) == (
        stored["901"], "Warm-Up / Peak Time", 1, False)
    assert checked["lists"][0]["replaces"] is None and checked["lists"][2]["replaces"] is None
    assert sorted(o["value"] for o in checked["lists"][2]["options"]) == sorted([stored["902"], stored["903"]])
    assert _apply(library, checked, answers={"2": stored["902"]}).status_code == 200
    lists = _file_lists(tmp_path)
    # A file without list ids leaves each list its own id, so the next export with ids still finds every list.
    assert {cid: v["provenance"]["source_remote_id"] for cid, v in lists.items()} == {cid: remote for remote, cid in stored.items()}
    assert lists[stored["901"]]["name"] == "warm up peak time"
    by_id = _check(library, "export.json", export((901, "Peak Hour", [3])), service="soundcloud", account_id=account,
                   likes=False).json()["lists"][0]
    assert (by_id["action"], by_id["replaces"]["name"], by_id["replaces"]["renamed"]) == ("rewrite", "warm up peak time", True)
    checked, _ = _import(library, "export.json", original, service="soundcloud", account_id=account, likes=False)
    assert [(l["name"], l["action"]) for l in checked["lists"]] == [
        ("Set Ideas", "unchanged"), ("Warm-Up / Peak Time", "rewrite"), ("Twins", "unchanged"), ("Twins", "unchanged")]

    # The other way round: a list without an id takes the id of the playlist its name matches; a playlist with
    # another id is another playlist, whatever its name.
    _import(library, "tunemymusic.csv", _tmm([_tmm_row(1, "Playlist", "Set Ideas", "soundcloud")], "soundcloud"),
            service="soundcloud", new_label="SC 2", likes=False)
    second = library.get("/api/streaming/accounts").json()["accounts"][1]["id"]
    named, = (cid for cid, v in _file_lists(tmp_path).items() if v["provenance"]["account"] == second)
    checked, _ = _import(library, "export.json", export((900, "Set Ideas", [1])), service="soundcloud", account_id=second, likes=False)
    assert [l["action"] for l in checked["lists"]] == ["unchanged"]
    assert _file_lists(tmp_path)[named]["provenance"]["source_remote_id"] == "900"
    checked, _ = _import(library, "export.json", export((900, "Set Ideas", [1]), (905, "Set Ideas", [7, 8])), service="soundcloud",
                         account_id=second, likes=False)
    assert [l["action"] for l in checked["lists"]] == ["unchanged", "create"]
    mine = {v["provenance"]["source_remote_id"]: cid for cid, v in _file_lists(tmp_path).items() if v["provenance"]["account"] == second}
    assert mine["900"] == named and set(mine) == {"900", "905"}


def test_a_likes_named_exportify_file_with_added_by_filled_is_an_ordinary_playlist():
    archive = _zip({"liked.csv": _csv([_added(1), _added(2)], head=ADDED_BY),
                    "Liked_Songs.csv": _csv([_added(3, "madeupuser"), _added(4, "madeupuser")], head=ADDED_BY)})
    likes, playlist = readers.read_exportify("export.zip", archive)
    assert (likes.kind, likes.name, likes.relationships) == ("likes", "Likes", ["liked_tracks"])
    assert (playlist.kind, playlist.name, playlist.relationships) == ("playlist", "Liked Songs", ["saved_playlist_ownership_unknown"])
    greek = ["URI κομματιού", "Όνομα κομματιού", "Όνομα/τα καλλιτέχνη", "Όνομα άλμπουμ", "Διάρκεια κομματιού (ms)",
             "Προστέθηκε στις", "ISRC", "Προστέθηκε από"]
    mine, = readers.read_exportify("Liked_Songs (1).csv", _csv([_added(5), _added(6, "madeupuser")], head=greek))
    assert (mine.kind, mine.name) == ("playlist", "Liked Songs")
    # A newer archive holds only Liked_Songs.csv, with Added By empty: that one is the Likes.
    newer, = readers.read_exportify("export.zip", _zip({"Liked_Songs.csv": _csv([_added(7), _added(8)], head=ADDED_BY)}))
    assert (newer.kind, newer.name) == ("likes", "Likes")


def test_a_likes_list_that_asks_reports_the_older_likes_yes_with_its_question(library, tmp_path, requested):
    # An older archive's two Likes-named files, neither with Added By, make two Likes lists of one account.
    _import(library, "export.zip", _zip({"liked.csv": _csv([_row(1, "2026-12-10T00:00:00Z")]),
                                         "Liked_Songs.csv": _csv([_row(2, "2026-12-11T00:00:00Z")])}),
            new_label="Κύριος", lists=False)
    first, = (cid for cid, v in _file_lists(tmp_path).items() if v["members"][0][0] == _uri(1))
    account = library.get("/api/streaming/accounts").json()["accounts"][0]["id"]
    checked = _check(library, "tunemymusic.csv", _tmm([_tmm_row(1), _tmm_row(3)]), account_id=account, lists=False).json()
    # Undated, and it could replace either list: the yes is asked together with the question, not after an apply.
    assert checked["lists"][0]["action"] == "ask" and checked["older_likes"] is True
    assert _apply(library, checked, answers={"0": first}, confirm_older=True).status_code == 200
    assert [m[0] for m in _file_lists(tmp_path)[first]["members"]] == [_uri(1), _uri(3)]


def test_the_backup_before_an_import_is_its_own_even_when_nothing_changed_since_the_last_one(library, tmp_path, requested):
    from app.services.backup import create_backup
    settings = cfg.get_settings()
    launch = create_backup(settings.db_file, settings.backup_path, identity_path=_identity_path(tmp_path), origin="launch",
                           migration_revision=dbmod.STARTUP_MIGRATION_REVISION)
    _, report = _import(library, "liked.csv", _csv([_row(1)]), new_label="Κύριος")
    assert report["backup"] != launch.name
    assert verify_backup(tmp_path / "bk" / report["backup"])["origin"] == "file_import"


def test_older_accounts_are_numbered_per_service_in_a_stable_order(library, tmp_path, requested):
    with canonical_library.connect(_identity_path(tmp_path)) as db:
        db.execute("BEGIN IMMEDIATE")
        _import_free_record(db, _uri(4))
        for cid, service, account in (("spotify:made-up:a", "spotify", "zz-made-up-account"),
                                      ("spotify:made-up:b", "spotify", "aa-made-up-account"),
                                      ("soundcloud:made-up:c", "soundcloud", "made-up-soundcloud-account")):
            db.execute("INSERT INTO collections VALUES (?,?,?,?,?,?)", (cid, "Likes", service, "likes", 1, json.dumps({"account": account})))
            db.execute("INSERT INTO memberships VALUES (?,?,?,?,?)", (cid, 0, _uri(4), "2026-01-01T00:00:00Z", "{}"))
    spotify = library.get("/api/streaming/likes-snapshots", params={"service": "spotify"})
    assert [(s["id"], s["account"]) for s in spotify.json()["items"]] == [
        ("spotify:made-up:a", "Παλιότερος λογαριασμός 2"), ("spotify:made-up:b", "Παλιότερος λογαριασμός 1")]
    soundcloud = library.get("/api/streaming/likes-snapshots", params={"service": "soundcloud"})
    assert [s["account"] for s in soundcloud.json()["items"]] == ["Παλιότερος λογαριασμός 1"]
    assert "made-up-account" not in spotify.text and "made-up-soundcloud-account" not in soundcloud.text


def test_a_soundcloud_link_is_taken_only_from_https_on_soundcloud(library, tmp_path, requested):
    def export(*tracks):
        return json.dumps({"format": "cratemind-soundcloud-export", "version": 1, "likes": [
            {"liked_at": "2026-12-01T00:00:00Z", "track": {"id": n, "title": f"Song {n}", "permalink_url": link}} for n, link in tracks]}).encode()
    good = "https://soundcloud.com/made-up/song-71"
    _import(library, "export.json", export((71, good)), service="soundcloud", new_label="SC")
    account = library.get("/api/streaming/accounts").json()["accounts"][0]["id"]
    _import(library, "export.json", export((71, "http://soundcloud.com/made-up/song-71"), (72, "http://soundcloud.com/made-up/song-72"),
                                           (73, "https://soundcloud.com.made-up.example/song-73"), (74, "javascript:alert(1)//soundcloud.com"),
                                           (75, "https://made-up.example/song-75")), service="soundcloud", account_id=account)
    with _db(tmp_path) as db:
        rows = {r["id"]: (r["permalink"], json.loads(r["metadata_json"])) for r in db.execute(
            "SELECT * FROM entities WHERE id LIKE 'soundcloud:tracks:7_'")}
    assert rows["soundcloud:tracks:71"][0] == good and rows["soundcloud:tracks:71"][1]["service_url"] == good
    assert "alternatives" not in rows["soundcloud:tracks:71"][1]   # the stored link stays as it was
    for n in (72, 73, 74, 75):
        assert rows[f"soundcloud:tracks:{n}"][0] is None and "service_url" not in rows[f"soundcloud:tracks:{n}"][1], n


def test_a_new_soundcloud_record_names_its_artist_as_the_runtime_path_does(library, tmp_path, requested):
    """The file import and identity_sync.ensure_soundcloud store the publisher's artist alone, none without one."""
    from app.services.identity_sync import ensure_soundcloud
    from app.services.soundcloud import track_fields
    track = lambda n, **extra: {"id": n, "title": f"Song {n}", "user": {"username": "Made Up Channel"}, "duration": 300000, **extra}  # noqa: E731
    publisher = {"publisher_metadata": {"artist": "Made Up Artist"}}
    with canonical_library.connect(_identity_path(tmp_path)) as db:
        db.execute("BEGIN IMMEDIATE")
        ensure_soundcloud(db, track_fields(track(81)))
        ensure_soundcloud(db, track_fields(track(82, **publisher)))
    export = {"format": "cratemind-soundcloud-export", "version": 1, "likes": [
        {"liked_at": "2026-12-01T00:00:00Z", "track": track(91)}, {"liked_at": "2026-12-01T00:00:00Z", "track": track(92, **publisher)}]}
    _import(library, "export.json", json.dumps(export).encode(), service="soundcloud", new_label="SC")
    with _db(tmp_path) as db:
        stored = {r["id"]: (r["artist"], json.loads(r["normalized_json"]).get("artist"), json.loads(r["normalized_json"]).get("uploader"))
                  for r in db.execute("SELECT * FROM entities WHERE id LIKE 'soundcloud:tracks:%'")}
    assert stored["soundcloud:tracks:81"] == stored["soundcloud:tracks:91"] == (None, None, "Made Up Channel")
    assert stored["soundcloud:tracks:82"] == stored["soundcloud:tracks:92"] == ("Made Up Artist", "Made Up Artist", "Made Up Channel")


# --- «Εφαρμογή» on its own thread -------------------------------------------------------------------------------------
# The Mac app's web view drops a request that gets no answer for about a minute, and a large import takes minutes: the
# POST answers within APPLY_WAIT (202 while the import runs) and the dialog asks GET /imports/apply/{preview_id}.

@pytest.fixture
def held(monkeypatch):
    """The POST waits for nothing, and each import stops at its idle check, holding the import lock, until the test lets
    it go (`go.release()`); `entered` counts the imports that reached it."""
    monkeypatch.setattr(imports, "APPLY_WAIT", 0)
    entered, go = threading.Semaphore(0), threading.Semaphore(0)
    idle = imports._require_idle

    def waiting(session):
        entered.release()
        assert go.acquire(timeout=30)
        idle(session)
    monkeypatch.setattr(imports, "_require_idle", waiting)
    yield entered, go
    go.release(10)
    _join_imports()


def _join_imports():
    for thread in threading.enumerate():
        if thread.name == imports.APPLY_THREAD:
            thread.join(30)


def _state(client, preview_id):
    return client.get(f"/api/streaming/imports/apply/{preview_id}")


def _polled(client, preview, held, **kwargs):
    """The POST answers 202 at once; the poll's answer after the held import was let go and ended."""
    entered, go = held
    started = _apply(client, preview, **kwargs)
    assert started.status_code == 202 and started.json() == {"running": True, "preview_id": preview["preview_id"]}
    assert entered.acquire(timeout=30)
    go.release()
    _join_imports()
    return _state(client, preview["preview_id"])


def test_a_long_import_answers_202_and_its_report_waits_for_the_poll(library, tmp_path, requested, held, monkeypatch):
    entered, go = held
    returned = []
    apply = imports.apply
    monkeypatch.setattr(imports, "apply", lambda *args: returned.append(apply(*args)) or returned[-1])
    preview = _check(library, "export.zip", _zip({"liked.csv": _csv([_row(1), _row(2)]), "Night_Drive.csv": _csv([_row(3)])}),
                     new_label="Κύριος").json()
    pid = preview["preview_id"]
    started = _apply(library, preview)
    assert started.status_code == 202 and started.json() == {"running": True, "preview_id": pid}
    assert entered.acquire(timeout=30)
    running = _state(library, pid)
    assert running.status_code == 202 and running.json() == started.json()
    go.release()
    _join_imports()
    done = _state(library, pid)
    # The report the POST gave before this change: what `apply` returned, read as often as the dialog asks.
    assert done.status_code == 200 and done.json() == json.loads(json.dumps(returned[0], ensure_ascii=False))
    assert _state(library, pid).json() == done.json()
    assert done.json()["counts"]["lists_create"] == 2 and requested == ["links"]
    assert len(_file_lists(tmp_path)) == 2   # imported once
    with Session(dbmod.get_engine()) as session:
        assert len(session.exec(select(AuditLog).where(AuditLog.action == "file_import")).all()) == 1


def test_a_refusal_reaches_the_poll_with_its_code_and_text(library, tmp_path, requested, held):
    account = _account(library)
    data = _csv([_row(n) for n in range(1, 6)])
    first, second = (_check(library, "Night_Drive.csv", data, account_id=account, likes=False).json() for _ in range(2))
    assert _polled(library, second, held).status_code == 200
    stale = _polled(library, first, held)   # the list it would create now exists
    assert stale.status_code == 409 and stale.json() == {"detail": "Κάτι άλλαξε από τον έλεγχο — κάνε ξανά έλεγχο.", "code": "stale"}
    asks = _check(library, "Night_Drive_Two.csv", _csv([_row(n) for n in range(1, 7)]), account_id=account, likes=False).json()
    assert asks["lists"][0]["action"] == "ask"
    unanswered = _polled(library, asks, held)
    assert unanswered.status_code == 409 and unanswered.json() == {"detail": imports.MESSAGES["unanswered"][1], "code": "unanswered"}
    assert len(_file_lists(tmp_path)) == 1


def test_a_second_apply_while_one_runs_is_busy_and_writes_nothing(library, tmp_path, requested, held):
    entered, go = held
    account = _account(library)
    first = _check(library, "liked.csv", _csv([_row(1)]), account_id=account).json()
    second = _check(library, "Night_Drive.csv", _csv([_row(2)]), account_id=account).json()
    assert _apply(library, first).status_code == 202 and entered.acquire(timeout=30)
    for preview in (second, first):   # another preview, or the same one again
        busy = _apply(library, preview)
        assert busy.status_code == 409 and busy.json() == {"detail": "Τρέχει ήδη μια εισαγωγή αρχείου.", "code": "busy_import"}
    assert _state(library, second["preview_id"]).status_code == 404   # nothing started for it
    assert not _file_lists(tmp_path)
    go.release()
    _join_imports()
    assert _state(library, first["preview_id"]).status_code == 200
    assert _polled(library, second, held).status_code == 200   # its preview was not spent
    assert sorted(v["name"] for v in _file_lists(tmp_path).values()) == ["Likes", "Night Drive"]


def test_an_error_inside_the_import_is_the_failed_refusal_and_leaves_nothing_held(library, tmp_path, requested, held, monkeypatch):
    from app.jobs import worker
    from app.services.dataset_access import maintenance_coordinator

    def broken(*_args, **_kwargs):
        raise RuntimeError("made-up failure")
    monkeypatch.setattr(ingest, "write", broken)
    preview = _check(library, "liked.csv", _csv([_row(1)]), account_id=_account(library)).json()
    before = _tables(tmp_path)
    failed = _polled(library, preview, held)
    assert failed.status_code == 500 and failed.json() == {"detail": imports.MESSAGES["failed"][1], "code": "failed"}
    assert _tables(tmp_path) == before and requested == []
    assert not imports._importing.locked() and maintenance_coordinator.active_operations == ()
    assert worker.submission_lock.acquire(blocking=False)
    worker.submission_lock.release()
    assert not [t for t in threading.enumerate() if t.name == imports.APPLY_THREAD]


def test_an_unknown_or_expired_import_is_404_and_a_result_is_read_more_than_once(library, tmp_path, requested, monkeypatch):
    missing = _state(library, "made-up-preview")
    assert missing.status_code == 404 and missing.json() == {"detail": imports.MESSAGES["unknown_import"][1], "code": "unknown_import"}
    account = _account(library)
    preview = _check(library, "liked.csv", _csv([_row(1)]), account_id=account).json()
    applied = _apply(library, preview)   # well within the wait: the POST answers with the report, as before
    assert applied.status_code == 200
    assert _state(library, preview["preview_id"]).json() == _state(library, preview["preview_id"]).json() == applied.json()
    late = _check(library, "Night_Drive.csv", _csv([_row(2)]), account_id=account).json()
    monkeypatch.setattr(imports, "PREVIEW_SECONDS", -1)   # a run is kept as long as a preview
    assert _apply(library, late).status_code == 200
    assert _state(library, late["preview_id"]).status_code == 404
