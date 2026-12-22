"""The single-use listener that takes the browser's answer at the end of a sign-in: http://127.0.0.1:<port>/callback.

It believes one request only: GET /callback with our own address as its one `Host`, one `state` that is ours, and one of
`code` or `error`. Everything else gets a fixed page and the wait goes on, within limits: 8 KB and 3 s for a request, 20
connections, 10 wrong states, 5 minutes in all. The first good request claims the attempt; a second one is shown the
same page and changes nothing. Nothing of a request is ever logged or repeated on a page.

Use: `Listener(port, state)`, then `wait()` once, then `close()`. It listens until `close()`, so that a browser that asks
twice sees the page and no error.
"""
from __future__ import annotations

import contextlib
import hmac
import io
import socket
import socketserver
import threading
import time
from dataclasses import dataclass, field
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs

PATH = "/callback"
WAIT_SECONDS = 300.0
READ_SECONDS = 3.0        # for a whole request, however slowly it comes
MAX_HEAD = 8 * 1024       # request line and headers together
MAX_CONNECTIONS = 20
MAX_WRONG_STATES = 10
LISTENER_THREAD = "live-sign-in-listener"

_CLOSE = "Μπορείς να κλείσεις αυτή την καρτέλα."
_REFUSED = f"Αυτή η σελίδα δεν ανήκει σε σύνδεση που περιμένει το CrateMind. {_CLOSE}"
_SAID = {   # Callback.end -> what the browser shows
    "code": f"Η σύνδεση συνεχίζεται στο CrateMind. {_CLOSE}",
    "cancelled": f"Η σύνδεση ακυρώθηκε. {_CLOSE}",
    "failed": f"Η σύνδεση δεν έγινε. Δες τι χρειάζεται στο CrateMind. {_CLOSE}",
    "expired": f"Πέρασε ο χρόνος για αυτή τη σύνδεση. Ξεκίνα την ξανά από το CrateMind. {_CLOSE}",
}


@dataclass(frozen=True)
class Callback:
    """How the wait ended: `code`, `cancelled` (he refused in the browser, or `close` came first), `failed` or
    `expired`."""
    end: str
    code: str = field(default="", repr=False)


def _own_address(sock) -> None:
    """Windows would let another program that asks for address reuse sit on the same port and receive the code, so there
    the port is asked for alone. A Mac without reuse would refuse the fixed port for a while after an earlier try."""
    alone = getattr(socket, "SO_EXCLUSIVEADDRUSE", None)   # only Windows has it
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR if alone is None else alone, 1)


class _Handler(BaseHTTPRequestHandler):
    timeout = READ_SECONDS

    def handle(self):
        head = self._head()
        if head is None:
            return
        self.connection.settimeout(READ_SECONDS)   # for the reply
        self.rfile.close()
        self.rfile = io.BytesIO(head)
        self.raw_requestline = self.rfile.readline()
        if self.parse_request():   # else send_error has answered
            self._answer()

    def _head(self) -> bytes | None:
        """The request line and the headers, or None for a request that is too long or was cut. One that is too slow
        ends as a timeout."""
        ends, head = time.monotonic() + READ_SECONDS, b""
        while (end := head.find(b"\r\n\r\n")) < 0 and len(head) <= MAX_HEAD:
            self.connection.settimeout(max(0.001, ends - time.monotonic()))
            chunk = self.connection.recv(4096)
            if not chunk:
                return None
            head += chunk
        return head if 0 <= end <= MAX_HEAD - 4 else None

    def _answer(self):
        listener = self.server.listener
        if self.headers.get_all("Host") != [listener.host]:
            return self.send_error(421)
        if self.command != "GET":
            return self.send_error(405)
        path, _, query = self.path.partition("?")
        if path != PATH:
            return self.send_error(404)
        fields = parse_qs(query, keep_blank_values=True)
        state, code, problem = (fields.get(name, []) for name in ("state", "code", "error"))
        if len(state) != 1 or len(code + problem) != 1 or not (code + problem)[0]:
            return self.send_error(400)
        end = listener.claim(state[0], "".join(code), "".join(problem))
        try:
            self._page(200 if end else 403, _SAID[end] if end else _REFUSED)
        finally:
            listener.settle()   # after the page, because the end of the wait may close this connection

    def send_error(self, code, message=None, explain=None):
        self._page(code, _REFUSED)   # the base class would repeat the request on its page

    def _page(self, status: int, text: str):
        body = ('<!doctype html><html lang="el"><meta charset="utf-8"><title>CrateMind</title>'
                '<style>:root{color-scheme:light dark}body{margin:48px;font:16px/24px system-ui,sans-serif}</style>'
                f"<p>{text}</p></html>").encode()
        self.send_response_only(status)
        for name, value in (("Content-Type", "text/html; charset=utf-8"), ("Content-Length", str(len(body))),
                            ("Cache-Control", "no-store"), ("Referrer-Policy", "no-referrer"), ("Connection", "close")):
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_args):
        pass


