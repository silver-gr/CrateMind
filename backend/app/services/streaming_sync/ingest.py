"""The additive writer of the file import: a service's records and lists from a file into the identity library.

A new record is stored through `identity_sync._store_observation` (its own recording); a record the library already
holds is merged without loss (`identity_compaction.merge_spotify_items`: a blank never overwrites, a conflict is kept as
an alternative), with its link refreshed when the file has one. A list's memberships are rewritten only when the file
read it completely and its contents differ, so an incomplete file removes nothing. Then `refresh_candidates` on the
changed records, `refresh_near_ties` and `refresh_entity_statuses`. The writer never moves a recording, never writes the
ledger (`identity_acceptances`), a block or a canonical decision, and never calls build_identity, promote, materialize
or revoke. The caller owns the transaction (one BEGIN IMMEDIATE after a verified paired backup).

An imported list's id is minted at its first import, `<service>:file:<account id>:<list uuid>`, and kept: a re-import
updates that same list. Its provenance carries `route: 'file-import'` (collection_lineage.file_import keeps it out of
lineage and consolidation), the account id and the label at import, and `imported_at`, the only timestamp it writes.

An import may continue an older account (the offline builder's September lists): a list that matches one of its lists
becomes a new list whose `supersedes_collection_ids` names the old one, which is never written. The first continuing
write carries over what the file lacks (dates, the owner word, a SoundCloud playlist number).
"""
from __future__ import annotations

import hashlib
import json
import re
import unicodedata
import uuid
from collections import Counter
from datetime import datetime, timezone

from .. import canonical_library as canonical
from ..identity_compaction import merge_spotify_items
from ..identity_matching import normalized_item, refresh_entity_statuses, refresh_near_ties
from ..identity_sync import _store_observation, refresh_candidates
from .readers import RemoteList, exportify_name, soundcloud_fields, spotify_fields

SYSTEM_KINDS = ("likes", "reposts", "library")
# Keys normalized_item derives; a merge recomputes them from the fields.
_DERIVED = {"title_variants", "artist_variants", "uploader_key", "versions", "isrc_key", "normalization_version"}
OVERLAP = 0.8   # a new playlist name whose records are this much of an existing list's (and it of them) asks
FIELDS = {"spotify": spotify_fields, "soundcloud": soundcloud_fields}
_NOT_LETTER_OR_DIGIT = re.compile(r"[\W_]+")


class AnswerError(ValueError):
    """The user's answers do not settle the preview's questions."""


def _empty(value) -> bool:
    return value is None or value == "" or value == [] or value == {}


def _when(value) -> datetime | None:
    """A provider date (ISO 8601, SoundCloud's 'YYYY/MM/DD HH:MM:SS +0000', a compact snapshot label) or None."""
    if not isinstance(value, str) or not value.strip():
        return None
    text = value.strip()
    for parse in (lambda v: datetime.fromisoformat(v.replace("Z", "+00:00")),
                  lambda v: datetime.strptime(v, "%Y/%m/%d %H:%M:%S %z"),
                  lambda v: datetime.strptime(v, "%Y%m%dT%H%M%SZ").replace(tzinfo=timezone.utc)):
        try:
            moment = parse(text)
        except ValueError:
            continue
        return moment if moment.tzinfo else moment.replace(tzinfo=timezone.utc)
    return None


def newest(dates) -> datetime | None:
    moments = [m for m in (_when(d) for d in dates) if m is not None]
    return max(moments) if moments else None


def _kind_of(provenance: dict, row) -> str:
    if provenance.get("kind"):
        return provenance["kind"]
    if row["kind"] == "likes":
        return "likes"
    # The offline builder's SoundCloud reposts list has no kind of its own.
    reposts = provenance.get("relationships") == ["reposts"] or provenance.get("object_type") == "activity_snapshot"
    return "reposts" if reposts else "playlist"


def file_lists(db, service: str, account_id: str | None) -> dict[str, dict]:
    """The file-import lists of one account: id -> {row, provenance, entities}."""
    if account_id is None:
        return {}
    result = {}
    for row in db.execute("SELECT * FROM collections WHERE service=? ORDER BY id", (service,)):
        provenance = json.loads(row["provenance_json"])
        if provenance.get("route") == "file-import" and provenance.get("account") == account_id:
            result[row["id"]] = {"row": dict(row), "provenance": provenance,
                                 "entities": [r[0] for r in db.execute(
                                     "SELECT entity_id FROM memberships WHERE collection_id=? ORDER BY position", (row["id"],))]}
    return result


