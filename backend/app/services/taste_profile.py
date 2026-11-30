"""The taste profile's bands: how a stored 1-10 rating reads, and what a press stores.

Storage stays 1-10. A band is what the DJ sees and presses: energy and darkness
read 0-2, 3-4, 5-6, 7-8, 9-10 and melody 0-3, 4-6, 7-10, so a stored 0 is the
lowest band. A press stores the band's value (2, 4, 6, 8, 10; melody 2, 5, 8),
and a value already stored is never rewritten.

Twin: ``frontend/src/lib/tasteProfile.ts``. Both sides are fed
``backend/tests/taste_profile_vectors.json``; keep them in step.
"""
from __future__ import annotations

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
