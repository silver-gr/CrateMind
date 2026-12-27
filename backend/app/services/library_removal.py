"""«Αφαίρεση από τη συλλογή»: removes track RECORDS, never a file.

Nothing here deletes, moves, renames or opens an audio file, and nothing here touches the
file system at all: the module reads and writes the two SQLite catalogs through their own
connections and calls the app's backup code. ``tests/test_library_removal.py`` pins that
with a scan of this file's source and with a fixture file whose bytes and mtime stay.

Three scopes, each counted first and written only for the count the user confirmed:

- ``missing``: every track the last scan marked as missing;
- ``folder``: the tracks of one music folder that is switched off in Settings;
- ``tracks``: the tracks the caller names (the Library's selection, a Duplicates copy).

The pattern is the old-field conversions' one: a dry run that counts, then a write that refuses a
different count (409), takes a deep-verified backup bundle first (no bundle: nothing is
written) and runs in one ``BEGIN IMMEDIATE`` transaction. The batch is ``audit_log`` rows:
a header (action and entity_type ``library_removal``; its id is the batch, its JSON holds
the bundle's path) and one row per track with the track row and every row of the user's
work that went with it.

``RULES`` lists every column that references ``tracks.id`` and what happens to its rows.
A reference that is not listed refuses the removal, so a new table has to be decided here.
A removed track's set rows, saved transitions, pair notes and plays are deleted with it
(``play_events.track_id`` is NOT NULL, so a play cannot outlive its track without a schema
change); all of them are in the audit row and in the backup. No id is left dangling.

It refuses while any job is pending or running (scan, analysis, fingerprint, names run,
artist research) and for a track the page says is loaded on a deck.
"""
from __future__ import annotations

import hashlib
import json
import logging
import sqlite3
from collections import defaultdict

from sqlalchemy import text
from sqlalchemy.exc import OperationalError
from sqlmodel import Session, select

from .. import db as dbmod
from ..models import AuditLog, Job
from . import library_paths
from .backup import create_backup, verify_backup

logger = logging.getLogger(__name__)

SCOPES = ("missing", "folder", "tracks")
ACTION = "library_removal"
ENTITY = "library_removal"

# (table, column) -> what a removal does with the rows of a removed track:
#   "archive": deleted, and copied into the track's audit row (the user's work);
#   "drop":    deleted (derived by analysis or by a job; the backup bundle holds them);
#   "unlink":  kept, the column set to NULL (the schema's own ON DELETE SET NULL).
RULES: dict[tuple[str, str], str] = {
    ("track_dj_profile", "track_id"): "archive",
    ("track_tags", "track_id"): "archive",
    ("track_cues", "track_id"): "archive",
    ("track_downbeats", "track_id"): "archive",
    ("drop_verdicts", "track_id"): "archive",
    ("set_tracks", "track_id"): "archive",
    ("playlist_tracks", "track_id"): "archive",
    ("set_transitions", "from_track_id"): "archive",
    ("set_transitions", "to_track_id"): "archive",
    ("track_pair_notes", "from_track_id"): "archive",
    ("track_pair_notes", "to_track_id"): "archive",
    ("play_events", "track_id"): "archive",
    ("name_decisions", "track_id"): "archive",
    ("duplicate_group_tracks", "track_id"): "archive",
    ("track_soundcloud_matches", "track_id"): "archive",
    ("soundcloud_match_candidates", "track_id"): "archive",
    ("fingerprints", "track_id"): "drop",
    ("track_beatgrids", "track_id"): "drop",
    ("track_structures", "track_id"): "drop",
    ("track_sounds", "track_id"): "drop",
    ("track_names", "track_id"): "drop",
    ("tag_writes", "track_id"): "unlink",
}

IDS = "(SELECT value FROM json_each(:ids))"
_PROFILE_SKIP = {"track_id", "updated_at", "human_confirmed"}

BUSY = "Η συλλογή είναι απασχολημένη. Δεν αφαιρέθηκε τίποτα· δοκίμασε ξανά σε λίγο."
JOB_RUNNING = ("Τρέχει σάρωση, ανάλυση ή άλλη εργασία (#{id}). Περίμενε να τελειώσει και δοκίμασε ξανά· "
               "δεν αφαιρέθηκε τίποτα.")
