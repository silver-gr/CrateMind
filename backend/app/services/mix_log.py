"""Private, append-only deck observations. The stream index is disposable, samples are not."""
from __future__ import annotations

import hashlib
import json
import os
import re
import threading
from contextlib import contextmanager
from dataclasses import dataclass, field
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func
from sqlmodel import select

from ..models import PlayEvent, Track
from .dj_stats import SESSION_GAP_S, Play, group_sessions, play_end

UID = re.compile("[0-9a-f]{32}")
LOG = "samples.jsonl"
MAX_LINE = 2_000_000
GAP_MS = 150
guard = threading.RLock()
Deck = Literal["A", "B"]


class Record(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class Grid(Record):
    source: Literal["cratemind", "djay", "estimated"]
    bpm: float | None
    confidence: float | None
    anchor: float | None
    down: int | None
    override: float | None
    beats: list[float] | None = Field(max_length=60_000)
    bar_trusted: bool
    phrases: list[float] = Field(max_length=6000)  # positions in effective grid beats


class Context(Record):
    ref: int = Field(ge=1)
    deck: Deck
    token: int
    track: int = Field(gt=0)
    artist: str | None = Field(max_length=512)
    title: str | None = Field(max_length=512)
    key: str | None = Field(max_length=80)
    uncertain: bool
    bpm: float | None
    grid: Grid | None


class Link(Record):
    deck: Deck
    token: int
    track: int
    play: int
    start: int


class Channel(Record):
    ref: int
    playing: bool | None
    engine: bool
    pos: float | None
    beat: float | None
    period: float | None
    pure: bool = False
    phase_ok: bool
    rate: float = Field(gt=0, le=8)
    lock: bool
    shift: int = Field(ge=-2, le=2)
    loop: tuple[float, float] | None
    landing: float | None
    latency: float
    gain: float = Field(ge=0, le=1)
    volume: float
    trim: float
    pitch: float
    eq: tuple[float, float, float]
    filter: float
    auto: tuple[float, float, float, float, float] | None  # gain, LOW/MID/HIGH dB, filter


class Frame(Record):
    t: int
    mono: int | None = None
    webkit: bool = False
    hz: int | None = None
    clock: float | None
    sync: Deck | None
    fold: float | None
    cross: float
    curve: Literal["smooth", "cut", "off"]
    master: float
    a: Channel | None
    b: Channel | None
    gap: bool = False
    hidden: bool | None = None  # the window was hidden or covered at this reading or the one before


class Batch(Record):
    run: str = Field(pattern=r"^[a-f0-9]{32}$")
    log: str | None = Field(default=None, pattern=r"^[a-f0-9]{32}$")
    first: int = Field(ge=0, le=2**53-1)
    frames: list[Frame] = Field(max_length=64)
    contexts: list[Context] = Field(max_length=64)
    links: list[Link] = Field(max_length=128)
    closed: bool = False
    lost: Literal["post", "queue"] | None = None


def home(catalog: Path) -> Path:
    """Independent of replaceable dataset generations. Also usable before config initialization."""
    base = catalog.parent
    if base.parent.name == "datasets" and (base / "exchange-state.json").is_file():
        from ..library_exchange.state import load_state
        lineage = load_state(base / "exchange-state.json")["lineage_id"]
        if not isinstance(lineage, str) or not re.fullmatch(r"[a-zA-Z0-9_-]{1,128}", lineage):
            raise ValueError("Invalid collection identity")
        parent = base.parent.parent / "mix-debrief"
        if parent.is_symlink():
            raise ValueError("Invalid log directory")
        folder = parent / lineage
    else:
        folder = base / (catalog.name + ".mix-debrief")
    if folder.is_symlink():
        raise ValueError("Invalid log directory")
    return folder


def log_path(folder: Path, key: str) -> Path:
    if not UID.fullmatch(key) or folder.is_symlink() or (folder / key).is_symlink():
        raise ValueError("Invalid log")
    path = folder / key / LOG
    if path.is_symlink():
        raise ValueError("Invalid log file")
    return path


def files(folder: Path):
    if folder.is_dir():
        for item in folder.iterdir():
            if UID.fullmatch(item.name):
                path = log_path(folder, item.name)
                if path.is_file():
                    yield path


@dataclass
class Stream:
    next_seq: int = 0
    closed: bool = False
    refs: set[int] = field(default_factory=set)
    links: list[dict] = field(default_factory=list)
    first: int = 0
    last: int = 0
    digest: str = ""


@dataclass
class Index:
    runs: dict[str, Stream] = field(default_factory=dict)
    size: int = 0
    modified: int = 0
    torn: bool = False

    @property
    def last(self):
        return max((s.last for s in self.runs.values()), default=0)

    @property
    def revision(self):
        return f"{self.size}-{self.modified}"

    def accept(self, record):
        s = self.runs.setdefault(record["run"], Stream())
        kind = record["kind"]
        if kind == "context":
            s.refs.add(record["ref"])
        elif kind == "link":
            s.links.append(record)
        elif kind == "sample":
            s.next_seq = record["seq"] + 1
            s.first = s.first or record["t"]
            s.last = record["t"]
            s.closed = False
        elif kind == "end":
            s.digest = record["digest"]
            s.closed = record["closed"]


_cache: dict[Path, Index] = {}
_retired: set[tuple[Path, str]] = set()


# Stable v1 column order. A long set needn't repeat 40 field names 72,000 times an hour.
_CHANNEL = ("ref", "playing", "engine", "pos", "beat", "period", "phase_ok", "rate", "lock", "shift",
            "loop", "landing", "latency", "gain", "volume", "trim", "pitch", "eq", "filter", "auto", "pure")


def encode(row):
    if row["kind"] == "sample":
        row = dict(row)
        for side in ("a", "b"):
            if row[side]:
                row[side] = [row[side][field] for field in _CHANNEL]
    return (json.dumps(row, separators=(",", ":"), ensure_ascii=False, allow_nan=False) + "\n").encode()


def records(path: Path, size: int):
    """Read only the stable prefix selected by the caller, even during playback."""
    with path.open("rb") as f:
        while f.tell() < size:
            line = f.readline(min(MAX_LINE, size - f.tell()))
            if not line:
                break
            try:
                if line.endswith(b"\n"):
                    record = json.loads(line)
                    if isinstance(record, dict) and record.get("v") == 1 and isinstance(record.get("run"), str):
                        if record.get("kind") == "directory":
                            continue
                        if record.get("kind") == "sample":
                            for side in ("a", "b"):
                                if isinstance(record.get(side), list):
                                    record[side] = dict(zip(_CHANNEL, record[side], strict=True))
                        yield record
                        continue
            except (ValueError, RecursionError):
                pass
            yield {"kind": "gap", "reason": "damaged"}


# A normal close ends in a compact directory of the session's runs. Cold History reads only
# that tail. Interrupted closes and unusually large directories still replay the journal.
TAIL = 128 * 1024


def _directory(idx: Index):
    runs = {run: {"next": s.next_seq, "first": s.first, "last": s.last, "digest": s.digest,
                  "links": [{k: link[k] for k in Link.model_fields} for link in s.links]}
            for run, s in idx.runs.items()}
    row = encode({"kind": "directory", "v": 1, "runs": runs, "run": next(iter(runs))})
    return row if len(row) < TAIL else b""


def _read_directory(path: Path, size: int):
    with path.open("rb") as f:
        f.seek(max(0, size - TAIL))
        tail = f.read(TAIL)
    if not tail.endswith(b"\n"):
        return None
    try:
        row = json.loads(tail.splitlines()[-1])
        if row.get("v") != 1 or row.get("kind") != "directory":
            return None
        return {key: Stream(next_seq=int(r["next"]), first=int(r["first"]), last=int(r["last"]),
                            digest=r["digest"], closed=True,
                            links=[Link.model_validate(link).model_dump() for link in r["links"]])
                for key, r in row["runs"].items() if UID.fullmatch(key)}
    except (KeyError, AttributeError, IndexError, TypeError, ValueError, RecursionError):
        return None


def index(path: Path) -> Index:
    stat = path.stat()
    old = _cache.get(path)
    if old and (old.size, old.modified) == (stat.st_size, stat.st_mtime_ns):
        return old
    result = Index(size=stat.st_size, modified=stat.st_mtime_ns)
    directory = _read_directory(path, result.size)
    if directory:
        result.runs = directory
        _cache[path] = result
        return result
    for record in records(path, result.size):
        if "run" in record:
            try:
                result.accept(record)
            except (KeyError, TypeError, ValueError):
                continue
    if result.size:
        with path.open("rb") as f:
            f.seek(-1, 2)
            result.torn = f.read(1) != b"\n"
    _cache[path] = result
    return result


def entries(folder: Path):
    return {p.parent.name: index(p) for p in files(folder)}


def history(session):
    """History membership includes manual plays and the actual last heard end, including pauses."""
    jd = func.julianday
    rows = session.exec(select(PlayEvent.id, PlayEvent.track_id, PlayEvent.deck,
                               jd(PlayEvent.played_at), jd(PlayEvent.ended_at), PlayEvent.played_seconds)
                        .join(Track, Track.id == PlayEvent.track_id)).all()
    plays, identities = [], {}
    for key, track, deck, begin, end, seconds in rows:
        if begin is None:
            continue
        start = round((begin - 2440587.5) * 86400000)
        finish = round((end - 2440587.5) * 86400000) / 1000 if end else None
        plays.append(Play(key, track, start / 1000, play_end(start / 1000, finish, seconds)))
        identities[key] = (deck, track, start)
    return group_sessions(plays), identities


def verified_links(stream: Stream, identities: dict):
    return [l for l in stream.links if identities.get(l["play"]) == (l["deck"], l["track"], l["start"])]


def choose_log(session, logs, batch: Batch):
    for key, idx in logs.items():
        if batch.run in idx.runs:
            return key
    if batch.log or not batch.frames:
        raise ValueError("Unknown stream")
    if not logs:
        return batch.run
    groups, ids = history(session)
    start = batch.frames[0].t
    anchors = {l.play for l in batch.links if ids.get(l.play) == (l.deck, l.track, l.start)}
    members = next(({p.id for p in group} for group in reversed(groups)
                    if anchors.intersection(p.id for p in group) or
                    (not anchors and group[0].start * 1000 <= start <=
                     (max(p.end for p in group) + SESSION_GAP_S) * 1000)), set())
    matches = [key for key, idx in logs.items() if any(
        l["play"] in members for s in idx.runs.values() for l in verified_links(s, ids))]
    if len(matches) == 1:
        return matches[0]
    # Before its first History acknowledgement the same provisional session can continue.
    recent = [key for key, idx in logs.items() if 0 <= start - idx.last <= SESSION_GAP_S * 1000
              and not any(s.links for s in idx.runs.values())]
    return recent[0] if not matches and len(recent) == 1 else batch.run


@contextmanager
def writing(folder: Path):
    from .backup import backup_root_lock
    with guard:
        folder.mkdir(parents=True, exist_ok=True)
        with backup_root_lock(folder, timeout_s=1):
            yield


def busy():
    if not guard.acquire(blocking=False):
        return True
    guard.release()
    return False


def append(session, folder: Path, batch: Batch):
    digest = hashlib.sha256(batch.model_dump_json().encode()).hexdigest()
    with writing(folder):
        if (folder, batch.run) in _retired:
            raise ValueError("Deleted stream")
        if batch.log:
            path = log_path(folder, batch.log)
            idx = index(path)
            if batch.run not in idx.runs:
                raise ValueError("Unknown stream")
        else:
            key = choose_log(session, entries(folder), batch)
            path = log_path(folder, key)
            idx = index(path) if path.exists() else Index()
        run = idx.runs.get(batch.run, Stream())
        if digest == run.digest:
            return {"log": path.parent.name, "next": run.next_seq}
        if batch.first < run.next_seq or (run.closed and batch.frames):
            raise ValueError("Out of order")
        known = run.refs.union(c.ref for c in batch.contexts)
        if any(c.ref not in known for f in batch.frames for c in (f.a, f.b) if c):
            raise ValueError("Missing context")
        rows = []

        def add(kind, **values):
            rows.append({"v": 1, "kind": kind, "run": batch.run, **values})

        if idx.torn:
            add("gap", reason="damaged")
        if batch.first > run.next_seq:
            add("gap", reason=batch.lost or "post", count=batch.first - run.next_seq,
                start=run.last or None, end=batch.frames[0].t if batch.frames else None)
        for ctx in batch.contexts:
            if ctx.ref not in run.refs:
                add("context", **ctx.model_dump())
        for link in batch.links:
            if not any(l["deck"] == link.deck and l["token"] == link.token for l in run.links):
                add("link", **link.model_dump())
        last = run.last
        for seq, frame in enumerate(batch.frames, batch.first):
            if last and (frame.gap or frame.t - last > GAP_MS or frame.t < last):
                add("gap", reason="clock", start=last, end=frame.t, hidden=frame.hidden)
            add("sample", seq=seq, **frame.model_dump(exclude={"hidden"}))
            last = frame.t
        add("end", closed=batch.closed or run.closed, digest=digest)
        lines = [encode(r) for r in rows]
        if max(map(len, lines)) > MAX_LINE:
            raise ValueError("Oversized observation")
        path.parent.mkdir(exist_ok=True)
        if batch.closed:
            # Build the optional restart index against the prospective state. Do not advance
            # the cached high-water mark until the entire append is durable.
            from copy import deepcopy
            closing = deepcopy(idx)
            for row in rows:
                closing.accept(row)
            if all(stream.closed for stream in closing.runs.values()):
                lines.append(_directory(closing))
        with path.open("ab") as f:
            if idx.torn:
                f.write(b"\n")
            f.writelines(lines)
            f.flush()
            os.fsync(f.fileno())
            stat = os.fstat(f.fileno())
        for row in rows:
            idx.accept(row)
        idx.size, idx.modified, idx.torn = stat.st_size, stat.st_mtime_ns, False
        _cache[path] = idx
        return {"log": path.parent.name, "next": idx.runs[batch.run].next_seq}


def retire(path: Path, idx: Index):
    """Caller holds the writer lock. Late posts must not recreate a removed journal."""
    folder = path.parent.parent
    path.unlink()
    _retired.update((folder, run) for run in idx.runs)
    _cache.pop(path, None)
    # Never remove any unrelated contents. A nonempty directory is harmless.
    try:
        path.parent.rmdir()
    except OSError:
        pass
