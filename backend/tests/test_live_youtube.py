"""live_pull and youtube: one pull against a made-up YouTube (tests/live_service.py). The clock, the waits and the sign-in
are the test's own, so nothing sleeps and no thread runs."""
import sqlite3
import threading

import pytest

from app.services.streaming_sync import live_http, live_pull, live_store, youtube
from app.services.streaming_sync.live_pull import Ended, Gone, Pull
from app.services.streaming_sync.live_shapes import OUTCOMES, STATES, new_conn, remote_key
from app.services.streaming_sync.live_store import KEEP, LiveStore, pacific_day
from app.services.streaming_sync.oauth import Refused, remote_user
from tests.live_service import YouTube, refused
from tests.test_live_oauth import OFFLINE
from tests.test_live_store import DAY, START, Clock, Timers

BOTH = ("likes", "playlist")


class Stop(threading.Event):
    """A run's stop event that waits for nobody and remembers how long it was asked to."""

    def __init__(self):
        super().__init__()
        self.waited, self.during = [], lambda: None

    def wait(self, timeout=None):
        self.waited.append(timeout)
        self.during()
        return self.is_set()


class Rig:
    name, reader, made, whose = "youtube", youtube.Reader, YouTube, "UC-made-up"

    def __init__(self, folder):
        self.clock, self.service = Clock(), self.made()
        self.path = folder / "cache" / "streaming.sqlite"
        self.store = LiveStore(self.path, clock=self.clock, timer=Timers())
        self.conn, self.current = new_conn(), "access-1-NEVER"
        self.store.begin(self.name, self.conn, None, client_id="made-up-client", remote_user=remote_user(self.name, self.whose),
                         account_name="Made-up channel")
        self.store.change(self.name, self.conn, {"state": "connected"}, was=("pending",))
        self.service.before = self.counted
        self.counted_to = 0
        self.refusals, self.renewed = [], 0
        self.stop, self.closing, self.told = Stop(), Stop(), []

    def token(self, service, conn, stale=""):
        """In the place of SignIns.token."""
        assert (service, conn) == (self.name, self.conn)
        if self.refusals:
            raise self.refusals.pop(0)
        if stale == self.current:
            self.renewed += 1
            self.current = f"access-{self.renewed + 1}-NEVER"
        return self.current

    def counted(self, _what, _asked):
        """Whenever a request goes out, its unit is already in the file for anybody to see."""
        other = sqlite3.connect(self.path)
        used = other.execute("SELECT sum(used) FROM quota").fetchone()[0]
        other.close()
        assert used == self.counted_to + 1
        self.counted_to = used

    def pull(self, *kinds, stop=None):
        """One pull of the kinds, both when none is named, and how it ended."""
        self.stop, self.counted_to = stop or Stop(), self.used()
        with self.store.pulling():
            return Pull(self.store, self, self.reader, self.name, self.conn, kinds or BOTH, self.stop, self.closing,
                        lambda done, total: self.told.append((done, total)), self.clock).run()

    def used(self):
        return self.rows("SELECT coalesce(sum(used), 0) FROM quota")[0][0]

    def rows(self, sql, *values):
        with self.store.reading() as db:
            return [tuple(row) for row in db.execute(sql, values)]

    def lists(self):
        return {name: (state, read_at) for name, state, read_at in self.rows("SELECT name, state, read_at FROM visible_lists ORDER BY id")}

    def entries(self, name):
        return self.rows("SELECT state, title, duration_ms FROM visible_entries WHERE list_name = ? ORDER BY position", name)

    def item(self, video_id):
        found = [item for item in self.store.items() if item["key"] == remote_key("youtube", "video", video_id)]
        return found[0] if found else None

    def row(self):
        return self.store.connections()[self.name]


@pytest.fixture
def rig(tmp_path, monkeypatch):
    rig = Rig(tmp_path)
    monkeypatch.setattr(live_http, "_open", rig.service)
    yield rig
    rig.store.close()


def ended(how):
    return how.reason, how.until


# --- What is read, and what the rows hold -----------------------------------------------------------------------------

