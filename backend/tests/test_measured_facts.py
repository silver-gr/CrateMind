"""Measured facts of the taste profile (stage 2): hand-built rows in the hermetic fixture, never personal data."""
from __future__ import annotations

from sqlmodel import Session

from app.models import Track, TrackBeatgrid
from app.services import beatgrid_detect


def _tracks(session: Session, *names: str) -> list[int]:
    tracks = [Track(absolute_path=f"/x/{name}.mp3", file_name=f"{name}.mp3", duration=400.0) for name in names]
    for track in tracks:
        session.add(track)
    session.commit()
    return [track.id for track in tracks]


def test_grid_measured_route_tells_never_measured_from_no_grid(client):
    from app.db import get_engine

    with Session(get_engine(), expire_on_commit=False) as session:
        grid, no_grid, djay_only, new = _tracks(session, "grid", "no-grid", "djay-only", "new")
        session.add(TrackBeatgrid(track_id=grid, source=beatgrid_detect.SOURCE, bpm=145.0, straight=True, anchor_s=0.2,
                                  confidence=0.95, source_version=beatgrid_detect.VERSION))
        # The analysis ran and could make no grid: a row without an anchor, confidence 0.
        session.add(TrackBeatgrid(track_id=no_grid, source=beatgrid_detect.SOURCE, straight=True, confidence=0.0,
                                  source_version=beatgrid_detect.VERSION))
        session.add(TrackBeatgrid(track_id=djay_only, source="djay", source_uuid="u", bpm=145.0, straight=True, anchor_s=0.2))
        session.commit()

    def measured(track_id: int):
        return client.get(f"/api/tracks/{track_id}/grid-measured").json()

    assert measured(grid) == {"measured": True}
    assert measured(no_grid) == {"measured": True}
    assert measured(djay_only) == {"measured": False}
    assert measured(new) == {"measured": False}
    assert client.get("/api/tracks/999999/grid-measured").status_code == 404
