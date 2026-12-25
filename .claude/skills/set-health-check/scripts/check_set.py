#!/usr/bin/env python3
# /// script
# requires-python = ">=3.12"
# dependencies = ["numpy>=2.4"]
# ///
"""Health check of a CrateMind set recording, compared with the tracks that were played.

    uv run check_set.py [RECORDING] [--data DIR] [--trim] [--cut-dead-air]

Reads only: the recording, the tracks' own audio files, the app's catalog, its log and its mix log. The one thing it
writes, and only with --trim, is a new `<recording>-cut.<ext>` and a tracklist beside the recording. It never replaces
a file, and it deletes the cut file it just made if one kept sample differs from the recording.

What it cannot measure it prints as UNKNOWN with the reason, never as passed. A dip at a hand-over is a designed pause of
its saved type (designed_pauses.json, beside this file), a matter of taste, or unexplained; a type it cannot know it never
guesses.
"""
from __future__ import annotations

import argparse
import json
import math
import os
import re
import shutil
import sqlite3
import statistics
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from pathlib import Path

import numpy as np

APP_ID = "gr.x3lixi.cratemind.preview"
# Twins of the app's own values; backend/tests/test_set_health_check_skill.py compares them.
CLIP_DBFS, PINNED_DBFS = -0.1, -1.5  # recording_review.py
MIN_CHAPTER_S = 10  # set_video.py
CHANNEL = ("ref", "playing", "engine", "pos", "beat", "period", "phase_ok", "rate", "lock", "shift", "loop", "landing",
           "latency", "gain", "volume", "trim", "pitch", "eq", "filter", "auto", "pure")  # mix_log.py
KINDS = {"εκκίνηση": "play", "παύση": "pause", "τέλος κομματιού": "ended"}  # deckEventLog.ts
OWNED = "το deck το κρατά μετάβαση"
AHEAD = re.compile(r"ακούγεται σε ([\d,]+) s")  # deckEventLog.ts: a start the mix scheduled sounds this much later
FILTER_DEAD_ZONE = 0.03  # mixer.ts

MIN_SET_S = 600  # a shorter recording is a test, not a set
QUIET = 1e-4  # -80 dBFS: near-silence worth naming
ZERO = 1e-5  # below this nothing is left of a sound: what --trim may drop
KEEP_PACKETS = 2  # silent packets left at every cut, so the codec's overlap never reaches the music
DEAD_AIR_S = 10
DIP_DB, DIP_MIN_S, MUSIC_DB = 6.0, 5, 3.0  # a dip counts where the files themselves were within MUSIC_DB of the line
AFTER_S = 40  # a hand-made blend is often finished after the outgoing track has stopped
GAIN_NOTE_DB = 0.3

# What each type takes away on purpose. Its numbers are worked out again from the app's curves by a test.
DESIGN = json.loads(Path(__file__).with_name("designed_pauses.json").read_text(encoding="utf-8"))
DESIGNED, TASTE, UNEXPLAINED = "Σχεδιασμένη παύση", "Θέμα γούστου", "Ανεξήγητο, αξίζει να το ακούσεις"
SLACK_S, SLACK_DB = 1, 2.0  # dips are read once a second, and a level from the files' own average
BEAT_SLACK_S = 0.1  # the first sound after a silent beat has its own attack
BREATH_S, BREATH_DB = 10, 12.0  # a long quiet breath: the owner called 9 dB for 35 s "a good deep breath", not a hole
HELD_DB, HELD_FILTER = 3, 0.2  # a deck this far down is held, not playing a quiet part
ARMED_S = 8  # mixSession.ts ARM_BEFORE_END_S: a mix takes the saved transition at most this long before its window
ROW = ("preset", "bars", "volume_curve", "eq_curve", "filter_curve", "out_anchor_s", "in_anchor_s", "curve_points")

EVENT = re.compile(r"(\d\d:\d\d:[\d.]+) Deck ([AB]) · ([^·]+?) · θέση (\d+):([\d.]+) · εγγραφή (\d+):([\d.]+)(.*)")
HEADER = re.compile(r"(\S+Z) backend CrateMind decks: \d+ deck events during (.+)")
PREFIX = "backend CrateMind decks: "


def db(x) -> float:
    return 20 * math.log10(x) if x > 0 else -math.inf


def clock(s: float) -> str:
    s = max(0, int(s))
    return f"{s // 3600}:{s // 60 % 60:02d}:{s % 60:02d}" if s >= 3600 else f"{s // 60}:{s % 60:02d}"


# --- finding things ---------------------------------------------------------------------------------------------------


def data_folder(given: str | None) -> Path:
    if given or os.environ.get("CRATEMIND_DATASET_ROOT"):
        root = Path(given or os.environ["CRATEMIND_DATASET_ROOT"]).expanduser()
    elif sys.platform == "darwin":
        root = Path.home() / "Library/Application Support" / APP_ID
    else:
        root = Path(os.environ.get("APPDATA", Path.home())) / APP_ID
    if not (root / "active.json").is_file():
        sys.exit(f"No CrateMind collection in {root}. Pass its folder (the one with active.json) with --data.")
    return root


def probe(path: Path) -> dict:
    out = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "a:0", "-show_entries",
                          "stream=codec_name,sample_rate,time_base,duration:format=duration", "-of", "json", str(path)],
                         capture_output=True, text=True, encoding="utf-8").stdout
    d = json.loads(out or "{}")
    if not d.get("streams"):
        raise ValueError("ffprobe cannot read it")
    s = d["streams"][0]
    return {"codec": s["codec_name"], "rate": int(s["sample_rate"]), "time_base": s["time_base"],
            "seconds": float(s.get("duration") or d["format"]["duration"])}


def pick_recording(exports: Path, given: str | None) -> tuple[Path, dict]:
    if given:
        path = Path(given).expanduser()
        path = path if path.is_file() else exports / given
        if not path.is_file():
            sys.exit(f"No such recording: {given}")
        return path, probe(path)
    files = [p for p in exports.glob("*") if p.suffix in (".wav", ".m4a") and not p.stem.endswith("-cut")]
    for path in sorted(files, key=lambda p: p.stat().st_mtime, reverse=True):
        try:
            info = probe(path)
        except (ValueError, KeyError):
            print(f"Skipped, unreadable: {path.name}")
            continue
        if info["seconds"] >= MIN_SET_S:
            return path, info
        print(f"Skipped, only {clock(info['seconds'])} long: {path.name}")
    sys.exit(f"No recording of {MIN_SET_S // 60} minutes or more in {exports}")


def sidecar(path: Path) -> dict:
    try:
        d = json.loads(path.with_suffix(".json").read_text(encoding="utf-8"))
        d["started_at"] = datetime.fromisoformat(d["started_at"])
        return d if d["started_at"].tzinfo else {}
    except (OSError, ValueError, KeyError, TypeError):
        return {}


