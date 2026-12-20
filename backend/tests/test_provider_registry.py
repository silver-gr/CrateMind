"""One provider registry (`identity_library.PROVIDERS`) for the identity library's readers, and YouTube as a third
service beside SoundCloud and Spotify (plan 2026-12-20, slice 2).

Every library here is made up under tmp_path. The two-service library is built the way the app builds one: the
activation (`identity_activation.build`, the scan's sync path) for the local and SoundCloud records, and the runtime
writer `identity_sync._store_observation` for the Spotify ones, then hand links through `manual_identity.link`.
`BEFORE` is what the readers answered for it before the registry existed (captured on d9e07108 + 2047c120).
"""
from __future__ import annotations

import json
import sqlite3
from contextlib import closing
from pathlib import Path

from app.models import SoundCloudTrack, Track, TrackSoundCloudMatch
from app.services import (auto_link, canonical_library, canonical_metadata, collection_consolidation, identity_activation,
                          identity_library, library_collections, library_completeness, manual_identity, metadata_display,
                          provider_resolution, recovery_prioritization, search)
from app.services.identity_library import LIKE_TOKENS, PROVIDERS
from app.services.identity_matching import normalized_item, score_candidate
from app.services.identity_schema import SCHEMA
from app.services.identity_sync import _store_observation
from app.services.schema_contract import initialize_known_identity_schema

NOW = "2026-12-20T10:00:00+00:00"
TOKENS = ("remote_only", "local_playable", "missing_file", "soundcloud_like", "spotify_like")
VECTORS = json.loads((Path(__file__).parent / "fixtures/twins/provider_vectors.json").read_text(encoding="utf-8"))


