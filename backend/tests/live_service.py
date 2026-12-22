"""What the tests of the live connections share: a made-up YouTube and Spotify, a library, and the desktop app over them.

`YouTube` and `Spotify` stand in the place of `live_http._open`: an account with playlists, Likes and tracks, answered
page by page in the shapes of the public references (developers.google.com/youtube/v3/docs and
developer.spotify.com/personal/documentation/web-api). Nothing here was ever an answer of a service. `clip(n)` and
`track(n)` make one obviously fake video or track."""
from __future__ import annotations

import http.client
import sqlite3
import threading
import time
from urllib.parse import parse_qsl, urlencode, urlsplit

import pytest
from fastapi.testclient import TestClient

from app.app_factory import create_app
from app.runtime_profile import RuntimeProfile
from app.services import library_stamp
from app.services.streaming_sync import keychain, live_http, live_run, live_store, oauth, spotify
from tests.test_live_http import Wire
from tests.test_live_keychain import Vault
from tests.test_live_store import Clock, Timers

GRANT = {"access_token": "access-1-NEVER", "refresh_token": "refresh-1-NEVER", "expires_in": 3600,
         "scope": "https://www.googleapis.com/auth/youtube.readonly"}


def refused(status, reason="", **headers):
    """A refusal as Google words it: the reason stands in `errors`."""
    return status, {"error": {"code": status, "message": "NEVER", "errors": [{"reason": reason, "message": "NEVER"}] if reason else []}}, headers


def declined(status, reason="", **headers):
    """A refusal as Spotify words it: one object, whose reason is there for a quota alone."""
    return status, {"error": {"status": status, "message": "NEVER", **({"reason": reason} if reason else {})}}, headers


class Service(Wire):
    """`calls` is (what was asked for, its parameters). `instead` answers in the service's place: under what is asked
    for, or that and a playlist's id, a list taken from its front: None for the real answer, else as in Wire."""

    def __init__(self):
        super().__init__()
        self.playlists, self.liked = {}, []
        self.calls, self.instead, self.grant = [], {}, dict(self.granted)
        self.token = None        # the only one it accepts, once a test sets it
        self.before = lambda what, asked: None

    def __call__(self, req, timeout):
        where, form = urlsplit(req.full_url), dict(parse_qsl((req.data or b"").decode()))
        what, asked = self.named(where.path, dict(parse_qsl(where.query)) or form)
        self.calls.append((what, asked))
        self.before(what, asked)
        said = next((self.instead[key].pop(0) for key in ((what, asked.get("playlistId")), what) if self.instead.get(key)), None)
        if said is None:
            bad = self.token and what not in ("token", "revoke") and req.get_header("Authorization") != f"Bearer {self.token}"
            said = refused(401, "authError") if bad else (200, getattr(self, f"_{what}")(asked))
        self.answers = [said]
        return super().__call__(req, timeout)

    def cost(self, what=None):
        """How many requests for data went out since the last look: YouTube's units."""
        calls = [name for name, _ in self.calls if name not in ("token", "revoke") and what in (None, name)]
        self.calls.clear()
        return len(calls)

    def _token(self, _asked):
        return dict(self.grant)


