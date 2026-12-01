"""Optional conversions from retired profile fields (stage 4 of the taste profile).

Three copies the DJ starts himself, one at a time, from Settings › «Metadata» ›
«Παλιά πεδία». Nothing here runs by itself: the routes in
``api/taste_conversions.py`` are the only callers (no launch, scan, job or
profile-read path).

- ``intensity_energy``: an integer «Ένταση» 1-10 becomes the «Ενέργεια» of a track
  whose energy IS NULL (a stored 0 is a rating and stays). The number is copied
  as it is, never rounded to a band.
- ``break_character``: the «Διάλειμμα» words in ``BREAK_WORDS`` become one value of
  the vocabulary ``character`` on a track that holds no value of it, and only a
  value that already exists there. "no break" and "short break" are lengths.
- ``bridge_role``: a ``bridge`` part of ``transition_role`` becomes
  ``set_role = "bridge"`` on a track with no role.

Every one writes only where the target is empty and never touches its source.
A run is counted first (``dry_run``) and writes only the count the DJ confirmed
(``expected``), after a deep-verified bundle from the app's own backup code, in
one ``BEGIN IMMEDIATE`` transaction. The batch is recorded in ``audit_log`` (no
table of its own): a header row whose id is the batch, and one row per track
with before/after and the batch id. An undo restores the recorded before value
only where the target still holds what the conversion wrote, and a
``taste_conversion_undo`` header marks the batch. A track a batch (not undone)
wrote is never taken again, so the DJ's later edits win.
"""
from __future__ import annotations

import json
import sqlite3
from dataclasses import dataclass, field
from datetime import UTC
from pathlib import Path

from sqlalchemy import func, text
from sqlalchemy.exc import OperationalError
from sqlmodel import Session, select

from .. import db as dbmod
from ..models import AuditLog, Track, TrackDJProfile, TrackTag
from ..schemas import ProfileUpdate
from . import audit, facets, taste_profile
from .backup import create_backup, verify_backup
from .text_fold import fold_text

KINDS = ("intensity_energy", "break_character", "bridge_role")
# The profile field a kind writes; None is the vocabulary.
FIELD = {"intensity_energy": "energy", "break_character": None, "bridge_role": "set_role"}
# Stored «Διάλειμμα» word -> the «Χαρακτήρας» value. Every target is in facet_presets.DJ_PRESET.
BREAK_WORDS = {
    "long melodic break": "μελωδικό break",
    "cinematic": "κινηματογραφικό break",
    "fakeout": "fakeout",
}
VOCABULARY_KEY = "character"

ACTION = "taste_conversion"
UNDO_ACTION = "taste_conversion_undo"
ENTITY = "taste_conversion"

NO_VOCABULARY = "Λείπει το λεξιλόγιο «Χαρακτήρας». Φόρτωσέ το από τα «Λεξιλόγια» και μέτρησε ξανά."
BUSY = "Η βιβλιοθήκη είναι απασχολημένη. Δεν γράφτηκε τίποτα· δοκίμασε ξανά σε λίγο."


class ConversionError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status
        self.message = message


@dataclass
class Plan:
    kind: str
    items: list[tuple[int, object]] = field(default_factory=list)  # (track id, energy number | tag id | "bridge")
    blocked: str | None = None
    parts: list[dict] = field(default_factory=list)
    vocabulary_label: str | None = None
    source_count: int = 0

    def as_dict(self) -> dict:
        return {
            "kind": self.kind, "count": len(self.items), "blocked": self.blocked,
            "vocabulary_label": self.vocabulary_label, "source_count": self.source_count, "parts": self.parts,
        }


def _tracks_text(n: int) -> str:
    return facets.count_text(n, "κομμάτι", "κομμάτια")


def _changed(count: int) -> ConversionError:
    return ConversionError(
        409, f"Από τη μέτρηση άλλαξαν τα κομμάτια (τώρα {_tracks_text(count)}). Δεν γράφτηκε τίποτα· δες τον νέο αριθμό.",
    )


# --- the batch record (audit_log) ---------------------------------------------

def _loads(raw: str | None) -> dict:
    return json.loads(raw) if raw else {}


def _undone_ids(session: Session) -> set[int]:
    return set(session.exec(
        select(AuditLog.entity_id).where(AuditLog.action == UNDO_ACTION, AuditLog.entity_type == ENTITY)
    ).all())


