"""«Αντικατάσταση αρχείου»: a track's file gives way to another file of the same track (the full version of a
preview, a better copy) and the user's work moves to the new one. Records only: no audio file is changed.

`preview` says what would move and where the old audio sits inside the new (services/audio_offset.py). `replace`
takes one verified backup, moves the user's timed work (cues, the hand downbeat, drop answers, saved transition
points) by that offset, drops the old row's analysis (it was measured on other audio) and hands the rest to
`scanner.merge_tracks`, which re-points every reference, drops the old row and writes its audit row. The new row
keeps its own tags, quality and analysis. Unlike services/relink.py the old file may still be there, the two may
differ in length and the new row may hold work of its own: its one-per-track records (a profile, a hand downbeat)
win over the old row's, and the preview says so.

The old file is not touched. Left in a music folder, it comes back with the next scan as a new track.
"""
from __future__ import annotations

import math
from functools import lru_cache

from sqlalchemy import text
from sqlmodel import Session

from ..models import Track
from . import audio_offset, audit, backup, scanner
from .library_paths import resolve_source_path

REASON = "replaced by another file"
# What the dialog counts, by the user's own words for it. The tables are relink._TASTE's (a test compares them).
MOVES = (("profile", "track_dj_profile", "track_id"), ("tags", "track_tags", "track_id"),
         ("cues", "track_cues", "track_id"), ("downbeat", "track_downbeats", "track_id"),
         ("drops", "drop_verdicts", "track_id"), ("sets", "set_tracks", "track_id"),
         ("lists", "playlist_tracks", "track_id"), ("transitions", "set_transitions", "from_track_id"),
         ("transitions", "set_transitions", "to_track_id"), ("pair_notes", "track_pair_notes", "from_track_id"),
         ("pair_notes", "track_pair_notes", "to_track_id"), ("plays", "play_events", "track_id"))
_ONE_PER_TRACK = (("profile", "track_dj_profile"), ("downbeat", "track_downbeats"))
# Measured on the old file's audio: never carried to another file.
_ANALYSIS = ("fingerprints", "track_beatgrids", "track_structures", "track_sounds")
# The only columns of the old row that fill the new row's empty ones. The play counts and a BPM typed by hand are
# carried by merge_tracks itself; every other column describes a file.
_CARRIED = {"key_manual"}

SAME_TRACK = "Διάλεξε δύο διαφορετικά κομμάτια."
NOT_FOUND = "Το κομμάτι δεν βρέθηκε. Ίσως αφαιρέθηκε στο μεταξύ."
NEW_MISSING = "Το νέο αρχείο λείπει από τον δίσκο. Δεν άλλαξε τίποτα."
ON_DECK = "Το παλιό κομμάτι είναι φορτωμένο σε deck. Βγάλε το από το deck και δοκίμασε ξανά· δεν άλλαξε τίποτα."


class ReplaceError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status
        self.message = message


def _pair(session: Session, old_id: int, new_id: int) -> tuple[Track, Track]:
    if old_id == new_id:
        raise ReplaceError(422, SAME_TRACK)
    old, new = session.get(Track, old_id), session.get(Track, new_id)
    if old is None or new is None:
        raise ReplaceError(404, NOT_FOUND)
    if new.missing:
        raise ReplaceError(409, NEW_MISSING)
    return old, new


def _describe(track: Track) -> dict:
    return {"track_id": track.id, "artist": track.artist, "title": track.title, "duration": track.duration,
            "extension": track.extension, "absolute_path": track.absolute_path, "missing": bool(track.missing)}


def _count(session: Session, table: str, column: str, track_id: int) -> int:
    return session.execute(text(f'SELECT COUNT(*) FROM "{table}" WHERE "{column}" = :id'), {"id": track_id}).scalar_one()


@lru_cache(maxsize=16)
def _measured(old_path: str, old_size: int, old_mtime: float, new_path: str, new_size: int, new_mtime: float) -> float | None:
    """One measurement per pair of files as they are now: the dialog asks, then the write uses the same answer."""
    return audio_offset.measure(old_path, new_path)


def offset(old: Track, new: Track) -> float | None:
    """Seconds to add to a time in the old file to reach the same moment in the new one; None when it cannot be
    measured (a file that is gone or will not decode, audio that does not line up)."""
    try:
        paths = [resolve_source_path(track.absolute_path) for track in (old, new)]
        stats = [path.stat() for path in paths]
    except OSError:
        return None
    return _measured(str(paths[0]), stats[0].st_size, stats[0].st_mtime, str(paths[1]), stats[1].st_size, stats[1].st_mtime)


