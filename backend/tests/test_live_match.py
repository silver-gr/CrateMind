"""live_match: which file of the library a live entry is, and library_stamp.identity_stamp (synthetic only: every artist,
title, label and file name is made up)."""
import json
import random
import sqlite3
import time

import pytest

from app.services import auto_link, library_stamp, manual_identity
from app.services.streaming_sync import live_shapes as shapes
from app.services.streaming_sync.live_match import Library, match
from tests.test_auto_link import add, make_db

VIDEO, TRACK, OTHER = 'youtube:video:aaaaaaaaaa1', 'spotify:track:t1', 'spotify:track:t2'
SURE, IMPORTED, CONFIRMED = ('✓', 'same_track'), ('✓', 'imported'), ('✓', 'confirmed')


def maybe(why): return '?', why


def video(title, seconds=300.0, id=1, key=VIDEO, **fields):
    """A video of a channel that is no performer, unless `artist` says that it is «X - Topic»."""
    empty = dict.fromkeys(('alt_key', 'artist', 'album', 'isrc', 'url', 'music', 'details_at'))
    return {'id': id, 'key': key, 'title': title, 'duration_ms': seconds and round(seconds * 1000), 'uploader': 'Nightlabel',
            'read_at': 0, 'expires_at': 0, **empty, **fields}


def track(artist, title, seconds=300.0, id=1, key=TRACK, **fields):
    return video(title, seconds, id, key, **{'artist': artist, 'uploader': None, **fields})


def record(sid, artist, title, seconds=300.0, recording=None, **fields):
    """As auto_link.load gives it."""
    return {'id': sid, 'service': sid.split(':')[0], 'title': title, 'artist': artist, 'dur': seconds, 'recording_id': recording or sid,
            'live': True, 'kind': 'track', 'album': '', 'isrc': '', 'uploader': '', 'file_name': '', 'sc_pub_artist': '', **fields}


def file(n, artist='Aster', title='Signal', seconds=300.0, name=None, **fields):
    return record(f'local:{n}', artist, title, seconds, file_name=f'{artist} - {title}.flac' if name is None else name, **fields)


def library(*records, refused=(), by_hand=()):
    return Library({r['id']: r for r in records}, set(refused), set(by_hand))


def links(item, lib, answers=None):
    return match([item], lib, answers or {})


def verdict(item, lib, answers=None):
    """('✓' or '?', the reason), or None when nothing was found."""
    found = links(item, lib, answers)
    assert all(link['why'] in (shapes.WHY_SURE if link['sure'] else shapes.WHY_MAYBE) for link in found)
    return ('✓' if found[0]['sure'] else '?', found[0]['why']) if found else None


# --- The wrong ✓ the two reviews reproduced ---------------------------------------------------------------------------

@pytest.mark.parametrize('title,name,entry', [
    ('Signal (Alpha Remix)', 'Aster - Signal (Remix).flac', 'Aster - Signal (Beta Remix)'),
    ('Signal (VIP)', 'Aster - Signal.flac', 'Aster - Signal'),
    ('Signal', 'Aster - Signal (VIP).flac', 'Aster - Signal'),
    ('Signal (Chapter 1)', 'Aster - Signal.flac', 'Aster - Signal (Chapter 2)'),
    ('Signal', 'Aster - Signal (Chapter 1).flac', 'Aster - Signal (Chapter 2)'),
    ('Signal (Alpha Remix)', 'Aster - Signal.flac', 'Aster - Signal (Alpha Remix)'),   # the file name knows of no remix
])
def test_every_reading_of_the_file_must_agree(title, name, entry):
    assert verdict(video(entry), library(file(1, title=title, name=name))) == maybe('other_version')
    # nor through an imported record that is this very song and holds the file
    held = library(record(OTHER, 'Aster', entry.split(' - ')[1], recording='local:1'), file(1, title=title, name=name))
    assert verdict(video(entry), held) == maybe('other_version')