def _open_batches(session: Session) -> list[AuditLog]:
    """Batch headers that were not undone, newest first."""
    undone = _undone_ids(session)
    rows = session.exec(
        select(AuditLog).where(AuditLog.action == ACTION, AuditLog.entity_type == ENTITY).order_by(AuditLog.id.desc())
    ).all()
    return [row for row in rows if row.id not in undone]


def _batch_rows(session: Session, batch_id: int) -> list[AuditLog]:
    return list(session.exec(
        select(AuditLog).where(
            AuditLog.action == ACTION, AuditLog.entity_type == "track",
            func.json_extract(AuditLog.after_json, "$.batch") == batch_id,
        ).order_by(AuditLog.id)
    ).all())


def _converted_ids(session: Session, kind: str) -> set[int]:
    """Tracks a batch of this kind wrote and that batch still stands."""
    ids: set[int] = set()
    for header in _open_batches(session):
        if _loads(header.after_json).get("kind") == kind:
            ids.update(row.entity_id for row in _batch_rows(session, header.id))
    return ids


# --- what each conversion would write -----------------------------------------

def _plan_intensity(session: Session) -> Plan:
    taken = _converted_ids(session, "intensity_energy")
    rows = session.execute(text(
        "SELECT p.track_id, p.intensity FROM track_dj_profile p JOIN tracks t ON t.id = p.track_id "
        "WHERE p.energy IS NULL AND typeof(p.intensity) = 'integer' AND p.intensity BETWEEN 1 AND 10 "
        "ORDER BY p.track_id"
    )).all()
    return Plan("intensity_energy", [(track_id, int(value)) for track_id, value in rows if track_id not in taken])


def _plan_break(session: Session) -> Plan:
    plan_ = Plan("break_character")
    facet = facets.get_by_key(session, VOCABULARY_KEY)
    taken = _converted_ids(session, "break_character")
    prefix = f"{VOCABULARY_KEY}:"
    rows = session.execute(text(
        "SELECT p.track_id, p.breakdown_profile, EXISTS ("
        "  SELECT 1 FROM track_tags tt JOIN tags g ON g.id = tt.tag_id "
        "  WHERE tt.track_id = p.track_id AND g.category = :key AND substr(g.name, 1, :n) = :prefix"
        ") FROM track_dj_profile p JOIN tracks t ON t.id = p.track_id "
        "WHERE p.breakdown_profile IS NOT NULL ORDER BY p.track_id"
    ), {"key": VOCABULARY_KEY, "n": len(prefix), "prefix": prefix}).all()
    by_word: dict[str, list[int]] = {word: [] for word in BREAK_WORDS}
    for track_id, stored, held in rows:
        word = (stored or "").strip().lower()
        if word not in BREAK_WORDS:
            continue
        plan_.source_count += 1
        if not held and track_id not in taken:
            by_word[word].append(track_id)
    if facet is None:
        plan_.blocked = "no_vocabulary"
    else:
        plan_.vocabulary_label = facet.label
    for word, target in BREAK_WORDS.items():
        value_ids = facets.value_ids(session, facet, fold_text(target)) if facet is not None else []
        missing = facet is not None and not value_ids
        plan_.parts.append({
            "source": word, "target": target, "missing": missing,
            "count": 0 if facet is None else len(by_word[word]),
        })
        if value_ids:
            plan_.items.extend((track_id, value_ids[0]) for track_id in by_word[word])
    plan_.items.sort()
    return plan_


def _plan_bridge(session: Session) -> Plan:
    taken = _converted_ids(session, "bridge_role")
    rows = session.execute(text(
        "SELECT p.track_id, p.transition_role, p.set_role FROM track_dj_profile p "
        "JOIN tracks t ON t.id = p.track_id WHERE p.transition_role IS NOT NULL ORDER BY p.track_id"
    )).all()
    items = []
    for track_id, transition_role, set_role in rows:
        if track_id in taken or not isinstance(transition_role, str):
            continue
        if set_role is not None and not isinstance(set_role, str):
            continue
        if "bridge" not in [part.lower() for part in taste_profile.role_parts(transition_role)]:
            continue
        if taste_profile.role_parts(set_role):
            continue  # any role already stored is a value
        items.append((track_id, "bridge"))
    return Plan("bridge_role", items)


_PLANNERS = {"intensity_energy": _plan_intensity, "break_character": _plan_break, "bridge_role": _plan_bridge}


