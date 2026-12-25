"""`.claude/skills/set-health-check/scripts/check_set.py`, the checker of a finished set recording. It runs apart from
the app (`uv run`, numpy only), so it carries copies of a few of the app's values: they are compared here. Then the
whole script runs on a made-up collection with a made-up recording."""
from __future__ import annotations

import hashlib
import importlib.util
import json
import os
import re
import shutil
import sqlite3
import subprocess
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path

import numpy as np
import pytest
from sqlmodel import Session, SQLModel, create_engine

from app.api import set_transitions as api
from app.models import DJSet, SetTrack, Track
from app.schemas import SetTransitionIn
from app.services import mix_log, playback_loudness, recording_review, set_video

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / ".claude/skills/set-health-check/scripts/check_set.py"
LIB = ROOT / "frontend/src/lib"

spec = importlib.util.spec_from_file_location("check_set", SCRIPT)
check = importlib.util.module_from_spec(spec)
spec.loader.exec_module(check)

needs_ffmpeg = pytest.mark.skipif(not (shutil.which("ffmpeg") and shutil.which("ffprobe")),
                                  reason="UNKNOWN: no ffmpeg or ffprobe on PATH, so no recording was checked")


def test_its_copies_match_the_app():
    assert check.CHANNEL == mix_log._CHANNEL
    assert (check.CLIP_DBFS, check.PINNED_DBFS) == (recording_review.CLIP_DBFS, recording_review.PINNED_DBFS)
    assert check.MIN_CHAPTER_S == set_video.MIN_CHAPTER_S
    log = (LIB / "deckEventLog.ts").read_text(encoding="utf-8")
    assert dict(re.findall(r'(\w+): "([^"]+)"', re.search(r"KIND_LABEL.*?\{(.*?)\}", log)[1])) == \
        {kind: word for word, kind in check.KINDS.items()}
    assert check.OWNED in log
    assert check.AHEAD.search("Deck B · εκκίνηση · θέση 0:31.20 · ακούγεται σε 4,2 s · το deck το κρατά μετάβαση (mix)")[1] == "4,2"
    assert "`ακούγεται σε ${secondsText(e.inS)}`" in log and '.replace(".", ",")} s`' in log
    session = (LIB / "mix/mixSession.ts").read_text(encoding="utf-8")
    assert float(re.search(r"ARM_BEFORE_END_S = ([\d.]+)", session)[1]) == check.ARMED_S
    mixer = (LIB / "mixer.ts").read_text(encoding="utf-8")
    assert float(re.search(r"FILTER_DEAD_ZONE = ([\d.]+)", mixer)[1]) == check.FILTER_DEAD_ZONE
    assert "trimDb = (v: number) => clamp(v, -1, 1) * 12" in mixer
    ids = json.loads((ROOT / "native/src-tauri/tauri.preview.conf.json").read_text(encoding="utf-8"))
    assert ids["identifier"] == check.APP_ID


def test_auto_gain_matches_the_app():
    for lufs, peak in ((-7.1, 0.7), (-10.4, -0.2), (-20, -0.5), (-20, 7), (-30, -20), (-8, 7), (0.5, 1), (-70, -70)):
        assert check.auto_gain(lufs, peak, -18, True) == pytest.approx(
            playback_loudness._result("ready", lufs, peak)["gain_db"])
    ts = (LIB / "playbackLoudness.ts").read_text(encoding="utf-8")
    assert {k: int(v) for k, v in re.findall(r"const (\w+) = (-?\d+);", ts)} == {
        "SERVER_TARGET_LUFS": -18, "AUTO_GAIN_TARGET_DEFAULT": -12, "AUTO_GAIN_TARGET_MAX": -9, "MIN_GAIN_DB": -24,
        "MAX_GAIN_DB": 12, "TRUE_PEAK_CEILING_DBFS": -1, "MIN_TRUSTED_PEAK_DBFS": -70, "MAX_TRUSTED_PEAK_DBFS": 6,
        "MAX_LOUDNESS_ABOVE_PEAK_DB": 12, "SILENCE_LUFS": -70}
    assert check.auto_gain(-7, 0.6, -12, True) == -5  # the target
    assert check.auto_gain(-14, 0, -12, True) == -1  # the peak holds it
    assert check.auto_gain(-7, 7, -12, True) == -11  # a peak no one trusts: the baseline
    assert check.auto_gain(-7, 0, -12, False) == 0
    assert check.auto_gain(None, None, -12, True) is None