def deck_log(log: Path, path: Path, start: datetime, seconds: float) -> list[dict]:
    """The stretches each deck played, on this file's clock: st/en on the recording, sp/ep in the track."""
    names, shift, side = {path.name}, 0.0, sidecar(path)
    while side.get("follows"):  # a later part: the app logs under the first part's name and clock
        first = path.with_name(Path(str(side["follows"])).name)
        side = sidecar(first)
        if first.name in names or not side:
            break
        names.add(first.name)
        shift = (start - side["started_at"]).total_seconds()
    blocks: list[tuple[str, datetime, list]] = []
    if log.is_file():
        with log.open(encoding="utf-8", errors="replace") as f:
            for line in f:
                if head := HEADER.match(line):
                    blocks.append((head[2].strip(), datetime.fromisoformat(head[1]), []))
                elif blocks and PREFIX in line and (m := EVENT.match(line.split(PREFIX, 1)[1])):
                    blocks[-1][2].append(m)
    end = start + timedelta(seconds=seconds)
    chosen = [b for b in blocks if b[0] in names] or \
             [b for b in blocks if abs((b[1] - end).total_seconds()) < 120]  # a renamed file
    segments, open_ = [], {}
    for m in chosen[-1][2] if chosen else []:
        deck, kind = m[2], KINDS.get(m[3])
        pos, at = int(m[4]) * 60 + float(m[5]), int(m[6]) * 60 + float(m[7]) - shift
        if kind == "play" and deck not in open_:
            ahead = AHEAD.search(m[8])
            open_[deck] = {"deck": deck, "st": at, "sp": pos, "en": None, "ep": None, "auto": OWNED in m[8],
                           "ahead": float(ahead[1].replace(",", ".")) if ahead else 0.0}
            segments.append(open_[deck])
        elif kind in ("pause", "ended") and deck in open_:
            open_.pop(deck).update(en=at, ep=pos, auto=OWNED in m[8])
    return [s for s in segments if s["st"] < seconds and (s["en"] is None or s["en"] > 0)]


def load_plays(catalog: Path, start: datetime, seconds: float) -> list[dict]:
    con = sqlite3.connect(f"{catalog.resolve().as_uri()}?mode=ro", uri=True, timeout=10)
    con.row_factory = sqlite3.Row
    try:
        rows = con.execute(
            "SELECT p.track_id, p.deck, p.played_at, p.ended_at, p.played_seconds, t.absolute_path AS path, t.artist, "
            "t.title, t.loudness_lufs AS lufs, t.loudness_peak_db AS peak, t.bpm_grid AS bpm, t.quality, "
            "t.quality_before_change AS quality_before, "
            "t.quality_cutoff_hz AS cutoff FROM play_events p JOIN tracks t ON t.id = p.track_id "
            "WHERE julianday(p.played_at) BETWEEN julianday(?) AND julianday(?) ORDER BY julianday(p.played_at)",
            ((start - timedelta(hours=2)).strftime("%F %T"),
             (start + timedelta(seconds=seconds)).strftime("%F %T"))).fetchall()
    finally:
        con.close()
    out = []
    for r in map(dict, rows):
        t0 = (datetime.fromisoformat(r["played_at"]).replace(tzinfo=UTC) - start).total_seconds()
        t1 = ((datetime.fromisoformat(r["ended_at"]).replace(tzinfo=UTC) - start).total_seconds() if r["ended_at"]
              else t0 + (r["played_seconds"] or 0))
        if t1 > 0 and t0 < seconds:
            out.append(r | {"t0": t0, "t1": t1})
    return out


def pair(plays: list[dict], segments: list[dict]) -> None:
    """Give each play the stretch of its deck it overlaps the most."""
    for p in plays:
        def overlap(s):
            return min(p["t1"], s["en"] if s["en"] is not None else math.inf) - max(p["t0"], s["st"])
        best = max((s for s in segments if s["deck"] == p["deck"]), key=overlap, default=None)
        p["seg"] = best if best is not None and overlap(best) > 0 else None


# --- the saved transitions --------------------------------------------------------------------------------------------


def load_transitions(catalog: Path) -> dict | None:
    """Every set's saved transitions with what they were before each change, and which tracks are neighbours in it."""
    con = sqlite3.connect(f"{catalog.resolve().as_uri()}?mode=ro", uri=True, timeout=10)
    con.row_factory = sqlite3.Row
    when = lambda text: datetime.fromisoformat(text).replace(tzinfo=UTC)  # noqa: E731
    try:
        rows = {(r["set_id"], r["from_track_id"], r["to_track_id"]): (when(r["updated_at"]), saved_row(dict(r)))
                for r in con.execute("SELECT * FROM set_transitions")}
        changes: dict[tuple, list] = {}
        for r in con.execute("SELECT before_json, after_json, created_at FROM audit_log WHERE entity_type = 'set_transition' ORDER BY id"):
            before, after = (json.loads(r[k]) if r[k] else None for k in ("before_json", "after_json"))
            key = tuple((after or before)[k] for k in ("set_id", "from_track_id", "to_track_id"))
            changes.setdefault(key, []).append((when(r["created_at"]), saved_row(before)))
        order: dict[int, list] = {}
        for r in con.execute("SELECT set_id, track_id FROM set_tracks ORDER BY set_id, position"):
            order.setdefault(r["set_id"], []).append(r["track_id"])
        titles = {r["id"]: r["title"] for r in con.execute("SELECT id, title FROM sets")}
    except (sqlite3.OperationalError, KeyError, TypeError, ValueError):
        return None  # an older collection without them
    finally:
        con.close()
    pairs = {(s, *pair) for s, tracks in order.items() for pair in zip(tracks, tracks[1:])}
    return {"rows": rows, "changes": changes, "pairs": pairs | rows.keys() | changes.keys(), "titles": titles}


def saved_row(r: dict | None) -> dict | None:
    if r is None:
        return None
    points = r.get("curve_points")
    return {k: r.get(k) for k in ROW} | {"curve_points": json.loads(points) if isinstance(points, str) else points}


def saved_at(saved: dict, key: tuple, moment: datetime) -> dict | None | bool:
    """The row as it stood then; None when there was none, False when it changed since and nothing says from what."""
    for changed, before in saved["changes"].get(key, ()):
        if changed > moment:
            return before
    updated, row = saved["rows"].get(key, (moment, None))
    return row if updated <= moment else False


