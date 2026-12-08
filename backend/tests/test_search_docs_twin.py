"""docs/SEARCH_SYNTAX.md names the search fields services/search.py knows (AGENTS.md: keep the two
in sync). The page does not yet name every older field, so those are listed here: a new field must be
documented, and a documented field must not disappear from the page."""
from __future__ import annotations

import re
from pathlib import Path

import pytest

from app.services import search

DOCS = Path(__file__).resolve().parents[2] / "docs/SEARCH_SYNTAX.md"

# Fields the page did not name on 2026-12-01. Remove a name once the page explains it.
NOT_YET_DOCUMENTED = {
    "album", "artist_confidence", "artist_review", "artist_scene", "artist_subgenre", "bassline",
    "chaos_level", "drop", "festival", "groove", "label", "lead", "mixability", "played", "rating",
    "tempo_bridge_score", "title", "year",
}


def _section() -> str:
    if not DOCS.is_file():
        pytest.fail(f"UNKNOWN: {DOCS} is missing; the search fields cannot be compared")
    text = DOCS.read_text(encoding="utf-8")
    assert text.startswith("# Search syntax\n"), "UNKNOWN: docs/SEARCH_SYNTAX.md does not start with '# Search syntax'"
    section = text.split("\n", 1)[1]
    assert section.strip(), "UNKNOWN: docs/SEARCH_SYNTAX.md has no text under its title"
    return section


def _fields() -> set[str]:
    return set(search._PROFILE_NUM) | set(search._TRACK_NUM) | set(search._STR_FIELDS) | set(search._SORT_FIELDS)


def test_every_search_field_is_documented_or_listed_as_not_yet():
    section = _section()
    undocumented = {name for name in _fields() if not re.search(rf"(?<![\w-]){re.escape(name)}:", section)}
    assert undocumented - NOT_YET_DOCUMENTED == set(), "document these fields in docs/SEARCH_SYNTAX.md"
    assert NOT_YET_DOCUMENTED - undocumented == set(), "now documented: remove them from NOT_YET_DOCUMENTED"


def test_the_list_names_only_real_fields():
    assert NOT_YET_DOCUMENTED <= _fields()