def _two_service_library(session, tmp_path):
    """Four made-up tracks (one with a missing file and a placeholder artist), SoundCloud records from the catalog's
    match rows, Spotify tracks, an episode and an id-only reference, Likes of two Spotify accounts and of SoundCloud, and
    a SoundCloud list holding a deleted track, as the offline builder keeps one (an `unknown:` id of the SoundCloud
    service)."""
    lib = tmp_path / "lib"
    lib.mkdir(exist_ok=True)

    def audio(name):
        path = lib / name
        path.write_bytes(b"made-up audio")
        return str(path)

    tracks = [Track(absolute_path=audio("one.mp3"), file_name="one.mp3", artist="Made Up One", title="Song One", duration=301.0),
              Track(absolute_path=audio("two.mp3"), file_name="two.mp3", artist="Made Up Two", title="Song Two", duration=302.0),
              Track(absolute_path=str(lib / "gone.mp3"), file_name="gone.mp3", artist="Unknown Artist", title="Song Three",
                    duration=303.0, missing=True),
              Track(absolute_path=audio("four.mp3"), file_name="four.mp3", artist="Made Up Four", title="Song Four", duration=304.0)]
    session.add_all(tracks)
    session.commit()
    for remote_id, title, artist in ((101, "Song One", "Made Up One"), (102, "Song Four", "Made Up Four")):
        session.add(SoundCloudTrack(soundcloud_track_id=remote_id, title=title, uploader_username="Made Up Uploads",
                                    publisher_metadata_json=json.dumps({"artist": artist}), duration_ms=301000 if remote_id == 101 else 304000,
                                    permalink_url=f"https://soundcloud.com/made-up/{remote_id}", raw_json="{}", fetched_at=NOW))
    session.commit()
    session.add(TrackSoundCloudMatch(track_id=tracks[0].id, soundcloud_track_id=101, confidence=99, method="manual_review",
                                     reasons_json="[]", matched_at=NOW, confirmed_at=NOW))
    session.add(TrackSoundCloudMatch(track_id=tracks[3].id, soundcloud_track_id=102, confidence=60, method="metadata",
                                     reasons_json="[]", matched_at=NOW))
    session.commit()
    path = tmp_path / "identity.sqlite"
    identity_activation.build(path, tmp_path / "test.sqlite")
    with canonical_library.connect(path) as db:
        db.execute("BEGIN IMMEDIATE")
        for sid, title, artist, seconds in (("spotify:track:two", "Song Two", "Made Up Two", 302),
                                            ("spotify:track:three", "Song Three", "Made Up Three", 303),
                                            ("spotify:track:only", "Only On Spotify", "Made Up Five", 305),
                                            ("spotify:track:both", "On Both", "Made Up Six", 306),
                                            ("spotify:episode:ep1", "A Made Up Talk", "Made Up Show", 2400),
                                            ("unknown:0001", "", "", None)):
            item = normalized_item({"id": sid, "service": "spotify", "title": title, "artist": artist,
                                    "duration_ms": seconds * 1000 if seconds else None,
                                    "kind": sid.split(":")[1] if sid.startswith("spotify:") else "unknown",
                                    "permalink": f"https://open.spotify.com/track/{sid.rsplit(':', 1)[1]}" if ":track:" in sid else None})
            _store_observation(db, item, {"source_item_id": sid, "performer": artist, "availability": "unknown"})
        item = normalized_item({"id": "soundcloud:tracks:103", "service": "soundcloud", "title": "On Both", "artist": "Made Up Six",
                                "uploader": "Made Up Uploads", "duration_ms": 306000, "kind": "track",
                                "permalink": "https://soundcloud.com/made-up/103"})
        _store_observation(db, item, {"availability": "available"})
        _store_observation(db, normalized_item({"id": "unknown:sc01", "service": "soundcloud", "title": "", "kind": "unknown"}),
                           {"source_item_id": "unknown:sc01", "service": "soundcloud", "type": "unknown", "availability": "unknown"})
        for left, right in (("local:2", "spotify:track:two"), ("local:3", "spotify:track:three"),
                            ("spotify:track:both", "soundcloud:tracks:103")):
            _link(db, left, right)
        collections = (("sc:made-up:likes", "SoundCloud Likes", "soundcloud", "likes", {"account": "sc-made-up", "relationships": ["liked_tracks"]},
                        ["soundcloud:tracks:101", "soundcloud:tracks:103"]),
                       ("spotify:made-up:likes:1", "Liked Songs", "spotify", "likes", {"account": "account1", "relationships": ["liked_tracks"]},
                        ["spotify:track:both", "spotify:track:only", "unknown:0001"]),
                       ("spotify:made-up:likes:2", "Liked Songs", "spotify", "likes", {"account": "account2", "relationships": ["liked_tracks"]},
                        ["spotify:track:two"]),
                       ("spotify:made-up:list", "A Made Up List", "spotify", "source_snapshot",
                        {"account": "account1", "relationships": ["saved_playlist_ownership_unknown"]},
                        ["spotify:track:three", "spotify:episode:ep1"]),
                       ("sc:made-up:set", "A Made Up Set", "soundcloud", "source_snapshot",
                        {"account": "sc-made-up", "relationships": ["private"]}, ["unknown:sc01"]))
        for collection in collections:
            _collection(db, *collection)
    return path


def _link(db, left, right):
    preview = manual_identity.comparison(db, left, right)
    target = db.execute("SELECT recording_id FROM entities WHERE id=?", (left,)).fetchone()[0]
    manual_identity.link(db, left, right, preview["token"], target, mirror_legacy=False)


def _collection(db, cid, name, service, kind, provenance, members):
    db.execute("INSERT INTO collections VALUES (?,?,?,?,?,?)", (cid, name, service, kind, len(members), json.dumps(provenance)))
    for position, entity in enumerate(members):
        db.execute("INSERT INTO memberships VALUES (?,?,?,?,?)", (cid, position, entity, NOW, "{}"))


