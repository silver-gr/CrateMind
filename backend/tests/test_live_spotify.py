"""spotify: what differs from YouTube in a pull (plan §8), against a made-up Spotify (tests/live_service.py). Every id,
name and answer is made up from the public reference. The clock is the test's own and moves with each wait, so nothing
sleeps."""
import pytest

from app.services.streaming_sync import live_http, spotify
from app.services.streaming_sync.live_shapes import remote_key
from app.services.streaming_sync.live_store import KEEP
from tests.live_service import Spotify, app, declined, save_library  # noqa: F401 - `app` is a fixture
from tests.test_live_oauth import OFFLINE
from tests.test_live_store import DAY, START
from tests.test_live_youtube import Rig as YouTubeRig, Stop, ended


class Passing(Stop):
    """Time passes while it waits."""

    def __init__(self, clock):
        super().__init__()
        self.clock = clock

    def wait(self, timeout=None):
        self.clock.now += timeout
        return super().wait(timeout)


class Rig(YouTubeRig):
    name, reader, made, whose = "spotify", spotify.Reader, Spotify, "acc-made-up"

    def __init__(self, folder):
        self.sent = []
        super().__init__(folder)

    def counted(self, _what, _asked):
        """In the place of YouTube's units: when each request went out."""
        self.sent.append(self.clock.now)

    def pull(self, *kinds):
        self.sent.clear()
        return super().pull(*kinds, stop=Passing(self.clock))

    def item(self, remote_id):
        return next((item for item in self.store.items() if item["key"] == remote_key("spotify", "track", remote_id)), None)


@pytest.fixture
def rig(tmp_path, monkeypatch):
    rig = Rig(tmp_path)
    monkeypatch.setattr(live_http, "_open", rig.service)
    yield rig
    rig.store.close()


def asked(s, what):
    return [call for name, call in s.calls if name == what]


# --- What is read, and what the rows hold -----------------------------------------------------------------------------

def test_a_first_pull_reads_lists_and_likes_in_one_go(rig):
    s = rig.service
    s.playlist("Night", s.track(1, "Signal", "Aster", "Nova", isrc="zz-abc-26-00001", album="Night Works"), None, "local", s.episode(2, "Talk"),
               s.track(3, "Horizon", is_playable=False), s.track(4, "Tide", is_playable=True), s.track(1, "Signal", "Aster", "Nova", isrc="zz-abc-26-00001"))
    s.playlist("Empty")
    s.liked = [s.track(5, "Moon Garden", isrc="not one", album="")]
    assert ended(rig.pull()) == ("done", None) and rig.told == [(0, 3), (1, 3), (2, 3), (3, 3)]
    assert rig.lists() == {"Likes": ("ok", START), "Night": ("ok", START), "Empty": ("ok", START)}
    # Each entry keeps its place, whatever it is; only what is a track and can be had is compared.
    assert rig.entries("Night") == [("ok", "Signal", 433000), ("empty", None, None), ("local", None, None), ("episode", "Talk", 433000),
                                    ("unplayable", "Horizon", 433000), ("ok", "Tide", 433000), ("ok", "Signal", 433000)]
    assert [item["title"] for item in rig.store.items()] == ["Moon Garden", "Signal", "Tide"]
    assert rig.rows("SELECT key FROM items WHERE title = 'Talk'") == [(f"spotify:episode:e{2:021d}",)]
    first = rig.item(f"t{1:021d}")
    assert {name: first[name] for name in ("artist", "album", "isrc", "uploader", "alt_key", "duration_ms", "url")} == {
        "artist": "Aster, Nova", "album": "Night Works", "isrc": "ZZABC2600001", "uploader": None, "alt_key": None, "duration_ms": 433000,
        "url": f"https://open.spotify.com/track/t{1:021d}"}
    liked = rig.item(f"t{5:021d}")
    assert liked["isrc"] is None and liked["album"] is None   # deprecated and optional: stored only in the shape of one
    assert {item["details_at"] for item in rig.store.items()} == {START} and first["expires_at"] == START + KEEP
    assert rig.rows("SELECT url FROM visible_lists ORDER BY id") == [
        ("https://open.spotify.com/collection/tracks",), ("https://open.spotify.com/playlist/SPNight",), ("https://open.spotify.com/playlist/SPEmpty",)]
    # The whole of it is six requests, in the largest pages there are, and none of them names a market.
    assert s.calls == [("me", {}), ("likes", {"limit": "1"}), ("lists", {"limit": "50"}), ("likes", {"limit": "50"}),
                       ("entries", {"limit": "100", "additional_types": "track,episode", "playlistId": "SPNight"}),
                       ("entries", {"limit": "100", "additional_types": "track,episode", "playlistId": "SPEmpty"})]
    assert rig.used() == 0 and rig.rows("SELECT * FROM quota") == []   # its limits are not published, so nothing is counted