def older_lists(db, service: str, accounts) -> dict[str, dict]:
    """The lists of the older accounts `accounts` (their stored strings) that no file import supersedes yet: id -> {row,
    provenance, entities, kind, key, remote, date}. `key` is the name as matching compares it; a Spotify list of the
    offline builder is named by its archive member ('Night_Drive (1).csv'), so it goes through the Exportify reader's
    file-name rule first. `date` is the newest date added, else the snapshot's."""
    from ..identity_library import superseded_lists
    superseded = superseded_lists(db)
    found = {}
    for row in db.execute("SELECT * FROM collections WHERE service=? ORDER BY id", (service,)).fetchall():
        provenance = json.loads(row["provenance_json"])
        if provenance.get("route") == "file-import" or str(provenance.get("account") or "") not in accounts \
                or row["id"] in superseded:
            continue
        members = db.execute("SELECT entity_id,added_at FROM memberships WHERE collection_id=? ORDER BY position",
                             (row["id"],)).fetchall()
        moment = newest(m[1] for m in members) or _when(provenance.get("observed_at"))
        remote = provenance.get("source_remote_id")
        found[row["id"]] = {"row": dict(row), "provenance": provenance, "entities": [m[0] for m in members],
                            "kind": _kind_of(provenance, row), "remote": str(remote) if remote else None,
                            "key": name_key(exportify_name(row["name"]) if service == "spotify" else row["name"]),
                            "date": moment.date().isoformat() if moment else None}
    return found


def continuations(db, service: str) -> dict[str, set[str]]:
    """Which older accounts each account of `service` continues, read from the library alone (nothing is kept in the
    settings file): the accounts of the older lists its file-import lists supersede, Likes lists aside. An older Likes
    snapshot chosen under «Συνεχίζει τα παλιότερα στοιχεία;» only stops counting as Likes; it continues nothing else."""
    owners, named = {}, {}
    for row in db.execute("SELECT id,kind,provenance_json FROM collections WHERE service=?", (service,)).fetchall():
        provenance = json.loads(row["provenance_json"])
        if provenance.get("route") == "file-import":
            named.setdefault(provenance.get("account"), set()).update(provenance.get("supersedes_collection_ids") or [])
        elif provenance.get("account") and _kind_of(provenance, row) != "likes":
            owners[row["id"]] = str(provenance["account"])
    found = {account: {owners[cid] for cid in ids if cid in owners} for account, ids in named.items()}
    return {account: strings for account, strings in found.items() if strings}


def option(cid: str, existing: dict) -> dict:
    found = existing[cid]
    return {"value": cid, "name": found["row"]["name"], "positions": found["row"]["track_count"],
            "date": found.get("date") or _date(found["provenance"].get("imported_at"))}


def _date(value) -> str | None:
    moment = _when(value)
    return moment.date().isoformat() if moment else None


def name_key(name: str) -> str:
    """A list name as matching compares it: case-folded, every run of characters that are not letters or digits (any
    script) one space, trimmed, since Exportify writes a list's name into a file name and changes its punctuation and
    spacing. A name with no letter or digit is compared as it is, so two different symbol-only names never meet."""
    return _NOT_LETTER_OR_DIGIT.sub(" ", unicodedata.normalize("NFC", name).casefold()).strip() or name


def _older_candidates(incoming: RemoteList, older: dict[str, dict]) -> list[str]:
    """The older lists an incoming list may continue, within its kind: system kinds by kind; a playlist by the service's
    playlist id when both sides carry one in the same form (digits, as the SoundCloud export writes it), else by name
    under `name_key`. No exact name goes first: between two older lists under one key the records decide
    (`_narrow_older`), and where they do not, it is a question."""
    if incoming.kind in SYSTEM_KINDS:
        return [cid for cid, v in older.items() if v["kind"] == incoming.kind]
    playlists = {cid: v for cid, v in older.items() if v["kind"] == "playlist"}

    def comparable(v):
        return bool(incoming.remote_id and v["remote"]) and incoming.remote_id.isdigit() == v["remote"].isdigit()
    return [cid for cid, v in playlists.items() if comparable(v) and v["remote"] == incoming.remote_id] \
        or [cid for cid, v in playlists.items() if not comparable(v) and v["key"] == name_key(incoming.name)]


