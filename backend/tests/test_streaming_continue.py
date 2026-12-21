"""A new import continues an older account (plan 2026-12-20, slice 3c): the new lists supersede the September lists of
the offline builder, which are never written.

The older lists are made up the way `reconciliation/preview.py` shapes them and `reconciliation/build_identity.py`
stores them: sha256 ids and archive-member names ending in '.csv' (with '_' and '(N)') for three Spotify accounts,
`sc:<snap>:<id>` ids with a `source_snapshot` for one SoundCloud account, Likes and reposts lists, an episode and a local
file entry, the builder's provenance and membership rows dumped whole. On top of them: lineage inferred, stand-ins over
two lists of one account and over lists of two accounts, a stand-in changed by hand, a stand-in whose fingerprint moved
while its entries did not, and an undone decision. Every value is made up under tmp_path; no real export or library is
read.
"""
from __future__ import annotations

import hashlib
import io
import json
import zipfile

from app.services import (canonical_library, collection_consolidation, collection_lineage, library_collections,
                          library_completeness, manual_identity)
from app.services.identity_matching import normalized_item
from app.services.identity_sync import _store_observation
from app.services.streaming_sync import imports
from tests.test_streaming_file_import import (_account, _apply, _csv, _db, _file_lists, _identity_path, _row, _sid,  # noqa: F401
                                              _tmm, _tmm_row, _uri, library, requested)

SNAP = "20260913T225252Z"
SC_ACCOUNT = "made-up-soundcloud-account"
EPISODE = "spotify:episode:madeupepisode00000001"
LOCAL = "spotify:local:Made+Up:Album:Local+Song:301"
TABLES = ("collections", "memberships", "collection_consolidations", "collection_representation_bindings",
          "collection_position_dispositions", "collection_presentation_overrides", "collection_consolidation_events",
          "collection_relationships", "collection_relationship_events")


def _dump(value) -> str:   # the builder's own JSON (build_identity.dump)
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def _key(*parts) -> str:   # preview.key
    return hashlib.sha256(_dump(parts).encode()).hexdigest()


def _record(db, sid: str, title: str, kind: str = "track"):
    service = "soundcloud" if sid.startswith("soundcloud:") else "spotify"
    _store_observation(db, normalized_item({"id": sid, "service": service, "title": title, "artist": "Made Up", "kind": kind}),
                       {"source_item_id": sid, "service": service, "title": title, "availability": "unknown"})


def _spotify_list(db, account: str, index: int, name: str, entries, *, likes=False, dated=True) -> str:
    """A Spotify list of an Exportify archive as the builder stores it."""
    archive = _key("made-up-archive", account)
    cid = _key("spotify", account, archive, index, name)
    provenance = {"collection_id": cid, "service": "spotify", "account": account, "source_remote_id": None, "name": name,
                  "name_basis": "archive member label, not verified remote title", "archive_sha256": archive,
                  "member_index": index, "member_sha256": _key(name), "headers": ["Track URI", "Track Name", "Added At"],
                  "relationships": ["liked_tracks" if likes else "saved_playlist_ownership_unknown"], "is_likes": likes,
                  "track_count": len(entries), "observed_at": None}
    db.execute("INSERT INTO collections VALUES (?,?,?,?,?,?)",
               (cid, name, "spotify", "likes" if likes else "source_snapshot", len(entries), _dump(provenance)))
    for position, sid in enumerate(entries):
        added = f"2026-09-{position + 1:02d}T10:00:00Z" if dated else None
        db.execute("INSERT INTO memberships VALUES (?,?,?,?,?)", (cid, position, sid, added, _dump({
            "membership_id": _key(cid, position), "collection_id": cid, "position": position, "source_item_id": sid,
            "added_at": added, "added_by": None, "account": account, "is_likes": likes})))
    return cid


def _soundcloud_list(db, label: str, name: str, entries, provenance: dict, *, likes=False, date_key=None) -> str:
    cid = f"sc:{SNAP}:{label}"
    db.execute("INSERT INTO collections VALUES (?,?,?,?,?,?)", (cid, name, "soundcloud", "likes" if likes else "source_snapshot",
                                                                len(entries), _dump({"collection_id": cid, "service": "soundcloud",
                                                                                     "account": SC_ACCOUNT, "name": name,
                                                                                     "is_likes": likes, "track_count": len(entries),
                                                                                     **provenance})))
    for position, sid in enumerate(entries):
        added = f"2026-08-{position + 1:02d}T10:00:00Z" if date_key else None
        db.execute("INSERT INTO memberships VALUES (?,?,?,?,?)", (cid, position, sid, added, _dump({
            "membership_id": _key(cid, position), "collection_id": cid, "position": position, "source_item_id": sid,
            "added_at": added, "is_likes": likes, "account": SC_ACCOUNT,
            "raw_membership": {"position": position, "track_id": int(sid.rsplit(":", 1)[1]), **({date_key: added} if date_key else {})}})))
    return cid