class YouTube(Service):
    granted, refusal = GRANT, staticmethod(refused)
    whose, holds = "channels", "playlistItems"   # what the account and the entries of a list are asked for as
    used_up = 403, "quotaExceeded"

    def __init__(self):
        super().__init__()
        self.channel, self.videos = {"id": "UC-made-up", "title": "Made-up channel"}, {}

    @staticmethod
    def named(path, asked):
        return path.rsplit("/", 1)[1], asked

    def clip(self, n, title=None, uploader="Nightlabel", seconds=433, category="10", description="", **more):
        self.videos[f"v{n:010d}"] = {"title": title or f"Aster - Signal {n}", "uploader": uploader, "category": category,
                                     "duration": f"PT{seconds // 60}M{seconds % 60}S", "description": description, **more}
        return f"v{n:010d}"

    def playlist(self, name, *entries, etag="etag-1"):
        """`entries` are ids of videos, or `private` or `deleted`."""
        self.playlists[f"PL{name}"] = {"title": name, "etag": etag, "entries": list(entries)}
        return f"PL{name}"

    def _revoke(self, _asked):
        return {}

    def _channels(self, _asked):
        items = [{"kind": "youtube#channel", "etag": "e", "id": self.channel["id"], "snippet": {"title": self.channel["title"]},
                  "contentDetails": {"relatedPlaylists": {"likes": "LL", "uploads": "UU-made-up"}}}] if self.channel else None
        return {"kind": "youtube#channelListResponse", "etag": "e", "pageInfo": {"totalResults": len(items or ()), "resultsPerPage": 5},
                **({"items": items} if items else {})}

    def _page(self, kind, rows, asked):
        start, size = int(asked.get("pageToken", "T0")[1:]), int(asked["maxResults"])
        assert 0 < size <= 50
        return {"kind": kind, "etag": "e", "pageInfo": {"totalResults": len(rows), "resultsPerPage": size}, "items": rows[start:start + size],
                **({"nextPageToken": f"T{start + size}"} if start + size < len(rows) else {})}

    def _playlists(self, asked):
        assert asked["mine"] == "true"
        return self._page("youtube#playlistListResponse", [
            {"kind": "youtube#playlist", "etag": row["etag"], "id": remote_id, "snippet": {"title": row["title"], "channelTitle": "Made-up channel"},
             "contentDetails": {"itemCount": len(row["entries"])}} for remote_id, row in self.playlists.items()], asked)

    def _playlistItems(self, asked):
        remote_id = asked["playlistId"]
        rows = []
        for position, entry in enumerate(self.liked if remote_id == "LL" else self.playlists[remote_id]["entries"]):
            hidden = {"private": "Private video", "deleted": "Deleted video"}.get(entry)
            video_id = f"gone{position:07d}" if hidden else entry
            snippet = {"title": hidden or self.videos[entry]["title"], "channelTitle": "Made-up channel", "playlistId": remote_id,
                       "position": position, "resourceId": {"kind": "youtube#video", "videoId": video_id}}
            if not hidden:
                snippet["videoOwnerChannelTitle"] = self.videos[entry]["uploader"]
            rows.append({"kind": "youtube#playlistItem", "etag": "e", "id": f"entry-{position}", "snippet": snippet,
                         "contentDetails": {"videoId": video_id}})
        return self._page("youtube#playlistItemListResponse", rows, asked)

    def _videos(self, asked):
        ids = asked["id"].split(",")
        assert 0 < len(ids) <= 50 and len(set(ids)) == len(ids)
        return {"kind": "youtube#videoListResponse", "etag": "e", "pageInfo": {"totalResults": len(ids), "resultsPerPage": len(ids)}, "items": [
            {"kind": "youtube#video", "etag": "e", "id": video_id,
             "snippet": {"title": video["title"], "channelTitle": video["uploader"], "categoryId": video["category"],
                         "description": video["description"]},
             "contentDetails": {"duration": video["duration"]} if video["duration"] else {}}
            for video_id in ids if (video := self.videos[video_id]).get("answered", True)]}