FOLDER_ACTIVE = ("Ο φάκελος χρησιμοποιείται. Αφαίρεσέ τον πρώτα από τους «Φακέλους μουσικής», αλλιώς η επόμενη "
                 "σάρωση θα ξαναπεράσει τα κομμάτια του.")
FOLDER_UNKNOWN = "Ο φάκελος δεν βρέθηκε στις ρυθμίσεις."
UNKNOWN_DATA = ("Η συλλογή έχει δεδομένα κομματιών που αυτή η έκδοση δεν ξέρει να αφαιρέσει. Δεν αφαιρέθηκε τίποτα· "
                "ενημέρωσε το CrateMind και δοκίμασε ξανά.")
IDENTITY_FAILED = ("Τα κομμάτια αφαιρέθηκαν, αλλά ο συγχρονισμός των ταυτοτήτων απέτυχε. Τρέξε μια σάρωση για να "
                   "ολοκληρωθεί.")


class RemovalError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status
        self.message = message


def _tracks_text(n: int) -> str:
    return "1 κομμάτι" if n == 1 else f"{n} κομμάτια"


def _changed(count: int) -> RemovalError:
    return RemovalError(
        409, f"Από τη μέτρηση άλλαξαν τα κομμάτια (τώρα {_tracks_text(count)}). Δεν αφαιρέθηκε τίποτα· δες τον νέο αριθμό.",
    )


def _digest(ids) -> str:
    """Which tracks a count stands for: the same number of other tracks is not what the user confirmed."""
    return hashlib.sha256(json.dumps(sorted(ids)).encode()).hexdigest()[:16]


def _ids(ids) -> dict:
    return {"ids": json.dumps(sorted(ids))}


# --- which tracks ---------------------------------------------------------------

def _mappings():
    """The music folders of this device and whether paths are logical (desktop, shared dataset)."""
    return library_paths.mapping_context()


def _under(path: str, mapping) -> bool:
    try:
        logical = library_paths._logical(path, mapping.logical_flavor)
        prefix = library_paths._logical(mapping.logical_prefix, mapping.logical_flavor)
    except ValueError:
        return False
    return logical.is_relative_to(prefix)


def _plain_under(path: str, root: str) -> bool:
    root = root.rstrip("/\\")
    return path == root or path.startswith((root + "/", root + "\\"))


def _active_folder(path: str, mappings, strict: bool) -> bool:
    """Whether the next scan walks this path: it lies in a music folder that is switched on."""
    if strict:
        return any(mapping.enabled and _under(path, mapping) for mapping in mappings)
    from ..config import get_settings

    return any(_plain_under(path, str(root)) for root in get_settings().roots)


def _switched_off(root_key: str):
    mappings, _strict = _mappings()
    mapping = next((item for item in mappings if item.root_key == root_key), None)
    if mapping is None:
        raise RemovalError(404, FOLDER_UNKNOWN)
    if mapping.enabled:
        raise RemovalError(409, FOLDER_ACTIVE)
    return mapping


def _all_paths(session: Session) -> list[tuple[int, str, bool]]:
    return [(row[0], row[1], bool(row[2])) for row in session.execute(text(
        "SELECT id, absolute_path, missing FROM tracks ORDER BY id"))]


def _select(session: Session, scope: str, root_key: str | None, track_ids: list[int] | None) -> list[tuple[int, str, bool]]:
    """(id, path, missing) of every track the scope names, in id order. Reads only."""
    if scope == "missing":
        return [row for row in _all_paths(session) if row[2]]
    if scope == "folder":
        if not root_key:
            raise RemovalError(422, FOLDER_UNKNOWN)
        mapping = _switched_off(root_key)
        return [row for row in _all_paths(session) if _under(row[1], mapping)]
    if scope == "tracks":
        if not track_ids:
            return []
        return [(row[0], row[1], bool(row[2])) for row in session.execute(text(
            f"SELECT id, absolute_path, missing FROM tracks WHERE id IN {IDS} ORDER BY id"), _ids(track_ids))]
    raise RemovalError(404, "Άγνωστη αφαίρεση.")


# --- what goes with them ----------------------------------------------------------

