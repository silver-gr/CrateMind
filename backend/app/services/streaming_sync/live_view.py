"""What the live routes answer: the state of each connection, the table of lists, the rows of one.

Plan `.omc/plans/2026-12-22-connections-pull-and-compare.md` §2, §6 "A stale answer" and §7 (slice L4). It reads the
cache through its two views alone, asks today's catalogue whether a matched file is still a current one, and applies
his answers; it writes nothing. A comparison made with another library is not shown: its numbers are None, never 0.
Times are UTC seconds and codes are those of live_shapes; the page has the words.
"""
from __future__ import annotations

import sqlite3
from collections.abc import Callable
from typing import NamedTuple

from .. import library_stamp, metadata_display
from ..dataset_access import DatasetBusyError
from ..text_fold import fold_text
from . import live_run
from .live_run import READERS, Live, Refusal, Run
from .live_shapes import COUNTS, ENTRY_STATES, SERVICES, STATES
from .live_store import LiveStore

PAGE = 100
FILTERS = tuple(COUNTS)[:4]            # total, have, maybe, not_found
GROUPS = FILTERS[1:]                   # they never overlap and add up to `total`
_LIST = ("id", "service", "kind", "name", "url", "state", "read_at")
_ENTRY = "entry_id, item_id, state, kind, music, title, artist, uploader, duration_ms, url"


# --- The connections --------------------------------------------------------------------------------------------------

def _state(row: dict | None, run: Run | None, now: int) -> tuple[str, str, int | None]:
    """(a key of STATES, its reason, until when a pause lasts): the first that applies, in the order of STATES."""
    if row and row["state"] == "disconnecting":
        return "disconnecting", "not_removed" if row["reason"] == "not_removed" else "working", None
    if row is None or row["state"] == "pending":   # a sign-in in its last step, or one that a crash cut
        return "not_connected", "", None
    if run and run.service == row["service"]:
        return "running", run.phase, None
    if row["reason"]:   # it stays with a connection that is signed out or set up wrong, and with a store that was not there
        return "needs_attention", row["reason"], None
    if row["sign_in_ends_at"] and row["sign_in_ends_at"] <= now:   # over, though no request has met it yet
        return "needs_attention", "signed_out", None
    result = row["last_result"]
    if not result:
        return "ready", "never", None
    if result in STATES["ready"].reasons:
        return "ready", result, None
    if result in ("quota", "slow_down") and (row["paused_until"] or 0) > now:
        return "paused", result, row["paused_until"]
    # A pause that has passed, and a pull whose connection was replaced under it (`running`), have only stopped.
    return "paused", result if result in ("offline", "down", "unknown") else "stopped", None


def status(live: Live) -> dict:
    store, run = live.store(), live.running()
    rows, now = store.connections() if store else {}, store.now() if store else 0
    services, wakes = [], [store.next_expiry()] if store else []
    for service in SERVICES:
        if service not in READERS:
            continue
        row = rows.get(service)
        state, reason, until = _state(row, run, now)
        shown = row if row and state not in ("disconnecting", "not_connected") else {}
        ends = shown.get("sign_in_ends_at")
        wakes += [until, ends if ends and ends > now else None]
        services.append({
            "service": service, "state": state, "reason": reason, "until": until, "client_id": shown.get("client_id"),
            "has_secret": bool(shown) and live.signins.has_secret(service), "account_name": shown.get("account_name"),
            "sign_in_ends_at": shown.get("sign_in_ends_at"),
            "want": {"likes": bool(shown.get("want_likes")), "lists": bool(shown.get("want_lists"))},
            "last_pull_at": shown.get("last_pull_at"), "lists_done": shown.get("lists_done"), "lists_total": shown.get("lists_total")})
    compare = live.look(store)[0] if store else "ready" if library_stamp.identity_stamp() else "no_library"
    return {"services": services, "run": run.view() if run else None, "compare": compare,
            "next_wake": min(filter(None, wakes), default=None)}


# --- The comparison as it may be shown --------------------------------------------------------------------------------

class Match(NamedTuple):
    group: str                         # have, maybe
    why: str
    entity_id: str
    answered: bool                     # by his own «Ναι» here, which «Αναίρεση» takes back