def _narrow_older(lists: list[RemoteList], found: list[tuple], older: dict[str, dict]) -> list[tuple]:
    """Between several older lists under one name, the records decide: a playlist continues the one candidate that shares
    the most records with it, when it shares at least one, more than with any other candidate, and no other incoming list
    wants the same older list. Twins with the same records, or two incoming lists after one older list, stay a
    question. On the owner's library copy this left 12 questions about same-named SoundCloud playlists unasked."""
    picks = {}
    for index, (incoming, (candidates, is_older)) in enumerate(zip(lists, found)):
        if is_older and len(candidates) > 1 and incoming.kind not in SYSTEM_KINDS:
            ids = {e.entity_id for e in incoming.entries}
            shared = sorted(((len(ids & set(older[cid]["entities"])), cid) for cid in candidates), reverse=True)
            if shared[0][0] > shared[1][0]:
                picks[index] = shared[0][1]
    wanted = Counter(picks.values()) + Counter(c[0] for c, is_older in found if is_older and len(c) == 1)
    return [([picks[index]], True) if index in picks and wanted[picks[index]] == 1 else entry
            for index, entry in enumerate(found)]


def resolve(db, service: str, account_id: str | None, lists: list[RemoteList], continued=()) -> list[dict]:
    """Which existing list of the account each incoming list updates: system kinds by kind; a playlist by its remote
    id when both sides have one, else by name among the account's playlists (the exact name first, then `name_key`),
    leaving out a stored playlist whose remote id differs from the incoming one's, which is another playlist. Two
    candidates, a list two incoming lists claim, or a new name whose records overlap heavily with a list of this
    account that the file leaves out, make the dialog ask «Ποια λίστα ενημερώνεται;». It never guesses.

    An import that continues older accounts (`continued`, their stored strings) matches a list none of the account's
    own lists matches against those accounts' lists that nothing supersedes yet (`_older_candidates`, then
    `_narrow_older` where several share the name): the entry's
    `continues` names the older list a new list will supersede, `older` says the candidates are older lists."""
    existing = file_lists(db, service, account_id)
    older = older_lists(db, service, set(continued)) if continued else {}
    playlists = {cid: v for cid, v in existing.items() if _kind_of(v["provenance"], v["row"]) == "playlist"}
    found = []
    for incoming in lists:
        if incoming.kind in SYSTEM_KINDS:
            candidates = [cid for cid, v in existing.items() if _kind_of(v["provenance"], v["row"]) == incoming.kind]
        else:
            candidates = [cid for cid, v in playlists.items()
                          if incoming.remote_id and v["provenance"].get("source_remote_id") == incoming.remote_id]
            named = {cid: v["row"]["name"] for cid, v in playlists.items()
                     if not (incoming.remote_id and v["provenance"].get("source_remote_id"))}
            candidates = candidates or [cid for cid, name in named.items() if name == incoming.name] \
                or [cid for cid, name in named.items() if name_key(name) == name_key(incoming.name)]
        found.append((candidates, False) if candidates or not older else (_older_candidates(incoming, older), True))
    found = _narrow_older(lists, found, older)
    claimed = [cid for candidates, _ in found for cid in candidates]
    result = []
    for index, (incoming, (candidates, is_older)) in enumerate(zip(lists, found)):
        is_older = is_older and bool(candidates)
        ask = len(candidates) > 1 or (len(candidates) == 1 and claimed.count(candidates[0]) > 1)
        if not candidates and incoming.kind == "playlist":
            ids = {e.entity_id for e in incoming.entries}
            for cid, v in existing.items():
                theirs = set(v["entities"])
                if cid in claimed or _kind_of(v["provenance"], v["row"]) != "playlist" or not ids or not theirs:
                    continue
                shared = len(ids & theirs)
                if shared >= 2 and shared >= OVERLAP * max(len(ids), len(theirs)):
                    candidates.append(cid)
            ask = bool(candidates)
        pool = older if is_older else existing
        chosen = candidates[0] if candidates and not ask else None
        result.append({"index": index, "kind": incoming.kind, "name": incoming.name, "candidates": sorted(candidates),
                       "target": None if is_older else chosen, "continues": chosen if is_older else None,
                       "older": is_older, "ask": ask,
                       "options": [option(cid, pool) for cid in sorted(candidates)] if ask else [],
                       "replaces": _replaces(chosen, pool, incoming) if chosen else None})
    return result


