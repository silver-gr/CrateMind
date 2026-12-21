"""The file formats of the file import: an Exportify CSV (one file, or a ZIP of them) for Spotify, the SoundCloud export
JSON whose shape the plan defines, and a TuneMyMusic CSV for either service. Pure: bytes in, lists out; nothing is
written and nothing is fetched.

A row that was read but is not a track of the service (a local file, a link to something else, a deleted track, an id
of another shape) is skipped and counted, and its list stays complete. Only a row that cannot be read (malformed CSV, a
row with fields missing or extra, as a cut file leaves it, an entry of the wrong JSON type) makes its list incomplete,
and an incomplete list never removes anything when it is imported again. Identity is never inferred from a position.
"""
from __future__ import annotations

import csv
import io
import json
import re
import zipfile
from dataclasses import dataclass, field
from pathlib import PurePosixPath
from urllib.parse import urlsplit

from ..identity_compaction import EXPORTIFY_HEADERS, slim_soundcloud_raw
from ..identity_library import PROVIDERS
from ..soundcloud import track_fields

MAX_UPLOAD = 64 * 1024 * 1024          # the file as uploaded
MAX_MEMBER = 32 * 1024 * 1024          # one CSV inside a ZIP, uncompressed
MAX_UNPACKED = 256 * 1024 * 1024       # all CSVs of a ZIP, uncompressed
MAX_MEMBERS = 5000
LIKES_FILES = {"liked", "liked_songs"}  # Exportify's names for the Liked Songs list, without '.csv'
_LONG = re.compile(r"\bdj\s*(?:mix|set)\b", re.I)
_SPOTIFY = re.compile(r"spotify:(track|episode):([A-Za-z0-9]+)")
_COLLISION = re.compile(r"\s*\(\d{1,3}\)$")