def test_readings_that_agree_are_sure():
    for title, name in (('Signal (Alpha Remix)', 'Aster - Signal (Alpha Remix).flac'), ('Signal (Alpha Remix)', ''),
                        ('Signal (Alpha Remix)', 'Aster - Signal (Remix).flac')):   # a bare «Remix» contradicts nobody
        assert verdict(video('Aster - Signal (Alpha Remix)'), library(file(1, title=title, name=name))) == SURE


@pytest.mark.parametrize('word', ['sped up', 'speed up', 'slowed', 'reverb', 'reverbed', 'nightcore', 'a cappella', 'acapella', 'Karaoke', 're-recorded', '8D',
                                  'clean', 'dirty', 'club', 'lofi', 'lo-fi', 'Bass Boosted', '432 Hz', '432Hz', 'Reaction'])
def test_a_word_of_another_version_on_one_side_only_is_a_question(word):
    plain, other = file(1), file(1, title=f'Signal ({word})')
    assert verdict(video(f'Aster - Signal ({word})'), library(plain)) == maybe('other_version')
    assert verdict(video('Aster - Signal'), library(other)) == maybe('other_version')
    assert verdict(video(f'Aster - Signal [{word.upper()}]'), library(other)) == SURE
    # also in the part that is taken off as a label, and never when it is the artist's own name
    assert verdict(video(f'Aster - Signal | {word}'), library(plain)) == maybe('other_version')
    assert verdict(track(f'{word} Aster', 'Signal'), library(file(1, artist=f'{word} Aster'))) == SURE


def test_slowed_and_reverb_is_not_sure_through_a_fold():
    # The file's own tags say nothing, so only the imported record leads to it.
    def held(title): return library(record(TRACK, 'Aster', title, recording='local:1'), file(1, artist='', title='Track 07', name='07.flac'))
    assert verdict(video('Aster - Signal'), held('Signal')) == IMPORTED
    assert verdict(video('Aster - Signal (slowed + reverb)'), held('Signal')) == maybe('other_version')
    assert verdict(video('Aster - Signal'), held('Signal (slowed + reverb)')) == maybe('other_version')
    assert verdict(video('Aster - Signal (Chapter 2)'), held('Signal (Chapter 1)')) == maybe('other_version')
    readable = library(record(TRACK, 'Aster', 'Signal', recording='local:1'), file(1))
    assert verdict(video('Aster - Signal (slowed + reverb)'), readable) == maybe('other_version')


def test_a_channel_name_is_only_a_question():
    lib = library(file(1))
    assert verdict(video('Signal', uploader='Aster'), lib) == maybe('channel_name')
    assert verdict(video('Signal', uploader='Aster', artist='Aster'), lib) == SURE   # «Aster - Topic»
    # A channel called Aster that uploads somebody else's Signal, and one that shares only the title.
    assert verdict(video('Nova - Signal', uploader='Aster'), lib) == maybe('title_matches')
    assert verdict(video('Signal', uploader='Nova'), lib) is None
    # An imported video carries its channel as the artist: no evidence either.
    unread = file(1, artist='', title='Track 07', name='07.flac')
    channel = library(record('youtube:video:bbbbbbbbbb1', 'Aster', 'Signal', recording='local:1'), unread)
    assert verdict(video('Aster - Signal'), channel) is None
    named = library(record('youtube:video:bbbbbbbbbb1', 'Nightlabel', 'Aster - Signal', recording='local:1'), unread)
    assert verdict(video('Aster - Signal'), named) == IMPORTED