def test_a_first_pull_reads_lists_likes_and_lengths(rig):
    s = rig.service
    s.clip(1, seconds=433), s.clip(2, uploader="Aster - Topic", category="24"), s.clip(3, category="20", seconds=3723)
    s.clip(4, category="24", description="Provided to YouTube by Nightlabel\n\nSignal 4"), s.clip(5, category="", answered=False)
    s.clip(6), s.clip(7)
    s.videos["v0000000006"]["duration"], s.videos["v0000000007"]["duration"] = "P0D", ""
    s.playlist("Night", "v0000000001", "private", "v0000000002", "deleted", "v0000000001")
    s.playlist("Empty")
    s.liked = ["v0000000003", "v0000000004", "v0000000005", "v0000000006", "v0000000007"]
    assert ended(rig.pull()) == ("done", None) and rig.told == [(0, 3), (1, 3), (2, 3), (3, 3)]
    assert rig.lists() == {"Likes": ("ok", START), "Night": ("ok", START), "Empty": ("ok", START)}
    assert rig.entries("Night") == [("ok", "Aster - Signal 1", 433000), ("private", None, None), ("ok", "Aster - Signal 2", 433000),
                                    ("deleted", None, None), ("ok", "Aster - Signal 1", 433000)]   # a repeated video is two entries
    items = {n: rig.item(f"v{n:010d}") for n in range(1, 8)}
    assert [(items[n]["uploader"], items[n]["artist"], items[n]["music"]) for n in (1, 2)] == [
        ("Nightlabel", None, 1), ("Aster - Topic", "Aster", 1)]   # the uploader, never the owner of the playlist
    assert items[3] is None   # a Like that is no music is not compared
    assert (items[4]["music"], items[5]["music"], items[5]["duration_ms"], items[5]["details_at"]) == (1, None, None, START)
    assert items[6]["duration_ms"] is None and items[7]["duration_ms"] is None   # a stream, and a premiere to come
    assert rig.rows("SELECT duration_ms, url FROM visible_entries WHERE title = 'Aster - Signal 3'") == [
        (3723000, "https://www.youtube.com/watch?v=v0000000003")]
    assert rig.rows("SELECT url FROM visible_lists ORDER BY id") == [("https://www.youtube.com/playlist?list=LL",),
                                                                      ("https://www.youtube.com/playlist?list=PLNight",),
                                                                      ("https://www.youtube.com/playlist?list=PLEmpty",)]
    # The description only says whether it is music.
    assert not any(b"Provided to" in part for part in (rig.path.read_bytes(), rig.path.with_name(rig.path.name + "-wal").read_bytes()))
    # Each video was asked for once: 1 account, 1 page of playlists, the Likes looked at and read, 2 lists, 1 question.
    assert [sorted(asked["id"].split(",")) for what, asked in s.calls if what == "videos"] == [sorted(s.videos)]
    assert rig.used() == s.cost() == 7


def test_lengths_go_out_in_fifties_while_a_list_is_read(rig):
    s = rig.service
    s.playlist("Long", *(s.clip(n) for n in range(120)))
    s.playlist("Again", *(s.clip(n) for n in range(100, 130)))
    assert ended(rig.pull("playlist")) == ("done", None)
    assert [what for what, _ in s.calls] == ["channels", "playlists", "playlistItems", "videos", "playlistItems", "videos",
                                             "playlistItems", "playlistItems", "videos"]
    asked = [key for what, call in s.calls if what == "videos" for key in call["id"].split(",")]
    assert len(asked) == len(set(asked)) == 130 and rig.rows("SELECT count(*) FROM visible_entries WHERE duration_ms = 433000") == [(150,)]


def test_six_list_pages_and_no_change_cost_eight_units(rig):
    s = rig.service
    for n in range(300):
        s.playlist(f"L{n}", s.clip(n % 7))
    s.liked = [s.clip(1)]
    assert ended(rig.pull()) == ("done", None)
    before = rig.used()
    s.cost()
    rig.clock.now += 3600
    assert ended(rig.pull()) == ("done", None)
    assert [what for what, _ in s.calls] == ["channels", "playlistItems"] + ["playlists"] * 6 and rig.used() == 8 + before
    s.cost()
    assert rig.told[-1] == (301, 301)
    # A swap that leaves the count alone moves the list's etag, and a new Like moves the first entry.
    s.playlist("L5", s.clip(400), etag="etag-2")
    s.liked = [s.clip(401)]
    assert ended(rig.pull()) == ("done", None) and rig.entries("L5") == [("ok", "Aster - Signal 400", 433000)]
    assert s.cost() == 8 + 2 + 1


