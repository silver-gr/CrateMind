"""CSV export of tracks + DJ profile for audit/review/sharing."""
from __future__ import annotations

import csv
from collections import defaultdict
from pathlib import Path

from sqlmodel import Session, select

from ..models import Facet, Tag, Track, TrackDJProfile, TrackTag
from . import export_names
from .musical_key import to_camelot
from .recommender import shown_key
from .tempo import bpm_source, effective_bpm

_COLUMNS = [
    "id", "artist", "title", "album", "label", "year", "genre", "bpm",
    "key_text", "duration", "energy", "intensity", "darkness", "valence", "melody",
    "weirdness", "mixability", "confidence", "set_role", "transition_role",
    "psy_substyle", "personal_status", "absolute_path", "effective_bpm", "bpm_source",
    "vocal_density", "crowd_risk",  # added last, so no older column moved
    "effective_key",  # the key the app shows (a hand key first) as a Camelot code; `key_text` stays the file's tag
    "key_source",  # where that key comes from: resolve_key's source word(s), "analyzed+djay" when analyses agree
]
# The column heads, in the app's own words (the DJ profile's: the exporter does not know the library's profile).
# Only the heads are Greek, on purpose and until the owner says otherwise: a cell holds the stored value, the one
# the search language reads (`status:weapon`, `role:reset`, `vocal:vocal`, a BPM source such as `metadata`).
# The app's Greek for those words depends on the library's profile (therapy shows another status list), which
# the exporter does not know, and neither the heads below nor a cell word list has been shown to the owner yet.
# «Φωνή (προφίλ)», since therapy's ready vocabulary is itself named «Φωνή» and would otherwise export as
# «Φωνή (2)». tests/test_export_greek.py compares the words the frontend also writes (labels.ts, tasteProfile.ts).
HEADERS = {
    "id": "ID", "artist": "Καλλιτέχνης", "title": "Τίτλος", "album": "Άλμπουμ", "label": "Δισκογραφική",
    "year": "Έτος", "genre": "Είδος", "bpm": "BPM (tag)", "key_text": "Key (tag)", "duration": "Διάρκεια (δευτ.)",
    "energy": "Ενέργεια", "intensity": "Ένταση", "darkness": "Σκοτεινότητα", "valence": "Σθένος",
    "melody": "Μελωδία", "weirdness": "Ιδιορρυθμία", "mixability": "Mixability", "confidence": "Σιγουριά",
    "set_role": "Ρόλος στο set", "transition_role": "Ρόλος μετάβασης", "psy_substyle": "Υποείδος",
    "personal_status": "Κατάσταση", "absolute_path": "Διαδρομή αρχείου", "effective_bpm": "BPM",
    "bpm_source": "Πηγή BPM", "vocal_density": "Φωνή (προφίλ)", "crowd_risk": "Ρίσκο για το floor",
    "effective_key": "Key", "key_source": "Πηγή key",
}


def _facet_columns(session: Session) -> tuple[list[tuple[str, str, Facet]], dict[int, dict[str, list[str]]]]:
    """One column per vocabulary in (sort_order, id) order, keyed facet:<id> so
    equal labels never collide; a label repeating another vocabulary or a base
    column's head is shown as «label (2)».
    Cells come from one read over all vocabulary tags (no per-track binding)."""
    facets = session.exec(select(Facet).order_by(Facet.sort_order, Facet.id)).all()
    columns, seen = [], defaultdict(int, dict.fromkeys(HEADERS.values(), 1))  # never repeat a base column
    for facet in facets:
        seen[facet.label] += 1
        header = facet.label if seen[facet.label] == 1 else f"{facet.label} ({seen[facet.label]})"
        columns.append((f"facet:{facet.id}", header, facet))
    cells: dict[int, dict[str, list[str]]] = defaultdict(lambda: defaultdict(list))
    by_key = {facet.key: f"facet:{facet.id}" for facet in facets}
    if by_key:
        rows = session.exec(
            select(TrackTag.track_id, Tag.category, Tag.name).join(Tag, Tag.id == TrackTag.tag_id)
            .where(Tag.category.in_(list(by_key))).order_by(Tag.id)
        ).all()
        for track_id, key, name in rows:
            if name.startswith(f"{key}:"):
                cells[track_id][by_key[key]].append(name[len(key) + 1:])
    return columns, cells


def export_csv(session: Session, tracks: list[Track], dest: Path, overwrite: bool = False,
               names: export_names.Names | None = None) -> Path:
    if dest.exists() and not overwrite:
        raise FileExistsError(f"{dest} exists (pass overwrite=true to replace)")
    dest.parent.mkdir(parents=True, exist_ok=True)
    facet_columns, facet_cells = _facet_columns(session)
    fieldnames = _COLUMNS + [field for field, _header, _facet in facet_columns]
    # Excel opens a double-clicked .csv with the system list separator and code page. The BOM makes
    # it read UTF-8; ';' is the list separator under Greek regional settings (whose decimal is ',').
    # No "sep=" line: with one, Excel ignores the BOM.
    with dest.open("w", newline="", encoding="utf-8-sig") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames, delimiter=";")
        writer.writerow({**{c: HEADERS[c] for c in _COLUMNS}, **{field: header for field, header, _facet in facet_columns}})
        for t in tracks:
            prof = session.get(TrackDJProfile, t.id)
            row = {c: getattr(t, c, None) for c in _COLUMNS}
            row["artist"], row["title"] = export_names.of(t, names)
            row["effective_bpm"] = effective_bpm(t)
            row["bpm_source"] = bpm_source(t)
            shown = shown_key(t)
            row["effective_key"] = to_camelot(shown.key) or shown.key  # a Camelot code; a text no reader takes as stored
            # Where the key comes from, as stored words ("manual", "metadata", "analyzed", "djay", "traktor"), or
            # the analyses that agree on it joined by "+" ("analyzed+djay"); empty without a key.
            row["key_source"] = "+".join(shown.agree)
            if prof:
                for c in _COLUMNS:
                    if hasattr(prof, c) and getattr(prof, c) is not None:
                        row[c] = getattr(prof, c)
            for field, values in facet_cells.get(t.id, {}).items():
                row[field] = "; ".join(values)
            # Greek Excel reads '.' as the thousands separator, so "240.024" (an ffprobe duration on a
            # whole millisecond) would show as 240024. Two decimals at most keep every number text.
            writer.writerow({k: round(v, 2) if isinstance(v, float) else v for k, v in row.items()})
    return dest
