"""ArtistProfile rebuild helpers.

With «Καθαρά ονόματα» on, an artist is the artist folder the names job chose (`track_names.folder`), keyed
`"act:" + names_store.act_key(folder)` in `tracks.artist_normalized`; a track with an open or no-artist row
has no artist, and a track without a row keeps today's key. With the switch off every key is today's
(`normalize_primary_artist_name`). The two key sets live side by side in `artist_profiles` (a colon never
appears in today's keys); no profile or review is ever deleted or re-pointed by a switch change. A new key
gets a copy of one old profile and its review when the two map one to one by majority (`carry_sources`).

A track in a collaboration EP's folder (the engine's rules N12 / N12s) belongs to each artist the folder names
(`joint_members`): its key is the first one's, and every other member's `track_count` takes it too, so the joint
name holds no tracks. `track_count` can therefore exceed the tracks that carry the key.
"""
from __future__ import annotations

import json
import logging
import threading
from collections import Counter, defaultdict
from datetime import UTC, datetime
from typing import NamedTuple

from sqlmodel import Session, select

from ..models import ArtistProfile, ArtistReview, NameDecision, Track, TrackName
from . import names_store, names_switch
from .artist_intelligence import PLACEHOLDER_ARTISTS
from .artist_normalizer import normalize_primary_artist_name, primary_artist_name

logger = logging.getLogger(__name__)
ACT_PREFIX = "act:"
UNKNOWN_FOLDER = "Unknown Artist"  # the engine's folder for a track with no artist (names.UNKNOWN_ARTIST)
_ACT_STATUSES = ("sure", "look", "hand")
_EP_RULES = {"N12", "N12s"}  # the engine's rules that give a collaboration EP one folder with every name
_JOIN = " & "
_PROFILE_COPY = ("aliases_json", "scene_cluster", "primary_subgenre", "secondary_subgenres_json",
                 "typical_bpm_min", "typical_bpm_max", "energy_min", "energy_max", "set_role_hints_json",
                 "confidence_label", "needs_review", "notes", "raw_llm_json", "last_enriched_at")
_REVIEW_COPY = ("baseline_json", "candidate_json", "state", "error", "confirmed_choice", "confirmed_at",
                "updated_at")
# The scan, a names run, the switch and «Ενημέρωση λίστας» all rebuild; one at a time, so no two create a key.
_LOCK = threading.Lock()


class Carry(NamedTuple):
    sources: dict[str, str]  # new key -> the old key whose profile it copies
    merges: dict[str, list[str]]  # new key -> its two or more old keys
    splits: dict[str, list[str]]  # old key -> its two or more new keys


def carry_sources(previous: dict[int, str | None], new: dict[int, str | None],
                  placeholders=PLACEHOLDER_ARTISTS) -> Carry:
    """Pure. `previous` and `new` map track id -> artist key (None: no artist). A new key copies an old one when
    that old key gave it more of its tracks than any other old key did (a tie copies nothing) and more than half
    of that old key's tracks went to it. A placeholder or missing old key is no source, and its tracks count on
    neither side; an old key's tracks that now have no artist still count as gone elsewhere."""
    flows: Counter[tuple[str, str]] = Counter()
    out_of: Counter[str] = Counter()
    for track_id, old in previous.items():
        if old is None or old in placeholders:
            continue
        out_of[old] += 1
        key = new.get(track_id)
        if key is None or key in placeholders:
            continue
        flows[(old, key)] += 1
    olds: dict[str, list[str]] = defaultdict(list)
    news: dict[str, list[str]] = defaultdict(list)
    for old, key in flows:
        olds[key].append(old)
        news[old].append(key)
    sources = {}
    for key, givers in olds.items():
        shares = sorted((flows[(old, key)] for old in givers), reverse=True)
        old = max(givers, key=lambda o: flows[(o, key)])
        if (len(shares) == 1 or shares[0] > shares[1]) and 2 * shares[0] > out_of[old]:
            sources[key] = old
    return Carry(sources,
                 {k: sorted(v) for k, v in olds.items() if len(v) > 1},
                 {k: sorted(v) for k, v in news.items() if len(v) > 1})


def _today(track: Track) -> tuple[str | None, str | None]:
    normalized = normalize_primary_artist_name(track.artist)
    if normalized is None:
        return None, None
    return normalized, primary_artist_name(track.artist) or track.artist or normalized


def _named(folder: str, names: list[str]) -> list[tuple[str, str]]:
    """The acts among `names` that `folder` names, as (artist key, spelling), in the folder's order. A name counts
    only between « & » boundaries (the folder's start or « & » before it, « & » or its end after it)."""
    found: dict[str, tuple[int, str]] = {}
    for name in names:
        spelling = names_store.folder_of(name)
        act = names_store.act_key(spelling)
        at = folder.find(spelling) if act else -1
        while at >= 0:
            before, after = folder[:at], folder[at + len(spelling):]
            if (not before or before.endswith(_JOIN)) and (not after or after.startswith(_JOIN)):
                found.setdefault(ACT_PREFIX + act, (at, spelling))
                break
            at = folder.find(spelling, at + 1)
    return [(key, spelling) for key, (_, spelling) in sorted(found.items(), key=lambda item: item[1][0])]