def _september(tmp_path) -> dict:
    """The older lists, their lineage and their consolidation decisions."""
    ids: dict[str, str] = {}
    with canonical_library.connect(_identity_path(tmp_path)) as db:
        db.execute("BEGIN IMMEDIATE")
        for n in range(1, 31):
            _record(db, _uri(n), f"Song {n}")
        for n in range(1, 8):
            _record(db, _sid(n), f"Song {n}")
        _record(db, EPISODE, "Made Up Episode", "episode")
        _record(db, LOCAL, "Local Song", "local")
        two = "account2"
        ids["likes2"] = _spotify_list(db, two, 0, "liked.csv", [_uri(1), _uri(2)], likes=True)
        ids["night"] = _spotify_list(db, two, 1, "Night_Drive.csv", [_uri(3), _uri(4), _uri(3)])
        ids["rock"] = _spotify_list(db, two, 2, "Rock_Roll_Best_Of.csv", [_uri(5), _uri(6)])
        ids["chill_a"] = _spotify_list(db, two, 3, "Chill.csv", [_uri(7)])
        ids["chill_b"] = _spotify_list(db, two, 4, "Chill (1).csv", [_uri(8)])
        ids["warm"] = _spotify_list(db, two, 5, "Warm_Up (2).csv", [_uri(9), EPISODE, LOCAL])
        ids["old"] = _spotify_list(db, two, 6, "Old_Only.csv", [_uri(10)])
        ids["sunrise_a"] = _spotify_list(db, two, 7, "Sunrise.csv", [_uri(11), _uri(12)])
        ids["sunrise_b"] = _spotify_list(db, two, 8, "Sunrise (1).csv", [_uri(11), _uri(12)])
        ids["sunset2"] = _spotify_list(db, two, 9, "Sunset.csv", [_uri(13), _uri(14)])
        ids["edited2"] = _spotify_list(db, two, 10, "Edited.csv", [_uri(15), _uri(16)])
        ids["linked2"] = _spotify_list(db, two, 11, "Linked.csv", [_uri(2), _uri(18)])
        ids["undone2"] = _spotify_list(db, two, 12, "Undone.csv", [_uri(23), _uri(24)])
        # Exportify writes a trailing '?' as '_': the stand-in's name is stored stripped ('What'), the display form is not.
        ids["what_a"] = _spotify_list(db, two, 13, "What_.csv", [_uri(26), _uri(27)])
        ids["what_b"] = _spotify_list(db, two, 14, "What_ (1).csv", [_uri(26), _uri(27)])
        one = "account1"
        ids["likes1"] = _spotify_list(db, one, 0, "liked.csv", [_uri(1)], likes=True)
        ids["sunset1"] = _spotify_list(db, one, 1, "Sunset.csv", [_uri(13), _uri(14)])
        ids["edited1"] = _spotify_list(db, one, 2, "Edited.csv", [_uri(15), _uri(16)])
        ids["linked1"] = _spotify_list(db, one, 3, "Linked.csv", [_uri(2), _uri(18)])
        ids["undone1"] = _spotify_list(db, one, 4, "Undone.csv", [_uri(23), _uri(24)])
        ids["likes3"] = _spotify_list(db, "account3", 0, "Liked_Songs.csv", [_uri(19)], likes=True)
        ids["other3"] = _spotify_list(db, "account3", 1, "Other.csv", [_uri(20)])
        ids["sc_likes"] = _soundcloud_list(db, "likes", "SoundCloud Likes", [_sid(1), _sid(2)],
                                           {"relationships": ["liked_tracks"], "observed_at": SNAP}, likes=True, date_key="like_created_at")
        ids["sc_reposts"] = _soundcloud_list(db, "reposts", "reposts", [_sid(3)], {
            "relationships": ["reposts"], "observed_at": SNAP, "object_type": "activity_snapshot"}, date_key="reposted_at")
        ids["sc_set"] = _soundcloud_list(db, "900001", "Set Ideas", [_sid(4), _sid(5)], {
            "source_remote_id": "900001", "relationships": ["private"], "observed_at": "2026-09-13T22:52:52Z",
            "source_snapshot": {"playlist_id": "900001", "title": "Set Ideas", "track_count": 2, "system_playlist": False}})
        ids["sc_odd"] = _soundcloud_list(db, "made-up-shape-7", "Odd Shape", [_sid(6)], {
            "source_remote_id": "made-up-shape-7", "relationships": ["public"], "observed_at": "2026-09-13T22:52:52Z",
            "source_snapshot": {"playlist_id": "made-up-shape-7", "title": "Odd Shape", "track_count": 1}})
        collection_lineage.infer(db)

        def decide(*names):
            group = sorted(ids[n] for n in names)
            hashes = {c: collection_consolidation.fingerprint(db, c) for c in group}
            return collection_consolidation.apply_group(db, {"kind": "exact", "ids": group, "selected": group[0], "hashes": hashes}, "made-up")
        ids["w_sunrise"] = decide("sunrise_a", "sunrise_b")["created"][0]     # two lists of one account
        ids["w_what"] = decide("what_a", "what_b")["created"][0]              # a name that ends in '_'
        ids["w_sunset"] = decide("sunset1", "sunset2")["created"][0]          # one list of each of two accounts
        ids["w_edited"] = decide("edited1", "edited2")["created"][0]          # changed by hand below
        ids["w_linked"] = decide("linked1", "linked2")["created"][0]          # its fingerprint moves below
        undone = decide("undone1", "undone2")
        ids["w_undone"] = undone["created"][0]
        collection_consolidation.undo(db, decision_id=undone["id"])
        library_collections.append(db, ids["w_edited"], [_uri(17)])
        moved = collection_consolidation.fingerprint(db, ids["w_linked"])
        preview = manual_identity.comparison(db, "local:2", _uri(2))   # links a record the stand-in holds: its hash moves
        manual_identity.link(db, "local:2", _uri(2), preview["token"],
                             db.execute("SELECT recording_id FROM entities WHERE id='local:2'").fetchone()[0], mirror_legacy=False)
        assert collection_consolidation.fingerprint(db, ids["w_linked"]) != moved
    return ids