@pytest.mark.parametrize("starts", [[2, 200, 400], [0, 5, 300, 304, 590], [-20, 100, 100.5, 350]])
def test_chapters_match_the_youtube_package(starts):
    ids = [1, 2, 1, 3, 4][:len(starts)]
    plays = [{"t0": s, "track_id": i, "name": f"T{i}"} for s, i in zip(starts, ids)]
    app = set_video.chapters([(s, s + 150, i, f"T{i}") for s, i in zip(starts, ids)], 600)
    assert check.chapters(plays, 600, lambda t: t) == set_video.chapter_text(app).split("\n")


def test_a_silence_across_chunks_is_one_run():
    runs = check.add_runs([], np.array([0, 1, 1], bool), 0, 4)
    runs = check.add_runs(runs, np.array([1, 1, 0, 1, 0], bool), 3, 4)
    assert runs == [[1, 5]]


# --- a designed pause, a quiet breath, a fault ----------------------------------------------------------------------------
# The pauses themselves are worked out from the app's curves in frontend/tests/setHealthCheckTwin.test.ts.

NIGHT = datetime(2026, 1, 2, 20, 0, tzinfo=UTC)
CURVES = {"cut_on_one": ("enter_end", "bass_out_last", "none"), "journey": ("ring", "bass_swap_ring", "lpf_tail"),
          "bass_swap": ("carry", "bass_swap_beat", "none"), "custom": ("overlap", "three_band", "none"),
          "rise": ("overlap", "bass_swap_end", "lpf_in_hpf_out")}


def saved(preset: str, bars: int, /, **more) -> dict:
    volume, eq, filter_ = CURVES[preset]
    return {"preset": preset, "bars": bars, "volume_curve": volume, "eq_curve": eq, "filter_curve": filter_,
            "out_anchor_s": 100.0, "in_anchor_s": 20.0, "curve_points": None} | more


def hand_over(row: dict | None, begin: float = 100, end: float = 116, auto: bool = True, why: str = "") -> list[dict]:
    """Track 1 on deck A until `end`, track 2 on deck B from `begin`."""
    return [{"track_id": 1, "deck": "A", "name": "one", "bpm": None, "seg": {"st": 0, "sp": 0, "en": end, "auto": auto, "ahead": 0.0}},
            {"track_id": 2, "deck": "B", "name": "two", "row": row, "why": why, "seg": {"st": begin, "sp": 20.0, "en": 400, "auto": True, "ahead": 0.0}}]


def judged(row: dict | None, s: int, e: int, drop: float, files=(0.0, 0.0), silences=(), held=False, **more) -> tuple[str, str]:
    a, b = hand_over(row, **more)
    return check.judge({"a": a, "b": b, "s": s, "e": e, "drop": drop, "files": list(files)}, list(silences), held)


def test_three_bands_that_fade_together_are_a_designed_pause_up_to_what_they_explain():
    """The owner's «Προσαρμογή» of 2026-12-23: both tracks 13 dB down in the middle, 10 dB under one of them alone."""
    kind, why = judged(saved("custom", 8), 104, 112, 8)
    assert kind == check.DESIGNED and "«Προσαρμογή»" in why and "ως 8 s" in why
    kind, why = judged(saved("custom", 8), 104, 112, 14)
    assert kind == check.UNEXPLAINED and re.search(r"3\.\d dB πιο βαθιά απ' όσο εξηγεί", why)
    kind, why = judged(saved("custom", 8), 104, 121, 8)
    assert kind == check.UNEXPLAINED and re.search(r"7\.\d s έξω από τη θέση της", why)  # 17 s, but both tracks were turned down


def test_the_volume_under_the_three_bands_counts():
    """The same EQ over a crossfade is 3 dB deeper in the middle; over lines drawn by hand it is what they say."""
    for more in ({"volume_curve": "smooth"}, {"curve_points": {"volume": {"out": [[0, 1], [0.5, 0.7], [1, 0]], "in": [[0, 0], [0.5, 0.7], [1, 1]]}}}):
        assert judged(saved("custom", 8, **more), 104, 112, 12)[0] == check.DESIGNED
    assert judged(saved("custom", 8), 104, 112, 12)[0] == check.UNEXPLAINED


def test_a_journey_is_as_quiet_as_the_next_track_alone_and_for_its_breath_only():
    journey = saved("journey", 24)  # 8 bars, the change at 116 s, 16 bars of outro; 2 s a bar
    window = {"begin": 100, "end": 148}
    kind, why = judged(journey, 118, 123, 8, files=(-2, -9), **window)
    assert kind == check.DESIGNED and "«Ταξίδι»" in why and "ανάσα" in why and "ως 64 s" in why and "9 dB" in why
    # The next track had the level to give: the breath does not explain it.
    kind, why = judged(journey, 118, 123, 8, files=(-9, -1), **window)
    assert kind == check.UNEXPLAINED and "5.0 dB πιο βαθιά" in why
    # It lasts longer than the longest breath of the type, with the next track open all along: his to like or not, and the excess is said.
    kind, why = judged(journey, 150, 190, 8, files=(-60, -8), **window)
    assert kind == check.TASTE and "40 s και 8 dB" in why and "9.0 s έξω από τη θέση της" in why
    # Before the change the outgoing track is open.
    kind, why = judged(journey, 106, 112, 8, files=(-2, -9), **window)
    assert kind == check.UNEXPLAINED and "9.0 s έξω από τη θέση της" in why
    # A file that was not compared: the place counts, and the depth is said to be unknown.
    kind, why = judged(journey, 118, 123, 20, files=(-2, None), **window)
    assert kind == check.DESIGNED and "UNKNOWN" in why