def test_same_words_without_an_artist_is_a_question():
    lib = library(file(1, artist='Midnight', title='Sun Dance', name=''))
    assert verdict(video('The Midnight Sun Dance'), lib) == maybe('similar_title')
    assert verdict(video('The Midnight Sun Dance', 305.1), lib) is None
    assert verdict(video('The Midnight Sun Dance', None), lib) is None
    swapped = library(file(1, artist='Sun Dance', title='Midnight', name=''))
    assert verdict(track('Midnight', 'Sun Dance'), swapped) == SURE
    # An artist that is named but is not among the words is no evidence for them.
    assert verdict(track('Zed', 'Midnight Sun Dance'), lib) == maybe('similar_title')


def test_an_accepted_link_settles_lengths_only_for_the_same_id():
    def held(seconds, by_hand=(), title='Signal'):
        return library(record(TRACK, 'Aster', 'Signal', recording='local:1'), file(1, artist='', title=title, seconds=seconds, name=''),
                       by_hand=by_hand)
    same, fold = track('Aster', 'Signal'), video('Aster - Signal')
    for seconds in (300.0, 312.0, None):
        assert verdict(same, held(seconds)) == IMPORTED
        assert verdict(track('Aster', 'Signal', key='spotify:track:new', alt_key=TRACK), held(seconds)) == IMPORTED
    assert [verdict(fold, held(seconds)) for seconds in (302.0, 305.0, 312.0, None)] == [
        IMPORTED, maybe('other_length'), None, maybe('length_unknown')]
    # The version is not settled by an accepted link, only by a link he made by hand, and only for that id.
    assert verdict(same, held(312.0, title='Signal (VIP)')) == maybe('other_version')
    for pair in ((TRACK, 'local:1'), ('local:1', TRACK)):
        assert verdict(same, held(312.0, [pair], 'Signal (VIP)')) == CONFIRMED
        assert verdict(fold, held(312.0, [pair], 'Signal (VIP)')) is None
        assert verdict(fold, held(301.0, [pair], 'Signal (VIP)')) == maybe('other_version')


def test_long_form_matches_nothing():
    lib = library(file(1, seconds=1199.0), record(OTHER, 'Aster', 'Signal', 1199.0, recording='local:1'))
    assert verdict(video('Aster - Signal', 1199.0), lib) == SURE
    assert verdict(video('Aster - Signal', 1200.0), lib) is None
    assert verdict(track('Aster', 'Signal', 1200.0, key=OTHER), lib) is None                       # the same id
    assert verdict(video('Aster - Signal | Night DJ Set'), library(file(1))) is None
    assert verdict(video('Aster - Signal', 1199.0), library(file(1, seconds=1199.0, kind='long_form'))) is None
    assert verdict(track('Aster', 'Signal', key='spotify:episode:e1'), library(file(1))) is None
    unread = file(1, artist='', title='Track 07', name='', seconds=1199.0, kind='long_form')
    copy = library(record(TRACK, 'Aster', 'Signal', 1199.0, recording='local:1'), unread)
    assert verdict(video('Aster - Signal', 1199.0), copy) is None and verdict(track('Aster', 'Signal', 1199.0), copy) is None
    # Only his own word stands above it.
    assert verdict(video('Aster - Signal', 3600.0), lib, {(1, 'local:1'): 'same'}) == CONFIRMED


def test_two_recordings_make_a_question_two_files_do_not():
    entry = video('Aster - Signal')
    first, second = file(1, seconds=301.0), file(2, seconds=300.5)
    assert links(entry, library(first, second)) == [
        {'item_id': 1, 'entity_id': 'local:2', 'sure': False, 'why': 'two_files', 'delta': 0.5}]
    assert links(entry, library(first, {**second, 'recording_id': 'local:1'})) == [
        {'item_id': 1, 'entity_id': 'local:2', 'sure': True, 'why': 'same_track', 'delta': 0.5}]
    # A second file that is itself only a question does not weaken the first, and either answer settles the two.
    assert verdict(entry, library(first, file(2, title='Signal (VIP)'))) == SURE
    assert verdict(entry, library(first, second), {(1, 'local:2'): 'different'}) == SURE
    assert links(entry, library(first, second), {(1, 'local:1'): 'same'}) == [
        {'item_id': 1, 'entity_id': 'local:1', 'sure': True, 'why': 'confirmed', 'delta': 1.0}]


