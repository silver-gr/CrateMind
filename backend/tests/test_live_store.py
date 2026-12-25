"""live_store: the expiring cache of the live connections (synthetic only: every name, id and title is made up).

The clock and the timer are the test's own, so nothing sleeps and no thread runs."""
import os
import random
import re
import sqlite3
import stat
import threading
import time
from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import pytest

from app.services import llm_config
from app.services.streaming_sync import live_store
from app.services.streaming_sync.live_shapes import likes_key, new_conn, remote_key
from app.services.streaming_sync.live_store import KEEP, Closed, LiveStore, Refused

DAY = 86400
START = 1_800_000_000
KEY = b'a made-up answers key'
A, B, C = 'local:1', 'local:2', 'local:3'
FILE = {'quick_hash': 'hash-1', 'path': '/made-up/Aster - Signal.flac', 'duration_s': 433.0}


class Clock:
    now = START

    def __call__(self):
        return self.now


class Timers:
    """Stands in for threading.Timer: keeps the one timer that is set, and runs it when the test says so."""
    set = None

    def __call__(self, seconds, run):
        self.set = timer = Timers.One()
        timer.seconds, timer.run, timer.cancelled = seconds, run, False
        return timer

    class One:
        def cancel(self):
            self.cancelled = True


class Rig:
    """A store in a temporary folder, with one YouTube connection."""

    def __init__(self, folder):
        self.path, self.clock, self.timers, self.stores = folder / 'cache' / 'streaming.sqlite', Clock(), Timers(), []
        self.store = self.open()
        self.conn = self.connect()

    def open(self):
        store = LiveStore(self.path, clock=self.clock, timer=self.timers)
        self.stores.append(store)
        return store

    def connect(self, service='youtube', replaces=None, name='Aster Channel'):
        conn = new_conn()
        self.store.begin(service, conn, replaces, client_id='made-up-client', account_name=name,
                         remote_user=name.encode().hex())
        self.store.change(service, conn, {'state': 'connected'}, was=('pending',))
        return conn

    def lists(self, *names, kind='playlist', mark='m1'):
        """An enumeration that found these lists and no other; gives their numbers."""
        found = [{'key': likes_key('youtube') if kind == 'likes' else remote_key('youtube', 'playlist', name), 'name': name,
                  'url': None, 'seen_count': 1, 'seen_mark': mark} for name in names]
        self.store.save_lists('youtube', self.conn, kind, found)
        return [self.list_id(row['key']) for row in found]

    def list_id(self, key):
        return self.rows('SELECT id FROM lists WHERE key = ?', key)[0][0]

    def fill(self, list_id, *entries, mark='m1', **more):
        self.store.save_list('youtube', self.conn, list_id, entries, read_mark=mark, read_at=self.clock.now, **more)

    def rows(self, sql, *values):
        with self.store.reading() as db:
            return [tuple(row) for row in db.execute(sql, values)]

    def count(self, table):
        return self.rows(f'SELECT count(*) FROM {table}')[0][0]

    def bytes(self):
        return {name: path.read_bytes() for name in ('', '-wal', '-shm') if (path := self.path.with_name(self.path.name + name)).exists()}


@pytest.fixture
def rig(tmp_path):
    rig = Rig(tmp_path)
    yield rig
    for store in rig.stores:
        store.close()


def video(n, title=None, **fields):
    return {'key': remote_key('youtube', 'video', f'v{n:010d}'), 'title': title or f'Aster - Signal {n}',
            'uploader': 'Nightlabel', **fields}


def ok(n, title=None, **fields):
    return ('ok', video(n, title, **fields))


# --- What may be read, and for how long -------------------------------------------------------------------------------

def test_an_expired_row_is_never_served_even_unswept(rig):
    first, second = rig.lists('One', 'Two')
    rig.fill(first, ok(1), ok(2))
    rig.clock.now += DAY
    rig.lists('One', 'Two')
    rig.fill(second, ok(2), ok(3))
    entries = 'SELECT list_id, key FROM visible_entries ORDER BY list_id, position'
    lists = 'SELECT name, state, read_at FROM visible_lists ORDER BY id'
    assert len(rig.rows(entries)) == 4 and rig.store.next_expiry() == START + KEEP
    assert set(rig.rows('SELECT DISTINCT leaves_at FROM visible_entries WHERE list_id = ?', first)) == {(START + KEEP,)}

    def read():
        return rig.rows(entries), rig.rows(lists), [item['key'] for item in rig.store.items()], rig.store.connections()['youtube']['account_name']

    # Second by second round each deadline, what is read before a sweep is what is read after it.
    for at, keys, states, name in (
            (START + KEEP - 1, 4, ['ok', 'ok'], 'Aster Channel'), (START + KEEP, 2, ['new', 'ok'], None),
            (START + KEEP + DAY - 1, 2, ['new', 'ok'], None), (START + KEEP + DAY, 0, [], None)):
        rig.clock.now = at
        assert (rig.store.next_expiry() or at + 1) > at   # never a moment that has passed, or the page would ask on and on
        unswept = read()
        assert (len(unswept[0]), [row[1] for row in unswept[1]], unswept[3]) == (keys, states, name)
        rig.store.sweep()
        assert read() == unswept
    assert rig.count('items') == rig.count('list_items') == rig.count('lists') == 0
    # A service that is being removed, or was never quite connected, shows nothing at once.
    rig.fill(*rig.lists('One'), ok(1))
    rig.store.change('youtube', rig.conn, {'state': 'setup', 'reason': 'api_off'})
    assert rig.count('visible_entries') == 1
    rig.store.change('youtube', rig.conn, {'state': 'disconnecting'}, was=('setup',))
    assert rig.count('visible_entries') == rig.count('visible_lists') == 0 == len(rig.store.items())


