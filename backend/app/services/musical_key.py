"""Read-only musical-key normalization shared by search, stats and scoring."""
from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass

from sqlalchemy import and_, case, func
from sqlmodel import Session, select

from ..models import Track

ALL_CAMELOT = tuple(f"{number}{side}" for number in range(1, 13) for side in "AB")
_PITCH = {"c": 0, "d": 2, "e": 4, "f": 5, "g": 7, "a": 9, "b": 11}
_MAJOR_NUMBER = (8, 3, 10, 5, 12, 7, 2, 9, 4, 11, 6, 1)


def to_camelot(value: str | None) -> str | None:
    """Canonical uppercase Camelot code, without changing the stored source.

    Accept musical names, Unicode accidentals, Camelot and Open Key notation.
    A capital M explicitly means major; a lowercase m means minor.
    """
    if not value:
        return None
    compact = re.sub(r"\s+", "", unicodedata.normalize("NFKC", value))
    compact = compact.replace("♯", "#").replace("♭", "b")
    compact = re.sub(
        r"([a-g])-?(sharp|flat)",
        lambda match: match[1] + ("#" if match[2].lower() == "sharp" else "b"),
        compact, flags=re.IGNORECASE,
    )
    camelot = re.fullmatch(r"(1[0-2]|[1-9])([aAbB])", compact)
    if camelot:
        return camelot[1] + camelot[2].upper()
    open_key = re.fullmatch(r"(1[0-2]|[1-9])([mMdD])", compact)
    if open_key:
        number = (int(open_key[1]) + 6) % 12 + 1
        return f"{number}{'A' if open_key[2].lower() == 'm' else 'B'}"
    musical = re.fullmatch(r"([a-gA-G])([#b]?)(major|minor|maj|min|moll|dur|[mM])?", compact, re.IGNORECASE)
    if musical is None:
        return None
    note, accidental, mode = musical.groups()
    pitch = (_PITCH[note.lower()] + {"#": 1, "b": -1, "": 0}[accidental.lower()]) % 12
    minor = mode is not None and mode != "M" and mode.lower() in {"m", "min", "minor", "moll"}
    number = _MAJOR_NUMBER[(pitch + (3 if minor else 0)) % 12]
    return f"{number}{'A' if minor else 'B'}"


# CrateMind's own key is "sure" from this confidence up. Measured 2026-11-18 (docs/KEY_DETECTION.md): where it
# and djay's differ, ours is right far more often from 0.7 up and djay's below it. With Traktor's key as a third
# source it no longer outranks two apps that agree (2026-12-01); it decides only between two keys that differ.
OWN_KEY_MIN_CONFIDENCE = 0.7
# Key methods whose confidence is a calibrated probability. A new key_detect.METHOD belongs here only
# after its confidence was measured (a test keeps the current one listed).
CALIBRATED_KEY_METHODS = frozenset({"cqt-octave-trained-v2"})
# How much a marked key from djay or Traktor counts in the recommender's key fit (measured 2026-12-01: 31% to
# 45% of such keys were right on human-labelled excerpts). A marked key of CrateMind's own counts by its confidence.
APP_KEY_WEIGHT = 0.4
# How much a marked KeyNet key counts (2026-12-15). A heuristic set near the measured hit rates of the KeyNet keys the
# fallback shows (34/66 = 51.5% on GiantSteps+, 118/253 = 46.6% on the library held out, 26/47 = 55.3% on its 3/3
# tracks: .omc/research/keynet-eval-2026-12-15, report_full.txt C and D3), by APP_KEY_WEIGHT's reasoning; not fitted.
KEYNET_KEY_WEIGHT = 0.5


def own_key_first(confidence: float | None, method: str | None) -> bool:
    """Whether CrateMind's own key is "sure": a calibrated method and a confidence of at least 0.7."""
    return method in CALIBRATED_KEY_METHODS and confidence is not None and confidence >= OWN_KEY_MIN_CONFIDENCE


@dataclass(frozen=True)
class ShownKey:
    """The key a track shows (stripped, as stored, or None), where it comes from ("manual", "metadata", "analyzed",
    "djay", "traktor", "keynet"; None without a key) and whether it carries the uncertain mark. `agree` names every
    source whose key is the shown one, in the order analyzed, djay, traktor, keynet: two to four when analyses agree,
    else the source alone (none without a key). Twin `agree` of `resolveKey` in lib/camelot.ts (key_vectors.json)."""
    key: str | None
    source: str | None
    uncertain: bool
    agree: tuple[str, ...] = ()