def _snapshot(db):
    """What the readers answered for the two services before the registry, key for key."""
    rows = library_completeness.index(db)
    browse = library_completeness.browse
    return {
        "index": {rid: [v["availability"][k] for k in ("state", "providers", "remote_only", "unresolved", "playable")]
                  + [v["soundcloud_like"], v["spotify_like"], v["saved_playlist"], v["collection_count"]] for rid, v in rows.items()},
        "metrics": library_completeness.metrics(rows),
        "tokens": {t: sorted(rid for rid, v in rows.items() if library_completeness.token_matches(v, t)) for t in TOKENS},
        "browse": {"spotify": browse(db, scope="all", provider="spotify")["total"],
                   "soundcloud": browse(db, scope="all", provider="soundcloud")["total"],
                   "account1": browse(db, scope="all", account="account1")["total"],
                   "accounts": browse(db)["spotify_accounts"]},
        "coverage": identity_library.summary(db)["coverage"],
        "collections": {c["id"]: c["availability"] for c in library_collections.list_collections(db, all_sources=True)["items"]},
        "order": [c["id"] for c in collection_consolidation.active_rows(db, all_sources=True)],
        "headline": auto_link.headline(db),
        "presets": {p: recovery_prioritization.view(db, p, filters={"scope": "all"})["total"]
                    for p in ("favourites", "cross_provider")},
        "artists": {rid: v["artist"] for rid, v in metadata_display.recordings(db, rows).items()},
        "resolution": {rid: provider_resolution.recording(db, rid)["availability"]["state"] for rid in rows},
    }