# --- Lengths ----------------------------------------------------------------------------------------------------------

def test_two_seconds_is_sure_and_just_over_is_not():
    for ms in (300000, 256004, 256009):   # in binary the last two are a little more than 2 s apart
        assert verdict(video('Aster - Signal', ms / 1000), library(file(1, seconds=(ms - 2000) / 1000))) == SURE
    for seconds in (297.999, 302.001):
        assert verdict(video('Aster - Signal', seconds), library(file(1))) == maybe('other_length')


def test_five_seconds_is_a_question_and_just_over_is_nothing():
    lib = library(file(1))
    for title, why in (('Aster - Signal', 'other_length'), ('Aster - Signal (slowed)', 'other_version')):
        assert [verdict(video(title, seconds), lib) for seconds in (295.0, 305.0, 294.999, 305.001, 315.0)] == [
            maybe(why), maybe(why), None, None, None]
    channel = [verdict(video('Signal', seconds, uploader='Aster'), lib) for seconds in (305.0, 305.001, None)]
    assert channel == [maybe('channel_name'), None, maybe('channel_name')]


def test_an_unknown_length_is_a_question_only_for_the_same_version():
    assert verdict(video('Aster - Signal', None), library(file(1))) == maybe('length_unknown')
    assert verdict(video('Aster - Signal'), library(file(1, seconds=None))) == maybe('length_unknown')
    assert links(video('Aster - Signal', None), library(file(1)))[0]['delta'] is None
    assert verdict(video('Aster - Signal (slowed)', None), library(file(1))) is None
    assert verdict(video('Aster - Signal (VIP)', None), library(file(1))) is None


# --- One case for each rule and path -----------------------------------------------------------------------------------

@pytest.mark.parametrize('entry,mine,expected,far', [
    (track('ASTER', 'Sígnal!'), file(1, name=''), SURE, maybe('other_length')),                                     # text_exact
    (track('Aster', 'Signal - Original Mix'), file(1, title='Signal [145 BPM]', name=''), SURE, maybe('other_length')),  # text_clean
    (track('Aster', 'Signal'), file(1, artist='Aster & Nova', name=''), SURE, maybe('other_length')),                # artist_variant
    (video('Aster - Signal'), file(1, name=''), SURE, maybe('other_length')),                                       # artist_in_title
    (track('Aster', 'Moon Garden'), file(1, 'Moon Garden', 'Aster', name=''), SURE, maybe('other_length')),          # same_words
    (track('Aster', 'Signal'), file(1, artist='Unknown Artist', name=''), maybe('title_matches'), None),             # title_unknown_artist
    (track('Aster', 'Signal'), file(1, artist='Nova', name='', album='Aster Works'), maybe('title_matches'), None),  # title_supported
    (video('Aster - Signal (Nova Remix)'), file(1, name=''), maybe('other_version'), None),                         # version
    (track('Aster', 'Signal'), file(1, artist='Nova', name=''), None, None),                                        # title_only
    (track('Aster', 'Broken Signals'), file(1, title='Broken Signal', name=''), maybe('similar_title'), None),       # fuzzy
])
def test_each_rule_near_and_four_seconds_away(entry, mine, expected, far):
    assert verdict(entry, library(mine)) == expected
    assert verdict({**entry, 'duration_ms': 304000}, library(mine)) == far