def test_a_relinked_track_keeps_the_id_of_the_list(rig):
    s = rig.service
    s.playlist("Night", s.track(1, linked_from={"id": f"t{9:021d}", "type": "track"}), s.track(2, linked_from={"id": f"t{2:021d}"}), s.track(3, linked_from={}))
    assert ended(rig.pull("playlist")) == ("done", None)
    assert [(item["key"], item["alt_key"]) for item in rig.store.items()] == [
        (f"spotify:track:t{9:021d}", f"spotify:track:t{1:021d}"), (f"spotify:track:t{2:021d}", None), (f"spotify:track:t{3:021d}", None)]
    assert rig.store.items()[0]["url"] == f"https://open.spotify.com/track/t{9:021d}"


def test_the_older_name_of_an_entry_and_one_that_names_nothing(rig):
    s = rig.service
    s.playlist("Night", *(s.track(n) for n in range(4)), "local")
    page = s._entries({"playlistId": "SPNight", "limit": "100", "additional_types": "track,episode"})
    del page["items"][0]["item"]                                     # `track` alone, as in the Likes
    del page["items"][1]["track"]                                    # `item` alone, as it will be
    page["items"][2]["item"] = page["items"][2]["track"] = {**s.tracks[f"t{2:021d}"], "id": None}
    page["items"][3]["item"] = None                                  # the older one still knows it
    del page["items"][4]["is_local"]                                 # said inside as well
    s.instead["entries"] = [(200, page)]
    assert ended(rig.pull("playlist")) == ("done", None)
    assert [(state, title) for state, title, _ in rig.entries("Night")] == [
        ("ok", "Signal 0"), ("ok", "Signal 1"), ("empty", None), ("ok", "Signal 3"), ("local", None)]


# --- When a list is read ----------------------------------------------------------------------------------------------

def test_a_list_is_read_when_its_snapshot_moved_or_after_twenty_days(rig):
    s = rig.service
    s.playlist("Night", s.track(1)), s.playlist("Day", s.track(2))
    s.liked = [s.track(3)]
    rig.pull()
    rig.clock.now = START + 3600
    s.cost()
    assert ended(rig.pull()) == ("done", None) and [what for what, _ in s.calls] == ["me", "likes", "lists"]   # nothing moved
    s.cost()
    s.playlist("Night", s.track(4), snapshot="snap-2")
    assert ended(rig.pull()) == ("done", None) and [call["playlistId"] for call in asked(s, "entries")] == ["SPNight"]
    assert rig.entries("Night") == [("ok", "Signal 4", 433000)]
    rig.clock.now = START + 20 * DAY
    s.cost()
    rig.pull()
    assert [call["playlistId"] for call in asked(s, "entries")] == ["SPDay"] and len(asked(s, "likes")) == 2


def test_an_edit_during_a_read_shows_at_the_next_pull(rig):
    s = rig.service
    s.playlist("Night", s.track(1))

    def edited_meanwhile(what, _asked):
        if what == "entries":   # after the look at the lists, which gave snap-1
            s.playlists["SPNight"]["snapshot"] = "snap-2"
    s.before = edited_meanwhile
    rig.pull("playlist")
    assert rig.rows("SELECT read_mark, seen_mark FROM lists") == [("snap-1", "snap-1")]
    s.before, s.playlists["SPNight"]["entries"] = rig.counted, [s.track(2)]
    s.cost()
    rig.pull("playlist")
    assert s.cost("entries") == 1 and rig.entries("Night") == [("ok", "Signal 2", 433000)]
    assert rig.rows("SELECT read_mark FROM lists") == [("snap-2",)]


@pytest.mark.parametrize("change", ["nothing", "one more", "another first", "the same first, liked again"])
def test_one_request_says_whether_the_likes_changed(rig, change):
    s = rig.service
    s.liked = [(s.track(1), "2026-12-02T10:00:00Z"), (s.track(2), "2026-12-01T10:00:00Z")]
    rig.pull("likes")
    s.cost()
    s.liked = {"nothing": s.liked, "one more": [*s.liked, (s.track(3), "2020-01-01T10:00:00Z")], "another first": s.liked[::-1],
               "the same first, liked again": [(s.liked[0][0], "2026-12-03T10:00:00Z"), s.liked[1]]}[change]
    assert ended(rig.pull("likes")) == ("done", None)
    assert [call["limit"] for call in asked(s, "likes")] == ["1"] + ["50"] * (change != "nothing")
    s.liked = []
    assert ended(rig.pull("likes")) == ("done", None) and rig.entries("Likes") == []


