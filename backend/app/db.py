"""Database engine, schema init, FTS5 maintenance, and launch backup."""
from __future__ import annotations

import sqlite3
import sys
import time
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Iterator

from sqlalchemy import event, text
from sqlmodel import Session, SQLModel, create_engine

from .config import get_settings
from . import models as _models  # noqa: F401 - ensure SQLModel metadata is registered

_settings = get_settings()
_engine = None


def get_engine():
    global _engine
    if _engine is None:
        _settings.ensure_dirs()
        url = f"sqlite:///{_settings.db_file}"
        _engine = create_engine(
            url,
            connect_args={"check_same_thread": False, "timeout": 30.0},
        )

        @event.listens_for(_engine, "connect")
        def _configure_sqlite_connection(dbapi_connection, _connection_record):
            from .services.musical_key import normalized_effective_key
            from .services.tempo import effective_bpm_values
            from .services.text_fold import fold_text

            dbapi_connection.create_function(
                "cratemind_key", 8, normalized_effective_key, deterministic=True,
            )
            dbapi_connection.create_function(
                "cratemind_fold", 1, lambda value: None if value is None else fold_text(value),
                deterministic=True,
            )
            dbapi_connection.create_function(
                "cratemind_bpm", 7, effective_bpm_values, deterministic=True,
            )
            cursor = dbapi_connection.cursor()
            cursor.execute("PRAGMA busy_timeout=30000")
            cursor.execute("PRAGMA foreign_keys=ON")
            cursor.close()
    return _engine


def get_session() -> Iterator[Session]:
    # expire_on_commit=False: returned ORM objects stay readable after the
    # commits done inside a request (audit log, FTS reindex), so model_dump()
    # serialises real values instead of an expired empty __dict__.
    with Session(get_engine(), expire_on_commit=False) as session:
        yield session


FTS_SQL = """
CREATE VIRTUAL TABLE IF NOT EXISTS track_search USING fts5(
    artist, title, album, label, genre, comment, notes, tags
);
"""


def _ensure_columns(conn, table: str, columns: dict[str, str]) -> None:
    """Add columns introduced after a DB was first created. SQLite's
    create_all() only creates missing TABLES, never missing columns, so new
    nullable columns on existing tables are added here. Idempotent."""
    existing = {row[1] for row in conn.exec_driver_sql(f"PRAGMA table_info({table})").all()}
    for name, ddl in columns.items():
        if name not in existing:
            conn.exec_driver_sql(f"ALTER TABLE {table} ADD COLUMN {name} {ddl}")


def init_db() -> None:
    """Create tables, FTS index, and pragmas. Idempotent."""
    engine = get_engine()
    SQLModel.metadata.create_all(engine)
    with engine.connect() as conn:
        conn.execute(text("PRAGMA journal_mode=WAL;"))
        conn.execute(text("PRAGMA foreign_keys=ON;"))
        conn.exec_driver_sql(FTS_SQL)
        _ensure_columns(conn, "tracks", {"created_time": "FLOAT"})
        _ensure_columns(conn, "track_dj_profile", {"valence": "INTEGER"})
        _ensure_columns(conn, "play_events", {"deck": "TEXT", "ended_at": "DATETIME", "played_seconds": "FLOAT"})
        _ensure_columns(conn, "track_beatgrids", {"downbeat_confidence": "FLOAT"})
        _ensure_columns(conn, "track_structures", {"entrances": "TEXT"})
        _ensure_columns(conn, "track_sounds", {"bpm": "FLOAT", "family": "INTEGER", "family_method": "VARCHAR"})
        _ensure_columns(conn, "set_transitions", {"curve_points": "JSON"})
        _ensure_columns(conn, "jobs", {"result": "JSON"})
        conn.commit()
    ensure_track_columns()