def test_unread_empty_and_unreadable_lists_are_still_listed(rig):
    unread, empty, refused, kept = rig.lists('Unread', 'Empty', 'Refused', 'Kept')
    rig.fill(empty)
    rig.store.list_unreadable('youtube', rig.conn, refused)
    rig.fill(kept, ok(1))
    rig.clock.now += DAY
    rig.store.list_unreadable('youtube', rig.conn, kept)   # what was read of it stays
    states = 'SELECT id, state, read_at FROM visible_lists ORDER BY id'
    assert rig.rows(states) == [(unread, 'new', None), (empty, 'ok', START), (refused, 'unreadable', None), (kept, 'unreadable', START)]
    assert rig.rows('SELECT list_id FROM visible_entries') == [(kept,)]
    # All but the empty one are read at the next pull; it changed nothing.
    assert [row['id'] for row in rig.store.lists_to_read('youtube', ['playlist'])] == [unread, refused, kept]
    rig.lists('Unread', 'Empty', 'Refused', 'Kept', mark='m2')
    rig.clock.now = START + KEEP
    rig.store.sweep()   # the entries have expired, the names have not; a list the service refuses goes on saying so
    assert rig.rows(states) == [(unread, 'new', None), (empty, 'new', None), (refused, 'unreadable', None), (kept, 'unreadable', None)]


def test_unavailable_entries_are_counted(rig):
    playlist, likes = *rig.lists('One'), *rig.lists('Likes', kind='likes')
    rig.fill(playlist, ok(1), ('private', None), ('deleted', None), ok(1), ok(2, music=0))
    rig.fill(likes, ok(3, music=0), ok(2, music=0), ok(4), ('private', None))
    assert dict(rig.rows('SELECT state, count(*) FROM visible_entries WHERE list_id = ? GROUP BY state', playlist)) == {
        'ok': 3, 'private': 1, 'deleted': 1}   # the same video twice is two entries
    # The matcher takes no entry without an item, and a video that is not music only when a playlist names it too.
    assert [item['key'][-1] for item in rig.store.items()] == ['1', '2', '4']
    one = rig.store.items()[0]
    assert rig.store.items(one['id']) == [one] and one['music'] is None and set(one) == set(live_store.Item.__annotations__)
    not_music = rig.rows("SELECT item_id FROM visible_entries WHERE kind = 'likes' AND music = 0 ORDER BY position")
    assert rig.store.items(not_music[0][0]) == []
    with pytest.raises(ValueError):
        rig.fill(playlist, ('gone', None))
    assert rig.count('list_items') == 9   # a refused read changed nothing


def test_an_item_goes_with_its_last_entry(rig):
    first, second = rig.lists('One', 'Two')
    rig.fill(first, ok(1), ok(2))
    rig.fill(second, ok(2))
    ids = {item['key'][-1]: item['id'] for item in rig.store.items()}
    revision = rig.store.comparison()['revision']
    assert rig.store.publish([{'item_id': n, 'entity_id': A, 'sure': True, 'why': 'same_track', 'delta': 0.4} for n in ids.values()],
                             revision, 'stamp')
    rig.fill(first)
    rig.store.sweep()
    assert rig.rows('SELECT id FROM items') == rig.rows('SELECT item_id FROM links') == [(ids['2'],)]
    rig.lists('One')   # «Two» is not in the enumeration any more
    assert rig.count('list_items') == 0 and rig.count('items') == 1
    rig.store.sweep()
    assert rig.count('items') == rig.count('links') == 0
    # Numbers are not given again: an old address or an old row's button never meets another list or track.
    rig.fill(*rig.lists('Three'), ok(3))
    assert rig.store.items()[0]['id'] > max(ids.values()) and rig.list_id(remote_key('youtube', 'playlist', 'Three')) > second


def test_an_item_that_expires_before_its_list_makes_the_list_be_read_again(rig):
    playlist, = rig.lists('One')
    rig.store.save_details('youtube', rig.conn, [video(1, duration_ms=1000)])
    rig.clock.now += 15 * DAY   # the list itself will not be 20 days old when the item goes
    rig.lists('One')
    rig.fill(playlist, ok(1), ok(2))   # a run that stopped before it read the details again
    assert rig.store.items_to_detail('youtube', ['playlist']) == [video(1)['key'], video(2)['key']]
    assert rig.store.lists_to_read('youtube', ['playlist']) == []
    rig.clock.now = START + KEEP
    assert len(rig.rows('SELECT 1 FROM visible_entries')) == 1
    rig.store.sweep()
    assert [row['stored'] for row in rig.store.lists_to_read('youtube', ['playlist'])] == [1]
    assert rig.store.lists_to_read('youtube', ['likes']) == [] == rig.store.items_to_detail('youtube', ['likes'])


def test_the_last_list_gone_reads_as_expired(rig):
    rig.connect('spotify')
    rig.fill(*rig.lists('One'), ok(1))
    rig.clock.now += DAY
    rig.lists('Two', 'One')
    for service in ('youtube', 'spotify'):
        rig.store.change(service, rig.store.connections()[service]['conn'], {'last_result': 'quota', 'lists_done': 1, 'lists_total': 2})
    rig.clock.now = START + KEEP
    rig.store.sweep()
    row = rig.store.connections()['youtube']
    assert (row['last_result'], row['lists_done'], row['account_name']) == ('quota', 1, None)   # the lists' names are a day younger
    rig.clock.now += DAY
    rig.store.sweep()
    rows = rig.store.connections()
    assert [rows['youtube'][name] for name in ('state', 'last_result', 'lists_done', 'lists_total')] == ['connected', 'expired', None, None]
    assert rows['spotify']['last_result'] == 'quota'   # it had no list to lose


# --- The timer --------------------------------------------------------------------------------------------------------