def test_fuzzy_never_revives_title_only():
    # The artist's name is also a word of the title, which fuzzy takes for evidence.
    mine = file(1, artist='Moon', title='Moon Garden', name='')
    for entry in (video('Zed - Moon Garden'), track('Zed', 'Moon Garden'), video('Moon Garden', uploader='Zed')):
        assert verdict(entry, library(mine)) is None
    # A file that is already some entry's is no lead for another one.
    exact, similar = video('Aster - Broken Signal'), video('Aster - Broken Signals', id=2, key='youtube:video:bbbbbbbbbb1')
    found = match([exact, similar], library(file(1, title='Broken Signal')), {})
    assert [(link['item_id'], link['sure']) for link in found] == [(1, True)]
    assert verdict(similar, library(file(1, title='Broken Signal'))) == maybe('similar_title')   # alone it cannot know that


def test_the_choice_is_certainty_then_rule_then_length_then_id():
    entry = track('Aster', 'Signal')
    sure_loose, maybe_tight = file(1, artist='Aster & Nova', seconds=302.0), file(2, seconds=304.0)
    assert links(entry, library(sure_loose, maybe_tight))[0]['entity_id'] == 'local:1'
    one = {'recording_id': 'r1'}
    tight, loose = file(3, seconds=302.0, name='', **one), file(1, artist='Aster & Nova', name='', **one)
    assert links(entry, library(loose, tight))[0]['entity_id'] == 'local:3'
    nearer = file(4, seconds=301.0, name='', **one)
    assert links(entry, library(loose, tight, nearer))[0]['entity_id'] == 'local:4'
    twins = [file(n, name='', **one) for n in (6, 5)]
    assert links(entry, library(*twins))[0]['entity_id'] == links(entry, library(*twins[::-1]))[0]['entity_id'] == 'local:5'


def test_only_current_files_and_records_count():
    lib = library(file(1, live=False), file(2, seconds=600.0))
    assert verdict(video('Aster - Signal'), lib) is None
    assert verdict(video('Aster - Signal'), lib, {(1, 'local:1'): 'same', (1, 'local:9'): 'same'}) is None
    gone = library(record(TRACK, 'Aster', 'Signal', recording='local:1', live=False), file(1, artist='', title='Track 07', name=''))
    assert verdict(track('Aster', 'Signal'), gone) is None and verdict(video('Aster - Signal'), gone) is None
    assert match([], lib, {}) == [] == match([video(None, None)], library(file(1, '', '', name='')), {})


# --- What he refused --------------------------------------------------------------------------------------------------

def _unread(n, recording): return file(n, artist='', title=f'Track 0{n}', name='', recording_id=recording)


PATHS = {
    'direct': (video('Aster - Signal'), [file(1)], SURE),
    'channel': (video('Signal', uploader='Aster'), [file(1)], maybe('channel_name')),
    'same id': (track('Aster', 'Signal'), [record(TRACK, 'Aster', 'Signal', recording='local:1'), _unread(1, 'local:1')], IMPORTED),
    'other id': (track('Aster', 'Signal', key='spotify:track:new', alt_key=TRACK),
                 [record(TRACK, 'Zed', 'Else', recording='local:1'), _unread(1, 'local:1')], IMPORTED),
    'fold': (video('Aster - Signal'), [record(TRACK, 'Aster', 'Signal', recording='local:1'), _unread(1, 'local:1')], IMPORTED),
    'similar': (video('Aster - Broken Signals'), [file(1, title='Broken Signal')], maybe('similar_title')),
}


@pytest.mark.parametrize('path', PATHS)
def test_his_no_removes_the_file_on_every_path(path):
    entry, records, before = PATHS[path]
    assert verdict(entry, library(*records)) == before
    assert verdict(entry, library(*records), {(1, 'local:1'): 'different'}) is None
    assert verdict(entry, library(*records), {(2, 'local:1'): 'different'}) == before   # another entry's answer
    # A «Όχι» to one file is one to its recording: the other file of the same recording does not come back in its place.
    twin = {**records[-1], 'id': 'local:2', 'recording_id': 'local:1'}
    assert verdict(entry, library(*records, twin), {(1, 'local:2'): 'different'}) is None
    # The next likely file does.
    spare = file(3, title='Broken Signal' if path == 'similar' else 'Signal', seconds=303.0)
    assert links(entry, library(*records, spare), {(1, 'local:1'): 'different'})[0]['entity_id'] == 'local:3'


