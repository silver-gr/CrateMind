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


def _own(track_id: int, bar: float | None, **extra) -> TrackBeatgrid:
    values = dict(track_id=track_id, source=beatgrid_detect.SOURCE, bpm=145.0, straight=True, anchor_s=0.2,
                  confidence=0.95, downbeat_confidence=bar, source_version=beatgrid_detect.VERSION)
    return TrackBeatgrid(**{**values, **extra})


def _djay(track_id: int, **extra) -> TrackBeatgrid:
    import numpy as np

    values = dict(track_id=track_id, source="djay", source_uuid="u", bpm=145.0, straight=False, anchor_s=0.2,
                  first_downbeat_index=0, beats=np.asarray([0.2, 0.6, 1.0, 1.4], dtype="<f4").tobytes())
    return TrackBeatgrid(**{**values, **extra})


# name -> (rows for the track, a user downbeat?, in the queue?)
_CASES = {
    "guess":            (lambda t: [_own(t, 0.3)], False, True),
    "sure":             (lambda t: [_own(t, 0.6)], False, False),
    "unscored":         (lambda t: [_own(t, None)], False, False),          # measured before the score: unknown, not queued
    "at-the-line":      (lambda t: [_own(t, 0.5)], False, False),
    "just-under":       (lambda t: [_own(t, 0.4999)], False, True),
    "user-downbeat":    (lambda t: [_own(t, 0.3)], True, False),
    "weak-grid":        (lambda t: [_own(t, 0.3, confidence=0.7)], False, False),   # not served: under MIN_CONFIDENCE
    "no-grid":          (lambda t: [_own(t, None, bpm=None, anchor_s=None, confidence=0.0)], False, False),
    "old-vs-flexible":  (lambda t: [_own(t, 0.3, source_version=1), _djay(t)], False, False),   # djay's list is served
    "old-vs-straight":  (lambda t: [_own(t, 0.3, source_version=1), _djay(t, straight=True, beats=None)], False, True),
    "old-vs-edited":    (lambda t: [_own(t, 0.3, source_version=1), _djay(t, edited=True)], False, True),
    "old-no-version":   (lambda t: [_own(t, 0.3, source_version=None), _djay(t)], False, False),
    "new-vs-flexible":  (lambda t: [_own(t, 0.3), _djay(t)], False, True),
    "djay-only":        (lambda t: [_djay(t)], False, False),
    "bare":             (lambda t: [], False, False),
}


def _seed_cases(session: Session) -> dict[str, int]:
    from app.models import TrackDownbeat

    ids = dict(zip(_CASES, _tracks(session, *_CASES), strict=True))
    for name, (rows, downbeat, _queued) in _CASES.items():
        for row in rows(ids[name]):
            session.add(row)
        if downbeat:
            session.add(TrackDownbeat(track_id=ids[name], downbeat_s=1.0))
    session.commit()
    return ids


def _found(client, q: str) -> set[int]:
    return {row["id"] for row in client.get("/api/tracks/search", params={"q": q, "limit": 500}).json()}


def test_needs_downbeat_is_the_served_grid_guessing_its_bar_line(client):
    from app.db import get_engine

    with Session(get_engine(), expire_on_commit=False) as session:
        ids = _seed_cases(session)
    queued = {ids[name] for name, (_rows, _downbeat, queued) in _CASES.items() if queued}
    assert len(queued) == 5
    assert _found(client, "needs_downbeat") == queued
    assert client.get("/api/tracks/count", params={"q": "needs_downbeat"}).json()["count"] == len(queued)

    # The token agrees, track by track, with what the routes serve: the «Mix» row's «Χρειάζεται downbeat».
    for name, track_id in ids.items():
        grid = client.get(f"/api/tracks/{track_id}/beatgrid")
        dto = grid.json() if grid.status_code == 200 else None
        downbeat = client.get(f"/api/tracks/{track_id}/downbeat").json()["downbeat_s"]
        guessed = (dto is not None and dto["source"] == beatgrid_detect.SOURCE and (dto["bpm"] or 0) > 0
                   and dto["downbeat_confidence"] is not None
                   and dto["downbeat_confidence"] < beatgrid_detect.BAR_LINE_SURE and downbeat is None)
        assert guessed == (track_id in queued), name


def test_not_needs_downbeat_keeps_every_other_track(client):
    from app.db import get_engine

    with Session(get_engine(), expire_on_commit=False) as session:
        ids = _seed_cases(session)
    queued = _found(client, "needs_downbeat")
    rest = _found(client, "-needs_downbeat")
    assert queued and rest and not (queued & rest)
    assert queued | rest == set(ids.values())
