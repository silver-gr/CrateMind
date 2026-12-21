"""Descriptive transition metrics over journal records. No media or catalog reads."""
from __future__ import annotations

import math
from collections import Counter

import numpy as np

from . import beatgrid_detect
from .dj_stats import key_step
from .musical_key import to_camelot

AUDIBLE_GAIN = .01
MIN_OVERLAP_MS = 100
LOW_UP_DB = -3
EQ_MOVE_DB = 1
FILTER_MOVE = .05
SIDES = ("a", "b")
BANDS = ("LOW", "MID", "HIGH", "FILTER")
MISSING_GRID = "λείπει αξιόπιστο beatgrid"
INCOMPLETE = "λείπει τμήμα της μετάβασης"
NO_PHASE = "δεν υπάρχουν δύο αξιόπιστα beatgrid στο σημείο αυτό"
NO_WEBKIT = "η ακρίβεια των 10 ms έχει μετρηθεί μόνο στην εφαρμογή για Mac"
NO_RATE = "η έξοδος ήχου δεν ήταν στα 44,1 ή στα 48 kHz"
NO_ENGINE = "ένα από τα decks δεν έπαιζε από τη μηχανή των δύο decks"
NO_LIMITER = "ο limiter δεν δούλευε με τον ίδιο τρόπο στα δύο decks"
NO_TEMPO = "το tempo ενός deck ήταν αλλαγμένο πάνω από 4%"
NO_LEVEL = "δεν βρέθηκε αντίστοιχη αναφορά ηχογράφησης"
# Digital master, synthetic stereo transients. Only measured paths may expose offsets: the stretcher through the master
# tap in WebKit at 44.1 and 48 kHz (p95 1.84 ms), and the direct path of «Καθαρή αναπαραγωγή στο 0%», alone or beside
# the stretcher, through the same processors at both rates (frontend/tests/mixMetrics.test.ts).
PRECISION_MS = 10
NOISE_P95_MS = 3.0  # rounded up from the largest single error of any accepted path (2.91 ms; its p95 is 2.51 ms)
HOLE_JOIN_MS = 1000  # a hidden page's timer ticks about once a second: closer holes are one span


def _audible(d):
    if not d or d["playing"] is False or d["gain"] < AUDIBLE_GAIN:
        return False
    if d["playing"] is None or d["auto"] is None:
        return None
    return d["gain"] * d["auto"][0] >= AUDIBLE_GAIN


def _position(d, context):
    grid = context["grid"]
    if d["beat"] is None or not grid or not grid["bar_trusted"]:
        return None
    return 1 + d["beat"] / 4


def _phrase(d, context):
    lines = (context["grid"] or {}).get("phrases")
    pos = d["beat"]
    if not lines or pos is None:
        return None
    return (pos - min(lines, key=lambda beat: abs(beat - pos))) / 4


def sounding_key(ctx, d):
    code = to_camelot((ctx["key"] or "").lstrip("~"))
    if code is None or ctx["uncertain"]:
        return None
    semitones = d["shift"] if d["lock"] else 12 * math.log2(d["rate"])
    whole = math.floor(semitones + .5)  # same tie direction as Math.round in keyShift.ts
    shifted = (int(code[:-1]) - 1 + 7 * whole) % 12 + 1
    return {"code": f"{shifted}{code[-1]}", "cents": round((semitones - whole) * 100, 1),
            "shift": d["shift"], "lock": d["lock"], "rate": d["rate"]}


def _phase(frame, info, reference):
    a, b = frame["a"], frame["b"]
    if frame.get("webkit") is not True:
        return None, NO_WEBKIT
    if frame.get("hz") not in (44100, 48000):
        return None, NO_RATE
    if frame["clock"] is None or not a["engine"] or not b["engine"]:
        return None, NO_ENGINE
    # The limiter delays its deck by exactly the latency on record, so an equal one cancels out.
    if a["latency"] != b["latency"] or a["latency"] > .006:
        return None, NO_LIMITER
    for side in SIDES:
        d, grid = frame[side], info[side]["grid"]
        if not (.96 <= d["rate"] <= 1.043):
            return None, NO_TEMPO
        if not grid or d["beat"] is None or not d["period"] or d["period"] <= 0:
            return None, NO_PHASE
        if not d["phase_ok"]:
            return None, "μη επιβεβαιωμένος χρονισμός ή ενεργό εφέ"
        if grid["source"] != "djay" and not (grid["source"] == "cratemind"
                and (grid["confidence"] or 0) >= beatgrid_detect.MIN_CONFIDENCE):
            return None, NO_PHASE
    # Count the coarser of the grids. A fold is relative to the locked deck, not always B.
    if frame["sync"]:
        fold = frame["fold"]
        if fold not in (.5, 1, 2):
            return None, "δεν έχει καταγραφεί η αναλογία του Sync"
        ratio = fold if frame["sync"] == "A" else 1 / fold
    else:
        ratio = a["period"] / a["rate"] / (b["period"] / b["rate"])
        ratio = min((.5, 1, 2), key=lambda f: abs(math.log(ratio / f)))
    ca, cb = min(1, ratio), min(1, 1 / ratio)
    pa, pb = a["period"] / (ca * a["rate"]), b["period"] / (cb * b["rate"])
    if max(pa, pb) / min(pa, pb) > 1.08:
        return None, "αβέβαιη αναλογία tempo"
    # If B has less phase progress, its beat is late.
    return ((a["beat"] * ca - b["beat"] * cb + .5) % 1 - .5, (pa if reference == "a" else pb) * 1000), None


