"""«Λίστα αντικατάστασης» (services/replace_list.py, api/replace_list.py): the priority, the grouping, the stores'
addresses, «Αγνόησε» and its undo, a file that changed since its verdict, the best copy in a duplicate group and the
exports. Every name and path here is invented; no audio file is read."""
from __future__ import annotations

import csv
import io
import json
from datetime import UTC, datetime, timedelta
from pathlib import Path

from sqlmodel import Session, select

import app.db as dbmod
from app.models import AuditLog, Track, TrackDJProfile
from app.services import replace_list as rl
from app.services import scanner, search
from app.services.duplicate_detector import best_quality, suggest_keeper

NOW = datetime(2026, 12, 9, 12, 0, tzinfo=UTC)
TWINS = Path(__file__).parent / "fixtures" / "twins" / "store_links.json"


def _track(session: Session, track_id: int, quality: str | None, *, artist="Act", title=None, folder="lib/a",
           status=None, plays=0, last=None, missing=False, **columns) -> Track:
    track = Track(id=track_id, absolute_path=f"/music/{folder}/{track_id}.mp3", file_name=f"{track_id}.mp3",
                  volume_root="/music/lib", artist=artist, title=title or f"Title {track_id}", codec="mp3",
                  extension="mp3", bitrate=320_000, sample_rate=44_100, quality=quality, play_count=plays,
                  last_played_at=last, missing=missing, quality_measured_at=NOW if quality else None,
                  quality_kbps=320 if quality else None, quality_cutoff_hz=16_500 if quality == "transcode" else None,
                  **columns)
    session.add(track)
    if status:
        session.add(TrackDJProfile(track_id=track_id, personal_status=status))
    session.commit()
    return track


# ---- priority ------------------------------------------------------------------------------------------------

def test_priority_follows_what_the_dj_plays():
    recent, old = NOW - timedelta(days=3), NOW - timedelta(days=200)
    assert rl.priority("weapon", 0, None, NOW) == (rl.HIGH, ["banger"])
    assert rl.priority("approved", 2, old, NOW) == (rl.HIGH, ["εγκεκριμένο", "παίχτηκε πριν 200 μέρες", "2 plays"])
    assert rl.priority(None, 1, recent, NOW) == (rl.HIGH, ["παίχτηκε πριν 3 μέρες", "1 play"])
    assert rl.priority(None, 1, NOW - timedelta(hours=2), NOW)[1][0] == "παίχτηκε σήμερα"
    assert rl.priority(None, 1, NOW - timedelta(days=1, hours=1), NOW)[1][0] == "παίχτηκε χθες"
    assert rl.priority(None, 4, old, NOW) == (rl.MID, ["παίχτηκε πριν 200 μέρες", "4 plays"])
    assert rl.priority("testing", 0, None, NOW) == (rl.MID, ["σε δοκιμή"])
    assert rl.priority(None, 0, None, NOW) == (rl.LOW, [])
    assert rl.priority("unknown", 0, None, NOW) == (rl.LOW, [])
    # A track he marked avoid or retired is low whatever its plays.
    assert rl.priority("retired", 9, recent, NOW)[0] == rl.LOW
    assert rl.priority("avoid", 0, None, NOW) == (rl.LOW, ["απόφυγε"])
    # A naive time (SQLite gives one back) is read as UTC.
    assert rl.priority(None, 1, (NOW - timedelta(days=10)).replace(tzinfo=None), NOW)[0] == rl.HIGH
    # Therapy has no «banger»: a weapon reads as approved there.
    assert rl.priority("weapon", 0, None, NOW, "therapy") == (rl.HIGH, ["εγκεκριμένο"])


def test_the_list_orders_by_priority_then_verdict_then_status_then_the_last_play(db):
    _track(db, 1, "low", plays=1, last=NOW - timedelta(days=1))                  # high, low
    _track(db, 2, "transcode", status="weapon")                                    # high, transcode, banger
    _track(db, 3, "transcode", plays=1, last=NOW - timedelta(days=5))             # high, transcode, played 5 d
    _track(db, 4, "transcode", plays=1, last=NOW - timedelta(days=2))             # high, transcode, played 2 d
    _track(db, 5, "damaged")                                                       # low
    _track(db, 6, "clipped", plays=3, last=NOW - timedelta(days=400))             # mid
    _track(db, 7, "ok", status="weapon")                                           # not on the list
    _track(db, 8, "transcode", status="weapon", missing=True)                      # gone: not on the list
    _track(db, 9, None)                                                            # unmeasured
    _track(db, 10, None, quality_before_change="ok")                               # an OK file retagged: unmeasured
    data = rl.build(db, now=NOW)
    assert [row["id"] for row in data["rows"]] == [2, 4, 3, 1, 6, 5]
    assert [row["priority"] for row in data["rows"]] == [1, 1, 1, 1, 2, 3]
    assert data["verdicts"] == {"damaged": 1, "transcode": 3, "clipped": 1, "low": 1}
    assert data["counts"] == {"replace": 6, "pending": 0, "ignored": 0, "replaced": 0}
    assert (data["unmeasured"], data["measured"]) == (2, 7)                       # 1-7 measured; 8 is missing
    assert [store["store"] for store in data["stores"]] == ["bandcamp", "beatport", "juno", "traxsource", "soundcloud"]
    row = data["rows"][0]
    assert row["search"] == "Act Title 2" and row["reasons"] == ["banger"] and row["folder"] == "lib/a"