def test_an_idle_open_app_deletes_on_the_day(rig):
    with rig.store.pulling():
        rig.fill(*rig.lists('One'), ok(1, 'Aster - Marker Title'))
    assert any(b'Marker Title' in content for content in rig.bytes().values())
    while rig.clock.now < START + KEEP:   # nothing but the timer touches the store
        assert 0 < rig.timers.set.seconds <= 3600
        rig.clock.now += rig.timers.set.seconds
        rig.timers.set.run()
    assert rig.clock.now == START + KEEP
    assert rig.count('lists') == rig.count('items') == 0 and rig.store.connections()['youtube']['account_name'] is None
    assert not any(word in content for content in rig.bytes().values() for word in (b'Marker Title', b'Aster Channel', b'v0000000001'))
    assert rig.store.next_expiry() is None and rig.timers.set.seconds == 3600


def test_a_blocked_checkpoint_is_tried_every_minute(rig):
    rig.fill(*rig.lists('One'), ok(1, 'Aster - Marker Title'))
    reader = sqlite3.connect(rig.path)
    reader.execute('BEGIN')
    reader.execute('SELECT * FROM items').fetchall()
    rig.clock.now += KEEP
    began = time.monotonic()
    for _ in range(3):
        rig.timers.set.run()
        assert rig.timers.set.seconds == 60 and rig.rows("SELECT value FROM meta WHERE key = 'wal_pending'") == [(1,)]
    size = len(rig.bytes()['-wal'])
    rig.timers.set.run()
    assert len(rig.bytes()['-wal']) - size < 20_000   # a turn that only waits does not write the file anew
    assert time.monotonic() - began < live_store.BUSY_MS / 1000   # four turns, and none waits for the reader
    reader.close()
    rig.timers.set.run()
    assert rig.timers.set.seconds == 3600 and rig.rows("SELECT value FROM meta WHERE key = 'wal_pending'") == [(0,)]
    assert rig.bytes()['-wal'] == b'' and b'Marker Title' not in rig.bytes()['']


def test_a_sweep_waits_while_a_pull_writes(rig):
    playlist, gone = rig.lists('One', 'Gone')
    rig.fill(gone, ok(9))
    rig.lists('One')
    with rig.store.pulling():
        assert rig.count('items') == 0   # swept at the start
        rig.store.save_details('youtube', rig.conn, [video(1, duration_ms=433000)])   # its list is still being read
        for turn in (rig.timers.set.run, rig.store.sweep):
            turn()
            assert rig.count('items') == 1 and rig.timers.set.seconds == 60
        rig.fill(playlist, ok(1))
        rig.store.save_details('youtube', rig.conn, [video(2)])
    assert rig.rows('SELECT duration_ms FROM items') == [(433000,)]   # and at its end: nothing names the second
    with pytest.raises(RuntimeError), rig.store.pulling():
        raise RuntimeError
    rig.store.save_details('youtube', rig.conn, [video(2)])
    rig.timers.set.run()
    assert rig.count('items') == 1   # a pull that failed holds no sweep back


def test_the_timer_goes_with_the_store(rig, monkeypatch, caplog):
    def fail():
        raise sqlite3.OperationalError('Aster - Marker Title')

    with monkeypatch.context() as patch:
        patch.setattr(rig.store, '_sweep', fail)
        rig.timers.set.run()
    assert rig.timers.set.seconds == 60 and 'OperationalError' in caplog.text and 'Marker' not in caplog.text
    timer = rig.timers.set
    rig.store.close()
    rig.store.close()
    assert timer.cancelled
    timer.run()   # it had fired just before the close
    assert rig.timers.set is timer
    for late in (rig.store.sweep, rig.store.connections, rig.store.take_unit, rig.store.items):
        with pytest.raises(Closed):
            late()
    with pytest.raises(Closed):
        rig.lists('One')
    # The real timer is a daemon and ends with the store.
    store = LiveStore(rig.path)
    real, = (thread for thread in threading.enumerate() if thread.name == 'cratemind-live-sweep')
    assert real.daemon and real.interval <= 3600
    store.close()
    real.join(10)
    assert not real.is_alive()


def test_a_pull_that_outlives_the_store_ends_quietly(rig):
    with pytest.raises(Closed), rig.store.pulling():
        rig.store.close()
        rig.lists('One')


# --- Opening ----------------------------------------------------------------------------------------------------------

def test_the_file_is_the_users_own_and_opens_again(rig, monkeypatch):
    monkeypatch.setattr(llm_config, 'data_dir', lambda: rig.path.parent.parent)
    assert live_store.cache_path() == rig.path
    rig.fill(*rig.lists('One'), ok(1))
    rig.store.change('youtube', rig.conn, {'last_result': 'running'})
    if os.name == 'posix':
        for path in (rig.path, rig.path.with_name(rig.path.name + '-wal'), rig.path.with_name(rig.path.name + '-shm')):
            assert stat.S_IMODE(path.stat().st_mode) == 0o600
        assert stat.S_IMODE(rig.path.parent.stat().st_mode) == 0o700
    assert rig.rows('PRAGMA journal_mode') == [('wal',)] and rig.rows('PRAGMA secure_delete') == [(1,)] and rig.rows('PRAGMA user_version') == [(1,)]
    rig.store.close()
    rig.store = rig.open()
    assert rig.count('visible_entries') == 1 and not rig.store.entries_orphaned()
    assert rig.store.connections()['youtube']['last_result'] == 'stopped'
    with pytest.raises(sqlite3.OperationalError), rig.store.reading() as db:
        db.execute('DELETE FROM items')   # readers only read
    rig.store.sweep()


