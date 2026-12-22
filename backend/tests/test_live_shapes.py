"""live_shapes: what the slices of the live connections agree on (synthetic only: every name, id and title is made up)."""
import re
import uuid

import pytest

from app.services import auto_link, identity_sync, source_keys
from app.services.identity_library import PROVIDERS
from app.services.streaming_sync import live_shapes as shapes, readers
from tests.test_auto_link import add, make_db

VIDEO, TRACK = 'youtube:video:aaaaaaaaaa1', 'spotify:track:0000000000000000000001'


def item(key=VIDEO, title='Aster - Signal', duration_ms=433500, **fields):
    empty = dict.fromkeys(('alt_key', 'artist', 'uploader', 'album', 'isrc', 'url', 'music', 'details_at'))
    return {'id': 1, 'key': key, 'title': title, 'duration_ms': duration_ms, 'read_at': 0, 'expires_at': 0, **empty, **fields}


def test_milliseconds_become_seconds_once():
    assert shapes.as_record(item())['dur'] == 433.5
    assert shapes.as_record(item(duration_ms=None))['dur'] is None and shapes.as_record(item(duration_ms=0))['dur'] is None
    # Field for field the record auto_link.load gives the catalogue's copy of the same track, but for the two fields
    # that only a record of the catalogue has.
    db = make_db()
    add(db, TRACK, title='Signal', artist='Aster', dur=433.5, isrc='ZZABC2600001', album='Night Works')
    add(db, VIDEO, title='Aster - Signal', artist=None, dur=433.5, uploader='Nightlabel')
    loaded = auto_link.load(db)
    live = [item(TRACK, 'Signal', artist='Aster', isrc=shapes.isrc('zz-abc-26-00001'), album='Night Works'), item(uploader='Nightlabel')]
    for record in map(shapes.as_record, live):
        stored = loaded[record['id']]
        assert record == {k: v for k, v in stored.items() if k not in ('recording_id', 'live')}


def test_an_id_is_always_service_qualified():
    assert shapes.remote_key('youtube', 'video', 'aaaa-aaaa_1') == 'youtube:video:aaaa-aaaa_1'
    assert shapes.remote_key('spotify', 'episode', '01') == 'spotify:episode:01'
    assert shapes.remote_key('youtube', 'playlist', 'PLmadeup') == 'youtube:playlist:PLmadeup'
    assert [shapes.likes_key(service) for service in shapes.SERVICES] == ['youtube:likes', 'spotify:likes']
    for wrong in (('youtube', 'video', ''), ('youtube', 'video', None), ('youtube', 'video', VIDEO), ('youtube', 'track', '01'),
                  ('spotify', 'video', '01'), ('soundcloud', 'track', '01'), ('spotify', 'track', 'a b'), ('spotify', 'track', '01\n')):
        with pytest.raises(ValueError):
            shapes.remote_key(*wrong)
    with pytest.raises(ValueError):
        shapes.likes_key('soundcloud')
    record = shapes.as_record(item(TRACK))
    assert (record['id'], record['service']) == (TRACK, 'spotify')
    # The same ids and names as the identity library's, so an imported record and a live item meet by id.
    for service, name in shapes.SERVICES.items():
        assert name == PROVIDERS[service]['label']
        songs = {f'{service}:{kind}:' for kind in shapes._KINDS[service] if kind != 'playlist'}
        assert songs == {*PROVIDERS[service]['songs'], *PROVIDERS[service]['episodes']}
    assert shapes.new_conn() != shapes.new_conn() and uuid.UUID(shapes.new_conn())


def test_an_isrc_of_another_shape_is_none():
    assert shapes.isrc('ZZABC2600001') == shapes.isrc(' zz-abc-26-00001 ') == 'ZZABC2600001'
    for other in (None, '', 12, 'ZZABC260000', 'ZZABC26000011', '12ABC2600001', 'ZZABC26000O1', 'not one'):
        assert shapes.isrc(other) is None


def test_twenty_minutes_is_long_form():
    cases = [('Signal', 1199999, 'track'), ('Signal', 1200000, 'long_form'), ('Signal', None, 'track'), (None, None, 'track'),
             ('Aster DJ Set', 300000, 'long_form'), ('Signal (DJ mix)', None, 'long_form'), ('Signal (Extended Mix)', 300000, 'track')]
    for title, duration_ms, expected in cases:
        assert shapes.kind(title, duration_ms) == expected == readers._kind(title, duration_ms)
        row = {'id': 1, 'title': title, 'duration': duration_ms and duration_ms / 1000}
        assert identity_sync._local_item(row, 'local:1')['kind'] == expected
    # Read from the title as written: what is taken off as a label still counts.
    cut = shapes.as_record(item(title='Aster - Signal | Night DJ Set'))
    assert (cut['title'], cut['kind']) == ('Aster - Signal', 'long_form')
    assert shapes.as_record(item('spotify:episode:01', 'Signal'))['kind'] == 'episode'