def test_a_list_is_read_again_after_twenty_days_and_only_the_kinds_he_ticked(rig):
    s = rig.service
    s.playlist("Night", s.clip(1))
    s.liked = [s.clip(2)]
    rig.pull()
    rig.clock.now += 19 * DAY
    s.cost()
    rig.pull()
    assert s.cost("playlistItems") == 1   # the look at the Likes
    rig.clock.now += DAY
    s.liked = []
    assert ended(rig.pull("playlist")) == ("done", None)
    assert rig.lists() == {"Likes": ("ok", START), "Night": ("ok", START + 20 * DAY)} and len(rig.entries("Likes")) == 1
    assert s.cost("playlistItems") == 1 and s.cost("videos") == 0
    rig.clock.now = START + 19 * DAY + KEEP   # what he no longer ticks is neither read nor deleted: it expires
    assert list(rig.lists()) == ["Night"]


def test_not_music_in_likes_still_shows_in_a_playlist(rig):
    s = rig.service
    s.playlist("Night", s.clip(1, category="24"))
    s.liked = ["v0000000001", s.clip(2, category="24")]
    rig.pull()
    assert rig.item("v0000000001")["music"] == 0 and rig.item("v0000000002") is None


def test_an_item_never_expires_before_a_later_list(rig):
    s = rig.service
    s.playlist("First", s.clip(1))
    rig.pull("playlist")
    rig.clock.now += 15 * DAY
    s.playlist("Second", "v0000000001")
    s.cost()
    rig.pull("playlist")
    item = rig.item("v0000000001")
    assert item["expires_at"] == rig.clock.now + KEEP and s.cost("videos") == 1
    rig.clock.now = START + KEEP + DAY
    assert rig.entries("Second") == [("ok", "Aster - Signal 1", 433000)]


# --- The outcome table ------------------------------------------------------------------------------------------------

MIDNIGHT = pacific_day(START)[1]
ENDS = {   # what happens -> how the pull ends; the state of the connection; the requests for the refused list; the waits
    "sign_in": ("stopped", None, "signed_out", 1, []), "setup": ("stopped", None, "setup", 1, []),
    "one_list": ("done", None, "connected", 1, []), "quota": ("quota", MIDNIGHT, "connected", 1, []),
    "slow_down": ("slow_down", START + 3600 + 600, "connected", 4, [10, 30, 60]), "down": (None, None, "connected", 3, [1, 3]),
    "unknown": ("unknown", None, "connected", 2, [])}


@pytest.mark.parametrize("row", [row for row in OUTCOMES if row.service in ("", "youtube")], ids=lambda row: f"{row.name}-{row.said or row.status}")
def test_each_outcome_ends_as_the_table_says(rig, row):
    s = rig.service
    s.playlist("Before", s.clip(1)), s.playlist("Refused", s.clip(2)), s.playlist("After", s.clip(3))
    rig.pull("playlist")
    for name in ("Before", "Refused", "After"):
        s.playlists[f"PL{name}"]["etag"] = "etag-2"
    rig.clock.now += 3600
    s.cost()
    status = 418 if row.status is None else row.status[0]
    answer = (OFFLINE if row.said else TimeoutError()) if status == 0 else refused(status, row.said)
    s.instead["playlistItems", "PLRefused"] = [answer] * 9
    end = rig.pull("playlist")
    reason, until, state, asked, waits = ENDS[row.name]
    renewed = row.name == "sign_in" and status == 401   # a 401 counts after the token was renewed once
    assert ended(end) == (reason or row.reason, until) and end.reason in {*STATES["paused"].reasons, "done"}
    assert len(rig.service.instead["playlistItems", "PLRefused"]) == 9 - asked - renewed and rig.renewed == renewed
    assert rig.stop.waited == waits
    assert rig.row()["state"] == state and rig.row()["reason"] == (row.reason if state != "connected" else "")
    assert {name: said for name, (said, _) in rig.lists().items()} == {"Before": "ok", "Refused": "unreadable" if row.name == "one_list" else "ok", "After": "ok"}
    assert len(rig.entries("Refused")) == 1   # what was read of it stays
    changed = {name: read != kept for name, read, kept in rig.rows(
        "SELECT l.name, read_mark, seen_mark FROM lists l")}
    assert changed == {"Before": False, "Refused": True, "After": row.name not in ("one_list", "unknown")}
    assert s.cost("videos") == (0 if row.name in ("sign_in", "setup", "slow_down", "down", "quota") else 1)
    assert (rig.used() == 10_000) is (row.name == "quota")