def plan(session: Session, kind: str) -> Plan:
    """What a run would write now. Reads only."""
    if kind not in _PLANNERS:
        raise ConversionError(404, "Άγνωστη μετατροπή.")
    return _PLANNERS[kind](session)


# --- backup and the write lock ------------------------------------------------

def _backup(session: Session) -> Path:
    """A deep-verified bundle of the library as it is now, in the launch backups' folder."""
    from ..config import get_settings
    from .canonical_library import catalog_session_matches

    settings = get_settings()
    if not catalog_session_matches(session):
        raise ConversionError(409, "Η μετατροπή γράφει μόνο στη βιβλιοθήκη που είναι ανοιχτή.")
    try:
        bundle = create_backup(
            settings.db_file, settings.backup_path, keep=settings.backup_keep, reuse=True,
            migration_revision=dbmod.STARTUP_MIGRATION_REVISION, origin="conversion",
        )
        verify_backup(bundle)
    except (OSError, ValueError, sqlite3.Error) as error:
        if isinstance(error, OSError) and str(error).startswith("Insufficient free space"):
            message = "Δεν υπάρχει αρκετός ελεύθερος χώρος για αντίγραφο ασφαλείας. Δεν γράφτηκε τίποτα."
        elif isinstance(error, sqlite3.OperationalError) and "locked" in str(error):
            message = ("Η βιβλιοθήκη είναι απασχολημένη και το αντίγραφο ασφαλείας δεν έγινε. "
                       "Δεν γράφτηκε τίποτα· δοκίμασε ξανά σε λίγο.")
        else:
            message = "Το αντίγραφο ασφαλείας δεν έγινε ή δεν επαληθεύτηκε. Δεν γράφτηκε τίποτα."
        raise ConversionError(503, message) from error
    return Path(bundle)


def _begin(session: Session) -> None:
    """Reserve the writer before the plan is read again (the pattern of api/sets.py)."""
    try:
        session.connection().exec_driver_sql("BEGIN IMMEDIATE")
    except OperationalError as error:
        session.rollback()
        if "locked" in str(error):
            raise ConversionError(503, BUSY) from error
        raise


def _header(session: Session, action: str, entity_id: int | None, after: dict) -> AuditLog:
    row = AuditLog(action=action, entity_type=ENTITY, entity_id=entity_id, after_json=json.dumps(after, default=str))
    session.add(row)
    session.flush()
    return row


def _write_profile(session: Session, track_id: int, key: str, value) -> dict:
    from ..api.tracks import _apply_profile

    change = _apply_profile(session, track_id, ProfileUpdate(**{key: value}), bulk=True)
    if change is None:
        raise RuntimeError(f"profile write changed nothing for track {track_id}")
    return change


# --- run ----------------------------------------------------------------------

def run(session: Session, kind: str, *, dry_run: bool, expected: int | None = None) -> dict:
    plan_ = plan(session, kind)
    if plan_.blocked:
        raise ConversionError(409, NO_VOCABULARY)
    count = len(plan_.items)
    result = {
        "kind": kind, "dry_run": dry_run, "count": count, "parts": plan_.parts, "written": 0,
        "batch_id": None, "backup": None, "field": FIELD[kind], "changes": [],
    }
    if dry_run:
        return result
    if count != expected:
        raise _changed(count)
    if count == 0:
        return result  # nothing to write: no backup, no batch
    session.rollback()  # this request holds no connection while the backup copies
    bundle = _backup(session)
    try:
        _begin(session)
        plan_ = plan(session, kind)
        if plan_.blocked or len(plan_.items) != expected:
            raise _changed(len(plan_.items))
        header = _header(session, ACTION, None, {"kind": kind, "count": count, "backup": str(bundle)})
        changes = []
        for track_id, value in plan_.items:
            if kind == "break_character":
                diff = facets.apply_tag_changes(session, track_id, [value], [], commit=False, reindex=False)
                if diff.replaced or diff.removed or diff.added != [value]:
                    raise RuntimeError(f"vocabulary write was not a plain add for track {track_id}")
                dbmod.reindex_track(session, track_id, commit=False)
                before, after = {}, {"tags_added": [value]}
            else:
                change = _write_profile(session, track_id, FIELD[kind], value)
                before, after = change["before"], dict(change["after"])
            changes.append({"track_id": track_id, "value": value})  # for the vocabulary: the value's tag id
            audit.log(session, ACTION, "track", track_id, before, {**after, "batch": header.id}, commit=False)
        session.commit()
    except BaseException:
        session.rollback()
        raise
    return {**result, "parts": plan_.parts, "written": count, "batch_id": header.id, "backup": str(bundle),
            "changes": changes}


