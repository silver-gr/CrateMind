"""Explicit Deno v1/v2 metadata reconciliation onto an already scanned catalog.

This adapter never creates audio tracks or rewrites paths. Complete state handoff
uses library_exchange; this retains the older metadata-only import contract.

The file's ratings replace the library's, so nothing is written before a verified
backup exists (backup.BackupRefused otherwise), and the import is a batch in
``audit_log`` in the shape of a bulk edit: a header (``bulk_edit.IMPORT``; its id is
the batch, its JSON holds the bundle's path and the counts) and one row per track and
per artist whose values changed, with only those values before and after.
``bulk_edit.undo_batch`` puts the tracks' ratings and tags back. The artists' profiles,
filled BPM and key, and new sets, notes and plays are left to the backup.
"""
from __future__ import annotations

import json
import math
from collections import defaultdict
from datetime import UTC, datetime

from sqlalchemy import func, true
from sqlmodel import Session, select

from .. import models as m
from ..db import reindex_track
from ..schemas import SetTransitionIn
from . import audit, bulk_edit
from . import facets as facet_service
from .backup import backup_before_write
from .set_transitions import anchor_error, curve_points_error
from .sql_ids import ids_in
from .text_fold import fold_text

ANALYSIS_FIELDS = ("bpm", "key_text", "bpm_analyzed", "bpm_analyzed_raw", "bpm_analyzed_confidence",
                   "bpm_analyzed_method", "key_analyzed", "key_analyzed_confidence", "analyzed_at", "analysis_error")
_TRACK_FIELDS = (*ANALYSIS_FIELDS, "bpm_consensus", "bpm_consensus_sources", "play_count", "last_played_at")
_ROW_ONLY = {"id", "track_id", "created_at", "updated_at"}  # says nothing about the user's work


def _model_values(model, row, **overrides):
    fields = model.model_fields
    values = {key: value for key, value in row.items() if key in fields}
    values.update(overrides)
    result = model.model_validate(values)
    # Older SQLite/Deno exports serialized UTC timestamps without an offset.
    for key in fields:
        value = getattr(result, key)
        if isinstance(value, datetime) and value.tzinfo is None:
            setattr(result, key, value.replace(tzinfo=UTC))
    return result


def _values(session: Session, track_ids: list[int]) -> dict[tuple[str, int], dict]:
    """What the import may write over, as stored now: {("track" | "artist_profile", id): values}."""
    session.flush()
    out: dict[tuple[str, int], dict] = {}
    columns = [getattr(m.Track, name) for name in _TRACK_FIELDS]
    for track_id, *row in session.execute(select(m.Track.id, *columns).where(ids_in(m.Track.id, track_ids))).all():
        out["track", track_id] = {**dict(zip(_TRACK_FIELDS, row)), "tags": set()}
    for model, key, kind, scope in ((m.TrackDJProfile, "track_id", "track", ids_in(m.TrackDJProfile.track_id, track_ids)),
                                    (m.ArtistProfile, "id", "artist_profile", true())):
        names = [name for name in model.model_fields if name not in _ROW_ONLY]
        for row_id, *row in session.execute(
                select(getattr(model, key), *(getattr(model, name) for name in names)).where(scope)).all():
            out.setdefault((kind, row_id), {}).update(zip(names, row))
    for track_id, tag_id in session.execute(
            select(m.TrackTag.track_id, m.TrackTag.tag_id).where(ids_in(m.TrackTag.track_id, track_ids))).all():
        out["track", track_id]["tags"].add(tag_id)
    return out


def _log_batch(session: Session, old: dict, new: dict, bundle, counts: dict) -> int:
    """The import's audit rows, in its own transaction. Returns the batch id."""
    header = m.AuditLog(action=bulk_edit.IMPORT, entity_type=bulk_edit.ENTITY)
    session.add(header)
    session.flush()
    for (kind, row_id), values in new.items():
        was = old.get((kind, row_id), {})
        # A row the import created has no value before it: only what it says now is written.
        changed = [name for name in values if name != "tags" and values[name] != was.get(name)]
        before, after = {name: was[name] for name in changed if name in was}, {name: values[name] for name in changed}
        tags, had = values.get("tags", set()), was.get("tags", set())
        if had - tags:
            before["tags_removed"] = sorted(had - tags)
        if tags - had:
            after["tags_added"] = sorted(tags - had)
        if before or after:
            audit.log(session, bulk_edit.ROW, kind, row_id, before, after, commit=False)
    session.flush()
    # The write lock is held since the first change: every audit id up to here is this import's.
    last = session.execute(select(func.max(m.AuditLog.id))).scalar_one()
    header.after_json = json.dumps({"last": last, "count": last - header.id, "backup": str(bundle), "imported": counts},
                                   ensure_ascii=False)
    session.add(header)
    return header.id


