"""Small controlled vocabulary for artist intelligence."""
from __future__ import annotations

import re

# The genres artist research may pick, as main or secondary genre, and the manual correction offers.
# Psytrance (the general, classic style) joined on 2026-11-28: research had been calling such artists Full-On.
ALLOWED_ARTIST_GENRES = (
    "Goa Trance", "Psytrance", "Prog-psy", "Full-On", "Morning Full-On", "Night Full-On", "Twilight",
    "Darkpsy", "Forest", "Hi-Tech", "Psycore", "Zenonesque",
)
# Genres that can no longer be picked but may be stored (findings, confirmed genres, secondary lists). They still
# normalize, show, search and score as before. Psydub left on 2026-11-28: it is downtempo to the owner.
RETIRED_ARTIST_GENRES = ("Psydub",)
KNOWN_ARTIST_GENRES = ALLOWED_ARTIST_GENRES + RETIRED_ARTIST_GENRES

_GENRE_ALIASES = {
    "Goa Trance": ("goa",),
    # Exact spellings only: "full on psytrance", "dark psytrance" and the like stay with their own genres.
    "Psytrance": ("psy trance", "psychedelic trance", "regular psytrance", "classic psytrance"),
    "Prog-psy": ("prog psy", "progpsy", "progressive psytrance", "progressive psy"),
    "Full-On": ("fullon", "full on psytrance"),
    "Morning Full-On": ("morning fullon", "morning full on psytrance"),
    "Night Full-On": ("night fullon", "night full on psytrance"),
    "Twilight": ("twilight psy", "twilight psytrance"),
    "Darkpsy": ("dark psy", "dark psytrance"),
    "Forest": ("forest psy", "forest psytrance"),
    "Hi-Tech": ("hitech", "hi tech psytrance"),
    "Psycore": ("psy core",),
    "Zenonesque": (),
    "Psydub": ("psy dub", "psychedelic dub"),
}


def _genre_key(value: str) -> str:
    return re.sub(r"[\s_-]+", " ", value.strip().casefold())


def normalize_artist_genre(value: str | None) -> str | None:
    """Canonicalize spellings of every known genre (retired ones included), without collapsing distinct or
    out-of-list styles. New research uses `pickable_artist_genre`."""
    if not isinstance(value, str) or not value.strip():
        return None
    key = _genre_key(value)
    for genre, aliases in _GENRE_ALIASES.items():
        if key in {_genre_key(name) for name in (genre, *aliases)}:
            return genre
    return None


def pickable_artist_genre(value: str | None) -> str | None:
    """The canonical genre when research may still pick it; a retired genre is outside the list."""
    genre = normalize_artist_genre(value)
    return genre if genre in ALLOWED_ARTIST_GENRES else None


def artist_substyle(genre: str | None) -> str | None:
    """An artist genre in the tracks' substyle vocabulary ("Hi-Tech Psytrance" -> "hi-tech", "Goa Trance" -> "goa");
    a genre outside the list keeps its own spelling."""
    canonical = normalize_artist_genre(genre)
    if canonical:
        return "goa" if canonical == "Goa Trance" else canonical.casefold().replace(" ", "-")
    return genre.strip() if isinstance(genre, str) and genre.strip() else None


def genre_scene_cluster(genre: str | None) -> str:
    """Project precise genres into the existing, broader scene vocabulary."""
    return {
        "Goa Trance": "psytrance (regular)",
        "Psytrance": "psytrance (regular)",
        "Prog-psy": "progressive psytrance",
        "Full-On": "full-on",
        "Morning Full-On": "full-on",
        "Night Full-On": "night full-on",
        "Twilight": "twilight",
        "Darkpsy": "darkpsy",
        "Forest": "forest",
        "Hi-Tech": "hi-tech",
        "Psycore": "psycore",
        "Zenonesque": "progressive psytrance",
        "Psydub": "psydub / tribal bass",
    }.get(genre, "unknown / mixed")


ALLOWED_SCENE_CLUSTERS = [
    "psybient / psychill",
    "psydub / tribal bass",
    "organic bass / glitch-hop",
    "progressive psytrance",
    "futureprog",
    "night full-on",
    "full-on",
    "twilight",
    "psytrance (regular)",
    "forest",
    "experimental",
    "melodic hi-tech",
    "forest hi-tech",
    "dark hi-tech",
    "darkpsy",
    "hi-tech",
    "psycore",
    "unknown / mixed",
]


def normalize_scene_cluster(value: str | None) -> str:
    if not value:
        return "unknown / mixed"
    lowered = value.strip().lower()
    for cluster in ALLOWED_SCENE_CLUSTERS:
        if lowered == cluster.lower():
            return cluster
    return "unknown / mixed"
