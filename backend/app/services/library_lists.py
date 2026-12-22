"""«Λίστες» of the Library page: the imported lists by date and the Likes by month (`GET /api/identity/lists`), and one
list with its tracks (`GET /api/identity/list`).

Read only, from the identity library alone; no file-system call and nothing of a live connection. The rules:

- **Which lists:** the everyday view (`collection_consolidation.active_rows`): no list a newer import continues.
- **Its day:** the day the service says it was made (SoundCloud), its own or that of a list it continues; else the
  earliest day a track was added (Spotify gives nothing better, `made` false). A date before 2006 is a service's word
  for "unknown" (Spotify writes 1970).
- **Older:** once a file import holds lists of a service, that service's lists from any other account are `older`: on the
  owner's library those are transfer accounts, 360 lists all "made" on two days of 2026.
- **Likes** of a service are one list, `likes:<service>`: each recording once, on its earliest day, newest first and the
  undated last. They come from the imported accounts when there are any; the others' Likes stay among the older lists.
- **A file:** a current local record of the same recording, one that is present before one marked absent.
"""
from __future__ import annotations

import json
import re

from .identity_library import PROVIDERS, current_local_predicate

LIKES = 'likes:'
_DAY = re.compile(r'(20(?:0[6-9]|[1-9]\d)-\d\d-\d\d)')
_HOST = re.compile(r'^https://([^/?#]+)/')


def _day(value):
    match = _DAY.match(value or '')
    return match[1] if match else None


def _link(service, link):
    match = _HOST.match(link or '')
    return link if match and match[1] in PROVIDERS.get(service, {}).get('hosts', ()) else None


def _files(db):
    """recording -> the catalog id of its file."""
    rows = db.execute("SELECT e.recording_id,e.local_track_id FROM entities e WHERE " + current_local_predicate() +
                      " ORDER BY COALESCE(json_extract(e.metadata_json,'$.missing'),0)!=0 DESC,e.local_track_id DESC")
    return {r[0]: r[1] for r in rows}   # the last one written wins: present, then the lowest id


def _entries(db, ids):
    """collection -> its entries in order, as (record id, recording, day added)."""
    found = {cid: [] for cid in ids}
    for r in db.execute('SELECT m.collection_id,m.entity_id,e.recording_id,m.added_at FROM memberships m '
                        'JOIN entities e ON e.id=m.entity_id WHERE m.collection_id IN (SELECT value FROM json_each(?)) '
                        'ORDER BY m.collection_id,m.position', (json.dumps(sorted(ids)),)):
        found[r[0]].append((r[1], r[2], _day(r[3])))
    return found


def _view(db):
    """(the ordinary lists, service -> the lists its Likes come from), each a dict with what a list needs."""
    from .collection_consolidation import active_rows
    provenance = {r[0]: json.loads(r[1]) for r in db.execute('SELECT id,provenance_json FROM collections')}
    rows = []
    for row in active_rows(db):
        names = row['source_services']
        service = 'cratemind' if 'cratemind' in names or not names else names[0]
        origins, waiting = [], [row['id'], *row['source_ids']]
        while waiting:
            cid = waiting.pop()
            if cid in provenance and cid not in origins:
                origins.append(cid)
                waiting += provenance[cid].get('supersedes_collection_ids') or []
        snapshots = [provenance[cid].get('source_snapshot') or {} for cid in origins]
        rows.append({'id': row['id'], 'name': row['name'], 'service': service, 'likes': row['kind'] == 'likes',
                     'imported': provenance[row['id']].get('route') == 'file-import',
                     'made': min(filter(None, (_day(s.get('created_at')) for s in snapshots)), default=None),
                     'link': next(filter(None, (_link(service, s.get('permalink_url')) for s in snapshots)), None)})
    imported = {r['service'] for r in rows if r['imported']}
    for r in rows:
        r['older'] = r['service'] in imported and not r['imported']
    likes = {}
    for service in PROVIDERS:
        mine = [r for r in rows if r['likes'] and r['service'] == service]
        chosen = [r for r in mine if not r['older']] or mine
        if chosen:
            likes[service] = [r['id'] for r in chosen]
    taken = {cid for ids in likes.values() for cid in ids}
    return [r for r in rows if r['id'] not in taken], likes


def _liked(entries):
    """The entries of a service's Likes lists as one: a recording once, on its earliest day."""
    first = {}
    for sid, recording, day in (e for part in entries for e in part):
        known = first.get(recording)
        if known is None or day and (known[2] is None or day < known[2]):
            first[recording] = (sid, recording, day)
    return sorted(first.values(), key=lambda e: e[2] or '', reverse=True)


def _head(row, entries, files):
    day = row['made'] or min(filter(None, (e[2] for e in entries)), default=None)
    return {'id': row['id'], 'name': row['name'], 'service': row['service'], 'day': day, 'made': row['made'] is not None,
            'count': len(entries), 'files': sum(e[1] in files for e in entries), 'older': row['older']}


def overview(db):
    rows, likes = _view(db)
    files = _files(db)
    entries = _entries(db, [r['id'] for r in rows] + [cid for ids in likes.values() for cid in ids])
    liked = []
    for service, ids in likes.items():
        tracks = _liked(entries[cid] for cid in ids)
        months = {}
        for _sid, recording, day in tracks:
            if day:
                month = months.setdefault(day[:7], [0, 0])
                month[0] += 1
                month[1] += recording in files
        liked.append({'id': LIKES + service, 'service': service, 'count': len(tracks), 'files': sum(e[1] in files for e in tracks),
                      'undated': sum(e[2] is None for e in tracks), 'months': [[m, *months[m]] for m in sorted(months)]})
    liked.sort(key=lambda r: -r['count'])
    lists = [_head(r, entries[r['id']], files) for r in rows]
    lists.sort(key=lambda r: (r['name'] or '').casefold())
    lists.sort(key=lambda r: r['day'] or '', reverse=True)
    return {'likes': liked, 'lists': lists}


def one(db, list_id):
    """The list with its tracks, or None when the everyday view does not hold it (any more)."""
    rows, likes = _view(db)
    files = _files(db)
    if list_id.startswith(LIKES):
        service = list_id[len(LIKES):]
        if service not in likes:
            return None
        entries = _liked(_entries(db, likes[service]).values())
        head = {'id': list_id, 'name': 'Likes', 'service': service, 'kind': 'likes', 'day': None, 'made': False,
                'count': len(entries), 'files': sum(e[1] in files for e in entries), 'older': False, 'link': None}
    else:
        row = next((r for r in rows if r['id'] == list_id), None)
        if row is None:
            return None
        entries = _entries(db, [list_id])[list_id]
        head = {**_head(row, entries, files), 'kind': 'list', 'link': row['link']}
    records = {r['id']: r for r in db.execute(
        'SELECT id,service,title,artist,duration_ms,permalink FROM entities WHERE id IN (SELECT value FROM json_each(?))',
        (json.dumps(sorted({e[0] for e in entries})),))}
    shown = [{'recording_id': recording, 'title': records[sid]['title'], 'artist': records[sid]['artist']}
             for sid, recording, _day_added in entries]
    from .metadata_display import apply_recordings
    apply_recordings(db, shown)
    head['entries'] = [
        {'id': sid, 'service': records[sid]['service'], 'title': name['title'], 'artist': name['artist'], 'day': day,
         'duration_ms': records[sid]['duration_ms'], 'track_id': files.get(recording),
         'link': _link(records[sid]['service'], records[sid]['permalink'])}
        for (sid, recording, day), name in zip(entries, shown)]
    return head