class FileError(ValueError):
    """A Greek refusal for the whole file; `code` is the allowlisted reason."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


NOT_EXPORTIFY = FileError("not_exportify", "Το αρχείο δεν είναι λίστα του Exportify (CSV με στήλες Track URI και Track Name) "
                                           "ούτε CSV του TuneMyMusic.")
NOT_SOUNDCLOUD = FileError("not_soundcloud", "Το αρχείο δεν είναι εξαγωγή SoundCloud για το CrateMind (cratemind-soundcloud-export, "
                                             "έκδοση 1) ούτε CSV του TuneMyMusic.")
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
    skipped: int = 0        # rows left out: not a track of the service, or not readable
    broken: bool = False    # a row could not be read, so the list may lack some

    @property
    def complete(self) -> bool:
        return not self.broken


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


def _link(service: str, url: str | None) -> str | None:
    """A record link a file gives, only on https and on one of the service's hosts (the provider registry's, as
    lib/providers.ts isProviderLink opens them); else None, and the stored link stays as it is."""
    try:
        parts = urlsplit(url or "")
    except ValueError:
        return None
    return url if parts.scheme == "https" and parts.netloc in PROVIDERS[service]["hosts"] else None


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


def _stem(name: str) -> str:
    base = PurePosixPath(name).name
    return _COLLISION.sub("", base[:-4] if base.casefold().endswith(".csv") else base)


def exportify_name(name: str) -> str:
    """A list's name from an Exportify file name: no folder, no '.csv', no browser's '(N)', each '_' a space. The importer
    reads a stored list of the offline builder, named by its archive member, through it too (ingest.older_lists)."""
    return _stem(name).replace("_", " ").strip()


def _exportify_csv(name: str, body: bytes) -> RemoteList:
    try:
        text = body.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise NOT_EXPORTIFY from exc
    reader = csv.DictReader(io.StringIO(text, newline=""), strict=True)
    try:
        headers = reader.fieldnames or []
    except csv.Error as exc:
        raise NOT_EXPORTIFY from exc
    if not {"uri", "title"} <= {EXPORTIFY_HEADERS.get(h, h) for h in headers}:
        raise NOT_EXPORTIFY
    likes = _stem(name).casefold() in LIKES_FILES   # also 'Liked_Songs (1).csv', a browser's name for a second download
    result = RemoteList("playlist", exportify_name(name) or "Λίστα", None, ["saved_playlist_ownership_unknown"])
    added_by = False
    try:
        for raw in reader:
            if _cut(raw):
                result.broken = True
                result.skipped += 1
                continue
            row = {EXPORTIFY_HEADERS.get(k, k): v for k, v in raw.items()}
            added_by = added_by or bool(_text(row.get("added_by")))
            entry = _spotify_entry(row)
            if entry is None:   # a local file or anything else that is not a Spotify track or episode
                result.skipped += 1
            else:
                result.entries.append(entry)
    except csv.Error:
        result.broken = True
    # Liked Songs have no "Added By"; a Likes-named file that has one is a playlist the user named so.
    if likes and not added_by:
        result.kind, result.name, result.relationships = "likes", "Likes", ["liked_tracks"]
    return result


def _cut(row: dict) -> bool:
    """A CSV row with fields missing or extra: cut short, as a truncated file leaves its last row, or not a row."""
    return None in row or None in row.values()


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
        "genre": values["genre"], "label_name": values["label_name"], "service_url": _link("soundcloud", values["permalink_url"]),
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
    """Likes and reposts wrap each track with its date (`liked_at`, `reposted_at`); a playlist lists bare tracks. A
    missing track (a deleted one, or a liked playlist) or one with no usable id is left out; a wrapper or track that is
    not a JSON object cannot be read."""
    if not isinstance(rows, list):
        result.broken = True
        return result
    for row in rows:
        wrapper = row if date_key else {"track": row}
        track = wrapper.get("track") if isinstance(wrapper, dict) else None
        if not isinstance(wrapper, dict) or not (track is None or isinstance(track, dict)):
            result.broken = True
            result.skipped += 1
            continue
        entry = _soundcloud_entry(track, wrapper.get(date_key) if date_key else None)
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


# --- TuneMyMusic: the library CSV and the "liked songs only" CSV --------------------------------------------------------

TMM_LIBRARY = ("Track name", "Artist name", "Album", "Playlist name", "Type", "ISRC")   # plus one "<Service> - id"
TMM_IDS = {"Spotify - id": "spotify", "Soundcloud - id": "soundcloud"}
TMM_LIKED = ("title", "artist", "album", "duration_ms", "isrc", "year")                # plus track_url for Spotify
_SPOTIFY_ID = re.compile(r"[A-Za-z0-9]{22}")
_SOUNDCLOUD_ID = re.compile(r"[1-9][0-9]{0,18}")
_SPOTIFY_TRACK_PATH = re.compile(r"/track/([A-Za-z0-9]{22})")

NO_TRACK_IDS = FileError("tmm_no_ids", "Το αρχείο του TuneMyMusic δεν έχει στήλη με αναγνωριστικά κομματιών, οπότε δεν μπαίνει "
                                       "τίποτα. Έτσι βγαίνει η εξαγωγή YouTube Music από το TuneMyMusic· για το YouTube Music "
                                       "χρειάζεται η εξαγωγή του Google Takeout, που δεν εισάγεται ακόμη.")
LIKED_ONLY = FileError("tmm_liked_only", "Η εξαγωγή «μόνο αγαπημένα» του TuneMyMusic δεν έχει αναγνωριστικά κομματιών. Κατέβασε "
                                         "από το TuneMyMusic ολόκληρη τη βιβλιοθήκη (αγαπημένα και λίστες) και εισήγαγε εκείνο το αρχείο.")
OTHER_SERVICE = FileError("tmm_other_service", "Το αρχείο του TuneMyMusic είναι από υπηρεσία που το CrateMind δεν εισάγει· "
                                               "εισάγονται αρχεία Spotify και SoundCloud.")


@dataclass
class TuneMyMusic:
    service: str            # read from the file: the id column, or the host of its track links
    lists: list[RemoteList]
    albums: int = 0         # rows of type Album: counted, not imported
    artists: int = 0        # rows of type Artist: counted, not imported


def _tmm_entry(service: str, remote: str, row: dict, duration=None) -> RemoteEntry | None:
    """A thin record: title, artist (Spotify only; a SoundCloud file leaves it empty), album, ISRC, no date."""
    title, artist, album, isrc = (_text(row.get(k)) for k in ("title", "artist", "album", "isrc"))
    if service == "spotify":
        if not _SPOTIFY_ID.fullmatch(remote):
            return None
        uri = f"spotify:track:{remote}"
        metadata = {k: v for k, v in {
            "source_item_id": uri, "service": "spotify", "remote_id": uri, "type": "track", "title": title,
            "performer": artist, "duration_ms": duration, "isrc": isrc, "album": album, "availability": "unknown",
            "service_url": f"https://open.spotify.com/track/{remote}"}.items() if not _empty(v)}
        return RemoteEntry(uri, metadata, spotify_fields(uri, metadata), None)
    if not _SOUNDCLOUD_ID.fullmatch(remote):
        return None
    sid = f"soundcloud:tracks:{remote}"
    # No duration, so no kind: a record's stored kind is never contradicted by a guess from the title alone.
    metadata = {k: v for k, v in {"source_item_id": sid, "service": "soundcloud", "remote_id": remote, "title": title,
                                  "isrc": isrc}.items() if not _empty(v)}
    return RemoteEntry(sid, metadata, soundcloud_fields(sid, metadata), None)


def _tmm_library(reader: csv.DictReader, headers: list[str]) -> TuneMyMusic:
    """Favorite rows are the Likes list and Playlist rows one list per playlist name, each in row order. A row that
    cannot be read, or of an unknown type, belongs to no list it can be given to, so every list is then incomplete."""
    column = next((h for h in headers if h in TMM_IDS), None)
    if column is None:
        raise OTHER_SERVICE if any(h.endswith(" - id") for h in headers) else NO_TRACK_IDS
    found = TuneMyMusic(TMM_IDS[column], [])
    likes = RemoteList("likes", "Likes", None, ["liked_tracks"])
    playlists: dict[str, RemoteList] = {}
    unread = False
    try:
        for raw in reader:
            kind = raw.get("Type")
            if _cut(raw) or kind not in ("Favorite", "Playlist", "Album", "Artist"):
                unread = True
                continue
            if kind in ("Album", "Artist"):
                found.albums += kind == "Album"
                found.artists += kind == "Artist"
                continue
            if kind == "Favorite":
                target = likes
            else:
                name = _text(raw["Playlist name"]) or "Λίστα"
                target = playlists.setdefault(name, RemoteList("playlist", name, None, ["saved_playlist_ownership_unknown"]))
            row = {"title": raw["Track name"], "artist": raw["Artist name"], "album": raw["Album"], "isrc": raw["ISRC"]}
            entry = _tmm_entry(found.service, raw[column].strip(), row)
            if entry is None:   # an id of another shape is not a track id
                target.skipped += 1
            else:
                target.entries.append(entry)
    except csv.Error:
        unread = True
    found.lists = ([likes] if likes.entries or likes.skipped else []) + list(playlists.values())
    for incoming in found.lists:
        incoming.broken = incoming.broken or unread
    return found


def _tmm_liked(reader: csv.DictReader, headers: list[str]) -> TuneMyMusic:
    """One Likes list in row order, each id taken from its Spotify track link; the SoundCloud variant has no link."""
    if "track_url" not in headers:
        raise LIKED_ONLY
    likes = RemoteList("likes", "Likes", None, ["liked_tracks"])
    services = set()
    try:
        for raw in reader:
            if _cut(raw):
                likes.broken = True
                likes.skipped += 1
                continue
            try:
                link = urlsplit(raw["track_url"].strip())
            except ValueError:   # not a link at all
                likes.skipped += 1
                continue
            services |= {s for s, v in PROVIDERS.items() if link.hostname in v["hosts"]}
            path = _SPOTIFY_TRACK_PATH.fullmatch(link.path) if link.hostname in PROVIDERS["spotify"]["hosts"] else None
            entry = _tmm_entry("spotify", path.group(1), raw, _number(raw["duration_ms"])) if path else None
            if entry is None:
                likes.skipped += 1
            else:
                likes.entries.append(entry)
    except csv.Error:
        likes.broken = True
    if services != {"spotify"}:   # only a Spotify track link carries an id
        raise LIKED_ONLY
    return TuneMyMusic("spotify", [likes])


def read_tunemymusic(data: bytes) -> TuneMyMusic | None:
    """A TuneMyMusic CSV of either layout, or None when the file is not one (its header decides)."""
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError:
        return None
    reader = csv.DictReader(io.StringIO(text, newline=""), strict=True)
    try:
        headers = reader.fieldnames or []
    except csv.Error:
        return None
    if set(TMM_LIBRARY) <= set(headers):
        return _tmm_library(reader, headers)
    if set(TMM_LIKED) <= set(headers):
        return _tmm_liked(reader, headers)
    return None