def test_rows_group_by_artist_or_folder_where_their_first_row_stands(db):
    _track(db, 1, "transcode", artist="Beta", folder="lib/x", status="weapon")
    _track(db, 2, "transcode", artist="Alpha", folder="lib/y", plays=1, last=NOW - timedelta(days=1))
    _track(db, 3, "low", artist="beta", folder="lib/y")
    _track(db, 4, "transcode", artist="Alpha", folder="lib/x")
    rows = rl.build(db, now=NOW)["rows"]
    assert [row["id"] for row in rows] == [1, 2, 4, 3]
    by_artist = rl.groups(rows, "artist")
    assert [(label, [r["id"] for r in members]) for label, members in by_artist] == [("Beta", [1, 3]), ("Alpha", [2, 4])]
    by_folder = rl.groups(rows, "folder")
    assert [(label, [r["id"] for r in members]) for label, members in by_folder] == [("lib/x", [1, 4]), ("lib/y", [2, 3])]


# ---- the stores' addresses ----------------------------------------------------------------------------------

def test_search_words_drop_the_noise_and_a_placeholder_artist():
    assert rl.search_text("Vapor Trail", "Night Drive (Original Mix)") == "Vapor Trail Night Drive"
    assert rl.search_text("Unknown Artist", "Solo") == "Solo"
    assert rl.search_text("Άγνωστος καλλιτέχνης", "Solo") == "Solo"
    assert rl.search_text("  A   B ", " C  [Remix] ") == "A B C [Remix]"
    assert rl.store_links("") == [] and rl.store_links("   ") == []


def test_the_export_helpers_match_their_twin_vectors():
    from tests.fixtures.twins import make_replace_rows as make

    vectors = json.loads((TWINS.parent / "replace_rows.json").read_text(encoding="utf-8"))
    assert vectors["priority"] == {str(tier): word for tier, word in rl.PRIORITY_WORD.items()}
    assert vectors["rows"] == [{"id": i + 1, "artist": a, "folder": make.FOLDERS[i % len(make.FOLDERS)]}
                               for i, a in enumerate(make.ARTISTS)]
    for by in ("artist", "folder"):
        got = [{"key": rl.group_key(members[0], by), "label": label, "ids": [r["id"] for r in members]}
               for label, members in rl.groups(vectors["rows"], by)]
        assert got == vectors["groups"][by]
    for file in vectors["files"]:
        assert (rl._claim(file), rl._numbers(file)) == (file["claim"], file["numbers"])


def test_store_addresses_are_percent_encoded_utf8_and_match_the_twin_vectors():
    links = {link["store"]: link["url"] for link in rl.store_links("Σκοτεινό & Δάσος")}
    assert links["bandcamp"] == "https://bandcamp.com/search?q=%CE%A3%CE%BA%CE%BF%CF%84%CE%B5%CE%B9%CE%BD%CF%8C%20%26%20%CE%94%CE%AC%CF%83%CE%BF%CF%82"
    assert links["juno"].startswith("https://www.junodownload.com/search/?q%5Ball%5D%5B%5D=")
    for url in links.values():
        assert url.startswith("https://") and " " not in url and "&" not in url.split("?", 1)[1].replace("%26", "")
    # The frontend builds the same addresses from the same words (frontend/tests/replaceList.test.ts).
    for vector in json.loads(TWINS.read_text(encoding="utf-8")):
        words = rl.search_text(vector["artist"], vector["title"])
        assert words == vector["search"]
        assert {link["store"]: link["url"] for link in rl.store_links(words)} == vector["links"]


# ---- «Αγνόησε», its undo, and the search tokens ------------------------------------------------------------

