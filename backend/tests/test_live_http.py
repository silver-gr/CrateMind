"""live_http: what may leave for a service, and what its answer becomes (every address answer here is made up)."""
import errno
import http.client
import io
import json
import logging
import socket
import threading
import time
from contextlib import contextmanager
from email.utils import formatdate
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from types import SimpleNamespace
from urllib import error, request, response
from urllib.parse import parse_qsl

import pytest

from app.services.streaming_sync import keychain, live_http
from app.services.streaming_sync.live_shapes import outcome

REAL_OPEN, REAL_BACKEND = live_http._open, keychain.backend   # taken before conftest's guard stands in for them
LISTS = "https://www.googleapis.com/youtube/v3/playlists"
SECRET = "made-up-token-never-shown"


class Wire:
    """The services, made up, in the place of `live_http._open`. Each answer in turn: (status, body[, headers]), an
    exception, or a function that gets the request and returns one of them. `asked` is what was sent."""

    def __init__(self, *answers):
        self.answers, self.asked = list(answers), []

    def __call__(self, req, timeout):
        self.asked.append(SimpleNamespace(url=req.full_url, method=req.get_method(), headers=dict(req.header_items()),
                                          form=dict(parse_qsl((req.data or b"").decode()))))
        answer = self.answers.pop(0)
        if callable(answer):
            answer = answer(self.asked[-1])
        if isinstance(answer, Exception):
            raise answer
        status, body, *rest = answer
        headers = http.client.HTTPMessage()
        for name, value in (rest[0] if rest else {}).items():
            headers[name] = value
        raw = io.BytesIO(body if isinstance(body, bytes) else json.dumps(body).encode())
        if status >= 300:
            raise error.HTTPError(req.full_url, status, "made up", headers, raw)
        return response.addinfourl(raw, headers, req.full_url, status)


@pytest.fixture
def wire(monkeypatch):
    fake = Wire()
    monkeypatch.setattr(live_http, "_open", fake)
    return fake


@contextmanager
def service(monkeypatch, answer):
    """A real server on 127.0.0.1 behind the real opener, for what only a real connection shows. Gives the requests."""
    asked = []

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            asked.append((self.path, self.headers.get("Authorization")))
            answer(self)

        def log_message(self, *_args):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    server.handle_error = lambda *_args: None
    thread = threading.Thread(target=server.serve_forever, args=(0.01,), daemon=True)
    thread.start()

    def opened(req, timeout):
        here = req.full_url.replace("https://www.googleapis.com", f"http://127.0.0.1:{server.server_port}")
        return REAL_OPEN(request.Request(here, data=req.data, headers=dict(req.header_items())), timeout)

    monkeypatch.setattr(live_http, "_open", opened)
    try:
        yield asked
    finally:
        server.shutdown()
        server.server_close()
        thread.join(5)


def test_no_test_reaches_a_service_or_the_password_store_by_itself():
    assert live_http._open is not REAL_OPEN and keychain.backend is not REAL_BACKEND


def test_only_https_to_the_live_hosts(wire):
    for url in ("http://www.googleapis.com/youtube/v3/playlists", "https://example.com/", "https://www.googleapis.com:8443/",
                "https://me@www.googleapis.com/", "https://www.googleapis.com.example.com/", "https://127.0.0.1/", "file:///etc/hosts", ""):
        with pytest.raises(ValueError) as refused:
            live_http.get(url, SECRET)
        assert SECRET not in str(refused.value) and (not url or url not in str(refused.value))
        with pytest.raises(ValueError):
            live_http.post_form(url, {"token": SECRET})
    assert wire.asked == []


def test_a_read_carries_the_token_and_a_form_carries_none(wire):
    wire.answers = [(200, {"items": []}), (200, {}), (200, {"access_token": "x"})]
    assert live_http.get(LISTS, SECRET, {"mine": "true", "maxResults": 50}).data == {"items": []}
    live_http.get("https://api.spotify.com/v1/me/playlists?offset=50", SECRET)
    live_http.post_form("https://oauth2.googleapis.com/token", {"code": "a b&c=d"})
    first, following, form = wire.asked
    assert (first.method, first.url) == ("GET", LISTS + "?mine=true&maxResults=50")
    assert first.headers["Authorization"] == f"Bearer {SECRET}"
    assert following.url == "https://api.spotify.com/v1/me/playlists?offset=50"
    assert (form.method, form.form) == ("POST", {"code": "a b&c=d"}) and "Authorization" not in form.headers


def test_a_redirect_is_an_answer_and_is_never_followed(monkeypatch):
    def elsewhere(handler):
        handler.send_response(302)
        handler.send_header("Location", "/elsewhere")
        handler.send_header("Content-Length", "0")
        handler.end_headers()

    with service(monkeypatch, elsewhere) as asked:
        answer = live_http.get(LISTS, SECRET)
    assert answer == live_http.Answer(302) and outcome("youtube", answer.status, answer.said).name == "unknown"
    assert asked == [("/youtube/v3/playlists", f"Bearer {SECRET}")]