@pytest.mark.parametrize('code', ['BUSY', 'LOCKED', 'PERM', 'READONLY', 'IOERR', 'FULL', 'CANTOPEN', 'CORRUPT', 'NOTADB'])
@pytest.mark.parametrize('at', ['PRAGMA user_version', 'BEGIN IMMEDIATE'])
def test_busy_denied_and_full_disk_touch_nothing(rig, monkeypatch, code, at):
    """The last two are what SQLite says while quick_check finds the file sound: not verified, so not removed."""
    rig.fill(*rig.lists('One'), ok(1))
    rig.store.close()
    before = rig.bytes()

    class Failing(sqlite3.Connection):
        def execute(self, sql, *values):
            if sql == at:
                error = (sqlite3.DatabaseError if code in ('CORRUPT', 'NOTADB') else sqlite3.OperationalError)('made up')
                error.sqlite_errorcode = getattr(sqlite3, f'SQLITE_{code}')
                raise error
            return super().execute(sql, *values)

    real = sqlite3.connect
    with monkeypatch.context() as patch:
        patch.setattr(sqlite3, 'connect', lambda *values, **more: real(*values, factory=Failing, **more))
        with pytest.raises(sqlite3.DatabaseError):
            rig.open()
    assert rig.bytes() == before
    rig.store = rig.open()
    assert rig.count('visible_entries') == 1 and not rig.store.entries_orphaned()


def test_a_file_that_another_program_holds_or_that_may_not_be_read_stays(rig, monkeypatch):
    rig.fill(*rig.lists('One'), ok(1))
    rig.store.close()
    before = rig.bytes()
    monkeypatch.setattr(live_store, 'BUSY_MS', 0)
    other = sqlite3.connect(rig.path, isolation_level=None)
    other.execute('BEGIN IMMEDIATE')
    with pytest.raises(sqlite3.OperationalError):
        rig.open()
    other.execute('ROLLBACK')
    other.close()
    assert rig.bytes() == before
    if os.name == 'posix' and os.geteuid() != 0:
        rig.path.chmod(0)
        with pytest.raises(OSError):
            rig.open()
        rig.path.chmod(0o600)
        assert rig.bytes() == before
    rig.path = rig.path.parent / 'missing' / 'cache' / 'streaming.sqlite'
    with pytest.raises(OSError):   # the data folder itself is not there: it is not made here
        rig.open()


def test_only_verified_corruption_removes_the_file_and_its_sidecars(rig):
    rig.fill(*rig.lists('One'), *(ok(n) for n in range(400)))
    rig.store.close()
    sound = rig.path.read_bytes()
    beside = rig.path.with_name('another.sqlite')
    beside.write_bytes(b'not ours')

    def damaged(content):
        rig.path.write_bytes(content)
        for name in ('-wal', '-shm'):
            rig.path.with_name(rig.path.name + name).write_bytes(b'left behind')

    page = len(sound) // 4096 // 2 * 4096
    for content, kept in ((b'this is no database' * 500, set()), (sound[:4096 * 2] + b'\xff' * page + sound[4096 * 2 + page:], {'youtube'})):
        damaged(content)
        store = rig.store = rig.open()
        assert store.entries_orphaned() and store.connections().keys() == kept and rig.count('lists') == 0
        assert not any(b'left behind' in part or b'no database' in part for part in rig.bytes().values())
        store.entries_removed()
        store.close()
        store = rig.open()
        assert not store.entries_orphaned()
        store.close()
    assert beside.read_bytes() == b'not ours'


def spoil_items(path):
    """Damages the pages that hold the rows of `items` (nothing else names an uploader); how many they were."""
    content = path.read_bytes()
    pages = [at for at in range(4096, len(content), 4096) if b'Nightlabel' in content[at:at + 4096]]
    with path.open('r+b') as file:
        for at in pages:
            file.seek(at)
            file.write(b'\xff' * 4096)
    return len(pages)


def test_a_damaged_file_made_again_keeps_the_connections_and_his_answers(rig):
    night, = rig.lists('One')
    rig.fill(night, *(ok(n) for n in range(400)))
    items = dict(rig.rows('SELECT key, id FROM items'))
    first, second = (items[video(n)['key']] for n in (1, 2))
    rig.store.save_answer('youtube', rig.conn, KEY, first, A, 'same', FILE)
    rig.store.save_answer('youtube', rig.conn, KEY, second, B, 'different', FILE)
    rig.store.change('youtube', rig.conn, {'want_lists': 1, 'last_result': 'done', 'last_pull_at': START})
    before = rig.rows('SELECT service, remote_key, entity_id, decision, decided_at, file_hash, path_hash, duration_s FROM answers')
    rig.store.close()
    assert spoil_items(rig.path) > 3
    store = rig.store = rig.open()
    row = store.connections()['youtube']
    assert (row['conn'], row['state'], row['account_name'], row['want_lists']) == (rig.conn, 'connected', 'Aster Channel', 1)
    assert (row['last_result'], row['last_pull_at']) == ('', None) and rig.count('lists') == rig.count('items') == 0
    assert rig.rows('SELECT service, remote_key, entity_id, decision, decided_at, file_hash, path_hash, duration_s FROM answers') == before
    assert store.entries_orphaned()   # of a service whose row could not be read
    rig.fill(*rig.lists('One'), ok(1), ok(2))
    assert store.tie_answers('youtube', rig.conn, KEY) == 2
    items = dict(rig.rows('SELECT key, id FROM items'))
    assert store.answers({A: FILE, B: FILE}) == {(items[video(1)['key']], A): 'same', (items[video(2)['key']], B): 'different'}


def test_an_answer_without_its_connection_is_not_kept(rig):
    night, = rig.lists('One')
    rig.fill(night, *(ok(n) for n in range(400)))
    rig.store.save_answer('youtube', rig.conn, KEY, rig.rows('SELECT min(id) FROM items')[0][0], A, 'same', FILE)
    rig.store.close()
    db = sqlite3.connect(rig.path)
    db.execute("UPDATE connections SET state = 'garbage'")
    db.commit()
    db.close()
    spoil_items(rig.path)
    rig.store = rig.open()
    assert rig.store.connections() == {} and rig.count('answers') == 0


