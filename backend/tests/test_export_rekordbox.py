"""«Εξαγωγή για Rekordbox (XML)»: the file parsed back with xml.etree. Every track, path and name here is invented;
the audio files are a few bytes written into the test's own folder."""
from __future__ import annotations

import math
import xml.etree.ElementTree as ET
from pathlib import Path
from urllib.parse import unquote

import numpy as np
from sqlmodel import Session

import app.db as dbmod
from app.models import DJSet, SavedSearch, SetTrack, Track, TrackBeatgrid, TrackCue, TrackDJProfile, TrackDownbeat
from app.services import beatgrid_detect
from app.services.exporter_rekordbox import (BEAT_TOLERANCE_S, DeckGrid, deck_grid, location, tempos,
                                             tonality)

GREEK_DIR = "Μουσική & Νύχτα #1"
GREEK_FILE = "τραγούδι 100% (live).mp3"


def _library(tmp_path: Path) -> dict:
    lib = tmp_path / "lib"
    (lib / GREEK_DIR).mkdir(parents=True)
    greek = lib / GREEK_DIR / GREEK_FILE
    greek.write_bytes(b"\xff\xfb\x90\x00" * 8)
    plain = lib / "plain.wav"
    plain.write_bytes(b"RIFF")
    sections = [10.0 + k * 60 / 145 for k in range(64)]
    sections += [sections[-1] + k * 60 / 150 for k in range(1, 65)]
    with Session(dbmod.get_engine()) as s:
        s.add_all([
            Track(id=1, absolute_path=str(greek), file_name=GREEK_FILE, extension=".mp3", artist="Άλφα & Ωμέγα",
                  title="Νύχτα <1>", album="Δίσκος", genre="Psytrance", file_size=32, duration=420.0,
                  bitrate=320_000, sample_rate=44100, bpm=145.0, key_text="8A", play_count=3),
            Track(id=2, absolute_path=str(plain), file_name="plain.wav", extension=".wav", artist="List",
                  title="Two Tempos", duration=60.0, bpm=145.0, key_analyzed="F# minor"),
            Track(id=3, absolute_path=str(lib / "gone.flac"), file_name="gone.flac", extension=".flac",
                  artist="Gone", title="Missing", duration=300.0),
        ])
        s.commit()
        s.add_all([
            TrackBeatgrid(track_id=1, source=beatgrid_detect.SOURCE, bpm=145.0, straight=True, anchor_s=0.5,
                          confidence=0.95, source_version=beatgrid_detect.LISTS_SINCE),
            TrackBeatgrid(track_id=2, source=beatgrid_detect.SOURCE, bpm=147.5, straight=False, anchor_s=10.0,
                          first_downbeat_index=2, confidence=0.9, source_version=beatgrid_detect.LISTS_SINCE,
                          beats=np.asarray(sections, dtype="<f4").tobytes()),
            TrackCue(id=11, track_id=1, position_ms=30500, kind="entry"),
            TrackCue(id=12, track_id=1, position_ms=200250, kind="exit", label="Έξοδος"),
            TrackCue(id=13, track_id=1, position_ms=100000, kind="cue"),
            TrackDJProfile(track_id=1, energy=8, set_role="opener"),
        ])
        dj_set = DJSet(title="Βραδιά στο Κάστρο")
        s.add(dj_set)
        crate = SavedSearch(name="Γέφυρες", query="artist:List")
        s.add(crate)
        s.commit()
        for position, track_id in enumerate((2, 1, 3)):
            s.add(SetTrack(set_id=dj_set.id, track_id=track_id, position=position))
        s.commit()
        return {"set": dj_set.id, "crate": crate.id, "greek": greek, "sections": sections}


def _export(client, body: dict) -> tuple[ET.Element, dict]:
    response = client.post("/api/export/rekordbox", json={**body, "overwrite": True})
    assert response.status_code == 200, response.text
    out = response.json()
    raw = Path(out["path"]).read_bytes()
    assert raw.startswith(b'<?xml version="1.0" encoding="UTF-8"?>')
    return ET.fromstring(raw), out


def _track(root: ET.Element, track_id: int) -> ET.Element:
    return root.find(f"./COLLECTION/TRACK[@TrackID='{track_id}']")


