"""The live connections (`/api/streaming/live`, desktop only): sign in, pull, compare, read (services/streaming_sync,
`live_run` and `live_view`).

Plan `.omc/plans/2026-12-22-connections-pull-and-compare.md` §7. Nothing that a request or a service said leaves by an
error: bodies and queries are read as plain values and checked here, because a typed model would let a 422 repeat a
pasted secret, and `_Route` turns every exception into `{"detail": <Greek>, "code": <fixed code>}` and logs its type
alone. Connect, pull and disconnect answer at once; `GET /status` tells the rest, because the Mac web view drops a
request that waits for about a minute. None of these routes writes the dataset, so app_factory.RuntimeBoundary leaves
them out and a stop or a disconnect works during an activation.
"""
from __future__ import annotations

import json
import logging
import sqlite3
from datetime import datetime

from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute

from ..services.streaming_sync import live_run, live_store, live_view
from ..services.streaming_sync.live_run import Refusal
from ..services.streaming_sync.live_shapes import DECISIONS, REFUSALS, SERVICES, SIGN_IN_FAILURES

logger = logging.getLogger(__name__)
MAX_BODY = 16 * 1024
MAX_FIELD = 1000                       # of a client id or a secret; Google's have about 70 and 35 characters
MONTHS = ("Ιαν", "Φεβ", "Μαρ", "Απρ", "Μαΐ", "Ιουν", "Ιουλ", "Αυγ", "Σεπ", "Οκτ", "Νοε", "Δεκ")   # as the page writes them


def _when(until: float, now: datetime) -> str:
    """«14:20» for a time of today, else «23 Δεκ, 14:20», by his clock: this runs on his computer."""
    at = datetime.fromtimestamp(until)
    return f"{at:%H:%M}" if at.date() == now.date() else f"{at.day} {MONTHS[at.month - 1]}, {at:%H:%M}"


def _refusal(exc: Exception) -> JSONResponse:
    if isinstance(exc, (Refusal, live_store.Refused)) and (exc.code in REFUSALS or exc.code in SIGN_IN_FAILURES):
        code = exc.code
    else:
        code = "failed"
        logger.error("live route failed: %s", type(exc).__name__)
    status, detail = REFUSALS.get(code) or (409, SIGN_IN_FAILURES[code])
    if until := getattr(exc, "until", None):
        detail = detail.format(time=_when(until, datetime.now()))
    return JSONResponse(status_code=status, content={"detail": detail, "code": code})


class _Route(APIRoute):
    def get_route_handler(self):
        handle = super().get_route_handler()

        async def quiet(request: Request):
            try:
                return await handle(request)
            except Exception as exc:  # noqa: BLE001 - whatever it is, only a fixed code leaves
                if isinstance(exc, sqlite3.DatabaseError) and (live := live_run.current()):
                    live.after_database_error()
                return _refusal(exc)
        return quiet


router = APIRouter(prefix="/streaming/live", tags=["streaming"], route_class=_Route)


async def _body(request: Request) -> dict:
    """The body as a plain object; anything else, or one over MAX_BODY, is `incomplete`."""
    raw = bytearray()
    async for chunk in request.stream():
        raw += chunk
        if len(raw) > MAX_BODY:
            raise Refusal("incomplete")
    try:
        body = json.loads(raw or b"{}")
    except (ValueError, RecursionError):
        body = None
    if not isinstance(body, dict):
        raise Refusal("incomplete")
    return body


def _live() -> live_run.Live:
    live = live_run.current()
    if live is None:   # the app is closing
        raise Refusal("failed")
    live.at_launch()   # again, if the cache could not be opened then
    return live


def _field(body: dict, name: str) -> str:
    value = body.get(name)
    if value is None:
        return ""
    if not isinstance(value, str) or len(value) > MAX_FIELD:
        raise Refusal("incomplete")
    return value


def _known(service) -> str:
    if service not in live_run.READERS:
        raise Refusal("not_connected")
    return service


@router.get("/status")
def status():
    return live_view.status(_live())


@router.post("/connect", status_code=202)
def connect(body: dict = Depends(_body)):
    service = _field(body, "service")
    if service not in live_run.READERS or body.get("consent") is not True:
        raise Refusal("incomplete")
    return _live().connect(service, _field(body, "client_id"), _field(body, "client_secret"))


@router.get("/connect/{attempt}")
def attempt_state(attempt: str):
    # A newer attempt took its place, or the app was opened again: it ended without saving anything.
    return _live().signins.attempt(attempt) or {"state": "cancelled", "expires_in": 0}


@router.post("/connect/{attempt}/cancel", status_code=202)
def cancel_attempt(attempt: str):
    _live().signins.cancel(attempt)
    return {}


@router.post("/connect/{attempt}/replace", status_code=202)
def replace_account(attempt: str):
    _live().signins.replace(attempt)
    return {}


@router.post("/stop", status_code=202)
def stop(body: dict = Depends(_body)):
    _live().stop(_field(body, "run"))
    return {}


@router.post("/{service}/pull", status_code=202)
def pull(service: str, body: dict = Depends(_body)):
    ticks = [body.get(name) for name in ("likes", "lists")]
    if any(tick not in (None, True, False) for tick in ticks):
        raise Refusal("nothing_chosen")
    return {"run": _live().pull(_known(service), *ticks)}


@router.post("/{service}/disconnect", status_code=202)
def disconnect(service: str):
    _live().disconnect(_known(service))
    return {}


@router.get("/lists")
def lists():
    return live_view.lists(_live())


@router.post("/answers")
def answer(body: dict = Depends(_body)):
    item, entity_id, decision, live = body.get("item"), _field(body, "entity_id"), _field(body, "decision"), _live()
    if type(item) is not int or item.bit_length() > 63 or decision not in DECISIONS:
        raise Refusal("incomplete")
    live.answer(item, entity_id, decision)
    return live_view.item(live, item)


def _number(text: str | None) -> int | None:
    return int(text) if text and text.isascii() and text.isdigit() and len(text) < 16 else None


@router.get("/items")
def items(request: Request):
    asked = request.query_params
    number, service = _number(asked.get("list")), asked.get("service", "")
    if (number is None) == (service not in SERVICES):
        raise Refusal("list_gone")
    chosen = asked.get("filter", "total")
    return live_view.items(_live(), number, service, chosen if chosen in live_view.FILTERS else "total", asked.get("q", "")[:200],
                           _number(asked.get("offset")) or 0, asked.get("other") == "1")