def ensure_track_columns() -> None:
    """Idempotently add post-launch Track columns to a pre-existing table.

    The repo has no Alembic; fresh DBs get these columns from metadata, but a
    DB created before a feature lands needs the ALTERs. Safe to call on every
    launch.
    """
    wanted = {
        "artist_normalized": "TEXT",
        "bpm_analyzed": "REAL",
        "bpm_analyzed_raw": "REAL",
        "bpm_analyzed_confidence": "REAL",
        "bpm_analyzed_method": "TEXT",
        "key_analyzed": "TEXT",
        "key_analyzed_confidence": "REAL",
        "key_analyzed_method": "TEXT",
        "analyzed_at": "TIMESTAMP",
        "analysis_error": "TEXT",
        "bpm_essentia": "REAL",
        "bpm_essentia_confidence": "REAL",
        "bpm_essentia_method": "TEXT",
        "essentia_analyzed_at": "TIMESTAMP",
        "essentia_error": "TEXT",
        "bpm_disagreement": "BOOLEAN",
        "bpm_disagreement_percent": "REAL",
        "bpm_reccobeats": "REAL",
        "reccobeats_track_id": "TEXT",
        "key_reccobeats": "TEXT",
        "reccobeats_source": "TEXT",
        "reccobeats_catalog_checked_at": "TIMESTAMP",
        "reccobeats_catalog_error": "TEXT",
        "reccobeats_analyzed_at": "TIMESTAMP",
        "reccobeats_error": "TEXT",
        "getsongbpm_song_id": "TEXT",
        "bpm_getsongbpm": "REAL",
        "key_getsongbpm": "TEXT",
        "getsongbpm_updated_at": "TIMESTAMP",
        "getsongbpm_error": "TEXT",
        "bpm_consensus": "REAL",
        "bpm_consensus_sources": "TEXT",
        "bpm_needs_review": "BOOLEAN",
        "bpm_grid": "REAL",
        "key_djay": "TEXT",
        "key_traktor": "TEXT",
        "key_manual": "TEXT",
        "key_keynet": "TEXT",
        "key_keynet_method": "TEXT",
        "cyanite_track_id": "TEXT",
        "cyanite_status": "TEXT",
        "bpm_cyanite": "REAL",
        "bpm_cyanite_range_adjusted": "REAL",
        "key_cyanite": "TEXT",
        "cyanite_updated_at": "TIMESTAMP",
        "cyanite_error": "TEXT",
        "loudness_lufs": "REAL",
        "loudness_peak_db": "REAL",
        "loudness_measured_at": "TIMESTAMP",
        "quality": "TEXT",
        "quality_cutoff_hz": "INTEGER",
        "quality_kbps": "INTEGER",
        "quality_clips": "REAL",
        "quality_errors": "INTEGER",
        "quality_method": "INTEGER",
        "quality_measured_at": "TIMESTAMP",
        "quality_ignored_at": "TIMESTAMP",
        "quality_before_change": "TEXT",
        "quality_audio": "TEXT",
        # «Καθαρά ονόματα»: the file's own tags, filled by the scanner (never by a migration).
        "raw_artist": "TEXT",
        "raw_title": "TEXT",
        "raw_album": "TEXT",
        "raw_track_no": "TEXT",
        "raw_state": "TEXT",
    }
    engine = get_engine()
    with engine.connect() as conn:
        existing = {row[1] for row in conn.exec_driver_sql("PRAGMA table_info(tracks)")}
        for name, sqltype in wanted.items():
            if name not in existing:
                conn.exec_driver_sql(f"ALTER TABLE tracks ADD COLUMN {name} {sqltype}")
        conn.exec_driver_sql(
            "CREATE INDEX IF NOT EXISTS ix_tracks_artist_normalized ON tracks (artist_normalized)"
        )
        conn.exec_driver_sql(
            "CREATE INDEX IF NOT EXISTS ix_tracks_bpm_disagreement ON tracks (bpm_disagreement)"
        )
        conn.exec_driver_sql(
            "CREATE INDEX IF NOT EXISTS ix_tracks_reccobeats_track_id ON tracks (reccobeats_track_id)"
        )
        conn.exec_driver_sql(
            "CREATE INDEX IF NOT EXISTS ix_tracks_bpm_needs_review ON tracks (bpm_needs_review)"
        )
        if "bpm_grid" not in existing:
            _backfill_bpm_grid(conn)
        if conn.exec_driver_sql(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'track_beatgrids'"
        ).first():
            from .services.djay_import import sync_djay_keys

            sync_djay_keys(conn)  # fills the new column once; afterwards a no-op unless rows moved
        conn.commit()