def _track_refs(session: Session) -> set[tuple[str, str]]:
    refs = set()
    for (table,) in session.execute(text("SELECT name FROM sqlite_master WHERE type = 'table'")).all():
        for fk in session.execute(text(f'PRAGMA foreign_key_list("{table}")')).mappings():
            if fk["table"] == "tracks":
                refs.add((table, fk["from"]))
    return refs


def _require_known_references(session: Session) -> None:
    unknown = sorted(_track_refs(session) - set(RULES))
    if unknown:
        logger.error("library_removal_unknown_references %s", ", ".join(f"{table}.{column}" for table, column in unknown))
        raise RemovalError(500, UNKNOWN_DATA)


def _count(session: Session, sql: str, ids) -> int:
    return int(session.execute(text(sql), _ids(ids)).scalar_one())


def _says_something(key: str, value) -> bool:
    """A stored 0 is a rating; an empty text, a NULL and the status nobody chose are not."""
    if value is None or value == "":
        return False
    return not (key == "personal_status" and value == "unknown")


def _rated(session: Session, ids) -> int:
    """Tracks whose profile row holds anything the user gave: a rating, a status, a role, notes."""
    rows = session.execute(text(f"SELECT * FROM track_dj_profile WHERE track_id IN {IDS}"), _ids(ids)).mappings()
    return sum(1 for row in rows if any(
        _says_something(key, value) for key, value in row.items() if key not in _PROFILE_SKIP))


def _lost(session: Session, ids: list[int]) -> dict:
    """What a removal of these tracks takes with it, as counts for the dialog."""
    def distinct(table: str, column: str = "track_id") -> int:
        return _count(session, f'SELECT COUNT(DISTINCT "{column}") FROM "{table}" WHERE "{column}" IN {IDS}', ids)

    def rows(table: str, where: str = f'"track_id" IN {IDS}') -> int:
        return _count(session, f'SELECT COUNT(*) FROM "{table}" WHERE {where}', ids)

    either = f'(from_track_id IN {IDS} OR to_track_id IN {IDS})'
    return {
        "rated": _rated(session, ids),
        "tagged": distinct("track_tags"),
        "with_cues": distinct("track_cues"),
        "with_downbeat": distinct("track_downbeats"),
        # A grid row without an anchor or a beat list only records that no grid could be made.
        "with_grid": _count(session, "SELECT COUNT(DISTINCT track_id) FROM track_beatgrids WHERE track_id IN "
                                     f"{IDS} AND (anchor_s IS NOT NULL OR beats IS NOT NULL)", ids),
        "in_sets": distinct("set_tracks"),
        "set_rows": rows("set_tracks"),
        "sets": _count(session, f"SELECT COUNT(DISTINCT set_id) FROM set_tracks WHERE track_id IN {IDS}", ids),
        "transitions": rows("set_transitions", either),
        "pair_notes": rows("track_pair_notes", either),
        "plays": rows("play_events"),
        "played": distinct("play_events"),
        "name_answers": rows("name_decisions", f"track_id IN {IDS} AND revoked_at IS NULL"),
        "drop_answers": rows("drop_verdicts"),
        "source_links": rows("track_soundcloud_matches"),
    }


def _summary(session: Session, scope: str, selected: list[tuple[int, str, bool]]) -> dict:
    ids = [row[0] for row in selected]
    mappings, strict = _mappings()
    returning = sum(1 for _id, path, missing in selected if not missing and _active_folder(path, mappings, strict))
    return {
        "scope": scope, "count": len(ids), "missing": sum(1 for row in selected if row[2]),
        # Files that stay inside a music folder that is switched on: the next scan lists them again, as new tracks.
        "returning": returning,
        "lost": _lost(session, ids) if ids else {},
    }


# --- guards -------------------------------------------------------------------------

def _require_idle(session: Session) -> None:
    """No job of any kind may be pending or running. The caller holds worker.submission_lock."""
    from ..jobs import worker

    worker.recover_orphan_jobs(session)
    active = session.exec(select(Job).where(Job.status.in_(("pending", "running"))).order_by(Job.id.desc())).first()
    if active is not None:
        raise RemovalError(409, JOB_RUNNING.format(id=active.id))


