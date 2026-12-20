"""«Ενεργοποίηση» of «Πηγές»: the app creates the identity library of a library that has none.

The route (`api/identity.py activate_sources`) runs it on its own maintenance path, never as a job: a job holds an
operation reservation and cannot enter maintenance. Under maintenance this module takes a verified backup (origin
"activation"), builds the file at a staging path it names itself (never the active or absent path the readers resolve),
checks and fsyncs it, moves it into place and, for a managed dataset, points `active.json` at it last. Stopped at any
step before the pointer moves, the library has no identity library, as before, and the activation can start again.

What it builds is what the scan's sync writes for these rows, run once over the whole catalog, in the base schema
with the offline builder's policy row: `sync_local_rows` writes one record and recording per catalog track,
`ensure_soundcloud` the SoundCloud record of every `track_soundcloud_matches` row and `reconcile_confirmed_links` links
the confirmed ones. Every rejected `soundcloud_match_candidates` row becomes a `historical_rejection` block, so a pair
rejected before the activation is never proposed again. Candidates are scored only for those SoundCloud records and
linked records. It is not what `reconciliation/build_identity.py` writes for the same catalog: the local records carry
no `artist_profiles` aliases, the runtime shortlist (`shortlist_prune`) keeps the candidates instead of the builder's
relevance filter, and the SoundCloud records and local metadata are the runtime observations (`catalog_current`, the
whole catalog row). Nothing is fetched, no audio file is opened and the catalog is only read.
"""
from __future__ import annotations

import json
import logging
import sqlite3
import time
from contextlib import closing
from pathlib import Path

from . import canonical_library as canonical, identity_library
from .identity_schema import POLICY, SCHEMA

logger = logging.getLogger(__name__)

TARGET = "identity.sqlite"
STAGING = "identity.activating.sqlite"
_SIDECARS = ("-journal", "-wal", "-shm")

NO_SPACE = "Δεν υπάρχει αρκετός ελεύθερος χώρος για αντίγραφο ασφαλείας. Δεν άλλαξε τίποτα."
NO_BACKUP = "Το αντίγραφο ασφαλείας δεν έγινε ή δεν επαληθεύτηκε, οπότε η ενεργοποίηση δεν προχώρησε."
FAILED = "Η ενεργοποίηση σταμάτησε από σφάλμα. Η συλλογή έμεινε όπως ήταν· δοκίμασε ξανά."


class ActivationError(Exception):
    def __init__(self, status: int, detail: str):
        super().__init__(detail)
        self.status, self.detail = status, detail


def _dump(value) -> str:
    # The offline builder's encoding, so the policy row is byte for byte its own.
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def _remove(path: Path) -> None:
    for item in (path, *(Path(str(path) + suffix) for suffix in _SIDECARS)):
        item.unlink(missing_ok=True)