# --- One request a second ---------------------------------------------------------------------------------------------

def test_requests_are_a_second_apart(rig):
    s = rig.service
    for n in range(4):
        s.playlist(f"L{n}", s.track(n))
    rig.pull("playlist")
    assert rig.sent == [START + n for n in range(6)] and rig.stop.waited == [1] * 5
    # From one request to the next, so a slow answer is not waited for on top, and a longer wait counts.
    rig.clock.now = START + 3600
    s.before = lambda what, asked: rig.counted(what, asked) or setattr(rig.clock, "now", rig.clock.now + {"me": 0.25, "lists": 5}.get(what, 0))
    for n in range(2):
        s.playlist(f"L{n}", s.track(n), snapshot="snap-2")
    s.instead["entries"] = [(503, b""), None]
    assert ended(rig.pull("playlist")) == ("done", None)
    assert rig.stop.waited == [0.75, 1, 1] and [at - START - 3600 for at in rig.sent] == [0, 1, 6, 7, 8]


# --- Pages ------------------------------------------------------------------------------------------------------------

def test_a_short_page_is_not_the_end(rig):
    s = rig.service
    s.playlist("Long", *(s.track(n) for n in range(130)))
    for n in range(60):
        s.playlist(f"L{n}")
    s.liked = [s.track(n) for n in range(45)]
    s.at_most = 40
    assert ended(rig.pull()) == ("done", None)
    assert (len(rig.entries("Long")), len(rig.lists()), len(rig.entries("Likes"))) == (130, 62, 45)
    assert [call.get("offset") for call in asked(s, "entries") if call["playlistId"] == "SPLong"] == [None, "40", "80", "120"]
    # An empty page in the middle neither.
    s.playlist("Long", *(s.track(n) for n in range(130)), snapshot="snap-2")
    page = s._entries({"playlistId": "SPLong", "limit": "100", "additional_types": "track,episode"})
    s.instead["entries", "SPLong"] = [(200, {**page, "items": []}), None]
    rig.pull("playlist")
    assert len(rig.entries("Long")) == 90


API = "https://api.spotify.com/v1/"


def without(name, *path):
    """The page with `name` missing from its first entry, or deeper in it."""
    def broken(page):
        entry = page["items"][0]
        entry = {**entry, "item": dict(entry["item"])}
        del (entry["item"] if path else entry)[name]
        return {**page, "items": [entry, *page["items"][1:]]}
    return broken


def with_item(**more):
    return lambda page: {**page, "items": [{**page["items"][0], "item": {**page["items"][0]["item"], **more}}]}


BROKEN = {
    "no entries": lambda page: {name: value for name, value in page.items() if name != "items"},
    "entries of another shape": lambda page: {**page, "items": {"total": 3}},
    "no word of a next page": lambda page: {name: value for name, value in page.items() if name != "next"},
    "a next page elsewhere": lambda page: {**page, "next": "https://api.spotify.com.example/v1/me"},
    "a next page at another service": lambda page: {**page, "next": "https://www.googleapis.com/youtube/v3/videos"},
    "a next page without a lock": lambda page: {**page, "next": API.replace("https", "http") + "me"},
    "a next page beside the interface": lambda page: {**page, "next": "https://api.spotify.com/v2/me"},
    "a next page that is empty": lambda page: {**page, "next": ""},
    "a next page that is none": lambda page: {**page, "next": 5},
    "the same next page for ever": lambda page: {**page, "next": API + "playlists/SPNight/items?offset=1&additional_types=track%2Cepisode"},
    "an entry that is none": lambda page: {**page, "items": [None]},
    "an entry without its track": lambda page: {**page, "items": [{"added_at": None, "is_local": False}]},
    "a track of another shape": lambda page: {**page, "items": [{"item": "NEVER"}]},
    "a track without an id": without("id", "item"),
    "a track without a name": without("name", "item"),
    "a track without a type": without("type", "item"),
    "a track without artists": without("artists", "item"),
    "another kind of entry": with_item(type="chapter"),
    "an id of another shape": with_item(id="a b"),
    "an older id of another shape": with_item(linked_from={"id": "a/b"}),
}


