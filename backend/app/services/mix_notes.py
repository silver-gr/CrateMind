"""One atomic companion per journal. A split or merged History group has its own scorecard."""
from __future__ import annotations

import json
from pathlib import Path

from ..library_exchange.state import atomic_json
from . import mix_log

NAME = "scorecard.json"
MAX_BYTES = 4 * 1024 * 1024


def path_for(log: Path) -> Path:
    path = log.with_name(NAME)
    if path.is_symlink() or (path.exists() and (not path.is_file() or path.stat().st_size > MAX_BYTES)):
        raise ValueError("Invalid scorecard")
    return path


def decode(raw):
    try:
        data = json.loads(raw)
    except RecursionError:
        raise ValueError("Invalid scorecard") from None
    if not isinstance(data, dict) or data.get("version") != 1 or not isinstance(data.get("sessions"), dict):
        raise ValueError("Invalid scorecard")
    for entry in data["sessions"].values():
        if (not isinstance(entry, dict) or not isinstance(entry.get("logs"), list) or not entry["logs"]
                or not all(isinstance(k, str) and mix_log.UID.fullmatch(k) for k in entry["logs"])
                or not isinstance(entry.get("metrics"), list) or not isinstance(entry.get("written"), list)):
            raise ValueError("Invalid scorecard entry")
    return data["sessions"]


def _read(path):
    return decode(path.read_bytes()) if path.exists() else {}


def _document(sessions, reserve=0):
    data = {"version": 1, "sessions": sessions}
    if len(json.dumps(data, ensure_ascii=False, indent=2).encode()) + reserve > MAX_BYTES:
        raise ValueError("Oversized scorecard")
    return data


def _path(folder, report):
    # A merged session has one copy, under its first journal in stable ID order.
    return path_for(mix_log.log_path(folder, report["logs"][0]["id"]))


def saved(folder, report):
    entry = _read(_path(folder, report)).get(report["scorecard"])
    if entry is not None:
        return entry["written"]
    return None


def prepare(folder, report, items=None):
    """Check capacity before contacting the provider. Reserve room for three validated exercises."""
    path = _path(folder, report)
    sessions = _read(path)
    sessions[report["scorecard"]] = {
        "logs": [item["id"] for item in report["logs"]],
        "metrics": [row["metrics"] for row in report["rows"]],
        "written": items or [],
    }
    return path, _document(sessions, reserve=4096 if items is None else 0)


def save(folder, report, items):
    """Caller holds the journal writer lock through the revision check and publication."""
    atomic_json(*prepare(folder, report, items))


def restore(log, source, matching):
    """Restore missing revisions only if every contributing journal matches the backup."""
    archived = decode(source.read_bytes())
    path = path_for(log)
    current = _read(path)
    missing = {revision: entry for revision, entry in archived.items()
               if revision not in current and set(entry["logs"]) <= matching}
    if missing:
        atomic_json(path, _document({**current, **missing}))


def remove(folder, key):
    """Retirement has succeeded. Remove all dependent revisions, including merged sessions."""
    owner = mix_log.log_path(folder, key).parent
    (owner / NAME).unlink(missing_ok=True)
    try:
        owner.rmdir()
    except OSError:
        pass  # Don't remove unrelated contents.
    for log in mix_log.files(folder):
        try:
            path = path_for(log)
            sessions = _read(path)
        except (ValueError, OSError):
            continue  # An unreadable, unrelated file cannot prevent deleting this journal.
        keep = {k: v for k, v in sessions.items() if key not in v["logs"]}
        if len(keep) < len(sessions):
            if keep:
                atomic_json(path, _document(keep))
            else:
                path.unlink()
