"""The taste profile's bands: how a stored 1-10 rating reads, and what a press stores.

Storage stays 1-10. A band is what the DJ sees and presses: energy and darkness
read 0-2, 3-4, 5-6, 7-8, 9-10 and melody 0-3, 4-6, 7-10, so a stored 0 is the
lowest band. A press stores the band's value (2, 4, 6, 8, 10; melody 2, 5, 8),
and a value already stored is never rewritten.

Twin: ``frontend/src/lib/tasteProfile.ts``. Both sides are fed
``backend/tests/taste_profile_vectors.json`` (and ``melody_texture_vectors.json``
for ``texture_pair``); keep them in step.

The module also holds the lists a profile's words come from and the check the
profile routes run before a write (``profile_value_error``), and the floor-risk
rule (``floor_risk`` for one profile, ``risky_criterion`` for a search).
"""
from __future__ import annotations

from sqlalchemy import and_, func, or_

from ..models import TrackDJProfile

BAND_SCALES = ("energy", "darkness", "melody")
BAND_VALUES = {"energy": (2, 4, 6, 8, 10), "darkness": (2, 4, 6, 8, 10), "melody": (2, 5, 8)}
_BAND_TOPS = {"energy": (2, 4, 6, 8, 10), "darkness": (2, 4, 6, 8, 10), "melody": (3, 6, 10)}


def band_of(scale: str, value: int | None) -> int | None:
    """The 1-based band a stored value reads in; None for no rating."""
    if value is None:
        return None
    tops = _BAND_TOPS[scale]
    for band, top in enumerate(tops, start=1):
        if value <= top:
            return band
    return len(tops)


def band_value(scale: str, band: int) -> int:
    """What a press on a band stores."""
    values = BAND_VALUES[scale]
    if not 1 <= band <= len(values):
        raise ValueError(f"{scale} has no band {band}")
    return values[band - 1]


def texture_pair(a: int | None, b: int | None) -> bool:
    """Whether two stored «Μελωδία» values are both «υφή» (band 1). An unrated side is never a pair.
    Twin ``texturePair``; both sides are fed ``backend/tests/melody_texture_vectors.json``."""
    return band_of("melody", a) == 1 and band_of("melody", b) == 1


# --- the profile's words -----------------------------------------------------

STATUS_VALUES = ("unknown", "testing", "approved", "weapon", "retired", "avoid")
ROLE_VALUES = ("opener", "bridge", "reset", "closer")       # offered
OLD_ROLE_VALUES = ("peak", "builder", "afterhours")         # kept on a track that has one, never offered
VOICE_VALUES = ("none", "samples", "vocal")
FLOOR_RISK_VALUES = ("risky", "ok")
# The DJ profile's Greek for an offered role, an older role and the energy bands (lowest first), for the Markdown
# set report. Twins of ROLE_LABEL, OLD_ROLE_LABEL and BANDS.energy in lib/tasteProfile.ts (tests/test_export_greek.py
# compares them).
ROLE_LABEL = {"opener": "άνοιγμα", "bridge": "γέφυρα", "reset": "ανάσα", "closer": "κλείσιμο"}
OLD_ROLE_LABEL = {"peak": "κορύφωση", "builder": "χτίσιμο", "afterhours": "afterhours"}
ENERGY_BAND_NAMES = ("ηρεμία", "ζέσταμα", "ροή", "ώθηση", "αιχμή")


def role_parts(value: str | None) -> list[str]:
    """The roles in a stored ``set_role`` (a comma-separated list)."""
    return [part.strip() for part in (value or "").split(",") if part.strip()]


def profile_value_error(current: TrackDJProfile | None, data: dict) -> str | None:
    """Why a profile write is refused (the owner's Greek), or None.

    Only the keys in ``data`` are checked, and a value equal to the stored one
    always passes, so a track that carries an older word can still be saved.
    """
    def unchanged(key: str) -> bool:
        return current is not None and getattr(current, key) == data[key]

    if "personal_status" in data and not unchanged("personal_status"):
        # None and "" are refused too: the column is NOT NULL.
        if data["personal_status"] not in STATUS_VALUES:
            return "Η κατάσταση δεν είναι μία από τις επιλογές."
    if "set_role" in data and data["set_role"] and not unchanged("set_role"):
        if any(part not in ROLE_VALUES for part in role_parts(data["set_role"])):
            return "Ο ρόλος πρέπει να είναι ένας από τους: άνοιγμα, γέφυρα, ανάσα, κλείσιμο."
    if "vocal_density" in data and data["vocal_density"] and not unchanged("vocal_density"):
        if data["vocal_density"] not in VOICE_VALUES:
            return "Η «Φωνή» δέχεται μόνο: χωρίς φωνή, ομιλία / samples, φωνητικό."
    if "crowd_risk" in data and data["crowd_risk"] and not unchanged("crowd_risk"):
        if data["crowd_risk"] not in FLOOR_RISK_VALUES:
            return "Το «Ρίσκο για το floor» είναι μόνο ναι ή όχι."
    return None


# --- «Ρίσκο για το floor» -----------------------------------------------------

RISK_WEIRDNESS_MIN = 7


def floor_risk(prof: TrackDJProfile | None) -> bool:
    """Whether a track counts as a risk for the floor: the switch when it was ever
    set, else an old «Ιδιορρυθμία» of RISK_WEIRDNESS_MIN or more. A stored word
    outside the switch's two counts as never set. Status plays no part."""
    if prof is None:
        return False
    if prof.crowd_risk in FLOOR_RISK_VALUES:
        return prof.crowd_risk == "risky"
    return (prof.weirdness or 0) >= RISK_WEIRDNESS_MIN


def risky_criterion():
    """``floor_risk`` as a search criterion (the bare token ``risky``)."""
    return or_(
        TrackDJProfile.crowd_risk == "risky",
        and_(
            func.coalesce(TrackDJProfile.crowd_risk, "").not_in(FLOOR_RISK_VALUES),
            TrackDJProfile.weirdness >= RISK_WEIRDNESS_MIN,
        ),
    )