def _rows(tmp_path) -> dict[str, dict]:
    """Every row of the tables a continuing import must leave as they were, byte for byte (type and hex of each value)."""
    with _db(tmp_path) as db:
        out = {}
        for table in TABLES:
            columns = [r[1] for r in db.execute(f'PRAGMA table_info("{table}")')]
            values = ",".join(f"typeof(\"{c}\")||':'||hex(\"{c}\")" for c in columns)
            out[table] = {r[0]: tuple(r[1:]) for r in db.execute(f'SELECT rowid,{values} FROM "{table}"')}
        return out


def _ids(rows: dict) -> set[str]:
    """The list ids in a `_rows` dump (the first column, as type:hex)."""
    return {bytes.fromhex(value[0].split(":", 1)[1]).decode() for value in rows["collections"].values()}


def _counts(tmp_path) -> dict:
    with _db(tmp_path) as db:
        return {rid: {k: v[k] for k in ("collection_count", "source_collection_count", "collection_family_count",
                                        "raw_collection_occurrences", "active_collection_count")}
                for rid, v in library_completeness.index(db).items()}


def _continue(client, name, data, continues="", **fields):
    form = {"service": "spotify", "account_id": "", "new_label": "", "likes": "true", "lists": "true", "supersedes": "[]",
            "continues": continues, **{k: str(v).lower() if isinstance(v, bool) else v for k, v in fields.items()}}
    return client.post("/api/streaming/imports/check", files={"file": (name, data)}, data=form)


def _shown(client, **params) -> set[str]:
    response = client.get("/api/identity/collection-browser", params={"grouped": "false", **params})
    assert response.status_code == 200, response.text
    return {c["id"] for c in response.json()["items"]}


