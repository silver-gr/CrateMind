"""loopback: the listener of a sign-in believes one request only (made-up states and codes; every connection is on
127.0.0.1)."""
import http.client
import logging
import socket
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlencode

import pytest

from app.services.streaming_sync import loopback

STATE, CODE = "made-up-state-never-shown", "made-up-code-never-shown"
CLOSE = "Μπορείς να κλείσεις αυτή την καρτέλα."
SOON = 30   # seconds: far more than anything here needs, so that a busy computer fails no test


def live_threads():
    return [t.name for t in threading.enumerate() if t.name == loopback.LISTENER_THREAD or "process_request_thread" in t.name]


@pytest.fixture
def listen():
    made = []

    def make(port=0):
        made.append(loopback.Listener(port, STATE))
        return made[-1]

    yield make
    for listener in made:
        listener.close()
    ends = time.monotonic() + SOON
    while live_threads() and time.monotonic() < ends:
        time.sleep(0.01)
    assert live_threads() == []


def ask(listener, path=None, method="GET", host=None, headers=(), **query):
    """One request as a browser sends it: (status, page, headers)."""
    connection = http.client.HTTPConnection("127.0.0.1", int(listener.host.split(":")[1]), timeout=SOON)
    try:
        connection.putrequest(method, path or f"{loopback.PATH}?{urlencode(query)}", skip_host=True, skip_accept_encoding=True)
        for value in [listener.host] if host is None else host:
            connection.putheader("Host", value)
        for name, value in headers:
            connection.putheader(name, value)
        connection.endheaders()
        reply = connection.getresponse()
        return reply.status, reply.read().decode(), reply.headers
    finally:
        connection.close()


def raw(listener, data=b""):
    connection = socket.create_connection(("127.0.0.1", int(listener.host.split(":")[1])), timeout=SOON)
    if data:
        connection.sendall(data)
    return connection


def ended(connection):
    """Everything the listener said before it closed the connection."""
    said = b""
    try:
        while chunk := connection.recv(4096):
            said += chunk
    except ConnectionResetError:   # it closed with something of ours unread
        pass
    connection.close()
    return said


def free_port():
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


def test_the_good_request_ends_the_wait_with_its_code(listen):
    listener = listen()
    assert listener.redirect_uri == f"http://{listener.host}/callback" and listener.host.startswith("127.0.0.1:")
    assert 299 < listener.left() <= 300
    status, page, headers = ask(listener, state=STATE, code=CODE, scope="a b", iss="made up")
    assert listener.wait() == loopback.Callback("code", CODE)
    assert status == 200 and "Η σύνδεση συνεχίζεται στο CrateMind. " + CLOSE in page
    assert (headers["Cache-Control"], headers["Referrer-Policy"], headers["Connection"]) == ("no-store", "no-referrer", "close")
    assert "Server" not in headers and headers["Content-Type"] == "text/html; charset=utf-8"


def test_a_request_that_is_not_ours_is_refused_and_the_wait_goes_on(listen, monkeypatch):
    monkeypatch.setattr(loopback, "MAX_CONNECTIONS", 100)
    listener, good = listen(), {"state": STATE, "code": CODE}
    port = listener.host.split(":")[1]
    cases = {
        "wrong state": (403, {"state": "x" * len(STATE), "code": CODE}), "no state": (400, {"code": CODE}),
        "empty state": (403, {"state": "", "code": CODE}), "state in Greek": (403, {"state": "ά", "code": CODE}),
        "no code": (400, {"state": STATE}), "empty code": (400, {"state": STATE, "code": ""}),
        "both": (400, {**good, "error": "access_denied"}),
        "two states": (400, {"path": f"/callback?state={STATE}&state={STATE}&code={CODE}"}),
        "two codes": (400, {"path": f"/callback?state={STATE}&code={CODE}&code=b"}),
        "two errors": (400, {"path": f"/callback?state={STATE}&error=a&error=b"}),
        "another path": (404, {"path": f"/callback/?state={STATE}&code={CODE}"}), "the root": (404, {"path": "/"}),
        "a whole address": (404, {"path": f"http://{listener.host}/callback?state={STATE}&code={CODE}"}),
        "POST": (405, {"method": "POST", **good}), "HEAD": (405, {"method": "HEAD", **good}),
        "localhost": (421, {"host": [f"localhost:{port}"], **good}), "no port": (421, {"host": ["127.0.0.1"], **good}),
        "another name": (421, {"host": ["example.com"], **good}), "no Host": (421, {"host": [], **good}),
        "two Hosts": (421, {"host": [listener.host] * 2, **good}),
    }
    for name, (status, request) in cases.items():
        got, page, _headers = ask(listener, **request)
        assert got == status, name
        assert STATE not in page and CODE not in page and (CLOSE in page or name == "HEAD"), name
    assert listener._callback is None
    assert ask(listener, **good)[0] == 200 and listener.wait().code == CODE