def _bin(v):
    return int(math.copysign(math.floor(abs(v) / PRECISION_MS + .5) * PRECISION_MS, v))


def phase_summary(points, duration, reason):
    if not points or reason:
        return None, None, reason or NO_PHASE
    times, phases, periods = np.asarray(points, dtype=float).T
    # Median around a circular centre avoids reporting zero for a cluster straddling half a beat.
    vector = np.mean(np.exp(2j * np.pi * phases))
    if abs(vector) < .1:
        return None, None, "δεν υπάρχει σαφής κεντρική απόκλιση"
    centre = np.angle(vector) / (2 * np.pi)
    median = (np.median((phases - centre + .5) % 1 - .5) + centre + .5) % 1 - .5
    offset = _bin(median * np.median(periods))
    if duration < 2000 or times[-1] - times[0] < 1850:
        return offset, None, "χρειάζονται δύο πλήρη δευτερόλεπτα"
    unwrapped = np.unwrap(phases, period=1)
    delta = np.median(unwrapped[times >= duration - 1000]) - np.median(unwrapped[times < 1000])
    return offset, _bin(delta * np.median(periods)), None


class Overlap:
    """One running overlap. Keep only the phase series, ranges and endpoints."""
    def __init__(self, frame, info, starts, partial):
        self.first = self.last = frame
        self.info = info
        self.reference = "b" if starts["b"] < starts["a"] else "a"
        self.partial = partial  # the start was not seen
        self.broken = False  # a hole inside
        self.bars = self.low = self.synced = 0.
        self.periods_known = True
        self.phase = []
        self.reason = None
        self.followers = set()
        self.ranges = {}
        self.relations = set()
        self.keys = {}
        self.observe(frame)

    def advance(self, t):
        dt = t - self.last["t"]
        if self.last["sync"]:
            self.synced += dt
        d = self.last[self.reference]
        if not d["period"] or d["period"] <= 0:
            self.periods_known = False
        else:
            bars = dt * d["rate"] / (4000 * d["period"])
            self.bars += bars
            if all(self.last[k]["eq"][0] + self.last[k]["auto"][1] >= LOW_UP_DB for k in SIDES):
                self.low += bars

    def observe(self, frame, hole=False):
        if hole:  # the same two loads are heard on both sides of it: one overlap, whose totals stay unknown
            self.broken = True
        else:
            self.advance(frame["t"])
        self.last = frame
        if frame["sync"]:
            self.followers.add(frame["sync"])
        point, problem = _phase(frame, self.info, self.reference)
        if point:
            self.phase.append((frame["t"] - self.first["t"], *point))
        else:
            self.reason = self.reason or problem
        codes = []
        for side in SIDES:
            d = frame[side]
            key = sounding_key(self.info[side], d)
            codes.append(key["code"] if key else None)
            self.keys.setdefault(side, [key, key])[1] = key
            for source, controls in (("manual", [*d["eq"], d["filter"]]), ("auto", d["auto"][1:])):
                for band, value in zip(BANDS, controls, strict=True):
                    bounds = self.ranges.setdefault((side, source, band), [value, value])
                    bounds[0] = min(bounds[0], value)
                    bounds[1] = max(bounds[1], value)
        self.relations.add(key_step(*codes))

    def finish(self, end, clipped, boundary):
        start = self.first["t"]
        duration = end - start
        if duration < MIN_OVERLAP_MS or self.first is self.last:
            return None
        self.advance(end)
        partial = self.partial or self.broken or clipped
        offset, drift, reason = phase_summary(self.phase, duration, INCOMPLETE if partial else self.reason)
        metrics, missing = {}, {}

        def put(key, value, why=INCOMPLETE):
            metrics[key] = round(float(value), 4) if value is not None else None
            if value is None:
                missing[key] = why

        measured = self.periods_known and not partial
        put("bars", self.bars if measured else None, INCOMPLETE if partial else MISSING_GRID)
        put("low", self.low if measured else None, INCOMPLETE if partial else MISSING_GRID)
        put("sync", 100 * self.synced / duration if not partial else None)
        put("offset", offset, reason)
        put("drift", drift, reason)
        put("level", None, NO_LEVEL)
        decks = {}
        for side in SIDES:
            ctx = self.info[side]
            first, last = self.first[side], self.last[side]
            put(f"tempo_{side}", 100 * (last["rate"] / first["rate"] - 1) if not partial else None)
            endpoint = boundary[side] if boundary and boundary[side] and boundary[side]["ref"] == first["ref"] else last
            for edge, d, unknown in (("start", first, self.partial), ("end", endpoint, clipped)):
                put(f"bar_{side}_{edge}", None if unknown else _position(d, ctx),
                    INCOMPLETE if unknown else "αβέβαιη αρχή bar ή θέση")
                put(f"phrase_{side}_{edge}", None if unknown else _phrase(d, ctx),
                    INCOMPLETE if unknown else "λείπει μετρημένη γραμμή φράσης ή θέση")
            decks[side] = {k: ctx[k] for k in ("artist", "title", "track", "token")}
            decks[side]["keys"] = self.keys[side]
            decks[side]["rates"] = [first["rate"], last["rate"]]
            for source in ("manual", "auto"):
                decks[side][source] = [band for (s, src, band), (lo, hi) in self.ranges.items()
                                       if s == side and src == source and hi - lo >=
                                       (FILTER_MOVE if band == "FILTER" else EQ_MOVE_DB)]
        return dict(start=start, end=end, partial=partial, reference=self.reference, decks=decks, metrics=metrics,
                    missing=missing, sync=sorted(self.followers), relations=sorted(self.relations),
                    run=self.first["run"])


