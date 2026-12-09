"""Writes replace_rows.json: what «Λίστα αντικατάστασης»'s exports write beside what the page shows, which
services/replace_list.py and frontend/src/lib/replaceList.ts + lib/fileQuality.ts must both give: the priority words,
the groups (keys, labels, members) and a file's claim and numbers. Every name here is invented.

    cd backend && uv run python tests/fixtures/twins/make_replace_rows.py
"""
from __future__ import annotations

import json
from pathlib import Path

from app.services.replace_list import PRIORITY_WORD, _claim, _numbers, group_key, groups

ARTISTS = ["Beta", "Alpha", "beta ", "  ", None, "ΔΑΣΟΣ", "δασος", "Δάσος", "Straße", "STRASSE", "İkon", "ikon",
           "Σκοτεινό Δάσος", " Σκοτεινό δάσος"]
FOLDERS = ["lib/x", "lib/y", "lib/x", "lib/Y", "lib/y/z"]

FILES = [
    {"codec": "mp3", "extension": "mp3", "kbps": 320, "bitrate": 320_000, "cutoff_hz": 16_538, "clips": None, "errors": None},
    {"codec": "mp3", "extension": ".MP3", "kbps": None, "bitrate": 191_500, "cutoff_hz": None, "clips": 3.25, "errors": 0},
    {"codec": "pcm_s24le", "extension": "aiff", "kbps": None, "bitrate": 2_116_800, "cutoff_hz": 15_990, "clips": 0.15, "errors": None},
    {"codec": "pcm_s16le", "extension": "wav", "kbps": None, "bitrate": None, "cutoff_hz": None, "clips": 1234.5, "errors": 2},
    {"codec": "pcm_f32le", "extension": "w64", "kbps": None, "bitrate": None, "cutoff_hz": None, "clips": None, "errors": None},
    {"codec": "pcm_mulaw", "extension": "wav", "kbps": None, "bitrate": None, "cutoff_hz": None, "clips": 0.04, "errors": None},
    {"codec": "flac", "extension": "flac", "kbps": None, "bitrate": 900_000, "cutoff_hz": 19_000, "clips": 2.35, "errors": None},
    {"codec": "alac", "extension": "m4a", "kbps": None, "bitrate": None, "cutoff_hz": None, "clips": None, "errors": None},
    {"codec": "wmav2", "extension": "wma", "kbps": 128, "bitrate": None, "cutoff_hz": None, "clips": None, "errors": None},
    {"codec": "aac", "extension": "m4a", "kbps": None, "bitrate": None, "cutoff_hz": 21_950, "clips": 999.95, "errors": 7},
    {"codec": "mp3", "extension": "mp3", "kbps": None, "bitrate": 192_500, "cutoff_hz": 1_234_560, "clips": None, "errors": None},
    {"codec": "vorbis", "extension": "ogg", "kbps": 160, "bitrate": 160_000, "cutoff_hz": None, "clips": None, "errors": None},
    {"codec": "weird_codec", "extension": "xyz", "kbps": None, "bitrate": None, "cutoff_hz": None, "clips": None, "errors": None},
    {"codec": None, "extension": "mp3", "kbps": None, "bitrate": None, "cutoff_hz": None, "clips": None, "errors": None},
]


def main() -> None:
    rows = [{"id": index + 1, "artist": artist, "folder": FOLDERS[index % len(FOLDERS)]}
            for index, artist in enumerate(ARTISTS)]
    grouped = {by: [{"key": group_key(members[0], by), "label": label, "ids": [row["id"] for row in members]}
                    for label, members in groups(rows, by)] for by in ("artist", "folder")}
    files = [{**row, "claim": _claim(row), "numbers": _numbers(row)} for row in FILES]
    vectors = {"priority": {str(tier): word for tier, word in PRIORITY_WORD.items()}, "rows": rows,
               "groups": grouped, "files": files}
    path = Path(__file__).with_name("replace_rows.json")
    path.write_text(json.dumps(vectors, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