def import_metadata(session: Session, payload: dict) -> dict:
    if not isinstance(payload, dict) or payload.get("version") not in {1, 2} or not isinstance(payload.get("tracks"), list):
        raise ValueError("Απαιτείται metadata backup έκδοσης 1 ή 2 με λίστα κομματιών.")
    families = {"tracks", "profiles", "tags", "track_tags", "artist_profiles", "sets", "set_tracks", "set_transitions", "pair_notes", "play_events",
                "facets"}
    for name in families:
        if not isinstance(payload.get(name, []), list) or any(not isinstance(r, dict) for r in payload.get(name, [])):
            raise ValueError(f"Μη έγκυρη λίστα {name}.")
    bundle = backup_before_write(session, "metadata_import")
    current = session.exec(select(m.Track)).all()
    by_path = {track.absolute_path: track for track in current}
    hashes = {key: defaultdict(list) for key in ("full_hash", "quick_hash")}
    for track in current:
        for key in hashes:
            if getattr(track, key):
                hashes[key][getattr(track, key)].append(track)
    matched, unmatched, ambiguous = {}, [], []
    for row in payload["tracks"]:
        if not isinstance(row.get("id"), int) or row["id"] in matched:
            raise ValueError("Μη έγκυρα ή διπλά αναγνωριστικά κομματιών στο backup.")
        track = by_path.get(row.get("absolute_path"))
        is_ambiguous = False
        if track is None:
            for key in hashes:
                candidates = hashes[key].get(row.get(key), [])
                if len(candidates) == 1:
                    track = candidates[0]
                    break
                is_ambiguous |= len(candidates) > 1
        if track is None:
            (ambiguous if is_ambiguous else unmatched).append(row["id"])
        else:
            matched[row["id"]] = track
    counts = {key: 0 for key in ("analysis_tracks", "profiles", "tags", "track_tags", "artist_profiles", "sets", "set_tracks", "set_transitions",
                                 "skipped_set_transitions", "pair_notes", "play_events",
                                 "skipped_facets", "skipped_facet_links", "replaced_facet_values")}
    conflicts = []
    track_ids = [track.id for track in matched.values()]
    old = _values(session, track_ids)
    for row in payload["tracks"]:
        track = matched.get(row["id"])
        if track is None:
            continue
        touched = False
        for field in ANALYSIS_FIELDS:
            if row.get(field) is not None and getattr(track, field) is None:
                value = _model_values(m.Track, {"absolute_path": track.absolute_path, field: row[field]})
                setattr(track, field, getattr(value, field))
                touched = True
        bpm = row.get("bpm_consensus")
        source = row.get("bpm_consensus_sources")
        incoming_manual = isinstance(source, str) and source.startswith("manual:")
        local_manual = (track.bpm_consensus_sources or "").startswith("manual:")
        if isinstance(bpm, (int, float)) and math.isfinite(bpm) and bpm > 0:
            if track.bpm_consensus is None or (incoming_manual and not local_manual):
                track.bpm_consensus, track.bpm_consensus_sources = bpm, source
                touched = True
            elif incoming_manual and local_manual and bpm != track.bpm_consensus:
                conflicts.append({"track_id": track.id, "field": "bpm_consensus", "resolution": "kept_local"})
        if track.bpm_analyzed is not None or track.key_analyzed is not None:
            track.analysis_error = None
        session.add(track)
        counts["analysis_tracks"] += int(touched)
    for row in payload.get("profiles", []):
        track = matched.get(row.get("track_id"))
        if track is not None:
            session.merge(_model_values(m.TrackDJProfile, row, track_id=track.id))
            counts["profiles"] += 1
    # Vocabularies and their values go through the facets service, so the
    # single-value rule holds; what it refuses is skipped and counted.
    skipped_keys = set()
    for row in payload.get("facets", []):
        key = row.get("key")
        if not isinstance(key, str) or facet_service.get_by_key(session, key) is not None:
            continue
        try:
            facet = facet_service.create_facet(session, row.get("label") or key, bool(row.get("multi", True)),
                                               key=key, commit=False)
        except facet_service.FacetError:
            skipped_keys.add(key)
            counts["skipped_facets"] += 1
            continue
        if isinstance(row.get("sort_order"), int):
            facet.sort_order = row["sort_order"]
            session.add(facet)
    tag_map, value_map, skipped_tags = {}, {}, set()
    for row in payload.get("tags", []):
        name = row.get("name") or ""
        key, sep, value = name.partition(":")
        if sep and key in skipped_keys:
            skipped_tags.add(row["id"])
            continue
        facet = facet_service.get_by_key(session, key) if sep else None
        if facet is not None:
            existing = facet_service.value_ids(session, facet, fold_text(value.strip()))
            try:
                value_map[row["id"]] = existing[0] if existing else \
                    facet_service.add_value(session, facet.id, value, commit=False).id
            except facet_service.FacetError:
                skipped_tags.add(row["id"])
                continue
            counts["tags"] += int(not existing)
            continue
        tag = session.exec(select(m.Tag).where(m.Tag.name == row.get("name"))).first()
        if tag is None:
            tag = _model_values(m.Tag, row, id=None)
            session.add(tag)
            session.flush()
            counts["tags"] += 1
        tag_map[row["id"]] = tag.id
    for row in payload.get("track_tags", []):
        track = matched.get(row.get("track_id"))
        if track is None:
            continue
        if row.get("tag_id") in skipped_tags:
            counts["skipped_facet_links"] += 1
            continue
        value_id = value_map.get(row.get("tag_id"))
        if value_id is not None:  # one link at a time: a later single value replaces an earlier one
            diff = facet_service.apply_tag_changes(session, track.id, [value_id], [], commit=False, reindex=False)
            counts["track_tags"] += len(diff.added)
            counts["replaced_facet_values"] += len(diff.replaced)
            continue
        tag = tag_map.get(row.get("tag_id"))
        if tag is not None and session.get(m.TrackTag, (track.id, tag)) is None:
            session.add(_model_values(m.TrackTag, row, track_id=track.id, tag_id=tag))
            counts["track_tags"] += 1
    for row in payload.get("artist_profiles", []):
        existing = session.exec(select(m.ArtistProfile).where(m.ArtistProfile.normalized_name == row.get("normalized_name"))).first()
        session.merge(_model_values(m.ArtistProfile, row, id=existing.id if existing else None))
        counts["artist_profiles"] += 1
    set_map = {}
    for row in payload.get("sets", []):
        if session.exec(select(m.DJSet).where(m.DJSet.title == row.get("title"))).first():
            conflicts.append({"set_id": row.get("id"), "field": "title", "resolution": "kept_local"})
            continue
        dj_set = _model_values(m.DJSet, row, id=None)
        session.add(dj_set)
        session.flush()
        set_map[row["id"]] = dj_set.id
        counts["sets"] += 1
        for link in payload.get("set_tracks", []):
            track = matched.get(link.get("track_id"))
            if link.get("set_id") == row["id"] and track is not None:
                session.add(_model_values(m.SetTrack, link, id=None, set_id=dj_set.id, track_id=track.id))
                counts["set_tracks"] += 1
    # Transitions only for sets this import created; both tracks are remapped,
    # and rows with an unmatched track or invalid values are skipped and counted.
    for row in payload.get("set_transitions", []):
        set_id = set_map.get(row.get("set_id"))
        if set_id is None:
            continue
        left, right = matched.get(row.get("from_track_id")), matched.get(row.get("to_track_id"))
        try:
            if left is None or right is None:
                raise ValueError("unmatched track")
            valid = SetTransitionIn.model_validate({**row, "from_track_id": left.id, "to_track_id": right.id})
            if anchor_error(valid.out_anchor_s, left.duration) or anchor_error(valid.in_anchor_s, right.duration):
                raise ValueError("anchor out of range")
            if problem := curve_points_error(valid.curve_points, valid.preset, valid.out_anchor_s, valid.in_anchor_s):
                raise ValueError(problem)
        except ValueError:
            counts["skipped_set_transitions"] += 1
            continue
        if session.exec(select(m.SetTransition).where(
                m.SetTransition.set_id == set_id, m.SetTransition.from_track_id == left.id,
                m.SetTransition.to_track_id == right.id)).first() is None:
            session.add(_model_values(m.SetTransition, {**row, **valid.model_dump()}, id=None, set_id=set_id,
                                      curve_points=valid.curve_points or None))
            counts["set_transitions"] += 1
    for row in payload.get("pair_notes", []):
        left, right = matched.get(row.get("from_track_id")), matched.get(row.get("to_track_id"))
        if left is None or right is None:
            continue
        query = select(m.TrackPairNote).where(m.TrackPairNote.from_track_id == left.id, m.TrackPairNote.to_track_id == right.id)
        for field in ("rating", "transition_type", "notes"):
            query = query.where(getattr(m.TrackPairNote, field) == row.get(field))
        if session.exec(query).first() is None:
            session.add(_model_values(m.TrackPairNote, row, id=None, from_track_id=left.id, to_track_id=right.id))
            counts["pair_notes"] += 1
    played = set()
    for row in payload.get("play_events", []):
        track = matched.get(row.get("track_id"))
        if track is None:
            continue
        event = _model_values(m.PlayEvent, row, id=None, track_id=track.id, set_id=set_map.get(row.get("set_id")))
        if session.exec(select(m.PlayEvent).where(m.PlayEvent.track_id == track.id, m.PlayEvent.played_at == event.played_at)).first() is None:
            session.add(event)
            counts["play_events"] += 1
        played.add(track.id)
    session.flush()
    for track in matched.values():
        if track.id in played:
            events = session.exec(select(m.PlayEvent).where(m.PlayEvent.track_id == track.id)).all()
            track.play_count = len(events)
            track.last_played_at = max((event.played_at for event in events), default=None)
            session.add(track)
        reindex_track(session, track.id, commit=False)
    batch_id = _log_batch(session, old, _values(session, track_ids), bundle, counts)
    session.commit()
    from .identity_sync import sync_session
    sync_session(session, track_ids)
    return {**counts, "batch_id": batch_id, "matched_tracks": len(matched), "skipped_tracks": len(unmatched) + len(ambiguous),
            "unmatched_track_ids": unmatched, "ambiguous_track_ids": ambiguous, "conflicts": conflicts}