TMM_LISTS = [_tmm_row(1), _tmm_row(2), _tmm_row(21),
             *(_tmm_row(n, "Playlist", "Night Drive") for n in (3, 4, 3)),
             *(_tmm_row(n, "Playlist", "Rock & Roll: Best Of!") for n in (5, 6)),
             _tmm_row(7, "Playlist", "Chill"),
             *(_tmm_row(n, "Playlist", "Sunrise") for n in (11, 12)),
             *(_tmm_row(n, "Playlist", "Sunset") for n in (13, 14)),
             *(_tmm_row(n, "Playlist", "Edited") for n in (15, 16)),
             *(_tmm_row(n, "Playlist", "Linked") for n in (2, 18)),
             *(_tmm_row(n, "Playlist", "Undone") for n in (23, 24)),
             *(_tmm_row(n, "Playlist", "What?") for n in (26, 27)),
             _tmm_row(25, "Playlist", "Brand New")]


def test_a_continuing_import_leaves_every_older_row_byte_identical_and_shows_one_copy(library, tmp_path, requested):
    account = _account(library, "Τωρινός")
    ids = _september(tmp_path)
    before = _rows(tmp_path)
    assert all(before[table] for table in TABLES), [t for t in TABLES if not before[t]]   # every table holds rows to keep
    shown_before = _shown(library)
    counts_before = _counts(tmp_path)
    data = _tmm(TMM_LISTS)

    # The first check continues nothing; the older accounts come with their number and the likely one suggested.
    first = _continue(library, "tunemymusic.csv", data, account_id=account).json()
    older = {a["label"]: a for a in first["overlap"]["accounts"] if a["older"]}
    assert {label: (a["number"], a["suggested"]) for label, a in older.items()} == {
        "Παλιότερος λογαριασμός 1": (1, False), "Παλιότερος λογαριασμός 2": (2, True), "Παλιότερος λογαριασμός 3": (3, False)}
    assert first["continued"] is None and {l["action"] for l in first["lists"]} == {"create"}
    assert "account2" not in json.dumps(first)

    checked = _continue(library, "tunemymusic.csv", data, "2", account_id=account).json()
    actions = {l["name"]: l for l in checked["lists"]}
    assert {name: l["action"] for name, l in actions.items()} == {
        "Likes": "continue", "Night Drive": "continue", "Rock & Roll: Best Of!": "continue", "Chill": "continue",
        "Sunrise": "ask", "Sunset": "continue", "Edited": "continue", "Linked": "continue", "Undone": "continue",
        "What?": "ask", "Brand New": "create"}
    # Matched by name although the builder named its lists by archive member: '.csv', '_' and '(N)' fall away.
    assert actions["Rock & Roll: Best Of!"]["replaces"] == {"value": ids["rock"], "name": "Rock_Roll_Best_Of.csv",
                                                            "positions": 2, "date": "2026-09-02", "renamed": False}
    assert actions["Likes"]["replaces"]["renamed"] is False   # Likes match by kind: «liked.csv» is no other name
    # Two older lists under one name: the records decide where they can («Chill» holds the record of one of the two);
    # twins with the same records ask.
    assert actions["Chill"]["replaces"]["value"] == ids["chill_a"]
    assert sorted(o["name"] for o in actions["Sunrise"]["options"]) == ["Sunrise (1).csv", "Sunrise.csv"]
    assert actions["Sunrise"]["older"] is True and actions["Brand New"]["older"] is False   # the dialog words the question
    # The counts are those before the answers; the lists that still ask are counted apart.
    assert checked["continued"] == {"label": "Παλιότερος λογαριασμός 2", "fixed": False, "continued": 8, "created": 1,
                                    "asking": 2, "left": 3, "standins_hidden": 2, "standins_kept": 1}
    assert checked["older_likes"] is True   # an undated Likes file replaces the older Likes only with the yes
    answers = {str(actions["Sunrise"]["index"]): ids["sunrise_a"], str(actions["What?"]["index"]): ids["what_a"]}
    applied = _apply(library, checked, answers=answers, confirm_older=True)
    assert applied.status_code == 200, applied.text
    assert applied.json()["counts"]["lists_continue"] == 10 and applied.json()["counts"]["lists_create"] == 1

    # The invariant: every row that existed is byte-identical; only new lists and their entries were added.
    after = _rows(tmp_path)
    for table in TABLES:
        assert {rowid: after[table].get(rowid) for rowid in before[table]} == before[table], table
    new = set(_file_lists(tmp_path))
    with _db(tmp_path) as db:
        added = {r[0] for r in db.execute("SELECT id FROM collections")} - {ids[k] for k in ids} - {
            r[0] for r in db.execute("SELECT id FROM collections WHERE service='cratemind'")}
        assert added == new and len(new) == 11
        assert {r[0] for r in db.execute("SELECT DISTINCT collection_id FROM memberships")} - _ids(before) <= new
    for table in TABLES[2:]:
        assert after[table] == before[table], table   # an import writes no decision and no lineage
    lists = {v["name"]: v for v in _file_lists(tmp_path).values()}
    superseded = {name: v["provenance"].get("supersedes_collection_ids") for name, v in lists.items()}
    assert superseded == {"Likes": [ids["likes2"]], "Night Drive": [ids["night"]], "Rock & Roll: Best Of!": [ids["rock"]],
                          "Chill": [ids["chill_a"]], "Sunrise": [ids["sunrise_a"]], "Sunset": [ids["sunset2"]],
                          "Edited": [ids["edited2"]], "Linked": [ids["linked2"]], "Undone": [ids["undone2"]],
                          "What?": [ids["what_a"]], "Brand New": None}
    # What the undated file lacked comes from the older list: each record's date (the n-th time it appears there).
    assert lists["Night Drive"]["members"] == [(_uri(3), "2026-09-01T10:00:00Z"), (_uri(4), "2026-09-02T10:00:00Z"),
                                               (_uri(3), "2026-09-03T10:00:00Z")]
    assert lists["Likes"]["members"] == [(_uri(1), "2026-09-01T10:00:00Z"), (_uri(2), "2026-09-02T10:00:00Z"), (_uri(21), None)]
    assert lists["Likes"]["provenance"]["relationships"] == ["liked_tracks"]

    # Browsing: one copy. The old lists leave the view, and so does each unedited stand-in with its twin behind it.
    shown = _shown(library)
    gone = {ids[k] for k in ("likes2", "night", "rock", "chill_a", "sunrise_a", "sunset2", "edited2", "linked2", "undone2",
                             "what_a", "w_sunrise", "w_sunset", "w_linked", "w_what")}
    assert shown == (shown_before - gone) | new
    assert ids["w_edited"] in shown                                   # changed by hand: his own work stays
    assert {ids["sunrise_b"], ids["sunset1"], ids["linked1"], ids["what_b"]} & shown == set()   # through the history only
    assert {ids["chill_b"], ids["old"], ids["warm"], ids["undone1"], ids["likes1"]} <= shown
    everything = _shown(library, all_sources="true")
    assert everything >= {ids[k] for k in ids if not k.startswith("w_")} | new and not everything & {ids[k] for k in ids if k.startswith("w_")}

    # Family and list counts: the old list and the one that continues it count once. Records 21 and 25 were put in a
    # list by this file, so theirs changed content; beside the edited stand-in that stays, its new list shows too.
    counts_after = _counts(tmp_path)
    fresh, edited = _recordings(tmp_path, _uri(21), _uri(25)), _recordings(tmp_path, _uri(15), _uri(16))
    for rid, value in counts_before.items():
        if rid not in fresh:
            assert counts_after[rid] == {**value, "active_collection_count": value["active_collection_count"] + (rid in edited)}, rid

    # The old list keeps opening as it did, and says what continues it.
    detail = library.get("/api/identity/collection", params={"id": ids["night"]}).json()
    assert detail["id"] == ids["night"] and detail["superseded_by"] == [lists["Night Drive"]["id"]]
    history = library.get("/api/identity/collections/history", params={"id": ids["night"]}).json()
    assert history["superseded_by"] == [lists["Night Drive"]["id"]]
    # An absorbed old list, its twin and the stand-in itself still open the stand-in, which left the view with them:
    # its detail and its sources say what continues it. A stand-in he changed by hand stays his own, with no line.
    for opened in (ids["sunset2"], ids["sunset1"], ids["w_sunset"]):
        detail = library.get("/api/identity/collection", params={"id": opened}).json()
        assert detail["id"] == ids["w_sunset"] and detail["superseded_by"] == [lists["Sunset"]["id"]], opened
    history = library.get("/api/identity/collections/history", params={"id": ids["w_sunset"]}).json()
    assert history["superseded_by"] == [lists["Sunset"]["id"]]
    detail = library.get("/api/identity/collection", params={"id": ids["edited2"]}).json()
    assert detail["id"] == ids["w_edited"] and detail["superseded_by"] == []

    # «Ανάκτηση ελλείψεων» of a list out of the view still finds its tracks: an old list, and a stand-in that left with it.
    def recovery(cid):
        response = library.get("/api/identity/completeness", params={"collection": cid, "scope": "all"})
        assert response.status_code == 200, response.text
        return {v["recording_id"] for v in response.json()["items"]}
    assert recovery(ids["night"]) == _recordings(tmp_path, _uri(3), _uri(4))
    for cid in (ids["sunset2"], ids["w_sunset"], lists["Sunset"]["id"]):
        assert recovery(cid) == _recordings(tmp_path, _uri(13), _uri(14)), cid

    # The same file again: all unchanged, the continued account fixed, no question.
    again = _continue(library, "tunemymusic.csv", data, account_id=account).json()
    assert {l["action"] for l in again["lists"]} == {"unchanged"} and again["older_likes"] is False
    assert again["continued"]["fixed"] is True and again["continued"]["label"] == "Παλιότερος λογαριασμός 2"
    assert "account2" not in json.dumps(again)


