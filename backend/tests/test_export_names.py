"""Exports and «Καθαρά ονόματα»: with the switch off an export holds the stored names, byte for byte what it
held before exports knew of the switch; with it on, the names the app shows. Every name here is invented.

`BEFORE` was written by the exporters as they were at 23d227e (before they took names), from `_library(False)`;
since then only the Greek words named at `_CSV_HEAD` were changed in it, by hand.
"""
from __future__ import annotations

import json
from pathlib import Path

from sqlmodel import Session

import app.db as dbmod
from app.models import DJSet, SetTrack, Track, TrackDJProfile, TrackName
from app.services import names_switch


def _library(switch: bool) -> int:
    """Four tracks and one set (order: 2, 1, 3). Track 3 has no stored name row; track 2 has no artist."""
    with Session(dbmod.get_engine()) as s:
        s.add_all([
            Track(id=1, absolute_path="/music/lib/vapor/01 night drive.mp3", file_name="01 night drive.mp3",
                  artist="vapor trail", title="night drive (original mix)", album="Dusk", year=2019,
                  bpm=145.0, key_text="8A", duration=421.337),
            Track(id=2, absolute_path="/music/lib/loose/02 - x.mp3", file_name="02 - x.mp3", duration=200.0),
            Track(id=3, absolute_path="/music/lib/solo/plain.mp3", file_name="plain.mp3",
                  artist="Solo Act", title="Plain", bpm=150.0, duration=61.0),
            Track(id=4, absolute_path="/music/lib/b/aaa.mp3", file_name="aaa.mp3",
                  artist="zed", title="Last By Tag", duration=10.0),
        ])
        s.commit()
        s.add(TrackDJProfile(track_id=1, energy=8, darkness=4, set_role="opener", personal_status="weapon"))
        s.add_all([
            TrackName(track_id=1, artist="Vapor Trail", title="Night Drive", status="sure",
                      off_artist="vapor trail", off_title="night drive (original mix)"),
            TrackName(track_id=2, artist="", title="X", status="none", off_artist="", off_title="02 - x"),
            TrackName(track_id=4, artist="Able", title="First By Name", status="hand",
                      off_artist="zed", off_title="Last By Tag"),
        ])
        dj_set = DJSet(title="Βραδιά", date="2026-12-06", notes="Πρώτη δοκιμή.")
        s.add(dj_set)
        s.commit()
        for position, track_id in enumerate((2, 1, 3)):
            s.add(SetTrack(set_id=dj_set.id, track_id=track_id, position=position))
        s.commit()
        if switch:
            names_switch.set_on(s, True)
        return dj_set.id


def _exports(client, set_id: int) -> dict[str, bytes]:
    out = {}
    for name, fmt, body in (
        ("set.m3u8", "m3u", {"set_id": set_id}), ("all.m3u8", "m3u", {"all_tracks": True}),
        ("set.csv", "csv", {"set_id": set_id}), ("all.csv", "csv", {"all_tracks": True}),
        ("set.md", "markdown", {"set_id": set_id}),
    ):
        response = client.post(f"/api/export/{fmt}", json={**body, "filename": name, "overwrite": True})
        assert response.status_code == 200, response.text
        out[name] = Path(response.json()["path"]).read_bytes()
    return out


# Only the first line of a CSV and the set report's own words are Greek since 2026-12-06 (the owner's decision 10);
# every other byte, each track line included, is the one the exporters wrote before, but for one cell added at
# each line's end the same day: the key the app shows («Key»; the tag's column is «Key (tag)» since then).
# Since 2026-12-07 the M3U8 names a track without an artist «Άγνωστος καλλιτέχνης», as the set report does
# (it wrote «Unknown»).
# Changed on purpose on 2026-12-07 (the owner's answers to questions 12 and 18 for 1.0): the CSV gained one last
# column, «Πηγή key» (`metadata` for track 1's tag, empty without a key), and in the DJ profile each line of the
# set report names the track's role and energy band (track 1: opener, energy 8). A therapy request's report is
# byte for byte the report from before that day (`test_a_therapy_set_report_is_the_report_from_before`).
_CSV_HEAD = ("\ufeffID;Καλλιτέχνης;Τίτλος;Άλμπουμ;Δισκογραφική;Έτος;Είδος;BPM (tag);Key (tag);Διάρκεια (δευτ.);Ενέργεια;Ένταση;"
             "Σκοτεινότητα;Σθένος;Μελωδία;Ιδιορρυθμία;Mixability;Σιγουριά;Ρόλος στο set;Ρόλος μετάβασης;Υποείδος;"
             "Κατάσταση;Διαδρομή αρχείου;BPM;Πηγή BPM;Φωνή (προφίλ);Ρίσκο για το floor;Key;Πηγή key\r\n")
