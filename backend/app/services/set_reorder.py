"""«Βελτίωση σειράς»: a better order for a set's own tracks, keeping its shape.

A local search over the set's order (simulated annealing over swaps, moves and reversals, then a hill climb),
with a fixed seed so the same set and options always give the same proposal. It scores an order as

* the sum of its transitions' pair scores: the transparent recommender's own next-track score of each
  neighbour (`recommender._score` for B after A: tempo, key, style, darkness step), without B's status prior
  (a track's own quality, the same in every order), plus the newest pair note's points (`_note_delta`);
* minus `JUMP_PENALTY` for each tempo step over `JUMP_SHARE` (4%, half or double folded, `fold_bpm`);
* minus `ARC_PER_BAND` for each band a position's energy (DJ bands) moves off the band the original order had
  there, so the set's energy arc keeps its shape; an unrated track neither pays nor sets a target;
* minus `MOVE_COST` for each row off its place, so a row moves only for a real gain.

The search never makes the order worse by that score: it starts from the original and keeps the best it saw.
Rows can be pinned (the first and last by default) and a row may be kept within `max_shift` places of where it
was. Nothing here reads the database: `api/set_reorder.build` makes the numbers, `improve` searches.
"""
from __future__ import annotations

import math
import random
from dataclasses import dataclass, field
from typing import Callable, Optional

from .recommender import fold_bpm

# Points for each band a position's energy is off the original order's band there. A key match is 13 points
# over a clash, a close tempo 14 over a far one: one band is worth giving up for a clash fixed, two rarely.
ARC_PER_BAND = 4.0
# Points for a tempo step over JUMP_SHARE (folded). The pair score already counts the step (bpm_fit, down to -4);
# this marks a step the DJ must ride the pitch for as a mistake of its own.
JUMP_PENALTY = 6.0
JUMP_SHARE = 0.04
# Points for each row off its original place, however far: a row moves only for a real gain, so equal-scoring
# shuffles (most pair scores tie somewhere) leave the set as it was.
MOVE_COST = 1.0
# The tempo curve is the set's shape too (most tracks have no energy rating): points for each % a row's tempo
# (folded) is off the original curve at its new place, beyond TEMPO_SHAPE_FREE. The curve at a place is the
# median of the original tempos within TEMPO_SHAPE_WINDOW places, so neighbours can still trade places freely.
TEMPO_SHAPE_PER_PCT = 1.0
TEMPO_SHAPE_FREE = 2.0
TEMPO_SHAPE_WINDOW = 2
# The hill climb tries a row's moves within this many free slots at most (the annealing reaches further).
CLIMB_REACH = 24
# Points a transition from a track into the same track (a set that holds it twice) loses: the two copies are never
# put back to back for a better score (`api/set_reorder.build` gives such a pair this score and no key or match).
SAME_TRACK_PENALTY = 100.0
# The search's work cap, in positions and edges looked at (a swap looks at about six, a move or a reversal at its
# span): a count, not a clock, so the answer stays deterministic. Measured on 2026-12-09 on the owner's two 206-row
# sets in «Ελεύθερα» (a shared, loaded machine): about 3.5 s, with the same proposal quality as no cap (4 s); the ±8
# default spends a tenth of it. A longer set stops here instead of running on. Each of the three runs may spend
# its share and whatever the runs before it left.
SEARCH_BUDGET = 20_000_000
SEED = 20261209
RUNS = 3


@dataclass(frozen=True)
class Options:
    keep_ends: bool = True
    # Row indexes (0-based, in the original order) that stay where they are.
    pinned: frozenset[int] = frozenset()
    # How many places a row may move from its original place; None for free.
    max_shift: Optional[int] = 8


@dataclass
class Problem:
    """pair[i][j]: the transition score of row j right after row i; jump[i][j]: that step jumps over 4%;
    bands[i]: row i's energy band (None unrated, or no arc); shape[i][p]: what row i costs at place p for
    leaving the tempo curve (`tempo_shape`; None for no such cost)."""
    pair: list[list[float]]
    jump: list[list[bool]]
    bands: list[Optional[int]]
    shape: Optional[list[list[float]]] = None
    # Points for each row off its place; 0 for a search with no original order to keep (services/automix.py).
    move_cost: float = MOVE_COST
    size: int = field(init=False)

    def __post_init__(self):
        self.size = len(self.bands)


