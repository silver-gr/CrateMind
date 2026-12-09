"""Which stored beat grid a track's decks use: the one choice `GET /tracks/{id}/beatgrid` serves and the
Rekordbox export writes (services/exporter_rekordbox.py). Pure: rows in, a row out."""
from __future__ import annotations

from ..models import TrackBeatgrid
from . import beatgrid_detect, djay_import


def choose(rows: list[TrackBeatgrid]) -> TrackBeatgrid | None:
    """CrateMind's own grid when it is confident (measured: docs/BEATGRID_DETECTION.md), else djay's.
    A row from before the detector followed timing jumps and tempo changes is one steady grid: until the next
    analysis replaces it, djay's flexible grid still goes ahead of it. `rows` in id order."""
    djay = next((r for r in rows if r.source == djay_import.SOURCE and not r.edited and r.anchor_s is not None), None)
    own = next((r for r in rows if r.source == beatgrid_detect.SOURCE and r.anchor_s is not None
                and (r.confidence or 0) >= beatgrid_detect.MIN_CONFIDENCE), None)
    current = own is not None and (own.source_version or 0) >= beatgrid_detect.LISTS_SINCE
    return own if current else (djay if djay is not None and not djay.straight else own or djay)
