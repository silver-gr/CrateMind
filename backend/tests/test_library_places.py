"""«Πού το έχω» (`/where`, plan 2026-12-21, slice 3d): one row per recording and one mark per place.

Every library here is made up under tmp_path, in the identity library's own schema, with made-up names and ids. Each
expectation is written out by hand as recording ids, marks and counts; none is computed by `library_places`. Marks are
written short: «F» a file, «F!» a file with the stored missing flag, «S» a service check, «S♥» one with a Like, and
`("?", service record, file record)` a question mark with the stored proposal it opens.
"""
from __future__ import annotations

import json
import os
import pathlib
import sqlite3
from contextlib import closing

import pytest

from app.services import collection_consolidation, collection_lineage, identity_library, library_places
from app.services.identity_schema import SCHEMA
from app.services.schema_contract import initialize_known_identity_schema
from tests.test_identity_activation import _launch, _tracks
from tests.test_streaming_file_import import (_account, _csv, _import, _identity_path, _row, _uri,  # noqa: F401
                                              library, requested)

SPOTIFY = "https://open.spotify.com/track/"


def _new(tmp_path, name="identity.sqlite"):
    path = tmp_path / name
    db = sqlite3.connect(path)
    db.row_factory = sqlite3.Row
    db.executescript(SCHEMA)
    initialize_known_identity_schema(db)
    return path, db


def _rec(db, rid, title="Song", artist="Artist", state="derived"):
    """A recording; `state=None` leaves it without a canonical row."""
    db.execute("INSERT INTO recordings VALUES (?,?,?)", (rid, title, "PROVISIONAL"))
    if state:
        db.execute("INSERT INTO canonical_recordings VALUES (?,?,?,'','',?,'{}','{}','now')", (rid, title, artist, state))


def _ent(db, sid, rid, title="Song", artist="Artist", *, service=None, meta=None, link=None, track=None):
    service = service or sid.split(":")[0]
    if service == "local" and track is None and sid.split(":")[1].isdigit():
        track = int(sid.split(":")[1])
    db.execute("INSERT INTO entities VALUES (?,?,?,?,?,?,?,?,?,?,?)",
               (sid, service, title, artist, 300000, track, link, rid, "NO_CANDIDATE", json.dumps(meta or {}), "{}"))


def _list(db, cid, service, entries, kind="source_snapshot", provenance=None):
    db.execute("INSERT INTO collections VALUES (?,?,?,?,?,?)", (cid, cid, service, kind, len(entries), json.dumps(provenance or {})))
    for position, sid in enumerate(entries):
        db.execute("INSERT INTO memberships VALUES (?,?,?,?,?)", (cid, position, sid, None, "{}"))


def _file_list(db, cid, service, entries, supersedes, kind="source_snapshot"):
    """A list a file import wrote, superseding older ones."""
    _list(db, cid, service, entries, kind, {"route": "file-import", "service": service, "supersedes_collection_ids": supersedes})


def _pair(db, a, b, cls="PROBABLE", score=70.0, **evidence):
    db.execute("INSERT INTO candidates VALUES (?,?,?,?,?,?)",
               (a, b, "local:spotify", score, cls, json.dumps({"conflicts": [], **evidence})))


def _read(path, **args):
    with identity_library.connect(path) as db:
        return library_places.places(db, **args)


def _short(place):
    if place is None:
        return None
    if place["mark"] == "maybe":
        return ("?", place["id"], place["candidate"])
    if "missing" in place:
        return "F!" if place["missing"] else "F"
    return "S♥" if place["liked"] else "S"


def _marks(result):
    return {item["recording_id"]: {k: _short(v) for k, v in item["places"].items() if v} for item in result["items"]}


def _every(path, **args):
    """Every page of a filter, in order."""
    items, offset = [], 0
    while True:
        page = _read(path, offset=offset, **args)
        items += page["items"]
        offset += page["limit"]
        if offset >= page["total"]:
            return items


# ---------------------------------------------------------------- the main library: files, records, lists, placeholders

