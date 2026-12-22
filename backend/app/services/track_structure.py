"""A track's sections and phrase lines, measured from the low end along CrateMind's own beat grid.

NumPy only. Read-only by construction: it takes the band energies the grid detector computes and the
grid's beat times, and returns numbers.

Method (measured on real tracks, see docs/TRACK_STRUCTURE.md):
1. The low end (0-120 Hz) per beat splits into two classes, loud and quiet (Otsu threshold). The band
   below 60 Hz alone is not enough: a bass playing a higher note leaves it.
2. A loud beat is bass only when the low end also moves inside the beat, as a kick and a bass line
   make it move. A drone does not.
3. Runs shorter than two bars are merged into their neighbours: a short dropout is no section.
4. The beat where the bass comes in is an anchor. Phrase lines are counted from it, every 8 bars, up
   to the next anchor; before the first anchor they are counted backwards from it.
5. A bass stop shorter than three bars between two bass runs is a fill: it is no section, but the
   bass coming back after it is an anchor (a drop) when the bass played six bars up to it or came in
   just before it after a break; in a groove of short stops it is not. A stop after a weaker run (a
   build-up) stays a section, so the drop after it starts one. The lead-in and the closing are never fills.
6. After such a stop the kick-bass counts even without its sub, while the mid-bass (120-250 Hz) plays
   as it does under the full kick-bass and the sub returns soon.
7. A bass run that leads into a drop is a build-up, a section of its own kind. It is weaker: both its halves
   move the low end under three quarters as far as the first phrase after the entrance that ends it and under
   0.8 of the track's usual bass, and it is not louder. Or it fades in: it lies under that bass and the
   track's, its level climbs as a line and the drop starts at least as loud as it ends. Movement is read per
   bar, not per beat. The entrance is the drop: an anchor, or the end of a dip of one or two beats on the bar
   line. A stop of up to six bars between the two belongs to the build-up; before bass that is no build-up it
   stays a break. No count restarts inside a build-up; the entrance at its start is kept.
8. With the grid's bar line known, an anchor one beat off it moves onto it (only for counting; the
   sections stay where they were measured). Two beats off, it moves onto the bar line before or after it only
   where the low end clearly comes in there instead, and only on a bar line that is no guess.

9. Inside the resulting sections, mark persistent changes of midrange, treble and rhythm on the
   bar line. These are detail for the maps and decks. They never restart the count.
10. With a confident grid and bar line, mark bass sections whose entrances have drop evidence.
    The marker leaves the sections and the phrase count as measured above.

The beats are the track's real beats: a grid in the wrong tempo octave is folded first (`fold_beats`),
so 32 beats are 8 real bars. A global phrase grid does not hold (the phrase shifts inside tracks), and
bass-outs are too irregular to anchor anything, so neither is used.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Optional

import numpy as np

from .beatgrid_detect import BAR_LINE_SURE, FPS, _FRAME0_S, _ONSET_LEAD_S
from .structure_changes import Change, arrange, beat_power
from .tempo import SAME_TEMPO, positive_bpm

VERSION = 8                      # version 8 moves some anchors by two beats onto the bar line and stores where the sound ends
PHRASE_BEATS = 32                # 8 bars
MIN_QUALITY = 0.7                # below this the low end does not split into loud and quiet (one bell curve gives 0.64)
_MIN_BEATS = 64
_MIN_RUN = 8                     # beats: a shorter run is not a section
_FILL = 3                        # beats: a shorter bass stop is a flicker, not a fill
_PAUSE = 12                      # beats: a shorter bass stop between two bass runs is a fill, not a break
_MIN_CLASS = 0.05                # each class holds at least this share of the beats
_LATE_LINE = 8                   # a phrase line this close before the next anchor gives way to it
_STEP = 0.5                      # the bass comes in when it rises this share of the loud/quiet gap within a bar
_SLICES = 8                      # a beat is cut into this many slices to see the low end move inside it
_MOVES = 0.3                     # the low end moves when it swings this share of its usual swing on the track's loud beats
_WEAKER = 0.7                    # a bass run that moves under this share of the next one is a build-up, not the same bass
_MID_WEIGHT = 0.1                # the mid-bass counts only in a track where it swings this share of the sub's swing
_MID_LEVEL = 0.5                 # ... and only this close under its level on the bass beats (log energy)
_BACK = 32                       # beats: after a drop without its sub, the full bass returns within this
_PLAYED = 24                     # beats of bass up to a fill for the bass after it to restart the count (measured, see _restarts)
_DIP = 2                         # beats: a dip of the low end this short, inside the bass and ending on the bar line, can mark a drop
_SEGMENT = 16                    # beats: the bass before a drop and the bass of the drop are each at least this long
_STOP = 24                       # beats: a stop up to this long between a build-up and its drop belongs to the build-up
_BUILDS = 0.75                   # a bass run that moves under this share of the bass after the entrance ...
_USUAL = 0.8                     # ... and under this share of the track's usual bass is a build-up
_UNDER = 0.3                     # ... or one this far under both (log energy, 0-120 Hz)
_RISES = 0.5                     # ... whose level climbs this much across it, into the drop,
_STEADY = 0.85                   # ... as a line (the share of the bars' variance the fitted line explains)
_LONGEST = 128                   # beats: a longer run before a drop is a groove of its own, not a build-up
_ENTERS = 0.35                   # an anchor two beats off counts from the bar line where the low end rises this share of the gap in one beat ...
_CLEARER = 1.5                   # ... and this many times as far as at the anchor
BUILD_UP = "buildup"             # Section.kind of a build-up


@dataclass(frozen=True)
class Section:
    start_s: float
    beats: int
    bass: bool
    level: float                 # mean energy of all bands, 0..1 relative to the track's loudest section
    kind: str = ""               # BUILD_UP: bass that leads into the drop (the section after it); rows before version 4 have none
    changes: tuple[Change, ...] = ()
    role: str = ""               # version 5 display role, independent of bass and kind
    entrance_drop: bool = False  # version 6 evidence at the start of this section


@dataclass(frozen=True)
class Fill:
    start_s: float
    beats: int


@dataclass(frozen=True)
class Entrance:
    section: int
    beat: int
    x: tuple[float, ...]


@dataclass(frozen=True)
class Structure:
    quality: float               # share of the low-end variance the loud/quiet split explains (0..1)
    sections: tuple[Section, ...]
    anchors: tuple[float, ...]   # seconds: where the bass comes in (the start, when it plays from the first beat)
    phrases: tuple[float, ...]   # seconds: every phrase line, anchors included
    fills: tuple[Fill, ...] = ()  # bass stops under three bars inside a bass section, and the stop inside a build-up
    bpm: Optional[float] = None  # the tempo of the beats it was measured along (set by the caller)
    sound_end_s: Optional[float] = None  # seconds: where the last audible sound ends; None when unknown (set by the caller)
    entrances: tuple[Entrance, ...] = field(default=(), compare=False)


def tempo_factor(grid_bpm: Optional[float], bpm: Optional[float]) -> float:
    """2 when `bpm` (the track's resolved BPM) is about double the grid's tempo, 0.5 when about half,
    else 1: the deck's octave fold (frontend/src/lib/beatGrid.ts), limited to one octave."""
    grid, value = positive_bpm(grid_bpm), positive_bpm(bpm)
    if grid is None or value is None:
        return 1.0
    factor = min((0.5, 1.0, 2.0), key=lambda f: abs(grid * f - value))
    return factor if abs(grid * factor - value) / value <= SAME_TEMPO else 1.0


def fold_beats(times: np.ndarray, downbeat: int, factor: float) -> tuple[np.ndarray, int]:
    """The grid's beats moved into the real tempo octave, and the new index of its downbeat. Factor
    0.5: every second beat, starting on the bar line. Factor 2: a beat between every two."""
    times = np.asarray(times, dtype=float)
    if factor == 0.5:
        return times[downbeat % 2::2], downbeat // 2
    if factor == 2.0 and len(times) > 1:
        out = np.empty(2 * len(times) - 1)
        out[0::2] = times
        out[1::2] = (times[:-1] + times[1:]) / 2
        return out, 2 * downbeat
    return times, downbeat


def _split(x: np.ndarray) -> tuple[float, float]:
    """(threshold, share of the variance between the two classes) of the best two-class split."""
    xs = np.sort(x)
    n = len(xs)
    total = float(xs.var())
    if total <= 0:
        return float(xs[0]), 0.0
    c = np.cumsum(xs)
    i = np.arange(1, n)                                      # classes xs[:i] and xs[i:]
    between = i * (n - i) * (c[i - 1] / i - (c[-1] - c[i - 1]) / (n - i)) ** 2 / n ** 2
    edge = max(1, int(n * _MIN_CLASS))
    between[:edge - 1] = 0
    between[n - edge:] = 0
    k = int(np.argmax(between)) + 1
    return float((xs[k - 1] + xs[k]) / 2), float(between[k - 1] / total)


def _merge_short(on: np.ndarray, shortest: int = _MIN_RUN) -> np.ndarray:
    """`on` with every run shorter than `shortest` beats flipped into its neighbours, shortest first.
    A short lead-in without bass stays: flipped, it would move the first bass-in to the first beat."""
    on = on.copy()
    while True:
        bounds = np.concatenate([[0], np.flatnonzero(np.diff(on)) + 1, [len(on)]])
        runs = np.diff(bounds).astype(float)
        if not on[0]:
            runs[0] = np.inf
        if len(runs) < 2 or runs.min() >= shortest:
            return on
        i = int(np.argmin(runs))
        on[bounds[i]:bounds[i + 1]] = 1 - on[bounds[i]]


def _runs(on: np.ndarray) -> list[tuple[int, int]]:
    """(start, end) of every run of equal values in `on`."""
    bounds = np.concatenate([[0], np.flatnonzero(np.diff(on)) + 1, [len(on)]])
    return [(int(a), int(b)) for a, b in zip(bounds[:-1], bounds[1:])]


def _moving(swing: np.ndarray, usual: float) -> np.ndarray:
    """Where the band moves inside the beat: at least `_MOVES` of its usual swing. A still beat between
    two moving ones counts too (a kick on every second beat)."""
    moves = swing >= _MOVES * usual
    moves[1:-1] |= moves[:-2] & moves[2:]
    return moves


def _restarts(steady: np.ndarray, stop: int) -> bool:
    """Whether the bass coming back after a fill that starts at beat `stop` restarts the count: the bass played six
    bars or more up to it, or came in after a break (or at the start) just before it, a tease before the drop.
    Inside a groove of short stops (two bars on, one off) the returns mark no phrase: on two samples of about 145
    tracks, those after under six bars of bass fell on the 8-bar count 1-33% of the time, those after six to eight
    bars 85-90%."""
    gone = np.flatnonzero(steady[:stop] == 0)
    if not len(gone):
        return True
    began = int(gone[-1]) + 1                                # where the bass run before the stop began
    if stop - began >= _PLAYED:
        return True
    played = np.flatnonzero(steady[:began] == 1)
    return not len(played) or began - int(played[-1]) - 1 >= _PAUSE


def _drops_without_sub(on: np.ndarray, steady: np.ndarray, bass: np.ndarray, mid_bass: np.ndarray) -> list[tuple[int, int]]:
    """Runs (start, end) where the kick-bass plays without its sub right after a short stop: the bass
    run before it ends, both bands stop for at least `_FILL` beats, the mid-bass comes back within
    `_PAUSE` beats of that end and holds for a phrase, and the full bass returns within `_BACK` beats.
    Shorter ones are fills and rolls with something in the mid-bass: measured, they start off the bar line."""
    n = len(on)
    held = _merge_short((mid_bass | bass).astype(np.int8), _FILL)
    whole = held.copy()
    for a, b in _runs(held)[1:-1]:
        if not held[a] and b - a < _MIN_RUN:
            whole[a:b] = 1                                   # a fill inside it does not end it
    drops = []
    for a, b in _runs(on)[1:]:
        still = np.flatnonzero(held[a:b] == 0)
        if on[a] or not len(still) or still[0] >= _MIN_RUN:
            continue                                         # no stop: the mid-bass runs on (a sub filtered out, an outro)
        stop = a + int(still[0])
        back = np.flatnonzero(held[stop:b])
        if not len(back):
            continue
        start = stop + int(back[0])
        if start - stop < _FILL or start - a >= _PAUSE:
            continue
        gone = np.flatnonzero(whole[start:b] == 0)
        end = start + int(gone[0]) if len(gone) else b
        returns = (end == b and b < n) or bool(steady[end:end + _BACK].any())
        if end - start >= PHRASE_BEATS and returns:
            drops.append((start, end))
    return drops


def _on_bar(a: int, downbeat: int) -> int:
    """Beat `a`, moved onto the bar line when it is one beat off it."""
    return a + {1: -1, 3: 1}.get((a - downbeat) % 4, 0)


def _on_entrance(a: int, low: np.ndarray, gap: float, others: set[int]) -> int:
    """Beat `a`, two beats off the bar line, moved onto the bar line before or after it when the low end comes in
    there and not at `a`: of the two, the one it rises to more in a single beat, by `_ENTERS` of `gap` or more and
    `_CLEARER` times its rise at `a`. Most such anchors are genuine mid-bar entrances and stay: on one sample of
    200 tracks the largest rise was at the anchor in 159 of 267, and on a second this rule moved 28 of 283. Never
    onto or past one of `others`, and not in the first or last two bars, which were not measured."""
    if not _MIN_RUN <= a <= len(low) - _MIN_RUN:
        return a

    def rise(k: int) -> float:
        return float(low[k] - low[k - 1]) / gap

    to = max((a - 2, a + 2), key=rise)
    if any(a < x <= to or to <= x < a for x in others):
        return a
    return to if rise(to) >= _ENTERS and rise(to) >= _CLEARER * max(rise(a), 0.0) else a


def _bars(x: np.ndarray, at: np.ndarray) -> np.ndarray:
    """`x` on the beats `at` as one mean per bar (four beats in a row; a bar holding three of its beats counts)."""
    bars = at // 4
    count = np.bincount(bars)
    mean = np.bincount(bars, weights=x[at])[count > 0] / count[count > 0]
    whole = count[count > 0] >= 3
    return mean[whole] if whole.any() else mean


def _bar_moves(moves: np.ndarray, at: np.ndarray) -> float:
    """How far the low end usually moves on the beats `at`: the median of the bars' means. The median of the beats
    themselves is not used: a pattern of a strong and a weak beat in turn gives it either value, and measured, that
    made the same pattern read 0.65 of itself."""
    return float(np.median(_bars(moves, at)))


def _climbs(low: np.ndarray, at: np.ndarray) -> bool:
    """Whether the level on the beats `at` climbs like a fade-in: the line fitted to its bars rises `_RISES` from
    the first to the last and explains `_STEADY` of their variance. A step, a bump and a loop that swells do not."""
    level = _bars(low, at)
    if len(level) < 4 or level.std() == 0:
        return False
    k = np.arange(len(level))
    slope = np.polyfit(k, level, 1)[0]
    return bool(slope * (len(level) - 1) >= _RISES and np.corrcoef(k, level)[0, 1] ** 2 >= _STEADY)


def _build_ups(on: np.ndarray, low: np.ndarray, quiet: np.ndarray, moves: np.ndarray, anchors: set[int],
               downbeat: Optional[int]) -> list[tuple[int, int, int]]:
    """Build-ups as (start, end of its bass, drop). `on`: the bass sections, fills merged. `quiet`: the low end in
    the track's quiet class. `moves`: the low end's movement per beat. `anchors`: where the bass comes in.

    The bass sections are cut at their entrances: the anchors, and the ends of dips of one or two beats that fall
    on the bar line (with a bar line known). A piece S followed at an entrance by a piece D, each with `_SEGMENT`
    bass beats and at most `_STOP` beats apart, is a build-up when it is weaker or fades in:
    - weaker: each half of S moves (`_bar_moves`) under `_BUILDS` of D's first phrase and under `_USUAL` of all the
      track's bass, and S is not louder than D. Against D alone, the track's usual bass before an unusually hard
      part passed as its build-up; against all of D, a run before bars as weak as itself did.
    - fades in: S lies `_UNDER` under D and under the track's bass, its level climbs (`_climbs`), and D starts at
      least as loud as S ends: it rises into the drop. A loop that swells every eight bars does not.
    It reaches back over the pieces before it in the same bass section that are weaker (or lie as far under) too.
    Longer than `_LONGEST`, alone or with the build-ups that lead into it, it is none."""
    n = len(on)
    entrances = set(anchors)
    if downbeat is not None:
        near = {_on_bar(a, downbeat) for a in anchors}
        for a, b in _runs(quiet.astype(np.int8)):
            if not quiet[a] or b - a > _DIP or a == 0 or b >= n or not on[a - 1:b + _MIN_RUN].all() or quiet[b:b + _MIN_RUN].any():
                continue
            e = _on_bar(b, downbeat)
            if (e - downbeat) % 4 == 0 and not any(abs(e - x) <= 2 for x in near):
                entrances.add(e)
    bass = on.astype(bool) & ~quiet
    if not bass.any():
        return []
    usual_moves, usual_low = _bar_moves(moves, np.flatnonzero(bass)), float(np.median(low[bass]))
    pieces = []                                              # (start, end, movement of its first phrase, of its stronger half, level, its bass beats)
    for a, b in _runs(on):
        if not on[a]:
            continue
        cuts = sorted({a} | {e for e in entrances if a < e < b - 4})
        for x, y in zip(cuts, cuts[1:] + [b]):
            at = np.arange(x, y)[bass[x:y]]
            if len(at):
                half = len(at) // 2
                strong = max(_bar_moves(moves, at[:half]), _bar_moves(moves, at[half:])) if half >= _MIN_RUN else np.inf
                pieces.append((x, y, _bar_moves(moves, at[:PHRASE_BEATS]), strong, float(np.median(low[at])), at))
    found: list[tuple[int, int, int]] = []
    chain = 0                                                # where the stretch of build-ups that lead into each other began
    for i in range(len(pieces) - 1):
        (_, end, _, _, _, s_at), (drop, _, d_moves, _, d_low, d_at) = pieces[i], pieces[i + 1]
        if drop not in entrances or min(len(s_at), len(d_at)) < _SEGMENT or drop - end > _STOP:
            continue

        def weaker(p: tuple) -> bool:
            return p[4] <= d_low and p[3] < _BUILDS * d_moves and p[3] < _USUAL * usual_moves

        def under(p: tuple) -> bool:
            return p[4] <= min(d_low, usual_low) - _UNDER

        if weaker(pieces[i]):
            fits = weaker
        elif under(pieces[i]) and _climbs(low, s_at) and low[d_at[:8]].mean() >= low[s_at[-8:]].mean():
            fits = under
        else:
            continue
        j = i
        while j > 0 and pieces[j - 1][1] == pieces[j][0] and fits(pieces[j - 1]):
            j -= 1
        start = pieces[j][0]
        if found and found[-1][2] >= start:                  # the build-up before it leads into this one: one stretch
            start = min(start, chain)
        else:
            chain = start
        if drop - start <= _LONGEST:
            found.append((pieces[j][0], end, drop))
    return found


def structure_from_beats(per_beat: np.ndarray, times: np.ndarray, downbeat: Optional[int] = None,
                         swing: Optional[np.ndarray] = None, *, power: Optional[np.ndarray] = None,
                         grid_confidence: Optional[float] = None,
                         downbeat_confidence: Optional[float] = None) -> Optional[Structure]:
    """`per_beat`: band energies per beat (bands x beats, from the lowest band up). `times`: when each
    of those beats starts, in seconds. `downbeat`: the index of a beat on the grid's bar line (it may
    lie outside the beats); without it no anchor moves. `swing`: how far the energy moves inside each
    beat, for 0-120 Hz and for 120-250 Hz (2 x beats); without it every loud beat is bass and nothing
    is read from the mid-bass. `power` holds the sixteenths from `beat_power` for changes within each
    section. The grid and automatic downbeat confidence enable classifying drops at section
    entrances. None when the track has no bass on/off structure to read."""
    n = per_beat.shape[1]
    if n < _MIN_BEATS or len(times) != n:
        return None
    low = np.log1p(np.expm1(per_beat[0]) + np.expm1(per_beat[1]))        # 0-120 Hz
    threshold, quality = _split(low)
    if quality < MIN_QUALITY:
        return None
    loud = low > threshold
    usual = float(np.median(swing[0][loud])) if swing is not None else 0.0
    moves = swing[0] / usual if usual > 0 else None                       # the low end's movement, 1 = as on the loud beats
    share = np.clip(moves, 0.0, 1.0) if moves is not None else None
    bass = loud & _moving(swing[0], usual) if share is not None else loud
    steady = _merge_short(bass.astype(np.int8), _FILL)
    on = _merge_short(steady)
    if not _MIN_CLASS <= on.mean() <= 1 - _MIN_CLASS:
        return None                                          # the merge left one class: no sections to tell apart
    gap = float(low[loud].mean() - low[~loud].mean())

    def comes_in(a: int) -> bool:
        """The bass does not fade in at beat `a` (a filter opening): its level or its movement steps up."""
        before = slice(max(0, a - 4), a)
        return a == 0 or low[a:a + 4].mean() - low[before].mean() >= _STEP * gap or (
            share is not None and share[a:a + 4].mean() - share[before].mean() >= _STEP)

    anchors = {a for a, _ in _runs(on) if on[a] and comes_in(a)}
    # A stop too short for a section, with the bass back for at least two bars: a drop, so it restarts the count.
    stops = _runs(steady)
    fills = [(a, b) for (a, b), (_, c) in zip(stops[1:-1], stops[2:])
             if not steady[a] and b - a < _MIN_RUN and c - b >= _MIN_RUN and on[a - 1]]
    if share is not None and bass.any():
        usual_mid = float(np.median(swing[1][bass]))
        if usual_mid > 0 and usual_mid >= _MID_WEIGHT * usual:
            mid_bass = _moving(swing[1], usual_mid) & (per_beat[2] >= np.median(per_beat[2][bass]) - _MID_LEVEL)
            for start, end in _drops_without_sub(on, steady, bass, mid_bass):
                a = start - int(np.argmax(on[:start][::-1])) if on[:start].any() else start    # the end of the bass run before it
                on[start:end] = 1
                anchors.add(start)
                if start - a < _MIN_RUN:
                    on[a:start] = 1
                    fills.append((a, start))
    # A stop under three bars between two bass runs is a fill too, unless the run before it is weaker
    # (a build-up, a tease): then the stop stays, and the drop after it starts a section.
    runs = _runs(on)
    for (before, a), (_, b), (_, after) in zip(runs, runs[1:], runs[2:]):
        if on[a] or b - a >= _PAUSE:
            continue
        if share is not None and np.median(share[before:a]) < _WEAKER * np.median(share[b:min(after, b + 2 * PHRASE_BEATS)]):
            continue
        fills.append((a, b))
    for a, b in fills:
        on[a:b] = 1
        if _restarts(steady, a):
            anchors.add(b)
    anchors = {a for a in anchors if on[a]}
    # A build-up and its drop: the build-up is a section of its own kind, the stop before the drop is part of it,
    # and the count restarts on the drop, not inside the build-up.
    build = np.zeros(n, dtype=np.int8)
    starts = set()
    if moves is not None:
        for start, end, drop in _build_ups(on, low, ~loud, moves, anchors, downbeat):
            if end < drop:
                on[end:drop] = 1
                fills.append((end, drop))
            build[start:drop] = 1
            starts.add(start)
            anchors.add(drop)
    # An entrance inside a build-up is none. The one at its start stays: the count up to the drop runs from it.
    anchors = sorted(a for a in anchors if not build[a] or a in starts)
    if not anchors:
        return None
    bounds = np.concatenate([[0], np.flatnonzero(np.diff(on + 2 * build)) + 1, [n]])
    volume = per_beat.mean(axis=0)
    levels = np.array([volume[a:b].mean() for a, b in zip(bounds[:-1], bounds[1:])])
    top = float(levels.max())
    sections = tuple(
        Section(start_s=round(float(times[a]), 3), beats=int(b - a), bass=bool(on[a]),
                level=round(float(level / top), 3) if top > 0 else 0.0, kind=BUILD_UP if build[a] else "")
        for a, b, level in zip(bounds[:-1], bounds[1:], levels))
    if downbeat is not None:
        if power is not None:
            sections = arrange(sections, times, power, downbeat)
        # One beat off the bar line is the grid's bar line: the count starts on it (a kick roll, a late bass).
        anchors = sorted({_on_bar(a, downbeat) if 0 < a < n - 1 else a for a in anchors})

    def count(anchors: list[int]) -> list[int]:
        lines = list(range(anchors[0], -1, -PHRASE_BEATS))[::-1]       # the intro, counted back from the first bass
        for a, nxt in zip(anchors, anchors[1:] + [n + _LATE_LINE]):
            lines += [k for k in range(a + PHRASE_BEATS, nxt, PHRASE_BEATS) if nxt - k >= _LATE_LINE and k < n]
            if nxt < n:
                lines.append(nxt)
        return lines

    counted = anchors
    if downbeat is not None and downbeat_confidence is not None and downbeat_confidence >= BAR_LINE_SURE:
        counted = list(anchors)
        for i, a in enumerate(anchors):
            if (a - downbeat) % 4 == 2:
                counted[i] = _on_entrance(a, low, gap, set(counted) - {a})
    structure = Structure(
        quality=round(quality, 3), sections=sections,
        anchors=tuple(round(float(times[a]), 3) for a in counted),
        phrases=tuple(round(float(times[k]), 3) for k in count(counted)),
        fills=tuple(Fill(start_s=round(float(times[a]), 3), beats=b - a) for a, b in sorted(set(fills))))
    if (downbeat is not None and swing is not None and power is not None
            and grid_confidence is not None and downbeat_confidence is not None):
        from .drop_entrances import mark_entrances

        # The fit was made on anchors two beats off as they were measured: it gets those, so no drop mark changes.
        return mark_entrances(structure, per_beat, times, downbeat, swing, power, grid_confidence, downbeat_confidence,
                              bounds=bounds, anchors=anchors, phrases=count(anchors), fills=fills)
    return structure


def _swing(bands: np.ndarray, edges: np.ndarray) -> np.ndarray:
    """How far the energy moves inside each beat (2 x beats): the highest minus the lowest of the
    beat's `_SLICES` slices, for 0-120 Hz and for 120-250 Hz. `edges`: the first frame of each beat."""
    start, width = edges[:-1], edges[1:] - edges[:-1]
    cuts = start + width * np.arange(_SLICES + 1)[:, None] // _SLICES     # (slices + 1) x beats
    lo = cuts[:-1]
    hi = np.minimum(np.maximum(cuts[1:], lo + 1), bands.shape[1])         # every slice holds a frame
    lo = np.minimum(lo, hi - 1)
    out = []
    for group in (bands[:2], bands[2:3]):
        c = np.concatenate([[0.0], np.cumsum(np.expm1(group).sum(axis=0))])
        mean = (c[hi] - c[lo]) / (hi - lo)
        out.append(mean.max(axis=0) - mean.min(axis=0))
    return np.vstack(out)


def detect_structure(bands: np.ndarray, beat_times: np.ndarray, downbeat: Optional[int] = None, *,
                     grid_confidence: Optional[float] = None,
                     downbeat_confidence: Optional[float] = None) -> Optional[Structure]:
    """The structure of a track from its per-frame band energies (`beatgrid_detect.spectral`) and the
    beat times of its grid, in seconds. `downbeat`: the index in `beat_times` of a beat on the bar line."""
    times = np.asarray(beat_times, dtype=float)
    frames = (times - _FRAME0_S - _ONSET_LEAD_S) * FPS
    # A beat at 0:00 starts just before the first frame's centre: it is kept, measured from frame 0 on.
    inside = (np.append(frames[1:], np.inf) >= 1) & (frames < bands.shape[1] - 1)
    if downbeat is not None and inside.any():
        downbeat -= int(np.argmax(inside))                   # the beats before the audio are dropped
    times, edges = times[inside], np.clip(np.round(frames[inside]), 0, None).astype(int)
    if len(edges) < _MIN_BEATS + 1:
        return None
    c = np.concatenate([np.zeros((bands.shape[0], 1)), np.cumsum(bands, axis=1)], axis=1)
    per_beat = (c[:, edges[1:]] - c[:, edges[:-1]]) / np.maximum(1, edges[1:] - edges[:-1])
    power = beat_power(bands, edges) if downbeat is not None and len(bands) == 8 else None
    return structure_from_beats(per_beat, times[:-1], downbeat, _swing(bands, edges), power=power,
                                grid_confidence=grid_confidence, downbeat_confidence=downbeat_confidence)