BEFORE = {
    'artists': {'local:1': 'Made Up One', 'local:2': 'Made Up Two', 'local:3': 'Made Up Three', 'local:4': 'Made Up Four',
                'soundcloud:tracks:102': 'Made Up Four', 'spotify:episode:ep1': 'Made Up Show', 'spotify:track:both': 'Made Up Six',
                'spotify:track:only': 'Made Up Five', 'unknown:0001': '', 'unknown:sc01': ''},
    'browse': {'account1': 3, 'accounts': ['account1', 'account2'], 'soundcloud': 3, 'spotify': 5},
    'collections': {'sc:made-up:likes': {'local_unavailable': 0, 'playable_local': 1, 'remote_only': 1, 'unresolved': 0},
                    'sc:made-up:set': {'local_unavailable': 0, 'playable_local': 0, 'remote_only': 0, 'unresolved': 1},
                    'spotify:made-up:likes:1': {'local_unavailable': 0, 'playable_local': 0, 'remote_only': 2, 'unresolved': 1},
                    'spotify:made-up:likes:2': {'local_unavailable': 0, 'playable_local': 1, 'remote_only': 0, 'unresolved': 0},
                    'spotify:made-up:list': {'local_unavailable': 1, 'playable_local': 0, 'remote_only': 1, 'unresolved': 0}},
    'coverage': {'local': {'no_accepted_cross_source_link': 1, 'resolved_to_both': 0, 'resolved_to_soundcloud': 1, 'resolved_to_spotify': 2,
                           'status_ACCEPTED': 3, 'status_HIGH_CONFIDENCE': 1, 'total': 4},
                 'soundcloud': {'no_accepted_cross_source_link': 2, 'resolved_to_both': 0, 'resolved_to_local': 1, 'resolved_to_spotify': 1,
                                'status_ACCEPTED': 2, 'status_HIGH_CONFIDENCE': 1, 'status_NO_CANDIDATE': 1, 'total': 4},
                 'spotify': {'no_accepted_cross_source_link': 1, 'resolved_to_both': 0, 'resolved_to_local': 2, 'resolved_to_soundcloud': 1,
                             'status_ACCEPTED': 3, 'status_NO_CANDIDATE': 1, 'total': 4}},
    'headline': {'linked_local_tracks': 3, 'local_tracks': 4, 'remote_only': 4, 'remote_recordings': 6, 'remote_records': 7},
    'index': {'local:1': ['LOCAL_AND_REMOTE', ['soundcloud'], False, False, True, True, False, False, 1],
              'local:2': ['LOCAL_AND_REMOTE', ['spotify'], False, False, True, False, True, False, 1],
              'local:3': ['LOCAL_MISSING_FILE', ['spotify'], False, False, False, False, False, True, 1],
              'local:4': ['LOCAL_PLAYABLE', [], False, False, True, False, False, False, 0],
              'soundcloud:tracks:102': ['REMOTE_ONLY_SOUNDCLOUD', ['soundcloud'], True, False, False, False, False, False, 0],
              'spotify:episode:ep1': ['REMOTE_ONLY_SPOTIFY', ['spotify'], True, False, False, False, False, True, 1],
              'spotify:track:both': ['REMOTE_ONLY_BOTH', ['soundcloud', 'spotify'], True, False, False, True, True, False, 2],
              'spotify:track:only': ['REMOTE_ONLY_SPOTIFY', ['spotify'], True, False, False, False, True, False, 1],
              'unknown:0001': ['REMOTE_UNRESOLVED', [], False, True, False, False, True, False, 1],
              'unknown:sc01': ['REMOTE_UNRESOLVED', [], False, True, False, False, False, False, 1]},
    'metrics': {'in_recovery_queue': 0, 'known_recordings': 8, 'local_missing_files': 1, 'locally_playable': 3, 'remote_only': 4,
                'soundcloud_likes_not_local': 1, 'spotify_likes_not_local': 2, 'unresolved': 2},
    'order': ['sc:made-up:set', 'sc:made-up:likes', 'spotify:made-up:list', 'spotify:made-up:likes:1', 'spotify:made-up:likes:2'],
    'presets': {'cross_provider': 1, 'favourites': 2},
    'resolution': {'local:1': 'LOCAL_AND_REMOTE', 'local:2': 'LOCAL_AND_REMOTE', 'local:3': 'LOCAL_MISSING_FILE', 'local:4': 'LOCAL_PLAYABLE',
                   'soundcloud:tracks:102': 'REMOTE_ONLY_SOUNDCLOUD', 'spotify:episode:ep1': 'REMOTE_ONLY_SPOTIFY',
                   'spotify:track:both': 'REMOTE_ONLY_BOTH', 'spotify:track:only': 'REMOTE_ONLY_SPOTIFY', 'unknown:0001': 'REMOTE_UNRESOLVED',
                   'unknown:sc01': 'REMOTE_UNRESOLVED'},
    'tokens': {'local_playable': ['local:1', 'local:2', 'local:4'], 'missing_file': ['local:3'],
               'remote_only': ['soundcloud:tracks:102', 'spotify:episode:ep1', 'spotify:track:both', 'spotify:track:only'],
               'soundcloud_like': ['local:1', 'spotify:track:both'],
               'spotify_like': ['local:2', 'spotify:track:both', 'spotify:track:only', 'unknown:0001']},
}


