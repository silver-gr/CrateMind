"""«Πού το έχω» (`/where`): one row per recording and one mark per place, a file and each music service.

Plan `.omc/plans/2026-12-21-slice-3d-where-i-have-it.md` (slice 3d of the music-services plan). Read only: no write, no
cache across requests and no file-system call (an unplugged drive never turns a file mark off). Each request reads one
state of the identity library inside one read transaction. The rules are written once, in `_library` and `_pairs`, and
the rows, the marks, the filters, the counts and the proposals are all read from what they return:

- A **song record** of a service has an id with one of its song prefixes (`PROVIDERS`); episodes, `spotify:local:`
  entries and `unknown:` ids are no track of a service and make no mark, no row and no count.
- A **list counts** for service x when its `service` is x (never a CrateMind list, stand-in or local copy) and no file
  import supersedes it. While the library holds no list of x at all, every live song record of x counts.
- **F** («Αρχείο»): the recording has a current, non-retired local record. **S(x)**: a live song record of x in it is an
  entry of a list that counts for x. A **heart** on x: that entry is in a Likes list that counts for x.
- **Rows**: recordings that are not placeholders and have F or some S(x). **N**: the placeholders. **M**: recordings
  that are not placeholders, hold a live song record and have neither F nor any S(x).
- A **question mark** for a place a row lacks: a stored ACCEPTED, HIGH_CONFIDENCE or PROBABLE pair, in either
  orientation, between a current local record and a counting song record whose recording is not a placeholder, in two
  recordings, with no acceptance (active or undone) and no block outside the two soft reasons in either orientation,
  and no recorded conflict. A confirmed mark wins; the target is the first by class, higher score, service record id,
  file record id.
"""
from __future__ import annotations

import json
import re

from .identity_library import PROVIDERS, current_local_predicate, placeholder_ids, superseded_lists
from .text_fold import fold_text

FILTERS = ('all', 'service', 'file', 'both')
PAGE = 100
LIKELY = ('ACCEPTED', 'HIGH_CONFIDENCE', 'PROBABLE')   # in the order a target is chosen
SOFT_BLOCKS = ('insufficient_independent_evidence', 'hard_guard_or_near_tie')
_LINK = re.compile(r'^https://([^/?#]+)/')


def _library(db):
    """Every row's places (checks and question marks), the placeholders (N) and the recordings outside the lists (M)."""
    superseded = json.dumps(sorted(superseded_lists(db)))
    listed = {r[0] for r in db.execute('SELECT DISTINCT service FROM collections')}
    # `lists`: NULL outside every counting list of the record's own service, 0 in one, 1 in a counting Likes list.
    songs = {}
    for r in db.execute(
            "SELECT e.id,e.service,e.recording_id,e.title,e.artist,e.permalink,"
            "(SELECT max(c.kind='likes') FROM memberships m JOIN collections c ON c.id=m.collection_id "
            " WHERE m.entity_id=e.id AND c.service=e.service AND c.id NOT IN (SELECT value FROM json_each(?))) AS lists "
            "FROM entities e WHERE e.service IN (" + ','.join('?' * len(PROVIDERS)) + ") AND "
            "COALESCE(json_extract(e.metadata_json,'$.asset_lifecycle.state'),'')!='retired' ORDER BY e.id",
            (superseded, *PROVIDERS)):
        if r['id'].startswith(PROVIDERS[r['service']]['songs']):
            songs[r['id']] = {'id': r['id'], 'service': r['service'], 'recording': r['recording_id'],
                              'title': r['title'], 'artist': r['artist'], 'link': r['permalink'],
                              'counts': r['lists'] is not None or r['service'] not in listed, 'liked': r['lists'] == 1}
    files = {r['id']: dict(r) for r in db.execute(
        "SELECT e.id,e.recording_id AS recording,e.title,e.artist,json_extract(e.metadata_json,'$.missing') AS missing "
        "FROM entities e WHERE " + current_local_predicate() + " ORDER BY e.id")}
    placeholders = placeholder_ids(db)
    recordings = {}
    for e in (*files.values(), *songs.values()):
        rec = recordings.setdefault(e['recording'], {'id': e['recording'], 'files': [], 'songs': [], 'places': {}})
        rec['songs' if e['id'] in songs else 'files'].append(e)
    for rec in recordings.values():
        if rec['files']:
            rec['places']['local'] = {'mark': 'check', 'missing': all(bool(f['missing']) for f in rec['files'])}
        for s in rec['songs']:
            if s['counts']:
                place = rec['places'].setdefault(s['service'], {'mark': 'check', 'liked': False})
                place['liked'] = place['liked'] or s['liked']
    rows = {rid: rec for rid, rec in recordings.items() if rid not in placeholders and rec['places']}
    outside = {rid for rid, rec in recordings.items() if rid not in placeholders and rec['songs'] and not rec['places']}
    proposals = {}
    for r in _pairs(db):
        file, song = files.get(r['file']), songs.get(r['song'])
        if not file or not song or not song['counts'] or song['recording'] in placeholders \
                or file['recording'] == song['recording']:
            continue
        rank = (LIKELY.index(r['class']), -r['score'], song['id'], file['id'])
        for rid, place in ((song['recording'], 'local'), (file['recording'], song['service'])):
            if place not in rows[rid]['places'] and rank < proposals.get((rid, place), (len(LIKELY),)):
                proposals[rid, place] = rank
    for (rid, place), rank in proposals.items():
        rows[rid]['places'][place] = {'mark': 'maybe', 'id': rank[2], 'candidate': rank[3]}
    return rows, placeholders, outside


