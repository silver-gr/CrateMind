"""Psytrance joined the genres artist research may pick (owner, 2026-11-28): research had been calling general
psytrance artists Full-On. It needs a scene cluster, a track substyle, a ladder rung and a prompt rule."""
from __future__ import annotations

import json
import re
from pathlib import Path

import pytest

from app.artist_vocab import (
    ALLOWED_ARTIST_GENRES, artist_substyle, genre_scene_cluster, normalize_artist_genre, pickable_artist_genre,
)
from app.models import Track, TrackDJProfile
from app.services import artist_genre_research as research
from app.services import recommender

FRONTEND = Path(__file__).resolve().parents[2] / "frontend" / "src"


def _listed(path: Path, name: str) -> tuple[str, ...]:
    block = re.search(rf"export const {name} = \[(.*?)\]", path.read_text(encoding="utf-8"), re.S).group(1)
    return tuple(re.findall(r'"([^"]+)"', block))


@pytest.mark.parametrize("spelling", ["Psytrance", "psy-trance", "Psy Trance", "Psychedelic Trance", "PSYTRANCE"])
def test_psytrance_spellings_resolve_to_it(spelling):
    assert normalize_artist_genre(spelling) == "Psytrance"
    assert pickable_artist_genre(spelling) == "Psytrance"


@pytest.mark.parametrize("alias,canonical", [
    ("full on psytrance", "Full-On"), ("night full on psytrance", "Night Full-On"),
    ("morning full on psytrance", "Morning Full-On"), ("dark psytrance", "Darkpsy"),
    ("forest psytrance", "Forest"), ("progressive psytrance", "Prog-psy"), ("hi tech psytrance", "Hi-Tech"),
    ("twilight psytrance", "Twilight"),
])
def test_other_genres_aliases_with_the_word_keep_their_genre(alias, canonical):
    assert normalize_artist_genre(alias) == canonical


def test_psytrance_has_a_scene_a_substyle_and_full_ons_rung():
    assert "Psytrance" in ALLOWED_ARTIST_GENRES
    assert genre_scene_cluster("Psytrance") == "psytrance (regular)"
    assert artist_substyle("Psytrance") == "psytrance"
    assert recommender.STYLE_RUNG["Psytrance"] == recommender.STYLE_RUNG["Full-On"]
    assert recommender.style_fit("Psytrance", "Full-On")[0] == 6.0


def test_a_plain_psytrance_file_tag_still_gives_no_style():
    track = Track(absolute_path="/lib/a.wav", genre="Psy-Trance")
    assert recommender.track_style(track, None, None) is None
    assert recommender.track_style(track, None, "Psytrance") == "Psytrance"
    assert recommender.track_style(track, TrackDJProfile(track_id=1, psy_substyle="psytrance"), None) == "Psytrance"
    assert recommender.track_style(Track(absolute_path="/lib/b.wav", genre="Darkpsy"), None, None) == "Darkpsy"


def test_the_substyle_list_and_labels_follow_the_genres():
    editor = FRONTEND / "components" / "ProfileEditor.tsx"
    if not editor.exists():
        pytest.skip("UNKNOWN: frontend/src/components/ProfileEditor.tsx is not in this checkout")
    assert _listed(editor, "SUBSTYLES") == tuple(artist_substyle(g) for g in ALLOWED_ARTIST_GENRES)
    labels = (FRONTEND / "lib" / "labels.ts").read_text(encoding="utf-8")
    for genre in ALLOWED_ARTIST_GENRES:
        assert f'"{artist_substyle(genre)}": "{genre}"' in labels


def test_the_prompt_says_when_to_pick_psytrance_and_when_full_on(monkeypatch):
    prompt = research._system_prompt()
    assert '"Psytrance"' in prompt
    assert "Full-On is never the default for psytrance" in prompt


def test_a_finding_records_the_genre_list_it_was_made_with(monkeypatch):
    monkeypatch.setattr(research.llm_client, "research_json", lambda *a: {
        "result": {"artist_id": 7, "status": "classified", "identity_match": True, "primary_subgenre": "Psytrance",
                   "secondary_subgenres": ["Full-On"], "outside_genre": None, "confidence_label": "medium",
                   "reason": "Η δισκογραφική γράφει psytrance.",
                   "sources": [{"url": "https://label.example/a", "evidence": "Psychedelic trance producer."}]},
        "sources": ["https://label.example/a"], "model": "m", "reasoning_effort": "high", "search_calls": 1,
    })
    candidate = research.research_artist({"id": 7, "canonical_name": "A", "normalized_name": "a"})
    assert candidate["primary_subgenre"] == "Psytrance" and candidate["scene_cluster"] == "psytrance (regular)"
    assert json.loads(candidate["secondary_subgenres_json"]) == ["Full-On"]
    assert candidate["research"]["genre_list"] == research.GENRE_LIST_VERSION
    assert research.research_info(candidate["raw_llm_json"])["genre_list"] == research.GENRE_LIST_VERSION


def test_an_outside_genre_named_psytrance_is_now_a_list_genre(monkeypatch):
    monkeypatch.setattr(research.llm_client, "research_json", lambda *a: {
        "result": {"artist_id": 7, "status": "outside_list", "identity_match": True, "primary_subgenre": None,
                   "secondary_subgenres": [], "outside_genre": "Psytrance", "confidence_label": "medium",
                   "reason": "Psytrance.", "sources": [{"url": "https://label.example/a", "evidence": "Psytrance."}]},
        "sources": ["https://label.example/a"], "model": "m", "reasoning_effort": "high", "search_calls": 1,
    })
    with pytest.raises(research.llm_client.LLMClientError):
        research.research_artist({"id": 7, "canonical_name": "A", "normalized_name": "a"})