def _main(tmp_path):
    path, db = _new(tmp_path)
    # Files.
    _rec(db, "r:cur", "Alpha", "Ann"); _ent(db, "local:1", "r:cur", "Alpha", "Ann", meta={"catalog_current": True})
    _rec(db, "r:legacy", "Bravo"); _ent(db, "local:2", "r:legacy", "Bravo")                         # legacy pointer
    _rec(db, "r:notcur", "Charlie"); _ent(db, "local:3", "r:notcur", meta={"catalog_current": False})
    _rec(db, "r:redirect", "Delta"); _ent(db, "local:old", "r:redirect", track=4)                     # another track's id
    _rec(db, "r:retired", "Echo"); _ent(db, "local:5", "r:retired", meta={"asset_lifecycle": {"state": "retired"}})
    _rec(db, "r:sibling", "Foxtrot")
    _ent(db, "local:6", "r:sibling", meta={"asset_lifecycle": {"state": "retired"}}); _ent(db, "local:7", "r:sibling")
    _rec(db, "r:missing", "Golf"); _ent(db, "local:8", "r:missing", meta={"missing": True})
    _rec(db, "r:superfile", "Hotel"); _ent(db, "local:9", "r:superfile"); _ent(db, "spotify:track:t7", "r:superfile")
    _rec(db, "r:blankfile", "India"); _ent(db, "local:10", "r:blankfile"); _ent(db, "spotify:track:blank3", "r:blankfile", "", "")
    # Service records.
    _rec(db, "r:track", "Juliet"); _ent(db, "spotify:track:t1", "r:track", link=SPOTIFY + "t1")
    _rec(db, "r:episode", "Kilo"); _ent(db, "spotify:episode:e1", "r:episode", "Kilo")
    _rec(db, "r:splocal", "Lima"); _ent(db, "spotify:local:Made+Up:Lima:301", "r:splocal", "Lima")
    _rec(db, "r:unknown", "Mike"); _ent(db, "unknown:sc1", "r:unknown", "Mike", service="soundcloud")
    _rec(db, "r:two", "November")
    _ent(db, "spotify:track:t2a", "r:two", link=SPOTIFY + "t2a")
    _ent(db, "spotify:track:t2b", "r:two", link="http://open.spotify.com/track/t2b")                 # liked, not https
    _rec(db, "r:three", "Oscar")
    _ent(db, "spotify:track:t3a", "r:three", link=SPOTIFY + "t3a"); _ent(db, "spotify:track:t3b", "r:three", link=SPOTIFY + "t3b")
    _rec(db, "r:video", "Papa"); _ent(db, "youtube:video:v1", "r:video", link="https://music.youtube.com/watch?v=v1")
    _rec(db, "r:absorbed", "Quebec"); _ent(db, "spotify:track:t8", "r:absorbed")
    _rec(db, "r:twin", "Romeo"); _ent(db, "spotify:track:t9", "r:twin")
    _rec(db, "r:repost", "Sierra"); _ent(db, "soundcloud:tracks:11", "r:repost")
    _rec(db, "r:oldlike", "Tango"); _ent(db, "spotify:track:t10", "r:oldlike")
    _rec(db, "r:bt", "Uniform"); _ent(db, "spotify:track:blank2", "r:bt", "", ""); _ent(db, "soundcloud:tracks:12", "r:bt", "Uniform")
    # Outside every counting list.
    _rec(db, "r:gone", "Victor"); _ent(db, "spotify:track:t4", "r:gone")
    _rec(db, "r:dropped", "Whiskey"); _ent(db, "spotify:track:t5", "r:dropped")
    _rec(db, "r:copy", "Xray"); _ent(db, "spotify:track:t6", "r:copy")
    _rec(db, "r:cross", "Yankee"); _ent(db, "soundcloud:tracks:13", "r:cross")
    # Placeholders: ID-only references.
    _rec(db, "r:ph", "", "", "review"); _ent(db, "spotify:track:blank", "r:ph", "", ""); _ent(db, "spotify:track:blank4", "r:ph", "", "")
    _rec(db, "r:ph2", "", "", "review"); _ent(db, "soundcloud:tracks:14", "r:ph2", "", "")
    # Lists.
    _list(db, "sp-list", "spotify", ["spotify:track:blank3", "spotify:track:t1", "spotify:episode:e1", "spotify:local:Made+Up:Lima:301",
                                     "spotify:track:t2a", "spotify:track:t3a", "spotify:track:t10", "spotify:track:blank2",
                                     "spotify:track:blank4"])
    _list(db, "sp-likes", "spotify", ["spotify:track:t2b", "spotify:track:t3b", "spotify:track:blank", "soundcloud:tracks:13"], "likes")
    _list(db, "sp-old", "spotify", ["spotify:track:t7", "spotify:track:t4"])
    _file_list(db, "sp-new", "spotify", [], ["sp-old"])                                                # rewritten without them
    _list(db, "sp-oldlikes", "spotify", ["spotify:track:t10"], "likes")
    _file_list(db, "sp-newlikes", "spotify", [], ["sp-oldlikes"], "likes")
    _list(db, "sp-abs", "spotify", ["spotify:track:t8"]); _list(db, "sp-abs2", "spotify", ["spotify:track:t8"])
    _list(db, "sp-twinA", "spotify", ["spotify:track:t9"]); _list(db, "sp-twinB", "spotify", ["spotify:track:t9"])
    _file_list(db, "sp-new2", "spotify", [], ["sp-twinA"])
    _list(db, "cm-copy", "cratemind", ["spotify:track:t6"], "native")
    _list(db, "sc-likes", "soundcloud", ["unknown:sc1", "soundcloud:tracks:12", "soundcloud:tracks:14"], "likes")
    _list(db, "sc-reposts", "soundcloud", ["soundcloud:tracks:11"], provenance={"relationships": ["reposts"]})
    _list(db, "yt-likes", "youtube", ["youtube:video:v1"], "likes")
    # Proposals: a likely pair, and one whose service end is a placeholder.
    _pair(db, "local:1", "spotify:track:t1")
    _pair(db, "local:1", "spotify:track:blank", score=90.0)
    # Consolidation: two twins absorbed by a stand-in nothing supersedes, and two whose stand-in left the view.
    collection_lineage.infer(db)
    stand_ins = {}
    for first, second in (("sp-abs", "sp-abs2"), ("sp-twinA", "sp-twinB")):
        hashes = {c: collection_consolidation.fingerprint(db, c) for c in (first, second)}
        made = collection_consolidation.apply_group(db, {"kind": "exact", "ids": [first, second], "selected": first,
                                                         "hashes": hashes}, "made-up")
        stand_ins[first] = made["created"][0]
    db.commit()
    gone = collection_consolidation.continued(db, collection_consolidation.projection(db))
    assert gone["hidden"] == {stand_ins["sp-twinA"]} and stand_ins["sp-abs"] not in gone["hidden"]   # the scenario is real
    db.close()
    return path