def build(staging: Path, catalog: Path) -> dict:
    """Write the identity library of `catalog` to `staging`, which must not exist, and close it. Returns the counts."""
    from .identity_matching import refresh_entity_statuses, refresh_near_ties
    from .identity_sync import ensure_soundcloud, reconcile_confirmed_links, refresh_candidates, sync_local_rows
    from .schema_contract import initialize_known_identity_schema

    with closing(sqlite3.connect(staging)) as db:
        db.executescript(SCHEMA)
        initialize_known_identity_schema(db)
        db.commit()
    with closing(sqlite3.connect(Path(catalog).resolve().as_uri() + "?mode=ro", uri=True)) as source, \
            canonical.connect(staging) as db:
        source.row_factory = sqlite3.Row
        db.execute("BEGIN IMMEDIATE")
        local = sync_local_rows(db, source.execute("SELECT * FROM tracks").fetchall(),
                                full_snapshot=True, refresh_candidates=False)
        active = local["active_local_ids"]
        tables = {row[0] for row in source.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        remote = set()
        if {"track_soundcloud_matches", "soundcloud_tracks"} <= tables:
            for snapshot in source.execute("SELECT s.* FROM track_soundcloud_matches m JOIN soundcloud_tracks s "
                                           "ON s.soundcloud_track_id=m.soundcloud_track_id ORDER BY m.track_id"):
                remote.add(ensure_soundcloud(db, snapshot))
        links = reconcile_confirmed_links(db, source, active)
        linked = {sid for pair in links["accepted_pairs"] for sid in (pair["left_id"], pair["right_id"])}
        rejected = []
        if "soundcloud_match_candidates" in tables:
            for row in source.execute("SELECT track_id,soundcloud_track_id FROM soundcloud_match_candidates "
                                      "WHERE status='rejected' ORDER BY track_id,soundcloud_track_id"):
                left, right = active.get(row["track_id"]), f"soundcloud:tracks:{row['soundcloud_track_id']}"
                if left is None:
                    continue
                recordings = dict(db.execute("SELECT id,recording_id FROM entities WHERE id IN (?,?)", (left, right)).fetchall())
                if len(recordings) == 2 and recordings[left] == recordings[right]:
                    continue  # linked: an acceptance outranks an older rejection, as in the offline builder
                db.execute("INSERT OR IGNORE INTO canonical_blocks VALUES (?,?,'historical_rejection')", (left, right))
                rejected.append([left, right])
        scored = refresh_candidates(db, remote | linked)
        refresh_near_ties(db)
        refresh_entity_statuses(db)
        live = identity_library.summary(db)
        summary = {key: live[key] for key in ("entities", "candidate_pairs", "classes", "by_pair", "coverage")}
        summary.update(collections=0, scores_are_probabilities=False, built_at=canonical.now())
        db.execute("INSERT INTO metadata VALUES (?,?)", ("summary", _dump(summary)))
        db.execute("INSERT INTO metadata VALUES (?,?)", ("policy", _dump(POLICY)))
        report = {"tracks": len(active), "soundcloud_records": len(remote), "source_links": links["accepted"],
                  "protected_links": links["protected"], "rejections": len(rejected), "candidates_scored": scored}
        db.execute("INSERT INTO canonical_events(action,after_json,created_at) VALUES (?,?,?)",
                   ("identity_activation", canonical.dump({**report, "rejected_pairs": rejected}), canonical.now()))
    with closing(sqlite3.connect(staging)) as db:
        if db.execute("PRAGMA integrity_check").fetchone()[0] != "ok" or db.execute("PRAGMA foreign_key_check").fetchall():
            raise ValueError("The new identity library failed its integrity check.")
    return report


def _backup(settings, catalog: Path) -> Path:
    from ..db import STARTUP_MIGRATION_REVISION
    from .backup import create_backup, verify_backup

    try:
        bundle = create_backup(catalog, settings.backup_path, identity_path=None, keep=settings.backup_keep, reuse=False,
                               migration_revision=STARTUP_MIGRATION_REVISION, origin="activation")
        verify_backup(bundle)
    except (OSError, ValueError, sqlite3.Error) as error:
        if isinstance(error, OSError) and str(error).startswith("Insufficient free space"):
            raise ActivationError(503, NO_SPACE) from error
        raise ActivationError(503, NO_BACKUP) from error
    return bundle


def _point_to(root: Path, generation: str, name: str) -> None:
    """The one step that gives the library its identity library: `active.json` names the file, every other key kept."""
    from ..library_exchange.state import atomic_json

    pointer = root / "active.json"
    value = json.loads(pointer.read_text(encoding="utf-8"))
    if value.get("generation") != generation or value.get("identity") is not None:
        raise ValueError("The active dataset changed during the activation.")
    atomic_json(pointer, {**value, "identity": name})


def activate() -> dict:
    """Create the identity library. The caller holds maintenance and has refused while work runs. A library that
    already has one is left as it is ({"activated": False})."""
    from ..config import get_settings
    from .active_dataset import resolve_active_dataset
    from .backup import _atomic_replace, _fsync
    from .schema_contract import validate_schema_compatibility

    settings = get_settings()
    root = Path(settings.dataset_root).expanduser().resolve() if settings.dataset_root else None
    if root is not None:
        dataset = resolve_active_dataset(root)
        if dataset.identity_path is not None:
            return {"activated": False}
        catalog, destination, generation = dataset.catalog_path, dataset.generation_dir / TARGET, dataset.generation
    else:
        catalog, generation = settings.db_file, None
        destination = identity_library.database_path(catalog)
        if destination.exists():
            return {"activated": False}
    started = time.perf_counter()
    bundle = _backup(settings, catalog)
    staging = destination.with_name(STAGING)
    _remove(staging)  # what an interrupted activation left; no reader ever resolves this name
    try:
        report = build(staging, catalog)
        validate_schema_compatibility(catalog, staging)
        _fsync(staging)
        for suffix in _SIDECARS:  # an unpublished file's leftovers must never meet the new file
            Path(str(destination) + suffix).unlink(missing_ok=True)
        _atomic_replace(staging, destination)
        if root is not None:
            _point_to(root, generation, destination.name)
    except Exception as error:
        _remove(staging)
        logger.exception("identity_activation_failed")
        raise ActivationError(500, FAILED) from error
    return {"activated": True, "backup": bundle.name, "seconds": round(time.perf_counter() - started, 2), **report}