def _recordings(tmp_path, *sids) -> set[str]:
    with _db(tmp_path) as db:
        return {db.execute("SELECT recording_id FROM entities WHERE id=?", (sid,)).fetchone()[0] for sid in sids}


def test_an_exportify_archive_continues_by_member_name_and_keeps_episodes(library, tmp_path, requested):
    ids = _september(tmp_path)
    archive = io.BytesIO()
    with zipfile.ZipFile(archive, "w") as z:
        z.writestr("liked.csv", _csv([_row(1, "2026-12-01T10:00:00Z"), _row(2, "2026-12-02T10:00:00Z")]))
        z.writestr("Night_Drive (1).csv", _csv([_row(3, ""), _row(4, ""), _row(3, "")]))
        z.writestr("Warm_Up.csv", _csv([_row(9), [EPISODE, "Made Up Episode", "", "", "", "2026-12-03T10:00:00Z", ""],
                                        [LOCAL, "Local Song", "", "", "", "", ""]]))
    checked = _continue(library, "export.zip", archive.getvalue(), "2", new_label="Τωρινός").json()
    assert [(l["name"], l["action"]) for l in checked["lists"]] == [
        ("Likes", "continue"), ("Night Drive", "continue"), ("Warm Up", "continue")]
    assert checked["older_likes"] is False   # newer and dated: no yes needed
    assert _apply(library, checked).status_code == 200
    lists = {v["name"]: v for v in _file_lists(tmp_path).values()}
    # The episode stays a list entry, the local file does not: it stays in the older list, as history.
    assert [m[0] for m in lists["Warm Up"]["members"]] == [_uri(9), EPISODE]
    assert lists["Warm Up"]["provenance"]["supersedes_collection_ids"] == [ids["warm"]]
    assert lists["Night Drive"]["members"][2] == (_uri(3), "2026-09-03T10:00:00Z")   # an empty date takes the older one
    assert lists["Likes"]["members"][0] == (_uri(1), "2026-12-01T10:00:00Z")          # a date from the file wins