MAIN = {
    "r:cur": {"local": "F", "spotify": ("?", "spotify:track:t1", "local:1")},
    "r:legacy": {"local": "F"},
    "r:sibling": {"local": "F"},
    "r:missing": {"local": "F!"},
    "r:superfile": {"local": "F"},
    "r:blankfile": {"local": "F", "spotify": "S"},
    "r:track": {"local": ("?", "spotify:track:t1", "local:1"), "spotify": "S"},
    "r:two": {"spotify": "S♥"},
    "r:three": {"spotify": "S♥"},
    "r:video": {"youtube": "S♥"},
    "r:absorbed": {"spotify": "S"},
    "r:twin": {"spotify": "S"},
    "r:repost": {"soundcloud": "S"},
    "r:oldlike": {"spotify": "S"},
    "r:bt": {"spotify": "S", "soundcloud": "S♥"},
}


def test_rows_marks_counts_and_the_plain_line(tmp_path):
    path = _main(tmp_path)
    result = _read(path)
    assert _marks(result) == MAIN
    assert result["places"] == ["local", "spotify", "soundcloud", "youtube"]
    assert result["counts"] == {"all": 15, "service": 9, "file": 5, "both": 1}
    assert result["total"] == 15 and result["maybe"] == 2
    assert result["placeholders"] == 2   # r:ph (two blank records, counted once) and r:ph2
    assert result["outside"] == 4        # r:gone, r:dropped, r:copy, r:cross
    for chosen, ids in (("service", {"r:track", "r:two", "r:three", "r:video", "r:absorbed", "r:twin", "r:repost", "r:oldlike", "r:bt"}),
                        ("file", {"r:cur", "r:legacy", "r:sibling", "r:missing", "r:superfile"}),
                        ("both", {"r:blankfile"})):
        page = _read(path, filter=chosen)
        assert {i["recording_id"] for i in page["items"]} == ids and page["counts"] == result["counts"]
    assert _read(path, filter="file")["maybe"] == 1 and _read(path, filter="service")["maybe"] == 1
    assert _read(path, filter="both")["maybe"] == 0


def test_the_record_a_row_opens_and_each_services_link(tmp_path):
    items = {i["recording_id"]: i for i in _read(_main(tmp_path))["items"]}
    assert {rid: i["entity_id"] for rid, i in items.items()} == {
        "r:cur": "local:1", "r:legacy": "local:2", "r:sibling": "local:7", "r:missing": "local:8", "r:superfile": "local:9",
        "r:blankfile": "local:10", "r:track": "spotify:track:t1", "r:two": "spotify:track:t2a", "r:three": "spotify:track:t3a",
        "r:video": "youtube:video:v1", "r:absorbed": "spotify:track:t8", "r:twin": "spotify:track:t9",
        "r:repost": "soundcloud:tracks:11", "r:oldlike": "spotify:track:t10", "r:bt": "spotify:track:blank2"}
    link = lambda rid, service: items[rid]["places"][service]["link"]   # noqa: E731
    assert link("r:track", "spotify") == SPOTIFY + "t1"
    assert link("r:two", "spotify") == SPOTIFY + "t2a"         # the liked record's link is not https, so the other's
    assert link("r:three", "spotify") == SPOTIFY + "t3b"       # both valid: the liked one first
    assert link("r:video", "youtube") == "https://music.youtube.com/watch?v=v1"
    assert link("r:absorbed", "spotify") is None and link("r:bt", "soundcloud") is None
    # A heart never comes from a superseded Likes list, nor from another service's Likes.
    assert items["r:oldlike"]["places"]["spotify"] == {"mark": "check", "liked": False, "link": None}
    assert items["r:bt"]["places"]["spotify"]["liked"] is False