def test_an_odd_list_does_not_block_those_behind_it(rig):
    s = rig.service
    s.playlist("Odd", s.clip(1)), s.playlist("After", s.clip(2))
    s.instead["playlistItems", "PLOdd"] = [(200, {"items": "none"})] * 9
    for _ in range(2):   # the next pull asks for the odd one alone
        assert ended(rig.pull("playlist")) == ("unknown", None)
        assert rig.entries("After") == [("ok", "Aster - Signal 2", 433000)] and rig.entries("Odd") == []
    assert len(s.instead["playlistItems", "PLOdd"]) == 9 - 2 * 2
    s.instead.clear()
    assert ended(rig.pull("playlist")) == ("done", None) and len(rig.entries("Odd")) == 1


def test_three_odd_lists_end_the_pull(rig):
    s = rig.service
    for n in range(5):
        s.playlist(f"Odd{n}", s.clip(n))
        s.instead["playlistItems", f"PLOdd{n}"] = [(200, {"items": "none"})] * 2
    assert ended(rig.pull("playlist")) == ("unknown", None)
    assert [len(s.instead["playlistItems", f"PLOdd{n}"]) for n in range(5)] == [0, 0, 0, 2, 2]


def test_what_sqlite_cannot_hold_is_replaced_or_unknown(rig):
    s = rig.service
    s.playlist("Night", s.clip(1, "Half \ud83d of it"), s.clip(2))
    page = s._playlists({"mine": "true", "maxResults": "50"})
    page["items"][0]["snippet"]["title"] = "Night \ud83d"
    s.instead["playlists"] = [(200, page)]
    assert ended(rig.pull("playlist")) == ("done", None)
    assert [title for _, title, _ in rig.entries("Night \ufffd")] == ["Half \ufffd of it", "Aster - Signal 2"]
    assert youtube.length_ms("PT" + "9" * 30 + "S") is None and youtube.length_ms("P1W") == 604_800_000


def test_a_refused_list_among_questions_about_videos_is_not_understood(rig):
    rig.service.playlist("Night", rig.service.clip(1))
    rig.service.instead["videos"] = [refused(404, "playlistNotFound")] * 4
    assert ended(rig.pull("playlist")) == ("unknown", None)


def test_an_answer_that_comes_after_all_goes_on(rig):
    s = rig.service
    s.playlist("Night", s.clip(1))
    s.instead["playlistItems"] = [TimeoutError(), (503, b"<html>"), None]
    s.instead["playlists"] = [refused(403, "rateLimitExceeded"), refused(429, **{"Retry-After": "45"}), None]
    s.instead["videos"] = [refused(429, **{"Retry-After": "60"}), (200, b"not json"), None]
    s.instead["channels"] = [refused(401, "authError"), None]
    assert ended(rig.pull("playlist")) == ("done", None) and rig.renewed == 1
    assert rig.stop.waited == [10, 45, 1, 3, 60] and len(rig.entries("Night")) == 1


def test_the_service_names_its_own_pause(rig):
    rig.service.playlist("Night", rig.service.clip(1))
    rig.service.instead["playlistItems"] = [refused(429, **{"Retry-After": "61"})]
    assert ended(rig.pull("playlist")) == ("slow_down", START + 61) and rig.stop.waited == []
    # Three waits are for the whole run, not for each request.
    rig.service.instead = {"channels": [refused(429)], "playlists": [refused(429)], "playlistItems": [refused(429), None], "videos": [refused(429)]}
    assert ended(rig.pull("playlist")) == ("slow_down", START + 600) and rig.stop.waited == [10, 30, 60]


def test_no_channel_and_another_account_change_nothing(rig):
    s = rig.service
    s.playlist("Night", s.clip(1))
    rig.pull("playlist")
    s.playlists.clear()
    for channel, state, reason in ((None, "setup", "no_channel"), ({"id": "UC-another", "title": "Another"}, "signed_out", "signed_out")):
        rig.store.change("youtube", rig.conn, {"state": "connected", "reason": ""}, was=live_store.VISIBLE)
        s.channel = channel
        assert ended(rig.pull("playlist")) == ("stopped", None)
        assert (rig.row()["state"], rig.row()["reason"], rig.row()["account_name"]) == (state, reason, "Made-up channel")
        assert len(rig.entries("Night")) == 1


