"""The two file formats of the file import: an Exportify CSV (one file, or a ZIP of them) for Spotify, and the SoundCloud
export JSON whose shape the plan defines. Pure: bytes in, lists out; nothing is written and nothing is fetched.

A row with no usable service id is skipped and counted, and its list is then incomplete (an incomplete list never
removes anything when it is imported again). Identity is never inferred from a position.
"""
from __future__ import annotations

import csv
import io
import json
import re
import zipfile
from dataclasses import dataclass, field
from pathlib import PurePosixPath

from ..identity_compaction import EXPORTIFY_HEADERS, slim_soundcloud_raw
from ..soundcloud import track_fields

MAX_UPLOAD = 64 * 1024 * 1024          # the file as uploaded
MAX_MEMBER = 32 * 1024 * 1024          # one CSV inside a ZIP, uncompressed
MAX_UNPACKED = 256 * 1024 * 1024       # all CSVs of a ZIP, uncompressed
MAX_MEMBERS = 5000
LIKES_FILES = {"liked.csv", "liked_songs.csv"}  # Exportify's names for the Liked Songs list
_LONG = re.compile(r"\bdj\s*(?:mix|set)\b", re.I)
_SPOTIFY = re.compile(r"spotify:(track|episode):([A-Za-z0-9]+)")
_COLLISION = re.compile(r"\s*\(\d{1,3}\)$")