def name_types(saved: dict | None, plays: list[dict], start: datetime) -> tuple[int, int, str | None]:
    """Give each hand-over the transition its set had saved when it played (`row`), or the reason it is not known
    (`why`). A type is never guessed. Returns (hand-overs of the mix, those with a known type, the set's title)."""
    hands = list(zip(plays, plays[1:]))
    mixed = {(a["track_id"], b["track_id"]) for a, b in hands if a.get("seg") and a["seg"]["auto"]}
    score: dict[int, int] = {}
    for s, *pair in saved["pairs"] if saved else ():
        score[s] = score.get(s, 0) + (tuple(pair) in mixed)
    used, known = [], 0
    for a, b in hands:
        b["row"], b["why"] = None, ""
        pair, seg = (a["track_id"], b["track_id"]), b.get("seg")
        if not a.get("seg") or not seg:
            b["why"] = "η εφαρμογή δεν έχει γραμμές των decks για εκείνη την ώρα"
        elif not a["seg"]["auto"]:
            b["why"] = "η αλλαγή έγινε με το χέρι"
        elif saved is None:
            b["why"] = "η συλλογή δεν έχει αποθηκευμένες μεταβάσεις"
        else:
            # The set that was mixing is the one that holds the most of these pairs. Two alike have to agree.
            sets = [s for s in score if (s, *pair) in saved["pairs"]]
            sets = [s for s in sets if score[s] == max(score[x] for x in sets)]
            sounds = start + timedelta(seconds=seg["st"] + seg["ahead"])
            states = [saved_at(saved, (s, *pair), sounds - timedelta(seconds=back)) for s in sets for back in (ARMED_S, 0)]
            row = states[0] if states else None
            if any(x != row for x in states):
                b["why"] = "δεν είναι σίγουρο ποια αποθηκευμένη μετάβαση έπαιξε"
            elif row is False:
                b["why"] = "η αποθηκευμένη μετάβαση άλλαξε από τότε"
            elif row is None:
                b["why"] = "το ζευγάρι δεν είχε αποθηκευμένη μετάβαση"
            elif row["preset"] == "auto" and row["out_anchor_s"] is None and row["in_anchor_s"] is None:
                b["why"] = "το «Αυτόματο» διάλεξε τον τύπο εκείνη την ώρα"
            elif row["preset"] not in DESIGN["names"]:
                b["why"] = f"ο τύπος «{row['preset']}» είναι νεότερος από αυτόν τον έλεγχο"
            elif row["in_anchor_s"] is not None and seg["sp"] > 1 and abs(seg["sp"] - row["in_anchor_s"]) > 2:
                b["why"] = "το επόμενο κομμάτι δεν μπήκε στο αποθηκευμένο σημείο"
            elif row["out_anchor_s"] is not None and a["seg"]["en"] is not None and a.get("bpm") and row["bars"] \
                    and not 0.85 < (a["seg"]["en"] - seg["st"] - seg["ahead"]) / (row["bars"] * 240 / a["bpm"]) < 1.15:
                b["why"] = "η μετάβαση που έπαιξε δεν είχε το αποθηκευμένο μήκος"
            else:
                b["row"], known = row, known + 1
                used += sets
    return len([1 for a, _ in hands if a.get("seg") and a["seg"]["auto"]]), known, \
        saved["titles"].get(max(set(used), key=used.count)) if used else None