def _backfill_bpm_grid(conn) -> None:
    """Fill the new tracks.bpm_grid once, from CrateMind's own beatgrids stored before the column
    existed, so they count without another analysis run. Same connection as the ALTER: the column
    and its values are committed together."""
    from .services.beatgrid_detect import SOURCE
    from .services.tempo import grid_tempo

    if not conn.exec_driver_sql(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'track_beatgrids'"
    ).first():
        return
    rows = conn.exec_driver_sql(
        "SELECT g.track_id, g.bpm, g.anchor_s, g.confidence, g.straight, t.bpm_analyzed_method "
        "FROM track_beatgrids g JOIN tracks t ON t.id = g.track_id WHERE g.source = ?", (SOURCE,),
    ).all()
    for track_id, bpm, anchor_s, confidence, straight, method in rows:
        value = grid_tempo(bpm, anchor_s, confidence, bool(straight), method)
        if value is not None:
            conn.exec_driver_sql("UPDATE tracks SET bpm_grid = ? WHERE id = ?", (value, track_id))


# Recorded in every launch-backup manifest. BUMP THIS with any future startup
# data migration so the next launch takes one fresh backup before it runs.
# 2: migrate_fts_index rebuilds the search index with folded text.
# 3: it rebuilds again to keep the raw text beside the folded text.
# 4: tracks.key_djay is added and filled from the djay beatgrid rows.
STARTUP_MIGRATION_REVISION = 4
BACKUP_MAX_AGE = timedelta(hours=24)
# Filled by backup_on_launch, printed once per launch by the app lifespan.
launch_phase: dict = {}


def _index_key(index: dict) -> str:
    return repr((index["origin"], index["unique"], index["partial"], index["parts"], index["sql"]))


def _missing_schema(expected: dict, live: dict) -> bool:
    for name, table in expected["tables"].items():
        actual = live["tables"].get(name)
        if actual is None or set(table["columns"]) - set(actual["columns"]):
            return True
        have = {_index_key(index) for index in actual["indices"]}
        if any(_index_key(index) not in have for index in table["indices"]):
            return True
    return bool(set(expected["objects"]) - set(live["objects"]))


def schema_pending(catalog: Path, identity: Path | None) -> bool:
    """True if the live databases lack anything startup migrations would add.

    Compares object names (tables, columns, indices, triggers, views) against
    the schema contract, so column order and DDL spelling do not matter. Any
    failure to inspect counts as pending (the safe direction).
    """
    from .services.schema_contract import inspect_schema, load_schema_contract

    try:
        contract = load_schema_contract()
        if _missing_schema(contract["normalized_catalog_schema"], inspect_schema(catalog)):
            return True
        expected = contract["normalized_identity_schema"]
        return bool(expected and identity is not None
                    and _missing_schema(expected, inspect_schema(identity)))
    except Exception:
        return True