@pytest.mark.parametrize('path', PATHS)
@pytest.mark.parametrize('turned', [False, True])
def test_a_refusal_of_the_catalogue_removes_the_file_on_every_path(path, turned):
    entry, records, before = PATHS[path]
    # He refused the file, or another member of its recording, against another copy of this song.
    copy = record(OTHER, 'Aster', 'Broken Signals' if path == 'similar' else 'Signal', recording='r2')
    beside = record('soundcloud:tracks:1', 'Zed', 'Else', recording='r2')
    member = record('soundcloud:tracks:2', 'Zed', 'Other', recording='local:1')
    lib = [*records, copy, beside, member]
    if path == 'channel':   # nothing but its id ties a video without an artist to the catalogue
        lib[-3] = record(VIDEO, 'Aster', 'Signal', recording='r2')
    held = path in ('same id', 'other id')   # the catalogue holds this very id and the file together today
    for left in ('local:1', member['id']):
        for right in (lib[-3]['id'], beside['id']):
            pair = (right, left) if turned else (left, right)
            assert verdict(entry, library(*lib, refused=[pair])) == (before if held else None), pair
    assert verdict(entry, library(*lib, refused=[('local:7', OTHER), ('local:1', 'spotify:track:else')])) == before


def test_what_the_catalogue_holds_together_only_his_own_no_drops():
    entry, records, _ = PATHS['fold']
    stale = library(*records, refused=[('local:1', TRACK)])   # refused once, accepted today
    assert verdict(entry, stale) == IMPORTED and verdict(PATHS['same id'][0], stale) == IMPORTED
    assert verdict(entry, stale, {(1, 'local:1'): 'different'}) is None
    # A refused id counts also when its record has left the catalogue or was never in it.
    assert verdict(video('Aster - Signal'), library(file(1), refused=[('local:1', VIDEO)])) is None


def test_his_yes_stands_above_every_rule():
    unlike = library(file(1, 'Nova', 'Horizon', 480.0), file(2), refused=[('local:1', VIDEO)])
    assert links(video('Aster - Signal'), unlike, {(1, 'local:1'): 'same'}) == [
        {'item_id': 1, 'entity_id': 'local:1', 'sure': True, 'why': 'confirmed', 'delta': 180.0}]
    assert verdict(video('Aster - Signal'), unlike, {(2, 'local:1'): 'same'}) == SURE


# --- Titles as YouTube has them ---------------------------------------------------------------------------------------

@pytest.mark.parametrize('title,seconds,expected', [
    ('Aster - Signal', 434, SURE),
    ('Aster - Signal (Official Video)', 434, SURE),
    ('Aster - Signal (Official Music Video) [4K]', 434, SURE),
    ('PREMIERE: Aster - Signal', 434, SURE),
    ('Premiere | Aster - Signal', 434, SURE),
    ('PREMIERE: Aster - Signal (Original Mix) [Nightlabel]', 434, SURE),
    ('Aster - Signal | Nightlabel', 434, SURE),
    ('Aster – Signal // Nightlabel', 434, SURE),
    ('Aster - Signal [HD]', 434, SURE),
    ('Nightlabel - Aster - Signal', 434, SURE),
    ('01 - Aster - Signal', 434, SURE),
    ('Aster - Signal (Official Video)', 438, maybe('other_length')),    # a short intro
    ('Aster - Signal (Alpha Remix)', 434, maybe('other_version')),
    ('Aster - Signal | Alpha Remix', 434, None),                        # not cut as a label, so not read either
    ('Aster - Signal (Acapella)', 434, maybe('other_version')),
    ('Aster - Signal (Slowed + Reverb)', 510, None),
    ('Aster - Signal (Full Album)', 2820, None),
    ('Aster - Signal (Live at Nightfield)', 3600, None),
    ('Aster Live Set at Nightfield 2026', 3600, None),
    ('Nova - Signal', 434, None),
    # Known misses: he has the file and the title's form hides it.
    ('Signal | Nightlabel', 434, None),
    ('Aster - Signal - Nightlabel', 434, None),
    ('Aster - Signal (Official Video)', 446, None),                     # a long intro
])
def test_made_up_youtube_titles(title, seconds, expected):
    assert verdict(video(title, float(seconds)), library(file(1, seconds=433.5))) == expected


