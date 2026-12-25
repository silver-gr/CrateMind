"""Bulk profile and tag edits in one transaction, audited per track as diffs.

Everything that can be refused is checked before the first write. The scope
is a list of track ids or a search query (resolved by subquery, never as a
bound id list); the request commits once and rolls back entirely on failure.

A write that changed something is a batch: one header row in ``audit_log``
(``HEADER``; its id is the batch, its JSON the last audit id of the batch), so
the per-track diff rows stay exactly as they were. ``undo_batch`` reads those
rows back and restores each recorded before value only where the track still
holds what the batch wrote; a value changed since stays. No table of its own.
"""
from __future__ import annotations

import json
from datetime import UTC, datetime

from sqlalchemy import func
from sqlalchemy.exc import OperationalError
from sqlmodel import Session, select

from .. import db as dbmod
from ..models import AuditLog, Tag, Track, TrackDJProfile, TrackTag
from ..schemas import BatchProfileUpdate, ProfileUpdate
from . import audit, facets, search
from .facets import FacetError, TagDiff
from .sql_ids import ids_in

ROW = "batch_update"            # one per changed track, with its before/after diff
HEADER = "bulk_edit"            # one per batch that changed something
IMPORT = "metadata_import"      # the header of a JSON import (legacy_import), whose track rows have this shape
UNDO = "bulk_edit_undo"         # the undo's header (entity_id = the batch) and its per-track rows
ENTITY = "bulk_edit"
# Rows that say a track record left the library; its id may since belong to another track.
GONE_ACTIONS = ("library_removal", "merge_moved_track")


def _scope_ids(session: Session, req: BatchProfileUpdate) -> list[int]:
    if req.query is not None:
        stmt = search._build_query(session, req.query).with_only_columns(Track.id).order_by(Track.id)
    else:
        stmt = select(Track.id).where(ids_in(Track.id, req.track_ids)).order_by(Track.id)
    return list(session.exec(stmt).all())


def run_batch(session: Session, req: BatchProfileUpdate) -> dict:
    from ..api.tracks import _apply_profile

    if bool(req.track_ids) == (req.query is not None):
        raise FacetError("invalid", "Δώσε είτε κομμάτια είτε αναζήτηση.")
    profile = req.profile.model_dump(exclude_unset=True) if req.profile is not None else {}
    tags_requested = bool(req.add_tag_ids or req.remove_tag_ids)
    if not profile and not tags_requested:
        raise FacetError("invalid", "Δεν ζητήθηκε καμία αλλαγή.")
    facets.validate_tag_ids(session, req.add_tag_ids, req.remove_tag_ids)

    ids = _scope_ids(session, req)
    replaced = 0
    if req.dry_run:
        for track_id in ids:
            if tags_requested:
                replaced += len(facets.plan_tag_changes(session, track_id, req.add_tag_ids, req.remove_tag_ids).replaced)
        return {"updated": 0, "matched": len(ids), "replaced": replaced, "dry_run": True}

    header: AuditLog | None = None
    changed = 0
    try:
        for track_id in ids:
            change = _apply_profile(session, track_id, req.profile, bulk=True) if profile else None
            diff = facets.apply_tag_changes(
                session, track_id, req.add_tag_ids, req.remove_tag_ids, commit=False, reindex=False,
            ) if tags_requested else TagDiff()
            replaced += len(diff.replaced)
            if change is None and not diff.changed:
                continue
            changed += 1
            before, after = dict(change["before"]) if change else {}, dict(change["after"]) if change else {}
            if diff.removed or diff.replaced:
                before["tags_removed"] = diff.removed + diff.replaced
            if diff.added:
                after["tags_added"] = diff.added
            if header is None:  # the first change opens the batch; an edit that changes nothing has none
                header = AuditLog(action=HEADER, entity_type=ENTITY)
                session.add(header)
                session.flush()
            dbmod.reindex_track(session, track_id, commit=False)
            audit.log(session, ROW, "track", track_id, before, after, commit=False)
        batch_id = None
        if header is not None:
            session.flush()
            # This transaction has held the write lock since the header: every audit id up to here is the batch's.
            last = session.execute(select(func.max(AuditLog.id))).scalar_one()
            header.after_json = json.dumps({"last": last, "count": last - header.id})
            session.add(header)
            batch_id = header.id
        session.commit()
    except Exception:
        session.rollback()
        raise
    # The scope's ids let the page announce the written profile to the decks without listing the tracks again
    # (frontend api.batchEdit); a query's tracks may no longer match it after the write. `changed` counts the
    # tracks the write changed (one audit row each), which the edit's toast names; `updated` stays the scope.
    return {"updated": len(ids), "matched": len(ids), "replaced": replaced, "dry_run": False, "track_ids": ids,
            "batch_id": batch_id, "changed": changed}


# --- undo ---------------------------------------------------------------------

PROFILE_KEYS = frozenset(ProfileUpdate.model_fields)


def _open_batch(session: Session, batch_id: int) -> tuple[AuditLog, int]:
    header = session.get(AuditLog, batch_id)
    if header is None or header.action not in (HEADER, IMPORT) or header.entity_type != ENTITY or not header.after_json:
        raise FacetError("not_found", "Η μαζική αλλαγή δεν βρέθηκε.")
    undone = session.exec(
        select(AuditLog.id).where(AuditLog.action == UNDO, AuditLog.entity_type == ENTITY, AuditLog.entity_id == batch_id)
    ).first()
    if undone is not None:
        raise FacetError("conflict", "Αυτή η μαζική αλλαγή έχει ήδη αναιρεθεί.")
    return header, json.loads(header.after_json)["last"]