def resolve_key(tag: str | None, djay: str | None, analyzed: str | None, confidence: float | None = None,
                method: str | None = None, traktor: str | None = None, manual: str | None = None,
                keynet: str | None = None) -> ShownKey:
    """Which key a track shows (decided by measurement, 2026-12-01: .omc/research/traktor-key-2026-12-01).

    A key picked by hand (`tracks.key_manual`, the owner's decision of 2026-12-06) wins over everything, with no
    mark; a blank one is no key. Then a nonblank key tag wins, including an unrecognised one, with no mark.
    Otherwise of CrateMind's own key (O), djay's (D) and Traktor's (T): two that agree (same Camelot code, so notation and flats or sharps do not
    matter; a key that does not parse agrees with nothing) are shown with no mark, O's spelling first, then D's.
    All three differ: Traktor's, marked. Two that differ: O when sure (`own_key_first`), else the app's key, and
    Traktor's between djay and Traktor; marked. One alone: shown, marked only when it is O and O is not sure.

    KeyNet's key (K, `tracks.key_keynet`, 2026-12-15: docs/KEY_DETECTION.md) is a fourth analysis that counts only
    next to O. The key most of the four share wins with no mark; a 2-2 tie goes to the pair that holds O (the loop
    below does both: a 3-1 split has its pair first, a 2-2 split always holds O). When nothing agrees, neither app
    has a key and O is not sure, K is shown, marked, in O's place; in every other case K changes nothing.
    Frontend `resolveKey` in lib/camelot.ts must stay in step (backend/tests/fixtures/twins/key_vectors.json)."""
    if manual and manual.strip():
        return ShownKey(manual.strip(), "manual", False, ("manual",))
    if tag and tag.strip():
        return ShownKey(tag.strip(), "metadata", False, ("metadata",))
    present = {name: value.strip() for name, value in (("analyzed", analyzed), ("djay", djay), ("traktor", traktor))
               if value and value.strip()}
    if not present:
        return ShownKey(None, None, False)
    if "analyzed" in present and keynet and keynet.strip():
        present["keynet"] = keynet.strip()
    codes = {name: to_camelot(value) for name, value in present.items()}
    names = list(present)
    for i, first in enumerate(names):
        if codes[first] is not None and any(codes[first] == codes[other] for other in names[i + 1:]):
            agree = tuple(name for name in names if codes[name] == codes[first])
            return ShownKey(present[first], first, False, agree)
    sure = own_key_first(confidence, method)
    if "keynet" in present and "djay" not in present and "traktor" not in present and not sure:
        return ShownKey(present["keynet"], "keynet", True, ("keynet",))
    present.pop("keynet", None)
    names = list(present)
    if len(present) == 1:
        return ShownKey(present[names[0]], names[0], names[0] == "analyzed" and not sure, (names[0],))
    if len(present) == 3 or "analyzed" not in present:
        pick = "traktor"
    else:
        pick = "analyzed" if sure else next(name for name in names if name != "analyzed")
    return ShownKey(present[pick], pick, True, (pick,))


def effective_key(tag: str | None, djay: str | None, analyzed: str | None,
                  confidence: float | None = None, method: str | None = None, traktor: str | None = None,
                  manual: str | None = None, keynet: str | None = None) -> str | None:
    """The shown key's text (`resolve_key`)."""
    return resolve_key(tag, djay, analyzed, confidence, method, traktor, manual, keynet).key


def normalized_effective_key(tag: str | None, djay: str | None, analyzed: str | None,
                             confidence: float | None = None, method: str | None = None,
                             traktor: str | None = None, manual: str | None = None,
                             keynet: str | None = None) -> str | None:
    """The shown key as a Camelot code; registered as the SQL function `cratemind_key` (db.py), so search's
    `key:` field, its key sort and the Library's key all come from `resolve_key` itself."""
    return to_camelot(effective_key(tag, djay, analyzed, confidence, method, traktor, manual, keynet))


def key_stats(session: Session, q: str = "") -> dict:
    """One grouped query; preserve the distinction between absent and unknown. `source` counts whose spelling
    is shown (`resolve_key`). With `q`, only the tracks that search selects (its `limit:N` included); blank,
    every track row, missing ones too."""
    result = {
        "total": 0, "keyed": 0, "missing": 0, "unrecognized": 0,
        "manual": 0, "metadata": 0, "djay": 0, "traktor": 0, "analyzed": 0, "keynet": 0,
        "counts": dict.fromkeys(ALL_CAMELOT, 0),
    }
    own_first = case(
        (and_(Track.key_analyzed_method.in_(CALIBRATED_KEY_METHODS),
              Track.key_analyzed_confidence >= OWN_KEY_MIN_CONFIDENCE), 1), else_=0)
    stmt = select(Track.key_text, Track.key_djay, Track.key_analyzed, Track.key_traktor, Track.key_manual,
                  Track.key_keynet, own_first, func.count())
    if q.strip():
        from . import search  # search imports this module

        matching = search._build_query(session, q).with_only_columns(Track.id).subquery()
        stmt = stmt.where(Track.id.in_(select(matching.c.id)))
    groups = session.exec(
        stmt.group_by(Track.key_text, Track.key_djay, Track.key_analyzed, Track.key_traktor, Track.key_manual,
                      Track.key_keynet, own_first)
    ).all()
    sure_method = next(iter(CALIBRATED_KEY_METHODS))
    for tag, djay, analyzed, traktor, manual, keynet, own, count in groups:
        result["total"] += count
        shown = resolve_key(tag, djay, analyzed, OWN_KEY_MIN_CONFIDENCE if own else None,
                            sure_method if own else None, traktor, manual, keynet)
        code = to_camelot(shown.key)
        if code is None:
            result["missing" if shown.key is None else "unrecognized"] += count
            continue
        result["keyed"] += count
        result["counts"][code] += count
        result[shown.source] += count
    return result