def _pairs(db):
    """The stored likely pairs, file end first, that no acceptance, hard block or recorded conflict guards."""
    pair = '((x.left_id=p.{a} AND x.right_id=p.{b}) OR (x.left_id=p.{b} AND x.right_id=p.{a}))'
    branch = ("SELECT p.{a} AS file,p.{b} AS song,p.class,p.score FROM candidates p JOIN entities f ON f.id=p.{a} "
              "WHERE p.class IN (" + ','.join('?' * len(LIKELY)) + ") AND f.service='local' "
              "AND COALESCE(json_array_length(p.evidence_json,'$.conflicts'),0)=0 "
              "AND NOT EXISTS(SELECT 1 FROM identity_acceptances x WHERE " + pair + ") "
              "AND NOT EXISTS(SELECT 1 FROM canonical_blocks x WHERE " + pair +
              " AND (x.reason IS NULL OR x.reason NOT IN (" + ','.join('?' * len(SOFT_BLOCKS)) + ")))")
    query = branch.format(a='left_id', b='right_id') + ' UNION ALL ' + branch.format(a='right_id', b='left_id')
    return db.execute(query, (*LIKELY, *SOFT_BLOCKS) * 2).fetchall()


def _entity(rec):
    """The record a row opens: the lowest-id current file, else the lowest-id counting song record in PROVIDERS order."""
    if rec['files']:
        return rec['files'][0]
    for service in PROVIDERS:
        found = [s for s in rec['songs'] if s['service'] == service and s['counts']]
        if found:
            return min(found, key=lambda s: s['id'])


def _link(rec, service):
    """A counting record's stored https link on one of the service's own hosts, a liked one first, then by id."""
    for s in sorted((s for s in rec['songs'] if s['service'] == service and s['counts']),
                    key=lambda s: (not s['liked'], s['id'])):
        match = _LINK.match(s['link'] or '')
        if match and match[1] in PROVIDERS[service]['hosts']:
            return s['link']
    return None


def _in(rec, chosen):
    """«Όλα», «Μόνο σε υπηρεσία», «Μόνο αρχείο», «Αρχείο & υπηρεσία»; a question mark moves no row between them."""
    file = rec['places'].get('local', {}).get('mark') == 'check'
    service = any(p['mark'] == 'check' for k, p in rec['places'].items() if k != 'local')
    return (chosen == 'all' or chosen == 'service' and service and not file or chosen == 'file' and file and not service
            or chosen == 'both' and file and service)


def _liked(rec):
    return any(p.get('liked') for k, p in rec['places'].items() if k != 'local')


def _shown(rec, place):
    value = rec['places'].get(place)
    if value and value['mark'] == 'check' and place != 'local':
        return {'mark': 'check', 'liked': value['liked'], 'link': _link(rec, place)}
    return dict(value) if value else None


def places(db, filter='all', likes=False, q='', offset=0):
    """One page of «Πού το έχω»: the rows of `filter` after the search and «Μόνο Likes», 100 from `offset` (an offset
    past the end is the last page's), the count of each filter, how many rows of `filter` carry a question mark, and N
    and M for the whole library."""
    if filter not in FILTERS:
        raise ValueError(filter)
    if likes and filter == 'file':   # a file on no service has no heart: «Μόνο αρχείο» is off while «Μόνο Likes» is on
        filter = 'all'
    from .metadata_display import apply_recordings
    db.execute('BEGIN')
    try:
        rows, placeholders, outside = _library(db)
        names = {r[0]: (r[1], r[2]) for r in db.execute('SELECT recording_id,title,artist FROM canonical_recordings')}
        words = fold_text(q).split()
        chosen = []
        for rec in rows.values():
            stored = names.get(rec['id'], (None, None))
            if words:
                text = fold_text(' '.join(v or '' for e in (*rec['files'], *rec['songs']) for v in (e['title'], e['artist']))
                                 + ' ' + ' '.join(v or '' for v in stored))
                if not all(word in text for word in words):
                    continue
            if likes and not _liked(rec):
                continue
            entity = _entity(rec)
            rec['entity'] = entity['id']
            rec['title'] = stored[0] if (stored[0] or '').strip() else entity['title']
            rec['artist'] = stored[1] if (stored[1] or '').strip() else entity['artist']
            chosen.append(rec)
        counts = {key: sum(_in(rec, key) for rec in chosen) for key in FILTERS}
        shown = [rec for rec in chosen if _in(rec, filter)]

        def order(rec):
            artist, title = fold_text(rec['artist'] or '').strip(), fold_text(rec['title'] or '').strip()
            return not artist, artist, not title, title, rec['id']
        shown.sort(key=order)
        total = len(shown)
        offset = min(offset, (total - 1) // PAGE * PAGE) if total else 0
        page = shown[offset:offset + PAGE]
        services = [s for s, spec in PROVIDERS.items()
                    if spec['original'] or any(rec['places'].get(s, {}).get('mark') == 'check' for rec in rows.values())]
        named = apply_recordings(db, [{'recording_id': rec['id'], 'title': rec['title'], 'artist': rec['artist']} for rec in page])
        items = [{'recording_id': rec['id'], 'entity_id': rec['entity'], 'title': name['title'], 'artist': name['artist'],
                  'places': {place: _shown(rec, place) for place in ('local', *services)}} for rec, name in zip(page, named)]
        return {'places': ['local', *services], 'filter': filter, 'likes': likes, 'q': q, 'offset': offset, 'limit': PAGE,
                'total': total, 'counts': counts,
                'maybe': sum(any(p['mark'] == 'maybe' for p in rec['places'].values()) for rec in shown),
                'placeholders': len(placeholders), 'outside': len(outside), 'items': items}
    finally:
        db.execute('ROLLBACK')