def _replaces(cid: str, pool: dict[str, dict], incoming: RemoteList) -> dict:
    """The list an incoming list continues or updates, as the preview shows it, and whether its name differs from the
    incoming one under the key matching compares (`renamed`; an older list's key went through the Exportify file-name
    rule). Likes and reposts match by kind, so their names never count as a difference."""
    key = pool[cid].get("key") or name_key(pool[cid]["row"]["name"])
    return option(cid, pool) | {"renamed": incoming.kind not in SYSTEM_KINDS and key != name_key(incoming.name)}


def _incoming_records(lists: list[RemoteList]) -> dict[str, dict]:
    """Each record of the file once, its occurrences merged in file order (blanks never overwrite)."""
    records: dict[str, dict] = {}
    for incoming in lists:
        for entry in incoming.entries:
            records[entry.entity_id] = merge_spotify_items(records[entry.entity_id], entry.metadata) \
                if entry.entity_id in records else entry.metadata
    return records


def _refresh_link(merged: dict, url: str | None) -> dict:
    """The file's link becomes the record's; an older one is kept as an alternative."""
    if not url or merged.get("service_url") == url:
        return merged
    alternatives = {**merged.get("alternatives", {})}
    kept = [v for v in alternatives.get("service_url", []) if v != url]
    if merged.get("service_url") and merged["service_url"] not in kept:
        kept.append(merged["service_url"])
    alternatives["service_url"] = sorted(kept)
    if not alternatives["service_url"]:
        del alternatives["service_url"]
    merged = {**merged, "service_url": url}
    if alternatives:
        merged["alternatives"] = alternatives
    else:
        merged.pop("alternatives", None)
    return merged


def entity_plan(db, service: str, lists: list[RemoteList]) -> dict[str, dict]:
    """id -> {action: add | merge | same, metadata, item, permalink}: what the writer would store."""
    plan = {}
    for sid, incoming in _incoming_records(lists).items():
        row = db.execute("SELECT * FROM entities WHERE id=?", (sid,)).fetchone()
        url = incoming.get("service_url")
        if row is None:
            plan[sid] = {"action": "add", "metadata": incoming, "item": FIELDS[service](sid, incoming), "permalink": url}
            continue
        before = json.loads(row["metadata_json"])
        merged = _refresh_link(merge_spotify_items(before, incoming), url)
        if merged == before and (not url or row["permalink"] == url):
            plan[sid] = {"action": "same"}
            continue
        base = {k: v for k, v in json.loads(row["normalized_json"]).items() if k not in _DERIVED}
        base.update({k: v for k, v in FIELDS[service](sid, merged).items() if not _empty(v)})
        plan[sid] = {"action": "merge", "metadata": merged, "item": base, "permalink": url}
    return plan


def digest(material: dict) -> str:
    return hashlib.sha256(json.dumps(material, sort_keys=True, ensure_ascii=False, default=str).encode()).hexdigest()


def older_accounts(db, service: str) -> dict[str, str]:
    """The account string of each older list of `service` (one no file import wrote) -> the label a response shows,
    «Παλιότερος λογαριασμός N», numbered in the order of the strings. The string itself is never shown: for the
    offline builder's SoundCloud lists it is a real account id."""
    found = {str(p["account"]) for p in (json.loads(r[0]) for r in db.execute(
        "SELECT provenance_json FROM collections WHERE service=?", (service,))) if p.get("route") != "file-import" and p.get("account")}
    return {account: f"Παλιότερος λογαριασμός {n}" for n, account in enumerate(sorted(found), 1)}


def likes_snapshots(db, service: str, owners: bool = False) -> list[dict]:
    """The older Likes snapshots of `service` a new Likes import may supersede, by service, account label, date and
    count (never by id). A file import's Likes list is left out: its own account's next import updates it, and another
    account's is that account's current Likes, not an older snapshot. So is a snapshot a file import already supersedes.
    `owners` adds each one's stored account string, for the server's own checks only."""
    from ..identity_library import superseded_lists
    labels = older_accounts(db, service)
    superseded = superseded_lists(db)
    result = []
    for row in db.execute("SELECT * FROM collections WHERE service=? AND kind='likes' ORDER BY id", (service,)).fetchall():
        provenance = json.loads(row["provenance_json"])
        if provenance.get("route") == "file-import" or row["id"] in superseded:
            continue
        dates = [r[0] for r in db.execute("SELECT added_at FROM memberships WHERE collection_id=?", (row["id"],))]
        moment = newest(dates) or _when(provenance.get("imported_at")) or _when(provenance.get("observed_at"))
        owner = str(provenance.get("account") or "")
        result.append({"id": row["id"], "name": row["name"], "positions": row["track_count"], "account": labels.get(owner, ""),
                       "date": moment.date().isoformat() if moment else None, **({"owner": owner} if owners else {})})
    return result