def test_ignore_keeps_a_file_off_the_list_and_the_undo_puts_it_back(db):
    _track(db, 1, "transcode")
    _track(db, 2, "transcode")
    _track(db, 3, "ok")
    assert rl.set_ignored(db, [1, 3, 99], True) == [1]           # an ok file and an unknown id are skipped
    assert rl.set_ignored(db, [1], True) == []                     # already kept
    data = rl.build(db, now=NOW)
    assert {row["id"]: row["state"] for row in data["rows"]} == {1: "ignored", 2: "replace"}
    assert data["counts"]["ignored"] == 1 and data["verdicts"]["transcode"] == 1
    assert set(search.ids(db, "quality:suspect")) == {2}
    assert set(search.ids(db, "quality:ignored")) == {1}
    assert set(search.ids(db, "quality:transcode")) == {1, 2}      # a plain verdict names every file with it
    assert set(search.ids(db, "-quality:suspect")) == {1, 3}
    assert rl.set_ignored(db, [1], False) == [1]
    assert {row["state"] for row in rl.build(db, now=NOW)["rows"]} == {"replace"}
    actions = [row.action for row in db.exec(select(AuditLog).order_by(AuditLog.id)).all()]
    assert actions == ["quality_ignore", "quality_unignore"]


# ---- a better file put in place --------------------------------------------------------------------------------

def test_a_changed_file_waits_for_a_new_measurement_then_reads_as_replaced(db):
    track = _track(db, 1, "transcode", status="weapon", quality_ignored_at=NOW)
    scanner._forget_quality(track)                                  # the scanner saw new bytes at the same path
    assert track.quality is None and track.quality_ignored_at is None and track.quality_before_change == "transcode"
    scanner._forget_quality(track)                                  # changed again before a measurement
    assert track.quality_before_change == "transcode"
    db.add(track)
    db.commit()
    row = rl.build(db, now=NOW)["rows"][0]
    assert (row["state"], row["previous"], row["priority"]) == ("pending", "transcode", rl.HIGH)
    assert rl.build(db, now=NOW)["unmeasured"] == 0                # counted as waiting, not as never measured
    assert rl.to_markdown([row], "artist", NOW).count("Περιμένει νέα μέτρηση (ήταν: Ύποπτο transcode)") == 1
    track.quality, track.quality_measured_at = "ok", NOW            # the next analysis measured the new file
    db.add(track)
    db.commit()
    data = rl.build(db, now=NOW)
    assert data["rows"][0]["state"] == "replaced" and data["counts"]["replaced"] == 1
    assert set(search.ids(db, "quality:suspect")) == set()
    # Measured again as a transcode: back on the list as one.
    track.quality = "transcode"
    db.add(track)
    db.commit()
    assert rl.build(db, now=NOW)["rows"][0]["state"] == "replace"


def test_a_retag_keeps_the_ignore_and_new_audio_drops_it(db, tmp_path):
    import os
    import shutil

    import pytest

    from tests.conftest import make_wav

    ffprobe = shutil.which("ffprobe")
    if not ffprobe:
        pytest.skip("UNKNOWN: no ffprobe on PATH, so the scanner reads no duration to compare")
    lib = tmp_path / "lib"
    a = make_wav(lib / "a.wav", seconds=2.0, freq_seed=1)
    scanner.scan(db, [lib], ffprobe=ffprobe)
    track = db.exec(select(Track)).one()
    assert track.duration                                           # a duration to compare, or the rule cannot act
    track.quality, track.quality_measured_at, track.quality_ignored_at = "transcode", NOW, NOW
    db.add(track)
    db.commit()

    def rescan(seconds: float, seed: int) -> None:
        make_wav(a, seconds=seconds, freq_seed=seed)
        os.utime(a, (a.stat().st_atime, a.stat().st_mtime + 5))
        scanner.scan(db, [lib], ffprobe=ffprobe)
        db.refresh(track)

    rescan(2.0, 2)                                                  # same length, new bytes: a tag editor's write
    assert (track.quality, track.quality_before_change) == (None, "transcode")
    assert track.quality_ignored_at is not None                     # his «keep this file» survives the retag
    track.quality, track.quality_measured_at = "transcode", NOW     # measured again: back under «Αγνοημένα»
    db.add(track)
    db.commit()
    assert rl.build(db, now=NOW)["rows"][0]["state"] == "ignored"
    rescan(4.0, 3)                                                  # another length: new audio, measured afresh
    assert track.quality is None and track.quality_ignored_at is None


def _moved_pair(db):
    old = _track(db, 1, "transcode", missing=True, quick_hash="same", quality_ignored_at=NOW)
    new = _track(db, 2, None, quick_hash="same")
    return old.id, new.id