def _launch_skip_reason(root: Path, catalog: Path) -> tuple[str, Path | None]:
    """('reused', bundle) when the newest local bundle may stand in for a new
    one; otherwise (cause, None)."""
    from .services.backup import _AUTO_IDENTITY, _signature, _sources, verify_backup

    bundles = [b for b in sorted(root.glob("cratemind-*")) if b.is_dir() and not b.is_symlink()]
    if not bundles:
        return "no_bundle", None
    newest = bundles[-1]
    try:
        manifest = verify_backup(newest, deep=False)
        created = datetime.fromisoformat(manifest["created_at"])
        if created.tzinfo is None:
            return "unverified", None
        age = datetime.now(UTC) - created
        if not timedelta(0) <= age < BACKUP_MAX_AGE:
            return ("future" if age < timedelta(0) else "stale"), None
        sources = _sources(catalog, _AUTO_IDENTITY)
        if schema_pending(sources["catalog"], sources.get("identity")):
            return "schema_pending", None
        if manifest.get("migration_revision") != STARTUP_MIGRATION_REVISION:
            return "revision", None
        recorded = manifest.get("source_signatures")
        if manifest.get("identity_installed") != ("identity" in sources) \
                or not isinstance(recorded, dict) or set(recorded) != set(sources):
            return "identity", None
        for name, path in sources.items():
            if not isinstance(recorded[name], dict) or \
                    recorded[name].get("source_token") != _signature(path)["source_token"]:
                return "token", None
    except (OSError, ValueError, KeyError, TypeError, sqlite3.Error):
        return "unverified", None
    if manifest.get("mix_incomplete"):
        from .services.mix_backup import WARNING
        launch_phase["backup_warning"] = WARNING
    return "reused", newest


def backup_on_launch() -> Path | None:
    """Return a complete verified bundle directory; no-op before catalog exists.

    The Path return contract is retained; the durable path now identifies the
    catalog/identity/manifest unit rather than a main-database-only file.
    At most one new bundle per 24 h, but always a fresh deep-verified one when a
    schema or data migration could be pending.
    """
    if not _settings.db_file.exists():
        return None
    from .services.backup import backup_root_lock, create_backup, reclaim_backups

    started = time.perf_counter()
    root = Path(_settings.backup_path).expanduser().resolve()
    root.mkdir(parents=True, exist_ok=True)
    if _settings.dataset_root:
        # The settings beside the dataset, copied at every launch that finds them changed (a bundle follows the
        # databases only). A failed copy is logged and never keeps the library from opening.
        from .desktop_runtime.preferences import keep_preferences_copy
        try:
            keep_preferences_copy(Path(_settings.dataset_root).expanduser(), root)
        except OSError as exc:
            print(f"CrateMind preferences copy failed: {type(exc).__name__}", file=sys.stderr, flush=True)
    timings: dict = {}
    with backup_root_lock(root):
        reason, bundle = _launch_skip_reason(root, _settings.db_file)
        launch_phase["decide"] = time.perf_counter() - started
        if bundle is not None:
            mark = time.perf_counter()
            reclaim_backups(root, _settings.backup_keep, bundle)
            timings["prune"] = time.perf_counter() - mark
    if bundle is None:
        try:
            bundle = create_backup(
                _settings.db_file, _settings.backup_path, keep=_settings.backup_keep,
                reuse=False, migration_revision=STARTUP_MIGRATION_REVISION, timings=timings,
                # Settings' list of kept backups says which copy was taken ahead of a schema upgrade.
                origin="upgrade" if reason == "schema_pending" else "launch",
            )
        except Exception as exc:
            raise LaunchBackupFailed(reason, exc) from exc
        reason = f"new:{reason}"
    if "backup_warning" in timings:
        launch_phase["backup_warning"] = timings["backup_warning"]
    launch_phase.update(backup=reason, **{k: timings.get(k, 0.0) for k in ("copy", "verify", "prune")})
    return bundle


# ---- When the launch backup cannot be made -----------------------------------

# Decision 11 of the v1.0 audit (2026-12-01), the recommended answer: when the daily launch backup cannot be made, the
# library still opens and the page says why (`/api/health` › `launch_backup_warning`). It never opens without one before
# a library upgrade (a schema or data migration could be pending, and always when no bundle exists yet), when the library
# file is damaged, or for a cause not known to leave the library untouched (only a full disk, a busy or unwritable backup
# folder are); the splash then says why in words. The owner may still overrule this: False refuses to open on every
# failed launch backup, as before.
OPEN_WITHOUT_DAILY_BACKUP = True