# --- The snapshot as the catalogue gives it ---------------------------------------------------------------------------

def snapshot(db):
    """What live_run will read, in one read-only transaction."""
    candidates = db.execute("SELECT left_id,right_id,evidence_json FROM candidates WHERE evidence_json LIKE '%previously_rejected%'")
    return Library(auto_link.load(db), {
        *map(tuple, db.execute("SELECT left_id,right_id FROM canonical_blocks WHERE reason IN ('human_rejection','historical_rejection')")),
        *((r[0], r[1]) for r in candidates if 'previously_rejected' in json.loads(r[2]).get('conflicts', [])),
        *map(tuple, db.execute('SELECT left_id,right_id FROM identity_acceptances WHERE revoked_at IS NOT NULL')),
    }, set(map(tuple, db.execute("SELECT left_id,right_id FROM identity_acceptances WHERE method='manual_identity_confirmation' "
                                 "AND revoked_at IS NULL"))))


def test_the_snapshot_of_a_real_catalogue():
    db = make_db()
    add(db, 'local:1', title='Signal', artist='Aster')
    add(db, TRACK, title='Signal', artist='Aster', dur=309.0)
    same, fold = track('Aster', 'Signal', 309.0), video('Aster - Signal')
    assert verdict(same, snapshot(db)) is None and verdict(fold, snapshot(db)) == SURE
    token = manual_identity.comparison(db, 'local:1', TRACK)['token']
    manual_identity.link(db, 'local:1', TRACK, token, 'local:1', mirror_legacy=False)
    assert verdict(same, snapshot(db)) == CONFIRMED
    manual_identity.undo(db, 'local:1', TRACK)
    # Undone: the pair stays apart, and so does another copy of the same record.
    assert verdict({**same, 'duration_ms': 301000}, snapshot(db)) is None and verdict(fold, snapshot(db)) == SURE
    for setup in ("INSERT INTO canonical_blocks VALUES ('local:2',?,'human_rejection')",
                  "INSERT INTO canonical_blocks VALUES ('local:2',?,'historical_rejection')",
                  "INSERT INTO candidates VALUES ('local:2',?,'local:spotify',90,'CONFLICT','{\"conflicts\": [\"previously_rejected\"]}')"):
        db = make_db()
        add(db, 'local:2', title='Signal', artist='Aster')
        add(db, TRACK, title='Signal', artist='Aster')
        assert verdict(track('Aster', 'Signal'), snapshot(db)) == SURE
        db.execute(setup, (TRACK,))
        assert verdict(track('Aster', 'Signal'), snapshot(db)) is None and verdict(fold, snapshot(db)) is None
    db.execute("UPDATE canonical_blocks SET reason='contradictory_isrc'")
    db.execute('DELETE FROM candidates')
    assert verdict(track('Aster', 'Signal'), snapshot(db)) == SURE   # a machine's block is no refusal of his