def test_a_moved_file_keeps_its_ignore_and_its_verdict(db):
    old, new = _moved_pair(db)
    assert scanner._merge_moved(db) == 1                            # the same bytes at a new path
    db.commit()
    db.expire_all()
    row = db.get(Track, new)
    assert (row.quality, row.quality_ignored_at is not None) == ("transcode", True)
    assert {r["id"]: r["state"] for r in rl.build(db, now=NOW)["rows"]} == {new: "ignored"}
    assert db.get(Track, old) is None


def test_a_relinked_better_copy_takes_neither_the_mark_nor_the_old_verdict(db):
    old, new = _moved_pair(db)
    assert scanner.merge_tracks(db, [(old, new)], keep_new=scanner._EMBEDDED_COLUMNS | scanner.QUALITY_COLUMNS) == 1
    db.commit()
    db.expire_all()
    row = db.get(Track, new)
    assert all(getattr(row, column) is None for column in scanner.QUALITY_COLUMNS)
    assert rl.build(db, now=NOW)["rows"] == []                      # off the list until it is measured


# ---- the best copy in a duplicate group --------------------------------------------------------------------

def _copy(track_id, quality, ext="mp3", bitrate=320_000):
    return {"track_id": track_id, "extension": ext, "codec": "flac" if ext == "flac" else "mp3",
            "bitrate": bitrate, "duration": 300.0, "has_taste": False, "quality": quality}


def test_the_best_quality_copy_is_named_only_when_every_copy_is_measured_and_they_differ():
    assert best_quality([_copy(1, "ok"), _copy(2, "transcode")]) == [1]
    assert best_quality([_copy(1, "transcode"), _copy(2, "ok"), _copy(3, "ok")]) == [2, 3]
    assert best_quality([_copy(1, "clipped"), _copy(2, "low"), _copy(3, "damaged")]) == [1]
    assert best_quality([_copy(1, "ok"), _copy(2, "ok")]) == []
    assert best_quality([_copy(1, "ok"), _copy(2, None)]) == []
    assert best_quality([_copy(1, "ok"), _copy(2, "unknown")]) == []
    assert best_quality([_copy(1, "ok")]) == []
    # A FLAC made from an MP3 loses to the honest MP3: the verdict comes before «lossless».
    fake_flac, honest = _copy(1, "transcode", "flac", 900_000), _copy(2, "ok")
    assert suggest_keeper([fake_flac, honest]) == {"track_id": 2, "reason": "quality"}
    # Without measurements the keeper is chosen as before.
    assert suggest_keeper([_copy(1, None, "flac", 900_000), _copy(2, None)]) == {"track_id": 1, "reason": "lossless"}
    # Two best copies: the old rules choose between them.
    assert suggest_keeper([_copy(1, "ok", "flac", 900_000), _copy(2, "ok"), _copy(3, "transcode")]) == \
        {"track_id": 1, "reason": "lossless"}


def test_duplicates_route_carries_the_verdicts_and_the_best_copy(client):
    from app.models import DuplicateGroup, DuplicateGroupTrack
    with Session(dbmod.get_engine()) as s:
        _track(s, 1, "transcode", title="Same")
        _track(s, 2, "ok", title="Same")
        group = DuplicateGroup(reason="exact", status="needs_review")
        s.add(group)
        s.commit()
        s.add_all([DuplicateGroupTrack(group_id=group.id, track_id=1), DuplicateGroupTrack(group_id=group.id, track_id=2)])
        s.commit()
    group = client.get("/api/duplicates").json()[0]
    assert group["best_quality"] == [2]
    assert group["suggested_keep"] == {"track_id": 2, "reason": "quality"}
    assert {t["track_id"]: t["quality"] for t in group["tracks"]} == {1: "transcode", 2: "ok"}
    assert {t["track_id"]: t["quality_cutoff_hz"] for t in group["tracks"]} == {1: 16_500, 2: None}


# ---- the routes and the exports ----------------------------------------------------------------------------