class LaunchBackupFailed(Exception):
    """`backup_on_launch` could not make the bundle it decided on; `reason` is `_launch_skip_reason`'s cause."""

    def __init__(self, reason: str, cause: BaseException):
        super().__init__(f"launch backup failed ({reason}): {type(cause).__name__}: {cause}")
        self.reason, self.cause = reason, cause


class LaunchRefused(RuntimeError):
    """The library must not open; the message is the Greek sentence the splash shows."""


def _launch_backup_cause(cause: BaseException, root: Path) -> tuple[str, str]:
    """Why the bundle was not made: ('damaged' | 'space' | 'busy' | 'backup_root' | 'unknown', a Greek phrase).

    Only 'space', 'busy' and 'backup_root' are known to leave the library itself untouched; anything else, such as a
    read error on the library file (`disk I/O error`, `unable to open database file`), is 'unknown' and refuses."""
    import errno
    import os
    import re
    text = str(cause)
    if (isinstance(cause, ValueError) and "integrity check failed" in text) or (
            isinstance(cause, sqlite3.DatabaseError) and not isinstance(cause, sqlite3.OperationalError)):
        return "damaged", "το αρχείο της συλλογής φαίνεται κατεστραμμένο"
    if (isinstance(cause, OSError) and (cause.errno == errno.ENOSPC or "Insufficient free space" in text)) or (
            isinstance(cause, sqlite3.OperationalError) and "disk is full" in text):
        need = re.search(r"need (\d+) bytes", text)
        if need:
            megabytes = max(1, round(int(need.group(1)) / (1024 * 1024)))
            return "space", f"ο δίσκος δεν έχει αρκετό ελεύθερο χώρο (χρειάζονται περίπου {megabytes} MB)"
        return "space", "ο δίσκος δεν έχει αρκετό ελεύθερο χώρο"
    if isinstance(cause, OSError) and text == "Backup directory is in use by another writer":  # backup_root_lock
        return "busy", "ο φάκελος των αντιγράφων ασφαλείας ήταν πιασμένος από άλλη εργασία"
    if isinstance(cause, OSError) and cause.errno in (errno.EACCES, errno.EPERM, errno.EROFS) and cause.filename:
        try:
            inside = Path(os.fsdecode(cause.filename)).expanduser().resolve().is_relative_to(root)
        except (OSError, TypeError, ValueError):
            inside = False
        if inside:
            return "backup_root", "ο φάκελος των αντιγράφων ασφαλείας δεν ήταν διαθέσιμος για εγγραφή"
    return "unknown", "η αιτία δεν είναι από αυτές που η εφαρμογή ξέρει ότι αφήνουν τη συλλογή ανέπαφη"