def _move_timed(session: Session, old_id: int, by: float, duration: float | None, apply: bool) -> dict:
    """The old row's timed work `by` seconds later. What would land outside the new file is left out: a cue, a hand
    downbeat or a drop answer goes, a saved transition's point goes back to automatic. With `apply` the rows are
    written (the old row's own, before the merge re-points them). Returns the counts and the rows left out."""
    end = duration if duration and math.isfinite(duration) and duration > 0 else math.inf
    moved, left = 0, []

    def q(sql, **params):
        return session.execute(text(sql), params)

    def each(table, column, where, scale, drop):
        nonlocal moved
        for row_id, value in q(f'SELECT id, "{column}" FROM "{table}" WHERE {where} AND "{column}" IS NOT NULL', old=old_id).all():
            at = value / scale + by
            if 0 <= at < end:
                moved += 1
                if apply and by:
                    q(f'UPDATE "{table}" SET "{column}" = :v WHERE id = :id', v=round(at * scale) if scale != 1 else at, id=row_id)
                continue
            left.append({"table": table, "id": row_id, column: value})
            if apply:
                q(drop.format(table=table, column=column), id=row_id)

    gone = 'DELETE FROM "{table}" WHERE id = :id'
    unset = 'UPDATE "{table}" SET "{column}" = NULL, curve_points = NULL WHERE id = :id'
    each("track_cues", "position_ms", "track_id = :old", 1000, gone)
    each("track_downbeats", "downbeat_s", "track_id = :old", 1, gone)
    each("drop_verdicts", "start_s", "track_id = :old", 1, gone)
    each("set_transitions", "out_anchor_s", "from_track_id = :old", 1, unset)
    each("set_transitions", "in_anchor_s", "to_track_id = :old", 1, unset)
    return {"moved": moved, "left_out": left}


def preview(session: Session, old_id: int, new_id: int) -> dict:
    old, new = _pair(session, old_id, new_id)
    moves: dict[str, int] = {}
    for key, table, column in MOVES:
        moves[key] = moves.get(key, 0) + _count(session, table, column, old_id)
    moves["plays"] = max(moves["plays"], old.play_count or 0)
    by = offset(old, new)
    timed = _move_timed(session, old_id, by or 0.0, new.duration, apply=False)
    return {
        "old": _describe(old), "new": _describe(new), "moves": moves,
        "bpm_by_hand": (old.bpm_consensus_sources or "").startswith("manual:"),
        "key_by_hand": bool(old.key_manual) and not new.key_manual,
        # The new file's own record stays where both have one.
        "kept_own": [key for key, table in _ONE_PER_TRACK
                     if _count(session, table, "track_id", old_id) and _count(session, table, "track_id", new_id)],
        "offset_s": by, "timed": timed["moved"] + len(timed["left_out"]), "left_out": len(timed["left_out"]),
    }


def replace(session: Session, old_id: int, new_id: int, deck_track_ids: list[int] | None = None) -> dict:
    """Move the old track's work to the new one and drop the old row. The caller holds `worker.submission_lock`."""
    old, new = _pair(session, old_id, new_id)
    if old_id in set(deck_track_ids or []):
        raise ReplaceError(409, ON_DECK)
    by = offset(old, new)
    was_present = not old.missing
    try:
        bundle = backup.backup_before_write(session, "replace_file")   # ends the transaction; nothing written yet
    except backup.BackupRefused as error:
        raise ReplaceError(503, str(error)) from error

    def q(sql, **params):
        return session.execute(text(sql), params)

    try:
        _, new = _pair(session, old_id, new_id)
        groups = [row[0] for row in q("SELECT group_id FROM duplicate_group_tracks WHERE track_id = :old", old=old_id).all()]
        set_ids = [row[0] for row in q("SELECT DISTINCT set_id FROM set_tracks WHERE track_id = :old", old=old_id).all()]
        timed = _move_timed(session, old_id, by or 0.0, new.duration, apply=True)
        for table in _ANALYSIS:
            q(f'DELETE FROM "{table}" WHERE track_id = :old', old=old_id)
        columns = {row[1] for row in q("PRAGMA table_info(tracks)").all()}
        scanner.merge_tracks(session, [(old_id, new_id)], reason=REASON, keep_new=columns - _CARRIED)
        for group_id in groups:      # a group the merge left with one copy has its answer
            if q("SELECT COUNT(*) FROM duplicate_group_tracks WHERE group_id = :g", g=group_id).scalar_one() <= 1:
                q("UPDATE duplicate_groups SET status = 'resolved' WHERE id = :g", g=group_id)
                q("UPDATE duplicate_group_tracks SET role = 'master' WHERE group_id = :g", g=group_id)
        audit.log(session, "replace_file", "track", new_id, {"left_out": timed["left_out"]},
                  {"replaced": old_id, "offset_s": by, "moved_timed": timed["moved"], "backup": str(bundle)}, commit=False)
        session.commit()
    except BaseException:
        session.rollback()
        raise
    return {"old_id": old_id, "new_id": new_id, "offset_s": by, "moved_timed": timed["moved"],
            "left_out": len(timed["left_out"]), "set_ids": set_ids, "backup": str(bundle), "was_present": was_present,
            "warning": None}
