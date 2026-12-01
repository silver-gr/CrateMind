"""Writes key_vectors.json: which key a track shows, whether it carries the uncertain mark, and how much it counts
in the recommender's key fit. Run from anywhere: python3 make_key_vectors.py. The expected values come from the
case table below, written from the rule's description (musical_key.resolve_key's docstring), not from the code;
backend/tests/test_key_twin.py checks that this script still writes the committed file.
"""
from __future__ import annotations

import itertools
import json
from pathlib import Path

CALIBRATED = "cqt-octave-trained-v2"
# Every spelling used (stripped), with its Camelot code written by hand (None: not a key).
CODE = {
    "A minor": "8A", "Am": "8A", "8A": "8A", "E minor": "9A", "Em": "9A",
    "C major": "8B", "A# minor": "3A", "Bb minor": "3A", "F# major": "2B", "Gb major": "2B",
    "weird": None, "~Am": None,
}
OWN = [None, "A minor", "E minor", "A# minor", "weird"]
DJAY = [None, "Am", "E minor", "Gb major", "  "]
TRAKTOR = [None, " 8A ", "Em", "Bb minor", "F# major"]
CONFIDENCE = [(0.95, CALIBRATED), (0.7, CALIBRATED), (0.69, CALIBRATED), (0.95, "cqt-octave-v1"), (None, None)]
TAGS = [None, "  ", "Am", "weird"]


def expect(tag, own, confidence, method, djay, traktor):
    if tag and tag.strip():
        return tag.strip(), False, 1.0
    o, d, t = ((v.strip() if v and v.strip() else None) for v in (own, djay, traktor))
    sure = method == CALIBRATED and confidence is not None and confidence >= 0.7
    same = lambda a, b: a is not None and b is not None and CODE[a] is not None and CODE[a] == CODE[b]  # noqa: E731
    if same(o, d) or same(o, t):
        return o, False, 1.0
    if same(d, t):
        return d, False, 1.0
    present = [v for v in (o, d, t) if v is not None]
    own_weight = min(1.0, max(0.0, confidence or 0.0))
    if len(present) == 3:
        return t, True, 0.4
    if len(present) == 2:
        if o is not None:
            app = d if d is not None else t
            return (o, True, own_weight) if sure else (app, True, 0.4)
        return t, True, 0.4
    if len(present) == 1:
        if o is not None:
            return o, not sure, 1.0 if sure else own_weight
        return present[0], False, 1.0
    return None, False, 1.0


def vectors():
    rows = []
    cases = [(None, *k, *c) for k in itertools.product(OWN, DJAY, TRAKTOR) for c in CONFIDENCE]
    cases += [(tag, "A minor", "E minor", "Bb minor", 0.5, CALIBRATED) for tag in TAGS]
    for tag, own, djay, traktor, confidence, method in cases:
        key, uncertain, weight = expect(tag, own, confidence, method, djay, traktor)
        rows.append({"track": {"key_text": tag, "key_analyzed": own, "key_analyzed_confidence": confidence,
                               "key_analyzed_method": method, "key_djay": djay, "key_traktor": traktor},
                     "key": key, "uncertain": uncertain, "key_weight": weight})
    return rows


def render() -> str:
    about = ("The key a track shows (`key`, stripped), the uncertain mark and the recommender's key_weight, for a tag, "
             "CrateMind's own key, djay's and Traktor's. Read by backend/tests/test_key_twin.py "
             "(services/musical_key.py resolve_key, recommender.key_weight, the SQL key) and "
             "frontend/tests/keyTwin.test.ts (lib/camelot.ts). Written by make_key_vectors.py.")
    lines = ",\n  ".join(json.dumps(row, ensure_ascii=False) for row in vectors())
    return f'{{\n "about": {json.dumps(about)},\n "vectors": [\n  {lines}\n ]\n}}\n'


if __name__ == "__main__":
    (Path(__file__).with_name("key_vectors.json")).write_text(render(), encoding="utf-8")