class Spotify(Service):
    """What is asked for is `me`, `lists`, `likes` or `entries`, the last with the `playlistId` out of its address."""
    granted = {"access_token": "access-1-NEVER", "refresh_token": "refresh-1-NEVER", "token_type": "Bearer", "expires_in": 3600,
               "scope": "playlist-read-private playlist-read-collaborative user-library-read"}
    refusal = staticmethod(declined)
    whose, holds, used_up = "me", "entries", (429, "QUOTA_EXCEEDED")
    API = "https://api.spotify.com/v1/"
    PATHS = {"/api/token": "token", "/v1/me": "me", "/v1/me/playlists": "lists", "/v1/me/tracks": "likes"}

    def __init__(self):
        super().__init__()
        self.user, self.tracks = {"account_id": "acc-made-up", "display_name": "Made-up listener"}, {}
        self.at_most = 100       # entries of a page, whatever is asked for

    def named(self, path, asked):
        if path in self.PATHS:
            return self.PATHS[path], asked
        remote_id = path.removeprefix("/v1/playlists/").removesuffix("/items")
        assert path == f"/v1/playlists/{remote_id}/items"
        return "entries", {**asked, "playlistId": remote_id}

    def track(self, n, title=None, *artists, seconds=433, isrc=None, album="Night Works", kind="track", **more):
        """Its id; `more` is laid over the whole of it."""
        remote_id = f"{kind[0]}{n:021d}"
        self.tracks[remote_id] = {
            "album": {"album_type": "album", "id": f"a{n:021d}", "name": album, "type": "album", "artists": [], "available_markets": []},
            "artists": [{"id": f"p{m:021d}", "name": name, "type": "artist"} for m, name in enumerate(artists or ("Aster",))],
            "duration_ms": seconds * 1000, "explicit": False, "external_ids": {"isrc": isrc} if isrc else {}, "is_local": False,
            "external_urls": {"spotify": f"https://open.spotify.com/{kind}/{remote_id}"}, "href": f"{self.API}{kind}s/{remote_id}",
            "id": remote_id, "name": title or f"Signal {n}", "track_number": 1, "type": kind, "uri": f"spotify:{kind}:{remote_id}", **more}
        return remote_id

    def episode(self, n, title=None, **more):
        remote_id = self.track(n, title or f"Episode {n}", kind="episode", show={"name": "Made-up show"}, **more)
        del self.tracks[remote_id]["artists"], self.tracks[remote_id]["album"]
        return remote_id

    def playlist(self, name, *entries, snapshot="snap-1", owner="Made-up listener"):
        """`entries` are ids of tracks and episodes, `local`, or None for one that Spotify says nothing of."""
        self.playlists[f"SP{name}"] = {"name": name, "snapshot": snapshot, "entries": list(entries), "owner": owner}
        return f"SP{name}"

    def _me(self, _asked):
        return {"id": "made-up-listener", "type": "user", "href": f"{self.API}users/made-up-listener", "uri": "spotify:user:made-up-listener",
                "images": [], "external_urls": {}, **self.user}

    def _page(self, path, rows, asked, most):
        start, limit = int(asked.get("offset", 0)), int(asked["limit"])
        assert 0 < limit <= most
        size = min(limit, self.at_most)
        kept = {name: value for name, value in asked.items() if name != "playlistId"}
        there = {offset: f"{self.API}{path}?{urlencode({**kept, 'offset': offset})}" for offset in (start, start + size)}
        return {"href": there[start], "limit": limit, "offset": start, "total": len(rows), "previous": None,
                "next": there[start + size] if start + size < len(rows) else None, "items": rows[start:start + size]}

    def _lists(self, asked):
        return self._page("me/playlists", [
            {"collaborative": False, "description": "", "external_urls": {}, "href": f"{self.API}playlists/{remote_id}", "id": remote_id,
             "images": [], "name": row["name"], "owner": {"id": "made-up", "display_name": row["owner"], "type": "user"}, "public": False,
             "snapshot_id": row["snapshot"], "items": {"href": f"{self.API}playlists/{remote_id}/items", "total": len(row["entries"])},
             "type": "playlist", "uri": f"spotify:playlist:{remote_id}"} for remote_id, row in self.playlists.items()], asked, 50)

    def _likes(self, asked):
        """`liked` holds ids, or (id, since when)."""
        rows = [row if isinstance(row, tuple) else (row, "2026-12-01T10:00:00Z") for row in self.liked]
        return self._page("me/tracks", [{"added_at": since, "track": self.tracks[remote_id]} for remote_id, since in rows], asked, 50)

    def _entries(self, asked):
        assert asked["additional_types"] == "track,episode"
        remote_id, rows = asked["playlistId"], []
        for entry in self.playlists[remote_id]["entries"]:
            local = {"id": None, "uri": "spotify:local:NEVER:NEVER:NEVER:433", "name": "NEVER", "type": "track", "is_local": True, "href": None,
                     "artists": [{"id": None, "name": "NEVER"}], "album": {"id": None, "name": "NEVER"}, "duration_ms": 433000}
            what = local if entry == "local" else self.tracks[entry] if entry else None
            rows.append({"added_at": "2026-12-01T10:00:00Z", "added_by": {"id": "made-up", "type": "user"}, "is_local": entry == "local",
                         "item": what, "track": what})
        return self._page(f"playlists/{remote_id}/items", rows, asked, 100)


def save_library(path, *files, records=()):
    """An identity library at `path`: `files` are (n, artist, title, seconds[, more of its metadata]), `records` the
    arguments of test_auto_link.add."""
    from tests.test_auto_link import add, make_db

    db = make_db()
    for n, artist, title, seconds, *more in files:
        add(db, f"local:{n}", title=title, artist=artist, dur=seconds, quick_hash=f"hash-{n}", catalog_current=True,
            **{"absolute_path": f"/made-up/{n}.flac", "file_name": f"{artist} - {title}.flac", **(more[0] if more else {})})
    for sid, more in records:
        add(db, sid, **more)
    db.commit()
    path.unlink(missing_ok=True)
    with sqlite3.connect(path) as target:
        db.backup(target)
    target.close()
    db.close()


def change_library(path, sql, *values):
    db = sqlite3.connect(path)
    with db:
        db.execute(sql, values)
    db.close()


# --- The app ----------------------------------------------------------------------------------------------------------

CLIENT, SECRET = "made-up-client-id", "made-up-secret-NEVER"
LIVE = "/api/streaming/live"