class Shown(NamedTuple):
    compare: str
    match: Callable[[int], Match | None] | None      # by item id; None when there is no comparison for this library
    files: dict[str, dict]


def _shown(live: Live, store: LiveStore) -> Shown:
    """The links of the last comparison, but for a file that is no longer a current one, and with his answers on top:
    the links are of the comparison, the answers and the files of this moment."""
    compare, same_library = live.look(store)
    if not same_library:
        return Shown(compare, None, {})
    try:
        with live_run.library() as db:
            files = live_run.current_files(db)
    except (DatasetBusyError, sqlite3.Error):   # an activation or a restore has it: as before the first comparison
        return Shown("running", None, {})
    with store.reading() as db:
        links = {row["item_id"]: dict(row) for row in db.execute("SELECT item_id, entity_id, sure, why FROM links")}
    answers = store.answers(files)
    same = {}
    for (item, entity), decision in sorted(answers.items()):
        if decision == "same":
            same.setdefault(item, entity)

    def match(item: int) -> Match | None:
        link = links.get(item)
        if link and answers.get((item, link["entity_id"])) == "same":
            return Match("have", "confirmed", link["entity_id"], True)
        if item in same:
            return Match("have", "confirmed", same[item], True)
        if link is None or link["entity_id"] not in files or (item, link["entity_id"]) in answers:
            return None
        return Match("have" if link["sure"] else "maybe", link["why"], link["entity_id"], False)
    return Shown(compare, match, files)


def _counts(shown: Shown) -> dict[str, int | None]:
    return {name: None if name in GROUPS and shown.match is None else 0 for name in COUNTS}


def _count(counts: dict, shown: Shown, item: int) -> None:
    counts["total"] += 1
    if shown.match:
        found = shown.match(item)
        counts[found.group if found else "not_found"] += 1


def _group(shown: Shown, found: Match | None) -> str | None:
    return (found.group if found else "not_found") if shown.match else None


def _only_liked(row) -> bool:
    """A Like that is no music. In a playlist the same video is an entry like any other."""
    return row["kind"] == "likes" and row["music"] == 0


def lists(live: Live) -> dict:
    """The table: for each service all its tracks, each once, then its Likes and its playlists by name."""
    store = live.store()
    if store is None:
        return {"compare": status(live)["compare"], "services": []}
    shown = _shown(live, store)
    with store.reading() as db:
        found = [dict(row) for row in db.execute(f"SELECT {', '.join(_LIST)} FROM visible_lists")]
        entries = db.execute("SELECT list_id, service, kind, state, item_id, music FROM visible_entries").fetchall()
    counts = {row["id"]: _counts(shown) for row in found}
    once, liked = {row["service"]: set() for row in found}, {row["service"]: set() for row in found}
    for entry in entries:
        mine = counts[entry["list_id"]]
        if entry["state"] != "ok":
            mine[ENTRY_STATES[entry["state"]]] += 1
        elif _only_liked(entry):
            mine["not_music"] += 1
            liked[entry["service"]].add(entry["item_id"])
        else:
            _count(mine, shown, entry["item_id"])
            once[entry["service"]].add(entry["item_id"])
    services = []
    for service in SERVICES:
        if service not in once:
            continue
        everything = _counts(shown)
        for item in once[service]:
            _count(everything, shown, item)
        everything["not_music"] = len(liked[service] - once[service])
        own = sorted((row for row in found if row["service"] == service),
                     key=lambda row: (row["kind"] != "likes", fold_text(row["name"] or ""), row["id"]))
        services.append({"service": service, "all": everything, "lists": [
            {**{name: row[name] for name in _LIST if name != "service"}, **counts[row["id"]]} for row in own]})
    return {"compare": shown.compare, "services": services}


# --- One list ---------------------------------------------------------------------------------------------------------