def test_a_set_and_a_crate_become_playlists_in_one_file(client, tmp_path):
    lib = _library(tmp_path)
    root, out = _export(client, {"set_ids": [lib["set"]], "crate_ids": [lib["crate"]]})
    assert root.tag == "DJ_PLAYLISTS" and root.get("Version") == "1.0.0"
    assert root.find("PRODUCT").get("Name") == "CrateMind"
    assert Path(out["path"]).name == "cratemind-rekordbox.xml"
    assert Path(out["path"]).parent == tmp_path / "out"
    collection = root.find("COLLECTION")
    assert collection.get("Entries") == "3" and len(collection) == 3  # track 2 is in both lists, written once
    top = root.find("./PLAYLISTS/NODE")
    assert (top.get("Type"), top.get("Name"), top.get("Count")) == ("0", "ROOT", "1")
    folder = top.find("NODE")
    assert (folder.get("Type"), folder.get("Name"), folder.get("Count")) == ("0", "CrateMind", "2")
    lists = folder.findall("NODE")
    assert [(n.get("Name"), n.get("Type"), n.get("KeyType"), n.get("Entries")) for n in lists] == [
        ("Βραδιά στο Κάστρο", "1", "0", "3"), ("Γέφυρες", "1", "0", "1")]
    assert [t.get("Key") for t in lists[0]] == ["2", "1", "3"]  # the set's order
    assert [t.get("Key") for t in lists[1]] == ["2"]
    assert out | {"path": None} == {"path": None, "count": 3, "playlists": 2, "grids": 2, "cues": 3, "hot_cues": 3,
                                    "missing": 1}


def test_track_fields_and_a_greek_path(client, tmp_path):
    lib = _library(tmp_path)
    root, _ = _export(client, {"track_ids": [1]})
    t = _track(root, 1)
    assert t.get("Name") == "Νύχτα <1>" and t.get("Artist") == "Άλφα & Ωμέγα" and t.get("Album") == "Δίσκος"
    assert (t.get("Kind"), t.get("Size"), t.get("TotalTime")) == ("MP3 File", "32", "420")
    assert (t.get("AverageBpm"), t.get("Tonality"), t.get("BitRate"), t.get("SampleRate")) == ("145.00", "Am", "320", "44100")
    assert t.get("PlayCount") == "3" and t.get("Genre") == "Psytrance"
    assert t.get("Comments") == "Ρόλος: άνοιγμα · Ενέργεια: ώθηση"
    url = t.get("Location")
    assert url.startswith("file://localhost/") and url.isascii()
    assert "%20" in url and "%26" in url and "%23" in url and "%25" in url  # space, &, #, % encoded
    assert Path(unquote(url.removeprefix("file://localhost"))) == lib["greek"]
    playlist = root.find("./PLAYLISTS/NODE/NODE/NODE")
    assert playlist.get("Name") == "Επιλογή"


def test_a_straight_grid_starts_on_its_first_beat_with_its_place_in_the_bar(client, tmp_path):
    _library(tmp_path)
    root, _ = _export(client, {"track_ids": [1]})
    (tempo,) = _track(root, 1).findall("TEMPO")
    period = 60 / 145
    assert tempo.get("Metro") == "4/4" and tempo.get("Bpm") == "145.00"
    assert tempo.get("Inizio") == f"{0.5 - period:.3f}"  # the beat before the anchor, still after 0:00
    assert tempo.get("Battito") == "4"  # the anchor is beat 1


def test_the_users_downbeat_moves_the_bar_line(client, tmp_path):
    _library(tmp_path)
    with Session(dbmod.get_engine()) as s:
        s.add(TrackDownbeat(track_id=1, downbeat_s=0.5 + 60 / 145))  # one beat later
        s.commit()
    root, _ = _export(client, {"track_ids": [1]})
    (tempo,) = _track(root, 1).findall("TEMPO")
    assert tempo.get("Battito") == "3"