def _require_off_decks(session: Session, ids: list[int], deck_track_ids: list[int]) -> None:
    loaded = sorted(set(ids) & set(deck_track_ids))
    if not loaded:
        return
    row = session.execute(text("SELECT artist, title, file_name FROM tracks WHERE id = :id"), {"id": loaded[0]}).first()
    title = (row[1] or row[2] or "") if row else ""
    name = f"{row[0]} – {title}" if row and row[0] else title
    if len(loaded) == 1:
        message = f"Το «{name}» είναι φορτωμένο σε deck. Βγάλε το από το deck και δοκίμασε ξανά· δεν αφαιρέθηκε τίποτα."
    else:
        message = (f"Το «{name}» και {_tracks_text(len(loaded) - 1)} ακόμη είναι φορτωμένα σε decks. Βγάλε τα από τα decks "
                   "και δοκίμασε ξανά· δεν αφαιρέθηκε τίποτα.")
    raise RemovalError(409, message)


# --- backup and the write lock --------------------------------------------------------

def _backup(session: Session):
    """A deep-verified bundle of the library as it is now, in the launch backups' folder."""
    from ..config import get_settings
    from .canonical_library import catalog_session_matches

    settings = get_settings()
    if not catalog_session_matches(session):
        raise RemovalError(409, "Η αφαίρεση γράφει μόνο στη συλλογή που είναι ανοιχτή.")
    try:
        # Never reuse an unchanged bundle: a reused launch copy stays a launch copy and leaves with the next ones,
        # while a copy of origin "removal" is kept as a copy before a write (`backup.WRITE_ORIGINS`).
        bundle = create_backup(
            settings.db_file, settings.backup_path, keep=settings.backup_keep, reuse=False,
            migration_revision=dbmod.STARTUP_MIGRATION_REVISION, origin="removal",
        )
        verify_backup(bundle)
    except (OSError, ValueError, sqlite3.Error) as error:
        if isinstance(error, OSError) and str(error).startswith("Insufficient free space"):
            message = "Δεν υπάρχει αρκετός ελεύθερος χώρος για αντίγραφο ασφαλείας. Δεν αφαιρέθηκε τίποτα."
        elif isinstance(error, sqlite3.OperationalError) and "locked" in str(error):
            message = ("Η συλλογή είναι απασχολημένη και το αντίγραφο ασφαλείας δεν έγινε. "
                       "Δεν αφαιρέθηκε τίποτα· δοκίμασε ξανά σε λίγο.")
        else:
            message = "Το αντίγραφο ασφαλείας δεν έγινε ή δεν επαληθεύτηκε. Δεν αφαιρέθηκε τίποτα."
        raise RemovalError(503, message) from error
    return bundle


def _begin(session: Session) -> None:
    try:
        session.connection().exec_driver_sql("BEGIN IMMEDIATE")
    except OperationalError as error:
        session.rollback()
        if "locked" in str(error):
            raise RemovalError(503, BUSY) from error
        raise


# --- the catalog write ------------------------------------------------------------------

def _archive(session: Session, ids: list[int]) -> dict[int, dict]:
    """Per track: its row and every "archive" row that goes with it (a pair row under both of its tracks)."""
    wanted = set(ids)
    out: dict[int, dict] = {
        row["id"]: {"track": dict(row)}
        for row in session.execute(text(f"SELECT * FROM tracks WHERE id IN {IDS}"), _ids(ids)).mappings()
    }
    for (table, column), rule in RULES.items():
        if rule != "archive":
            continue
        sql = f'SELECT * FROM "{table}" WHERE "{column}" IN {IDS}'
        if table == "track_tags":
            sql = (f"SELECT tt.*, g.name AS tag_name, g.category AS tag_category FROM track_tags tt "
                   f"JOIN tags g ON g.id = tt.tag_id WHERE tt.track_id IN {IDS}")
        grouped: dict[int, list[dict]] = defaultdict(list)
        for row in session.execute(text(sql), _ids(ids)).mappings():
            if row[column] in wanted:
                grouped[row[column]].append(dict(row))
        for track_id, rows in grouped.items():
            out[track_id].setdefault(table, []).extend(rows)
    return out


