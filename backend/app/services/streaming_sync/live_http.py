"""The live connections' one way out to the network: `get` for a service's data and `post_form` for its sign-in address.

Standard library only. Only the hosts in HOSTS, only https; a redirect is an answer, never followed; at most MAX_BYTES
and one try. Nothing here writes a log line or puts an address, a token or an answer in an error: what a caller gets is
an `Answer`, whose `repr` leaves the body out. Its `status`, `said` are what `live_shapes.outcome` takes.
"""
from __future__ import annotations

import errno
import http.client
import json
import re
import socket
import time
from collections.abc import Mapping
from dataclasses import dataclass, field
from datetime import timezone
from email.utils import parsedate_to_datetime
from urllib import error, parse, request

HOSTS = frozenset({"oauth2.googleapis.com", "www.googleapis.com", "accounts.spotify.com", "api.spotify.com"})
TIMEOUT = 20.0                  # seconds: for the connection, each wait, and the body as a whole
MAX_BYTES = 8 * 1024 * 1024     # fifty videos with their full descriptions stay well under it
_NO_NETWORK = {errno.ENETUNREACH, errno.ENETDOWN, errno.EHOSTUNREACH}


@dataclass(frozen=True)
class Answer:
    status: int                                         # 0: no answer came
    data: dict | None = field(default=None, repr=False) # the body, when it is a JSON object of a size we accept
    said: tuple[str, ...] = ()                          # every reason the body names; `offline` when there is no network
    retry_after: float | None = None                    # seconds from now


class _NoRedirect(request.HTTPRedirectHandler):
    """urllib would send the token on to any host a redirect names."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None  # the redirect becomes an HTTPError


_OPENER = request.build_opener(_NoRedirect)


def _open(req: request.Request, timeout: float):
    """Every request of the live connections leaves here; tests/conftest.py stands in for it."""
    return _OPENER.open(req, timeout=timeout)


def get(url: str, token: str, params: Mapping[str, str | int] | None = None) -> Answer:
    """`url` may carry its own query (Spotify's `next`); `params` is for one that does not."""
    return _ask(url + ("?" + parse.urlencode(params) if params else ""), None, {"Authorization": f"Bearer {token}"})


def post_form(url: str, form: Mapping[str, str]) -> Answer:
    return _ask(url, parse.urlencode(form).encode("ascii"), {})


def _ask(url: str, body: bytes | None, headers: dict[str, str]) -> Answer:
    where = parse.urlsplit(url)
    if where.scheme != "https" or where.netloc not in HOSTS:
        raise ValueError("not an address of a live service")
    try:
        req = request.Request(url, data=body, headers={"Accept": "application/json", "User-Agent": "CrateMind", **headers})
        try:
            response = _open(req, TIMEOUT)
        except error.HTTPError as exc:
            response = exc
        with response:
            data = _read(response)
            return Answer(response.status, data, _said(data), retry_after(response.headers.get("Retry-After")))
    except (OSError, http.client.HTTPException) as exc:
        reason = getattr(exc, "reason", exc)   # urllib wraps the socket's error
        offline = isinstance(reason, socket.gaierror) or getattr(reason, "errno", None) in _NO_NETWORK
        return Answer(0, said=("offline",) if offline else ())


def _read(response) -> dict | None:
    """The body, or None for one that is too large or no JSON object. A body that trickles in ends as a timeout."""
    ends, body = time.monotonic() + TIMEOUT, bytearray()
    while chunk := response.read1(64 * 1024):
        body += chunk
        if len(body) > MAX_BYTES:
            return None
        if time.monotonic() > ends:
            raise TimeoutError
    try:
        data = json.loads(body)
    except (ValueError, RecursionError):
        return None
    return data if isinstance(data, dict) else None


def _said(data: dict | None) -> tuple[str, ...]:
    """The reasons a refusal names: a sign-in address writes `error: "invalid_grant"`; a data address `error.reason`
    (Spotify) or a `reason` in `error.errors` and in `error.details` (Google)."""
    problem = (data or {}).get("error")
    if isinstance(problem, str):
        return (problem,)
    if not isinstance(problem, dict):
        return ()
    parts = [problem]
    for name in ("errors", "details"):
        listed = problem.get(name)
        parts += listed if isinstance(listed, list) else []
    return tuple(part["reason"] for part in parts if isinstance(part, dict) and isinstance(part.get("reason"), str))


def retry_after(value: str | None) -> float | None:
    """`Retry-After` in seconds from now, from either form (a number of seconds, an HTTP date); None without a usable
    one."""
    value = (value or "").strip()
    if re.fullmatch(r"[0-9]{1,9}", value):
        return float(value)
    try:
        when = parsedate_to_datetime(value)
    except ValueError:
        return None
    if when.tzinfo is None:   # «-0000», which an HTTP date never has
        when = when.replace(tzinfo=timezone.utc)
    return max(0.0, when.timestamp() - time.time())