def test_the_missing_tooltip_needs_every_current_file_flagged(tmp_path):
    path, db = _new(tmp_path)
    # local:10 sorts before local:9 as text: the flagged copy comes first, and a present copy stands beside it.
    _rec(db, "r:one", "One"); _ent(db, "local:10", "r:one", meta={"missing": True}); _ent(db, "local:9", "r:one")
    _rec(db, "r:all", "All"); _ent(db, "local:20", "r:all", meta={"missing": True}); _ent(db, "local:21", "r:all", meta={"missing": True})
    db.commit()
    assert _marks(_read(path)) == {"r:one": {"local": "F"}, "r:all": {"local": "F!"}}
    db.close()


def test_only_likes(tmp_path):
    path = _main(tmp_path)
    result = _read(path, likes=True)
    assert {i["recording_id"] for i in result["items"]} == {"r:two", "r:three", "r:video", "r:bt"}
    assert result["counts"] == {"all": 4, "service": 4, "file": 0, "both": 0}
    # «Μόνο αρχείο» is off while «Μόνο Likes» is on: asked together, the page answers «Όλα».
    both = _read(path, likes=True, filter="file")
    assert both["filter"] == "all" and both["total"] == 4


def test_a_service_without_lists_counts_every_record_until_its_first_list(tmp_path):
    path, db = _new(tmp_path)
    _rec(db, "r:a", "A"); _ent(db, "spotify:track:a", "r:a")
    _rec(db, "r:b", "B"); _ent(db, "soundcloud:tracks:1", "r:b")
    _rec(db, "r:y", "Y"); _ent(db, "youtube:video:y", "r:y")
    _list(db, "yt-old", "youtube", ["youtube:video:y"]); _file_list(db, "yt-new", "youtube", [], ["yt-old"])
    db.commit()
    first = _read(path)
    assert _marks(first) == {"r:a": {"spotify": "S"}, "r:b": {"soundcloud": "S"}}
    assert first["places"] == ["local", "spotify", "soundcloud"] and first["outside"] == 1   # no YouTube check: no column
    _rec(db, "r:z", "Z"); _ent(db, "spotify:track:z", "r:z"); _list(db, "sp-first", "spotify", ["spotify:track:z"])
    db.commit()
    after = _read(path)
    assert _marks(after) == {"r:b": {"soundcloud": "S"}, "r:z": {"spotify": "S"}}
    assert after["outside"] == 2   # r:a and r:y
    db.close()


# ---------------------------------------------------------------- question marks

def _ladder(tmp_path, name="identity.sqlite"):
    path, db = _new(tmp_path, name)
    _rec(db, "r:f"); _ent(db, "local:1", "r:f")
    _rec(db, "r:s"); _ent(db, "spotify:track:p", "r:s")
    _list(db, "sp-list", "spotify", ["spotify:track:p"])
    _pair(db, "local:1", "spotify:track:p")
    return path, db


PROPOSED = {"r:f": {"local": "F", "spotify": ("?", "spotify:track:p", "local:1")},
            "r:s": {"local": ("?", "spotify:track:p", "local:1"), "spotify": "S"}}
PLAIN = {"r:f": {"local": "F"}, "r:s": {"spotify": "S"}}

GUARDS = {
    "rejection": "INSERT INTO canonical_blocks VALUES ('spotify:track:p','local:1','human_rejection')",
    "undone link": "INSERT INTO identity_acceptances VALUES ('local:1','spotify:track:p','x',90,'m','{}','now','human','later')",
    "undone link, the other orientation":
        "INSERT INTO identity_acceptances VALUES ('spotify:track:p','local:1','x',90,'m','{}','now','human','later')",
    "a hard block opposite a soft one": "INSERT INTO canonical_blocks VALUES ('local:1','spotify:track:p','insufficient_independent_evidence'),"
                                        "('spotify:track:p','local:1','historical_rejection')",
    "conflict evidence": "UPDATE candidates SET evidence_json='{\"conflicts\":[\"artist_conflict\"]}'",
    "an AMBIGUOUS pair": "UPDATE candidates SET class='AMBIGUOUS'",
    "a CONFLICT pair": "UPDATE candidates SET class='CONFLICT'",
}