def test_an_answer_over_the_size_cap_is_refused_and_not_read_to_its_end(monkeypatch):
    monkeypatch.setattr(live_http, "MAX_BYTES", 100)
    fits, over = {"a": "x" * 91}, {"a": "x" * 92}
    assert (len(json.dumps(fits)), len(json.dumps(over))) == (100, 101)

    def endless(handler):
        handler.send_response(200)
        handler.end_headers()
        while True:   # until the reader has gone
            handler.wfile.write(b" " * 65536)

    with service(monkeypatch, endless):
        assert live_http.get(LISTS, SECRET) == live_http.Answer(200)
    monkeypatch.setattr(live_http, "_open", Wire((200, fits), (200, over)))
    assert live_http.get(LISTS, SECRET).data == fits
    assert live_http.get(LISTS, SECRET) == live_http.Answer(200)


def test_a_silent_service_and_a_trickling_one_end_as_no_answer(monkeypatch):
    monkeypatch.setattr(live_http, "TIMEOUT", 0.2)
    ended = threading.Event()

    def trickle(handler):
        handler.send_response(200)
        handler.end_headers()
        while not ended.wait(0.02):
            handler.wfile.write(b" ")
            handler.wfile.flush()

    for answer in (lambda _handler: ended.wait(5), trickle):
        ended.clear()
        with service(monkeypatch, answer):
            started = time.monotonic()
            assert live_http.get(LISTS, SECRET) == live_http.Answer(0)
            assert time.monotonic() - started < 2
            ended.set()
    assert outcome("youtube", 0).name == "down"


def test_no_network_is_told_apart_from_a_service_that_is_down(wire):
    offline = [error.URLError(socket.gaierror(8, "made up")), error.URLError(OSError(errno.ENETUNREACH, "made up")),
               OSError(errno.ENETDOWN, "made up")]
    down = [error.URLError(ConnectionRefusedError(errno.ECONNREFUSED, "made up")), TimeoutError(), ConnectionResetError(),
            http.client.RemoteDisconnected(), http.client.BadStatusLine("made up")]
    wire.answers = offline + down
    told = [live_http.get(LISTS, SECRET) for _ in range(len(offline) + len(down))]
    assert told == [live_http.Answer(0, said=("offline",))] * len(offline) + [live_http.Answer(0)] * len(down)
    assert [outcome("spotify", a.status, a.said).reason for a in told] == ["offline"] * len(offline) + ["down"] * len(down)


def test_every_reason_a_refusal_names_is_told(wire):
    google = {"error": {"code": 403, "status": "PERMISSION_DENIED", "errors": [{"reason": "accessNotConfigured"}, "odd"],
                        "details": [{"@type": "made up"}, {"reason": "SERVICE_DISABLED"}]}}
    spotify = {"error": {"status": 429, "message": "Too many requests", "reason": "QUOTA_EXCEEDED"}}
    wire.answers = [(403, google), (429, spotify, {"Retry-After": "7200"}), (400, {"error": "invalid_grant"}),
                    (404, {"error": {"status": 404, "message": "Not found"}}), (500, b"<html>"), (200, b"[1]"), (200, b"")]
    answers = [live_http.get(LISTS, SECRET) for _ in range(7)]
    assert [a.said for a in answers] == [("accessNotConfigured", "SERVICE_DISABLED"), ("QUOTA_EXCEEDED",), ("invalid_grant",),
                                         (), (), (), ()]
    assert [a.data for a in answers[4:]] == [None] * 3
    assert answers[1].retry_after == 7200 and outcome("spotify", 429, answers[1].said).name == "quota"
    assert outcome("youtube", 403, answers[0].said).reason == "api_off"
    for odd in ({"error": None}, {"error": 5}, {"error": {"errors": {"reason": "x"}, "details": None, "reason": 5}}):
        assert live_http._said(odd) == ()


def test_retry_after_in_both_forms():
    assert live_http.retry_after("0") == 0 and live_http.retry_after(" 120 ") == 120
    assert 58 < live_http.retry_after(formatdate(time.time() + 60, usegmt=True)) <= 60
    assert live_http.retry_after(formatdate(time.time() - 60, usegmt=True)) == 0
    assert 58 < live_http.retry_after(formatdate(time.time() + 60)) <= 60   # «-0000»
    for unusable in (None, "", "soon", "-5", "1.5", "9" * 30, "Mon, 99 Foo 2026 00:00:00 GMT"):
        assert live_http.retry_after(unusable) is None


def test_nothing_of_a_request_or_an_answer_is_logged_or_shown(wire, caplog, capfd):
    caplog.set_level(logging.DEBUG)
    body = {"access_token": SECRET, "error": {"message": SECRET}}
    wire.answers = [(200, body), (401, body), error.URLError(OSError(SECRET))]
    answers = [live_http.get(LISTS, SECRET), live_http.post_form("https://oauth2.googleapis.com/revoke", {"token": SECRET}),
               live_http.get(LISTS, SECRET)]
    assert answers[0].data["access_token"] == SECRET
    out, err = capfd.readouterr()
    assert SECRET not in repr(answers) + caplog.text + out + err
