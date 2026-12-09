"""Writes store_links.json: «Λίστα αντικατάστασης»'s search words and the stores' addresses for them, which
services/replace_list.py and frontend/src/lib/replaceList.ts must both give. Every name here is invented.

    cd backend && uv run python tests/fixtures/twins/make_store_links.py
"""
from __future__ import annotations

import json
from pathlib import Path

from app.services.replace_list import search_text, store_links

PAIRS = [
    ("Vapor Trail", "Night Drive"),
    ("Vapor Trail", "Night Drive (Original Mix)"),
    ("A & B", "C/D? E#1 (Remix) [VIP]"),
    ("Σκοτεινό Δάσος", "Νύχτα στο βουνό"),
    ("Ünïcødé  Act", "Café   Olé!*'()~"),
    ("Unknown Artist", "Lonely Title"),
    ("", "Only A Title"),
    (None, None),
    ("100%", "50+50=100 ; ok,yes"),
]


def main() -> None:
    vectors = []
    for artist, title in PAIRS:
        words = search_text(artist, title)
        vectors.append({"artist": artist, "title": title, "search": words,
                        "links": {link["store"]: link["url"] for link in store_links(words)}})
    path = Path(__file__).with_name("store_links.json")
    path.write_text(json.dumps(vectors, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