def account_overlap(db, service: str, ids: set[str], mine: list[dict], lists=()) -> dict:
    """No file names its account, so this tells which one a file belongs to: for each account of `service` (the
    file-import accounts in the order they were added, then the accounts older lists name, in their numbered order),
    how many of the file's records its lists already hold. Each is shown by its label (a file import's current one,
    else the label stored with its lists; an older list's account by `older_accounts`), never by an id. A list a file
    import supersedes is left out: the list that continues it counts for its account. An older account's row carries
    its `number` (what «Συνέχεια παλιότερου λογαριασμού» sends back as `continues`), `taken` when an account already
    continues it (the dialog leaves it out: choosing it is `older_taken`), `matched`, how many of the file's playlists
    (`lists`, the whole file's) it already holds by name or by the service's playlist id, and `suggested`. The suggested
    one is the older account not taken that holds the most of the file's playlists, when that is at least half of them;
    of two that hold as many, the one with fewer playlists of its own, since the file covers more of it. Two accounts
    that hold twin playlists share most of their records, so the share of records cannot tell them apart; only a file
    with no playlist is judged by its records, at least half of them."""
    from ..identity_library import superseded_lists
    from .accounts import shown
    names = {a["id"]: a["label"] for a in mine if a["service"] == service}
    older = older_accounts(db, service)
    superseded = superseded_lists(db)
    taken = set().union(*continuations(db, service).values())
    held: dict[tuple[bool, str], set[str]] = {(False, a): set() for a in names}
    labels = {(False, a): label for a, label in names.items()}
    for row in db.execute("SELECT id, provenance_json FROM collections WHERE service=? ORDER BY id", (service,)).fetchall():
        provenance = json.loads(row["provenance_json"])
        if not provenance.get("account") or row["id"] in superseded:
            continue
        key = (provenance.get("route") != "file-import", str(provenance["account"]))
        labels.setdefault(key, older[key[1]] if key[0] else str(shown(provenance, names).get("account") or ""))
        held.setdefault(key, set()).update(r[0] for r in db.execute(
            "SELECT entity_id FROM memberships WHERE collection_id=?", (row["id"],)) if r[0] in ids)
    total = len(ids)
    order = list(older)
    rows = [{"label": labels[key], "older": key[0], "held": len(found), "percent": len(found) * 100 // total if total else 0,
             **({"number": order.index(key[1]) + 1, "suggested": False, "taken": key[1] in taken} if key[0] else {})}
            for key, found in sorted(held.items(), key=lambda item: (item[0][0], order.index(item[0][1]) if item[0][0] else 0))]
    playlists = [l for l in lists if l.kind == "playlist"]
    theirs: dict[str, tuple[set[str], set[str]]] = {}
    for entry in (older_lists(db, service, set(older)) if playlists else {}).values():
        if entry["kind"] == "playlist":
            keys, remotes = theirs.setdefault(str(entry["provenance"]["account"]), (set(), set()))
            keys.add(entry["key"])
            remotes.update({entry["remote"]} if entry["remote"] else ())
    for row in rows:
        if row["older"]:
            keys, remotes = theirs.get(order[row["number"] - 1], (set(), set()))
            row["matched"] = sum(1 for l in playlists if (l.remote_id and str(l.remote_id) in remotes) or name_key(l.name) in keys)
    free = [r for r in rows if r["older"] and not r["taken"]]
    measure, whole = ("matched", len(playlists)) if playlists else ("held", total)
    shares = [(r[measure], -len(theirs.get(order[r["number"] - 1], ((), ()))[0])) for r in free]
    if shares and shares.count(max(shares)) == 1 and max(shares)[0] * 2 >= whole > 0:
        free[shares.index(max(shares))]["suggested"] = True
    return {"total": total, "lists": len(playlists), "accounts": rows}