_ROW = {
    1: "1;{};{};Dusk;;2019;;145.0;8A;421.34;8;;4;;;;;;opener;;;weapon;/music/lib/vapor/01 night drive.mp3;145.0;metadata;;;8A;metadata\r\n",
    2: "2;{};{};;;;;;;200.0;;;;;;;;;;;;;/music/lib/loose/02 - x.mp3;;;;;;\r\n",
    3: "3;{};{};;;;;150.0;;61.0;;;;;;;;;;;;;/music/lib/solo/plain.mp3;150.0;metadata;;;;\r\n",
    4: "4;{};{};;;;;;;10.0;;;;;;;;;;;;;/music/lib/b/aaa.mp3;;;;;;\r\n",
}
_STORED = {1: ("vapor trail", "night drive (original mix)"), 2: ("", ""), 3: ("Solo Act", "Plain"),
           4: ("zed", "Last By Tag")}
# Track 3 has no stored name row, so it shows (and exports) the name its row shows with the switch off.
_SHOWN = {1: ("Vapor Trail", "Night Drive"), 2: ("Άγνωστος καλλιτέχνης", "X"), 3: ("Solo Act", "Plain"),
          4: ("Able", "First By Name")}


def _csv(names: dict, order: tuple[int, ...]) -> str:
    return _CSV_HEAD + "".join(_ROW[i].format(*names[i]) for i in order)


BEFORE = {
    "set.m3u8": "#EXTM3U\n#EXTINF:200,Άγνωστος καλλιτέχνης - 02 - x.mp3\n/music/lib/loose/02 - x.mp3\n"
                "#EXTINF:421,vapor trail - night drive (original mix)\n/music/lib/vapor/01 night drive.mp3\n"
                "#EXTINF:61,Solo Act - Plain\n/music/lib/solo/plain.mp3\n",
    "all.m3u8": "#EXTM3U\n#EXTINF:200,Άγνωστος καλλιτέχνης - 02 - x.mp3\n/music/lib/loose/02 - x.mp3\n"
                "#EXTINF:61,Solo Act - Plain\n/music/lib/solo/plain.mp3\n"
                "#EXTINF:421,vapor trail - night drive (original mix)\n/music/lib/vapor/01 night drive.mp3\n"
                "#EXTINF:10,zed - Last By Tag\n/music/lib/b/aaa.mp3\n",
    "set.csv": _csv(_STORED, (2, 1, 3)),
    "all.csv": _csv(_STORED, (2, 3, 1, 4)),
    "set.md": "# Βραδιά\n\n**Ημερομηνία:** 2026-12-06\n**Tracks:** 3 · **Διάρκεια:** 11:22\n\n"
              "1. Άγνωστος καλλιτέχνης — 02 - x.mp3 (3:20)\n2. vapor trail — night drive (original mix) (7:01) — 145 BPM — 8A"
              " — Ρόλος: άνοιγμα — Ενέργεια: ώθηση\n"
              "3. Solo Act — Plain (1:01) — 150 BPM\n\n## Σημειώσεις\n\nΠρώτη δοκιμή.\n",
}
# The set report of a therapy library: the one from before 2026-12-07, with no role and no energy band.
THERAPY_MD = ("# Βραδιά\n\n**Ημερομηνία:** 2026-12-06\n**Tracks:** 3 · **Διάρκεια:** 11:22\n\n"
              "1. Άγνωστος καλλιτέχνης — 02 - x.mp3 (3:20)\n2. vapor trail — night drive (original mix) (7:01) — 145 BPM — 8A\n"
              "3. Solo Act — Plain (1:01) — 150 BPM\n\n## Σημειώσεις\n\nΠρώτη δοκιμή.\n")
