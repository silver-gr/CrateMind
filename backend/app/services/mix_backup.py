"""Local-only companions. No settings or database access during a generation switch."""
from __future__ import annotations

import json
import os
import shutil
from pathlib import Path

from . import mix_log

MEMBER = "mix-debrief"
MARKER = "mix-recovery.json"
LOCAL = {"launch", "upgrade", "pre_restore", "removal", "conversion"}
WARNING = "Δεν αντιγράφηκαν οι καταγραφές μίξης. Το προηγούμενο αντίγραφό τους διατηρήθηκε."


def snapshot(catalog: Path, staging: Path) -> dict | None:
    from .backup import _check_space, _sha256, _sync_directory
    folder = mix_log.home(catalog)
    with mix_log.guard:
        prefixes = {p: p.stat().st_size for p in mix_log.files(folder)}
    if not prefixes:
        return None
    _check_space(staging, sum(prefixes.values()))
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
    _sync_directory(dest)
    return {"scope": folder.name, "logs": entries}


def verify(bundle: Path, member: dict, deep: bool):
    from .backup import _sha256
    if not isinstance(member, dict) or not isinstance(member.get("scope"), str) or not isinstance(member.get("logs"), dict):
        raise ValueError("Invalid mix backup")
    folder = bundle / MEMBER
    if folder.is_symlink() or not folder.is_dir():
        raise ValueError("Invalid mix backup folder")
    for key, entry in member["logs"].items():
        if not mix_log.UID.fullmatch(key) or not isinstance(entry, dict):
            raise ValueError("Invalid mix backup member")
        path = folder / (key + ".jsonl")
        if (path.is_symlink() or not path.is_file() or entry.get("size") != path.stat().st_size
                or (deep and entry.get("sha256") != _sha256(path))):
            raise ValueError("Invalid mix backup file")


def size(manifest):
    return sum(entry["size"] for entry in manifest.get(MEMBER, {}).get("logs", {}).values())


def stage(bundle, dest, member):
    from .backup import _fsync, _sync_directory
    (dest / MEMBER).mkdir()
    for key in member["logs"]:
        name = key + ".jsonl"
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
    conflicts = 0
    if member["scope"] != folder.name:
        result = "Οι καταγραφές μίξης ανήκουν σε άλλη συλλογή και δεν συνδέθηκαν."
    else:
        folder.mkdir(parents=True, exist_ok=True)
        for key, entry in member["logs"].items():
            path = mix_log.log_path(folder, key)
            if path.exists():
                conflicts += _sha256(path) != entry["sha256"]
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
        _sync_directory(folder)
        result = (f"Διατηρήθηκαν οι τρέχουσες εκδοχές σε {conflicts} καταγραφές μίξης."
                  if conflicts else "Οι καταγραφές μίξης είναι διαθέσιμες.")
    marker.unlink()
    _sync_directory(directory)
    shutil.rmtree(directory / MEMBER, ignore_errors=True)
    return result