def test_a_list_grid_gets_one_tempo_per_steady_section(client, tmp_path):
    lib = _library(tmp_path)
    root, _ = _export(client, {"track_ids": [2]})
    t = _track(root, 2)
    assert t.get("Tonality") == "F#m" and t.get("Kind") == "WAV File"
    rows = [(float(e.get("Inizio")), e.get("Bpm"), e.get("Battito")) for e in t.findall("TEMPO")]
    # A run that hands over to the next takes the hundredth at or below its tempo (no beat drawn twice), so the
    # first section may read 144.99; the last one, which hands over to nothing, takes the nearest.
    assert rows[0][1] in ("144.99", "145.00") and rows[1][1] == "150.00"
    assert (rows[0][0], rows[0][2]) == (10.0, "3")  # beat 0 is two beats before the list's downbeat
    assert rows[1][0] == round(lib["sections"][63], 3) and rows[1][2] == "2"  # beat 63: (63 - 2) % 4 + 1


def test_cues_are_memory_cues_and_the_pads_hot_cues(client, tmp_path):
    _library(tmp_path)
    root, _ = _export(client, {"track_ids": [1]})
    marks = _track(root, 1).findall("POSITION_MARK")
    hot = [(m.get("Num"), m.get("Start"), m.get("Name"), m.get("Red"), m.get("Green"), m.get("Blue"))
           for m in marks if m.get("Num") != "-1"]
    # No saved layout: the first eight cues in time order, as the decks' pads.
    # Each in its pad's colour (pads 1, 2, 3: cyan, chartreuse, violet), as on the decks.
    assert hot == [("0", "30.500", "Entry", "62", "216", "231"), ("1", "100.000", "", "178", "228", "107"),
                   ("2", "200.250", "Έξοδος", "185", "149", "246")]
    memory = [(m.get("Start"), m.get("Type"), m.get("Red")) for m in marks if m.get("Num") == "-1"]
    assert memory == [("30.500", "0", None), ("100.000", "0", None), ("200.250", "0", None)]


def test_a_saved_pad_layout_picks_the_hot_cues(client, tmp_path):
    _library(tmp_path)
    pads = {"1": [None, 12, None, None, None, None, 99, None]}  # cue 99 was deleted: a hole
    root, _ = _export(client, {"track_ids": [1], "pads": pads})
    hot = [(m.get("Num"), m.get("Start"), m.get("Green")) for m in _track(root, 1).findall("POSITION_MARK")
           if m.get("Num") != "-1"]
    assert hot == [("1", "200.250", "228")]  # pad 2's colour, whatever the cue's kind


def test_a_layout_the_decks_would_refuse_gives_the_default_pads(client, tmp_path):
    _library(tmp_path)
    for saved in (["12", None, None, None, None, None, None, None], [True, None, None, None, None, None, None, None],
                  [1.5, None, None, None, None, None, None, None]):
        root, _ = _export(client, {"track_ids": [1], "pads": {"1": saved}})
        hot = [m.get("Num") for m in _track(root, 1).findall("POSITION_MARK") if m.get("Num") != "-1"]
        assert hot == ["0", "1", "2"], saved  # the first eight cues in time order


def test_a_track_without_grid_or_cues_and_a_missing_file(client, tmp_path):
    _library(tmp_path)
    root, out = _export(client, {"track_ids": [3]})
    t = _track(root, 3)
    assert t.findall("TEMPO") == [] and t.findall("POSITION_MARK") == []
    assert t.get("Kind") == "FLAC File" and t.get("Tonality") == "" and t.get("AverageBpm") == "0.00"
    assert out["missing"] == 1 and out["grids"] == 0


def test_all_sets_and_refusals(client, tmp_path):
    lib = _library(tmp_path)
    root, out = _export(client, {"all_sets": True})
    assert out["playlists"] == 1 and root.find("./PLAYLISTS/NODE/NODE/NODE").get("Name") == "Βραδιά στο Κάστρο"
    assert client.post("/api/export/rekordbox", json={"set_ids": [999]}).status_code == 404
    assert client.post("/api/export/rekordbox", json={}).status_code == 400
    assert client.post("/api/export/rekordbox", json={"track_ids": [1], "filename": "../x.xml"}).status_code == 422
    # Without overwrite an existing export is never replaced.
    assert client.post("/api/export/rekordbox", json={"set_ids": [lib["set"]]}).status_code == 409


def test_nothing_is_written_beside_the_music(client, tmp_path):
    lib = _library(tmp_path)
    before = sorted(p.name for p in (tmp_path / "lib").rglob("*"))
    stat = lib["greek"].stat()
    _export(client, {"set_ids": [lib["set"]]})
    assert sorted(p.name for p in (tmp_path / "lib").rglob("*")) == before
    after = lib["greek"].stat()
    assert (after.st_mtime_ns, after.st_size, after.st_ino) == (stat.st_mtime_ns, stat.st_size, stat.st_ino)