class _Server(ThreadingHTTPServer):   # its threads are daemon threads
    allow_reuse_address = allow_reuse_port = False   # _own_address decides

    def __init__(self, listener: Listener, port: int):
        self.listener = listener
        super().__init__(("127.0.0.1", port), _Handler)

    def server_bind(self):
        _own_address(self.socket)
        socketserver.TCPServer.server_bind(self)   # HTTPServer's own asks the network for this computer's name
        self.server_name, self.server_port = self.server_address[:2]

    def verify_request(self, request, client_address):
        return self.listener.admit(request)

    def shutdown_request(self, request):
        self.listener.release(request)
        super().shutdown_request(request)

    def handle_error(self, request, client_address):
        pass


class Listener:
    """Listens from the moment it is made; an OSError says that the port is not to be had. Port 0 takes a free one."""

    def __init__(self, port: int, state: str):
        self._state = state.encode()
        self._lock = threading.Lock()
        self._ended = threading.Event()
        self._callback: Callback | None = None   # the first end claims it; under _lock, as the next three
        self._wrong = self._connections = 0
        self._open: set[socket.socket] = set()
        self._ends = time.monotonic() + WAIT_SECONDS
        self._server = _Server(self, port)
        self.host = f"127.0.0.1:{self._server.server_port}"
        self.redirect_uri = f"http://{self.host}{PATH}"
        threading.Thread(target=self._server.serve_forever, args=(0.05,), daemon=True, name=LISTENER_THREAD).start()

    def left(self) -> float:
        """Seconds until the wait ends."""
        return max(0.0, self._ends - time.monotonic())

    def wait(self) -> Callback:
        self._ended.wait(self.left())
        return self._end("expired")

    def close(self) -> None:
        """Ends the wait, frees the port and drops every open connection. A second call does nothing."""
        self._end("cancelled")
        self._ended.set()
        self._server.shutdown()
        self._server.server_close()
        with self._lock:
            for connection in self._open:
                with contextlib.suppress(OSError):
                    connection.shutdown(socket.SHUT_RDWR)   # its thread then ends by itself

    def _end(self, end: str, code: str = "") -> Callback:
        with self._lock:
            if self._callback is None:
                self._callback = Callback(end, code)
            return self._callback

    # Called by the server's threads.

    def admit(self, connection) -> bool:
        with self._lock:
            self._connections += 1
            if self._connections <= MAX_CONNECTIONS:
                self._open.add(connection)
                return True
        self._end("failed")   # nothing can arrive any more, so there is nothing to wait for
        self._ended.set()
        return False

    def release(self, connection) -> None:
        with self._lock:
            self._open.discard(connection)

    def claim(self, state: str, code: str, problem: str) -> str | None:
        """How the attempt ended, for the page; None for a wrong `state`. One of `code` and `problem` is empty."""
        if not hmac.compare_digest(state.encode(), self._state):
            with self._lock:
                self._wrong += 1
                last = self._wrong > MAX_WRONG_STATES
            if last:
                self._end("failed")
            return None
        if problem:
            return self._end("cancelled" if problem == "access_denied" else "failed").end
        return self._end("code", code).end

    def settle(self) -> None:
        if self._callback is not None:
            self._ended.set()