def test_an_older_type_whose_filters_hold_the_bass_out():
    kind, why = judged(saved("rise", 8), 105, 114, 11)
    assert kind == check.DESIGNED and "«Άνοδος»" in why and "όσο μπάσο είχαν" in why


def test_a_long_quiet_breath_is_a_matter_of_taste():
    """The owner of a quiet outro over a quiet intro, 9 dB for 35 s: "a good deep breath to me. not as a hole"."""
    kind, why = judged(saved("bass_swap", 24), 104, 139, 9, end=148)
    assert kind == check.TASTE and "35 s και 9 dB" in why
    for word in ("λάθος", "σφάλμα", "διόρθω", "πρόβλημα"):
        assert word not in why
    # The same mixed by hand, with a type nobody saved.
    kind, why = judged(None, 104, 139, 9, end=148, auto=False, why="η αλλαγή έγινε με το χέρι")
    assert kind == check.TASTE and "άγνωστος τύπος (η αλλαγή έγινε με το χέρι)" in why


@pytest.mark.parametrize("missing", [0, 1])
def test_a_dip_beside_a_play_without_deck_lines_is_judged(missing):
    """The owner's Automix night of 2026-12-25, the first real recording after the three classes: the set began before
    REC, so its first play had no stretch in the deck log, and a dip beside it stopped the whole check."""
    why = "η εφαρμογή δεν έχει γραμμές των decks για εκείνη την ώρα"
    pair = hand_over(None, end=148, why=why)
    pair[missing]["seg"] = None
    kind, said = check.judge({"a": pair[0], "b": pair[1], "s": 104, "e": 139, "drop": 9, "files": [None, None]}, [], False)
    assert kind == check.TASTE and f"άγνωστος τύπος ({why})" in said
    assert check.judge({"a": pair[0], "b": pair[1], "s": 104, "e": 110, "drop": 9, "files": [None, None]}, [], False)[0] == check.UNEXPLAINED


@pytest.mark.parametrize("changed", [{"e": 110}, {"drop": 15}, {"held": True}, {"silences": [(120.0, 120.4)]}])
def test_what_is_no_breath_stays_unexplained(changed):
    kind, why = judged(**{"row": saved("bass_swap", 24), "s": 104, "e": 139, "drop": 9, "end": 148} | changed)
    assert kind == check.UNEXPLAINED and "«Αλλαγή μπάσου», που δεν κάνει παύση" in why


def test_lines_drawn_by_hand_are_not_read_as_the_curve_under_them():
    drawn = {"volume": {"out": [[0, 1], [1, 0]]}}
    kind, why = judged(saved("journey", 24, preset="custom", curve_points=drawn), 118, 123, 8, files=(-2, -9), end=148)
    assert kind == check.UNEXPLAINED and "σχεδιασμένες με το χέρι" in why


def test_the_silent_beat_of_a_cut_is_designed_and_a_longer_one_is_not():
    plays = hand_over(saved("cut_on_one", 2), 100, 102.24)  # 0.28 s a beat
    assert check.silent_beat(plays, 101.98, 102.23).startswith(f"{check.DESIGNED}: τύπος «Κοφτό στο «1»», το σιωπηλό beat")
    late = check.silent_beat(plays, 101.96, 102.86)
    assert late.startswith(check.UNEXPLAINED) and "κρατά 0.28 s, εδώ 0.62 s παραπάνω" in late
    assert "δεν έχει σιωπή εδώ" in check.silent_beat(plays, 100.2, 100.5)  # not on its beat
    assert "δεν έχει σιωπή εδώ" in check.silent_beat(hand_over(saved("bass_swap", 24)), 110, 110.3)
    assert "Άγνωστος τύπος" in check.silent_beat(hand_over(None, why="x"), 110, 110.3)
    assert check.silent_beat(hand_over(None, auto=False), 110, 110.3) is None  # by hand: as before
    assert check.silent_beat(plays, 300, 300.3) is None  # inside a track


def channel(**more) -> dict:
    return {"playing": True, "gain": 1.0, "eq": [0, 0, 0], "filter": 0.0, "auto": None} | more