@pytest.mark.parametrize("guard", GUARDS)
def test_each_guard_alone_removes_the_question_mark(tmp_path, guard):
    path, db = _ladder(tmp_path)
    db.commit()
    assert _marks(_read(path)) == PROPOSED
    db.executescript(GUARDS[guard])
    db.commit()
    assert _marks(_read(path)) == PLAIN
    assert db.execute("SELECT count(*) FROM candidates").fetchone()[0] == 1   # the pair is still stored
    db.close()


QUALIFIES = {
    "a soft block": "INSERT INTO canonical_blocks VALUES ('local:1','spotify:track:p','insufficient_independent_evidence')",
    "the other soft block, the other orientation":
        "INSERT INTO canonical_blocks VALUES ('spotify:track:p','local:1','hard_guard_or_near_tie')",
    "the pair stored the other way": "UPDATE candidates SET left_id='spotify:track:p',right_id='local:1'",
    "a near tie": "UPDATE candidates SET evidence_json='{\"conflicts\":[],\"near_tie_review\":true}'",
    "HIGH_CONFIDENCE": "UPDATE candidates SET class='HIGH_CONFIDENCE'",
    "a stored ACCEPTED class never committed": "UPDATE candidates SET class='ACCEPTED'",
}


@pytest.mark.parametrize("change", QUALIFIES)
def test_what_keeps_the_question_mark(tmp_path, change):
    path, db = _ladder(tmp_path)
    db.executescript(QUALIFIES[change])
    db.commit()
    assert _marks(_read(path)) == PROPOSED
    db.close()


def test_a_stale_file_end_and_a_service_end_outside_the_lists_propose_nothing(tmp_path):
    path, db = _ladder(tmp_path, "stale.sqlite")
    db.execute("UPDATE entities SET metadata_json='{\"catalog_current\": false}' WHERE id='local:1'")
    _ent(db, "local:2", "r:f")
    db.commit()
    assert _marks(_read(path)) == {"r:f": {"local": "F"}, "r:s": {"spotify": "S"}}
    db.close()
    path, db = _ladder(tmp_path, "outside.sqlite")
    db.execute("DELETE FROM memberships")
    _list(db, "sp-old", "spotify", ["spotify:track:p"]); _file_list(db, "sp-new", "spotify", [], ["sp-old"])
    db.commit()
    result = _read(path)
    assert _marks(result) == {"r:f": {"local": "F"}} and result["outside"] == 1
    db.close()


def test_a_link_is_a_check_and_never_a_question_mark(tmp_path):
    path, db = _ladder(tmp_path)
    # Linked: one recording, an active acceptance.
    db.execute("UPDATE entities SET recording_id='r:f' WHERE id='spotify:track:p'")
    db.execute("INSERT INTO identity_acceptances VALUES ('local:1','spotify:track:p','x',90,'m','{}','now','human',NULL)")
    # Transitively linked to a SoundCloud record, with no pair of its own with the file.
    _ent(db, "soundcloud:tracks:9", "r:f"); _list(db, "sc-list", "soundcloud", ["soundcloud:tracks:9"])
    db.execute("INSERT INTO identity_acceptances VALUES ('spotify:track:p','soundcloud:tracks:9','x',90,'m','{}','now','human',NULL)")
    db.commit()
    result = _read(path)
    assert _marks(result) == {"r:f": {"local": "F", "spotify": "S", "soundcloud": "S"}} and result["maybe"] == 0
    db.close()


def _competing(tmp_path, name, reverse):
    path, db = _new(tmp_path, name)
    for n in (1, 2, 3):
        _rec(db, f"r:f{n}"); _ent(db, f"local:{n}", f"r:f{n}")
    for sid in ("spotify:track:a", "spotify:track:b", "soundcloud:tracks:c"):
        _rec(db, "r:" + sid.rsplit(":", 1)[1]); _ent(db, sid, "r:" + sid.rsplit(":", 1)[1])
    pairs = [("local:1", "spotify:track:a", "PROBABLE", 70.0), ("local:1", "spotify:track:b", "PROBABLE", 70.0),
             ("local:2", "spotify:track:a", "PROBABLE", 70.0), ("local:2", "spotify:track:b", "HIGH_CONFIDENCE", 50.0),
             ("local:3", "spotify:track:a", "PROBABLE", 60.0), ("local:3", "spotify:track:b", "PROBABLE", 65.0),
             ("local:2", "soundcloud:tracks:c", "ACCEPTED", 40.0), ("local:1", "soundcloud:tracks:c", "HIGH_CONFIDENCE", 99.0)]
    for a, b, cls, score in (reversed(pairs) if reverse else pairs):
        _pair(db, a, b, cls, score)
    db.commit()
    db.close()
    return path


