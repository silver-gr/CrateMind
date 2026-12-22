"""Which file of the library a live entry is: ✓ (the same track, on strong evidence), ? (likely) or nothing.

Plan `.omc/plans/2026-12-22-connections-pull-and-compare.md` §6 (slice L3; the letters below are its steps). Pure: no
database, no store, no network, no clock; it changes nothing it is given. The rules are source_keys' and auto_link's,
used as they are, and stricter where a wrong ✓ was reproduced: every reading of a file must agree on the version, a
YouTube channel is no performer, and an artist nobody names is no evidence.

`match` takes all the entries of a comparison, or one of them after an answer. One entry alone gets the row the whole
comparison gives it, but for a similar title (A5): there a file is a lead for its closest entry only, and only when it
matches no entry at all. So a lone entry that comes back as `similar_title` may lose that lead in the next comparison.
"""
from __future__ import annotations

import re
from collections import defaultdict
from collections.abc import Iterable, Mapping
from functools import cache
from typing import NamedTuple

from .. import source_keys
from ..auto_link import MAX_DELTA, REVIEW_DELTA
from ..identity_library import UPLOADER_SERVICES
from .live_shapes import Item, Link, as_record


class Library(NamedTuple):
    """The identity library as the matcher reads it, all three parts from one read-only transaction. A pair is two
    record ids, in either order; one whose record is not in `records` is allowed."""
    records: Mapping[str, dict]            # auto_link.load(db): every record by its id, current or not
    # What he refused, the sources auto_link._Recordings reads: `canonical_blocks` with reason human_rejection or
    # historical_rejection, `candidates` with previously_rejected among the conflicts of evidence_json, and
    # `identity_acceptances` with a revoked_at.
    refused: Iterable[tuple[str, str]]
    # The links he made: `identity_acceptances` with method manual_identity_confirmation and no revoked_at.
    by_hand: Iterable[tuple[str, str]]


# D: the tightest first; the text rules in source_keys' own order.
_RANK = {rule: i for i, rule in enumerate((
    'answer', 'by_hand', 'same_id', *(rule for rule in source_keys.LINK_RULES if rule not in source_keys.TITLE_ONLY_RULES),
    'fold', *source_keys.TITLE_ONLY_RULES, 'version', 'fuzzy'))}
# The words that make another version and that source_keys does not know, as source_keys.norm leaves them.
_OTHER_VERSION = re.compile(r'\b(?:spee?d ?up|slowed|reverb(?:ed)?|nightcore|a ?capp?ella|karaoke|re ?recorded|8d|clean|dirty|'
                            r'club|lo ?fi|bass ?boosted|432 ?hz|reaction)\b')


class _Candidate(NamedTuple):
    """A file for an entry; the first four fields are the order of D."""
    unsure: bool
    rank: int
    distance: float                        # delta, and last of its rule when a length is unknown
    entity_id: str
    why: str
    delta: float | None


def _candidate(entry, file, rule, sure, why):
    delta = _delta(entry, file)
    return _Candidate(not sure, _RANK[rule], float('inf') if delta is None else delta, file['id'], why, delta)


def _delta(a, b):
    return None if a['dur'] is None or b['dur'] is None else round(abs(a['dur'] - b['dur']), 3)


def _version(record, title):
    """What tells versions apart: source_keys' marks for each reading, and the words above in the whole record. The
    artist is among them, because a file name or a video's title holds it and «Club Aster» is no club version."""
    said = source_keys.norm(' '.join((record['artist'], title, record['file_name'])))
    return source_keys.version_marks(record), set(_OTHER_VERSION.findall(said))


def _agree(entry, other):
    """The version check: the entry's title agrees with EVERY reading of the other side (a file's title and its name)."""
    return entry[1] == other[1] and all(source_keys.same_version(entry[0], [reading]) for reading in other[0])