def test_a_deck_left_open_is_not_held_down():
    def log(a, b):
        return {"t": np.array([10.0]), "frames": [(10.0, 0.0, a, b)]}
    cut = channel(auto=[1, -26, 0, 0, 0])
    assert check.turned_down(log(cut, channel(gain=0.4)), 10)
    assert not check.turned_down(log(cut, channel()), 10)
    assert not check.turned_down(log(cut, channel(gain=0.95)), 10)  # a crossfader a hair off its centre
    assert check.turned_down(log(cut, channel(playing=False)), 10) and not check.turned_down(log(None, None), 10)
    assert not check.turned_down(None, 10)


def catalog(path: Path, sets: dict, rows=(), changes=()) -> Path:
    """`rows`: (set, from, to, seconds after NIGHT, row); `changes`: (set, from, to, seconds, before, after)."""
    at = lambda s: (NIGHT + timedelta(seconds=s)).strftime("%Y-%m-%d %H:%M:%S.%f")  # noqa: E731
    con = sqlite3.connect(path)
    con.executescript(f"CREATE TABLE sets (id INTEGER, title TEXT); CREATE TABLE set_tracks (set_id INTEGER, position INTEGER, "
                      f"track_id INTEGER); CREATE TABLE set_transitions (set_id INTEGER, from_track_id INTEGER, to_track_id INTEGER, "
                      f"updated_at TEXT, {', '.join(check.ROW)}); CREATE TABLE audit_log (id INTEGER PRIMARY KEY, entity_type TEXT, "
                      "before_json TEXT, after_json TEXT, created_at TEXT);")
    for id_, tracks in sets.items():
        con.execute("INSERT INTO sets VALUES (?,?)", (id_, f"set {id_}"))
        con.executemany("INSERT INTO set_tracks VALUES (?,?,?)", [(id_, i, t) for i, t in enumerate(tracks)])
    for s, a, b, when, row in rows:
        points = json.dumps(row["curve_points"]) if row["curve_points"] else None
        con.execute(f"INSERT INTO set_transitions VALUES (?,?,?,?{',?' * len(check.ROW)})",
                    (s, a, b, at(when), *(points if k == "curve_points" else row[k] for k in check.ROW)))
    for s, a, b, when, *both in changes:
        texts = [json.dumps(r | {"set_id": s, "from_track_id": a, "to_track_id": b}) if r else None for r in both]
        con.execute("INSERT INTO audit_log (entity_type, before_json, after_json, created_at) VALUES ('set_transition',?,?,?)", (*texts, at(when)))
    con.commit()
    con.close()
    return path


def typed(path: Path, **more) -> tuple[str | None, str, str | None]:
    a, b = hand_over(None, **more)
    _, _, title = check.name_types(check.load_transitions(path), [a, b], NIGHT)
    return b["row"] and b["row"]["preset"], b["why"], title


def test_the_type_is_the_one_saved_when_it_played(tmp_path):
    cut, swap = saved("cut_on_one", 2), saved("bass_swap", 24)
    now = catalog(tmp_path / "now", {5: [1, 2]}, [(5, 1, 2, 40, cut)], [(5, 1, 2, 40, swap, cut)])
    assert typed(now) == ("cut_on_one", "", "set 5")  # picked while the set was playing
    later = catalog(tmp_path / "later", {5: [1, 2]}, [(5, 1, 2, 9000, swap)], [(5, 1, 2, 40, None, cut), (5, 1, 2, 9000, cut, swap)])
    assert typed(later)[0] == "cut_on_one"  # changed since: what it was then
    gone = catalog(tmp_path / "gone", {5: [1, 2]}, [], [(5, 1, 2, 9000, cut, None)])
    assert typed(gone)[0] == "cut_on_one"  # deleted since
    early = catalog(tmp_path / "early", {5: [1, 2]}, [(5, 1, 2, 9000, cut)], [(5, 1, 2, 9000, None, cut)])
    assert typed(early) == (None, "το ζευγάρι δεν είχε αποθηκευμένη μετάβαση", None)  # saved after it played
    unlogged = catalog(tmp_path / "unlogged", {5: [1, 2]}, [(5, 1, 2, 9000, cut)])
    assert typed(unlogged)[:2] == (None, "η αποθηκευμένη μετάβαση άλλαξε από τότε")
    locked = catalog(tmp_path / "locked", {5: [1, 2]}, [(5, 1, 2, 97, cut)], [(5, 1, 2, 97, swap, cut)])
    assert typed(locked)[:2] == (None, "δεν είναι σίγουρο ποια αποθηκευμένη μετάβαση έπαιξε")  # 3 s before its window