def _settle_duplicate_groups(session: Session, groups: list[int], batch_id: int) -> None:
    """A group that lost a copy: empty, it goes; with one copy left in review, it is resolved with that copy kept."""
    for group_id in groups:
        left = session.execute(text(
            "SELECT track_id, role FROM duplicate_group_tracks WHERE group_id = :g"), {"g": group_id}).all()
        status = session.execute(text("SELECT status FROM duplicate_groups WHERE id = :g"), {"g": group_id}).scalar()
        if not left:
            session.execute(text("DELETE FROM duplicate_groups WHERE id = :g"), {"g": group_id})
        elif len(left) == 1 and status == "needs_review":
            session.execute(text("UPDATE duplicate_groups SET status = 'resolved' WHERE id = :g"), {"g": group_id})
            session.execute(text("UPDATE duplicate_group_tracks SET role = 'master' WHERE group_id = :g"), {"g": group_id})
            session.add(AuditLog(
                action="duplicate_resolve", entity_type="duplicate_group", entity_id=group_id,
                before_json=json.dumps({"status": status, "role": left[0][1]}),
                after_json=json.dumps({"status": "resolved", "master": left[0][0], "batch": batch_id}),
            ))


def _delete(session: Session, ids: list[int], header: AuditLog, scope: str) -> dict:
    """The catalog rows of `ids`, inside the caller's transaction."""
    archive = _archive(session, ids)
    if len(archive) != len(ids):
        raise RuntimeError("a planned track row disappeared")
    set_ids = sorted({row["set_id"] for item in archive.values() for row in item.get("set_tracks", [])})
    groups = sorted({row["group_id"] for item in archive.values() for row in item.get("duplicate_group_tracks", [])})
    for track_id in ids:
        item = archive[track_id]
        session.add(AuditLog(
            action=ACTION, entity_type="track", entity_id=track_id,
            before_json=json.dumps(item, default=str, ensure_ascii=False),
            after_json=json.dumps({"batch": header.id, "scope": scope, "path": item["track"]["absolute_path"]},
                                  ensure_ascii=False),
        ))
    session.flush()
    for (table, column), rule in RULES.items():
        if rule == "unlink":
            session.execute(text(f'UPDATE "{table}" SET "{column}" = NULL WHERE "{column}" IN {IDS}'), _ids(ids))
        else:
            session.execute(text(f'DELETE FROM "{table}" WHERE "{column}" IN {IDS}'), _ids(ids))
    session.execute(text(f"DELETE FROM track_search WHERE rowid IN {IDS}"), _ids(ids))
    gone = session.execute(text(f"DELETE FROM tracks WHERE id IN {IDS}"), _ids(ids)).rowcount
    if gone != len(ids):
        raise RuntimeError(f"removed {gone} track rows, planned {len(ids)}")
    _settle_duplicate_groups(session, groups, header.id)
    for table, column in sorted(_track_refs(session)):
        if _count(session, f'SELECT COUNT(*) FROM "{table}" WHERE "{column}" IN {IDS}', ids):
            raise RuntimeError(f"{table}.{column} still points at a removed track")
    return {"set_ids": set_ids}


# --- the identity library ----------------------------------------------------------------