def test_a_token_that_cannot_be_had(rig):
    rig.service.playlist("Night", rig.service.clip(1))
    for reason in STATES["needs_attention"].reasons:   # SignIns has already written it in the row
        rig.refusals = [Refused(reason)]
        assert ended(rig.pull()) == ("stopped", None)
    rig.refusals = [Refused("stopped")]
    with pytest.raises(Gone):
        rig.pull()
    rig.refusals = [Refused("slow_down", 90)]
    assert ended(rig.pull()) == ("slow_down", START + 90)
    rig.refusals = [Refused("offline")] * 3
    assert ended(rig.pull()) == ("offline", None)
    rig.refusals = [Refused("unknown")] * 2
    assert ended(rig.pull()) == ("unknown", None) and rig.service.calls == [] and rig.used() == 0
    rig.refusals = [Refused("down"), Refused("unknown"), Refused("slow_down")]
    assert ended(rig.pull("playlist")) == ("done", None)


@pytest.mark.parametrize("reason,state,told", [("authenticatedUserNotChannel", "setup", "no_channel"),
                                               ("authenticatedUserAccountClosed", "signed_out", "signed_out"),
                                               ("authenticatedUserAccountSuspended", "signed_out", "signed_out")])
def test_an_account_without_a_channel_closed_or_suspended_needs_him(rig, reason, state, told):
    rig.service.instead["channels"] = [refused(403, reason)]
    assert ended(rig.pull()) == ("stopped", None) and rig.service.cost() == 1 and rig.renewed == 0
    assert (rig.row()["state"], rig.row()["reason"]) == (state, told)


# --- What is believed -------------------------------------------------------------------------------------------------

def changed(s, name="Night"):
    s.playlists[f"PL{name}"]["etag"] += "'"


BROKEN = {
    "another shape": lambda page: {"items": "none"},
    "no items and no count": lambda page: {"kind": page["kind"]},
    "no items and a count": lambda page: {**{k: v for k, v in page.items() if k != "items"}},
    "an entry without its video": lambda page: {**page, "items": [{**page["items"][0], "contentDetails": {}}]},
    "an entry without a title": lambda page: {**page, "items": [{**page["items"][0], "snippet": {}}]},
    "an entry that is none": lambda page: {**page, "items": [None]},
    "an id of another kind": lambda page: {**page, "items": [{**page["items"][0], "contentDetails": {"videoId": "a b"}}]},
    "a cursor of another kind": lambda page: {**page, "nextPageToken": 5},
    "a repeated cursor": lambda page: {**page, "nextPageToken": "T0"},
}


@pytest.mark.parametrize("case", BROKEN)
def test_an_answer_that_is_not_whole_changes_nothing(rig, case):
    s = rig.service
    s.playlist("Night", *(s.clip(n) for n in range(3)))
    rig.pull("playlist")
    changed(s)
    broken = 200, BROKEN[case](s._playlistItems({"playlistId": "PLNight", "maxResults": "50"}))
    s.instead["playlistItems"] = [broken] * 9
    assert ended(rig.pull("playlist")) == ("unknown", None) and len(rig.entries("Night")) == 3
    assert len(s.instead["playlistItems"]) == (9 - 2 if case != "a repeated cursor" else 9 - 4)
    s.instead["playlistItems"] = [broken, None] if case != "a repeated cursor" else [broken, broken, None]
    assert ended(rig.pull("playlist")) == ("done", None)   # once is forgiven


@pytest.mark.parametrize("field", ["id", "etag", "snippet", "contentDetails"])
def test_a_playlist_without_a_field_removes_none(rig, field):
    s = rig.service
    s.playlist("Night", s.clip(1)), s.playlist("Day", s.clip(2))
    rig.pull("playlist")
    page = s._playlists({"mine": "true", "maxResults": "50"})
    del page["items"][1][field]
    s.instead["playlists"] = [(200, page)] * 2
    assert ended(rig.pull("playlist")) == ("unknown", None) and len(rig.lists()) == 2