def designed(b: dict, a: dict, files: list) -> list[dict]:
    """The pauses the type of this hand-over makes: where on the recording, and how far under the line (dB, positive).
    `files`: the outgoing and the incoming file's own level against that line."""
    row = b["row"]
    if not row or not row["bars"]:
        return []  # no known type; a play with no stretch in the deck log never has one (`name_types`)
    begin, end = b["seg"]["st"] + b["seg"]["ahead"], a["seg"]["en"]
    if end is None or end <= begin:
        return []
    bar, u = (end - begin) / row["bars"], np.linspace(0, 1, 1001)
    out = []
    for p in DESIGN["pauses"]:
        if any(row[k] != v for k, v in p["when"].items()) or \
                ("volume_curve" in p["when"] and "volume" in (row["curve_points"] or {})):
            continue  # another curve, or a volume drawn by hand in its place
        power, compared, open_ = np.zeros(len(u)), True, False
        for side, own in zip(("out", "in"), files):
            left = np.interp(u, *np.array(p[side], dtype=float).T)
            left = 10 ** (left / 10) if p["unit"] == "db" else left ** 2
            compared &= own is not None or not left.any()
            open_ |= bool(left.min() == 1)
            if "volume_curve" not in p["when"]:  # an EQ pause under whatever volume the row has, or he drew
                lines = DESIGN["volumes"].get(row["volume_curve"], {}) | (row["curve_points"] or {}).get("volume", {})
                left = left * np.interp(u, *np.array(lines[side], dtype=float).T) ** 2 if side in lines else left
            power += 10 ** ((own or 0) / 10) * left
        span = p.get("span", {})
        if "beats" in span:
            s, e = end - span["beats"] * bar / 4, end
        elif "bars" in span:
            tail = next((t for bars, t in span["tails"] if row["bars"] >= bars), row["bars"] // 2)
            s, e = end - tail * bar, end + (span["bars"] - tail) * bar
        else:
            low = u[power <= 10 ** (-DIP_DB / 10)]
            lo, hi = span.get("window") or ((low[0], low[-1]) if low.size else (0, 0))
            s, e = begin + lo * (end - begin), begin + hi * (end - begin)
        if e > s:
            out.append({"says": p["says"], "s": float(s), "e": float(e), "silent": "beats" in span, "power": power, "at": begin + u * (end - begin),
                        "open": open_, "depth": "bass" if p.get("bass") else "level" if compared else None})
    return out


def judge(d: dict, silences: list[tuple[float, float]], held: bool) -> tuple[str, str]:
    """(class, why, in Greek) of one hand-over that sank. `held`: the mix log shows every playing deck turned down."""
    a, b, s, e = d["a"], d["b"], d["s"], d["e"]
    row = b["row"]
    kind = f"τύπος «{DESIGN['names'][row['preset']]}»" if row else f"άγνωστος τύπος ({b['why']})"
    tries = []
    for p in designed(b, a, d["files"]):
        if p["silent"]:
            continue  # one beat, no dip of seconds: `silent_beat` reads it
        inside = (p["at"] >= s) & (p["at"] <= e)
        deep = -10 * math.log10(max(float((p["power"][inside] if inside.any() else p["power"][-1:]).mean()), 1e-12))
        longer = max(0.0, p["s"] - s - SLACK_S) + max(0.0, e - p["e"] - SLACK_S)
        deeper = max(0.0, d["drop"] - deep - SLACK_DB) if p["depth"] else 0.0
        tries.append((longer + deeper, longer, deeper, deep, p))
    if tries:
        over, longer, deeper, deep, p = min(tries, key=lambda t: t[0])
        if not over:
            depth = {"bass": "το βάθος είναι όσο μπάσο είχαν τα κομμάτια", "level": f"περίπου {deep:.0f} dB",
                     None: "το βάθος είναι UNKNOWN: το αρχείο δεν συγκρίθηκε"}[p["depth"]]
            return DESIGNED, f"{kind}: {p['says']} (ως {p['e'] - p['s']:.0f} s, {depth})"
        more = [f"{longer:.1f} s έξω από τη θέση της"] * (longer > 0) + [f"{deeper:.1f} dB πιο βαθιά απ' όσο εξηγεί"] * (deeper > 0)
        kind += f": {p['says']} (ως {p['e'] - p['s']:.0f} s), αλλά εδώ το βύθισμα είναι {' και '.join(more)}"
    elif row:
        kind += (" με καμπύλες σχεδιασμένες με το χέρι, που ο έλεγχος δεν διαβάζει" if row["curve_points"] else
                 ", που δεν κάνει παύση από τη φύση του")
    # A type that turns both tracks down cannot leave a breath of the music's own, and neither can one that sank too deep.
    music = not tries or (p["open"] and not deeper)
    if music and e - s >= BREATH_S and d["drop"] <= BREATH_DB and not held and not any(min(e, y) > max(s, x) for x, y in silences):
        return TASTE, f"μια μακριά ήσυχη ανάσα, {e - s} s και {d['drop']:.0f} dB, χωρίς να σταματήσει ο ήχος ({kind})"
    return UNEXPLAINED, kind


def turned_down(mix: dict | None, t: float) -> bool:
    """Whether every deck that was playing then was held down, by a hand or by the mix: then the quiet is not the music's."""
    if mix is None:
        return False

    def held(c: dict) -> bool:
        auto = c["auto"] or (1, 0, 0, 0, 0)
        return min(db(c["gain"] * auto[0]), *c["eq"], *auto[1:4]) <= -HELD_DB or abs(c["filter"] + auto[4]) >= HELD_FILTER
    on = [c for c in mix["frames"][min(int(np.searchsorted(mix["t"], t)), len(mix["frames"]) - 1)][2:] if c and c["playing"]]
    return bool(on) and all(map(held, on))


def silent_beat(plays: list[dict], x: float, y: float) -> str | None:
    """What a silence of the recording owes to the hand-over it sits in, in Greek; None outside the mix's hand-overs."""
    for a, b in zip(plays, plays[1:]):
        if not (a.get("seg") and a["seg"]["auto"] and b.get("seg")) or a["seg"]["en"] is None \
                or y < b["seg"]["st"] or x > a["seg"]["en"] + 1:
            continue
        if not b["row"]:
            return f"Άγνωστος τύπος μετάβασης ({b['why']})"
        kind = f"τύπος «{DESIGN['names'][b['row']['preset']]}»"
        for p in designed(b, a, [0, 0]):
            if p["silent"] and abs(y - p["e"]) <= 1:
                over = y - x - (p["e"] - p["s"]) - BEAT_SLACK_S
                return (f"{DESIGNED}: {kind}, {p['says']} (ως {p['e'] - p['s']:.2f} s)" if over <= 0 else
                        f"{UNEXPLAINED}: {kind}, {p['says']} κρατά {p['e'] - p['s']:.2f} s, εδώ {over + BEAT_SLACK_S:.2f} s παραπάνω")
        return f"{UNEXPLAINED}: {kind}, δεν έχει σιωπή εδώ από τη φύση του"
    return None


def load_mix_log(root: Path, generation: Path, start: datetime, seconds: float) -> dict | None:
    """«Καταγραφή μίξης», when it was on: the decks' controls on the recording's clock."""
    begin = start.timestamp()
    best: dict | None = None
    for path in (*root.glob("mix-debrief/*/*/samples.jsonl"), *generation.glob("*.mix-debrief/*/samples.jsonl")):
        if path.stat().st_mtime < begin:
            continue
        frames, names = [], {}
        with path.open(encoding="utf-8", errors="replace") as f:
            for line in f:
                try:
                    r = json.loads(line)
                    if r.get("kind") == "context":
                        names[r["track"]] = (r["artist"], r["title"])
                    elif r.get("kind") == "sample" and 0 <= (t := r["t"] / 1000 - begin) <= seconds:
                        frames.append((t, r["cross"], *(dict(zip(CHANNEL, r[k], strict=True)) if r[k] else None
                                                        for k in ("a", "b"))))
                except (ValueError, KeyError, TypeError, AttributeError):
                    continue  # a torn or newer line
        if len(frames) > len(best["frames"] if best else ()):
            best = {"frames": frames, "names": names}
    if best:
        best["t"] = np.array([f[0] for f in best["frames"]])
        best["places"] = {deck: np.array([(f[0], f[i]["pos"]) for f in best["frames"]
                                          if f[i] and f[i]["playing"] and f[i]["pos"] is not None]).reshape(-1, 2).T
                          for i, deck in ((2, "A"), (3, "B"))}
    return best


# --- measuring --------------------------------------------------------------------------------------------------------


def add_runs(runs: list[list[int]], mask: np.ndarray, n: int, shortest: float) -> list[list[int]]:
    """Append this chunk's True runs (it starts at sample n), joined to one that reached its edge."""
    edges = np.flatnonzero(np.diff(np.r_[0, mask.astype(np.int8), 0]))
    for a, b in zip(edges[::2] + n, edges[1::2] + n):
        if runs and runs[-1][1] == a:
            runs[-1][1] = int(b)
        else:
            runs.append([int(a), int(b)])
    return [r for r in runs if r[1] - r[0] >= shortest or r[1] == n + len(mask)]


def scan(path: str | Path, rate: int, shortest: float = 0.05) -> dict:
    """Decode once: 10 ms peaks and powers, near-silent runs and long true silences (sample numbers), first and last
    audible sample."""
    block = rate // 100
    p = subprocess.Popen(["ffmpeg", "-v", "error", "-i", str(path), "-map", "0:a:0", "-f", "f32le", "-ac", "2",
                          "-ar", str(rate), "-"], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    peaks, powers, runs, empty, n, first, last = [], [], [], [], 0, None, None
    while raw := p.stdout.read(block * 8 * 1000):
        x = np.frombuffer(raw[:len(raw) // 8 * 8], dtype="<f4").reshape(-1, 2)
        m = np.abs(x).max(axis=1)
        if (heard := np.flatnonzero(m > ZERO)).size:
            first = n + int(heard[0]) if first is None else first
            last = n + int(heard[-1])
        runs = add_runs(runs, m < QUIET, n, shortest * rate)
        empty = add_runs(empty, m < ZERO, n, DEAD_AIR_S * rate)
        k = len(x) // block
        if k:
            y = x[:k * block].astype(np.float64).reshape(k, block, 2)
            peaks.append(np.abs(y).max(axis=(1, 2)))
            powers.append(np.stack([(y[..., 0] ** 2).mean(1), (y[..., 1] ** 2).mean(1), (y[..., 0] * y[..., 1]).mean(1)], 1))
        n += len(x)
    p.stdout.close()
    if p.wait() or not peaks:
        raise ValueError("ffmpeg could not decode it")
    return {"n": n, "rate": rate, "peak": np.concatenate(peaks), "power": np.concatenate(powers), "first": first, "last": last,
            "runs": [r for r in runs if r[1] - r[0] >= shortest * rate],
            "empty": [r for r in empty if r[1] - r[0] >= DEAD_AIR_S * rate]}


def loudness(path: Path) -> dict:
    """EBU R128 totals, and the momentary loudness every 100 ms."""
    with tempfile.TemporaryFile() as out:
        p = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-i", str(path), "-map", "0:a:0", "-af",
                            "ebur128=peak=true+sample:metadata=1,ametadata=mode=print:key=lavfi.r128.M:file=-",
                            "-f", "null", os.devnull], stdout=out, stderr=subprocess.PIPE)
        out.seek(0)
        m = np.array([float(line.split(b"=")[1]) for line in out if line.startswith(b"lavfi.r128.M=")])
    tail = p.stderr.decode("utf-8", "replace").rsplit("Summary:", 1)[-1]
    peaks = re.findall(r"Peak:\s*(\S+) dBFS", tail)
    return {"m": m, "i": float(re.search(r"I:\s*(\S+) LUFS", tail)[1]), "lra": float(re.search(r"LRA:\s*(\S+) LU", tail)[1]),
            "sample_peak": float(peaks[0]), "true_peak": float(peaks[1])}


def gated(m: np.ndarray) -> float | None:
    m = m[m > -70]
    if not m.size:
        return None
    power = 10 ** (m / 10)
    return 10 * math.log10(power[m > 10 * math.log10(power.mean()) - 10].mean())


def auto_gain(lufs: float | None, peak: float | None, target: int, enabled: bool) -> float | None:
    """playback_loudness.py's baseline, then playbackLoudness.ts's higher target."""
    if not enabled:
        return 0.0
    if lufs is None or peak is None:
        return None
    if lufs > 0:
        return 0.0
    gain = -18 - lufs
    if peak <= 6:
        gain = min(gain, -1 - peak)
    if lufs <= -18:
        gain = max(gain, 0.0)
    gain = max(-24.0, min(12.0, gain))
    if target == -18 or lufs <= -70 or not -70 < peak <= 6 or peak < lufs - 12:
        return gain
    return max(gain, min(target - lufs, -1 - peak, 12))


def gain_settings(root: Path) -> tuple[int, bool, bool]:
    """(target, on, known). The settings are today's, not necessarily the ones of that night."""
    try:
        prefs = json.loads(json.loads((root / "preferences.json").read_text(encoding="utf-8"))["cratemind:prefs:v1"])
        return int(prefs.get("autoGainTargetLufs", -12)), bool(prefs.get("autoGain", True)), True
    except (OSError, ValueError, KeyError, TypeError):
        return -12, True, False


def level(power: np.ndarray, a: float, b: float) -> float:
    part = power[max(0, int(a * 100)):max(0, int(b * 100))]
    return float(part[:, :2].mean()) if len(part) else 0.0


class Match:
    """Where a play's own file stood at a moment of the recording: from the mix log, else counted back from where its
    deck stopped (the mix may enter a track part-way in, so its start says little; a jump then goes unseen)."""

    def __init__(self, seg: dict, src: dict, gain_db: float, mix: dict | None):
        self.seg, self.src, self.gain, self.rate = seg, src, 10 ** (gain_db / 10), 1.0
        t, pos = mix["places"][seg["deck"]] if mix else (np.array([]), np.array([]))
        inside = (t >= seg["st"]) & (t <= seg["en"])
        self.places = (t[inside], pos[inside]) if inside.sum() > 50 else None

    def at(self, t: float) -> float:
        if self.places:
            return float(np.interp(t, *self.places))
        return self.seg["ep"] - (self.seg["en"] - t) * self.rate

    def expected(self, a: float, b: float) -> float:
        a, b = max(a, self.seg["st"]), min(b, self.seg["en"])
        middle = self.at((a + b) / 2)
        return level(self.src["power"], middle - (b - a) / 2, middle + (b - a) / 2) * self.gain if b > a else 0.0

    def difference(self, power: np.ndarray, a: float, b: float) -> float | None:
        """Median (recording - file with its Auto Gain) in dB over 20 s pieces; None when the pieces disagree."""
        best = None
        played = (self.seg["ep"] - self.seg["sp"]) / max(1.0, self.seg["en"] - self.seg["st"])
        for rate in (1.0,) if self.places else (1.0, played):
            self.rate = rate
            d = [10 * math.log10(level(power, t, t + 20) / e) for t in np.arange(a, b - 20, 20)
                 if (e := self.expected(t, t + 20)) > 1e-6 and level(power, t, t + 20) > 0]
            if d:
                mid = statistics.median(d)
                spread = statistics.median(abs(x - mid) for x in d)
                if best is None or spread < best[0] - 0.05:
                    best = (spread, rate, mid)
        self.rate = best[1] if best else 1.0
        return best[2] if best and best[0] <= 1 else None


def longest(mask: np.ndarray) -> tuple[int, int]:
    e = np.flatnonzero(np.diff(np.r_[0, mask.astype(np.int8), 0]))
    return max(zip(e[::2], e[1::2]), key=lambda r: r[1] - r[0], default=(0, 0))


def controls(mix: dict | None, a: float, b: float, deck: str) -> list[str]:
    """What was off its neutral place on a deck between two moments, in words (medians)."""
    if mix is None:
        return []
    rows = [(f[1], f["AB".index(deck) + 2]) for f in mix["frames"][np.searchsorted(mix["t"], a):np.searchsorted(mix["t"], b)]]
    rows = [(x, c) for x, c in rows if c and c["playing"]]
    if not rows:
        return []
    mid = lambda get: statistics.median(get(x, c) for x, c in rows)  # noqa: E731
    out, cross = [], mid(lambda x, c: x)
    if abs(cross) > 0.01 and mid(lambda x, c: c["gain"]) < 0.99 * mid(lambda x, c: c["volume"]) ** 2:
        out.append(f"crossfader {cross:+.2f} (0 is the centre)")
    if (v := mid(lambda x, c: c["volume"])) < 0.99:
        out.append(f"channel fader {v:.2f}")
    if abs(v := 12 * mid(lambda x, c: c["trim"])) >= GAIN_NOTE_DB:  # mixer.ts trimDb: the knob's -1..1 is 12 dB each way
        out.append(f"TRIM {v:+.1f} dB")
    if abs(v := mid(lambda x, c: c["filter"])) >= FILTER_DEAD_ZONE:
        out.append(f"FILTER {v:+.2f}")
    out += [f"{band} {v:+.0f} dB" for i, band in enumerate(("LOW", "MID", "HIGH")) if abs(v := mid(lambda x, c: c["eq"][i])) > 0.5]
    auto = [mid(lambda x, c: (c["auto"] or (1, 0, 0, 0, 0))[i]) for i in range(5)]
    moved = [f"level {auto[0]:.2f}"] if auto[0] < 0.99 else []
    moved += [f"{band} {v:+.0f} dB" for band, v in zip(("LOW", "MID", "HIGH"), auto[1:4]) if abs(v) > 0.5]
    moved += [f"filter {auto[4]:+.2f}"] if abs(auto[4]) > 0.02 else []
    return out + ([f"automatic: {', '.join(moved)}"] if moved else [])


def dips(rec: dict, plays: list[dict], seconds: float) -> list[dict]:
    """Stretches in and just after a hand-over far under both neighbours, while the two files had the level to give."""
    per_s = np.array([level(rec["power"], t - 1, t + 2) for t in range(int(seconds))])
    out = []
    for a, b in zip(plays, plays[1:]):
        refs = [x["rms"] for x in (a, b) if x.get("rms")]
        if not refs or a["en"] <= b["st"]:
            continue
        ref, lo = min(refs), int(b["st"])
        hi = int(min(a["en"] + AFTER_S, seconds - 5, *(p["st"] for p in plays if p["st"] > b["st"])))
        low = np.zeros(int(seconds), bool)
        for t in range(lo, hi):
            known = [p["match"] for p in (a, b) if p.get("match")]
            made = sum(m.expected(t - 1, t + 2) for m in known)
            quiet = 10 * math.log10(max(per_s[t], 1e-12)) < ref - DIP_DB
            low[t] = quiet and (len(known) < 2 or 10 * math.log10(max(made, 1e-12)) >= ref - MUSIC_DB)
        for t in range(lo + 1, hi - 1):  # one second above the line does not end a dip
            low[t] = low[t] or (low[t - 1] and low[t + 1])
        s, e = longest(low)
        if e - s >= DIP_MIN_S:
            out.append({"a": a, "b": b, "s": s, "e": e, "drop": ref - 10 * math.log10(max(level(rec["power"], s, e), 1e-12)),
                        "files": [10 * math.log10(max(p["match"].expected(s, e), 1e-12)) - ref if p.get("match") else None
                                  for p in (a, b)]})
    return out


# --- the cut file -----------------------------------------------------------------------------------------------------


def cut_plan(path: Path, info: dict, rec: dict, dead_air: list[list[int]]) -> tuple[list[tuple[int, int]], str, str]:
    """(kept sample ranges, the drop expression, the timestamp expression). Whole packets, silence only."""
    if info["time_base"] != f"1/{info['rate']}":
        raise ValueError(f"packet times in {info['time_base']}, not in samples")
    out = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "a:0", "-show_entries", "packet=pts,duration", "-of",
                          "csv=p=0", str(path)], capture_output=True, text=True).stdout.split()
    packets = np.array([[int(v) for v in line.split(",")[:2]] for line in out])
    begin, end = packets[:, 0], packets.sum(axis=1)
    where = lambda sample: int(np.searchsorted(end, sample, side="right"))  # noqa: E731  the packet holding a sample
    head = max(0, where(rec["first"]) - KEEP_PACKETS)
    tail = min(len(packets) - 1, where(rec["last"]) + KEEP_PACKETS)
    drops, kept, at = [f"lt(pts,{begin[head]})", f"gt(pts,{begin[tail]})"], [], int(begin[head])
    shift = [f"{begin[head]}"]
    for a, b in dead_air:
        i, j = where(a) + 1 + KEEP_PACKETS, where(b) - 1 - KEEP_PACKETS
        drops.append(f"between(pts,{begin[i]},{begin[j]})")
        kept.append((at, int(begin[i])))
        at = int(end[j])
        shift.append(f"if(gte(TS,{at}),{at - int(begin[i])},0)")
    kept.append((at, int(end[tail])))
    return kept, "+".join(drops), "TS-" + "-".join(shift)