@pytest.mark.parametrize('title,prepared', [
    ('PREMIERE: Aster - Signal', 'Aster - Signal'),
    ('Premiere | Aster - Signal', 'Aster - Signal'),
    ('PREMIERE: Aster - Signal (Zed Remix) | Nightlabel', 'Aster - Signal (Zed Remix)'),
    ('Aster - Signal | Nightlabel', 'Aster - Signal'),
    ('Aster – Signal // Nightlabel', 'Aster – Signal'),
    ('Aster - Signal | Nightlabel | 2026', 'Aster - Signal'),
    # no «Artist - Title» remains
    ('PREMIERE: Signal', 'PREMIERE: Signal'),
    ('Signal | Nightlabel', 'Signal | Nightlabel'),
    ('Signal - Zed Remix | Nightlabel', 'Signal - Zed Remix | Nightlabel'),
    ('01 - Signal // Nightlabel', '01 - Signal // Nightlabel'),
    ('Nightlabel | Aster - Signal', 'Nightlabel | Aster - Signal'),
    # a trailing part that names a version is no label
    ('Aster - Signal | Zed Remix', 'Aster - Signal | Zed Remix'),
    ('Aster - Signal // Live', 'Aster - Signal // Live'),
    # neither form
    ('Aster - Signal', 'Aster - Signal'),
    ('Aster - Premiere', 'Aster - Premiere'),
    ('Aster - Signal https://nightlabel.example', 'Aster - Signal https://nightlabel.example'),
    ('', ''), (None, ''),
])
def test_premiere_and_label_are_taken_off_only_around_artist_and_title(title, prepared):
    assert shapes.as_record(item(title=title))['title'] == prepared
    assert shapes.as_record(item(TRACK, title))['title'] == (title or '')   # YouTube only
    if prepared == 'Aster - Signal':
        local = {**shapes.as_record(item(title='Signal', artist='Aster')), 'id': 'local:1', 'service': 'local'}
        assert source_keys.RemoteIndex([shapes.as_record(item(title=title))]).pairs(local)[VIDEO][0] == 'artist_in_title'


def test_every_code_has_greek():
    greek, blanks = re.compile(r'[\u0370-\u03ff]'), {'service', 'name', 'done', 'total', 'n', 'time', 'when'}
    families = {'attempt': shapes.ATTEMPT_STATES, 'sign-in': shapes.SIGN_IN_FAILURES, 'list': shapes.LIST_STATES, 'count': shapes.COUNTS,
                'sure': shapes.WHY_SURE, 'maybe': shapes.WHY_MAYBE, 'decision': shapes.DECISIONS, 'compare': shapes.COMPARE,
                'refusal': {code: phrase for code, (_, phrase) in shapes.REFUSALS.items()},
                'ends': shapes.SIGN_IN_ENDS, **{state: row.reasons for state, row in shapes.STATES.items()},
                **{f'for {service}': own for service, own in shapes.FOR_SERVICE.items()}}
    # Only these say nothing: the page shows its next step, its numbers or its rows, or the failure's own code speaks.
    assert {(family, code) for family, codes in families.items() for code, phrase in codes.items() if not phrase} == {
        ('attempt', 'done'), ('attempt', 'failed'), ('list', 'ok'), ('compare', 'ready')}
    phrases = [phrase for codes in families.values() for phrase in codes.values() if phrase]
    phrases += [text for row in shapes.STATES.values() for text in (row.lead, row.button) if text]
    for phrase in phrases:
        assert greek.search(phrase) and set(re.findall(r'{(\w*)}', phrase)) <= blanks, phrase
    assert list(shapes.STATES) == ['disconnecting', 'running', 'not_connected', 'needs_attention', 'paused', 'ready']
    assert all(row.button and (row.lead or row.reasons) for row in shapes.STATES.values())
    told = {code for row in shapes.STATES.values() for code in row.reasons}   # a service only words what all of them can say
    assert all(service in shapes.SERVICES and set(own) <= told for service, own in shapes.FOR_SERVICE.items())
    assert 'secret' not in shapes.FOR_SERVICE['spotify']['bad_client'] and shapes.SIGN_IN_WARNING == 14
    assert not set(shapes.WHY_SURE) & set(shapes.WHY_MAYBE) and set(shapes.ENTRY_STATES.values()) <= set(shapes.COUNTS)

    # Every answer of a service ends in a code the user can be told, and the lookup finds each row of the table.
    told = {'sign_in': shapes.STATES['needs_attention'].reasons, 'setup': shapes.STATES['needs_attention'].reasons,
            'one_list': {'unreadable': shapes.LIST_STATES['unreadable']}}
    for row in shapes.OUTCOMES:
        assert told.get(row.name, shapes.STATES['paused'].reasons)[row.reason]
        for service in [row.service] if row.service else shapes.SERVICES:
            for status in (418,) if row.status is None else row.status:
                assert shapes.outcome(service, status, [row.said] if row.said else (), bool(row.on_list)) is row
    # The reason decides, not the status alone, and the day's quota before the pace.
    assert shapes.outcome('youtube', 403, ['somethingNew']).name == 'unknown'
    assert shapes.outcome('youtube', 429, ['RATE_LIMIT_EXCEEDED', 'quotaExceeded']).name == 'quota'
    assert shapes.outcome('youtube', 404, on_list=True).name == 'unknown'
    assert shapes.outcome('spotify', 404).name == 'unknown'
