"""What the tests of the live connections share: a made-up YouTube, a library, and the desktop app over both.

`YouTube` stands in the place of `live_http._open`: a channel with playlists, Likes and videos, answered page by page
in the shapes of the public reference (developers.google.com/youtube/v3/docs). Nothing here was ever an answer of the
service. `clip(n)` makes one obviously fake video."""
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
from app.services.streaming_sync import keychain, live_http, live_run, live_store
from tests.test_live_http import Wire
from tests.test_live_keychain import Vault
from tests.test_live_store import Clock, Timers

GRANT = {"access_token": "access-1-NEVER", "refresh_token": "refresh-1-NEVER", "expires_in": 3600,
         "scope": "https://www.googleapis.com/auth/youtube.readonly"}


def refused(status, reason="", **headers):
    """A refusal as Google words it: the reason stands in `errors`."""
    return status, {"error": {"code": status, "message": "NEVER", "errors": [{"reason": reason, "message": "NEVER"}] if reason else []}}, headers


class YouTube(Wire):
    """`calls` is (what was asked for, its parameters). `instead` answers in the service's place: under what is asked
    for, or that and a playlist's id, a list taken from its front: None for the real answer, else as in Wire."""

    def __init__(self):
        super().__init__()
        self.channel = {"id": "UC-made-up", "title": "Made-up channel"}
        self.playlists, self.liked, self.videos = {}, [], {}
        self.calls, self.instead, self.grant = [], {}, dict(GRANT)
        self.token = None        # the only one it accepts, once a test sets it
        self.before = lambda what, asked: None

    def clip(self, n, title=None, uploader="Nightlabel", seconds=433, category="10", description="", **more):
        self.videos[f"v{n:010d}"] = {"title": title or f"Aster - Signal {n}", "uploader": uploader, "category": category,
                                     "duration": f"PT{seconds // 60}M{seconds % 60}S", "description": description, **more}
        return f"v{n:010d}"

    def playlist(self, name, *entries, etag="etag-1"):
        """`entries` are ids of videos, or `private` or `deleted`."""
        self.playlists[f"PL{name}"] = {"title": name, "etag": etag, "entries": list(entries)}
        return f"PL{name}"

    def __call__(self, req, timeout):
        where, form = urlsplit(req.full_url), dict(parse_qsl((req.data or b"").decode()))
        what, asked = where.path.rsplit("/", 1)[1], dict(parse_qsl(where.query)) or form
        self.calls.append((what, asked))
        self.before(what, asked)
        said = next((self.instead[key].pop(0) for key in ((what, asked.get("playlistId")), what) if self.instead.get(key)), None)
        if said is None:
            bad = self.token and what not in ("token", "revoke") and req.get_header("Authorization") != f"Bearer {self.token}"
            said = refused(401, "authError") if bad else (200, getattr(self, f"_{what}")(asked))
        self.answers = [said]
        return super().__call__(req, timeout)

    def cost(self, what=None):
        """How many units were asked for since the last look."""
        calls = [name for name, _ in self.calls if name not in ("token", "revoke") and what in (None, name)]
        self.calls.clear()
        return len(calls)

    def _token(self, _asked):
        return dict(self.grant)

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
    """The desktop app on the `db` fixture's library, with a made-up YouTube and password store. The cache keeps the time
    of `clock`, and its timer is the test's."""

    def __init__(self, folder, monkeypatch):
        self.folder, self.patch, self.clock, self.timers = folder, monkeypatch, Clock(), Timers()
        self.service, self.vault, self.library, self._running = YouTube(), Vault(), folder / "identity.sqlite", None
        self.cache = folder / "cache" / "streaming.sqlite"
        monkeypatch.setattr(live_http, "_open", self.service)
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