def test_the_two_services_read_as_before(db, tmp_path):
    path = _two_service_library(db, tmp_path)
    with closing(sqlite3.connect(path)) as raw:
        raw.row_factory = sqlite3.Row
        assert _snapshot(raw) == BEFORE
        # The new flag is there and false everywhere; the library holds no YouTube record, so no YouTube tile.
        assert not any(v["youtube_like"] for v in library_completeness.index(raw).values())
    # YouTube records beside them change nothing for the recordings that hold none: a video of its own, one in
    # YouTube Likes, and one linked by hand to the local track that had no link.
    with canonical_library.connect(path) as db_:
        db_.execute("BEGIN IMMEDIATE")
        for sid, title in (("youtube:video:alone", "Only On YouTube"), ("youtube:video:liked", "A Liked Video"),
                           ("youtube:video:four", "Song Four")):
            _store_observation(db_, normalized_item({"id": sid, "service": "youtube", "title": title, "uploader": "Made Up Channel",
                                                     "duration_ms": 304000, "kind": "track"}), {"availability": "unknown"})
        _link(db_, "local:4", "youtube:video:four")
        _collection(db_, "youtube:made-up:likes", "Liked videos", "youtube", "likes", {"relationships": ["liked_tracks"]},
                    ["youtube:video:liked"])
    with closing(sqlite3.connect(path)) as raw:
        raw.row_factory = sqlite3.Row
        after = _snapshot(raw)
        rows = library_completeness.index(raw)
    untouched = set(BEFORE["index"]) - {"local:4"}
    assert {rid: after["index"][rid] for rid in untouched} == {rid: BEFORE["index"][rid] for rid in untouched}
    assert after["index"]["local:4"] == ['LOCAL_AND_REMOTE', ['youtube'], False, False, True, False, False, False, 0]
    assert after["artists"] == {**BEFORE["artists"], "youtube:video:alone": "", "youtube:video:liked": ""}
    assert rows["youtube:video:alone"]["availability"]["state"] == "REMOTE_ONLY_YOUTUBE"
    assert rows["youtube:video:liked"]["youtube_like"] and not rows["youtube:video:alone"]["youtube_like"]
    assert {t: after["tokens"][t] for t in ("soundcloud_like", "spotify_like")} == {t: BEFORE["tokens"][t] for t in ("soundcloud_like", "spotify_like")}
    assert after["coverage"]["youtube"] == {"total": 3, "status_ACCEPTED": 1, "status_NO_CANDIDATE": 2, "resolved_to_local": 1,
                                            "resolved_to_spotify": 0, "resolved_to_soundcloud": 0, "resolved_to_both": 0,
                                            "no_accepted_cross_source_link": 2}
    assert after["coverage"]["local"]["resolved_to_youtube"] == 1
    assert after["presets"] == {"favourites": 3, "cross_provider": 1}
    assert after["metrics"]["remote_only"] == BEFORE["metrics"]["remote_only"] + 2


# --- the shared vectors ---------------------------------------------------------------------------------------------

def test_the_registry_is_the_vectors_and_feeds_the_search_words():
    assert list(PROVIDERS) == list(VECTORS["providers"])
    assert {s: {k: list(v) if isinstance(v, tuple) else v for k, v in p.items()} for s, p in PROVIDERS.items()} == VECTORS["providers"]
    assert LIKE_TOKENS == ("spotify_like", "soundcloud_like", "youtube_like")
    assert search._LOCAL_TOKENS == {"remote_only", "local_playable", "missing_file", *LIKE_TOKENS}
    # Recognised is not trusted: the automatic links keep their two services.
    assert auto_link.REMOTE == ("soundcloud:tracks:", "spotify:track:")


def _member_assets(members, root):
    local, remote = [], []
    for m in members:
        if m["service"] == "local":
            local.append({"playable": m["file"] == "present", "retired": m["file"] == "retired", "current": m["file"] != "retired"})
        else:
            remote.append({"id": m["id"], "service": m["service"]})
    return local, remote


def test_derive_answers_every_case():
    for case in VECTORS["cases"]:
        if case["state"] is None or case.get("placeholder"):
            continue
        got = library_completeness.derive(*_member_assets(case["members"], None))
        assert [case["case"], got["state"], got["providers"], got["remote_only"], got["unresolved"]] == \
            [case["case"], case["state"], case["providers"], case["remote_only"], case["unresolved"]]