def _judge(rule, delta, same_version, named=True, channel=False):
    """C for a rule on the texts, and for a fold: (sure, why), or None. Both limits are inclusive."""
    near, close = delta is not None and delta <= MAX_DELTA, delta is not None and delta <= REVIEW_DELTA
    if rule == 'fuzzy':   # it has its own window
        return False, 'similar_title'
    if rule in source_keys.TITLE_ONLY_RULES or rule == 'version':
        return (False, 'other_version' if rule == 'version' else 'title_matches') if near else None
    if not same_version or not named:
        return (False, 'similar_title' if same_version else 'other_version') if close else None
    if delta is not None and not close:
        return None
    if channel:
        return False, 'channel_name'
    if delta is None:
        return False, 'length_unknown'
    if not near:
        return False, 'other_length'
    return True, 'imported' if rule == 'fold' else 'same_track'


def _by_text(tracks, files):
    """A1, A2 and A5, each file's texts against the entries': (entry's key, file, rule, named, channel). `named`: the
    artist that somebody names is part of what matched. `channel`: the artist was the name of an ordinary channel."""
    index = source_keys.RemoteIndex(tracks)
    channels = source_keys.RemoteIndex([
        {**record, 'artist': record['uploader']} for record in tracks
        if record['uploader'] and not record['artist'] and len(source_keys.parse_title(record['title'])['segments']) < 2])
    for file in files:
        direct, by_channel = index.pairs(file), channels.pairs(file) if channels.records else {}
        for side, pairs in ((index, direct), (channels, by_channel)):
            for key, (rule, _) in pairs.items():
                named = rule != 'same_words' or bool(
                    {words for words, artist in source_keys.bags(side.records[key]) if artist} & {words for words, _ in source_keys.bags(file)})
                if rule != 'title_only':
                    yield key, file, rule, named, side is channels
        lead = None if direct or by_channel else index.fuzzy(file)
        if lead and lead[2]:
            yield lead[0], file, 'fuzzy', True, False


class _Library:
    """The snapshot by recording: what each one holds, and what he refused or linked by hand."""

    def __init__(self, library):
        # The artist of an imported YouTube record is the channel that uploaded it, no performer.
        self.records = {sid: {**r, 'artist': ''} if r['service'] in UPLOADER_SERVICES else r for sid, r in library.records.items()}
        self.members, self.files, self.refused = defaultdict(set), defaultdict(list), defaultdict(set)
        for sid, record in self.records.items():
            self.members[record['recording_id']].add(sid)
            if record['live'] and record['service'] == 'local':
                self.files[record['recording_id']].append(record)
        for left, right in library.refused:
            self.refused[left].add(right)
            self.refused[right].add(left)
        self.by_hand = {frozenset(pair) for pair in library.by_hand}
        self.version = cache(lambda sid: _version(self.records[sid], self.records[sid]['title']))

    def recording(self, sid):
        return self.records[sid]['recording_id']

    def songs(self):
        """A4: the current imported records by fold rule and key, but for those that can change nothing, because their
        recording holds no file and nothing he refused."""
        matter = self.files.keys() | {self.recording(sid) for sid in self.refused if sid in self.records}
        songs = defaultdict(list)
        for record in self.records.values():
            if not record['live'] or record['service'] == 'local' or record['dur'] is None or record['recording_id'] not in matter:
                continue
            for rule, keys in source_keys.fold_keys(record).items():
                for key in keys:
                    songs[rule, key].append(record)
        return songs

    def by_id(self, record, entry, version):
        """A3: the files of the entry's own record. An accepted link has settled the lengths, one he made by hand also
        the version."""
        for file in self.files[record['recording_id']] if record['live'] else ():
            if frozenset((record['id'], file['id'])) in self.by_hand:
                yield _candidate(entry, file, 'by_hand', True, 'confirmed')
            elif entry['kind'] == file['kind'] == 'track':
                agree = _agree(version, self.version(file['id']))
                yield _candidate(entry, file, 'same_id', agree, 'imported' if agree else 'other_version')

    def by_copy(self, record, entry, version):
        """A4: the files of another copy of the song, which must be the same version too; measured against the entry."""
        for file in self.files[record['recording_id']]:
            agree = _agree(version, self.version(record['id'])) and _agree(version, self.version(file['id']))
            verdict = _judge('fold', _delta(entry, file), agree) if file['kind'] == 'track' else None
            if verdict:
                yield _candidate(entry, file, 'fold', *verdict)

    def refuses(self, recording, others):
        """B: he refused one of these other records for a member of this recording. A pair inside it does not count:
        what the catalogue holds together today was accepted after any such refusal."""
        own = self.members[recording]
        return any(self.refused[sid] & (others - own) for sid in own & self.refused.keys())

    def choice(self, number, candidates):
        """D: the first one, a question when what is sure is two different recordings and he has settled neither."""
        best = min(candidates)
        sure, why = not best.unsure, best.why
        if sure and why != 'confirmed' and len({self.recording(c.entity_id) for c in candidates if not c.unsure}) > 1:
            sure, why = False, 'two_files'
        return Link(item_id=number, entity_id=best.entity_id, sure=sure, why=why, delta=best.delta)


