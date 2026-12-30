"""«Πιθανά previews»: present files that look like a cut of a longer track, for «Λίστα αντικατάστασης».

A file is listed for the first of three reasons that holds:
  library  the same artist and title is in the collection too, clearly longer (the full version is already here:
           «Αντικατάσταση αρχείου» moves the work to it);
  source   a source record (Spotify, SoundCloud, YouTube) of the same artist and title runs clearly longer, and none
           has the file's own length;
  word     its title or file name says preview, teaser, snippet or clip.

"Clearly longer" is at least MIN_SHORTER_S seconds and the file under MAX_SHARE of it, and never a long mix that
merely carries the track's name (over MIX_S, with the file under MIX_SHARE of it: the duplicate detector's rule; on
the owner's catalog one 4-minute file had a 46-minute namesake). Two titles are the same when
`duplicate_detector.normalize_title` agrees on what is left without the parts that name a version, and those parts
agree word for word: «(X Remix)» in brackets or «- X Remix» after a dash, as Spotify writes it. So a remix is never
the preview of its original, nor of another remix, and a radio edit is compared only with radio edits. A linked source is no help here: the matcher only links a file to a record of its own length, so a
cut file's link, when it has one, agrees with it (measured on the owner's catalog, 2026-12-30: none of the 1,019
files with a SoundCloud link and none of the 2,250 with a source record of their recording was shorter than it).
The same day this rule listed 56 of 5,239 files there: 10 with the full version in the collection, 1 by a source
and 45 by a word.

Read-only: it reads the catalog and, when there is one, the identity catalog. Nothing is written, no file is
opened and no request leaves the machine. Not found: a cut whose title is nowhere else and says nothing (only the
audio could tell, by how it ends).
"""
from __future__ import annotations

import re
import sqlite3
from collections import defaultdict
from datetime import UTC, datetime

from sqlmodel import Session, select

from ..models import Track, TrackDJProfile
from . import duplicate_detector, export_names, replace_list

MIN_SHORTER_S = 30.0
MAX_SHARE = 0.8
MIX_S = 900.0           # a longer file past this, with the short one under MIX_SHARE of it, is a mix, not the full track
MIX_SHARE = 0.6
SAME_S = 6.0            # a record this close to the file's length is the file's own
KINDS = ("library", "source", "word")
_WORD = re.compile(r"\b(preview|teaser|snippet|clip)\b", re.IGNORECASE)
_MIN_KEY = 7            # shorter than this, «artist title» says too little to compare


def clearly_shorter(seconds: float, full: float) -> bool:
    if full > MIX_S and seconds < MIX_SHARE * full:
        return False
    return seconds < full - MIN_SHORTER_S and seconds < MAX_SHARE * full


_BRACKETS = re.compile(r"[\(\[]([^\)\]]*)[\)\]]")
_DASH = re.compile(r"\s+-\s+")


def _version_words(text: str) -> list[str]:
    words = ["remix" if word == "rmx" else word for word in duplicate_detector._words(text)]
    return words if set(words) & duplicate_detector._VERSION_WORDS else []


def name_key(artist: str | None, title: str | None) -> tuple[str, str]:
    """(artist and title without the parts that name a version, those parts' words): what must agree for two
    records to be the same track in the same version."""
    credits: list[str] = []

    def bracket(match: re.Match) -> str:
        credits.append(" ".join(_version_words(match.group(1))))
        return match.group(0)      # normalize_title drops every bracket from the name itself

    text = _BRACKETS.sub(bracket, title or "")
    kept = []
    for index, part in enumerate(_DASH.split(text)):
        words = _version_words(_BRACKETS.sub(" ", part)) if index else []
        if words:
            credits.append(" ".join(words))
        else:
            kept.append(part)
    return duplicate_detector.normalize_title(artist, " - ".join(kept)), " ".join(sorted(filter(None, credits)))