def _main_acts(facts_json: str | None) -> list[str]:
    try:
        acts = json.loads(facts_json or "{}").get("acts") or []
    except (ValueError, AttributeError):
        return []
    return [a.get("name") or "" for a in acts if isinstance(a, dict) and a.get("role") in ("primary", "collaborator")]


def _split_answers(session: Session) -> dict[str, str]:
    """The owner's active «one artist» / «two artists» answers: `names_store.split_scope(folder)` -> one / two."""
    return dict(session.exec(select(NameDecision.scope, NameDecision.value).where(
        NameDecision.kind == names_store.ARTIST_SPLIT, NameDecision.revoked_at.is_(None))).all())


def _is_split(folder: str, rules: str | None, answers: dict[str, str]) -> bool:
    """The owner's answer for the folder, else the engine's EP rule (a whole rule id, never a part of one)."""
    answer = answers.get(names_store.split_scope(folder)) if answers else None
    return answer == "two" or (answer != "one" and bool(_EP_RULES & set((rules or "").split())))


def joint_members(session: Session) -> dict[int, list[tuple[str, str]]]:
    """Track id -> the (artist key, spelling) of each artist of its collaboration folder, first artist first; a
    track that is not split is not listed, and nothing is while the switch is off. A track is split when the
    engine's EP rule made its folder or the owner answered «two» for the folder, never when the owner answered
    «one», and only when the folder names at least one of the track's main acts. Nothing is stored: the members
    are read from `track_names` and the active answers."""
    if not names_switch.is_on(session):
        return {}
    answers = _split_answers(session)
    query = select(TrackName.track_id, TrackName.folder, TrackName.rules, TrackName.facts_json).where(
        TrackName.status.in_(_ACT_STATUSES))
    if "two" not in answers.values():
        query = query.where(TrackName.rules.like("%N12%"))
    out = {}
    for track_id, folder, rules, facts_json in session.exec(query).all():
        if not folder or folder == UNKNOWN_FOLDER or not _is_split(folder, rules, answers):
            continue
        members = _named(folder, _main_acts(facts_json))
        if members:
            out[track_id] = members
    return out


def split_view(session: Session, row: TrackName) -> dict | None:
    """For a track's «Γιατί αυτό το όνομα»: the artists its folder names (two or more, else None) and whether
    the artist pages count the track for each of them now."""
    if row.status not in _ACT_STATUSES or not row.folder or row.folder == UNKNOWN_FOLDER \
            or not names_switch.is_on(session):
        return None
    members = _named(row.folder, _main_acts(row.facts_json))
    if len(members) < 2:
        return None
    return {"folder": row.folder, "members": [spelling for _, spelling in members],
            "split": _is_split(row.folder, row.rules, _split_answers(session))}


def _keys(session: Session, tracks: list[Track], joint: dict[int, list[tuple[str, str]]]
          ) -> dict[int, tuple[str | None, str | None]]:
    """Track id -> (artist key, spelling for the profile name); today's for every track while the switch is off.
    A track of a collaboration folder (`joint`) takes its first member."""
    if not names_switch.is_on(session):
        return {t.id: _today(t) for t in tracks}
    rows = {tid: (status, folder) for tid, status, folder in session.exec(
        select(TrackName.track_id, TrackName.status, TrackName.folder)).all()}
    keys = {}
    for t in tracks:
        if t.id not in rows:
            keys[t.id] = _today(t)  # never read, or no names run yet: today's value
            continue
        status, folder = rows[t.id]
        act = names_store.act_key(folder or "")
        if status not in _ACT_STATUSES or folder == UNKNOWN_FOLDER:
            keys[t.id] = (None, None)  # open or no artist: on /names, no artist page
        elif not act:
            keys[t.id] = _today(t)
        elif t.id in joint:
            keys[t.id] = joint[t.id][0]
        else:
            keys[t.id] = (ACT_PREFIX + act, folder)
    return keys


def _copy(session: Session, source: ArtistProfile, normalized_name: str, canonical: str, count: int) -> ArtistProfile:
    """A new profile with `source`'s findings, and a copy of its review; `source` and its review stay as they are."""
    profile = ArtistProfile(normalized_name=normalized_name, canonical_name=canonical, track_count=count,
                            **{f: getattr(source, f) for f in _PROFILE_COPY})
    session.add(profile)
    session.flush()
    review = session.get(ArtistReview, source.id)
    if review is not None:
        session.add(ArtistReview(artist_id=profile.id, **{f: getattr(review, f) for f in _REVIEW_COPY}))
    return profile