def tempo_shape(bpms: list[Optional[float]]) -> list[list[float]]:
    """shape[i][p] for `Problem.shape`: row i's tempo against the original curve at place p (0 at its own place
    and for a row or place without a tempo)."""
    n = len(bpms)
    curve: list[Optional[float]] = []
    for p in range(n):
        near = sorted(b for b in bpms[max(0, p - TEMPO_SHAPE_WINDOW):p + TEMPO_SHAPE_WINDOW + 1] if b and b > 0)
        curve.append(near[len(near) // 2] if near else None)
    shape = [[0.0] * n for _ in range(n)]
    for i, bpm in enumerate(bpms):
        if not bpm or bpm <= 0:
            continue
        for p, target in enumerate(curve):
            if target is None or p == i:
                continue
            pct = 100 * abs(fold_bpm(bpm, target) - target) / target
            shape[i][p] = TEMPO_SHAPE_PER_PCT * max(0.0, pct - TEMPO_SHAPE_FREE)
    return shape


def edge(problem: Problem, a: int, b: int) -> float:
    return problem.pair[a][b] - (JUMP_PENALTY if problem.jump[a][b] else 0.0)


def arc_cost(problem: Problem, row: int, position: int) -> float:
    """What row costs at position: its energy band off the original band there, and the move itself."""
    moved = problem.move_cost if row != position else 0.0
    if problem.shape is not None:
        moved += problem.shape[row][position]
    have, want = problem.bands[row], problem.bands[position]
    if have is None or want is None:
        return moved
    return moved + ARC_PER_BAND * abs(have - want)


def score(problem: Problem, order: list[int]) -> float:
    """The order's own score (higher is better); the original order has no arc cost."""
    total = sum(edge(problem, order[k], order[k + 1]) for k in range(len(order) - 1))
    return total - sum(arc_cost(problem, row, pos) for pos, row in enumerate(order))


def _span(problem: Problem, order: list[int], lo: int, hi: int) -> float:
    """The part of `score` that positions lo..hi touch: their arc and the edges into, inside and out of them."""
    total = 0.0
    for k in range(max(0, lo - 1), min(len(order) - 1, hi + 1)):
        total += edge(problem, order[k], order[k + 1])
    for pos in range(lo, hi + 1):
        total -= arc_cost(problem, order[pos], pos)
    return total


def _swap_part(problem: Problem, order: list[int], p: int, q: int) -> float:
    """The part of `score` a swap of positions p < q touches: their arc and the (at most four) edges around them."""
    last = len(order) - 1
    total = -arc_cost(problem, order[p], p) - arc_cost(problem, order[q], q)
    for k in sorted({p - 1, p, q - 1, q}):
        if 0 <= k < last:
            total += edge(problem, order[k], order[k + 1])
    return total


class _Budget:
    """`SEARCH_BUDGET` units, spent by each delta looked at. `stop`, asked every `STOP_EVERY` spends, ends the
    search early (the route's newer question for the same set): only an answer nobody waits for is cut short."""

    STOP_EVERY = 2048

    def __init__(self, units: int, stop: Optional[Callable[[], bool]] = None):
        self.left = units
        self.stop = stop
        self.stopped = False
        self._count = 0

    def spend(self, kind: int, lo: int, hi: int) -> bool:
        self.left -= 6 if kind == 0 else 2 * (hi - lo + 3)
        if self.stop is not None:
            self._count += 1
            if self._count % self.STOP_EVERY == 0 and self.stop():
                self.stopped = True
        return self.left >= 0 and not self.stopped


def _delta(problem: Problem, old: list[int], new: list[int], kind: int, lo: int, hi: int) -> float:
    if kind == 0:
        return _swap_part(problem, new, lo, hi) - _swap_part(problem, old, lo, hi)
    return _span(problem, new, lo, hi) - _span(problem, old, lo, hi)


def free_positions(size: int, options: Options) -> list[int]:
    fixed = set(options.pinned)
    if options.keep_ends and size:
        fixed |= {0, size - 1}
    return [pos for pos in range(size) if pos not in fixed]


def _within(order: list[int], lo: int, hi: int, max_shift: Optional[int]) -> bool:
    if max_shift is None:
        return True
    return all(abs(order[pos] - pos) <= max_shift for pos in range(lo, hi + 1))


def _apply(order: list[int], free: list[int], kind: int, i: int, j: int) -> Optional[list[int]]:
    """A new order from one move over the free positions (pinned ones never move); None when it is no move.
    0 swaps free slots i and j, 1 moves the row in slot i to slot j (the rows between shift by one slot),
    2 reverses slots i..j."""
    if i == j:
        return None
    new = order[:]
    if kind == 0:
        new[free[i]], new[free[j]] = order[free[j]], order[free[i]]
        return new
    a, b = min(i, j), max(i, j)
    rows = [order[free[k]] for k in range(a, b + 1)]
    if kind == 1:
        rows = rows[1:] + rows[:1] if i < j else rows[-1:] + rows[:-1]
    else:
        rows.reverse()
    for k, row in zip(range(a, b + 1), rows):
        new[free[k]] = row
    return new


def _reach(free: list[int], max_shift: Optional[int]) -> int:
    return len(free) if max_shift is None else min(len(free), max_shift)


def _climb(problem: Problem, order: list[int], free: list[int], max_shift: Optional[int],
           budget: _Budget) -> tuple[list[int], float]:
    """First-improvement hill climb over every swap and move within reach until none helps (or the budget ends)."""
    current = score(problem, order)
    reach = min(_reach(free, max_shift), CLIMB_REACH)
    improved = True
    while improved:
        improved = False
        for kind in (0, 1):
            for i in range(len(free)):
                # A swap of i and j is the swap of j and i: each pair once.
                start = i + 1 if kind == 0 else max(0, i - reach)
                for j in range(start, min(len(free), i + reach + 1)):
                    new = _apply(order, free, kind, i, j)
                    if new is None:
                        continue
                    lo, hi = free[min(i, j)], free[max(i, j)]
                    if not _within(new, lo, hi, max_shift):
                        continue
                    if not budget.spend(kind, lo, hi):
                        return order, current
                    delta = _delta(problem, order, new, kind, lo, hi)
                    if delta > 1e-9:
                        order, current, improved = new, current + delta, True
    return order, current


def _anneal(problem: Problem, start: list[int], free: list[int], max_shift: Optional[int],
            rng: random.Random, budget: _Budget) -> tuple[list[int], float]:
    order, current = start[:], score(problem, start)
    best, best_score = order[:], current
    steps = min(60000, 1500 * len(free))
    t0, t1 = 8.0, 0.05
    reach = _reach(free, max_shift)
    for step in range(steps):
        temp = t0 * (t1 / t0) ** (step / steps)
        kind = rng.randrange(3)
        i = rng.randrange(len(free))
        j = min(len(free) - 1, max(0, i + rng.randint(-reach, reach)))
        new = _apply(order, free, kind, i, j)
        if new is None:
            continue
        lo, hi = free[min(i, j)], free[max(i, j)]
        if not _within(new, lo, hi, max_shift):
            continue
        if not budget.spend(kind, lo, hi):
            break
        delta = _delta(problem, order, new, kind, lo, hi)
        if delta >= 0 or rng.random() < math.exp(delta / temp):
            order, current = new, current + delta
            if current > best_score + 1e-9:
                best, best_score = order[:], current
    return best, best_score


def improve(problem: Problem, options: Options = Options(), seed: int = SEED,
            stop: Optional[Callable[[], bool]] = None) -> list[int]:
    """The proposed order (row indexes). Deterministic for a given problem, options and seed; never scores
    below the original order (which it returns when nothing beats it). A `stop` that answers true cuts the
    search short, and that answer is no longer deterministic: the caller discards it."""
    original = list(range(problem.size))
    free = free_positions(problem.size, options)
    if len(free) < 2:
        return original
    best, best_score = original, score(problem, original)
    left = 0
    for run in range(RUNS):
        # Each run may spend its share and whatever the runs before it left.
        budget = _Budget(SEARCH_BUDGET // RUNS + left, stop)
        order, _ = _anneal(problem, original, free, options.max_shift, random.Random(seed + run), budget)
        order, value = _climb(problem, order, free, options.max_shift, budget)
        left = max(0, budget.left)
        if value > best_score + 1e-9:
            best, best_score = order, value
        if budget.stopped:
            break
    return best


@dataclass
class PairFacts:
    """What the dialog prints for each ordered pair: key compatibility (None without both keys), the
    recommender's match (0-100, None when it compares nothing), the folded tempo step in % (None without
    both tempos) and whether both rows are the same track (no key, match or step then)."""
    compatible: list[list[Optional[bool]]]
    match: list[list[Optional[int]]]
    step: list[list[Optional[float]]]
    same: Optional[list[list[bool]]] = None


def transitions(order: list[int], problem: Problem, facts: PairFacts) -> list[dict]:
    out = []
    for a, b in zip(order, order[1:]):
        out.append({
            "from_row": a, "to_row": b,
            "compatible": facts.compatible[a][b],
            "match": facts.match[a][b],
            "bpm_step_pct": facts.step[a][b],
            "jump": problem.jump[a][b],
            "same": bool(facts.same and facts.same[a][b]),
            "score": round(edge(problem, a, b), 2),
        })
    return out


def summary(order: list[int], problem: Problem, facts: PairFacts) -> dict:
    """The numbers the dialog compares: key-compatible share (of the steps with both keys), jumps over 4%,
    mean match, the order's score and how far rows moved from the original order."""
    steps = transitions(order, problem, facts)
    keyed = [s["compatible"] for s in steps if s["compatible"] is not None]
    matches = [s["match"] for s in steps if s["match"] is not None]
    shifts = [abs(row - pos) for pos, row in enumerate(order)]
    arc = [abs(problem.bands[row] - problem.bands[pos]) for pos, row in enumerate(order)
           if problem.bands[row] is not None and problem.bands[pos] is not None]
    return {
        "transitions": len(steps),
        "key_known": len(keyed),
        "key_compatible": sum(1 for c in keyed if c),
        "key_share": round(sum(1 for c in keyed if c) / len(keyed), 3) if keyed else None,
        "jumps": sum(1 for s in steps if s["jump"]),
        "mean_match": round(sum(matches) / len(matches), 1) if matches else None,
        "score": round(score(problem, order), 2),
        "moved": sum(1 for s in shifts if s),
        "max_shift": max(shifts, default=0),
        "mean_shift": round(sum(shifts) / len(shifts), 2) if shifts else 0.0,
        # Energy bands off the original arc, summed over the positions where both tracks are rated, and how many.
        "arc_off": sum(arc),
        "arc_rated": len(arc),
    }
