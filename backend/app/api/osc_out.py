"""«Έξοδος OSC» (services/osc_out.py): the page, only while its switch is on, posts both decks' state once a second;
the backend sends it as OSC over UDP to 127.0.0.1 and to no other address. No session, no settings, no catalog, no
file. The body is validated here (strict, no extras, no NaN or Infinity) so a bad number is a clean 422."""
from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Body, HTTPException
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from ..services import osc_out

router = APIRouter(prefix="/osc-out", tags=["export"])

BAD_REQUEST = "Το αίτημα OSC δεν έχει τη σωστή μορφή."
_SHAPE = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False)


class OscDeck(BaseModel):
    model_config = _SHAPE
    title: str = Field(max_length=osc_out.TEXT_MAX)
    artist: str = Field(max_length=osc_out.TEXT_MAX)
    playing: bool
    bpm: float = Field(ge=0, le=osc_out.BPM_MAX)
    key: str = Field(max_length=osc_out.KEY_MAX)
    position: float = Field(ge=0, le=osc_out.SECONDS_MAX)
    duration: float = Field(ge=0, le=osc_out.SECONDS_MAX)
    beat: float = Field(ge=-1, le=4)
    section: Literal["", "intro", "buildup", "main", "drop", "break", "outro"]
    gain: float = Field(ge=0, le=1)
    loop: bool


class OscDecks(BaseModel):
    model_config = _SHAPE
    A: OscDeck | None
    B: OscDeck | None


class OscRequest(BaseModel):
    model_config = _SHAPE
    port: int = Field(ge=osc_out.PORT_MIN, le=osc_out.PORT_MAX)
    decks: OscDecks


@router.post("")
def send_osc(body: Any = Body(...)):
    try:
        request = OscRequest.model_validate(body)
    except ValidationError:
        raise HTTPException(422, BAD_REQUEST) from None
    decks = request.decks
    return {"sent": osc_out.send(request.port, {"a": decks.A and decks.A.model_dump(),
                                                "b": decks.B and decks.B.model_dump()})}