def _retire_identity(session: Session, ids: list[int], batch_id: int) -> int | None:
    """Retire the local observation of each removed track in the identity library paired with this catalog,
    leaving no pointer at the removed id (ids can be given out again). None: no identity library here."""
    from . import canonical_library as canonical
    from .identity_matching import refresh_entity_statuses, refresh_near_ties
    from .identity_sync import _identity_path, _session_catalog_path

    catalog_path = _session_catalog_path(session)
    path = _identity_path(catalog_path) if catalog_path is not None else None
    if path is None:
        return None
    with canonical.connect(path) as db:
        if not canonical.available(db):
            return None
        db.execute("BEGIN IMMEDIATE")
        now = canonical.now()
        entities = db.execute(
            "SELECT * FROM entities WHERE service='local' AND local_track_id IN (SELECT value FROM json_each(?)) ORDER BY id",
            (json.dumps(sorted(ids)),)).fetchall()
        for entity in entities:
            metadata = json.loads(entity["metadata_json"])
            normalized = json.loads(entity["normalized_json"])
            track_id = entity["local_track_id"]
            if metadata.get("asset_lifecycle", {}).get("state") != "retired":
                metadata["asset_lifecycle"] = {
                    "state": "retired", "reason": "user_library_exclusion", "operation_id": f"library_removal:{batch_id}",
                    "original_catalog_track_id": track_id, "original_path": metadata.get("absolute_path"),
                    "retired_at": now, "survivor_id": None,
                }
                metadata["catalog_current"] = False
            normalized["local_track_id"] = None
            db.execute("UPDATE entities SET local_track_id=NULL, metadata_json=?, normalized_json=? WHERE id=?",
                       (canonical.dump(metadata), canonical.dump(normalized), entity["id"]))
            db.execute(
                "INSERT INTO canonical_events(recording_id,action,before_json,after_json,created_at) VALUES (?,?,?,?,?)",
                (entity["recording_id"], "authorized_missing_asset_retired", canonical.dump(dict(entity)),
                 canonical.dump({"entity_id": entity["id"], "operation_id": f"library_removal:{batch_id}",
                                 "reason": "user_library_exclusion", "track_id": None}), now))
        if entities:
            refresh_near_ties(db)
            refresh_entity_statuses(db)
        return len(entities)


# --- run ------------------------------------------------------------------------------------

def overview(session: Session) -> dict:
    """How many tracks are missing, and each music folder with its tracks, switched off or on. Reads only."""
    paths = _all_paths(session)
    mappings, _strict = _mappings()
    return {
        "missing": sum(1 for row in paths if row[2]),
        "folders": [
            {"root_key": mapping.root_key, "path": mapping.logical_prefix, "enabled": mapping.enabled,
             "count": sum(1 for row in paths if _under(row[1], mapping))}
            for mapping in mappings
        ],
    }


def run(session: Session, scope: str, *, root_key: str | None = None, track_ids: list[int] | None = None,
        deck_track_ids: list[int] | None = None, dry_run: bool, expected: int | None = None,
        digest: str | None = None) -> dict:
    from ..jobs import worker

    if scope not in SCOPES:
        raise RemovalError(404, "Άγνωστη αφαίρεση.")
    decks = list(deck_track_ids or [])
    # No job can be created between the idle check and the commit: every job start takes this lock.
    with worker.submission_lock:
        _require_idle(session)
        _require_known_references(session)
        selected = _select(session, scope, root_key, track_ids)
        ids = [row[0] for row in selected]
        _require_off_decks(session, ids, decks)
        result = {**_summary(session, scope, selected), "dry_run": dry_run, "removed": 0, "batch_id": None,
                  "backup": None, "track_ids": [], "set_ids": [], "warning": None, "digest": _digest(ids)}
        if dry_run:
            return result
        if len(ids) != expected or (digest is not None and digest != _digest(ids)):
            raise _changed(len(ids))
        if not ids:
            return result  # nothing to remove: no backup, no batch
        session.rollback()  # this request holds no connection while the backup copies
        bundle = _backup(session)
        try:
            _begin(session)
            selected = _select(session, scope, root_key, track_ids)
            ids = [row[0] for row in selected]
            if len(ids) != expected or (digest is not None and digest != _digest(ids)):
                raise _changed(len(ids))
            _require_off_decks(session, ids, decks)
            summary = _summary(session, scope, selected)
            header = AuditLog(action=ACTION, entity_type=ENTITY, after_json=json.dumps(
                {"scope": scope, "root_key": root_key, "count": len(ids), "backup": str(bundle), "lost": summary["lost"]},
                ensure_ascii=False))
            session.add(header)
            session.flush()
            written = _delete(session, ids, header, scope)
            session.commit()
        except BaseException:
            session.rollback()
            raise
        result = {**result, **summary, "removed": len(ids), "batch_id": header.id, "backup": str(bundle),
                  "track_ids": ids, "set_ids": written["set_ids"]}
        # The catalog is committed. What follows keeps derived data in step and never undoes the removal.
        try:
            _retire_identity(session, ids, header.id)
        except Exception:
            logger.exception("library_removal_identity_failed batch=%s", header.id)
            session.rollback()
            result["warning"] = IDENTITY_FAILED
        return result
