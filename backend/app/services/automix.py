"""«Αυτόματη μίξη»: an order for a track list that has no original order to keep (pure, no database).

The list comes from a Library selection or a crate, so unlike «Βελτίωση σειράς» there is no set shape to hold:
the search starts from the tracks sorted by tempo and scores only the transitions (the recommender's own
next-track score and the jump penalty, as `set_reorder` builds them), with no arc, tempo-curve or move cost.
The given order is kept unless the found one has a strictly better sum of transitions.
"""
from __future__ import annotations

from .set_reorder import Options, Problem, edge, improve

# The most tracks one automix plays (frontend twin: AUTOMIX_MAX in lib/automix.ts).
AUTOMIX_MAX = 500


def tempo_seed(bpms: list[float | None]) -> list[int]:
    """Row indexes by ascending tempo; a missing or non-positive BPM last; ties in the given order."""
    return sorted(range(len(bpms)), key=lambda i: (0, bpms[i], i) if bpms[i] and bpms[i] > 0 else (1, 0.0, i))


def _sum(problem: Problem, order: list[int]) -> float:
    return sum(edge(problem, a, b) for a, b in zip(order, order[1:]))


def flow_order(problem: Problem, bpms: list[float | None]) -> tuple[list[int], bool]:
    """The order to play (row indexes) and whether it differs from the given one. Deterministic."""
    n = problem.size
    given = list(range(n))
    seed = tempo_seed(bpms)
    flat = Problem(pair=[[problem.pair[a][b] for b in seed] for a in seed],
                   jump=[[problem.jump[a][b] for b in seed] for a in seed],
                   bands=[None] * n, shape=None, move_cost=0.0)
    found = improve(flat, Options(keep_ends=False, max_shift=None))
    order = [seed[i] for i in found]
    if _sum(problem, order) > _sum(problem, given) + 1e-9:
        return order, True
    return given, False