def test_competing_targets_are_chosen_by_class_score_and_ids_whatever_the_stored_order(tmp_path):
    expected = {
        "r:f1": {"local": "F", "spotify": ("?", "spotify:track:a", "local:1"),       # equal class and score: the lower id
                 "soundcloud": ("?", "soundcloud:tracks:c", "local:1")},
        "r:f2": {"local": "F", "spotify": ("?", "spotify:track:b", "local:2"),       # HIGH_CONFIDENCE over PROBABLE
                 "soundcloud": ("?", "soundcloud:tracks:c", "local:2")},
        "r:f3": {"local": "F", "spotify": ("?", "spotify:track:b", "local:3")},      # the higher score over the lower id
        "r:a": {"local": ("?", "spotify:track:a", "local:1"), "spotify": "S"},
        "r:b": {"local": ("?", "spotify:track:b", "local:2"), "spotify": "S"},
        "r:c": {"local": ("?", "soundcloud:tracks:c", "local:2"), "soundcloud": "S"},  # ACCEPTED over HIGH_CONFIDENCE 99
    }
    assert _marks(_read(_competing(tmp_path, "one.sqlite", False))) == expected
    assert _marks(_read(_competing(tmp_path, "two.sqlite", True))) == expected


# ---------------------------------------------------------------- paging, order and search

def _paged(tmp_path):
    path, db = _new(tmp_path)
    for i in range(1, 206):
        rid = f"p:{i:03d}"
        _rec(db, rid, f"Track {i:03d}", f"Artist {i:03d}")
        if i <= 120 or i > 190:
            _ent(db, f"local:{i}", rid, f"Track {i:03d}", f"Artist {i:03d}")
        if i > 120:
            _ent(db, f"spotify:track:s{i:03d}", rid, f"Track {i:03d}", "Zeppelin Hidden" if i == 199 else f"Artist {i:03d}")
    _list(db, "sp-list", "spotify", [f"spotify:track:s{i:03d}" for i in range(121, 206)])
    _list(db, "sp-likes", "spotify", [f"spotify:track:s{i:03d}" for i in range(191, 196)], "likes")
    db.commit()
    db.close()
    return path


def test_every_page_holds_each_row_once_in_order(tmp_path):
    path = _paged(tmp_path)
    first = _read(path)
    assert first["counts"] == {"all": 205, "service": 70, "file": 120, "both": 15}
    assert [i["recording_id"] for i in _every(path)] == [f"p:{i:03d}" for i in range(1, 206)]
    assert [i["recording_id"] for i in _every(path, filter="service")] == [f"p:{i:03d}" for i in range(121, 191)]
    assert [i["recording_id"] for i in _every(path, filter="both")] == [f"p:{i:03d}" for i in range(191, 206)]
    # An offset past the end is the last page's.
    for offset in (205, 300, 10_000):
        late = _read(path, offset=offset)
        assert late["offset"] == 200 and [i["recording_id"] for i in late["items"]] == [f"p:{i:03d}" for i in range(201, 206)]
    assert _read(path, filter="service", offset=100)["offset"] == 0
    assert _read(path, q="nothing like this", offset=100)["offset"] == 0


def test_counts_follow_the_search_and_likes_before_the_filter(tmp_path):
    path = _paged(tmp_path)
    searched = _read(path, q="artist 19")
    expected = {"p:019", "p:119", *(f"p:{i}" for i in range(190, 200))}
    assert {i["recording_id"] for i in searched["items"]} == expected
    assert searched["counts"] == {"all": 12, "service": 1, "file": 2, "both": 9}
    assert _read(path, likes=True)["counts"] == {"all": 5, "service": 0, "file": 0, "both": 5}
    assert {i["recording_id"] for i in _read(path, likes=True, q="artist 19")["items"]} == {f"p:{i}" for i in range(191, 196)}
    # A name only a service record carries, beyond the first page.
    hidden = _read(path, q="zeppelin")
    assert [i["recording_id"] for i in hidden["items"]] == ["p:199"] and hidden["total"] == 1


