"""The lines of a track's card: where YouTube and Spotify have the track, by the last comparison.

Plan `.omc/plans/2026-12-22-connections-pull-and-compare.md` §2.4 and §7 "The card" (slice L6). The one live module that
the rest of the app reads: `provider_resolution.track_detail` alone calls it, for a route that both profiles serve, so
the profile is asked before the cache is. It starts no comparison and writes nothing, and what it gives goes to the
page only, never into `canonical`, which a review of the metadata writes down.
"""
from __future__ import annotations

import json
import logging
import sqlite3

from ...runtime_profile import RuntimeProfile, get_runtime_profile
from .. import library_stamp
from ..text_fold import fold_text
from . import live_run
from .live_shapes import SERVICES
from .live_store import LiveStore

logger = logging.getLogger(__name__)


def of(db: sqlite3.Connection, recording_id: str) -> dict:
    """`{"live": [{service, url, liked, lists, expires_at}]}`, a line for each service that has a file of this recording
    among its tracks with a ✓, or {} on the web runner and after any failure: the rest of the detail never waits for it.
    `db` is the identity library, open for reading."""
    live = live_run.current() if get_runtime_profile() is RuntimeProfile.DESKTOP_CORE else None
    if live is None:
        return {}
    try:
        store = live.store()
        return {"live": _lines(store, live_run.current_files(db, recording_id)) if store else []}
    except Exception as exc:  # noqa: BLE001 - its text may hold what must not be written
        logger.error("live card failed: %s", type(exc).__name__)
        if isinstance(exc, sqlite3.DatabaseError):
            live.after_database_error()
        return {}


def _lines(store: LiveStore, files: dict[str, dict]) -> list[dict]:
    then, now = json.loads(store.comparison()["stamp"] or "null"), library_stamp.identity_stamp()
    if not files or not then or not now or then[:2] != list(now[:2]):   # compared with another library file
        return []
    answers = store.answers(files)
    with store.reading() as cache:
        links = cache.execute("SELECT item_id, entity_id FROM links WHERE sure = 1 AND entity_id IN (SELECT value FROM json_each(?))",
                              (json.dumps(list(files)),)).fetchall()
        sure = {pair[0] for pair in map(tuple, links) if pair not in answers} | {item for (item, _), said in answers.items() if said == "same"}
        entries = cache.execute(
            "SELECT item_id, service, kind, music, list_id, list_name, url, leaves_at FROM visible_entries "
            "WHERE state = 'ok' AND item_id IN (SELECT value FROM json_each(?)) ORDER BY item_id", (json.dumps(list(sure)),)).fetchall()
    compared = {row["item_id"] for row in entries if row["kind"] != "likes" or row["music"] != 0}   # a Like that is no music is not
    lines = []
    for service in SERVICES:
        rows = [row for row in entries if row["service"] == service and row["item_id"] in compared]
        if rows:
            lists = {row["list_id"]: row["list_name"] for row in rows if row["kind"] != "likes"}
            lines.append({"service": service, "url": rows[0]["url"], "liked": any(row["kind"] == "likes" for row in rows),
                          "lists": sorted(lists.values(), key=lambda name: fold_text(name or "")),
                          "expires_at": min(row["leaves_at"] for row in rows)})
    return lines