def _soundcloud_json(**parts) -> bytes:
    return json.dumps({"format": "cratemind-soundcloud-export", "version": 1, **parts}).encode()


def test_soundcloud_continues_by_playlist_id_by_name_and_by_kind(library, tmp_path, requested):
    ids = _september(tmp_path)
    track = lambda n: {"id": 100000 + n, "title": f"Song {n}"}  # noqa: E731
    data = _soundcloud_json(likes=[{"liked_at": "2026-12-01T00:00:00Z", "track": track(1)}],
                            reposts=[{"reposted_at": "2026-12-01T00:00:00Z", "track": track(3)}],
                            playlists=[{"id": 900001, "title": "Set Ideas, renamed", "sharing": "public", "tracks": [track(4), track(5)]},
                                       {"id": 7, "title": "Odd Shape", "tracks": [track(6)]}])
    checked = _continue(library, "export.json", data, "1", service="soundcloud", new_label="SC").json()
    assert {l["name"]: (l["action"], l["replaces"]["value"]) for l in checked["lists"]} == {
        "Likes": ("continue", ids["sc_likes"]), "Αναδημοσιεύσεις": ("continue", ids["sc_reposts"]),
        "Set Ideas, renamed": ("continue", ids["sc_set"]),   # by its id, whatever its name now
        "Odd Shape": ("continue", ids["sc_odd"])}            # an id of another shape: by name
    # Found by its id under another name: the dialog shows the older name beside the new one.
    assert {l["name"]: l["replaces"]["renamed"] for l in checked["lists"]} == {
        "Likes": False, "Αναδημοσιεύσεις": False, "Set Ideas, renamed": True, "Odd Shape": False}
    assert _apply(library, checked).status_code == 200
    lists = {v["name"]: v["provenance"] for v in _file_lists(tmp_path).values()}
    assert lists["Odd Shape"]["source_remote_id"] == "7" and lists["Αναδημοσιεύσεις"]["kind"] == "reposts"