def test_order_is_folded_artist_then_title_with_blanks_last(tmp_path):
    path, db = _new(tmp_path)
    rows = [("o:1", "beta", "x"), ("o:2", "Άλφα", "x"), ("o:3", "alpha", "x"), ("o:4", "", "Zulu"), ("o:5", "ALPHA", "b"),
            ("o:6", "Ωμέγα", "x"), ("o:7", "Ébène", "x"), ("o:8", "", "")]
    for n, (rid, artist, title) in enumerate(rows, 1):
        _rec(db, rid, title, artist); _ent(db, f"local:{n}", rid, title, artist)
    _rec(db, "o:9", "g", None); db.execute("UPDATE canonical_recordings SET artist=NULL WHERE recording_id='o:9'")
    _ent(db, "local:9", "o:9", "g", "gamma")                                     # a blank stored artist: the record's
    _rec(db, "o:10", "d", "x", state=None); _ent(db, "local:10", "o:10", "d", "delta")   # no canonical row at all
    db.commit()
    result = _read(path)
    assert [i["recording_id"] for i in result["items"]] == ["o:5", "o:3", "o:1", "o:10", "o:7", "o:9", "o:2", "o:6", "o:4", "o:8"]
    assert next(i for i in result["items"] if i["recording_id"] == "o:10")["title"] == "d"
    db.close()


def test_search_folds_case_and_accents_and_needs_every_word(tmp_path):
    path, db = _new(tmp_path)
    names = [("s:1", "Μάνος Χατζιδάκις", "Χάρτινο Φεγγάρι"), ("s:2", "808 State", "Pacific State"), ("s:3", "Other State", "Nothing"),
             ("s:4", "Artist", "Song (feat. Guest)"), ("s:5", "Artist vs Rival", "Battle"), ("s:6", "Plain", "Plain"),
             ("s:7", "Some One", "Tune")]
    for n, (rid, artist, title) in enumerate(names, 1):
        _rec(db, rid, title, artist); _ent(db, f"local:{n}", rid, title, artist)
    _ent(db, "spotify:track:h", "s:7", "Tune", "Hidden Name")
    db.commit()
    found = lambda q: {i["recording_id"] for i in _read(path, q=q)["items"]}   # noqa: E731
    for q in ("μανος", "ΧΑΤΖΙΔΆΚΙΣ", "χαρτινο φεγγαρι", "Φεγγάρι μάνος"):
        assert found(q) == {"s:1"}, q
    assert found("808 State") == {"s:2"} and found("state 808") == {"s:2"} and found("808") == {"s:2"}
    assert found("state") == {"s:2", "s:3"}
    assert found("feat") == {"s:4"} and found("vs") == {"s:5"}
    assert found("hidden") == {"s:7"}
    assert found("") == {f"s:{n}" for n in range(1, 8)}
    db.close()


# ---------------------------------------------------------------- read only, no file-system call, fresh after each write