def test_corruption_met_while_the_app_runs_ends_the_same_way(rig):
    playlist, = rig.lists('One')
    rig.fill(playlist, *(ok(n) for n in range(400)))
    rig.store.sweep()
    size = rig.path.stat().st_size
    with rig.path.open('r+b') as file:
        file.seek(4096 * 2)
        file.write(b'\xff' * (size - 4096 * 2))
    with rig.store._lock:
        rig.store._db.execute('PRAGMA shrink_memory')   # so the pages are read from the file again
    with pytest.raises(sqlite3.DatabaseError):
        rig.fill(playlist, ok(1))
    assert rig.store.entries_orphaned() and rig.store.connections()['youtube']['conn'] == rig.conn and rig.count('lists') == 0
    rig.fill(*rig.lists('One'), ok(1))
    assert rig.count('visible_entries') == 1


def test_a_newer_schema_is_kept(rig):
    rig.fill(*rig.lists('One'), ok(1))
    rig.store.close()
    newer = sqlite3.connect(rig.path)
    newer.execute('PRAGMA user_version = 2')
    newer.close()
    before = rig.bytes()
    with pytest.raises(Refused) as refused:
        rig.open()
    assert refused.value.code == 'newer_file' and rig.bytes() == before


# --- Connections ------------------------------------------------------------------------------------------------------

def test_every_writer_needs_its_own_connection(rig):
    playlist, = rig.lists('One')
    rig.fill(playlist, ok(1))
    item, = rig.store.items()
    old, before = rig.conn, rig.rows('SELECT * FROM lists')
    row = {'key': remote_key('youtube', 'playlist', 'Two'), 'name': 'Two', 'url': None, 'seen_count': 1, 'seen_mark': 'm1'}
    writers = {
        'save_lists': lambda conn: rig.store.save_lists('youtube', conn, 'playlist', [row]),
        'save_list': lambda conn: rig.store.save_list('youtube', conn, playlist, [], read_mark='m2', read_at=START),
        'list_unreadable': lambda conn: rig.store.list_unreadable('youtube', conn, playlist),
        'save_details': lambda conn: rig.store.save_details('youtube', conn, [video(2)]),
        'change': lambda conn: rig.store.change('youtube', conn, {'last_result': 'done'}),
        'save_answer': lambda conn: rig.store.save_answer('youtube', conn, KEY, item['id'], A, 'same', FILE),
        'tie_answers': lambda conn: rig.store.tie_answers('youtube', conn, KEY),
        'purge': lambda conn: rig.store.purge('youtube', conn),
        'begin': lambda conn: rig.store.begin('youtube', new_conn(), conn, client_id='x', remote_user='x', account_name='x'),
    }

    def refused(name, conn):
        with pytest.raises(Refused) as error:
            writers[name](conn)
        return error.value.code == 'not_connected' and rig.rows('SELECT * FROM lists') == before and rig.count('answers') == 0

    assert all(refused(name, new_conn()) for name in writers)   # another sign-in has taken its place
    assert refused('purge', old)   # and nothing of a living connection is purged
    # The same account again: nothing is lost, and what the old sign-in still sends is refused.
    rig.conn = new_conn()
    rig.store.change('youtube', old, {'conn': rig.conn, 'state': 'connected', 'reason': ''}, was=live_store.VISIBLE)
    assert all(refused(name, old) for name in writers) and rig.count('visible_entries') == 1
    rig.store.change('youtube', rig.conn, {'state': 'signed_out', 'reason': 'signed_out'})
    assert all(refused(name, rig.conn) for name in ('save_lists', 'save_list', 'list_unreadable', 'save_details', 'change'))
    rig.store.change('youtube', rig.conn, {'state': 'disconnecting', 'reason': 'working'}, was=live_store.CONNECTION_STATES)
    assert all(refused(name, rig.conn) for name in writers if name != 'purge')
    for wrong in ({'remote_user': 'x'}, {'state': 'asleep'}, {}):
        with pytest.raises(ValueError):
            rig.store.change('youtube', rig.conn, wrong, was=live_store.CONNECTION_STATES)


def test_a_list_or_an_item_that_is_gone_says_so(rig):
    playlist, = rig.lists('One')
    rig.fill(playlist, ok(1), ok(2))
    first, second = rig.store.items()
    rig.fill(playlist, ok(1))
    calls = [
        ('list_gone', lambda: rig.fill(playlist + 1, ok(1))),
        ('list_gone', lambda: rig.store.list_unreadable('youtube', rig.conn, playlist + 1)),
        ('item_gone', lambda: rig.store.save_answer('youtube', rig.conn, KEY, second['id'], A, 'same', FILE)),
        ('item_gone', lambda: rig.store.replace_link(second['id'] + 1, None, 1))]
    for code, call in calls:
        with pytest.raises(Refused) as refused:
            call()
        assert refused.value.code == code
    assert rig.count('items') == 2 and rig.count('answers') == 0
    link = {'item_id': first['id'], 'entity_id': A, 'sure': False, 'why': 'other_length', 'delta': 3.0}
    rig.store.replace_link(first['id'], link, 1)
    rig.store.replace_link(first['id'], {**link, 'entity_id': B}, 1)
    assert rig.rows('SELECT entity_id, sure, delta FROM links') == [(B, 0, 3.0)]
    rig.store.replace_link(first['id'], None, 1)
    assert rig.count('links') == 0


def test_a_comparison_stays_the_current_one_over_one_answer_alone(rig):
    rig.fill(*rig.lists('One'), ok(1))
    item = rig.store.items()[0]['id']

    def answered(others=0, clear=False):
        """Whether the comparison made just before the answer is still the current one after it."""
        over = rig.store.comparison()['revision']
        assert rig.store.publish([], over, 'stamp')
        for _ in range(others):   # what else moved while the item was matched
            rig.store.change('youtube', rig.conn, {'last_result': 'done'})
        rig.store.save_answer('youtube', rig.conn, KEY, item, B if clear else A, 'clear' if clear else 'same', FILE)
        rig.store.replace_link(item, None, over)
        seen = rig.store.comparison()
        return seen['compared'] == seen['revision']

    assert answered() and answered(clear=True) and not answered(others=1)
    # An old comparison is not made a current one.
    rig.store.change('youtube', rig.conn, {'last_result': 'done'})
    over = rig.store.comparison()['revision']
    rig.store.save_answer('youtube', rig.conn, KEY, item, A, 'different', FILE)
    rig.store.replace_link(item, None, over)
    assert rig.store.comparison()['compared'] < over


