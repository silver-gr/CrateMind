"""«Λίστες» of the Library page (`services/library_lists.py`): the imported lists by date, the Likes by month, and one
list with its tracks, those with a file and those without. Every library here is made up; expectations are by hand."""
from __future__ import annotations

import json

import pytest

from app.services import identity_library, library_lists
from tests.test_identity_activation import _launch, _tracks
from tests.test_library_places import SPOTIFY, _ent, _new, _rec
from tests.test_streaming_file_import import requested  # noqa: F401

SOUNDCLOUD = "https://soundcloud.com/made-up/"


def _put(db, cid, service, entries, kind="source_snapshot", name=None, **provenance):
    """A stored list; an entry is a record id or (record id, date added)."""
    db.execute("INSERT INTO collections VALUES (?,?,?,?,?,?)",
               (cid, name or cid, service, kind, len(entries), json.dumps(provenance)))
    for position, entry in enumerate(entries):
        sid, added = entry if isinstance(entry, tuple) else (entry, None)
        db.execute("INSERT INTO memberships VALUES (?,?,?,?,?)", (cid, position, sid, added, "{}"))


def _songs(db):
    """Five recordings: r1 and r2 with a file (r2's is marked absent), r3 to r5 on a service only."""
    for n in range(1, 6):
        _rec(db, f"r{n}", f"Song {n}", f"Artist {n}")
        _ent(db, f"soundcloud:tracks:{n}", f"r{n}", f"Song {n}", f"Artist {n}", link=f"{SOUNDCLOUD}{n}")
        _ent(db, f"spotify:track:{n}", f"r{n}", f"Song {n}", f"Artist {n}", link=f"{SPOTIFY}{n}")
    _ent(db, "local:11", "r1")
    _ent(db, "local:12", "r2", meta={"missing": True})


def _overview(path):
    with identity_library.connect(path) as db:
        return library_lists.overview(db)


def _one(path, list_id):
    with identity_library.connect(path) as db:
        return library_lists.one(db, list_id)


SC = [f"soundcloud:tracks:{n}" for n in range(1, 6)]
SP = [f"spotify:track:{n}" for n in range(1, 6)]


def test_a_list_has_the_day_it_was_made_and_newest_come_first(tmp_path):
    path, db = _new(tmp_path)
    _songs(db)
    _put(db, "old", "soundcloud", SC[:2], source_snapshot={"created_at": "2024-06-12T10:00:00Z", "permalink_url": SOUNDCLOUD + "sets/x"})
    # The import that continues it has no date of its own: it takes the older list's.
    _put(db, "new", "soundcloud", SC[:3], name="Summer", route="file-import", supersedes_collection_ids=["old"])
    # Spotify gives no creation date: the earliest entry's, and 1970 is Spotify's word for "unknown".
    _put(db, "sp", "spotify", [(SP[0], "2025-02-03T00:00:00Z"), (SP[3], "1970-01-01T00:00:00Z"), (SP[4], "2024-12-31T23:00:00Z")],
         route="file-import")
    _put(db, "undated", "spotify", [(SP[0], "1970-01-01T00:00:00Z")], route="file-import")
    db.commit()
    assert _overview(path)["lists"] == [
        {"id": "sp", "name": "sp", "service": "spotify", "day": "2024-12-31", "made": False, "count": 3, "files": 1, "older": False},
        {"id": "new", "name": "Summer", "service": "soundcloud", "day": "2024-06-12", "made": True, "count": 3, "files": 2, "older": False},
        {"id": "undated", "name": "undated", "service": "spotify", "day": None, "made": False, "count": 1, "files": 1, "older": False},
    ]


def test_lists_of_accounts_he_did_not_import_are_marked_older(tmp_path):
    path, db = _new(tmp_path)
    _songs(db)
    _put(db, "mine", "spotify", SP[:1], route="file-import")
    _put(db, "transfer", "spotify", SP[:2])
    _put(db, "cloud", "soundcloud", SC[:1])     # nothing of SoundCloud was imported from a file: this is what he has
    _put(db, "own", "cratemind", SP[:1], kind="native")
    db.commit()
    assert {r["id"]: (r["service"], r["older"]) for r in _overview(path)["lists"]} == {
        "mine": ("spotify", False), "transfer": ("spotify", True), "cloud": ("soundcloud", False), "own": ("cratemind", False)}