def _dump(path):
    with closing(sqlite3.connect(path)) as db:
        tables = [r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")]
        return {t: db.execute(f'SELECT * FROM "{t}" ORDER BY rowid').fetchall() for t in tables}


def test_a_read_changes_nothing_and_touches_no_file(tmp_path, monkeypatch):
    path = _main(tmp_path)
    before = _dump(path)
    with identity_library.connect(path) as db:
        def refuse(*_args, **_kwargs):
            raise AssertionError("a file-system call")
        for target, name in ((os, "stat"), (os.path, "exists"), (os.path, "isfile"), (pathlib.Path, "exists"),
                             (pathlib.Path, "is_file"), (pathlib.Path, "stat")):
            monkeypatch.setattr(target, name, refuse)
        result = library_places.places(db)
        monkeypatch.undo()
        assert not db.in_transaction
    assert result["total"] == 15 and _marks(result) == MAIN
    assert _dump(path) == before


@pytest.mark.parametrize("profile", ["web", "desktop-core"])
def test_the_route_answers_in_both_profiles(tmp_path, monkeypatch, requested, profile):
    from app.library_exchange import operations as exchange
    root = tmp_path / "app-data"
    exchange.initialize_empty(root)
    with _launch(monkeypatch, root, profile) as client:
        _tracks(3)
        assert client.get("/api/identity/places").status_code == 503     # no identity library yet
        assert client.post("/api/identity/activate").status_code == 200
        response = client.get("/api/identity/places")
        assert response.status_code == 200, response.text
        body = response.json()
        assert [i["title"] for i in body["items"]] == ["Title 1", "Title 2", "Title 3"]
        assert body["counts"] == {"all": 3, "service": 0, "file": 3, "both": 0} and body["places"] == ["local", "spotify", "soundcloud"]
        assert all(i["places"] == {"local": {"mark": "check", "missing": False}, "spotify": None, "soundcloud": None}
                   for i in body["items"])
        assert client.get("/api/identity/places", params={"filter": "nope"}).status_code == 422
        assert client.get("/api/identity/places", params={"offset": -1}).status_code == 422


def _places(client, **params):
    response = client.get("/api/identity/places", params=params)
    assert response.status_code == 200, response.text
    return response.json()


def _by_entity(body):
    return {i["entity_id"]: {k: _short(v) for k, v in i["places"].items() if v} for i in body["items"]}


def test_the_next_read_shows_each_write(library, tmp_path, requested):
    identity = _identity_path(tmp_path)
    before = _dump(identity)
    first = _places(library)
    assert _by_entity(first) == {f"local:{n}": {"local": "F"} for n in range(1, 5)}
    assert _dump(identity) == before
    # An import: the Likes it brings are checks with hearts, and the matcher's stored pairs are question marks. The
    # made-up names are alike, so it stores (file, record, class, score): (1, 1, HIGH_CONFIDENCE, 95), (2, 2, HIGH, 95),
    # (1, 2, PROBABLE, 78.82), (2, 1, PROBABLE, 78.82), (3, 1, PROBABLE, 77.99), (3, 2, PROBABLE, 78.82),
    # (4, 1, PROBABLE, 77.15), (4, 2, PROBABLE, 77.99).
    _import(library, "liked.csv", _csv([_row(1), _row(2)]), account_id=_account(library))
    one, two = _uri(1), _uri(2)
    imported = _places(library)
    assert _by_entity(imported) == {
        "local:1": {"local": "F", "spotify": ("?", one, "local:1")}, "local:2": {"local": "F", "spotify": ("?", two, "local:2")},
        "local:3": {"local": "F", "spotify": ("?", two, "local:3")}, "local:4": {"local": "F", "spotify": ("?", two, "local:4")},
        one: {"local": ("?", one, "local:1"), "spotify": "S♥"}, two: {"local": ("?", two, "local:2"), "spotify": "S♥"}}
    # A link: one row with both marks.
    compare = library.get("/api/identity/compare-identity", params={"left_id": "local:1", "right_id": one}).json()
    rid = compare["groups"][0][0]["recording_id"]
    assert library.post("/api/identity/confirm-identity", json={"left_id": "local:1", "right_id": one, "token": compare["token"],
                                                                "metadata_from": rid}).status_code == 200
    linked = _by_entity(_places(library))
    assert linked["local:1"] == {"local": "F", "spotify": "S♥"} and one not in linked
    # The link undone: two rows again.
    assert library.post("/api/identity/undo-identity", json={"left_id": "local:1", "right_id": one}).status_code == 200
    undone = _by_entity(_places(library))
    assert undone["local:1"]["local"] == "F" and undone[one]["spotify"] == "S♥"
    # An undone link is never proposed again (other stored pairs may still propose).
    assert undone["local:1"].get("spotify") not in ("S♥", ("?", one, "local:1"))
    assert undone[one].get("local") != ("?", one, "local:1")
    # A rejection: the proposal between file 2 and its record goes.
    compare = library.get("/api/identity/compare-identity", params={"left_id": two, "right_id": "local:2"}).json()
    assert library.post("/api/identity/reject-identity", json={"left_id": two, "right_id": "local:2",
                                                               "token": compare["token"]}).status_code == 200
    rejected = _by_entity(_places(library))
    assert rejected["local:2"]["local"] == "F" and rejected[two]["spotify"] == "S♥"
    assert rejected["local:2"].get("spotify") != ("?", two, "local:2") and rejected[two].get("local") != ("?", two, "local:2")
    # A metadata edit: the row shows the new name.
    edit = {"recording_id": rid, "action": "edit",
            "payload": {"title": "Νέος τίτλος", "credits": [{"name": "Νέος καλλιτέχνης", "role": "primary"}]}}
    assert library.post("/api/identity/canonical/decision", json=edit).status_code == 200
    edited = next(i for i in _places(library)["items"] if i["entity_id"] == "local:1")
    assert (edited["title"], edited["artist"]) == ("Νέος τίτλος", "Νέος καλλιτέχνης")
    # A consolidation decision is presentation: every mark stays.
    marks = _by_entity(_places(library))
    with closing(sqlite3.connect(identity)) as db:
        db.row_factory = sqlite3.Row
        _list(db, "sp-twin-1", "spotify", [one]); _list(db, "sp-twin-2", "spotify", [one])
        collection_lineage.infer(db)
        hashes = {c: collection_consolidation.fingerprint(db, c) for c in ("sp-twin-1", "sp-twin-2")}
        collection_consolidation.apply_group(db, {"kind": "exact", "ids": ["sp-twin-1", "sp-twin-2"], "selected": "sp-twin-1",
                                                  "hashes": hashes}, "made-up")
        db.commit()
        assert db.execute("SELECT count(*) FROM collection_consolidations WHERE status='active'").fetchone()[0] == 1
    assert _by_entity(_places(library)) == marks