def test_another_account_and_a_disconnect_leave_nothing(rig):
    rig.fill(*rig.lists('MarkerList'), ok(1, 'Aster - Marker Title', uploader='Marker Label'))
    item, = rig.store.items()
    rig.store.save_answer('youtube', rig.conn, KEY, item['id'], A, 'same', FILE)
    rig.store.take_unit()
    spotify = rig.connect('spotify', name='Marker Spotify')
    old = rig.store.connections()['youtube']
    rig.conn = new_conn()
    rig.store.begin('youtube', rig.conn, old['conn'], client_id='another', remote_user='other', account_name='Cinder Channel')
    row = rig.store.connections()['youtube']
    assert (row['state'], row['conn'], row['want_lists'], row['account_name']) == ('pending', rig.conn, 0, 'Cinder Channel')
    assert row['remote_user'] != old['remote_user'] == b'Aster Channel'.hex()

    def nothing_left(*words):
        return not any(rig.count(table) for table in ('lists', 'list_items', 'items', 'links', 'answers')) and not any(
            word in part for part in rig.bytes().values() for word in words)

    assert nothing_left(b'MarkerList', b'Marker Title', b'Marker Label', b'Aster Channel', b'v0000000001')
    rig.store.change('youtube', rig.conn, {'state': 'connected'}, was=('pending',))
    rig.fill(*rig.lists('MarkerList'), ok(1, 'Aster - Marker Title'))
    rig.store.change('youtube', rig.conn, {'state': 'disconnecting', 'reason': 'working'})
    rig.store.purge('youtube', rig.conn)
    assert nothing_left(b'MarkerList', b'Marker Title', b'Cinder Channel', b'another')
    # The row waits until the caller has emptied the password store; then it goes too. The other service is untouched.
    rig.store.change('youtube', rig.conn, {'reason': 'not_removed'}, was=('disconnecting',))
    assert rig.store.connections()['youtube']['reason'] == 'not_removed'
    rig.store.purge('youtube', rig.conn, row=True)
    assert list(rig.store.connections()) == ['spotify'] and rig.store.connections()['spotify']['conn'] == spotify
    with pytest.raises(Refused):
        rig.store.purge('youtube', rig.conn, row=True)
    assert rig.count('quota') == 1   # the day's units are counted whoever is connected