def decide(resolution: list[dict], answers: dict[str, str]) -> list[dict]:
    """Each list's target after the user's answers: an existing list id, or None for a new list; and `continues`, the
    older list a new list supersedes, when the candidates were older lists."""
    decided = []
    for entry in resolution:
        target, continues = entry["target"], entry["continues"]
        if entry["ask"]:
            answer = answers.get(str(entry["index"]))
            if answer != "new" and answer not in entry["candidates"]:
                raise AnswerError(entry["name"])
            chosen = None if answer == "new" else answer
            target, continues = (None, chosen) if entry["older"] else (chosen, None)
        decided.append({**entry, "target": target, "continues": continues})
    targets = [cid for d in decided for cid in (d["target"], d["continues"]) if cid]
    if len(targets) != len(set(targets)):
        raise AnswerError("")
    return decided


UNKNOWN_OWNER = ["saved_playlist_ownership_unknown"]


def dated_entries(db, cid: str, incoming: RemoteList) -> list[tuple]:
    """The incoming entries as (record, date added). A file with no dates (TuneMyMusic) keeps the date each record already
    has in the stored list, the n-th time it appears there; a date from the file always wins."""
    kept: dict[str, list] = {}
    for record, added in db.execute("SELECT entity_id,added_at FROM memberships WHERE collection_id=? ORDER BY position", (cid,)):
        kept.setdefault(record, []).append(added)
    out = []
    for entry in incoming.entries:
        earlier = kept.get(entry.entity_id)
        stored = earlier.pop(0) if earlier else None
        out.append((entry.entity_id, entry.added_at or stored))
    return out


def list_actions(db, lists: list[RemoteList], decided: list[dict]) -> list[str]:
    """create | continue | rewrite | unchanged | kept_incomplete for each incoming list. An incomplete list that would
    continue an older one supersedes nothing: it is kept_incomplete, and the older list stays as it is."""
    actions = []
    for incoming, entry in zip(lists, decided):
        if entry["continues"]:
            actions.append("continue" if incoming.complete else "kept_incomplete")
        elif entry["target"] is None:
            actions.append("create")
        elif not incoming.complete:
            actions.append("kept_incomplete")
        else:
            stored = [tuple(r) for r in db.execute(
                "SELECT entity_id,added_at FROM memberships WHERE collection_id=? ORDER BY position", (entry["target"],))]
            actions.append("unchanged" if stored == dated_entries(db, entry["target"], incoming) else "rewrite")
    return actions


def older_likes(db, lists: list[RemoteList], decided: list[dict], actions: list[str], supersedes: list[str]) -> bool:
    """A Likes file that would replace a Likes list (its own, an older account's it continues, or older snapshots it
    supersedes) needs an explicit yes when it has no dates or its newest date is older than the newest one stored there."""
    for incoming, entry, action in zip(lists, decided, actions):
        if incoming.kind != "likes":
            continue
        replaced = ([entry["target"]] if action == "rewrite" else []) + ([entry["continues"]] if action == "continue" else []) \
            + (supersedes if incoming.complete else [])
        if not replaced:
            continue
        mine = newest(e.added_at for e in incoming.entries)
        stored = newest(r[0] for cid in replaced for r in db.execute(
            "SELECT added_at FROM memberships WHERE collection_id=?", (cid,)))
        if mine is None or (stored is not None and mine < stored):
            return True
    return False


def older_likes_possible(db, lists: list[RemoteList], resolution: list[dict], supersedes: list[str]) -> bool:
    """`older_likes` as the check reports it: for each list as resolved and, for a list that asks, for every list its
    answer could name, so the dialog asks for the yes with the question instead of after a refused apply."""
    for incoming, entry in zip(lists, resolution):
        for choice in entry["candidates"] if entry["ask"] else [entry["continues"] or entry["target"]]:
            one = [{**entry, "target": None if entry["older"] else choice, "continues": choice if entry["older"] else None}]
            if older_likes(db, [incoming], one, list_actions(db, [incoming], one), supersedes):
                return True
    return False