def test_ten_wrong_states_are_borne_and_the_next_one_ends_the_attempt(listen):
    listener = listen()
    for _ in range(loopback.MAX_WRONG_STATES):
        assert ask(listener, state="wrong", code=CODE)[0] == 403
    assert not listener._ended.is_set()
    assert ask(listener, state="wrong", code=CODE)[0] == 403
    assert listener.wait() == loopback.Callback("failed")
    status, page, _headers = ask(listener, state=STATE, code=CODE)   # too late: nothing is claimed
    assert "Η σύνδεση δεν έγινε." in page and listener.wait() == loopback.Callback("failed")


def test_more_connections_than_an_attempt_may_have_end_it(listen):
    listener = listen()
    spare = [raw(listener) for _ in range(loopback.MAX_CONNECTIONS)]
    assert not listener._ended.wait(0.05)
    assert ended(raw(listener)) == b""
    assert listener.wait() == loopback.Callback("failed")
    listener.close()   # drops the silent ones at once, long before their 3 s
    assert [ended(connection) for connection in spare] == [b""] * len(spare)


def test_a_request_over_8_kb_is_dropped(listen):
    listener = listen()
    head = f"GET /callback?state={STATE}&code={CODE} HTTP/1.1\r\nHost: {listener.host}\r\nX: "
    fits = loopback.MAX_HEAD - len(head) - 4
    assert ended(raw(listener, (head + "x" * (fits + 1) + "\r\n\r\n").encode())) == b""
    assert ended(raw(listener, b"x" * 20000)) == b""   # no end of line at all
    assert not listener._ended.is_set()
    assert b" 200 OK" in ended(raw(listener, (head + "x" * fits + "\r\n\r\n").encode()))
    assert listener.wait().code == CODE


def test_slow_silent_and_cut_connections_do_not_hold_the_good_one(listen, monkeypatch):
    monkeypatch.setattr(loopback, "READ_SECONDS", 10 * SOON)   # so none of them ends by itself meanwhile
    listener = listen()
    silent, slow = raw(listener), raw(listener, b"GET /callback")
    raw(listener, b"GET /call").close()
    assert ask(listener, state=STATE, code=CODE)[0] == 200
    for held in (silent, slow):   # they came first, and both are still open
        held.setblocking(False)
        with pytest.raises(BlockingIOError):
            held.recv(1)
        held.close()


def test_a_byte_now_and_then_does_not_buy_a_request_more_time(listen, monkeypatch):
    monkeypatch.setattr(loopback, "READ_SECONDS", 0.3)
    listener = listen()
    silent, slow = raw(listener), raw(listener, b"GET /callback")
    ends = time.monotonic() + SOON
    while time.monotonic() < ends:   # each byte comes well inside the 0.3 s: if it bought more, nobody would hang up
        try:
            slow.sendall(b"x")
        except OSError:
            break
        time.sleep(0.02)
    else:
        pytest.fail("the listener went on reading")
    assert ended(silent) == b"" and ended(slow) == b""