class Browser:
    """His browser at the end of a sign-in: goes where the service would send it."""

    def back(self, begun, **answer):
        asked = dict(parse_qsl(urlsplit(begun["authorize_url"]).query))
        where = urlsplit(begun["redirect_uri"])
        connection = http.client.HTTPConnection(where.hostname, where.port, timeout=5)
        try:
            connection.request("GET", f"{where.path}?{urlencode({'state': asked['state'], **(answer or {'code': 'code-NEVER'})})}")
            return connection.getresponse().read().decode()
        finally:
            connection.close()


def until(told, seconds=10):
    ends = time.monotonic() + seconds
    while not (said := told()):
        assert time.monotonic() < ends, "it did not come to that in time"
        time.sleep(0.005)
    return said


class App(Browser):
    """The desktop app on the `db` fixture's library, with a made-up YouTube (`service`), Spotify and password store. The
    cache keeps the time of `clock`, and its timer is the test's. Requests to Spotify follow each other at once."""

    def __init__(self, folder, monkeypatch):
        self.folder, self.patch, self.clock, self.timers = folder, monkeypatch, Clock(), Timers()
        self.service, self.spotify = YouTube(), Spotify()
        self.services = {"youtube": self.service, "spotify": self.spotify}
        self.vault, self.library, self._running = Vault(), folder / "identity.sqlite", None
        self.cache = folder / "cache" / "streaming.sqlite"
        monkeypatch.setattr(live_http, "_open", lambda req, timeout: self.services[
            "spotify" if urlsplit(req.full_url).hostname.endswith(".spotify.com") else "youtube"](req, timeout))
        monkeypatch.setattr(spotify.Reader, "spacing", 0)
        monkeypatch.setitem(oauth.PROVIDERS, "spotify", oauth.PROVIDERS["spotify"]._replace(port=0))   # another test run may have the real one
        monkeypatch.setattr(keychain, "backend", lambda: self.vault)
        monkeypatch.setattr(keychain, "supported", lambda: True)
        monkeypatch.setattr(live_run, "LiveStore", lambda path: live_store.LiveStore(path, clock=self.clock, timer=self.timers))

    def launch(self):
        self._running = TestClient(create_app(RuntimeProfile.DESKTOP_CORE))
        self.client = self._running.__enter__()
        return self

    def quit(self):
        if self._running:
            self._running.__exit__(None, None, None)
            self._running = None

    @property
    def live(self):
        return live_run.current()

    @property
    def store(self):
        return self.live.store()

    def get(self, path, status=200, **query):
        answer = self.client.get(LIVE + path, params=query)
        assert answer.status_code == status, answer.text
        return answer.json()

    def post(self, path, body=None, status=202):
        answer = self.client.post(LIVE + path, json={} if body is None else body)
        assert answer.status_code == status, answer.text
        return answer.json()

    def row(self, service="youtube"):
        """The service as the page has it."""
        return next(row for row in self.get("/status")["services"] if row["service"] == service)

    def begin(self, service="youtube", client=CLIENT, secret=SECRET):
        return self.post("/connect", {"service": service, "client_id": client, "client_secret": secret, "consent": True})

    def attempt(self, begun, *states):
        return until(lambda: (said := self.get(f"/connect/{begun['attempt']}"))["state"] in states and said)

    def sign_in(self, service="youtube", **fields):
        begun = self.begin(service, **fields)
        self.back(begun)
        assert self.attempt(begun, "done", "failed", "cancelled", "other_account") == {"state": "done", "expires_in": 0}
        return self

    def idle(self):
        """Until nothing runs, as the page asks: the last /status."""
        return until(lambda: (said := self.get("/status"))["run"] is None and said["compare"] != "running" and said)

    def pull(self, service="youtube", **ticks):
        self.post(f"/{service}/pull", ticks or {"likes": True, "lists": True})
        return self.idle()

    def threads(self, *names):
        return [thread for thread in threading.enumerate() if thread.name in names]

    def settle(self, *names):
        """Until the threads of these names have ended."""
        for thread in self.threads(*names):
            thread.join(10)
        assert not self.threads(*names)

    def list_id(self, name):
        return next(row["id"] for service in self.get("/lists")["services"] for row in service["lists"] if row["name"] == name)


@pytest.fixture
def app(db, tmp_path, monkeypatch):
    made = App(tmp_path, monkeypatch)
    yield made
    made.quit()
    library_stamp.close_watchers()


class Gate:
    """Holds whoever comes to it until it is opened: `until(gate.reached.is_set)`, then `gate.open()`."""

    def __init__(self):
        self.reached, self._opened = threading.Event(), threading.Event()

    def __call__(self, *_values):
        self.reached.set()
        assert self._opened.wait(10)

    def open(self):
        self._opened.set()