def test_a_type_is_never_guessed(tmp_path):
    cut, swap = saved("cut_on_one", 2), saved("bass_swap", 24)
    one = catalog(tmp_path / "one", {5: [1, 2]}, [(5, 1, 2, 0, cut)])
    assert typed(one, auto=False)[:2] == (None, "η αλλαγή έγινε με το χέρι")
    a, b = hand_over(None)
    a["seg"] = None
    check.name_types(check.load_transitions(one), [a, b], NIGHT)
    assert b["row"] is None and "γραμμές των decks" in b["why"]
    a, b = hand_over(None)
    b["seg"]["sp"] = 60.0  # it came in 40 s away from the saved place: a skip, or a list mix
    check.name_types(check.load_transitions(one), [a, b], NIGHT)
    assert b["row"] is None and "αποθηκευμένο σημείο" in b["why"]
    a, b = hand_over(None)
    a["bpm"] = 120  # 2 bars are 4 s, the window was 16
    check.name_types(check.load_transitions(one), [a, b], NIGHT)
    assert b["row"] is None and "αποθηκευμένο μήκος" in b["why"]
    plain = saved("bass_swap", 24, preset="auto", out_anchor_s=None, in_anchor_s=None)
    assert "«Αυτόματο»" in typed(catalog(tmp_path / "auto", {5: [1, 2]}, [(5, 1, 2, 0, plain)]))[1]
    assert typed(catalog(tmp_path / "newer", {5: [1, 2]}, [(5, 1, 2, 0, cut | {"preset": "tomorrow"})]))[0] is None
    # Two sets hold the pair with other types, and nothing tells them apart.
    two = catalog(tmp_path / "two", {5: [1, 2], 6: [1, 2]}, [(5, 1, 2, 0, cut), (6, 1, 2, 0, swap)])
    assert typed(two)[:2] == (None, "δεν είναι σίγουρο ποια αποθηκευμένη μετάβαση έπαιξε")
    # The set that was mixing holds the next pair too, and has nothing saved for this one: the other set's type is not taken.
    a, b = hand_over(None)
    c = hand_over(None, begin=390, end=500)[1] | {"track_id": 3}
    b["seg"]["en"] = 400
    mixing = catalog(tmp_path / "mixing", {5: [1, 2, 3], 6: [1, 2]}, [(6, 1, 2, 0, cut)])
    assert check.name_types(check.load_transitions(mixing), [a, b, c], NIGHT) == (2, 0, None)
    assert b["why"] == "το ζευγάρι δεν είχε αποθηκευμένη μετάβαση"


def test_it_reads_the_rows_as_the_app_writes_them(tmp_path):
    engine = create_engine(f"sqlite:///{tmp_path / 'app.sqlite'}")
    SQLModel.metadata.create_all(engine)
    cut, swap = ({"from_track_id": 1, "to_track_id": 2} | saved(*x) for x in (("cut_on_one", 2), ("bass_swap", 24)))
    with Session(engine) as session:
        session.add_all([Track(id=i, absolute_path=f"/synthetic/{i}.wav", file_name=f"{i}.wav", duration=600) for i in (1, 2)])
        session.add(DJSet(id=5, title="set 5"))
        session.commit()
        session.add_all([SetTrack(set_id=5, position=i, track_id=i + 1) for i in range(2)])
        session.commit()
        for row in (cut, swap):
            api.save_transition(5, SetTransitionIn(**row), session=session)

        def read(hours: float) -> tuple:
            a, b = hand_over(None)
            found = check.name_types(check.load_transitions(tmp_path / "app.sqlite"), [a, b], datetime.now(UTC) + timedelta(hours=hours))
            return b["row"] and b["row"]["preset"], b["why"], found
        assert read(1) == ("bass_swap", "", (1, 1, "set 5"))
        assert read(-1)[:2] == (None, "το ζευγάρι δεν είχε αποθηκευμένη μετάβαση")
        (_, first), (_, second) = check.load_transitions(tmp_path / "app.sqlite")["changes"][5, 1, 2]
        assert first is None and second == check.saved_row(cut)
        api.delete_transition(5, 1, 2, session=session)
        assert read(1)[0] is None and check.load_transitions(tmp_path / "app.sqlite")["changes"][5, 1, 2][2][1] == check.saved_row(swap)
    engine.dispose()


def test_a_collection_without_saved_transitions_is_as_before(tmp_path):
    sqlite3.connect(tmp_path / "old").close()
    assert check.load_transitions(tmp_path / "old") is None
    assert typed(tmp_path / "old")[1] == "η συλλογή δεν έχει αποθηκευμένες μεταβάσεις"


# --- the whole script --------------------------------------------------------------------------------------------------

RATE = 44100
START = datetime(2026, 1, 2, 20, 0, tzinfo=UTC)