def _vector_library(tmp_path):
    path = tmp_path / "vectors.sqlite"
    with closing(sqlite3.connect(path)) as db:
        db.executescript(SCHEMA)
        initialize_known_identity_schema(db)
        for n, case in enumerate(VECTORS["cases"]):
            rid = case["members"][0]["id"]
            db.execute("INSERT INTO recordings VALUES (?,?,?)", (rid, "", "PROVISIONAL"))
            for m in case["members"]:
                raw = {}
                if m["service"] == "local":
                    audio = tmp_path / f"{m['id'].replace(':', '-')}.mp3"
                    if m["file"] == "present":
                        audio.write_bytes(b"made-up audio")
                    raw = {"absolute_path": str(audio), "missing": m["file"] == "missing", "catalog_current": m["file"] != "retired"}
                    if m["file"] == "retired":
                        raw["asset_lifecycle"] = {"state": "retired", "reason": "made_up"}
                local_id = int(m["id"].split(":")[1]) if m["service"] == "local" else None
                db.execute("INSERT INTO entities VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                           (m["id"], m["service"], m["title"], "", 300000, local_id, None, rid, "NO_CANDIDATE", json.dumps(raw),
                            json.dumps({"artist": "", "title": m["title"]})))
            title = next((m["title"] for m in case["members"] if m["title"]), "")
            db.execute("INSERT INTO canonical_recordings VALUES (?,?,?,?,?,?,?,?,?)", (rid, title, "", "", "", "review", "{}", "{}", NOW))
            for i, spec in enumerate(case["lists"]):
                cid = f"made-up:{n}:{i}"
                remote = next(m["id"] for m in case["members"] if m["service"] == spec["service"])
                db.execute("INSERT INTO collections VALUES (?,?,?,?,?,?)",
                           (cid, f"Made Up List {n}", spec["service"], spec["kind"], 1, json.dumps({"relationships": spec["relationships"]})))
                db.execute("INSERT INTO memberships VALUES (?,?,?,?,?)", (cid, 0, remote, NOW, "{}"))
        db.commit()
    return path


def test_the_index_answers_every_case(tmp_path):
    with closing(sqlite3.connect(_vector_library(tmp_path))) as db:
        db.row_factory = sqlite3.Row
        rows = library_completeness.index(db)
        for case in VECTORS["cases"]:
            row = rows.get(case["members"][0]["id"])
            if case["state"] is None:
                assert row is None, case["case"]
                continue
            a = row["availability"]
            assert [case["case"], a["state"], a["providers"], a["remote_only"], a["unresolved"],
                    {t: row[t] for t in LIKE_TOKENS}, row["saved_playlist"]] == \
                [case["case"], case["state"], case["providers"], case["remote_only"], case["unresolved"],
                 case["likes"], case["saved_playlist"]]
            assert provider_resolution.recording(db, row["recording_id"])["availability"]["state"] == \
                library_completeness.derive(row["local_assets"], row["providers"])["state"]
        # A later service gets its coverage row once the library holds a record of it.
        assert list(identity_library.summary(db)["coverage"]) == ["local", "spotify", "soundcloud", "youtube"]


def test_the_vectors_hold_every_state_and_every_combination():
    states = {c["state"] for c in VECTORS["cases"]}
    assert {"LOCAL_PLAYABLE", "LOCAL_AND_REMOTE", "LOCAL_MISSING_FILE", "REMOTE_ONLY_BOTH", "REMOTE_ONLY_SEVERAL",
            "REMOTE_UNRESOLVED", *("REMOTE_ONLY_" + s.upper() for s in PROVIDERS)} <= states
    combos = {(next((m["file"] for m in c["members"] if m["service"] == "local"), "none"),
               frozenset(m["service"] for m in c["members"] if m["service"] != "local")) for c in VECTORS["cases"]}
    from itertools import combinations
    for local in ("none", "present", "missing"):
        for k in range(len(PROVIDERS) + 1):
            for services in combinations(PROVIDERS, k):
                assert (local, frozenset(services)) in combos or (local == "none" and not services)


def test_search_reads_the_youtube_like_token(db, monkeypatch):
    from .test_search import _mk
    liked = _mk(db, "/made-up-liked.mp3")
    _mk(db, "/made-up-other.mp3")
    monkeypatch.setattr(library_completeness, "local_search_ids", lambda session, token: [liked.id] if token == "youtube_like" else [])
    assert [t.id for t in search.search(db, "youtube_like")] == [liked.id]
    assert [t.id for t in search.search(db, "-youtube_like")] != [liked.id]
    assert search.search(db, '"youtube_like"') == []


# --- recognised, not trusted ----------------------------------------------------------------------------------------

