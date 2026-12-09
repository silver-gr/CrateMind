"""«Αυτόματο set»: the planner's read-only plan, and the one write that saves an accepted plan as a NEW set.

Nothing here edits an existing set: `create` makes a new `sets` row with its `set_tracks` and an audit row.
"""
from __future__ import annotations

from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlmodel import Session, select

from ..db import get_session
from ..models import DJSet, SetTrack, Track
from ..services import audit, set_planner

router = APIRouter(tags=["sets"])


class PlanRequest(BaseModel):
    start_track_id: int
    end_track_id: Optional[int] = None
    minutes: Optional[int] = None
    track_count: Optional[int] = None
    arc: Literal["journey", "steady", "rising", "peak_first"] = "journey"
    bpm_drift: Optional[float] = Field(4.0, gt=0, le=40)  # null: no corridor
    exclude_played_days: Optional[int] = Field(None, ge=1, le=3650)
    exclude_in_sets: bool = False
    approved_only: bool = False
    energy_rated_only: bool = False
    # The planner reads DJ energy bands: therapy has no such scale.
    profile: Literal["dj", "therapy"] = "dj"


@router.post("/set-plan")
def plan_set(req: PlanRequest, session: Session = Depends(get_session)):
    """A planned set from a start track: rows in order with each transition's reasons. Writes nothing."""
    if req.profile != "dj":
        raise HTTPException(422, "Το αυτόματο set υπάρχει μόνο στο προφίλ DJ.")
    opts = set_planner.PlanOptions(**req.model_dump(exclude={"profile"}))
    try:
        return set_planner.plan(session, opts)
    except set_planner.PlanError as error:
        raise HTTPException(422, str(error)) from None


class PlanCreate(BaseModel):
    title: str
    track_ids: list[int] = Field(min_length=1, max_length=set_planner.MAX_TRACKS)
    target_duration: Optional[int] = Field(None, ge=1)  # minutes: a plan may end past the asked length
    arc: Optional[Literal["journey", "steady", "rising", "peak_first"]] = None


@router.post("/set-plan/create")
def create_from_plan(req: PlanCreate, session: Session = Depends(get_session)):
    """Save an accepted plan as a new set, in the plan's order, in one transaction."""
    title = req.title.strip()
    if not title:
        raise HTTPException(400, "Το όνομα του set δεν μπορεί να είναι κενό")
    if len(set(req.track_ids)) != len(req.track_ids):
        raise HTTPException(422, "Το σχέδιο έχει το ίδιο track δύο φορές.")
    try:
        session.connection().exec_driver_sql("BEGIN IMMEDIATE")
        found = set(session.exec(select(Track.id).where(Track.id.in_(req.track_ids))).all())
        if found != set(req.track_ids):
            raise HTTPException(404, "Κάποιο track του σχεδίου δεν υπάρχει πια. Φτιάξε ξανά το σχέδιο.")
        dj_set = DJSet(title=title, target_duration=req.target_duration, target_energy_arc=req.arc)
        session.add(dj_set)
        session.flush()
        session.add_all([SetTrack(set_id=dj_set.id, position=i, track_id=t) for i, t in enumerate(req.track_ids)])
        audit.log(session, "set.create_from_plan", "set", dj_set.id,
                  after={"title": title, "track_ids": req.track_ids, "arc": req.arc}, commit=False)
        session.commit()
    except BaseException:
        session.rollback()
        raise
    session.refresh(dj_set)
    return dj_set.model_dump(mode="json")