def collection(tmp_path: Path, ext: str) -> tuple[Path, Path]:
    """3 s of nothing, track 1 for 40 s on deck A, 15 s of nothing, track 2 for 40 s on deck B 3 dB down, 4 s of nothing."""
    rng = np.random.default_rng(7)
    tone = [0.2 * np.sin(2 * np.pi * f * np.arange(40 * RATE) / RATE) + 0.05 * rng.standard_normal(40 * RATE) for f in (220, 330)]
    down = 10 ** (-3 / 20)
    quiet = lambda s: np.zeros(s * RATE)  # noqa: E731
    sounds = {"one.wav": tone[0], "two.wav": tone[1],
              "rec.wav": np.concatenate([quiet(3), tone[0], quiet(15), tone[1] * down, quiet(4)])}
    generation = tmp_path / "data/datasets/g1"
    exports = generation / "exports"
    exports.mkdir(parents=True)
    for name, x in sounds.items():
        pcm = np.repeat((x * 32767).astype("<i2")[:, None], 2, axis=1).tobytes()
        subprocess.run(["ffmpeg", "-v", "error", "-f", "s16le", "-ar", str(RATE), "-ac", "2", "-i", "-", str(tmp_path / name)],
                       input=pcm, check=True)
    rec = exports / f"CrateMind-recording-2026-01-02_20-00.{ext}"
    subprocess.run(["ffmpeg", "-v", "error", "-i", str(tmp_path / "rec.wav"), str(rec)], check=True)
    rec.with_suffix(".json").write_text(json.dumps({"version": 1, "started_at": START.isoformat()}))
    past = (datetime.now(UTC) - timedelta(minutes=5)).timestamp()
    os.utime(rec, (past, past))

    root = tmp_path / "data"
    (root / "active.json").write_text(json.dumps({"version": 1, "generation": "g1", "catalog": "catalog.sqlite"}))
    db = sqlite3.connect(generation / "catalog.sqlite")
    db.execute("CREATE TABLE tracks (id INTEGER, absolute_path TEXT, artist TEXT, title TEXT, loudness_lufs REAL, "
               "loudness_peak_db REAL, bpm_grid REAL, quality TEXT, quality_cutoff_hz INTEGER, quality_before_change TEXT)")
    db.execute("CREATE TABLE play_events (track_id INTEGER, deck TEXT, played_at TEXT, ended_at TEXT, played_seconds REAL)")
    for i, (name, a, b, *quality) in enumerate((("one", 3, 43, "ok", 20000, None), ("two", 58, 98, None, None, "transcode")), 1):
        db.execute("INSERT INTO tracks VALUES (?,?,?,?,-12,-3,180,?,?,?)", (i, str(tmp_path / f"{name}.wav"), "Synthetic", name, *quality))
        at = [(START + timedelta(seconds=s)).strftime("%Y-%m-%d %H:%M:%S.%f") for s in (a, b)]
        db.execute("INSERT INTO play_events VALUES (?,?,?,?,?)", (i, "AB"[i - 1], *at, b - a))
    db.commit()
    db.close()
    (root / "logs").mkdir()
    lines = ["4 deck events during " + rec.name]
    for deck, kind, pos, at in (("A", "εκκίνηση", 0, 3), ("A", "παύση", 40, 43), ("B", "εκκίνηση", 0, 58), ("B", "τέλος κομματιού", 40, 98)):
        lines.append(f"20:00:00.000 Deck {deck} · {kind} · θέση 0:{pos:02d}.00 · εγγραφή {at // 60}:{at % 60:02d}.00 · καμία ενέργεια χρήστη ακόμη")
    (root / "logs/cratemind.log").write_text(
        "".join(f"2026-01-02T20:01:42Z backend CrateMind decks: {line}\n" for line in lines), encoding="utf-8")
    return root, rec


def run(root: Path, *args: str) -> subprocess.CompletedProcess:
    return subprocess.run([sys.executable, str(SCRIPT), "--data", str(root), *args], capture_output=True, text=True, encoding="utf-8")


