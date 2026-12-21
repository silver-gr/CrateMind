"""Join the immutable evidence to surviving History members and already measured recording reviews."""
from __future__ import annotations

import copy
import hashlib
import json
from dataclasses import dataclass, field
from functools import lru_cache

from . import export_folder, mix_log, mix_score, recording_review


@dataclass
class SessionLogs:
    start: int
    end: int
    members: set[int]
    logs: dict[str, mix_log.Index] = field(default_factory=dict)


def linked_sessions(session, folder):
    with mix_log.guard:
        entries = mix_log.entries(folder)
        if not entries:
            return [], {}
        snapshots = copy.deepcopy(entries)
    groups, identities = mix_log.history(session)
    views = [SessionLogs(round(1000 * group[0].start), round(1000 * max(p.end for p in group)),
                         {p.id for p in group}) for group in reversed(groups)]
    owners = {play_id: view for view in views for play_id in view.members}
    for key, idx in snapshots.items():
        for stream in idx.runs.values():
            for link in mix_log.verified_links(stream, identities):
                owners[link["play"]].logs[key] = idx
    return [view for view in views if view.logs], identities


def _pairs(session, views):
    """Only a measured file with a current signature is eligible. Listing recordings can invoke ffprobe."""
    measured = recording_review.cache_folder()
    try:
        folder = export_folder.current()
        if not folder.is_dir() or not measured.is_dir():
            return []
        names = [entry.stem for entry in measured.glob("*.json") if not entry.is_symlink()]
    except OSError:
        return []
    pairs = []
    for name in names:
        try:
            path = recording_review.recording_file(folder, name)
            saved = recording_review.kept(path)
            if not saved or path.with_suffix(".json").is_symlink():
                continue
            start, how = recording_review.recording_start(path, saved["seconds"])
            if not start or how not in ("exact", "file"):
                continue
            origin = round(start.timestamp() * 1000)
            end = origin + round(saved["seconds"] * 1000)
            if not any(origin <= v.end and end >= v.start for v in views):
                continue
            report = recording_review.report(session, folder, name, None)
            margin = 2000 if how == "file" else 0
            for move in report["transitions"]:
                pairs.append((origin + margin, end - margin, origin, move))
        except (ValueError, KeyError, TypeError, OSError, recording_review.RecordingError):
            continue
    return pairs


def level_change(row, ids, pairs):
    if row["partial"] or not all(ids.values()):
        return None, "λείπει η πλήρης αντιστοίχιση με τις αναπαραγωγές"
    first = row["reference"]
    last = "a" if first == "b" else "b"
    hits = [move for lo, hi, origin, move in pairs
            if lo <= row["start"] and hi >= row["end"]
            and move["from_play"] == ids[first] and move["to_play"] == ids[last]
            and origin + move["start"] * 1000 <= row["end"] + 1000
            and origin + move["end"] * 1000 >= row["start"] - 1000]
    if len(hits) != 1:
        return None, mix_score.NO_LEVEL if not hits else "περισσότερες από μία αναφορές καλύπτουν τη μετάβαση"
    if hits[0]["change_lu"] is None:
        return None, "δεν ακούστηκαν χωριστά και τα δύο κομμάτια για αρκετή ώρα"
    return hits[0]["change_lu"], None


@lru_cache(maxsize=12)
def _measure(path, size, modified):
    return mix_score.transitions(mix_log.records(path, size))


def affected(views, key):
    return [v.start for v in views if key in v.logs]


def file_info(key, idx, views):
    return {"id": key, "revision": idx.revision, "size": idx.size, "last": idx.last,
            "sessions": affected(views, key)}


