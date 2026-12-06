"""The artist and title an export writes (M3U8, CSV, the Markdown set report).

With «Καθαρά ονόματα» off the answer is empty and every exporter writes the stored `tracks.artist/title`, as it
always did. With it on, the answer is what the app shows for each track: `canonical_library.overlay`, the same
projection the lists use, so a track without a stored name row exports the name its row shows. Read-only.
The JSON metadata export never asks: it is a dump of the tables, and `legacy_import` reads it back.
"""
from __future__ import annotations

from sqlmodel import Session

from ..models import Track
from . import names_switch
from .names_show import UNKNOWN_ARTIST  # noqa: F401  (the set report's word for a track without an artist)

Names = dict[int, tuple[str | None, str | None]]


def shown(session: Session, tracks: list[Track]) -> Names:
    """{track id: (artist, title)} as shown, or {} while the switch is off."""
    if not tracks or not names_switch.is_on(session):
        return {}
    from .canonical_library import overlay

    rows = overlay([track.model_dump(mode="json") for track in tracks], session)
    return {row["id"]: (row.get("artist"), row.get("title")) for row in rows}


def of(track: Track, names: Names | None) -> tuple[str | None, str | None]:
    """The track's exported (artist, title): the shown pair when `names` holds one, else the stored pair."""
    if names and track.id in names:
        return names[track.id]
    return track.artist, track.title


def by_name(tracks: list[Track], names: Names) -> list[Track]:
    """The «all tracks» order on the exported names: artist, then title, a missing value first, as the
    stored-name order (`ORDER BY artist, title`) places them."""
    def key(track: Track):
        artist, title = of(track, names)
        return (artist is not None, artist or "", title is not None, title or "")

    return sorted(tracks, key=key)