@needs_ffmpeg
@pytest.mark.parametrize("ext", ["m4a", "wav"])
def test_the_whole_check(tmp_path, ext):
    root, rec = collection(tmp_path, ext)
    before = {p: hashlib.sha256(p.read_bytes()).hexdigest() for p in tmp_path.rglob("*") if p.is_file()}

    # The check alone writes nothing.
    done = run(root, rec.name)
    assert done.returncode == 0, done.stderr
    assert "Before the first sound 3.0 s, after the last 4.0 s" in done.stdout
    assert re.search(r"- 0:4[23], 1[45]\.\d\d s: no deck was playing: dead air", done.stdout)
    assert re.search(r"\| 1 \| 0:03 \| A \| Synthetic - one \|.*\| [+-]0\.[01] \|", done.stdout)
    assert re.search(r"\| 2 \| 0:58 \| B \| Synthetic - two \|.*\| -3\.[01] \|", done.stdout)
    assert "UNKNOWN causes" in done.stdout  # no mix log
    # A file nobody measured is never passed over in silence (2026-12-22: 15 of 19 files were).
    assert re.search(r"Synthetic - two \|.*file quality UNKNOWN \(the file changed since; it was transcode\)", done.stdout)
    assert not re.search(r"Synthetic - one \|.*file quality", done.stdout)
    assert {p for p in tmp_path.rglob("*") if p.is_file()} == set(before)

    # Both ends go, the dead air stays.
    done = run(root, rec.name, "--trim")
    assert done.returncode == 0, done.stderr
    cut = rec.with_name(f"{rec.stem}-cut.{ext}")
    assert check.probe(cut)["seconds"] == pytest.approx(95, abs=0.6)  # whole packets, two silent ones kept
    assert "every kept sample identical" in done.stdout
    assert cut.with_name(f"{cut.stem}-tracklist.txt").read_text(encoding="utf-8") == "0:00 Synthetic - one\n0:55 Synthetic - two\n"

    # A second run replaces nothing.
    made = cut.read_bytes()
    again = run(root, rec.name, "--trim")
    assert again.returncode != 0 and "already there" in again.stderr and cut.read_bytes() == made

    cut.unlink()
    done = run(root, rec.name, "--trim", "--cut-dead-air")
    assert done.returncode == 0, done.stderr
    assert check.probe(cut)["seconds"] == pytest.approx(80, abs=1)
    assert "stays as it was" in done.stdout  # the first tracklist
    assert {p: hashlib.sha256(p.read_bytes()).hexdigest() for p in before} == before


def mixed_night(tmp_path: Path) -> tuple[Path, Path]:
    """Three tracks of a minute, mixed by a set: 1 to 2 over 8 bars of 2 s with the three bands of both fading together, 2 to 3 with
    «Κοφτό στο «1»» (2 bars, 0.28 s a beat)."""
    rng = np.random.default_rng(7)
    tone = [0.2 * np.sin(2 * np.pi * f * np.arange(60 * RATE) / RATE) + 0.05 * rng.standard_normal(60 * RATE) for f in (220, 330, 440)]
    out = np.zeros(int(170 * RATE))
    fade = 10 ** (-26 * np.linspace(0, 1, 16 * RATE) / 20)
    one, two, three = (x.copy() for x in tone)
    one[-16 * RATE:] *= fade
    two[:16 * RATE] *= fade[::-1]
    two[-int(0.28 * RATE):] = 0
    three[:int(2.24 * RATE)] = 0
    for at, x in ((3, one), (47, two), (104.76, three)):
        out[int(at * RATE):int(at * RATE) + len(x)] += x
    root = tmp_path / "data"
    exports = root / "datasets/g1/exports"
    exports.mkdir(parents=True)
    rec = exports / "CrateMind-recording-2026-01-02_20-00.wav"
    for target, x in ((tmp_path / "one.wav", tone[0]), (tmp_path / "two.wav", tone[1]), (tmp_path / "three.wav", tone[2]), (rec, out)):
        pcm = np.repeat((x * 32767).astype("<i2")[:, None], 2, axis=1).tobytes()
        subprocess.run(["ffmpeg", "-v", "error", "-f", "s16le", "-ar", str(RATE), "-ac", "2", "-i", "-", str(target)], input=pcm, check=True)
    rec.with_suffix(".json").write_text(json.dumps({"version": 1, "started_at": START.isoformat()}))
    past = (datetime.now(UTC) - timedelta(minutes=5)).timestamp()
    os.utime(rec, (past, past))
    (root / "active.json").write_text(json.dumps({"version": 1, "generation": "g1", "catalog": "catalog.sqlite"}))
    db = sqlite3.connect(root / "datasets/g1/catalog.sqlite")
    db.execute("CREATE TABLE tracks (id INTEGER, absolute_path TEXT, artist TEXT, title TEXT, loudness_lufs REAL, "
               "loudness_peak_db REAL, bpm_grid REAL, quality TEXT, quality_cutoff_hz INTEGER, quality_before_change TEXT)")
    db.execute("CREATE TABLE play_events (track_id INTEGER, deck TEXT, played_at TEXT, ended_at TEXT, played_seconds REAL)")
    for i, (name, deck, a, b, bpm) in enumerate((("one", "A", 3, 63, 120), ("two", "B", 47, 107, 60 / 0.28), ("three", "A", 107, 164.76, 180)), 1):
        db.execute("INSERT INTO tracks VALUES (?,?,?,?,-12,-3,?,'ok',20000,NULL)", (i, str(tmp_path / f"{name}.wav"), "Synthetic", name, bpm))
        at = [(START + timedelta(seconds=s)).strftime("%Y-%m-%d %H:%M:%S.%f") for s in (a, b)]
        db.execute("INSERT INTO play_events VALUES (?,?,?,?,?)", (i, deck, *at, b - a))
    db.commit()
    db.close()
    (root / "logs").mkdir()
    mix = " · το deck το κρατά μετάβαση (mix)"
    lines = [f"6 deck events during {rec.name}",
             "20:00:00.000 Deck A · εκκίνηση · θέση 0:00.00 · εγγραφή 0:03.00 · καμία ενέργεια χρήστη ακόμη",
             f"20:00:00.000 Deck B · εκκίνηση · θέση 0:00.00 · εγγραφή 0:43.00 · ακούγεται σε 4,0 s{mix}",
             f"20:00:00.000 Deck A · παύση · θέση 1:00.00 · εγγραφή 1:03.00{mix}",
             f"20:00:00.000 Deck A · εκκίνηση · θέση 0:00.00 · εγγραφή 1:44.76{mix}",
             f"20:00:00.000 Deck B · παύση · θέση 1:00.00 · εγγραφή 1:47.00{mix}",
             "20:00:00.000 Deck A · τέλος κομματιού · θέση 1:00.00 · εγγραφή 2:44.76 · καμία ενέργεια χρήστη ακόμη"]
    (root / "logs/cratemind.log").write_text(
        "".join(f"2026-01-02T20:02:50Z backend CrateMind decks: {line}\n" for line in lines), encoding="utf-8")
    return root, rec