@pytest.mark.parametrize("case", BROKEN)
def test_an_answer_that_is_not_whole_changes_nothing(rig, case):
    s = rig.service
    s.playlist("Night", *(s.track(n) for n in range(3)))
    rig.pull("playlist")
    s.playlists["SPNight"]["snapshot"] = "snap-2"
    broken = 200, BROKEN[case](s._entries({"playlistId": "SPNight", "limit": "100", "additional_types": "track,episode"}))
    s.instead["entries"] = [broken] * 9
    s.cost()
    assert ended(rig.pull("playlist")) == ("unknown", None) and len(rig.entries("Night")) == 3
    twice = 2 if case == "the same next page for ever" else 1
    assert len(s.instead["entries"]) == 9 - 2 * twice and {what for what, _ in s.calls} == {"me", "lists", "entries"}   # nothing went elsewhere
    s.instead["entries"] = [*[broken] * twice, None]
    assert ended(rig.pull("playlist")) == ("done", None)   # once is forgiven


@pytest.mark.parametrize("field", ["id", "name", "snapshot_id"])
def test_a_playlist_without_a_field_removes_none(rig, field):
    s = rig.service
    s.playlist("Night", s.track(1)), s.playlist("Day", s.track(2))
    rig.pull("playlist")
    page = s._lists({"limit": "50"})
    del page["items"][1][field]
    s.instead["lists"] = [(200, page)] * 2
    assert ended(rig.pull("playlist")) == ("unknown", None) and len(rig.lists()) == 2


# --- What it refuses --------------------------------------------------------------------------------------------------

FINE = ("connected", "")
REFUSED = [   # what is refused, the answer; how the pull ends and for how long it pauses; the connection; how often it was asked
    ("entries", declined(401), "stopped", None, ("signed_out", "signed_out"), 2),   # once more with a new token
    ("me", declined(403), "stopped", None, ("signed_out", "no_scope"), 1),
    ("lists", declined(403), "stopped", None, ("signed_out", "no_scope"), 1),
    ("likes", declined(403), "stopped", None, ("signed_out", "no_scope"), 1),
    ("lists", declined(404), "unknown", None, FINE, 2),
    ("entries", declined(403), "done", None, FINE, 1),
    ("entries", declined(404), "done", None, FINE, 1),
    ("entries", declined(429, "QUOTA_EXCEEDED", **{"Retry-After": "90000"}), "quota", 90000, FINE, 1),
    ("entries", declined(429, "QUOTA_EXCEEDED", **{"Retry-After": "999999999"}), "quota", 48 * 3600, FINE, 1),   # 31 years
    ("entries", declined(429, **{"Retry-After": "999999999"}), "slow_down", 48 * 3600, FINE, 1),
    ("entries", declined(429, "QUOTA_EXCEEDED", **{"Retry-After": "5"}), "quota", 5, FINE, 1),   # a quota is never waited for
    ("entries", declined(429, "QUOTA_EXCEEDED"), "quota", 3600, FINE, 1),                        # nor guessed: an hour
    ("entries", declined(429, **{"Retry-After": "61"}), "slow_down", 61, FINE, 1),
    ("entries", declined(429, **{"Retry-After": "7"}), "slow_down", 600, FINE, 4),
    ("entries", declined(429), "slow_down", 600, FINE, 4),
    ("entries", declined(502), "down", None, FINE, 3),
    ("entries", OFFLINE, "offline", None, FINE, 3),
    ("entries", (200, b"<html>"), "unknown", None, FINE, 2),
]


@pytest.mark.parametrize("what,answer,reason,pause,row,times", REFUSED)
def test_each_refusal_ends_as_the_table_says(rig, what, answer, reason, pause, row, times):
    s = rig.service
    s.playlist("Refused", s.track(1)), s.playlist("After", s.track(2))
    s.liked = [s.track(3)]
    rig.pull()
    for name in ("Refused", "After"):
        s.playlists[f"SP{name}"]["snapshot"] = "snap-2"
    s.instead[(what, "SPRefused") if what == "entries" else what] = left = [answer] * 9
    end = rig.pull()
    assert ended(end) == (reason, pause and rig.clock.now + pause) and 9 - len(left) == times
    assert (rig.row()["state"], rig.row()["reason"]) == row and rig.renewed == (times == 2 and row != FINE)
    unreadable = what == "entries" and reason == "done"   # somebody else's list, or one of Spotify's own
    assert rig.lists()["Refused"][0] == ("unreadable" if unreadable else "ok") and len(rig.entries("Refused")) == 1
    assert rig.lists()["After"][0] == "ok" and rig.used() == 0


def test_a_list_he_may_not_read_stays_in_the_table_and_is_tried_again(rig):
    s = rig.service
    s.playlist("Theirs", s.track(1), owner="Somebody else")
    s.instead["entries"] = [declined(404)]
    assert ended(rig.pull("playlist")) == ("done", None) and rig.lists() == {"Theirs": ("unreadable", None)}
    assert ended(rig.pull("playlist")) == ("done", None) and rig.lists()["Theirs"][0] == "ok" and len(rig.entries("Theirs")) == 1