def _one(folder, view, views, identities, pairs, tracks=None):
    rows, logs, gaps, unclosed = [], [], [], 0
    for key, idx in sorted(view.logs.items()):
        item = file_info(key, idx, views)
        logs.append(item)
        shared = len(item["sessions"]) > 1
        path = mix_log.log_path(folder, key)
        transitions, holes = _measure(path, idx.size, idx.modified)
        links = {}
        for run, stream in idx.runs.items():
            known = mix_log.verified_links(stream, identities)
            links[run] = {(l["deck"].lower(), l["token"], l["track"]): l["play"] for l in known}
            if shared and not view.members.intersection(links[run].values()):
                continue
            if not stream.closed:
                unclosed += 1
        gaps.extend(g for g in holes if not shared or view.members.intersection(links.get(g["run"], {}).values()))
        for transition in transitions:
            row = copy.deepcopy(transition)
            run = row.pop("run")
            ids = {k: links[run].get((k, deck.pop("token"), deck.pop("track"))) for k, deck in row["decks"].items()}
            bound = {i for i in ids.values() if i is not None}
            if shared and (not bound or not bound.issubset(view.members)):
                continue
            if not bound and not view.members.intersection(links[run].values()):
                continue
            value, why = level_change(row, ids, pairs)
            row["metrics"]["level"] = value
            if why:
                row["missing"]["level"] = why
            else:
                row["missing"].pop("level", None)
            row["metrics"]["start"] = (row["start"] - view.start) / 1000
            row["metrics"]["end"] = (row["end"] - view.start) / 1000
            if tracks is not None:
                # Only a verified play can establish provenance for an outbound label.
                row["_tracks"] = {side: identities[i][1] for side, i in ids.items() if i is not None}
            rows.append(row)
    rows.sort(key=lambda r: r["start"])
    if tracks is not None:
        tracks.extend(row.pop("_tracks") for row in rows)
    # Restoring identical files changes their mtime. Keep a portable scorecard identity
    # and a stricter, live revision for confirmations made in the current process.
    basis = [view.start, view.end, sorted(view.members), [(f["id"], f["size"]) for f in logs], rows]
    scorecard = hashlib.sha256(json.dumps(basis, sort_keys=True).encode()).hexdigest()
    revision = hashlib.sha256(json.dumps([scorecard, logs], sort_keys=True).encode()).hexdigest()
    return {"start": view.start, "end": view.end, "logs": logs, "rows": rows, "gaps": mix_score.gap_spans(gaps), "unclosed": unclosed,
            "summary": mix_score.summary(rows), "scorecard": scorecard, "revision": revision}


def report(session, folder, play_id, *, tracks=None):
    views, identities = linked_sessions(session, folder)
    selected = next((v for v in views if play_id in v.members), None)
    if selected is None:
        return None
    if tracks is not None:
        return _one(folder, selected, views, identities, _pairs(session, [selected]), tracks)
    recent = views[:5]
    if selected not in recent:
        recent.append(selected)
    pairs = _pairs(session, recent)
    results = [_one(folder, v, views, identities, pairs) for v in recent]
    return {**results[recent.index(selected)], "recent": [{"start": r["start"], **r["summary"]} for r in results],
            "precision_ms": mix_score.PRECISION_MS, "noise_ms": mix_score.NOISE_P95_MS}


def mark_available(session, folder, plays):
    """Project links into the existing History response. Never write an index on a read."""
    if not plays or not folder.is_dir():
        return
    views, _ = linked_sessions(session, folder)
    by_play = {play_id: list(view.logs) for view in views for play_id in view.members}
    for play in plays:
        if play["id"] in by_play:
            play["mix_logs"] = by_play[play["id"]]


def orphaned(session, folder):
    views, _ = linked_sessions(session, folder)
    with mix_log.guard:
        return [file_info(key, idx, views) for key, idx in mix_log.entries(folder).items()
                if not affected(views, key)]


def delete_log(session, folder, key, revision, sessions):
    """Delete exactly one confirmed physical log, even after History membership changes."""
    path = mix_log.log_path(folder, key)
    if not path.is_file():
        raise FileNotFoundError
    with mix_log.writing(folder):
        views, _ = linked_sessions(session, folder)
        idx = mix_log.index(path)
        if revision != idx.revision or affected(views, key) != sessions:
            raise ValueError("Log changed")
        from . import mix_notes
        mix_log.retire(path, idx)
        mix_notes.remove(folder, key)
    _measure.cache_clear()