def test_two_empty_answers_must_agree(rig):
    s = rig.service
    s.playlist("Night", *(s.clip(n) for n in range(11))), s.playlist("Day", *(s.clip(n) for n in range(10)))
    rig.pull("playlist")
    nothing = 200, {"kind": "made up", "items": [], "pageInfo": {"totalResults": 0, "resultsPerPage": 50}}
    # No list at all, once: the second answer counts.
    s.instead["playlists"] = [nothing]
    assert ended(rig.pull("playlist")) == ("done", None) and len(rig.lists()) == 2 and s.instead["playlists"] == []
    # A long list that comes back empty once; a short one is believed at once.
    changed(s), changed(s, "Day")
    s.cost()
    s.instead["playlistItems", "PLNight"], s.instead["playlistItems", "PLDay"] = [nothing], [nothing]
    assert ended(rig.pull("playlist")) == ("done", None)
    assert (len(rig.entries("Night")), len(rig.entries("Day")), s.cost("playlistItems")) == (11, 0, 3)
    changed(s)
    s.instead["playlistItems", "PLNight"] = [nothing, nothing]
    assert ended(rig.pull("playlist")) == ("done", None) and rig.entries("Night") == []
    # A second answer that is refused is no agreement.
    s.instead["playlists"] = [nothing, refused(403, "quotaExceeded")]
    assert ended(rig.pull("playlist"))[0] == "quota" and len(rig.lists()) == 2
    rig.clock.now += DAY
    s.instead["playlists"] = [nothing, nothing]
    s.cost()
    assert ended(rig.pull("playlist")) == ("done", None) and rig.lists() == {} and s.cost("playlists") == 2
    # Where there was none, one answer is enough.
    s.playlists.clear()
    assert ended(rig.pull("playlist")) == ("done", None) and s.cost() == 2
    assert rig.row()["last_result"] != "expired"


def test_likes_that_cannot_be_read_are_listed_so(rig):
    s = rig.service
    s.liked = [s.clip(1)]
    s.instead["playlistItems", "LL"] = [refused(403, "playlistItemsNotAccessible")] * 2
    assert ended(rig.pull("likes")) == ("done", None) and rig.lists() == {"Likes": ("unreadable", None)}
    assert ended(rig.pull("likes")) == ("done", None) and rig.lists() == {"Likes": ("ok", START)}


# --- Stopping and going on --------------------------------------------------------------------------------------------

def test_a_stopped_run_has_lengths_and_marks(rig):
    s = rig.service
    for name, first in (("One", 0), ("Two", 60), ("Three", 120)):
        s.playlist(name, *(s.clip(n) for n in range(first, first + 60)))

    def stop_in_the_third(what, asked):
        if asked.get("playlistId") == "PLThree":
            rig.stop.set()
    s.before = stop_in_the_third
    assert ended(rig.pull("playlist")) == ("stopped", None) and rig.told[-1] == (2, 3)
    assert {name: state for name, (state, _) in rig.lists().items()} == {"One": "ok", "Two": "ok", "Three": "new"}
    assert rig.rows("SELECT count(*), count(duration_ms) FROM visible_entries") == [(120, 120)]
    assert [what for what, _ in s.calls][-2:] == ["playlistItems", "videos"]   # one more request, for what was complete
    # «Συνέχεια» looks at the lists again and reads the third alone.
    s.cost()
    s.before = lambda what, asked: None
    assert ended(rig.pull("playlist")) == ("done", None)
    assert [asked.get("playlistId") for what, asked in s.calls if what == "playlistItems"] == ["PLThree"] * 2


def test_a_closing_app_asks_for_nothing_more(rig):
    s = rig.service
    s.playlist("One", s.clip(1)), s.playlist("Two", s.clip(2))

    def close(what, asked):
        if asked.get("playlistId") == "PLTwo":
            rig.closing.set(), rig.stop.set()
    s.before = close
    assert ended(rig.pull("playlist")) == ("stopped", None) and s.cost("videos") == 0
    rig.closing = Stop()
    s.before = lambda what, asked: None
    assert ended(rig.pull("playlist")) == ("done", None) and rig.item("v0000000001")["duration_ms"] == 433000


def test_a_wait_sees_the_stop(rig):
    rig.service.instead["channels"] = [TimeoutError()]
    stop = Stop()
    stop.during = stop.set
    assert ended(rig.pull(stop=stop)) == ("stopped", None) and rig.service.cost() == 1