def launch_backup_decision(error: LaunchBackupFailed, catalog: Path) -> str:
    """The Greek warning to open with, or raise `LaunchRefused` with the reason the library must not open."""
    root = Path(_settings.backup_path).expanduser().resolve()
    kind, cause = _launch_backup_cause(error.cause, root)
    retry = "Ελευθέρωσε χώρο και πάτησε «Επανάληψη εκκίνησης»." if kind == "space" else "Πάτησε «Επανάληψη εκκίνησης»."
    if kind == "damaged":
        raise LaunchRefused(
            f"Η συλλογή δεν άνοιξε: {cause}. Δεν άλλαξε τίποτα. Τα προηγούμενα αντίγραφα ασφαλείας "
            "βρίσκονται στον φάκελο backups της εφαρμογής.")
    if kind == "unknown":
        raise LaunchRefused(
            "Η συλλογή δεν άνοιξε: το αντίγραφο ασφαλείας της εκκίνησης δεν έγινε, και η αιτία δεν είναι από αυτές "
            "που η εφαρμογή ξέρει ότι αφήνουν τη συλλογή ανέπαφη. Δεν άλλαξε τίποτα. Η αιτία είναι γραμμένη στο "
            f"αρχείο καταγραφής. {retry}")
    if error.reason == "no_bundle":
        # No bundle records which startup migration the library last ran under, so an upgrade cannot be ruled out.
        raise LaunchRefused(
            "Η συλλογή δεν άνοιξε: δεν υπάρχει ακόμη κανένα αντίγραφο ασφαλείας της, και το πρώτο δεν έγινε: "
            f"{cause}. Δεν άλλαξε τίποτα. {retry}")
    if _upgrade_pending(error.reason, catalog, root):
        raise LaunchRefused(
            "Η συλλογή χρειάζεται αναβάθμιση για αυτή την έκδοση, και πριν από κάθε αναβάθμιση γίνεται αντίγραφο "
            f"ασφαλείας. Το αντίγραφο δεν έγινε: {cause}. Δεν άλλαξε τίποτα. {retry}")
    if not OPEN_WITHOUT_DAILY_BACKUP:
        raise LaunchRefused(f"Το σημερινό αντίγραφο ασφαλείας δεν έγινε: {cause}. Πάτησε «Επανάληψη εκκίνησης».")
    return (f"{cause[0].upper()}{cause[1:]}. Η συλλογή άνοιξε κανονικά, χωρίς νέο αντίγραφο. "
            "Τα προηγούμενα αντίγραφα μένουν όπως ήταν. "
            + ("Ελευθέρωσε χώρο και άνοιξε ξανά την εφαρμογή για να γίνει." if kind == "space"
               else "Άνοιξε ξανά την εφαρμογή για να δοκιμάσει πάλι."))


def _upgrade_pending(reason: str, catalog: Path, root: Path) -> bool:
    """Could this launch change the library (a schema or a data migration)? Any doubt counts as yes."""
    if reason in {"schema_pending", "revision", "no_bundle"}:
        return True
    from .services.backup import _AUTO_IDENTITY, _sources, verify_backup
    try:
        sources = _sources(catalog, _AUTO_IDENTITY)
        if schema_pending(sources["catalog"], sources.get("identity")):
            return True
        # `_launch_skip_reason` stops at a stale bundle before it compares the revision.
        bundles = [b for b in sorted(root.glob("cratemind-*")) if b.is_dir() and not b.is_symlink()]
        return not bundles or verify_backup(bundles[-1], deep=False).get("migration_revision") != STARTUP_MIGRATION_REVISION
    except (OSError, ValueError, KeyError, TypeError, sqlite3.Error):
        return True


# ---- FTS maintenance -------------------------------------------------------

# Every column is stored folded (accent- and case-insensitive); search folds the
# query the same way. track_search is only ever read for rowids.
_FTS_COLUMNS = ("artist", "title", "album", "label", "genre", "comment", "notes", "tags")
# Older builds sharing the dataset (0.2.1) MATCH the raw term, and FTS5 keeps the
# Greek tonos, so text whose fold differs beyond case is stored as
# "raw <US> folded". The unit separator splits tokens and marks a two-part value.
_FTS_FOLD_MARK = "\x1f"


def _fts_value(value: str) -> str:
    from .services.text_fold import fold_text

    folded = fold_text(value)
    return folded if folded == value.lower() else f"{value} {_FTS_FOLD_MARK} {folded}"