class _TagRules:
    """Per tag id: whether it still exists and, for a value of a single-value vocabulary, its siblings."""

    def __init__(self, session: Session):
        self.session, self._seen = session, {}

    def siblings(self, tag_id: int) -> tuple[bool, frozenset[int]]:
        if tag_id not in self._seen:
            tag = self.session.get(Tag, tag_id)
            facet = facets._facet_of_tag(self.session, tag) if tag is not None else None
            single = facet is not None and not facet.multi
            others = frozenset(t.id for t in facets._values(self.session, facet)) - {tag_id} if single else frozenset()
            self._seen[tag_id] = (tag is not None, others)
        return self._seen[tag_id]


def _undo_tags(session: Session, rules: _TagRules, track_id: int, before: dict, after: dict) -> tuple[list[int], list[int], bool]:
    """(tag ids to link again, tag ids to unlink, whether something stays as it is now)."""
    added, dropped = after.get("tags_added") or [], before.get("tags_removed") or []
    if not added and not dropped:
        return [], [], False
    current = set(session.exec(select(TrackTag.tag_id).where(TrackTag.track_id == track_id)).all())
    unlink = [tag_id for tag_id in added if tag_id in current]
    kept = len(unlink) != len(added)
    held = current - set(unlink)
    link = []
    for tag_id in dropped:
        exists, siblings = rules.siblings(tag_id)
        written = siblings & set(added)  # the values that replaced this one in the batch
        if (
            not exists or tag_id in held
            or (written and not written & set(unlink))  # the replacing value was changed by hand since
            or siblings & held                          # another value of a single-value vocabulary is there now
        ):
            kept = True
            continue
        link.append(tag_id)
        held.add(tag_id)
    return link, unlink, kept


def undo_batch(session: Session, batch_id: int) -> dict:
    """Put back what one bulk edit changed, in one transaction.

    A profile field goes back to its recorded before value only where it still holds the value the batch wrote; a
    value the batch linked is unlinked where it is still linked, and one it unlinked is linked again where that
    changes nothing made since. A track whose record left the library since is never touched (ids are given out
    again). The stored values are restored as recorded, without the editors' word lists: they were the track's own.
    """
    session.rollback()
    try:
        session.connection().exec_driver_sql("BEGIN IMMEDIATE")
    except OperationalError as error:
        session.rollback()
        if "locked" in str(error):
            raise FacetError("busy", "Η συλλογή είναι απασχολημένη. Δεν άλλαξε τίποτα· δοκίμασε ξανά σε λίγο.") from error
        raise
    try:
        header, last = _open_batch(session, batch_id)
        rows = session.exec(
            select(AuditLog).where(
                AuditLog.id > header.id, AuditLog.id <= last, AuditLog.action == ROW, AuditLog.entity_type == "track",
            ).order_by(AuditLog.id)
        ).all()
        gone = set(session.exec(
            select(AuditLog.entity_id).where(
                AuditLog.id > last, AuditLog.entity_type == "track", AuditLog.action.in_(GONE_ACTIONS),
            )
        ).all())
        undo_header = AuditLog(action=UNDO, entity_type=ENTITY, entity_id=batch_id)
        session.add(undo_header)
        rules = _TagRules(session)
        changes, tag_track_ids, restored, kept = [], [], 0, 0
        for row in rows:
            track_id = row.entity_id
            before = json.loads(row.before_json) if row.before_json else {}
            after = json.loads(row.after_json) if row.after_json else {}
            if track_id in gone or session.get(Track, track_id) is None:
                kept += 1
                continue
            prof = session.get(TrackDJProfile, track_id)
            was, now, left = {}, {}, False
            for key, written in after.items():
                if key not in PROFILE_KEYS:
                    continue
                if prof is None or getattr(prof, key) != written:
                    left = True
                    continue
                # A field the batch set on a track without a profile row goes back to the row's own default.
                prior = before[key] if key in before else TrackDJProfile.model_fields[key].default
                was[key], now[key] = written, prior
            if now:
                for key, value in now.items():
                    setattr(prof, key, value)
                prof.updated_at = datetime.now(UTC)
                session.add(prof)
                session.flush()
                changes.append({"track_id": track_id, "patch": dict(now)})
            link, unlink, tags_left = _undo_tags(session, rules, track_id, before, after)
            if link or unlink:
                facets.apply_tag_changes(session, track_id, link, unlink, commit=False, reindex=False)
                tag_track_ids.append(track_id)
                if unlink:
                    was["tags_removed"] = unlink
                if link:
                    now["tags_added"] = link
            if left or tags_left:
                kept += 1
            if not now and not was:
                continue
            restored += 1
            dbmod.reindex_track(session, track_id, commit=False)
            audit.log(session, UNDO, "track", track_id, was, {**now, "batch": batch_id}, commit=False)
        undo_header.after_json = json.dumps({"restored": restored, "kept": kept})
        session.commit()
    except BaseException:
        session.rollback()
        raise
    return {"batch_id": batch_id, "restored": restored, "kept": kept, "changes": changes,
            "tag_track_ids": tag_track_ids}