def _holds_nothing(session: Session, profile: ArtistProfile) -> bool:
    return (profile.last_enriched_at is None and not profile.primary_subgenre
            and session.get(ArtistReview, profile.id) is None)


def _fill(session: Session, profile: ArtistProfile, source: ArtistProfile) -> None:
    """Give a profile that holds nothing `source`'s findings and a copy of its review; `source` stays as it is."""
    for f in _PROFILE_COPY:
        setattr(profile, f, getattr(source, f))
    review = session.get(ArtistReview, source.id)
    if review is not None:
        session.add(ArtistReview(artist_id=profile.id, **{f: getattr(review, f) for f in _REVIEW_COPY}))


def rebuild_artist_profiles(session: Session) -> dict[str, int]:
    """Refresh track artist keys and aggregate ArtistProfile rows from tracks."""
    with _LOCK:
        return _rebuild(session)


def rebuild_quietly(session: Session) -> dict[str, int] | None:
    """The rebuild after a names run or a switch change: a failure is logged and rolled back, never raised (as the
    scan's rebuild); the next rebuild puts the keys right."""
    try:
        return rebuild_artist_profiles(session)
    except Exception:  # noqa: BLE001 - the names run or the switch already committed
        logger.exception("artist_rebuild_failed")
        session.rollback()
        return None


def _rebuild(session: Session) -> dict[str, int]:
    tracks = session.exec(
        select(Track).where(Track.missing == False)  # noqa: E712
    ).all()

    joint = joint_members(session)
    keys = _keys(session, tracks, joint)
    previous = {t.id: t.artist_normalized for t in tracks}
    buckets: dict[str, Counter[str]] = {}
    updated_tracks = 0
    now = datetime.now(UTC)

    for track in tracks:
        normalized, canonical = keys[track.id]
        if track.artist_normalized != normalized:
            track.artist_normalized = normalized
            session.add(track)
            updated_tracks += 1
        if normalized is None:
            continue
        buckets.setdefault(normalized, Counter())[canonical] += 1
        for key, spelling in joint.get(track.id, ())[1:]:  # the other artists of a collaboration folder
            buckets.setdefault(key, Counter())[spelling] += 1

    existing = {
        profile.normalized_name: profile
        for profile in session.exec(select(ArtistProfile)).all()
    }
    # The copy runs only when the key set changes: act keys now (switch on), or tracks coming from act keys.
    carry = None
    if any(k is not None and k.startswith(ACT_PREFIX) for k in [*buckets, *previous.values()]):
        carry = carry_sources(previous, {tid: key for tid, (key, _) in keys.items()})
    carried = 0

    created = 0
    updated_profiles = 0
    for normalized_name, names in buckets.items():
        profile = existing.get(normalized_name)
        if profile is None and not normalized_name.startswith(ACT_PREFIX):
            # Re-key an unambiguous legacy ASCII-only profile without losing enrichment (never an act profile).
            legacy = [p for key, p in existing.items() if key not in buckets and not key.startswith(ACT_PREFIX)
                      and normalize_primary_artist_name(p.canonical_name) == normalized_name]
            if len(legacy) == 1:
                profile = legacy[0]
                existing.pop(profile.normalized_name)
                profile.normalized_name = normalized_name
                existing[normalized_name] = profile
        if carry is not None:
            old = carry.sources.get(normalized_name)
            # An old act key still in use keeps its finding to itself; today's key may be shared with the act.
            if old is not None and old != normalized_name and (old not in buckets or not old.startswith(ACT_PREFIX)) \
                    and old in existing:
                if profile is None:
                    existing[normalized_name] = _copy(session, existing[old], normalized_name,
                                                      names.most_common(1)[0][0], sum(names.values()))
                    carried += 1
                    continue
                # An act profile that holds nothing is filled in place (a member of a collaboration folder whose
                # finding sat on the joint profile); a finding or a review is never overwritten.
                if normalized_name.startswith(ACT_PREFIX) and _holds_nothing(session, profile):
                    _fill(session, profile, existing[old])
                    carried += 1
        if profile is None:
            profile = ArtistProfile(
                normalized_name=normalized_name,
                canonical_name=names.most_common(1)[0][0],
                track_count=sum(names.values()),
            )
            created += 1
        else:
            profile.canonical_name = names.most_common(1)[0][0]
            profile.track_count = sum(names.values())
            profile.updated_at = now
            updated_profiles += 1
        session.add(profile)

    for normalized_name, profile in existing.items():
        if normalized_name in buckets:
            continue
        if profile.track_count != 0:
            profile.track_count = 0
            profile.updated_at = now
            session.add(profile)
            updated_profiles += 1

    session.commit()
    return {
        "tracks_seen": len(tracks),
        "tracks_updated": updated_tracks,
        "artists_seen": len(buckets),
        "artists_created": created,
        "artists_updated": updated_profiles,
        "artists_carried": carried,
        "artists_merged": len(carry.merges) if carry else 0,
        "artists_split": len(carry.splits) if carry else 0,
    }