def write(db, service: str, account: dict, lists: list[RemoteList], decided: list[dict], actions: list[str],
          supersedes: list[str], file_sha256: str) -> dict:
    """Store the records and lists; the caller holds BEGIN IMMEDIATE. Returns the counts and the lists written."""
    if not canonical.available(db):
        raise ValueError("canonical initialization is required")
    plan = entity_plan(db, service, lists)
    changed = []
    for sid, step in plan.items():
        if step["action"] == "same":
            continue
        existing = db.execute("SELECT * FROM entities WHERE id=?", (sid,)).fetchone()
        _store_observation(db, normalized_item(step["item"]), step["metadata"], existing)
        if existing is not None and step["permalink"] and existing["permalink"] != step["permalink"]:
            db.execute("UPDATE entities SET permalink=? WHERE id=?", (step["permalink"], sid))
        # The offline builder filled a SoundCloud record's artist column with the uploader; no performer keeps it.
        if existing is not None and existing["artist"] and not step["item"].get("artist"):
            db.execute("UPDATE entities SET artist=? WHERE id=?", (existing["artist"], sid))
        changed.append(sid)
    now = datetime.now(timezone.utc).isoformat()
    written = []
    for incoming, entry, action in zip(lists, decided, actions):
        # The list whose dates, owner word and list id carry over: the account's own, or the older list a new one
        # continues (that older row is only read, never written).
        earlier = entry["target"] or entry["continues"]
        cid = entry["target"] or f"{service}:file:{account['id']}:{uuid.uuid4().hex}"
        row = db.execute("SELECT * FROM collections WHERE id=?", (earlier,)).fetchone() if earlier else None
        old = json.loads(row["provenance_json"]) if row else {}
        if action == "kept_incomplete":
            written.append({"collection_id": earlier, "name": row["name"], "kind": incoming.kind, "action": action,
                            "positions": row["track_count"], "skipped": incoming.skipped})
            continue
        superseded = sorted(set(old.get("supersedes_collection_ids") or [])
                            | (set(supersedes) if incoming.kind == "likes" and incoming.complete else set())
                            | ({entry["continues"]} if action == "continue" else set()))
        provenance = {"route": "file-import", "service": service, "account": account["id"],
                      "account_label": account["label"], "kind": incoming.kind, "name": incoming.name,
                      # A file that cannot say whose list it is (TuneMyMusic, Exportify) keeps what an earlier file said.
                      "relationships": (old.get("relationships") if incoming.relationships == UNKNOWN_OWNER else None)
                                       or incoming.relationships,
                      "file_sha256": file_sha256, "imported_at": now,
                      "complete": incoming.complete}
        kept = old.get("source_remote_id")
        if action == "continue" and not str(kept or "").isdigit():
            kept = None   # an older list's id carries over only in the form a file gives one (a SoundCloud number)
        if incoming.remote_id or kept:   # a file without list ids leaves a list its own
            provenance["source_remote_id"] = incoming.remote_id or str(kept)
        if superseded:
            provenance["supersedes_collection_ids"] = superseded
        kind = "likes" if incoming.kind == "likes" else "source_snapshot"
        if action in ("create", "continue"):
            db.execute("INSERT INTO collections VALUES (?,?,?,?,?,?)",
                       (cid, incoming.name, service, kind, len(incoming.entries), canonical.dump(provenance)))
        else:
            db.execute("UPDATE collections SET name=?,provenance_json=? WHERE id=?", (incoming.name, canonical.dump(provenance), cid))
        if action in ("create", "continue", "rewrite"):
            entries = dated_entries(db, earlier or cid, incoming)
            db.execute("DELETE FROM memberships WHERE collection_id=?", (cid,))
            db.executemany("INSERT INTO memberships VALUES (?,?,?,?,?)",
                           [(cid, position, record, added, "{}") for position, (record, added) in enumerate(entries)])
            db.execute("UPDATE collections SET track_count=? WHERE id=?", (len(incoming.entries), cid))
        written.append({"collection_id": cid, "name": incoming.name, "kind": incoming.kind, "action": action,
                        "positions": len(incoming.entries) if action != "unchanged" else row["track_count"],
                        "skipped": incoming.skipped})
    refresh_candidates(db, changed)
    if changed:
        refresh_near_ties(db)
        refresh_entity_statuses(db)
    counts = {"records_added": sum(s["action"] == "add" for s in plan.values()),
              "records_updated": sum(s["action"] == "merge" for s in plan.values()),
              "records_unchanged": sum(s["action"] == "same" for s in plan.values()),
              "rows_skipped": sum(incoming.skipped for incoming in lists)}
    for action in ("create", "continue", "rewrite", "unchanged", "kept_incomplete"):
        counts["lists_" + action] = actions.count(action)
    continued = {d["continues"] for d, action in zip(decided, actions) if action == "continue"}
    return {"counts": counts, "lists": written, "superseded": sorted(continued | {c for c in supersedes if any(
        i.kind == "likes" and i.complete for i in lists)})}