def test_likes_are_counted_by_month_with_how_many_have_a_file(tmp_path):
    path, db = _new(tmp_path)
    _songs(db)
    _put(db, "likes", "soundcloud", [(SC[0], "2024-06-20T00:00:00Z"), (SC[2], "2024-06-01T00:00:00Z"), (SC[3], "2022-01-05T00:00:00Z"),
                                     (SC[4], None)], kind="likes", route="file-import")
    _put(db, "transferred", "soundcloud", [(SC[1], "2026-09-09T00:00:00Z")], kind="likes", name="Likes")
    db.commit()
    found = _overview(path)
    assert found["likes"] == [{"id": "likes:soundcloud", "service": "soundcloud", "count": 4, "files": 1, "undated": 1,
                               "months": [["2022-01", 1, 0], ["2024-06", 2, 1]]}]
    # The Likes of an account he did not import stay reachable, among the older lists.
    assert [(r["id"], r["older"]) for r in found["lists"]] == [("transferred", True)]


def test_likes_of_several_accounts_are_one_list_with_the_earliest_day(tmp_path):
    path, db = _new(tmp_path)
    _songs(db)
    _put(db, "a", "spotify", [(SP[0], "2025-01-02T00:00:00Z"), (SP[2], "2023-03-03T00:00:00Z")], kind="likes", account="a")
    _put(db, "b", "spotify", [(SP[0], "2022-05-05T00:00:00Z"), (SP[0], None)], kind="likes", account="b")
    db.commit()
    assert _overview(path)["likes"] == [{"id": "likes:spotify", "service": "spotify", "count": 2, "files": 1, "undated": 0,
                                         "months": [["2022-05", 1, 1], ["2023-03", 1, 0]]}]
    assert [(e["title"], e["day"]) for e in _one(path, "likes:spotify")["entries"]] == [("Song 3", "2023-03-03"), ("Song 1", "2022-05-05")]


def test_one_list_keeps_its_order_and_says_which_tracks_have_a_file(tmp_path):
    path, db = _new(tmp_path)
    _songs(db)
    _ent(db, "soundcloud:tracks:9", "r3", "Song 3", "Artist 3", link="https://elsewhere.example/9")
    _put(db, "old", "soundcloud", SC[:1], source_snapshot={"created_at": "2024-06-12T10:00:00Z", "permalink_url": SOUNDCLOUD + "sets/x"})
    _put(db, "new", "soundcloud", [SC[3], SC[0], SC[1], "soundcloud:tracks:9"], name="Summer", route="file-import",
         supersedes_collection_ids=["old"])
    db.commit()
    found = _one(path, "new")
    assert {k: v for k, v in found.items() if k != "entries"} == {
        "id": "new", "name": "Summer", "service": "soundcloud", "kind": "list", "day": "2024-06-12", "made": True,
        "count": 4, "files": 2, "older": False, "link": SOUNDCLOUD + "sets/x"}
    assert [(e["title"], e["artist"], e["track_id"], e["link"]) for e in found["entries"]] == [
        ("Song 4", "Artist 4", None, SOUNDCLOUD + "4"), ("Song 1", "Artist 1", 11, SOUNDCLOUD + "1"),
        ("Song 2", "Artist 2", 12, SOUNDCLOUD + "2"), ("Song 3", "Artist 3", None, None)]   # a link elsewhere is no link
    assert found["entries"][0]["service"] == "soundcloud" and found["entries"][0]["duration_ms"] == 300000


def test_a_present_file_wins_over_an_absent_one(tmp_path):
    path, db = _new(tmp_path)
    _songs(db)
    _ent(db, "local:20", "r2")
    _put(db, "x", "spotify", SP[1:2])
    db.commit()
    assert [e["track_id"] for e in _one(path, "x")["entries"]] == [20]


def test_a_list_that_left_the_view_is_not_found(tmp_path):
    path, db = _new(tmp_path)
    _songs(db)
    _put(db, "old", "spotify", SP[:1])
    _put(db, "new", "spotify", SP[:1], route="file-import", supersedes_collection_ids=["old"])
    db.commit()
    assert _one(path, "old") is None and _one(path, "nope") is None and _one(path, "likes:spotify") is None


@pytest.mark.parametrize("profile", ["web", "desktop-core"])
def test_the_routes_answer_in_both_profiles(tmp_path, monkeypatch, requested, profile):  # noqa: F811
    from app.library_exchange import operations as exchange
    root = tmp_path / "app-data"
    exchange.initialize_empty(root)
    with _launch(monkeypatch, root, profile) as client:
        _tracks(1)
        assert client.get("/api/identity/lists").status_code == 503     # no identity library yet
        assert client.post("/api/identity/activate").status_code == 200
        assert client.get("/api/identity/lists").json() == {"likes": [], "lists": []}
        assert client.get("/api/identity/list", params={"id": "likes:soundcloud"}).status_code == 404
        made = client.post("/api/identity/collections/native", json={"name": "Mine"})
        assert made.status_code == 200, made.text
        lists = client.get("/api/identity/lists").json()["lists"]
        assert [(r["name"], r["service"], r["count"]) for r in lists] == [("Mine", "cratemind", 0)]
        assert client.get("/api/identity/list", params={"id": lists[0]["id"]}).json()["entries"] == []