def test_no_copy_of_a_deleted_row_stays_in_the_file(rig):
    """With secure_delete alone these very rows leave nine old copies behind (SQLite 3.54.1): it moves rows between
    pages and forgets where they stood."""
    chance, kept, ids = random.Random(8), set(), {}
    playlist, = rig.lists('One')
    for turn in range(40):
        kept = set(chance.sample(sorted(kept), len(kept) * 3 // 4)) | set(range(turn * 300, turn * 300 + 300))
        rig.fill(playlist, *(
            ('ok', {'key': remote_key('youtube', 'video', f'{ids.setdefault(n, chance.randrange(10 ** 6)):06d}Marker{n:06d}'),
                    'title': f'Marker{n:06d}' + 'x' * chance.randint(0, 80)}) for n in sorted(kept)))
        rig.store.sweep()
    assert {int(n) for part in rig.bytes().values() for n in re.findall(rb'Marker(\d{6})', part)} == kept


# --- A pull -----------------------------------------------------------------------------------------------------------

def test_a_list_is_replaced_whole_and_its_details_are_not_asked_for_twice(rig):
    began = rig.clock.now
    playlist, = rig.lists('One')
    assert [(row['id'], row['seen_mark'], row['stored']) for row in rig.store.lists_to_read('youtube', ['playlist'])] == [(playlist, 'm1', 0)]
    rig.clock.now += 20   # between two pages of the list
    rig.store.save_details('youtube', rig.conn, [video(1, duration_ms=433000, music=1, artist='Aster')])
    rig.clock.now += 20
    entries = [ok(2), ok(1, 'Aster - Signal (as the list has it)'), ok(2)]
    rig.store.save_list('youtube', rig.conn, playlist, entries, read_mark='m1', read_at=began)
    assert rig.store.lists_to_read('youtube', ['playlist']) == []
    assert rig.store.items_to_detail('youtube', ['playlist', 'likes']) == [video(2)['key']]
    first = next(item for item in rig.store.items() if item['key'] == video(1)['key'])
    assert (first['duration_ms'], first['music'], first['artist'], first['title']) == (433000, 1, 'Aster', 'Aster - Signal (as the list has it)')
    assert (first['read_at'], first['details_at'], first['expires_at']) == (began + 20, began + 20, began + 20 + KEEP)
    # The service leaves the second out: asked, unknown, and not asked again by the next pull.
    rig.store.save_details('youtube', rig.conn, [], left_out=[video(2)['key']])
    rig.lists('One')
    assert rig.store.lists_to_read('youtube', ['playlist']) == [] == rig.store.items_to_detail('youtube', ['playlist'])
    second = next(item for item in rig.store.items() if item['key'] == video(2)['key'])
    assert second['duration_ms'] is None and second['title'] == 'Aster - Signal 2'
    # Details are the whole of an item: what they no longer say is unknown again.
    rig.store.save_details('youtube', rig.conn, [{'key': video(1)['key'], 'title': 'Aster - Signal'}])
    first = next(item for item in rig.store.items() if item['key'] == video(1)['key'])
    assert (first['title'], first['duration_ms'], first['artist'], first['uploader']) == ('Aster - Signal', None, None, None)
    # An edit makes it read again, and so do 20 days.
    rig.lists('One', mark='m2')
    assert len(rig.store.lists_to_read('youtube', ['playlist'])) == 1
    rig.store.save_list('youtube', rig.conn, playlist, [ok(1)], read_mark='m2', read_at=rig.clock.now, whole_items=True)
    assert rig.store.lists_to_read('youtube', ['playlist']) == [] == rig.store.items_to_detail('youtube', ['playlist'])
    assert rig.rows('SELECT position, key FROM visible_entries') == [(0, video(1)['key'])]
    rig.clock.now += 20 * DAY
    assert len(rig.store.lists_to_read('youtube', ['playlist'])) == 1


# --- The comparison and his answers -----------------------------------------------------------------------------------

def test_a_comparison_is_published_only_over_what_it_was_made_from(rig):
    playlist, = rig.lists('One')
    rig.fill(playlist, ok(1))
    item, = rig.store.items()
    links = [{'item_id': item['id'], 'entity_id': A, 'sure': True, 'why': 'same_track', 'delta': None}]
    seen = rig.store.comparison()
    assert (seen['compared'], seen['stamp']) == (0, None)
    for move in (lambda: rig.fill(playlist, ok(1)), lambda: rig.store.change('youtube', rig.conn, {'last_result': 'done'}),
                 lambda: rig.store.save_answer('youtube', rig.conn, KEY, item['id'], A, 'different', FILE)):
        revision = rig.store.comparison()['revision']
        move()
        assert not rig.store.publish(links, revision, 'stamp') and rig.count('links') == 0
    # What changes nothing moves nothing: units, a sweep with nothing to delete, answers with nothing to tie.
    revision = rig.store.comparison()['revision']
    rig.store.take_unit()
    rig.store.sweep()
    assert rig.store.tie_answers('youtube', rig.conn, KEY) == 0
    assert rig.store.publish(links, revision, 'stamp')
    assert rig.store.comparison() == {'revision': revision, 'compared': revision, 'stamp': 'stamp'}
    assert rig.store.publish([], revision, 'later') and rig.count('links') == 0


def test_two_refusals_of_one_item_stand_together(rig):
    rig.fill(*rig.lists('One'), ok(1), ok(2))
    first, second = (item['id'] for item in rig.store.items())
    files = {entity: {'quick_hash': f'hash of {entity}', 'path': None, 'duration_s': None} for entity in (A, B, C)}

    def answer(item, entity, decision):
        rig.store.save_answer('youtube', rig.conn, KEY, item, entity, decision, files[entity])

    answer(first, A, 'different')
    answer(first, B, 'different')
    answer(first, C, 'same')
    answer(second, A, 'same')
    assert rig.store.answers(files) == {(first, A): 'different', (first, B): 'different', (first, C): 'same', (second, A): 'same'}
    answer(first, B, 'same')   # a second answer to the same pair takes the first one's place
    answer(first, C, 'clear')
    assert rig.store.answers(files, first) == {(first, A): 'different', (first, B): 'same'}
    with pytest.raises(ValueError):
        answer(first, A, 'maybe')
    # Neither the service's id nor the path of his file is written with an answer.
    assert video(1)['key'] not in str(rig.rows('SELECT * FROM answers'))


def test_an_answer_survives_retagging_and_not_a_reused_id(rig):
    playlist, = rig.lists('One')
    rig.fill(playlist, ok(1), ok(2))
    item = rig.store.items()[0]['id']
    rig.store.save_answer('youtube', rig.conn, KEY, item, A, 'same', FILE)

    def counts(**changed):
        return bool(rig.store.answers({A: {**FILE, **changed}}))

    assert counts() and counts(quick_hash='retagged') and counts(quick_hash='retagged', duration_s=434.0)
    assert counts(path='/made-up/moved.flac', duration_s=None)   # the same bytes in another folder
    other = {'quick_hash': 'another', 'path': '/made-up/other.flac'}
    assert not counts(**other) and not counts(**other, duration_s=434.0)   # the id now names another file
    assert not counts(quick_hash='another', duration_s=434.5) and not counts(quick_hash='another', duration_s=None)
    assert not counts(quick_hash=None, path=None) and rig.store.answers({B: FILE}) == {}
    # It outlives its item, and finds it again when the list comes back, with the same key only.
    rig.clock.now += KEEP
    rig.store.sweep()
    assert rig.rows('SELECT item_id FROM answers') == [(None,)] and rig.store.answers({A: FILE}) == {}
    assert rig.store.answers_wait() == ['youtube']
    rig.fill(*rig.lists('One'), ok(3), ok(1))
    assert rig.store.tie_answers('youtube', rig.conn, b'another key') == 0
    assert rig.store.tie_answers('youtube', rig.conn, KEY) == 1 and rig.store.tie_answers('youtube', rig.conn, KEY) == 0
    back = next(row['id'] for row in rig.store.items() if row['key'] == video(1)['key'])
    assert back != item and rig.store.answers({A: FILE}) == {(back, A): 'same'} and rig.store.answers_wait() == []


# --- YouTube's units --------------------------------------------------------------------------------------------------

def test_the_unit_is_committed_before_the_request(rig, monkeypatch):
    monkeypatch.setattr(live_store, 'UNITS_A_DAY', 3)
    other = sqlite3.connect(rig.path)
    day = live_store.pacific_day(START)[0]
    for used in (1, 2, 3):
        assert rig.store.take_unit() == day
        assert other.execute('SELECT * FROM quota').fetchall() == [(day, used)]   # another connection sees it: committed
    assert rig.store.take_unit() is None and other.execute('SELECT * FROM quota').fetchall() == [(day, 3)]
    # A late "quota exceeded" fills the day its unit was taken from, not the new one.
    rig.clock.now = live_store.pacific_day(START)[1]
    tomorrow = rig.store.take_unit()
    assert tomorrow > day
    rig.store.fill_day(day)
    assert rig.store.take_unit() == tomorrow
    rig.store.fill_day(tomorrow)
    assert rig.store.take_unit() is None
    other.close()


def test_a_locked_file_is_not_a_full_day(rig, monkeypatch):
    assert rig.rows('PRAGMA busy_timeout') == [(5000,)]   # SQLite itself tries again for this long
    rig.store.close()
    monkeypatch.setattr(live_store, 'BUSY_MS', 0)
    rig.store = rig.open()
    other = sqlite3.connect(rig.path, isolation_level=None)
    other.execute('BEGIN IMMEDIATE')
    with pytest.raises(sqlite3.OperationalError) as error:
        rig.store.take_unit()
    assert error.value.sqlite_errorcode == sqlite3.SQLITE_BUSY
    other.execute('ROLLBACK')
    other.close()
    assert rig.count('quota') == 0 and rig.store.take_unit()


def test_the_pacific_day_at_both_changeovers_agrees_with_zoneinfo():
    def at(text):
        return int(datetime.fromisoformat(text).timestamp())

    # Worked out by hand: the last second of a day, the first of the next, on both sides of both changeovers of 2026.
    for now, day, ends in (
            ('2026-03-08T07:59:59+00:00', '2026-03-07', '2026-03-08T08:00:00+00:00'),
            ('2026-03-08T08:00:00+00:00', '2026-03-08', '2026-03-09T07:00:00+00:00'),
            ('2026-03-09T06:59:59+00:00', '2026-03-08', '2026-03-09T07:00:00+00:00'),
            ('2026-11-01T06:59:59+00:00', '2026-10-31', '2026-11-01T07:00:00+00:00'),
            ('2026-11-01T07:00:00+00:00', '2026-11-01', '2026-11-02T08:00:00+00:00'),
            ('2026-11-02T07:59:59+00:00', '2026-11-01', '2026-11-02T08:00:00+00:00'),
            ('2026-12-22T12:00:00+00:00', '2026-12-22', '2026-12-23T08:00:00+00:00')):
        assert live_store._pacific_by_rule(at(now)) == live_store.pacific_day(at(now)) == (day, at(ends))
    try:
        ZoneInfo('America/Los_Angeles')
    except ZoneInfoNotFoundError:
        pytest.skip('this computer has no time zone data to compare with')
    for year in range(2026, 2032):
        for day in (datetime(year, 3, 6, tzinfo=UTC), datetime(year, 10, 30, tzinfo=UTC)):
            for half_hour in range(48 * 14):
                now = (day + timedelta(minutes=30 * half_hour)).timestamp()
                assert live_store._pacific_by_rule(now) == live_store.pacific_day(now)


def test_the_pacific_day_without_time_zone_data(monkeypatch):
    def missing(name):
        raise ZoneInfoNotFoundError(name)

    monkeypatch.setattr(live_store, 'ZoneInfo', missing)
    assert live_store.pacific_day(START) == live_store._pacific_by_rule(START) == ('2027-01-15', START + DAY)


# --- Speed ------------------------------------------------------------------------------------------------------------

def test_each_hot_query_uses_its_index(rig):
    first, second = rig.lists('One', 'Two')
    rig.fill(first, ok(1), ok(2))
    item = rig.store.items()[0]['id']

    def plan(sql):
        return [row[3] for row in rig.rows(f'EXPLAIN QUERY PLAN {sql}')]

    # What the page, the card and an answer ask for, through the views.
    for sql, index in (
            (f'SELECT * FROM visible_entries WHERE list_id = {first} ORDER BY position LIMIT 100', 'sqlite_autoindex_list_items_1 (list_id=?)'),
            (f'SELECT list_id, state FROM visible_entries WHERE item_id = {item}', 'list_items_item (item_id=?)'),
            ("SELECT * FROM visible_lists WHERE service = 'youtube'", 'lists_service (service=?)'),
            ("SELECT item_id, entity_id FROM links WHERE sure = 1 AND entity_id IN (SELECT value FROM json_each('[]'))", 'links_entity (entity_id=? AND sure=?)'),
            ("SELECT list_name, leaves_at FROM visible_entries WHERE state = 'ok' AND item_id IN (SELECT value FROM json_each('[]')) ORDER BY item_id",
             'list_items_item (item_id=?)')):
        steps = plan(sql)
        assert any(index in step for step in steps), steps
        assert not any(step.startswith('SCAN') and 'json_each' not in step or 'TEMP B-TREE' in step for step in steps), steps

    # What the store runs by itself, as it runs it.
    ran = []
    rig.store._db.set_trace_callback(ran.append)
    rig.store.items(item)
    rig.store.answers({}, item)
    rig.store.next_expiry()
    rig.store.items_to_detail('youtube', ['playlist'])
    rig.clock.now += KEEP
    rig.store.sweep()
    rig.store._db.set_trace_callback(None)
    # Lists are a few hundred. Items, entries, links and answers are tens of thousands: a statement goes through them all
    # only to look for the items that no entry names, and that by the index.
    steps = {sql: plan(sql) for sql in ran if re.match(r'SELECT|DELETE|UPDATE', sql) and 'meta' not in sql and 'connections SET' not in sql}
    assert len(steps) >= 9
    for sql, found in steps.items():
        if 'NOT EXISTS' in sql:
            assert any('COVERING INDEX list_items_item (item_id=?)' in step for step in found), found
            continue
        assert not any(re.match(r'SCAN (items|list_items|links|answers|i|e)\b(?! USING)', step) for step in found), (sql, found)
    used = ' '.join(step for found in steps.values() for step in found)
    assert 'items_expiry (expires_at>?)' in used and 'items_expiry (expires_at<?)' in used and 'answers_item (item_id=?)' in used