def test_a_refusal_while_the_likes_are_read_is_about_the_permission(rig):
    rig.service.liked = [rig.service.track(1)]
    rig.service.instead["likes"] = [None, declined(403)]
    assert ended(rig.pull("likes")) == ("stopped", None) and rig.row()["reason"] == "no_scope" and rig.lists()["Likes"][0] == "new"


def test_nothing_of_an_answer_is_said(rig, caplog, capfd):
    s = rig.service
    s.playlist("NEVER", s.track(1, "NEVER", "NEVER"))
    s.instead["entries"] = [(200, {"items": "NEVER", "next": "NEVER"})] * 2
    assert "NEVER" not in repr(rig.pull("playlist")) + caplog.text + "".join(capfd.readouterr())


# --- In the app -------------------------------------------------------------------------------------------------------

def test_a_sign_in_lasts_180_days_whatever_we_do(app):
    app.launch()
    app.spotify.user["display_name"] = None   # an account may have none
    row = app.sign_in("spotify", secret="").row("spotify")
    assert (row["state"], row["reason"], row["account_name"], row["has_secret"]) == ("ready", "never", None, False)
    conn = app.store.connections()["spotify"]
    assert conn["sign_in_ends_at"] == conn["consent_at"] + 180 * DAY == row["sign_in_ends_at"]
    app.store.change("spotify", conn["conn"], {"sign_in_ends_at": app.clock.now + 60})
    assert app.row("spotify")["state"] == "ready" and app.get("/status")["next_wake"] == app.clock.now + 60   # so an idle page looks then
    app.clock.now += 60
    row = app.row("spotify")   # known before any request meets it
    assert (row["state"], row["reason"]) == ("needs_attention", "signed_out") and app.row()["state"] == "not_connected"
    assert app.get("/status")["next_wake"] is None   # what has passed wakes nobody
    app.spotify.user = {"account_id": "acc-made-up", "display_name": "Another name", "id": "another-id"}
    row = app.sign_in("spotify", secret="").row("spotify")   # the same account, by the id that never changes
    assert (row["state"], row["account_name"]) == ("ready", "Another name")


def test_an_account_that_cannot_be_asked_ends_the_sign_in(app):
    app.launch()
    for answer, code in ((declined(403), "no_scope"), ((200, {"id": "made-up", "display_name": "x"}), "unknown"), (declined(429, "QUOTA_EXCEEDED"), "down"),
                         (declined(500), "down")):
        app.spotify.instead["me"] = [answer]
        begun = app.begin("spotify", secret="")
        app.back(begun)
        assert app.attempt(begun, "failed")["code"] == code
    assert app.row("spotify")["state"] == "not_connected" and app.vault.kept == {}


def test_his_imported_library_answers_by_the_same_id(app):
    s, ids = app.spotify, [f"t{n:021d}" for n in range(9)]
    save_library(app.library, (1, "Aster", "Signal", 433.0), (2, "Nova", "Horizon", 300.0), (3, "Zed", "Moon Garden", 410.0), records=[
        (f"spotify:track:{ids[1]}", {"title": "Signal", "artist": "Aster", "dur": 445.0, "recording": "local:1"}),    # the lengths are settled there
        (f"spotify:track:{ids[2]}", {"title": "Horizon", "artist": "Nova", "dur": 312.0, "recording": "local:2"})])
    s.playlist("Night", s.track(1, "Signal", "Aster", seconds=445), s.track(5, "Horizon", "Nova", seconds=312, linked_from={"id": ids[2]}),
               s.track(3, "Moon Garden", "Zed", seconds=410), s.track(4, "Elsewhere", "Vega"), None, "local", s.episode(6), s.track(7, is_playable=False))
    app.launch().sign_in("spotify", secret="").pull("spotify", lists=True)
    page = app.get("/items", list=app.list_id("Night"))
    assert [(row["title"], row["by"], row["group"], row["why"], row["file"] and row["file"]["entity_id"]) for row in page["items"]] == [
        ("Signal", "Aster", "have", "imported", "local:1"), ("Horizon", "Nova", "have", "imported", "local:2"),
        ("Moon Garden", "Zed", "have", "same_track", "local:3"), ("Elsewhere", "Vega", "not_found", None, None)]
    assert page["counts"] == {"total": 4, "have": 3, "maybe": 0, "not_found": 1, "unavailable": 2, "not_tracks": 2, "not_music": 0}
    assert app.get("/lists")["services"][0]["service"] == "spotify"