def reindex_track(session: Session, track_id: int, *, commit: bool = True) -> None:
    """Rebuild the FTS row for one track from tracks + profile.notes + tags.
    Facet values contribute only their value part, never the facet key.
    While «Καθαρά ονόματα» is on, a shown artist or title (track_names) that differs from the stored one is
    added to its column, so both spellings are found; with the switch off the row is the stored columns alone."""
    row = session.execute(
        text(
            """
            SELECT t.artist, t.title, t.album, t.label, t.genre, t.comment,
                   p.notes AS notes,
                   (SELECT group_concat(CASE WHEN f.id IS NOT NULL
                                             THEN substr(tg.name, length(f.key) + 2)
                                             ELSE tg.name END, ' ')
                      FROM track_tags tt JOIN tags tg ON tg.id = tt.tag_id
                      LEFT JOIN facets f ON f.key = tg.category
                                        AND substr(tg.name, 1, length(f.key) + 1) = f.key || ':'
                     WHERE tt.track_id = t.id) AS tags,
                   n.artist AS shown_artist, n.title AS shown_title
              FROM tracks t
              LEFT JOIN track_dj_profile p ON p.track_id = t.id
              LEFT JOIN track_names n ON n.track_id = t.id AND EXISTS (
                        SELECT 1 FROM name_decisions s
                         WHERE s.kind = 'setting' AND s.scope = 'switch' AND s.track_id IS NULL
                           AND s.revoked_at IS NULL AND s.value = 'on')
             WHERE t.id = :tid
            """
        ),
        {"tid": track_id},
    ).first()
    session.execute(
        text("DELETE FROM track_search WHERE rowid = :tid"), {"tid": track_id}
    )
    if row is None:
        if commit:
            session.commit()
        return
    values = list(row[:len(_FTS_COLUMNS)])
    for index, shown in enumerate(row[len(_FTS_COLUMNS):]):  # artist, title
        if shown and shown != (values[index] or ""):
            values[index] = f"{values[index] or ''} {shown}".strip()
    session.execute(
        text(
            """
            INSERT INTO track_search
                (rowid, artist, title, album, label, genre, comment, notes, tags)
            VALUES (:tid, :artist, :title, :album, :label, :genre, :comment, :notes, :tags)
            """
        ),
        {
            "tid": track_id,
            **{
                column: _fts_value(value or "")
                for column, value in zip(_FTS_COLUMNS, values)
            },
        },
    )
    if commit:
        session.commit()


def reindex_all(session: Session, *, commit: bool = True) -> int:
    ids = session.execute(text("SELECT id FROM tracks")).all()
    for (tid,) in ids:
        reindex_track(session, tid, commit=False)
    if commit:
        session.commit()
    return len(ids)


# PRAGMA user_version records which FTS layout the catalog holds.
# 1: every column folded with fold_text.
# 2: a column whose fold differs beyond case holds "raw <US> folded" (_fts_value).
FTS_INDEX_VERSION = 2
# A row an older build wrote: raw text with no folded part.
_UNFOLDED_FTS_ROW = "SELECT rowid FROM track_search WHERE " + " OR ".join(
    f"({column} <> cratemind_fold({column}) AND instr({column}, char(31)) = 0)" for column in _FTS_COLUMNS
) + " LIMIT 1"


def migrate_fts_index() -> dict:
    """Rebuild track_search with folded text when user_version is behind or a row is unfolded.

    One transaction: the rows and the marker commit or roll back together.
    Startup calls this after backup_on_launch() in both startup branches.
    """
    engine = get_engine()
    with engine.connect() as c:
        current = c.exec_driver_sql("PRAGMA user_version").scalar_one() >= FTS_INDEX_VERSION
        # An older build sharing the dataset writes raw rows without touching
        # the marker, so also rebuild when any row is not folded.
        if current and c.exec_driver_sql(_UNFOLDED_FTS_ROW).first() is None:
            return {"rebuilt": False, "seconds": 0.0, "tracks": 0}
    started = time.perf_counter()
    with Session(engine) as s:
        s.execute(text("DELETE FROM track_search"))
        tracks = reindex_all(s, commit=False)
        s.execute(text(f"PRAGMA user_version = {FTS_INDEX_VERSION}"))  # transactional in SQLite
        s.commit()
    launch_phase["fts_rebuild"] = seconds = time.perf_counter() - started
    return {"rebuilt": True, "seconds": seconds, "tracks": tracks}