@needs_ffmpeg
def test_a_mixed_night_reads_its_pauses_from_the_saved_types(tmp_path):
    root, rec = mixed_night(tmp_path)
    # Nothing saved: what sank is listed as before, with its type unknown.
    done = run(root, rec.name)
    assert done.returncode == 0, done.stderr
    assert "Τύποι μεταβάσεων γνωστοί: 0 από 2" in done.stdout
    assert re.search(r"- 1:46, 0\.\d\d s: NOT in the source file: listen to it\. Άγνωστος τύπος μετάβασης \(", done.stdout)
    assert re.search(r"- \*\*Ανεξήγητο, αξίζει να το ακούσεις\*\* · 0:5\d, \d+ s, \d+ dB κάτω, «Synthetic - one» → «Synthetic - two»\. Άγνωστος τύπος",
                     done.stdout), done.stdout
    assert "  - Τα αρχεία μόνα τους, σε όλη την ένταση: αυτό που φεύγει" in done.stdout
    assert "  - Η αιτία είναι UNKNOWN" in done.stdout

    path = root / "datasets/g1/catalog.sqlite"
    catalog(path, {5: [1, 2, 3]}, [(5, 1, 2, 10, saved("custom", 8, in_anchor_s=0.0)), (5, 2, 3, 20, saved("cut_on_one", 2, in_anchor_s=0.0))])
    before = hashlib.sha256(path.read_bytes()).hexdigest()
    done = run(root, rec.name)
    assert done.returncode == 0, done.stderr
    assert "Τύποι μεταβάσεων γνωστοί: 2 από 2 (αυτόματες αλλαγές), από το set «set 5»" in done.stdout
    assert re.search(r"- 1:46, 0\.\d\d s: Σχεδιασμένη παύση: τύπος «Κοφτό στο «1»», το σιωπηλό beat πριν από το «1» \(ως 0\.28 s\)", done.stdout), done.stdout
    assert re.search(r"- \*\*Σχεδιασμένη παύση\*\* · 0:5\d, \d+ s, \d+ dB κάτω, «Synthetic - one» → «Synthetic - two»\. Τύπος «Προσαρμογή»", done.stdout)
    assert "Ανεξήγητο" not in done.stdout and "NOT in the source file" not in done.stdout
    assert hashlib.sha256(path.read_bytes()).hexdigest() == before  # the collection is only read


@needs_ffmpeg
def test_a_cut_that_lost_sound_is_noticed(tmp_path):
    root, rec = collection(tmp_path, "wav")
    n = check.scan(rec, RATE)["n"]
    assert check.same_samples(rec, rec, [(0, n)]) == (0, 0.0)
    wrong, loudest = check.same_samples(rec, rec, [(0, 10 * RATE), (11 * RATE, n)])
    assert wrong > RATE and loudest > 0.1


@needs_ffmpeg
def test_no_recording_and_no_collection(tmp_path):
    root, rec = collection(tmp_path, "wav")
    short = run(root)  # 102 s is a test, not a set
    assert short.returncode != 0 and "Skipped, only 1:42 long" in short.stdout
    assert "No CrateMind collection" in run(tmp_path / "nowhere").stderr