def _credit_library(service, linked):
    """A local file whose artist field is a placeholder, and a record of `service` naming «Made Up Channel»: in the
    same recording (linked) or as a strong candidate of another one."""
    db = sqlite3.connect(":memory:")
    db.row_factory = sqlite3.Row
    db.executescript(SCHEMA)
    initialize_known_identity_schema(db)
    remote = {"spotify": "spotify:track:five", "soundcloud": "soundcloud:tracks:5", "youtube": "youtube:video:five"}[service]
    local = normalized_item({"id": "local:5", "service": "local", "artist": "Unknown Artist", "title": "Song Five", "duration_ms": 305000})
    other = normalized_item({"id": remote, "service": service, "artist": "Made Up Channel", "title": "Song Five", "duration_ms": 305000})
    for item, rid in ((local, "local:5"), (other, "local:5" if linked else remote)):
        db.execute("INSERT OR IGNORE INTO recordings VALUES (?,?,?)", (rid, "Song Five", "PROVISIONAL"))
        db.execute("INSERT INTO entities VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                   (item["id"], service if item is other else "local", "Song Five", item["artist"], 305000, 5 if item is local else None,
                    None, rid, "NO_CANDIDATE", json.dumps({"catalog_current": True} if item is local else {}), json.dumps(item)))
        db.execute("INSERT OR IGNORE INTO canonical_recordings VALUES (?,?,?,?,?,?,?,?,?)",
                   (rid, "Song Five", "Unknown Artist" if rid == "local:5" else "", "", "", "review", "{}", "{}", NOW))
    if not linked:
        evidence = {"title_similarity": 1.0, "duration_delta_seconds": 0.0, "conflicts": []}
        db.execute("INSERT INTO candidates VALUES (?,?,?,?,?,?)", ("local:5", remote, f"local:{service}", 99, "HIGH_CONFIDENCE", json.dumps(evidence)))
    return db


def test_no_credit_is_taken_from_a_youtube_record():
    for linked in (True, False):
        for service, expected in (("spotify", "Made Up Channel"), ("soundcloud", "Made Up Channel"), ("youtube", "")):
            with closing(_credit_library(service, linked)) as db:
                shown = metadata_display.recordings(db, ["local:5"])["local:5"]
                assert [service, linked, shown["artist"]] == [service, linked, expected]
                assert ("artist" in shown["metadata_provenance"]) is bool(expected)


def test_a_youtube_channel_is_an_uploader_never_a_performer():
    video = {"id": "youtube:video:five", "service": "youtube", "artist": "Made Up Channel", "title": "Song Five",
             "normalized_json": json.dumps(normalized_item({"artist": "Made Up Channel", "title": "Song Five"})), "metadata_json": "{}"}
    assert canonical_metadata.proposal(video)["artist"] == ""
    derived, _ = canonical_metadata.derive({"youtube:video:five": [video]})
    assert (derived["youtube:video:five"]["artist"], derived["youtube:video:five"]["state"]) == ("", "review")
    # A video title that names the act still proposes it, for a human to review, as SoundCloud titles do.
    titled = {**video, "title": "Made Up Act - Song Five"}
    proposal = canonical_metadata.proposal(titled)
    assert (proposal["artist"], "artist_inside_title" in proposal["patterns"]) == ("Made Up Act", True)
    assert canonical_metadata.derive({"v": [titled]})[0]["v"]["state"] == "review"
    # Matching: a YouTube record's artist is no provider performer evidence for a placeholder artist.
    local = normalized_item({"id": "local:5", "service": "local", "artist": "Unknown Artist", "title": "Song Five", "duration_ms": 305000})
    for service, evidence in (("spotify", True), ("youtube", False)):
        other = normalized_item({"id": "x", "service": service, "artist": "Made Up Channel", "title": "Song Five", "duration_ms": 305000})
        assert score_candidate(local, other)["evidence"]["weak_artist_performer_evidence"] is evidence