def test_a_tunemymusic_file_carries_the_older_lists_id_owner_word_and_dates(library, tmp_path, requested):
    ids = _september(tmp_path)
    rows = [_tmm_row(1, service="soundcloud"), _tmm_row(2, service="soundcloud"), _tmm_row(4, "Playlist", "Set Ideas", "soundcloud"),
            _tmm_row(5, "Playlist", "Set Ideas", "soundcloud"), _tmm_row(6, "Playlist", "Odd Shape", "soundcloud")]
    checked = _continue(library, "tunemymusic.csv", _tmm(rows, "soundcloud"), "1", service="soundcloud", new_label="SC").json()
    assert [l["action"] for l in checked["lists"]] == ["continue", "continue", "continue"]
    assert _apply(library, checked, confirm_older=True).status_code == 200
    lists = {v["name"]: v for v in _file_lists(tmp_path).values()}
    assert lists["Set Ideas"]["provenance"]["source_remote_id"] == "900001"   # the SoundCloud number carries over
    assert lists["Set Ideas"]["provenance"]["relationships"] == ["private"]   # the file cannot say whose list it is
    assert "source_remote_id" not in lists["Odd Shape"]["provenance"]        # an id of another shape does not
    assert lists["Likes"]["members"] == [(_sid(1), "2026-08-01T10:00:00Z"), (_sid(2), "2026-08-02T10:00:00Z")]
    assert lists["Set Ideas"]["provenance"]["supersedes_collection_ids"] == [ids["sc_set"]]


def test_an_older_account_is_continued_by_one_account_only(library, tmp_path, requested):
    _september(tmp_path)
    data = _tmm([_tmm_row(1), _tmm_row(3, "Playlist", "Night Drive")])
    first = _account(library, "Τωρινός")
    second = _account(library, "Άλλος")
    unknown = _continue(library, "tunemymusic.csv", data, "9", account_id=first)
    assert unknown.status_code == 404 and unknown.json() == {"detail": imports.MESSAGES["unknown_older"][1], "code": "unknown_older"}
    assert _continue(library, "tunemymusic.csv", data, "²", account_id=first).json()["code"] == "unknown_older"   # int() refuses it
    older = lambda: {a["number"]: a for a in _continue(library, "tunemymusic.csv", data, account_id=second).json()["overlap"]["accounts"] if a["older"]}  # noqa: E731
    assert (older()[2]["suggested"], older()[2]["taken"]) == (True, False)
    # The first account continues account 2 with a file that leaves its Likes and «Night Drive» as they were.
    checked = _continue(library, "tunemymusic.csv", _tmm([_tmm_row(10, "Playlist", "Old Only")]), "2", account_id=first).json()
    assert _apply(library, checked).status_code == 200
    # Account 2 still holds the whole file, but it is taken: not suggested, and the dialog leaves it out.
    assert (older()[2]["held"], older()[2]["suggested"], older()[2]["taken"]) == (2, False, True)
    taken = _continue(library, "tunemymusic.csv", data, "2", account_id=second)
    assert taken.status_code == 409 and taken.json()["code"] == "older_taken"
    assert _continue(library, "tunemymusic.csv", data, "2", new_label="Τρίτος").json()["code"] == "older_taken"
    other = _continue(library, "tunemymusic.csv", data, "1", account_id=first)
    assert other.status_code == 409 and other.json() == {"detail": imports.MESSAGES["older_other"][1], "code": "older_other"}
    assert taken.json()["detail"] == imports.MESSAGES["older_taken"][1]