# The same library with the switch on. «All tracks» are in the order of the written names; a set keeps its own.
SHOWN = {
    "set.m3u8": "#EXTM3U\n#EXTINF:200,Άγνωστος καλλιτέχνης - X\n/music/lib/loose/02 - x.mp3\n"
                "#EXTINF:421,Vapor Trail - Night Drive\n/music/lib/vapor/01 night drive.mp3\n"
                "#EXTINF:61,Solo Act - Plain\n/music/lib/solo/plain.mp3\n",
    "all.m3u8": "#EXTM3U\n#EXTINF:10,Able - First By Name\n/music/lib/b/aaa.mp3\n"
                "#EXTINF:61,Solo Act - Plain\n/music/lib/solo/plain.mp3\n"
                "#EXTINF:421,Vapor Trail - Night Drive\n/music/lib/vapor/01 night drive.mp3\n"
                "#EXTINF:200,Άγνωστος καλλιτέχνης - X\n/music/lib/loose/02 - x.mp3\n",
    "set.csv": _csv(_SHOWN, (2, 1, 3)),
    "all.csv": _csv(_SHOWN, (4, 3, 1, 2)),
    "set.md": "# Βραδιά\n\n**Ημερομηνία:** 2026-12-06\n**Tracks:** 3 · **Διάρκεια:** 11:22\n\n"
              "1. Άγνωστος καλλιτέχνης — X (3:20)\n2. Vapor Trail — Night Drive (7:01) — 145 BPM — 8A"
              " — Ρόλος: άνοιγμα — Ενέργεια: ώθηση\n"
              "3. Solo Act — Plain (1:01) — 150 BPM\n\n## Σημειώσεις\n\nΠρώτη δοκιμή.\n",
}


def _bytes(expected: dict[str, str]) -> dict[str, bytes]:
    return {name: text.encode("utf-8") for name, text in expected.items()}


def test_switch_off_exports_are_byte_for_byte_the_stored_names(client):
    """Name rows exist (a run was made) but the switch is off: nothing of them reaches a file."""
    assert _exports(client, _library(False)) == _bytes(BEFORE)


def test_a_therapy_set_report_is_the_report_from_before(client):
    """Roles and energy bands are the DJ profile's words: a request from a therapy library names neither."""
    set_id = _library(False)
    response = client.post("/api/export/markdown",
                           json={"set_id": set_id, "filename": "t.md", "overwrite": True, "profile": "therapy"})
    assert response.status_code == 200, response.text
    assert Path(response.json()["path"]).read_bytes() == THERAPY_MD.encode("utf-8")


def test_switch_on_exports_the_shown_names_and_no_path_moves(client):
    out = _exports(client, _library(True))
    assert out == _bytes(SHOWN)
    paths = lambda raw: [line for line in raw.decode().splitlines() if line.startswith("/")]  # noqa: E731
    assert paths(out["set.m3u8"]) == paths(BEFORE["set.m3u8"].encode())


def test_turning_the_switch_back_off_restores_the_bytes(client):
    set_id = _library(True)
    with Session(dbmod.get_engine()) as s:
        names_switch.set_on(s, False)
    assert _exports(client, set_id) == _bytes(BEFORE)


def test_the_json_export_holds_the_stored_names_whatever_the_switch_says(client):
    """The JSON is a dump of the tables that `legacy_import` reads back: a shown name there would be imported
    as the track's tag. It carries the owner's name decisions instead."""
    _library(True)
    response = client.post("/api/export/json-backup", json={"filename": "meta.json"})
    assert response.status_code == 200, response.text
    payload = json.loads(Path(response.json()["path"]).read_text(encoding="utf-8"))
    assert {t["id"]: (t["artist"] or "", t["title"] or "") for t in payload["tracks"]} == _STORED
    assert "name_decisions" in payload


def test_exports_read_no_name_while_the_switch_is_off(client, monkeypatch):
    from app.services import canonical_library

    def never(*_args, **_kwargs):
        raise AssertionError("the overlay was read with the switch off")

    set_id = _library(False)
    monkeypatch.setattr(canonical_library, "overlay", never)
    assert _exports(client, set_id) == _bytes(BEFORE)
