"""Local-only companions. No settings or database access during a generation switch."""
from __future__ import annotations

import json
import os
import shutil
from pathlib import Path

from . import mix_log, mix_notes

MEMBER = "mix-debrief"
MARKER = "mix-recovery.json"
LOCAL = {"launch", "upgrade", "pre_restore", "removal", "conversion", "activation", "file_import", "metadata_import", "vocabulary",
         "replace_file"}
WARNING = "Δεν αντιγράφηκαν οι καταγραφές μίξης. Το προηγούμενο αντίγραφό τους διατηρήθηκε."


def snapshot(catalog: Path, staging: Path) -> dict | None:
    from .backup import _check_space, _sha256, _sync_directory
    folder = mix_log.home(catalog)
    notes = {}
    incomplete = False
    with mix_log.guard:
        prefixes = {p: p.stat().st_size for p in mix_log.files(folder)}
        # Snapshot the small atomic files at the same instant as the append-only prefixes.
        for log in prefixes:
            try:
                path = mix_notes.path_for(log)
                if path.exists():
                    raw = path.read_bytes()
                    mix_notes.decode(raw)
                    notes[log.parent.name] = raw
            except (OSError, ValueError):
                incomplete = True
    if not prefixes:
        return None
    _check_space(staging, sum(prefixes.values()) + sum(map(len, notes.values())))
    dest = staging / MEMBER
    dest.mkdir()
    entries = {}
    for path, length in prefixes.items():
        key = path.parent.name
        target = dest / (key + ".jsonl")
        with path.open("rb") as src, target.open("xb") as out:
            remaining = length
            while remaining:
                block = src.read(min(remaining, 1024 * 1024))
                if not block:
                    raise OSError("Incomplete mix log")
                out.write(block)
                remaining -= len(block)
            out.flush()
            os.fsync(out.fileno())
        entries[key] = {"size": length, "sha256": _sha256(target)}
    member = {"scope": folder.name, "logs": entries}
    if incomplete:
        member["notes_incomplete"] = True
    for key, raw in notes.items():
        target = dest / (key + ".json")
        with target.open("xb") as out:
            out.write(raw)
            out.flush()
            os.fsync(out.fileno())
        member.setdefault("written", {})[key] = {"size": target.stat().st_size, "sha256": _sha256(target)}
    _sync_directory(dest)
    return member


def _members(member):
    for key, entry in member["logs"].items():
        yield key, ".jsonl", entry
    for key, entry in member.get("written", {}).items():
        yield key, ".json", entry


def verify(bundle: Path, member: dict, deep: bool):
    from .backup import _sha256
    if not isinstance(member, dict) or not isinstance(member.get("scope"), str) or not isinstance(member.get("logs"), dict):
        raise ValueError("Invalid mix backup")
    folder = bundle / MEMBER
    if folder.is_symlink() or not folder.is_dir():
        raise ValueError("Invalid mix backup folder")
    if not isinstance(member.get("written", {}), dict):
        raise ValueError("Invalid written debriefs")
    for key, suffix, entry in _members(member):
        if not mix_log.UID.fullmatch(key) or key not in member["logs"] or not isinstance(entry, dict):
            raise ValueError("Invalid mix backup member")
        path = folder / (key + suffix)
        if (path.is_symlink() or not path.is_file() or entry.get("size") != path.stat().st_size
                or (suffix == ".json" and entry["size"] > mix_notes.MAX_BYTES)
                or (deep and entry.get("sha256") != _sha256(path))):
            raise ValueError("Invalid mix backup file")
        if deep and suffix == ".json":
            mix_notes.decode(path.read_bytes())


def size(manifest):
    return sum(entry["size"] for _, _, entry in _members(manifest.get(MEMBER, {"logs": {}})))


def stage(bundle, dest, member):
    from .backup import _fsync, _sync_directory
    (dest / MEMBER).mkdir()
    for key, suffix, _ in _members(member):
        name = key + suffix
        path = dest / MEMBER / name
        shutil.copyfile(bundle / MEMBER / name, path)
        _fsync(path)
    _sync_directory(dest / MEMBER)


def recover(dataset) -> str | None:
    """The staged copy lives on the new generation, independent of the dismissible outcome."""
    from .backup import _atomic_replace, _sha256, _sync_directory
    directory = dataset.generation_dir
    marker = directory / MARKER
    if not marker.exists():
        return None
    record = json.loads(marker.read_text(encoding="utf-8"))
    member = record["member"]
    if record["generation"] != dataset.generation or marker.is_symlink():
        raise ValueError("Invalid mix recovery")
    folder = mix_log.home(dataset.catalog_path)
    verify(directory, member, True)
    conflicts = set()
    if member["scope"] != folder.name:
        result = "Οι καταγραφές μίξης ανήκουν σε άλλη συλλογή και δεν συνδέθηκαν."
    else:
        folder.mkdir(parents=True, exist_ok=True)
        for key, entry in member["logs"].items():
            path = mix_log.log_path(folder, key)
            if path.exists():
                if _sha256(path) != entry["sha256"]:
                    conflicts.add(key)
                continue
            path.parent.mkdir(exist_ok=True)
            partial = path.with_suffix(".pending")
            if partial.is_symlink():
                raise ValueError("Invalid mix restore path")
            partial.unlink(missing_ok=True)
            with (directory / MEMBER / (key + ".jsonl")).open("rb") as src, partial.open("xb") as out:
                shutil.copyfileobj(src, out)
                out.flush()
                os.fsync(out.fileno())
            if _sha256(partial) != entry["sha256"]:
                raise ValueError("Mix restore failed")
            _atomic_replace(partial, path)
        matching = set(member["logs"]) - conflicts
        for key in member.get("written", {}):
            if key in matching:
                try:
                    mix_notes.restore(mix_log.log_path(folder, key), directory / MEMBER / (key + ".json"), matching)
                except ValueError:
                    conflicts.add(key)  # Keep a damaged or oversized local companion intact.
        _sync_directory(folder)
        result = (f"Διατηρήθηκαν οι τρέχουσες εκδοχές σε {len(conflicts)} καταγραφές μίξης."
                  if conflicts else "Οι καταγραφές μίξης είναι διαθέσιμες.")
    marker.unlink()
    _sync_directory(directory)
    shutil.rmtree(directory / MEMBER, ignore_errors=True)
    return result