def test_an_interrupted_changed_list_is_read_again(rig):
    s = rig.service
    s.playlist("Night", *(s.clip(n) for n in range(70)))
    rig.pull("playlist")
    s.playlist("Night", *(s.clip(n) for n in range(100, 170)), etag="etag-2")
    s.instead["playlistItems"] = [None, TimeoutError(), TimeoutError(), TimeoutError()]   # half-way through the new entries
    assert ended(rig.pull("playlist")) == ("down", None)
    assert rig.entries("Night")[0][1] == "Aster - Signal 0" and len(rig.entries("Night")) == 70
    assert rig.item("v0000000100") is None and rig.rows("SELECT count(*) FROM items") == [(70,)]   # nothing half-read stays
    assert ended(rig.pull("playlist")) == ("done", None) and rig.entries("Night")[0][1] == "Aster - Signal 100"


def test_an_unreadable_list_is_tried_again(rig):
    s = rig.service
    s.playlist("Night", s.clip(1))
    rig.pull("playlist")
    changed(s)
    s.instead["playlistItems"] = [refused(404, "playlistNotFound")]
    rig.pull("playlist")
    assert rig.lists() == {"Night": ("unreadable", START)} and len(rig.entries("Night")) == 1
    s.playlists["PLNight"]["etag"] = "etag-1"   # the very mark of its last good reading
    s.cost()
    assert ended(rig.pull("playlist")) == ("done", None) and rig.lists() == {"Night": ("ok", START)} and s.cost("playlistItems") == 1


# --- Units ------------------------------------------------------------------------------------------------------------

def test_quota_today_continues_tomorrow(rig, monkeypatch):
    s = rig.service
    for name in ("One", "Two", "Three"):
        s.playlist(name, *(s.clip(n) for n in range(3)))
    monkeypatch.setattr(live_store, "UNITS_A_DAY", 4)   # CrateMind's own count is full first: nothing is sent
    assert ended(rig.pull("playlist")) == ("quota", MIDNIGHT) and s.cost() == 4
    assert {name: state for name, (state, _) in rig.lists().items()} == {"One": "ok", "Two": "ok", "Three": "new"}
    assert ended(rig.pull("playlist")) == ("quota", MIDNIGHT) and s.cost() == 0
    rig.clock.now = MIDNIGHT
    assert ended(rig.pull("playlist")) == ("done", None)
    assert rig.rows("SELECT count(*), count(duration_ms) FROM visible_entries") == [(9, 9)] and s.cost() == 4


def test_a_late_quota_answer_fills_its_own_day(rig):
    s = rig.service
    s.playlist("Night", s.clip(1))
    rig.clock.now = MIDNIGHT - 1

    def late(_request):
        rig.clock.now = MIDNIGHT + 5
        return refused(403, "quotaExceeded")
    s.instead["playlistItems"] = [late]
    assert ended(rig.pull("playlist")) == ("quota", MIDNIGHT)   # a pause that has already passed
    days = dict(rig.rows("SELECT day, used FROM quota"))
    assert days == {pacific_day(START)[0]: 10_000}
    assert ended(rig.pull("playlist")) == ("done", None)
    assert rig.rows("SELECT used FROM quota WHERE day = ?", pacific_day(MIDNIGHT)[0]) == [(4,)]


@pytest.mark.parametrize("text,expected", [("PT7M13S", 433000), ("PT13S", 13000), ("PT1H", 3600000), ("P1DT2H3M4S", 93784000), ("P1W", 604800000),
                                           ("P0D", None), ("PT0S", None), ("", None), (None, None), (433, None), ("7:13", None), ("PT1.5S", None)])
def test_lengths(text, expected):
    assert youtube.length_ms(text) == expected


def test_a_pause_ends_at_midnight_there_in_summer_and_winter():
    for day in ("2026-03-07", "2026-03-08", "2026-07-01", "2026-11-01", "2026-12-22"):
        ends = live_pull._end_of(day)
        assert pacific_day(ends - 1) == (day, ends) and pacific_day(ends)[0] > day


def test_nothing_of_an_answer_is_said(rig, caplog, capfd):
    s = rig.service
    s.playlist("NEVER", s.clip(1, title="NEVER - NEVER"))
    s.instead["playlistItems"] = [(200, {"items": "NEVER"})] * 2
    end = rig.pull("playlist")
    assert isinstance(end, Ended) and "NEVER" not in repr(end) + caplog.text + "".join(capfd.readouterr())