# --- undo ---------------------------------------------------------------------

def _undo_plan(session: Session, batch_id: int) -> tuple[list[tuple[int, str, object, object]], int]:
    """(track id, key, written, prior) for every value still as the batch wrote it, and how many are not.

    key is "energy", "set_role" or "tag" (written is then the tag id)."""
    clear, kept = [], 0
    for row in _batch_rows(session, batch_id):
        track_id, before, after = row.entity_id, _loads(row.before_json), _loads(row.after_json)
        present = session.get(Track, track_id) is not None
        prof = session.get(TrackDJProfile, track_id) if present else None
        if "energy" in after:
            current = prof.energy if prof is not None else None
            same = type(current) is int and current == after["energy"]
            item = (track_id, "energy", after["energy"], None)
        elif "set_role" in after:
            same = prof is not None and prof.set_role == after["set_role"]
            item = (track_id, "set_role", after["set_role"], before.get("set_role"))
        else:
            tag_id = after["tags_added"][0]
            same = present and session.get(TrackTag, (track_id, tag_id)) is not None
            item = (track_id, "tag", tag_id, None)
        if same:
            clear.append(item)
        else:
            kept += 1
    return clear, kept


def _open_header(session: Session, batch_id: int) -> AuditLog:
    header = session.get(AuditLog, batch_id)
    if header is None or header.action != ACTION or header.entity_type != ENTITY:
        raise ConversionError(404, "Η μετατροπή δεν βρέθηκε.")
    if batch_id in _undone_ids(session):
        raise ConversionError(409, "Αυτή η μετατροπή έχει ήδη αναιρεθεί.")
    return header


def undo(session: Session, batch_id: int, *, dry_run: bool, expected: int | None = None) -> dict:
    header = _open_header(session, batch_id)
    kind = _loads(header.after_json).get("kind")
    clear, kept = _undo_plan(session, batch_id)
    count = len(clear)
    result = {
        "batch_id": batch_id, "kind": kind, "dry_run": dry_run, "count": count, "kept": kept, "cleared": 0,
        "backup": None, "field": FIELD.get(kind), "changes": [],
    }
    if dry_run:
        return result
    if count != expected:
        raise _changed(count)
    session.rollback()
    bundle = _backup(session) if count else None  # an undo that clears nothing only marks the batch
    try:
        _begin(session)
        _open_header(session, batch_id)
        clear, kept = _undo_plan(session, batch_id)
        if len(clear) != expected:
            raise _changed(len(clear))
        _header(session, UNDO_ACTION, batch_id,
                {"kind": kind, "cleared": count, "kept": kept, "backup": str(bundle) if bundle else None})
        changes = []
        for track_id, key, written, prior in clear:
            if key == "tag":
                facets.apply_tag_changes(session, track_id, [], [written], commit=False, reindex=False)
                dbmod.reindex_track(session, track_id, commit=False)
                before, after = {"tags_removed": [written]}, {}
            else:
                change = _write_profile(session, track_id, key, prior)
                before, after = change["before"], dict(change["after"])
            changes.append({"track_id": track_id, "value": prior})  # for the vocabulary: None, the value is gone
            audit.log(session, UNDO_ACTION, "track", track_id, before, {**after, "batch": batch_id}, commit=False)
        session.commit()
    except BaseException:
        session.rollback()
        raise
    return {**result, "kept": kept, "cleared": count, "backup": str(bundle) if bundle else None, "changes": changes}


# --- overview -----------------------------------------------------------------

def overview(session: Session) -> dict:
    """Every conversion's count now, and the batches that can still be undone. Reads only."""
    batches = []
    for header in _open_batches(session):
        data = _loads(header.after_json)
        clear, kept = _undo_plan(session, header.id)
        created = header.created_at
        if created.tzinfo is None:
            created = created.replace(tzinfo=UTC)
        batches.append({
            "id": header.id, "kind": data.get("kind"), "created_at": created.astimezone(UTC).isoformat(),
            "count": data.get("count", 0), "undo_count": len(clear), "kept": kept,
        })
    return {"conversions": [plan(session, kind).as_dict() for kind in KINDS], "batches": batches}
