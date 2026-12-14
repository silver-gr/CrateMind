"""Full-recording MLX observations and local ledger. All timings are in seconds."""

from __future__ import annotations

import hashlib
import json
import math
import re
from pathlib import Path

from .native import beat_at


def load_manifest(path: Path) -> list[dict]:
    rows = json.loads(path.read_text())
    if not isinstance(rows, list) or not rows:
        raise ValueError("empty manifest")
    ids, hashes = set(), set()
    for row in rows:
        if not isinstance(row, dict) or not row:
            raise ValueError("invalid row")
        track, digest = row.get("id"), row.get("audio_sha256")
        if type(track) is not int or track < 1 or track in ids:
            raise ValueError("missing or duplicate track id")
        if (
            not isinstance(digest, str)
            or not re.fullmatch("[a-f0-9]{64}", digest)
            or digest in hashes
        ):
            raise ValueError("invalid or duplicate recording hash")
        for field in ("duration_s", "bpm"):
            value = row.get(field)
            if type(value) not in (int, float) or not math.isfinite(value) or value <= 0:
                raise ValueError("invalid recording duration or BPM")
        if not isinstance(row.get("grid_revision"), str) or not row["grid_revision"]:
            raise ValueError("missing grid identity")
        for field in ("grid_confidence", "downbeat_confidence"):
            value = row.get(field)
            if value is not None and (type(value) not in (int, float) or not 0 <= value <= 1):
                raise ValueError("invalid confidence")
        ids.add(track)
        hashes.add(digest)
    return rows


def key(record: dict, config: dict) -> str:
    fields = {k: record[k] for k in ("audio_sha256", "duration_s", "grid_revision")}
    scope = dict(fields, schema=1, scope="full", config=config)
    return hashlib.sha256(json.dumps(scope, sort_keys=True, allow_nan=False).encode()).hexdigest()


def latest(out: Path, record: dict, config: dict) -> dict | None:
    digest = key(record, config)
    path = max((out / "ledger" / digest).glob("*.json"), default=None)
    if path is None:
        return None
    data = path.read_bytes()
    if path.stem.partition("-")[2] != hashlib.sha256(data).hexdigest():
        raise ValueError("corrupt ledger")
    run = json.loads(data)
    if run["key"] != digest or run["audio_sha256"] != record["audio_sha256"]:
        raise ValueError("observation identity differs")
    if run["status"] == "ok":
        events(run["raw"], record)
    return run


def events(raw: dict, record: dict) -> list[dict]:
    """Project the original segment starts without mapping e.g. chorus to Drop."""
    if (
        not isinstance(raw, dict)
        or not isinstance(raw.get("segments"), list)
        or not raw["segments"]
    ):
        raise ValueError("missing segments")
    duration = record["duration_s"]
    decoded = raw.get("decoded_s")
    # MP3 encoder padding and the last model frame can shift the end slightly.
    if type(decoded) not in (int, float) or not abs(decoded - duration) <= 0.15:
        raise ValueError("duration drift")
    result = []
    end = 0.0
    for part in raw["segments"]:
        if not isinstance(part, dict) or not part:
            raise ValueError("bad segment")
        start, stop, label = part.get("start"), part.get("end"), part.get("label")
        if (
            type(start) not in (float, int)
            or type(stop) not in (float, int)
            or not 0 <= start < stop <= decoded + 0.05
            or abs(start - end) > 0.001
            or not isinstance(label, str)
            or not label.strip()
            or not re.fullmatch(r"[a-zA-Z0-9 _-]{1,60}", label)
        ):
            raise ValueError("incomplete or overlapping segment")
        result.append(
            {
                "time_s": start,
                "beat": beat_at(record["beat_times_s"], start),
                "kind": "segment",
                "label": label,
            }
        )
        end = stop
    if abs(end - decoded) > 0.05:
        raise ValueError("partial recording")
    return result