def write_cut(path: Path, info: dict, target: Path, drop: str, stamp: str) -> None:
    if shutil.disk_usage(path.parent).free < path.stat().st_size * 1.1:
        raise ValueError("not enough free space for a second copy")
    esc = lambda s: s.replace(",", "\\,")  # noqa: E731
    more = ["-movflags", "+faststart"] if path.suffix == ".m4a" else ["-rf64", "auto"]
    subprocess.run(["ffmpeg", "-v", "error", "-n", "-i", str(path), "-map", "0:a:0", "-c", "copy", "-bsf:a",
                    f"noise=drop='{esc(drop)}',setts=ts='{esc(stamp)}'", *more, str(target)], check=True)


def same_samples(path: Path, target: Path, kept: list[tuple[int, int]]) -> tuple[int, float]:
    """(samples that differ or are missing, the loudest sample dropped): the whole of both files, decoded."""
    def pcm(p):
        return subprocess.Popen(["ffmpeg", "-v", "error", "-i", str(p), "-map", "0:a:0", "-f", "f32le", "-ac", "2", "-"],
                                stdout=subprocess.PIPE)
    a, b = pcm(path), pcm(target)
    n, wrong, loudest = 0, 0, 0.0
    while raw := a.stdout.read(8 << 20):
        x = np.frombuffer(raw, dtype="<f4").reshape(-1, 2)
        keep = np.zeros(len(x), bool)
        for s, e in kept:
            keep[max(0, s - n):max(0, e - n)] = True
        want, left = x[keep], x[~keep]
        got = np.frombuffer(b.stdout.read(want.size * 4), dtype="<f4")
        size = min(got.size, want.size)
        wrong += int((want.ravel()[:size] != got[:size]).sum()) + want.size - size
        loudest = max(loudest, float(np.abs(left).max()) if left.size else 0.0)
        n += len(x)
    wrong += len(b.stdout.read()) // 4
    a.stdout.close(), b.stdout.close()
    if a.wait() or b.wait():
        raise ValueError("ffmpeg could not decode one of the two files")
    return wrong, loudest