def transitions(records):
    """Streaming detector. Unknown boundaries cannot be used to calculate whole-transition totals. A hole in the log
    ends an overlap only when the next sample does not find the same two loads heard together."""
    contexts, starts = {}, {}
    current = previous = run = None
    hole = False
    rows, gaps = [], []

    def finish(t, clipped, boundary=None):
        nonlocal current
        if current:
            row = current.finish(t, clipped, boundary)
            if row:
                rows.append(row)
        current = None

    for r in records:
        kind = r["kind"]
        if kind == "context":
            contexts[r["run"], r["ref"]] = r
            continue
        if kind == "gap":
            gaps.append({k: r.get(k) for k in ("reason", "start", "end", "count", "run", "hidden")})
            hole = True
            continue
        if kind != "sample":
            continue
        if r["run"] != run:
            if previous:
                finish(previous["t"], True)
            previous = None
            starts.clear()
            run = r["run"]
        info = {k: contexts.get((run, r[k]["ref"])) if r[k] else None for k in SIDES}
        states = {}
        for k in SIDES:
            same = bool(previous and previous[k] and r[k] and previous[k]["ref"] == r[k]["ref"])
            if hole and not same:
                starts.pop(k, None)
            state = _audible(r[k])
            if state and not info[k]:
                state = None
            if state and same and _audible(previous[k]):
                d = r[k]
                if (d["pos"] is not None and not d["loop"] and previous[k]["pos"] == d["pos"]
                        and r["t"] - previous["t"] >= 40):
                    state = None
            states[k] = state
            if state:
                starts.setdefault(k, r["t"])
            else:
                starts.pop(k, None)
        replacement = current and any(not info[k] or info[k]["ref"] != current.info[k]["ref"] for k in SIDES)
        if replacement or not all(states.values()):
            if hole and previous:
                finish(previous["t"], True)
            else:
                finish(r["t"], bool(replacement or None in states.values()), r)
        if all(states.values()):
            if current is None:
                current = Overlap(r, info, starts, hole or previous is None or bool(replacement))
            else:
                current.observe(r, hole)
        previous = r
        hole = False
    if previous:
        finish(previous["t"], True)
    return rows, gaps


def gap_spans(gaps):
    """Holes of one kind that follow each other become one span: a hidden window leaves about one a second."""
    spans = []
    for gap in gaps:
        last = spans[-1] if spans else None
        if (last and None not in (last["end"], gap["start"], gap["end"])
                and all(last[k] == gap[k] for k in ("reason", "run", "hidden"))
                and 0 <= gap["start"] - last["end"] <= HOLE_JOIN_MS):
            last["end"] = gap["end"]
            last["holes"] += 1
            last["count"] = (last["count"] or 0) + (gap["count"] or 0) or None
        else:
            spans.append({**gap, "holes": 1})
    return spans


def summary(rows):
    medians = {}
    for key in (rows[0]["metrics"] if rows else ()):
        values = [r["metrics"][key] for r in rows if r["metrics"][key] is not None]
        value = float(np.median(values)) if values else None
        if value is not None and key in ("offset", "drift"):
            value = _bin(value)
        medians[key] = {"value": value, "n": len(values)}
    reasons = {k: list(dict.fromkeys(r["missing"][k] for r in rows if k in r["missing"]))
               for k, median in medians.items() if not median["n"]}
    counts = Counter(k for r in rows for k in r["relations"])
    movement = Counter(f"{s}_{kind}_{band}" for r in rows for s in SIDES
                       for kind in ("manual", "auto") for band in r["decks"][s][kind])
    return {"count": len(rows), "medians": medians, "keys": counts, "movement": movement, "missing": reasons}
