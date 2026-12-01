"""Read-only import of Traktor's keys into `tracks.key_traktor`.

Data safety: Traktor's `collection.nml` is never written, moved or locked. It is copied once into a private
temporary folder and only that copy is parsed; the live file is opened for nothing but that copy. Only
`tracks.key_traktor` is written, and only for tracks whose path Traktor lists with a key: a track the
collection no longer lists, or lists without a key, keeps the key it had.
"""
from __future__ import annotations

import os
import re
import shutil
import sys
import tempfile
import unicodedata
import xml.etree.ElementTree as ElementTree
from pathlib import Path

from sqlmodel import Session, select

from ..models import Track

DEFAULT_ROOT = Path("~/Documents/Native Instruments")
COLLECTION = "collection.nml"
_FOLDER = re.compile(r"Traktor (\d+(?:\.\d+)*)")
_PITCHES = ("C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B")
COUNTS = ("entries", "matched", "added", "updated", "unchanged", "without_key", "no_entry")


class TraktorImportError(Exception):
    """Ends the import before anything is written; the message is user-facing Greek."""


def traktor_key(value: str | int | None) -> str | None:
    """Traktor's MUSICAL_KEY VALUE as a key name in key_djay's notation: 0-11 the major keys from C upward by
    semitone, 12-23 the minor keys from C minor upward (15 = "D# minor")."""
    try:
        index = int(value)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return None
    if not 0 <= index < 24:
        return None
    return f"{_PITCHES[index % 12]} {'minor' if index >= 12 else 'major'}"


def _denied() -> TraktorImportError:
    text = "Δεν επιτρέπεται η ανάγνωση της συλλογής του Traktor."
    if sys.platform == "darwin":
        return TraktorImportError(f"{text} Επίτρεψε την πρόσβαση στον φάκελο Έγγραφα στις Ρυθμίσεις συστήματος "
                                  "▸ Απόρρητο και ασφάλεια και ξαναδοκίμασε.")
    return TraktorImportError(f"{text} Έλεγξε ότι ο φάκελός της διαβάζεται και ξαναδοκίμασε.")


def _version(name: str) -> tuple[int, ...] | None:
    match = _FOLDER.fullmatch(name)
    return tuple(int(part) for part in match[1].split(".")) if match else None


def resolve_collection(settings) -> Path:
    """`traktor_collection` when set; else collection.nml in the newest "Traktor <version>" folder (versions
    compared as numbers) under ~/Documents/Native Instruments that has one, else in the newest folder."""
    if settings.traktor_collection:
        return Path(settings.traktor_collection).expanduser()
    root = DEFAULT_ROOT.expanduser()
    try:
        folders = sorted(((v, p) for p in root.iterdir() if p.is_dir() and (v := _version(p.name)) is not None),
                         reverse=True)
        for _, folder in folders:
            if (folder / COLLECTION).is_file():
                return folder / COLLECTION
    except PermissionError as exc:  # e.g. macOS refused access to Documents: never report "not found"
        raise _denied() from exc
    except OSError:
        folders = []
    return (folders[0][1] if folders else root / "Traktor") / COLLECTION


def entry_paths(volume: str, directory: str, file: str) -> list[str]:
    """The paths a LOCATION may name, NFC, in the order they are tried. DIR separates folders with "/:"
    ("/:Media - Music/:Music/:"). On the boot volume the path starts at "/" (VOLUME is the volume's name,
    "Macintosh HD"); on another volume it is under /Volumes/<VOLUME>. A Windows drive ("C:") prefixes the
    folders with backslashes (untested on Windows)."""
    parts = [part for part in directory.split("/:") if part]
    paths = ["/" + "/".join([*parts, file]), "/".join(["/Volumes", volume, *parts, file])]
    if re.fullmatch(r"[A-Za-z]:", volume):
        paths.insert(0, volume + "\\" + "\\".join([*parts, file]))
    return [unicodedata.normalize("NFC", path) for path in paths]


def read_collection(path: Path) -> list[tuple[list[str], str | None]]:
    """(candidate paths, key or None) of every collection ENTRY with a LOCATION, read from `path` (a copy)."""
    entries = []
    try:
        for _event, element in ElementTree.iterparse(path, events=("end",)):
            if element.tag != "ENTRY":
                continue
            location = element.find("LOCATION")
            if location is not None and location.get("FILE"):
                key = element.find("MUSICAL_KEY")
                entries.append((entry_paths(location.get("VOLUME", ""), location.get("DIR", ""),
                                            location.get("FILE", "")),
                                traktor_key(key.get("VALUE")) if key is not None else None))
            element.clear()
    except ElementTree.ParseError as exc:
        raise TraktorImportError("Η συλλογή του Traktor δεν διαβάζεται (ίσως το Traktor τη γράφει τώρα). "
                                 "Κλείσε το Traktor και ξαναδοκίμασε.") from exc
    return entries


def _private_copy(source: Path, folder: Path) -> Path:
    copy = folder / COLLECTION
    try:
        if not source.is_file():
            raise TraktorImportError(f"Δεν βρέθηκε η συλλογή του Traktor: {source}")
        shutil.copyfile(source, copy)
    except PermissionError as exc:
        raise _denied() from exc
    except OSError as exc:
        raise TraktorImportError(f"Η συλλογή του Traktor δεν αντιγράφεται: {exc.strerror or exc}") from exc
    return copy


def run_import(session: Session, *, settings=None, collection: Path | None = None) -> dict:
    """Read Traktor's keys from a private copy of its collection and write `tracks.key_traktor` for the
    tracks it lists with a key. Returns the counts (COUNTS) and the collection's path."""
    from ..config import get_settings
    from .library_paths import logical_source_path, mapping_context

    source = collection or resolve_collection(settings or get_settings())
    with tempfile.TemporaryDirectory(prefix="cratemind-traktor-") as folder:
        entries = read_collection(_private_copy(source, Path(folder)))
    mappings, strict = mapping_context()

    def catalog_path(candidate: str) -> str:
        """The catalog holds logical paths: a local path under a music folder whose local prefix differs from
        its logical one is translated first, as the djay import does; else the path is looked up as it is."""
        if strict:
            try:
                candidate = logical_source_path(candidate, mappings)
            except (OSError, ValueError):  # PathResolutionError is an OSError: unmapped, switched off, away
                pass
        return unicodedata.normalize("NFC", candidate)

    rows = session.exec(select(Track.id, Track.absolute_path, Track.key_traktor)).all()
    by_path = {unicodedata.normalize("NFC", path): track_id for track_id, path, _ in rows}
    stored = {track_id: key for track_id, _, key in rows}
    found: dict[int, str | None] = {}
    for paths, key in entries:
        track_id = next((by_path[key_path] for path in paths if (key_path := catalog_path(path)) in by_path), None)
        if track_id is not None and (track_id not in found or key is not None):
            found[track_id] = key  # a second entry for the same file counts only when it has a key
    counts = dict.fromkeys(COUNTS, 0)
    counts.update(entries=len(entries), matched=len(found), no_entry=len(rows) - len(found))
    changes = []
    for track_id, key in found.items():
        if key is None:
            counts["without_key"] += 1
        elif stored[track_id] == key:
            counts["unchanged"] += 1
        else:
            counts["added" if stored[track_id] is None else "updated"] += 1
            changes.append((key, track_id))
    if changes:
        session.connection().exec_driver_sql("UPDATE tracks SET key_traktor = ? WHERE id = ?", changes)
    session.commit()
    return {**counts, "collection": os.fspath(source)}