def test_the_suggested_older_account_goes_by_playlists_not_by_shared_records(library, tmp_path, requested):
    """Accounts 1 and 2 hold twin playlists, so both hold every record of this file; account 1 is the one it covers."""
    _september(tmp_path)
    data = _tmm([_tmm_row(1), *(_tmm_row(n, "Playlist", name) for name, pair in (
        ("Sunset", (13, 14)), ("Edited", (15, 16)), ("Linked", (2, 18)), ("Undone", (23, 24))) for n in pair)])
    overlap = _continue(library, "tunemymusic.csv", data, new_label="Τωρινός").json()["overlap"]
    older = {a["number"]: a for a in overlap["accounts"] if a["older"]}
    assert overlap["lists"] == 4 and older[1]["held"] == older[2]["held"] == overlap["total"]
    assert {n: (a["matched"], a["suggested"]) for n, a in older.items()} == {1: (4, True), 2: (4, False), 3: (0, False)}
    # A file that names one more of account 2's playlists belongs to account 2.
    more = _tmm([*(_tmm_row(n, "Playlist", "Sunset") for n in (13, 14)), _tmm_row(10, "Playlist", "Old Only")])
    older = {a["number"]: a for a in _continue(library, "tunemymusic.csv", more, new_label="Τωρινός").json()["overlap"]["accounts"] if a["older"]}
    assert {n: (a["matched"], a["suggested"]) for n, a in older.items()} == {1: (1, False), 2: (2, True), 3: (0, False)}


def test_a_superseded_list_is_not_offered_again_nor_counted_in_the_overlap(library, tmp_path, requested):
    ids = _september(tmp_path)
    account = _account(library, "Τωρινός")
    data = _tmm([_tmm_row(1), _tmm_row(2), *(_tmm_row(n, "Playlist", "Night Drive") for n in (3, 4, 3))])
    snapshots = lambda: {s["id"] for s in library.get("/api/streaming/likes-snapshots", params={"service": "spotify"}).json()["items"]}  # noqa: E731
    assert ids["likes2"] in snapshots()
    before = _continue(library, "tunemymusic.csv", data, account_id=account).json()["overlap"]
    checked = _continue(library, "tunemymusic.csv", data, "2", account_id=account).json()
    assert _apply(library, checked, confirm_older=True).status_code == 200
    assert ids["likes2"] not in snapshots() and ids["likes1"] in snapshots()
    after = _continue(library, "tunemymusic.csv", data, account_id=account).json()["overlap"]
    held = lambda overlap: {a["label"]: a["held"] for a in overlap["accounts"]}  # noqa: E731
    assert held(before)["Παλιότερος λογαριασμός 2"] == 4 and held(before)["Τωρινός"] == 0
    # The continuing account holds the file now; account 2 keeps only what its unsuperseded lists hold (record 2 in Linked).
    assert held(after)["Τωρινός"] == 4 and held(after)["Παλιότερος λογαριασμός 2"] == 1
    named = library.post("/api/streaming/imports/check", files={"file": ("liked.csv", _csv([_row(1)]))}, data={
        "service": "spotify", "new_label": "Άλλος", "likes": "true", "lists": "true", "supersedes": json.dumps([ids["likes2"]])})
    assert named.json()["code"] == "bad_snapshot"
    # Another older account's Likes chosen under «Συνεχίζει τα παλιότερα στοιχεία;» stop counting as Likes and nothing
    # more: the account still continues account 2 alone.
    ticked = _continue(library, "tunemymusic.csv", data, account_id=account, supersedes=json.dumps([ids["likes1"]])).json()
    assert ticked["continued"]["label"] == "Παλιότερος λογαριασμός 2"
    assert _apply(library, ticked, confirm_older=True).status_code == 200
    assert ids["likes1"] not in snapshots()
    assert _continue(library, "tunemymusic.csv", data, account_id=account).json()["continued"]["label"] == "Παλιότερος λογαριασμός 2"


def test_the_preview_digest_holds_the_continuation_and_a_stale_preview_is_refused(library, tmp_path, requested):
    _september(tmp_path)
    account = _account(library, "Τωρινός")
    data = _tmm([_tmm_row(3, "Playlist", "Night Drive"), _tmm_row(4, "Playlist", "Night Drive"), _tmm_row(3, "Playlist", "Night Drive")])
    plain = _continue(library, "tunemymusic.csv", data, account_id=account, likes=False).json()
    continuing = _continue(library, "tunemymusic.csv", data, "2", account_id=account, likes=False).json()
    assert imports._previews[plain["preview_id"]]["digest"] != imports._previews[continuing["preview_id"]]["digest"]
    # Another import continues the same older list in between: the first preview no longer describes the library.
    assert _apply(library, _continue(library, "tunemymusic.csv", data, "2", account_id=account, likes=False).json()).status_code == 200
    stale = _apply(library, continuing)
    assert stale.status_code == 409 and stale.json()["code"] == "stale"