def test_route_lists_ignores_and_exports(client, tmp_path):
    with Session(dbmod.get_engine()) as s:
        _track(s, 1, "transcode", artist="Σκοτεινό Δάσος", title="Νύχτα (Original Mix)", status="weapon")
        _track(s, 2, "clipped", artist="Act | B", title="Two *stars*", folder="lib/b")
        _track(s, 3, "ok")
    data = client.get("/api/quality/replace-list").json()
    assert [row["id"] for row in data["rows"]] == [1, 2]
    assert data["rows"][0]["search"] == "Σκοτεινό Δάσος Νύχτα"
    assert client.get("/api/quality/replace-list?profile=therapy").json()["rows"][0]["reasons"] == ["εγκεκριμένο"]
    assert client.get("/api/quality/replace-list?profile=other").status_code == 422

    assert client.post("/api/quality/ignore", json={"track_ids": [2]}).json() == {"changed": 1, "track_ids": [2]}
    assert client.get("/api/quality/replace-list").json()["counts"]["ignored"] == 1
    assert client.post("/api/quality/ignore", json={"track_ids": [2], "ignored": False}).json()["changed"] == 1
    assert client.post("/api/quality/ignore", json={"track_ids": []}).status_code == 422

    out = tmp_path / "out"
    answer = client.post("/api/quality/replace-list/export",
                         json={"format": "csv", "track_ids": [2, 1, 3], "overwrite": True}).json()
    assert answer["count"] == 2 and Path(answer["path"]) == out / "cratemind-replace-list.csv"
    rows = list(csv.reader(io.StringIO((out / "cratemind-replace-list.csv").read_text(encoding="utf-8-sig")), delimiter=";"))
    assert rows[0] == list(rl.CSV_HEADERS)
    assert (out / "cratemind-replace-list.csv").read_text(encoding="utf-8-sig").splitlines()[0].count(";") == \
        len(rl.CSV_HEADERS) - 1                                    # ';' as the app's CSV: Greek Excel splits on it
    assert [row[2] for row in rows[1:]] == ["Act | B", "Σκοτεινό Δάσος"]           # the page's order, ok file left out
    assert rows[2][0] == "Υψηλή" and rows[2][4] == "Ύποπτο transcode" and "Αποκοπή ~16,5 kHz" in rows[2][5]
    assert rows[2][7].startswith("https://bandcamp.com/search?q=%CE%A3")
    # Without overwrite an existing list is refused; with it the file is replaced.
    assert client.post("/api/quality/replace-list/export",
                       json={"format": "csv", "track_ids": [1]}).status_code == 409

    answer = client.post("/api/quality/replace-list/export",
                         json={"format": "markdown", "group": "folder", "track_ids": [1, 2], "overwrite": True}).json()
    text = Path(answer["path"]).read_text(encoding="utf-8")
    assert text.startswith("# Λίστα αντικατάστασης")
    assert "## lib/a (1)" in text and "## lib/b (1)" in text and text.index("## lib/a") < text.index("## lib/b")
    assert "Act \\| B – Two \\*stars\\*" in text                                    # Markdown marks escaped
    assert "[SoundCloud](https://soundcloud.com/search?q=" in text
    assert client.post("/api/quality/replace-list/export",
                       json={"format": "csv", "track_ids": [3], "overwrite": True}).status_code == 400
    assert client.post("/api/quality/replace-list/export",
                       json={"format": "pdf", "track_ids": [1]}).status_code == 422


def test_the_list_is_built_once_while_nothing_is_written(client, monkeypatch):
    """The view asks on every visit; the same bytes answer until a write, another profile or the next hour."""
    from app.api import replace_list as api
    from app.services import library_stamp

    api._list_body = None
    try:
        with Session(dbmod.get_engine()) as s:
            _track(s, 1, "transcode", status="weapon")
            _track(s, 2, "clipped")
        calls = []
        real = rl.build
        monkeypatch.setattr(rl, "build", lambda session, profile="dj", now=None: calls.append(profile) or real(session, profile, now))
        first = client.get("/api/quality/replace-list")
        second = client.get("/api/quality/replace-list")
        assert first.status_code == second.status_code == 200
        assert first.headers["content-type"] == second.headers["content-type"] == "application/json"
        assert first.content == second.content and [row["id"] for row in first.json()["rows"]] == [1, 2]
        assert calls == ["dj"]
        client.get("/api/quality/replace-list?profile=therapy")
        assert calls == ["dj", "therapy"]
        # «Αγνόησε» writes, so the next read is built again and shows it.
        client.post("/api/quality/ignore", json={"track_ids": [2], "ignored": True})
        assert client.get("/api/quality/replace-list?profile=therapy").json()["counts"]["ignored"] == 1
        assert calls == ["dj", "therapy", "therapy"]
        # Without a stamp nothing is kept.
        monkeypatch.setattr(library_stamp, "library_stamp", lambda: None)
        client.get("/api/quality/replace-list?profile=therapy")
        client.get("/api/quality/replace-list?profile=therapy")
        assert calls[3:] == ["therapy", "therapy"]
    finally:
        api._list_body = None
        library_stamp.close_watchers()