def test_two_valid_callbacks_claim_once(listen):
    for _ in range(10):
        listener, start = listen(), threading.Barrier(2)

        def callback(code):
            start.wait()
            return ask(listener, state=STATE, code=code)[:2]

        with ThreadPoolExecutor(2) as pool:
            first, second = pool.map(callback, ("one", "two"))
        assert first == second and first[0] == 200 and "συνεχίζεται" in first[1]
        claimed = listener.wait()
        assert claimed.code in ("one", "two")
        assert ask(listener, state=STATE, error="access_denied")[:2] == first   # and nothing changes
        assert listener.wait() is claimed
        listener.close()


def test_access_denied_is_cancelled_and_server_error_is_failed(listen):
    for problem, end, words in (("access_denied", "cancelled", "Η σύνδεση ακυρώθηκε."), ("server_error", "failed", "Η σύνδεση δεν έγινε."),
                                ("<b>made up</b>", "failed", "Η σύνδεση δεν έγινε.")):
        listener = listen()
        status, page, _headers = ask(listener, state=STATE, error=problem)
        assert status == 200 and words in page and CLOSE in page and "made up" not in page
        assert listener.wait() == loopback.Callback(end)


def test_the_wait_ends_by_itself_and_a_late_callback_changes_nothing(listen, monkeypatch):
    monkeypatch.setattr(loopback, "WAIT_SECONDS", 0.05)
    listener = listen()
    assert listener.wait() == loopback.Callback("expired") and listener.left() == 0
    assert "Πέρασε ο χρόνος" in ask(listener, state=STATE, code=CODE)[1]
    assert listener.wait() == loopback.Callback("expired")


def test_closing_ends_a_wait_at_once_and_may_be_asked_twice(listen):
    listener = listen()
    with ThreadPoolExecutor(1) as pool:
        waiting = pool.submit(listener.wait)
        listener.close()
        assert waiting.result(2) == loopback.Callback("cancelled")
    listener.close()
    with pytest.raises(OSError):
        raw(listener)


def test_a_second_try_on_the_fixed_port_works_at_once_and_a_taken_port_is_told(listen):
    port = free_port()
    for _ in range(3):   # each one leaves closed connections behind on the same port
        listener = listen(port)
        assert listener.redirect_uri == f"http://127.0.0.1:{port}/callback"
        assert ask(listener, state=STATE, code=CODE)[0] == 200
        with pytest.raises(OSError):
            loopback.Listener(port, STATE)
        listener.close()


def test_windows_takes_the_port_alone_and_a_mac_takes_it_again(monkeypatch):
    class Socket:
        def setsockopt(self, *option):
            self.option = option

    here, there = Socket(), Socket()
    monkeypatch.delattr(socket, "SO_EXCLUSIVEADDRUSE", raising=False)
    loopback._own_address(here)
    monkeypatch.setattr(socket, "SO_EXCLUSIVEADDRUSE", -5, raising=False)
    loopback._own_address(there)
    assert here.option == (socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    assert there.option == (socket.SOL_SOCKET, -5, 1)
    assert not loopback._Server.allow_reuse_address and not loopback._Server.allow_reuse_port


def test_nobody_is_asked_for_a_name_and_nothing_of_a_request_is_written(listen, monkeypatch, caplog, capfd):
    def asked(*_args):
        raise AssertionError("a name lookup")

    for lookup in ("getfqdn", "gethostbyaddr", "getnameinfo"):
        monkeypatch.setattr(socket, lookup, asked)
    caplog.set_level(logging.DEBUG)
    listener = listen()
    ask(listener, state="wrong", code=CODE)
    ask(listener, path=f"/{CODE}", method="PUT")
    assert CODE.encode() not in ended(raw(listener, f"{CODE} nonsense\r\n\r\n".encode()))
    raw(listener, f"GET /{CODE}".encode()).close()
    monkeypatch.setattr(loopback._Handler, "_page", lambda *_args: 1 / 0)   # an error inside a thread of the server
    ended(raw(listener, f"GET /{CODE} HTTP/1.1\r\n\r\n".encode()))
    assert CODE not in repr(loopback.Callback("code", CODE))
    out, err = capfd.readouterr()
    assert out + err + caplog.text == ""