def test_twenty_thousand_entries_and_one(capsys):
    words = random.Random(3)
    names = [''.join(words.choices('abdegiklmnoprstuvz', k=words.randint(4, 8))).title() for _ in range(3000)]

    def song(): return words.choice(names), ' '.join(words.choices(names, k=words.randint(1, 3))), words.uniform(180, 560)
    files = [file(n, *song()) for n in range(4800)]
    records = [record(f'spotify:track:{n}', *(song() if n % 2 else (f['artist'], f['title'], f['dur'])),
                      recording=None if n % 2 else f['id']) for n, f in enumerate(files * 2)]
    entries = []
    for n in range(20000):
        artist, title, seconds = (files[n % 4800]['artist'], files[n % 4800]['title'], files[n % 4800]['dur']) if n % 5 == 0 else song()
        entries.append(video(f'{artist} - {title}' if n % 3 else title, seconds, n, f'youtube:video:{n}', uploader=artist))
    lib = library(*files, *records)
    took, results = [], []
    for some in (entries, entries[5:6]):
        start = time.perf_counter()
        found = match(some, lib, {})
        results.append({link['item_id']: link for link in found})
        took.append(f'{len(some):,} entries, {len(files):,} files, {len(records):,} imported records: '
                    f'{time.perf_counter() - start:.2f} s, {len(found):,} links')
    with capsys.disabled():
        print('\n' + '\n'.join(took))
    assert results[1][5]['sure'] and results[1][5] == results[0][5]


# --- library_stamp.identity_stamp -------------------------------------------------------------------------------------

@pytest.fixture
def identity(tmp_path, monkeypatch):
    path = tmp_path / 'identity.sqlite'
    monkeypatch.setenv('CRATEMIND_IDENTITY_DB_PATH', str(path))
    library_stamp.close_watchers()
    with sqlite3.connect(path) as db:
        db.execute('CREATE TABLE t(n)')
    yield path
    library_stamp.close_watchers()


def _write(path):
    with sqlite3.connect(path) as db:
        db.execute('INSERT INTO t VALUES (1)')


def test_a_reopened_watcher_is_another_stamp(identity):
    first = library_stamp.identity_stamp()
    assert first == library_stamp.identity_stamp() and first[:2] == (str(identity.resolve()), identity.stat().st_ino)
    assert json.loads(json.dumps(first)) == list(first)   # it is stored between runs
    _write(identity)
    assert library_stamp.identity_stamp() != first
    library_stamp.close_watchers()
    reopened = library_stamp.identity_stamp()
    assert reopened[:3] == first[:3] and reopened != first   # data_version alone starts again and would repeat


def test_the_identity_stamp_knows_only_the_identity_library(identity, monkeypatch):
    first = library_stamp.identity_stamp()
    monkeypatch.setattr(library_stamp, '_PROCESS', library_stamp._PROCESS + 1)
    assert library_stamp.identity_stamp()[:4] == first[:4] and library_stamp.identity_stamp() != first   # a restart
    monkeypatch.undo()
    monkeypatch.setenv('CRATEMIND_IDENTITY_DB_PATH', str(identity.with_name('absent.sqlite')))
    assert library_stamp.identity_stamp() is None
    identity.with_name('absent.sqlite').write_bytes(b'not a database, and long enough to be read as the header of one' * 20)
    assert library_stamp.identity_stamp() is None


def test_an_error_of_the_identity_stamp_leaves_the_library_stamp_alone(identity, tmp_path, monkeypatch):
    from app.config import get_settings

    sqlite3.connect(tmp_path / 'catalog.sqlite').close()
    monkeypatch.setenv('CRATEMIND_DB_PATH', str(tmp_path / 'catalog.sqlite'))
    get_settings.cache_clear()
    try:
        first, held = library_stamp.library_stamp(), library_stamp._watchers['identity']
        assert first and len(first) == 2 and library_stamp.identity_stamp()
        library_stamp._watchers['identity_stamp'][2].close()   # the next read raises
        assert library_stamp.identity_stamp() is None and library_stamp.identity_stamp()
        assert library_stamp._watchers['identity'] is held and library_stamp.library_stamp() == first
    finally:
        monkeypatch.undo()
        get_settings.cache_clear()