class FileError(ValueError):
    """A Greek refusal for the whole file; `code` is the allowlisted reason."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


NOT_EXPORTIFY = FileError("not_exportify", "Το αρχείο δεν είναι λίστα του Exportify (CSV με στήλες Track URI και Track Name).")
NOT_SOUNDCLOUD = FileError("not_soundcloud", "Το αρχείο δεν είναι εξαγωγή SoundCloud για το CrateMind (cratemind-soundcloud-export, έκδοση 1).")
BAD_ARCHIVE = FileError("bad_archive", "Το ZIP δεν διαβάζεται ή περιέχει κάτι άλλο εκτός από λίστες Exportify.")
TOO_LARGE = FileError("too_large", "Το αρχείο είναι πολύ μεγάλο για εισαγωγή.")


@dataclass
class RemoteEntry:
    entity_id: str
    metadata: dict          # the record's observation, as its metadata_json keeps it
    fields: dict            # what identity_matching.normalized_item reads
    added_at: str | None


@dataclass
class RemoteList:
    kind: str               # likes | playlist | reposts
    name: str
    remote_id: str | None
    relationships: list[str]
    entries: list[RemoteEntry] = field(default_factory=list)
    skipped: int = 0        # rows with no usable service id
    broken: bool = False    # the rows could not all be read

    @property
    def complete(self) -> bool:
        return not self.skipped and not self.broken


def _empty(value) -> bool:
    return value is None or value == "" or value == [] or value == {}


def _text(value) -> str | None:
    return value.strip() if isinstance(value, str) and value.strip() else None


def _number(value) -> float | None:
    try:
        return float(value) if not _empty(value) else None
    except (TypeError, ValueError):
        return None


def _kind(title: str | None, duration_ms) -> str:
    return "long_form" if (duration_ms or 0) >= 1200000 or _LONG.search(title or "") else "track"


# --- Spotify: Exportify -----------------------------------------------------------------------------------------------

def _spotify_entry(row: dict) -> RemoteEntry | None:
    match = _SPOTIFY.fullmatch((row.get("uri") or "").strip())
    if not match:
        return None
    kind, remote = match.groups()
    uri = match.group(0)
    title, performer = _text(row.get("title")), _text(row.get("artists"))
    duration = _number(row.get("duration_ms"))
    release = _text(row.get("release_date"))
    url = f"https://open.spotify.com/{kind}/{remote}"
    metadata = {k: v for k, v in {
        "source_item_id": uri, "service": "spotify", "remote_id": uri, "type": kind, "title": title,
        "performer": performer, "artist_uris": _text(row.get("artist_uris")), "duration_ms": duration,
        "isrc": _text(row.get("isrc")), "release_date": release, "album": _text(row.get("album")),
        "label": _text(row.get("label")), "genres": _text(row.get("genres")), "availability": "unknown",
        "service_url": url}.items() if not _empty(v)}
    return RemoteEntry(uri, metadata, spotify_fields(uri, metadata), _text(row.get("added_at")))


def spotify_fields(uri: str, metadata: dict) -> dict:
    kind = metadata.get("type", "track")
    return {"id": uri, "service": "spotify", "title": metadata.get("title"), "artist": metadata.get("performer"),
            "duration_ms": metadata.get("duration_ms"), "isrc": metadata.get("isrc"), "album": metadata.get("album"),
            "label": metadata.get("label"), "genre": metadata.get("genres"), "year": (metadata.get("release_date") or "")[:4],
            "kind": _kind(metadata.get("title"), metadata.get("duration_ms")) if kind == "track" else kind,
            "permalink": metadata.get("service_url"), "remote_id": uri}


def _exportify_csv(name: str, body: bytes) -> RemoteList:
    try:
        text = body.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise NOT_EXPORTIFY from exc
    reader = csv.DictReader(io.StringIO(text, newline=""))
    try:
        headers = reader.fieldnames or []
    except csv.Error as exc:
        raise NOT_EXPORTIFY from exc
    if not {"uri", "title"} <= {EXPORTIFY_HEADERS.get(h, h) for h in headers}:
        raise NOT_EXPORTIFY
    base = PurePosixPath(name).name
    likes = base.casefold() in LIKES_FILES
    stem = _COLLISION.sub("", base[:-4] if base.casefold().endswith(".csv") else base).replace("_", " ").strip()
    result = RemoteList("likes" if likes else "playlist", "Likes" if likes else (stem or "Λίστα"), None,
                        ["liked_tracks" if likes else "saved_playlist_ownership_unknown"])
    try:
        for raw in reader:
            entry = _spotify_entry({EXPORTIFY_HEADERS.get(k, k): v for k, v in raw.items() if isinstance(k, str)})
            if entry is None:
                result.skipped += 1
            else:
                result.entries.append(entry)
    except csv.Error:
        result.broken = True
    return result


def _zip_members(data: bytes) -> list[tuple[str, bytes]]:
    """The CSVs of an archive, after its checks: known member shapes only (CSV files; macOS' __MACOSX folder and
    dot-files are left out), no absolute or parent path, no encryption, and caps on count and unpacked size."""
    try:
        archive = zipfile.ZipFile(io.BytesIO(data))
        infos = archive.infolist()
    except (zipfile.BadZipFile, OSError, ValueError) as exc:
        raise BAD_ARCHIVE from exc
    if len(infos) > MAX_MEMBERS:
        raise TOO_LARGE
    members, unpacked = [], 0
    for info in infos:
        name = info.filename
        parts = PurePosixPath(name).parts
        if "\\" in name or name.startswith("/") or ".." in parts or re.match(r"^[A-Za-z]:", name):
            raise BAD_ARCHIVE
        if info.is_dir() or parts[0] == "__MACOSX" or parts[-1].startswith("."):
            continue
        if not name.casefold().endswith(".csv") or info.flag_bits & 0x1:
            raise BAD_ARCHIVE
        if info.file_size > MAX_MEMBER or unpacked + info.file_size > MAX_UNPACKED:
            raise TOO_LARGE
        try:
            with archive.open(info) as stream:
                body = stream.read(MAX_MEMBER + 1)
        except (zipfile.BadZipFile, OSError, ValueError, NotImplementedError) as exc:
            raise BAD_ARCHIVE from exc
        unpacked += len(body)
        if len(body) > MAX_MEMBER or unpacked > MAX_UNPACKED:
            raise TOO_LARGE
        members.append((name, body))
    if not members:
        raise NOT_EXPORTIFY
    return members


def read_exportify(name: str, data: bytes) -> list[RemoteList]:
    if data[:4] == b"PK\x03\x04" or name.casefold().endswith(".zip"):
        return [_exportify_csv(member, body) for member, body in _zip_members(data)]
    return [_exportify_csv(name, data)]


# --- SoundCloud: the export JSON ----------------------------------------------------------------------------------------

def _soundcloud_entry(track, added_at) -> RemoteEntry | None:
    if not isinstance(track, dict):
        return None
    values = track_fields(track)
    remote = values["soundcloud_track_id"]
    if remote is None:
        return None
    sid = f"soundcloud:tracks:{remote}"
    publisher = json.loads(values["publisher_metadata_json"] or "{}")
    duration = values["full_duration_ms"] or values["duration_ms"]
    metadata = {k: v for k, v in {
        "source_item_id": sid, "service": "soundcloud", "remote_id": str(remote), "urn": values["urn"],
        "type": _kind(values["title"], duration), "title": values["title"], "performer": _text(publisher.get("artist")),
        "uploader": values["uploader_username"], "uploader_id": values["uploader_id"],
        "uploader_permalink_url": values["uploader_permalink_url"], "duration_ms": duration,
        "isrc": _text(publisher.get("isrc")), "created_at": values["created_at"], "release_date": values["release_date"],
        "genre": values["genre"], "label_name": values["label_name"], "service_url": values["permalink_url"],
        "raw_metadata": slim_soundcloud_raw({k: v for k, v in {
            "artwork_url": values["artwork_url"], "publisher_metadata": publisher or None,
            "description": values["description"], "tag_list": values["tag_list"], "waveform_url": values["waveform_url"],
            "duration": values["duration_ms"], "full_duration": values["full_duration_ms"],
            "downloadable": values["downloadable"]}.items() if not _empty(v)})}.items() if not _empty(v)}
    return RemoteEntry(sid, metadata, soundcloud_fields(sid, metadata), _text(added_at))


def soundcloud_fields(sid: str, metadata: dict) -> dict:
    return {"id": sid, "service": "soundcloud", "title": metadata.get("title"), "artist": metadata.get("performer"),
            "uploader": metadata.get("uploader"), "duration_ms": metadata.get("duration_ms"), "isrc": metadata.get("isrc"),
            "genre": metadata.get("genre"), "label": metadata.get("label_name"),
            "kind": _kind(metadata.get("title"), metadata.get("duration_ms")), "permalink": metadata.get("service_url")}


def _soundcloud_list(result: RemoteList, rows, date_key: str | None) -> RemoteList:
    """Likes and reposts wrap each track with its date (`liked_at`, `reposted_at`); a playlist lists bare tracks."""
    if not isinstance(rows, list):
        result.broken = True
        return result
    for row in rows:
        wrapper = row if date_key and isinstance(row, dict) else {}
        entry = _soundcloud_entry(wrapper.get("track") if date_key else row, wrapper.get(date_key) if date_key else None)
        if entry is None:
            result.skipped += 1
        else:
            result.entries.append(entry)
    return result


def read_soundcloud(data: bytes) -> list[RemoteList]:
    try:
        value = json.loads(data.decode("utf-8-sig"))
    except (UnicodeDecodeError, ValueError) as exc:
        raise NOT_SOUNDCLOUD from exc
    if not isinstance(value, dict) or value.get("format") != "cratemind-soundcloud-export" or value.get("version") != 1:
        raise NOT_SOUNDCLOUD
    lists = []
    if "likes" in value:
        lists.append(_soundcloud_list(RemoteList("likes", "Likes", None, ["liked_tracks"]), value["likes"], "liked_at"))
    if "reposts" in value:
        lists.append(_soundcloud_list(RemoteList("reposts", "Αναδημοσιεύσεις", None, ["reposts"]), value["reposts"], "reposted_at"))
    playlists = value.get("playlists", [])
    if not isinstance(playlists, list):
        raise NOT_SOUNDCLOUD
    for playlist in playlists:
        remote = track_fields({"id": playlist.get("id")})["soundcloud_track_id"] if isinstance(playlist, dict) else None
        if remote is None:
            raise NOT_SOUNDCLOUD
        sharing = playlist.get("sharing")
        result = RemoteList("playlist", _text(playlist.get("title")) or "Λίστα", str(remote),
                            [sharing] if sharing in ("private", "public") else [])
        lists.append(_soundcloud_list(result, playlist.get("tracks"), None))
    return lists