def reasons(tracks: list[Track], remote: list[tuple[str, str | None, str, float]]) -> dict[int, dict]:
    """{track id: {"kind", "other_seconds", "service", "other_id"}} for the files that look like a cut.
    `remote`: (service, artist, title, seconds) of the source records."""
    local: dict[tuple[str, str], list[Track]] = defaultdict(list)
    for track in tracks:
        key = name_key(track.artist, track.title)
        if len(key[0]) >= _MIN_KEY and track.duration:
            local[key].append(track)
    sources: dict[tuple[str, str], list[tuple[str, float]]] = defaultdict(list)
    for service, artist, title, seconds in remote:
        # A SoundCloud title is often «artist - title» under an uploader's name: compare it both ways.
        for key in {name_key(artist, title), name_key(None, title)}:
            if len(key[0]) >= _MIN_KEY:
                sources[key].append((service, seconds))
    found: dict[int, dict] = {}
    for name, same in local.items():
        records = sources.get(name, [])
        for track in same:
            fuller = [other for other in same if clearly_shorter(track.duration, other.duration)]
            if fuller:
                longest = max(fuller, key=lambda other: other.duration)
                found[track.id] = {"kind": "library", "other_seconds": longest.duration, "service": None, "other_id": longest.id}
                continue
            longer = [(service, seconds) for service, seconds in records if clearly_shorter(track.duration, seconds)]
            if longer and not any(abs(seconds - track.duration) <= SAME_S for _, seconds in records):
                service, seconds = sorted(longer, key=lambda record: record[1])[len(longer) // 2]
                found[track.id] = {"kind": "source", "other_seconds": seconds, "service": service, "other_id": None}
    for track in tracks:
        if track.id not in found and _WORD.search(f"{track.title or ''} {track.file_name or ''}"):
            found[track.id] = {"kind": "word", "other_seconds": None, "service": None, "other_id": None}
    return found


def _remote(session: Session) -> list[tuple[str, str | None, str, float]]:
    """The source records that have a length; [] when the library has no identity catalog or it cannot be read."""
    from . import identity_sync

    try:
        catalog = identity_sync._session_catalog_path(session)
        path = identity_sync._identity_path(catalog) if catalog is not None else None
    except ValueError:
        return []
    if path is None:
        return []
    try:
        db = sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True, timeout=30)
    except sqlite3.Error:
        return []
    try:
        return [(service, artist, title, ms / 1000) for service, artist, title, ms in db.execute(
            "SELECT service, artist, title, duration_ms FROM entities "
            "WHERE service != 'local' AND duration_ms > 0 AND title IS NOT NULL")]
    except sqlite3.Error:
        return []
    finally:
        db.close()


def find(session: Session, profile: str = "dj", now: datetime | None = None) -> dict:
    """The list's rows, the files in use first, and the stores for their search links."""
    now = now or datetime.now(UTC)
    present = session.exec(select(Track, TrackDJProfile.personal_status)
                           .join(TrackDJProfile, TrackDJProfile.track_id == Track.id, isouter=True)
                           .where(Track.missing.is_(False), Track.duration.is_not(None))).all()
    found = reasons([track for track, _ in present], _remote(session))
    listed = [(track, status) for track, status in present if track.id in found]
    names = export_names.shown(session, [track for track, _ in listed])
    rows = []
    for track, status in listed:
        artist, title = export_names.of(track, names)
        tier, why = replace_list.priority(status, track.play_count, track.last_played_at, now, profile)
        last = replace_list._aware(track.last_played_at)
        rows.append({"id": track.id, "artist": artist, "title": title, "folder": replace_list._folder(track),
                     "duration": track.duration, **found[track.id], "status": status, "play_count": track.play_count or 0,
                     "last_played_at": last.isoformat() if last else None, "priority": tier, "reasons": why,
                     "search": replace_list.search_text(artist, title)})
    rows.sort(key=lambda row: (row["priority"], KINDS.index(row["kind"]),
                               -datetime.fromisoformat(row["last_played_at"]).timestamp() if row["last_played_at"] else 0.0,
                               -row["play_count"], (row["artist"] or "").casefold(), (row["title"] or "").casefold(), row["id"]))
    return {"rows": rows, "stores": [{"store": key, "name": name, "base": base} for key, name, base in replace_list.STORES]}