def chapters(plays: list[dict], length: float, moved) -> list[str]:
    """The «Πακέτο για YouTube» rules: from the moment a track was heard, the first at 0:00, none under 10 s."""
    out: list[list] = []
    for p in plays:
        at = moved(max(0.0, p["t0"]))
        if out and out[-1][1] == p["track_id"]:
            continue
        if out and at - out[-1][0] < MIN_CHAPTER_S:
            out.pop()
            if out and out[-1][1] == p["track_id"]:
                continue
        out.append([at, p["track_id"], p["name"]])
    if len(out) > 1 and length - out[-1][0] < MIN_CHAPTER_S:
        out.pop()
    if out:
        out[0][0] = 0
    return [f"{clock(at)} {name}" for at, _, name in out]


# --- the report -------------------------------------------------------------------------------------------------------


def main() -> None:
    ap = argparse.ArgumentParser(description="Health check of a CrateMind set recording.")
    ap.add_argument("recording", nargs="?", help="a file, or its name in the export folder (default: the last set)")
    ap.add_argument("--data", help="CrateMind's data folder (the one with active.json)")
    ap.add_argument("--trim", action="store_true", help="also write a new file without the silence at both ends, and a tracklist")
    ap.add_argument("--cut-dead-air", action="store_true", help=f"with --trim: also drop silences of {DEAD_AIR_S} s or more inside the set")
    args = ap.parse_args()
    if not (shutil.which("ffmpeg") and shutil.which("ffprobe")):
        sys.exit("ffmpeg and ffprobe must be on the PATH.")
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")

    root = data_folder(args.data)
    active = json.loads((root / "active.json").read_text(encoding="utf-8"))
    generation = root / "datasets" / active["generation"]
    path, info = pick_recording(generation / "exports", args.recording)
    if time.time() - path.stat().st_mtime < 10:
        sys.exit(f"{path.name} is still being written.")
    cut_file = path.with_name(f"{path.stem}-cut{path.suffix}")
    if args.trim and cut_file.exists():
        sys.exit(f"{cut_file.name} is already there; nothing was changed. Move it away for a new one, or run without --trim.")

    seconds, start = info["seconds"], sidecar(path).get("started_at")
    exact = start is not None
    start = start or datetime.fromtimestamp(path.stat().st_mtime - seconds, UTC)
    segments = deck_log(root / "logs" / "cratemind.log", path, start, seconds)
    plays = load_plays(generation / active.get("catalog", "catalog.sqlite"), start, seconds)
    pair(plays, segments)
    mixed, typed, set_title = name_types(load_transitions(generation / active.get("catalog", "catalog.sqlite")), plays, start)
    target, gain_on, gain_known = gain_settings(root)

    with ThreadPoolExecutor(6) as pool:
        r128 = pool.submit(loudness, path)
        whole = pool.submit(scan, path, info["rate"])
        mixing = pool.submit(load_mix_log, root, generation, start, seconds)
        sources = {p["track_id"]: pool.submit(scan, p["path"], 44100, 0.02) for p in plays if Path(p["path"]).is_file()}
        r128, rec, mix = r128.result(), whole.result(), mixing.result()
        for p in plays:
            seg, src = p["seg"], sources.get(p["track_id"])
            p["st"], p["en"] = (seg["st"], seg["en"] or p["t1"]) if seg else (p["t0"], p["t1"])
            p["gain"] = auto_gain(p["lufs"], p["peak"], target, gain_on)
            if seg and seg["en"] is not None and src and src.exception() is None and p["gain"] is not None:
                p["match"] = Match(seg, src.result(), p["gain"], mix)
    if rec["first"] is None:
        sys.exit(f"{path.name} is silent from end to end.")
    names = mix["names"] if mix else {}
    for p in plays:  # the mix log holds the names as the app shows them
        artist, title = names.get(p["track_id"], (p["artist"], p["title"]))
        p["name"] = " - ".join(" ".join(x.split()) for x in (artist, title or Path(p["path"]).stem) if x)

    rate = rec["rate"]
    inner = [r for r in rec["runs"] if r[0] > rec["first"] and r[1] < rec["last"]]
    dead_air = [r for r in rec["empty"] if r[0] > rec["first"] and r[1] < rec["last"]]
    trimming = args.trim and (rec["first"] > rate or rec["n"] - rec["last"] > rate or (args.cut_dead_air and dead_air))
    kept = [(0, rec["n"])]
    if trimming:
        kept, drop, stamp = cut_plan(path, info, rec, dead_air if args.cut_dead_air else [])

    def moved(t: float) -> float:
        """A moment of the recording on the clock of the file the report speaks about."""
        return sum(max(0, min(t * rate, e) - s) for s, e in kept) / rate

    def at(t: float) -> str:
        return clock(moved(t))

    length = moved(seconds)
    print(f"# {path.name}\n\nStarted {start.astimezone():%Y-%m-%d %H:%M}{'' if exact else ' (approximate: no start file)'}, "
          f"{clock(seconds)}, {info['codec']} {rate} Hz, {len(plays)} plays.")
    print(f"**Every time below is on {'the cut file: ' + cut_file.name if trimming else 'the recording itself'}.**")
    for what, ok, why in (("tracks", plays, "no plays of that time in «Ιστορικό»"),
                          ("comparison with the files", segments, "the app's log has no deck lines for this recording"),
                          ("causes", mix, "«Καταγραφή μίξης» was off or its log is gone"),
                          ("Auto Gain setting", gain_known, "preferences unreadable, the default -12 LUFS is assumed")):
        if not ok:
            print(f"- UNKNOWN {what}: {why}")
    for p in plays:
        if not Path(p["path"]).is_file():
            print(f"- UNKNOWN source of «{p['name']}»: its file is not reachable")
    if mixed:
        print(f"- Τύποι μεταβάσεων γνωστοί: {typed} από {mixed} (αυτόματες αλλαγές)" + (f", από το set «{set_title}»" if set_title else ""))

    peak = 20 * np.log10(np.maximum(rec["peak"], 1e-9))
    print(f"\n## Levels\n\n- Integrated {r128['i']:.1f} LUFS, range {r128['lra']:.1f} LU, true peak {r128['true_peak']:+.1f} dBTP, "
          f"sample peak {r128['sample_peak']:+.1f} dBFS")
    print(f"- Clipped (sample peak {CLIP_DBFS} dBFS and up): {(peak >= CLIP_DBFS).sum() / 100:.1f} s. "
          f"At the safety limiter ({PINNED_DBFS} dBFS and up): {(peak >= PINNED_DBFS).sum() / 100:.1f} s")
    p2 = rec["power"][:len(rec["power"]) // 100 * 100].reshape(-1, 100, 3).mean(axis=1)
    loud = p2[p2[:, :2].min(axis=1) > 1e-6]
    if len(loud):
        corr = loud[:, 2] / np.sqrt(loud[:, 0] * loud[:, 1])
        print(f"- Left/right balance {10 * math.log10(loud[:, 0].mean() / loud[:, 1].mean()):+.2f} dB, correlation median "
              f"{np.median(corr):.2f}, {(corr < 0).sum()} s below zero")
    minutes = [gated(r128["m"][i:i + 600]) for i in range(0, len(r128["m"]), 600)]
    print("- LUFS of each minute of the recording: " + " ".join("-" if v is None else f"{v:.1f}" for v in minutes))


    print(f"\n## Silence\n\n- Before the first sound {rec['first'] / rate:.1f} s, after the last {(rec['n'] - 1 - rec['last']) / rate:.1f} s")
    for a, b in inner:
        a, b = a / rate, b / rate
        on = [p for p in plays if p["st"] <= a + 1 and p["en"] >= b - 1]
        same = [p for p in on if p.get("match") and any(
            v - u >= (b - a) / 2 * 44100 and u / 44100 < p["match"].at(b) + 1 and v / 44100 > p["match"].at(a) - 1
            for u, v in p["match"].src["runs"])]
        why = (f"in the file of «{same[0]['name']}» too: music, not a fault" if same
               else "no deck was playing: dead air" if segments and not on
               else "NOT in the source file: listen to it" if on and all(p.get("match") for p in on)
               else "UNKNOWN whether the source has it")
        owed = None if same else silent_beat(plays, a, b)
        print(f"- {at(a)}, {b - a:.2f} s: {owed if owed and owed.startswith(DESIGNED) else why + (f'. {owed}' if owed else '')}")
        for p in on if not same else ():
            if hands := controls(mix, a, b, p["deck"]):
                print(f"  - Deck {p['deck']} meanwhile: {', '.join(hands)}")

    print(f"\n## Tracks (alone on the output; Auto Gain target {target} LUFS{'' if gain_on else ', Auto Gain off'})\n")
    print("| # | At | Deck | Track | LUFS | File vs mix, dB | Note |\n|---|---|---|---|---|---|---|")
    playing = np.zeros((len(plays), int(seconds) + 1), bool)
    for i, p in enumerate(plays):
        playing[i, max(0, math.ceil(p["st"])):max(0, int(p["en"]))] = True
    per_deck: dict[str, list] = {}
    for i, p in enumerate(plays):
        a, b = longest(playing[i] & (playing.sum(axis=0) == 1))
        p["solo"], p["lufs_mix"], p["diff"] = (a + 2, b - 2), None, None
        if b - a >= 16:
            p["lufs_mix"] = gated(r128["m"][(a + 2) * 10:(b - 2) * 10])
            p["rms"] = 10 * math.log10(max(level(rec["power"], a + 2, b - 2), 1e-12))
            p["diff"] = p["match"].difference(rec["power"], a + 2, b - 2) if p.get("match") else None
        if p["diff"] is not None:
            per_deck.setdefault(p["deck"], []).append(p)
    usual = {deck: statistics.median(p["diff"] for p in rows) for deck, rows in per_deck.items()}
    for i, p in enumerate(plays):
        lufs, diff, note = p["lufs_mix"], p["diff"], []
        if diff is not None and abs(diff - usual[p["deck"]]) >= 2 * GAIN_NOTE_DB:
            note.append("its level was changed: " + (", ".join(controls(mix, *p["solo"], p["deck"])) or "UNKNOWN by what"))
        if p["gain"] is not None and gain_on and p["lufs"] is not None and p["lufs"] + p["gain"] < target - 0.5:
            note.append(f"its peaks hold Auto Gain at {p['lufs'] + p['gain']:.1f} LUFS")
        if p["quality"] == "transcode":
            note.append(f"file made from a lossy one, highs stop near {(p['cutoff'] or 0) / 1000:.0f} kHz")
        elif p["quality"] in ("low", "clipped", "damaged"):
            note.append(f"file quality: {p['quality']}")
        elif p["quality"] is None:
            note.append("file quality UNKNOWN" + (f" (the file changed since; it was {p['quality_before']})" if p["quality_before"] else ""))
        print(f"| {i + 1} | {at(max(0, p['t0']))} | {p['deck'] or '?'} | {p['name']} | {'short' if lufs is None else f'{lufs:.1f}'} | "
              f"{'?' if diff is None else f'{round(diff, 1) + 0.0:+.1f}'} | {'; '.join(note)} |")
    for deck, rows in per_deck.items():
        if len(rows) >= 2 and abs(usual[deck]) >= GAIN_NOTE_DB:
            p = min(rows, key=lambda p: abs(p["diff"] - usual[deck]))
            print(f"\n- **Deck {deck} played {usual[deck]:+.1f} dB against its files all along.** Controls then: "
                  f"{', '.join(controls(mix, *p['solo'], deck)) or 'UNKNOWN'}")

    print(f"\n## Βυθίσματα στις αλλαγές ({DIP_DB:.0f} dB ή παραπάνω κάτω από το πιο ήσυχο διπλανό κομμάτι, για {DIP_MIN_S} s ή παραπάνω)\n")
    found = dips(rec, plays, seconds)
    for d in found:
        a, b, middle = d["a"], d["b"], (d["s"] + d["e"]) / 2
        hands = {p["deck"]: controls(mix, middle - 1, middle + 1, p["deck"]) for p in (a, b)}
        sort, why = judge(d, [(x / rate, y / rate) for x, y in inner], turned_down(mix, middle))
        print(f"- **{sort}** · {at(d['s'])}, {d['e'] - d['s']} s, {d['drop']:.0f} dB κάτω, «{a['name']}» → «{b['name']}». "
              f"{why[0].upper()}{why[1:]}.")
        if sort != UNEXPLAINED:
            continue
        print("  - Τα αρχεία μόνα τους, σε όλη την ένταση: "
              + ", ".join(f"{who} " + ("UNKNOWN" if v is None else "είχε τελειώσει" if v < -60 else f"{v:+.0f} dB")
                          for who, v in zip(("αυτό που φεύγει", "αυτό που μπαίνει"), d["files"])))
        for deck, what in hands.items():
            if what:
                print(f"  - Deck {deck} στη μέση: {', '.join(what)}")
        if not mix:
            print("  - Η αιτία είναι UNKNOWN: η «Καταγραφή μίξης» ήταν κλειστή ή το αρχείο της λείπει")
    if not found:
        print("- Κανένα" if plays else "- UNKNOWN: δεν υπάρχουν κομμάτια στο «Ιστορικό» για να συγκριθούν")

    if not args.trim:
        return
    print("\n## Files written\n")
    if trimming:
        write_cut(path, info, cut_file, drop, stamp)
        try:
            wrong, loudest = same_samples(path, cut_file, kept)
        except ValueError:
            cut_file.unlink()
            raise
        if wrong or loudest > QUIET:
            cut_file.unlink()
            sys.exit(f"The cut was not clean ({wrong} samples differ, loudest dropped {db(loudest):.0f} dBFS), so it was removed. "
                     "The recording is untouched.")
        print(f"- {cut_file}\n  {clock(length)}, {(seconds - length):.1f} s of silence dropped, not re-encoded, every kept sample identical")
    else:
        print("- No cut file: there is under a second of silence at each end")
    listed = cut_file if trimming else path
    text = chapters(plays, length, moved)
    if not text:
        print("- UNKNOWN tracklist: no plays")
        return
    tracks = listed.with_name(f"{listed.stem}-tracklist.txt")
    try:
        with tracks.open("x", encoding="utf-8") as f:
            f.write("\n".join(text) + "\n")
        print(f"- {tracks}")
    except FileExistsError:
        print(f"- {tracks.name} was already there and stays as it was")
    print("\n" + "\n".join(text))


if __name__ == "__main__":
    main()