def match(items: Iterable[Item], library: Library, answers: Mapping[tuple[int, str], str]) -> list[Link]:
    """At most one link for each entry, in the order of `items`; an entry without one was not found.

    `answers` is {(Item["id"], entity_id): "same" or "different"}, only those that still count (§3). Which entries are
    compared at all (`music`, what is available) is the caller's choice."""
    entries = {item['key']: (item, as_record(item)) for item in items}
    catalogue = _Library(library)
    said = defaultdict(list)
    for (number, sid), decision in answers.items():
        if sid in catalogue.records:
            said[number, decision].append(catalogue.records[sid])

    # The version words are read from the title as the service has it, before a label was taken off.
    version = cache(lambda key: _version(entries[key][1], entries[key][0]['title'] or ''))
    # Long form matches nothing, on either side.
    tracks = [entry for _, entry in entries.values() if entry['kind'] == 'track']
    files = [file for group in catalogue.files.values() for file in group if file['kind'] == 'track']
    texts = defaultdict(list)
    for key, file, rule, named, channel in _by_text(tracks, files):
        entry = entries[key][1]
        verdict = _judge(rule, _delta(entry, file), _agree(version(key), catalogue.version(file['id'])), named, channel)
        if verdict:
            texts[key].append(_candidate(entry, file, rule, *verdict))
    songs = catalogue.songs()

    links = []
    for key, (item, entry) in entries.items():
        same = [catalogue.records[sid] for sid in (key, item['alt_key']) if sid in catalogue.records]
        copies = {}
        if entry['kind'] == 'track' and entry['dur'] is not None:
            copies = {r['id']: r for rule, keys in source_keys.fold_keys(entry).items() for k in keys
                      for r in songs.get((rule, k), ()) if _delta(entry, r) <= MAX_DELTA}
        candidates = [*texts[key], *(c for record in same for c in catalogue.by_id(record, entry, version(key))),
                      *(c for record in copies.values() for c in catalogue.by_copy(record, entry, version(key)))]

        # B: his «Όχι» here goes for the whole recording; what the catalogue refused, unless it holds the two together.
        others = {key, item['alt_key']}.union(*(catalogue.members[r['recording_id']] for r in (*same, *copies.values())))
        together = {record['recording_id'] for record in same}
        gone = {file['recording_id'] for file in said[item['id'], 'different']}
        gone |= {recording for recording in {catalogue.recording(c.entity_id) for c in candidates} - together
                 if catalogue.refuses(recording, others)}
        candidates = [c for c in candidates if catalogue.recording(c.entity_id) not in gone]
        # His «Ναι» names this very file, so no rule and no refusal of another record stands above it.
        candidates += [_candidate(entry, file, 'answer', True, 'confirmed') for file in said[item['id'], 'same']
                       if file['live'] and file['service'] == 'local']
        if candidates:
            links.append(catalogue.choice(item['id'], candidates))
    return links
