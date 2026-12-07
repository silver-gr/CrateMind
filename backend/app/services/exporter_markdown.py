"""Markdown setlist export — for notes, posts, event reviews. Written in Greek, like the app."""
from __future__ import annotations

from pathlib import Path

from ..models import DJSet, Track
from . import export_names
from .musical_key import to_camelot
from .recommender import shown_key
from .tempo import effective_bpm


def _fmt_dur(seconds: float | None) -> str:
    if not seconds:
        return "--:--"
    m, s = divmod(int(seconds), 60)
    return f"{m}:{s:02d}"


def export_markdown(dj_set: DJSet, tracks: list[Track], dest: Path, overwrite: bool = False,
                    names: export_names.Names | None = None) -> Path:
    if dest.exists() and not overwrite:
        raise FileExistsError(f"{dest} exists (pass overwrite=true to replace)")
    dest.parent.mkdir(parents=True, exist_ok=True)
    lines = [f"# {dj_set.title}", ""]
    if dj_set.date:
        lines.append(f"**Ημερομηνία:** {dj_set.date}")
    total = sum(t.duration or 0 for t in tracks)
    lines.append(f"**Tracks:** {len(tracks)} · **Διάρκεια:** {_fmt_dur(total)}")
    lines.append("")
    for i, t in enumerate(tracks, 1):
        tempo = effective_bpm(t)
        bpm = f" — {tempo:g} BPM" if tempo is not None else ""
        # The key the app shows (a key picked by hand first, then the tag, then the analyses) as a Camelot code (a
        # text no reader takes stays as stored), with «?» after it when the app marks it uncertain (a tag or a hand
        # key never is).
        shown = shown_key(t)
        code = to_camelot(shown.key) or shown.key
        key = f" — {code}{'?' if shown.uncertain else ''}" if code else ""
        artist, title = export_names.of(t, names)
        lines.append(f"{i}. {artist or export_names.UNKNOWN_ARTIST} — {title or t.file_name}"
                     f" ({_fmt_dur(t.duration)}){bpm}{key}")
    if dj_set.notes:
        lines += ["", "## Σημειώσεις", "", dj_set.notes]
    dest.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return dest