def items(live: Live, list_id: int | None, service: str, chosen: str, q: str, offset: int, other: bool) -> dict:
    """A page of one list, in its own order, or of everything of a service, each track once and by title. The words are
    looked for in the title and in the channel or artist. `other` adds the Likes that are no music."""
    store = live.store()
    if store is None:
        raise Refusal("list_gone")
    with store.reading() as db:   # before the comparison is looked at, which may have to read the library
        where, value = ("id", list_id) if list_id is not None else ("service", service)
        head = [dict(row) for row in db.execute(f"SELECT {', '.join(_LIST)} FROM visible_lists WHERE {where} = ?", (value,))]
        if not head:
            raise Refusal("list_gone")
        where = "list_id" if list_id is not None else "service"
        entries = [dict(row) for row in db.execute(
            f"SELECT {_ENTRY} FROM visible_entries WHERE {where} = ? ORDER BY list_id, position", (value,))]
    shown = _shown(live, store)
    counts, rows, words = _counts(shown), [], fold_text(q).split()
    if list_id is None:
        entries = _each_once(entries)
    for entry in entries:
        if entry["state"] != "ok":
            counts[ENTRY_STATES[entry["state"]]] += 1
            continue
        extra = _only_liked(entry)
        if extra:
            counts["not_music"] += 1
        text = fold_text(" ".join(entry[name] or "" for name in ("title", "artist", "uploader")))
        if not all(word in text for word in words):
            continue
        if extra:
            if other and chosen == "total":
                rows.append((entry, "not_music", None))
            continue
        _count(counts, shown, entry["item_id"])
        found = shown.match and shown.match(entry["item_id"])
        group = _group(shown, found)
        if chosen in ("total", group):
            rows.append((entry, group, found))
    offset = min(offset, (len(rows) - 1) // PAGE * PAGE) if rows else 0
    page = rows[offset:offset + PAGE]
    return {"compare": shown.compare, "list": head[0] if list_id is not None else None, "counts": counts, "total": len(rows),
            "offset": offset, "limit": PAGE, "items": _rows(shown, page, list_id is not None)}


def item(live: Live, item_id: int) -> dict:
    """One track's row, as `items` gives it for a whole service: the answer to his answer."""
    store = live.store()
    with store.reading() as db:
        entry = db.execute(f"SELECT {_ENTRY} FROM visible_entries WHERE item_id = ? AND state = 'ok'", (item_id,)).fetchone()
    if entry is None:
        raise Refusal("item_gone")
    shown = _shown(live, store)
    found = shown.match and shown.match(item_id)
    return _rows(shown, [(entry, _group(shown, found), found)], False)[0]


def _rows(shown: Shown, page: list, of_a_list: bool) -> list[dict]:
    names = _names(shown, {found.entity_id for _, _, found in page if found})
    return [{
        "entry": entry["entry_id"] if of_a_list else None, "item": entry["item_id"], "title": entry["title"],
        "by": entry["artist"] or entry["uploader"], "duration_ms": entry["duration_ms"], "url": entry["url"],
        "group": group, "why": found.why if found else None, "file": names[found.entity_id] if found else None,
        "answered": bool(found and found.answered)} for entry, group, found in page]


def _each_once(entries: list[dict]) -> list[dict]:
    """Everything of a service: a track of several lists is one, and a Like that is no music counts as one only when no
    playlist has it. What is not available has nothing to be told apart by, so it is left out."""
    once: dict[int, dict] = {}
    for entry in entries:
        if entry["state"] == "ok" and (entry["item_id"] not in once or _only_liked(once[entry["item_id"]])):
            once[entry["item_id"]] = entry
    return sorted(once.values(), key=lambda entry: (fold_text(entry["title"] or ""), entry["item_id"]))


def _names(shown: Shown, wanted: set[str]) -> dict[str, dict]:
    """The files of one page, by the names the rest of the app shows for them."""
    rows = [{name: shown.files[key][name] for name in ("id", "recording_id", "title", "artist")} for key in sorted(wanted)]
    if rows:
        try:
            with live_run.library() as db:
                metadata_display.apply_recordings(db, rows)
        except (DatasetBusyError, sqlite3.Error):
            pass   # the names as the records have them
    named = {}
    for row in rows:
        file = shown.files[row["id"]]
        named[row["id"]] = {"entity_id": row["id"], "title": row["title"] or file["file_name"], "artist": row["artist"],
                            "duration_ms": file["duration_ms"], "missing": bool(file["missing"])}
    return named