def _rebuild(rows: list, end: float) -> list[tuple[float, int]]:
    """The beats Rekordbox would draw from TEMPO rows: (time, place in the bar)."""
    beats = []
    for i, tp in enumerate(rows):
        stop = rows[i + 1].inizio if i + 1 < len(rows) else end
        k = 0
        while tp.inizio + k * 60 / tp.bpm < stop - 1e-6:
            beats.append((tp.inizio + k * 60 / tp.bpm, (tp.battito - 1 + k) % 4 + 1))
            k += 1
    return beats


def _assert_drawn(rows: list, true: list[float], end: float, downbeat: int) -> None:
    """Rekordbox draws exactly the deck's beats: none missing, none doubled where one TEMPO hands over to the next,
    each within the tolerance (plus Inizio's three decimals) and with its place in the bar."""
    drawn = _rebuild(rows, end)
    assert len(drawn) == len(true)
    for (t, place), (k, expected) in zip(drawn, enumerate(true)):
        assert abs(t - expected) <= BEAT_TOLERANCE_S + 0.0005
        assert place == (k - downbeat) % 4 + 1


def _steady(bpm: float, anchor: float = 1.0, end: float = 420.0) -> None:
    period = 60 / bpm
    rows = tempos(DeckGrid("straight", anchor=anchor, period=period), end)
    true = [anchor + k * period for k in range(-10, int((end - anchor) / period) + 1) if 0 <= anchor + k * period < end]
    _assert_drawn(rows, true, end, downbeat=next(k for k in range(len(true)) if abs(true[k] - anchor) < 1e-9))


def test_a_tempo_between_hundredths_is_re_anchored_before_it_drifts():
    rows = tempos(DeckGrid("straight", anchor=1.0, period=60 / 145.0037), 420.0)
    assert len(rows) > 1 and all(abs(r.bpm - 145.0037) <= 0.01 for r in rows)
    _steady(145.0037)


def test_a_tempo_just_under_a_hundredth_gets_no_extra_beat_at_a_hand_over():
    # Rounded to the nearest hundredth (145.00), 144.9963 BPM draws its beats early, and each run's last drawn beat
    # fell 0-3 ms before the next TEMPO's Inizio: 1,020 beats for 1,015.
    _steady(144.9963)
    for bpm in (138.004, 141.9951, 144.9999, 145.0, 150.0049, 147.123456):
        for anchor in (0.0, 0.3337, 1.0005):
            _steady(bpm, anchor)


def test_a_steady_grid_on_a_hundredth_stays_one_tempo():
    assert len(tempos(DeckGrid("straight", anchor=0.5, period=60 / 145), 420.0)) == 1


def test_a_section_change_gets_no_extra_beat_wherever_it_starts():
    for shift in range(200):
        start = 10.0 + shift * 0.0137
        times = [start + k * 60 / 145 for k in range(64)]
        times += [times[-1] + k * 60 / 150 for k in range(1, 65)]
        end = times[-1] + 0.2  # the track ends after its last beat
        rows = tempos(DeckGrid("list", times=tuple(times), down=2), end)
        _assert_drawn(rows, times, end, downbeat=2)


def test_tonality_and_location_helpers():
    assert [tonality(k) for k in ("8A", "8B", "1A", "A minor", "Db", "?", None)] == [
        "Am", "C", "G#m", "Am", "Db", "", ""]
    assert location("/Volumes/X/a b/ά.mp3") == "file://localhost/Volumes/X/a%20b/%CE%AC.mp3"
    assert location("C:\\Music\\a b.mp3") == "file://localhost/C:/Music/a%20b.mp3"


def test_deck_grid_needs_a_stored_tempo():
    assert deck_grid("cratemind", None, True, 0.0, 0, None, 145.0, None) is None
    assert deck_grid("djay", 145.0, False, 0.0, 0, [1.0], 145.0, None) is None
    folded = deck_grid("cratemind", 72.5, True, 0.0, 0, None, 145.0, None)
    assert math.isclose(folded.period, 60 / 145)  # an octave off the shown tempo is folded, as on the decks
