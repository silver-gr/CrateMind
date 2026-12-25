"""Track listing, detail, and DJ-profile editing."""
from __future__ import annotations

import json
import logging
import math
import sys
import threading
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, model_validator
from sqlmodel import Session, select

from ..config import get_settings
from ..db import get_engine, get_session, reindex_track
from ..models import (
    PlayEvent,
    SoundCloudTrack,
    Tag,
    Track,
    TrackBeatgrid,
    TrackCue,
    TrackDJProfile,
    TrackDownbeat,
    TrackSound,
    TrackSoundCloudMatch,
    TrackStructure,
    TrackTag,
)
from ..schemas import BatchProfileUpdate, CueCreate, CueResponse, CueUpdate, DownbeatSet, PlayLog, ProfileUpdate
from ..services import audit, beatgrid_detect, search, soundcloud, streaming, taste_profile
from ..services.artist_intelligence import confirmed_substyles
from ..services.bpm_consensus import _refresh_consensus
from ..services.musical_key import to_camelot
from ..services.recommender import effective_key
from ..services.sql_ids import ids_in
from ..services.tempo import effective_bpm

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/tracks", tags=["tracks"])


def _track_payload(session: Session, track: Track) -> dict:
    prof = session.get(TrackDJProfile, track.id)
    artist_substyle = (confirmed_substyles(session, [track.artist_normalized]).get(track.artist_normalized)
                       if track.artist_normalized else None)
    tag_rows = session.exec(
        select(Tag).join(TrackTag, TrackTag.tag_id == Tag.id).where(
            TrackTag.track_id == track.id
        )
    ).all()
    payload = {
        "track": {
            **track.model_dump(mode="json"),
            "artist_substyle": artist_substyle,
        },
        "profile": prof.model_dump(mode="json") if prof else None,
        "tags": [t.model_dump(mode="json") for t in tag_rows],
    }
    from ..services.canonical_library import overlay
    payload["track"] = overlay([payload["track"]], session)[0]
    payload.update(soundcloud.track_detail(session, track.id))
    return payload


def _list_payload(session: Session, tracks: list[Track]) -> list[dict]:
    """Serialize a track list, merging in a small DJ-profile summary per row.

    One bulk lookup (no N+1). Profiles are created lazily, so most untagged
    tracks have NO profile row → the summary keys are emitted as null. Purely
    additive and read-only; it never writes or mutates anything.
    """
    ids = [t.id for t in tracks]
    normalized_names = sorted({t.artist_normalized for t in tracks if t.artist_normalized})
    prof_map: dict[int, TrackDJProfile] = {}
    artist_substyles: dict[str, str] = {}
    soundcloud_map: dict[int, tuple[int | None, int | None]] = {}
    if ids:  # guard against an empty IN ()
        rows = session.exec(
            select(TrackDJProfile).where(ids_in(TrackDJProfile.track_id, ids))
        ).all()
        prof_map = {p.track_id: p for p in rows}
        soundcloud_rows = session.exec(
            select(
                TrackSoundCloudMatch.track_id,
                SoundCloudTrack.playback_count,
                SoundCloudTrack.likes_count,
            )
            .join(
                SoundCloudTrack,
                SoundCloudTrack.soundcloud_track_id
                == TrackSoundCloudMatch.soundcloud_track_id,
            )
            .where(ids_in(TrackSoundCloudMatch.track_id, ids))
        ).all()
        soundcloud_map = {
            track_id: (playback_count, likes_count)
            for track_id, playback_count, likes_count in soundcloud_rows
        }
    if normalized_names:
        artist_substyles = confirmed_substyles(session, normalized_names)
    out: list[dict] = []
    for t in tracks:
        row = t.model_dump(mode="json")
        p = prof_map.get(t.id)
        row["personal_status"] = p.personal_status if p else None
        row["energy"] = p.energy if p else None
        row["valence"] = p.valence if p else None
        row["darkness"] = p.darkness if p else None
        row["melody"] = p.melody if p else None
        row["weirdness"] = p.weirdness if p else None
        row["set_role"] = p.set_role if p else None
        row["psy_substyle"] = p.psy_substyle if p else None
        soundcloud_counts = soundcloud_map.get(t.id)
        row["soundcloud_playback_count"] = soundcloud_counts[0] if soundcloud_counts else None
        row["soundcloud_likes_count"] = soundcloud_counts[1] if soundcloud_counts else None
        # A confirmed artist genre, shown for a track with no substyle of its own.
        row["artist_substyle"] = artist_substyles.get(t.artist_normalized or "")
        out.append(row)
    from ..services.canonical_library import overlay
    return overlay(out, session)


# The blank list (no query, from the top) as rendered bytes, with the stamp it was built under. The Library asks for it
# on every visit, and building it costs seconds of Python on a few thousand tracks, during which every other request
# crawls; while nothing was written to the catalog or the identity library the same bytes are the answer.
_BLANK_LOCK = threading.Lock()
_blank_list: tuple[tuple, bytes] | None = None


def _blank_list_body(session: Session, limit: int, build) -> bytes | None:
    """The stored blank list for `limit`, built now if a write came since; None when that cannot be told."""
    global _blank_list
    from ..services.canonical_library import catalog_session_matches
    from ..services.library_stamp import library_stamp

    # A session on another database (a test's own engine) is not what the stamp watches.
    stamp = library_stamp() if catalog_session_matches(session) else None
    if stamp is None:
        return None
    key = (stamp, limit)
    # One build at a time: a second caller waits and takes the first one's bytes. The stamp is read before the build,
    # so a write that lands during it leaves bytes filed under the older stamp, and the next call builds again.
    with _BLANK_LOCK:
        if _blank_list is not None and _blank_list[0] == key:
            return _blank_list[1]
        body = JSONResponse(build()).body
        _blank_list = (key, body)
        return body


# The most rows one list request may ask for by number. The Library asks for exactly this many and says so when the
# library holds more (frontend/src/lib/libraryLimit.ts LIBRARY_LIST_CAP, compared by tests/libraryLimit.test.ts). Measured on
# made-up libraries (scripts/synthetic_library.py): a build costs about 0.2 ms and 3 KB a row, so 20,000 rows are about 4 s
# and 59 MB, and 60,000 were 15 to 57 s, 177 MB and 1.4 GB of this process's memory.
LIST_LIMIT_MAX = 20000


@router.get("")
def list_tracks(
    q: str | None = None,
    limit: int = Query(200, le=LIST_LIMIT_MAX),
    offset: int = 0,
    after: int | None = None,
    session: Session = Depends(get_session),
):
    """Tracks in search.QUEUE_ORDER, or in the order of the query's `sort:`
    tokens; a `limit:N` token caps the whole result, across pages. `limit <= 0`
    is unbounded; `after` is a keyset cursor (a track id) that pages without
    skipping when tagging shrinks the queue."""
    cursor = None
    if after is not None:
        anchor = session.get(Track, after)
        if anchor is None:
            raise HTTPException(404, "Το σημείο συνέχειας δεν βρέθηκε. Φόρτωσε ξανά την ουρά.")
        cursor = (anchor.artist or "", anchor.title or "", anchor.id)
    if q:
        tracks = search.search(session, q, limit=limit, offset=offset, after=cursor)
    else:
        def blank() -> list[Track]:
            stmt = select(Track).order_by(*search.QUEUE_ORDER).offset(offset)
            if cursor is not None:
                stmt = stmt.where(search.after_position(cursor))
            if limit > 0:
                stmt = stmt.limit(limit)
            return list(session.exec(stmt).all())

        if offset == 0 and cursor is None:
            body = _blank_list_body(session, limit, lambda: _list_payload(session, blank()))
            if body is not None:
                return Response(body, media_type="application/json")
        tracks = blank()
    # The rows are JSON values already (model_dump(mode="json") plus the overlay's plain fields), so FastAPI's second
    # pass through jsonable_encoder (about 0.3 s on 4,700 rows) is skipped; JSONResponse renders them the same way.
    return JSONResponse(_list_payload(session, tracks))


FIRST_LIST_THREAD = "first-list"


def build_first_list() -> None:
    """The Library's own request, made once by the desktop start (app_factory.lifespan) before the page asks: the first build
    after a start costs seconds, and until 2026-12-25 the page waited for all of them. It is the route itself, so it can
    only leave the answer the route would have given, under the same stamp and the same lock: a request that comes during
    the build waits for the rest of it and takes its bytes; after a write in between it builds again. Reads only. Its
    seconds go to the log, beside the start's other phases."""
    begun = time.perf_counter()
    try:
        with Session(get_engine(), expire_on_commit=False) as session:
            list_tracks(q=None, limit=LIST_LIMIT_MAX, offset=0, after=None, session=session)
        print(f"CrateMind backend phase: first_list={time.perf_counter() - begun:.2f}s", file=sys.stderr, flush=True)
    except Exception:  # noqa: BLE001 - the page's own request builds the list and tells what is wrong
        logger.exception("first_list_failed")


@router.get("/search")
def search_tracks(
    q: str = "",
    limit: int = Query(200, le=10000),
    offset: int = 0,
    session: Session = Depends(get_session),
):
    tracks = search.search(session, q, limit=limit, offset=offset)
    return _list_payload(session, tracks)


@router.get("/count")
def count_tracks(q: str = "", within: str = "", session: Session = Depends(get_session)):
    """`within`: count only among the tracks that search selects (blank: the whole library)."""
    return {"count": search.count(session, q, within)}


@router.get("/folders")
def list_folders(session: Session = Depends(get_session)):
    """Distinct parent folders with track counts; "/" separators on every OS.

    Grouped by the same fold the `folder:` token uses, so `C:\\` and `c:\\`
    are one entry (first spelling seen). A count matches `folder:"<path>/"`,
    a folded substring match, so it includes the tracks in subfolders."""
    from ..services.text_fold import fold_text

    groups: dict[str, list] = {}
    for path in session.exec(select(Track.absolute_path).order_by(Track.id)).all():
        parent = path.replace("\\", "/").rsplit("/", 1)[0]
        groups.setdefault(fold_text(parent), [parent, 0])[1] += 1
    totals = dict.fromkeys(groups, 0)
    for key, (_parent, count) in groups.items():
        text = key + "/"  # every listed folder that occurs in it, starting at a segment edge
        starts = [i for i in range(len(text)) if i == 0 or "/" in (text[i], text[i - 1])]
        hits = {text[i:j] for i in starts for j in range(i + 1, len(text)) if text[j] == "/"}
        for hit in hits & totals.keys():
            totals[hit] += count
    rows = sorted((path, totals[key]) for key, (path, _count) in groups.items())
    return [{"path": path, "count": count} for path, count in rows]


@router.get("/key-stats")
def key_stats(q: str = "", session: Session = Depends(get_session)):
    """`q`: the statistics of only the tracks that search selects (blank: every track row)."""
    from ..services.musical_key import key_stats as summarize_keys

    return summarize_keys(session, q)


@router.get("/collection-gaps")
def collection_gaps(q: str = "", session: Session = Depends(get_session)):
    """«Κενά συλλογής»: the playable tracks (of the search `q`, blank: all) by key x tempo band and energy band x
    sub-genre, the gaps between them, and the forgotten and most played tracks. Read-only."""
    from ..services.collection_gaps import collection_gaps as report

    return report(session, q)


@router.get("/structures")
def get_structures(ids: str = Query(max_length=4000), drops: Literal["learned"] | None = None,
                   session: Session = Depends(get_session)):
    """The sections of several tracks at once (`ids`: up to 300, comma-separated), for a list's mini
    maps. Tracks without a structure are left out. `drops=learned` serves the learned drop names and the owner's
    answers (services/drop_learning.py); without it the response is what it always was."""
    try:
        track_ids = [int(part) for part in ids.split(",") if part.strip()]
    except ValueError:
        raise HTTPException(422, "ids must be integers") from None
    if len(track_ids) > 300:
        raise HTTPException(422, "at most 300 ids")
    rows = session.exec(select(TrackStructure).where(
        ids_in(TrackStructure.track_id, track_ids), TrackStructure.data.is_not(None))).all()
    if drops == "learned":
        from ..services import drop_learning

        parsed = {row.track_id: (json.loads(row.data), row.entrances) for row in rows}
        drop_learning.apply(session, parsed)
        return {str(row.track_id): {"quality": row.quality, "sections": parsed[row.track_id][0]["sections"]}
                for row in rows}
    return {str(row.track_id): {"quality": row.quality, "sections": json.loads(row.data)["sections"]} for row in rows}


@router.get("/waveform-strips")
def get_waveform_strips(ids: str = Query(max_length=4000), session: Session = Depends(get_session)):
    """The list's mini waveforms («Κυματομορφή») of several tracks at once (`ids`: up to 300, comma-separated), read
    from each track's strip file, which the analysis makes, else from its stored detail waveform
    (services/waveform_strip.py): the route decodes nothing. A known track with neither answers null; an unknown id is
    left out."""
    from ..services import waveform_strip

    try:
        track_ids = list(dict.fromkeys(int(part) for part in ids.split(",") if part.strip()))
    except ValueError:
        raise HTTPException(422, "Τα ids πρέπει να είναι ακέραιοι.") from None
    if len(track_ids) > waveform_strip.MAX_IDS:
        raise HTTPException(422, f"Το πολύ {waveform_strip.MAX_IDS} κομμάτια ανά αίτημα.")
    rows = session.exec(select(Track.id, Track.absolute_path).where(ids_in(Track.id, track_ids))).all()
    return {str(track_id): waveform_strip.strip_for(track_id, path) for track_id, path in rows}


@router.get("/{track_id}")
def get_track(track_id: int, session: Session = Depends(get_session)):
    track = session.get(Track, track_id)
    if track is None:
        raise HTTPException(404, "track not found")
    return _track_payload(session, track)


# Browser/ffprobe metadata and rounded millisecond capture can differ slightly.
# Accept at most 100ms beyond a known duration; never clamp a saved bookmark.
CUE_DURATION_TOLERANCE_MS = 100


def _cue_track(session: Session, track_id: int) -> Track:
    track = session.get(Track, track_id)
    if track is None:
        raise HTTPException(404, "track not found")
    return track


def _track_cue(session: Session, track_id: int, cue_id: int) -> TrackCue:
    cue = session.exec(
        select(TrackCue).where(TrackCue.track_id == track_id, TrackCue.id == cue_id)
    ).first()
    if cue is None:
        raise HTTPException(404, "cue not found")
    return cue


def _validate_cue_position(track: Track, position_ms: int) -> None:
    duration = track.duration
    if duration is not None and math.isfinite(duration) and duration > 0:
        if position_ms > duration * 1000 + CUE_DURATION_TOLERANCE_MS:
            raise HTTPException(422, "cue position exceeds track duration (100ms tolerance)")


@router.get("/{track_id}/cues", response_model=list[CueResponse])
def list_cues(track_id: int, session: Session = Depends(get_session)):
    _cue_track(session, track_id)
    return session.exec(
        select(TrackCue).where(TrackCue.track_id == track_id)
        .order_by(TrackCue.position_ms, TrackCue.id)
    ).all()


@router.post("/{track_id}/cues", response_model=CueResponse, status_code=201)
def create_cue(track_id: int, req: CueCreate, session: Session = Depends(get_session)):
    track = _cue_track(session, track_id)
    _validate_cue_position(track, req.position_ms)
    now = datetime.now(UTC)
    cue = TrackCue(track_id=track_id, **req.model_dump(), created_at=now, updated_at=now)
    session.add(cue)
    session.commit()
    session.refresh(cue)
    return cue


@router.patch("/{track_id}/cues/{cue_id}", response_model=CueResponse)
def update_cue(
    track_id: int, cue_id: int, req: CueUpdate, session: Session = Depends(get_session),
):
    track = _cue_track(session, track_id)
    cue = _track_cue(session, track_id, cue_id)
    changes = req.model_dump(exclude_unset=True)
    if "position_ms" in changes:
        _validate_cue_position(track, changes["position_ms"])
    if changes:
        for field, value in changes.items():
            setattr(cue, field, value)
        cue.updated_at = datetime.now(UTC)
        session.add(cue)
        session.commit()
        session.refresh(cue)
    return cue


@router.delete("/{track_id}/cues/{cue_id}", status_code=204)
def delete_cue(track_id: int, cue_id: int, session: Session = Depends(get_session)):
    _cue_track(session, track_id)
    cue = _track_cue(session, track_id, cue_id)
    session.delete(cue)
    session.commit()
    return Response(status_code=204)


@router.get("/{track_id}/downbeat")
def get_downbeat(track_id: int, session: Session = Depends(get_session)):
    _cue_track(session, track_id)
    row = session.exec(select(TrackDownbeat).where(TrackDownbeat.track_id == track_id)).first()
    return {"downbeat_s": row.downbeat_s if row else None}


@router.post("/{track_id}/downbeat")
def set_downbeat(track_id: int, req: DownbeatSet, session: Session = Depends(get_session)):
    track = _cue_track(session, track_id)
    value = req.downbeat_s
    if not math.isfinite(value) or value < 0:
        raise HTTPException(422, "downbeat must be a finite time >= 0")
    if track.duration is not None and math.isfinite(track.duration) and track.duration > 0 and value > track.duration:
        raise HTTPException(422, "downbeat exceeds track duration")
    row = session.exec(select(TrackDownbeat).where(TrackDownbeat.track_id == track_id)).first()
    if row is None:
        row = TrackDownbeat(track_id=track_id, downbeat_s=value)
    row.downbeat_s = value
    row.updated_at = datetime.now(UTC)
    session.add(row)
    session.commit()
    return {"downbeat_s": value}


@router.delete("/{track_id}/downbeat", status_code=204)
def delete_downbeat(track_id: int, session: Session = Depends(get_session)):
    _cue_track(session, track_id)
    row = session.exec(select(TrackDownbeat).where(TrackDownbeat.track_id == track_id)).first()
    if row is not None:
        session.delete(row)
        session.commit()
    return Response(status_code=204)


MANUAL_BPM_SOURCE = "manual:octave"
TYPED_BPM_SOURCE = "manual:typed"
MANUAL_BPM_BOUNDS = (30.0, 400.0)


@router.get("/{track_id}/structure")
def get_structure(track_id: int, drops: Literal["learned"] | None = None, session: Session = Depends(get_session)):
    """The track's sections and phrase lines (services/track_structure.py); 404 when it has none. `drops=learned`
    serves the learned drop names and the owner's answers (services/drop_learning.py)."""
    _cue_track(session, track_id)
    row = session.exec(select(TrackStructure).where(TrackStructure.track_id == track_id)).first()
    if row is None or row.data is None:
        raise HTTPException(404, "structure not found")
    data = json.loads(row.data)
    if drops == "learned":
        from ..services import drop_learning

        drop_learning.apply(session, {track_id: (data, row.entrances)})
    return {"track_id": track_id, "version": row.version, "quality": row.quality, **data}


@router.get("/{track_id}/grid-measured")
def get_grid_measured(track_id: int, session: Session = Depends(get_session)):
    """Whether the analysis has measured this track's own beat grid: it has a CrateMind grid row, with a grid in it or
    without (a row with no anchor records that none could be made). The grid and structure routes answer 404 both for a
    track never measured and for one measured without a result; «Μετρημένα» needs to tell the two apart."""
    _cue_track(session, track_id)
    row = session.exec(select(TrackBeatgrid.id).where(
        TrackBeatgrid.track_id == track_id, TrackBeatgrid.source == beatgrid_detect.SOURCE)).first()
    return {"measured": row is not None}


@router.get("/{track_id}/similar")
def get_similar(track_id: int, limit: int = Query(12, ge=1, le=50), session: Session = Depends(get_session)):
    """«Παρόμοιος ήχος»: the present tracks whose sound (timbre and groove) is nearest to this one's, nearest first
    (services/sound_similarity.py). Read-only. `measured` is false while the track has no sound vector to compare;
    `unmeasurable` is true when the analysis measured it and found nothing to measure (silence, under 8 s), which no
    further run changes; `missing` is true when the track's file is missing (the analysis never reads it, so a run
    cannot help); `library_measured` counts the tracks that can be compared."""
    from ..services import sound_features, sound_similarity
    from ..services.recommender import artist_genre, shown_key, track_style

    seed = _cue_track(session, track_id)
    space = sound_similarity.space(session)          # one snapshot for the list and the count
    found = sound_similarity.neighbours(session, track_id, limit=limit, sp=space)
    unmeasurable = found is None and session.exec(select(TrackSound.id).where(
        TrackSound.track_id == track_id, TrackSound.method == sound_features.METHOD,
        TrackSound.vector.is_(None))).first() is not None
    items = []
    for near in found or []:
        track = session.get(Track, near["track_id"])
        if track is None:
            continue
        prof = session.get(TrackDJProfile, track.id)
        items.append({
            **near,
            "artist": track.artist,
            "title": track.title,
            "file_name": track.file_name,
            "bpm": effective_bpm(track),
            "key": effective_key(track),
            "key_uncertain": shown_key(track).uncertain,
            "style": track_style(track, prof, artist_genre(session, track)),
            "personal_status": prof.personal_status if prof else "unknown",
        })
    from ..services.canonical_library import overlay
    overlay(items, session)
    return {"track_id": track_id, "measured": found is not None, "unmeasurable": unmeasurable,
            "missing": bool(seed.missing), "library_measured": 0 if space is None else len(space.ids), "items": items}


@router.get("/{track_id}/similar-order")
def get_similar_order(track_id: int, session: Session = Depends(get_session)):
    """The Library's «Ταξινόμηση κατά ήχο»: every comparable present track id, nearest first. Read-only; the flags are /similar's."""
    from ..services import sound_features, sound_similarity

    seed = _cue_track(session, track_id)            # 404 for an unknown id
    space = sound_similarity.space(session)
    ids = sound_similarity.order(space, track_id)
    unmeasurable = ids is None and session.exec(select(TrackSound.id).where(
        TrackSound.track_id == track_id, TrackSound.method == sound_features.METHOD,
        TrackSound.vector.is_(None))).first() is not None
    return {"track_id": track_id, "measured": ids is not None, "unmeasurable": unmeasurable, "missing": bool(seed.missing),
            "library_measured": 0 if space is None else len(space.ids), "ids": ids or []}


@router.get("/{track_id}/rating-hints")
def get_rating_hints(track_id: int, session: Session = Depends(get_session)):
    """«Προτάσεις από τον ήχο»: for each rating kind that is on (services/rating_hints.py KINDS) and still empty on this
    track, the band its nearest rated tracks (by BPM and sound, the artist's own first) suggest, with the share of their
    weight behind it. Read-only: a suggestion becomes a rating only when the DJ presses it."""
    from ..services import rating_hints

    _cue_track(session, track_id)
    return {"track_id": track_id, "hints": rating_hints.hints_for(session, track_id),
            "kinds": [k for k, cfg in rating_hints.KINDS.items() if cfg["on"]]}


class BpmOctave(BaseModel):
    """One of the two: `factor` (×½ / ×2 of the BPM in force) or `value` (a BPM typed by hand)."""
    factor: Literal[0.5, 2] | None = None
    value: float | None = None

    @model_validator(mode="after")
    def _one_of(self):
        if (self.factor is None) == (self.value is None):
            raise ValueError("Δώσε ή factor ή value")
        return self


def _bpm_state(track: Track) -> dict:
    return {"bpm_consensus": track.bpm_consensus, "bpm_consensus_sources": track.bpm_consensus_sources}


def _bpm_payload(track: Track) -> dict:
    return {"track_id": track.id, **_bpm_state(track), "effective_bpm": effective_bpm(track)}


def _bpm_track(session: Session, track_id: int) -> Track:
    track = session.get(Track, track_id)
    if track is None:
        raise HTTPException(404, "Το κομμάτι δεν βρέθηκε")
    return track


@router.post("/{track_id}/bpm")
def set_bpm_octave(track_id: int, req: BpmOctave, session: Session = Depends(get_session)):
    """A BPM set by hand: an octave fix (×½ / ×2) or a typed value. Writes only the consensus columns, never tags or
    audio. Unrounded, so ×½ then ×2 restores the exact value. A typed BPM needs no BPM to start from, and like every
    `manual:` source it outranks the tag, the grid and the analysis (`services/tempo.py`)."""
    track = _bpm_track(session, track_id)
    if req.value is not None:
        result = req.value
    else:
        base = effective_bpm(track)
        if base is None:
            raise HTTPException(422, "Δεν υπάρχει BPM για αλλαγή")
        result = base * req.factor
    if not (math.isfinite(result) and MANUAL_BPM_BOUNDS[0] <= result <= MANUAL_BPM_BOUNDS[1]):
        raise HTTPException(422, "Το BPM βγαίνει εκτός ορίων")
    before = _bpm_state(track)
    track.bpm_consensus = result
    track.bpm_consensus_sources = TYPED_BPM_SOURCE if req.value is not None else MANUAL_BPM_SOURCE
    track.bpm_needs_review = False
    session.add(track)
    audit.log(session, "bpm_manual_update", "track", track_id, before, _bpm_state(track), commit=False)
    session.commit()
    return _bpm_payload(track)


@router.delete("/{track_id}/bpm")
def reset_bpm(track_id: int, session: Session = Depends(get_session)):
    """Drop a manual value and recompute the automatic consensus; a no-op otherwise."""
    track = _bpm_track(session, track_id)
    if track.bpm_consensus_sources and track.bpm_consensus_sources.startswith("manual:"):
        before = _bpm_state(track)
        track.bpm_consensus = track.bpm_consensus_sources = None
        _refresh_consensus(track, get_settings().bpm_disagreement_percent)
        session.add(track)
        audit.log(session, "bpm_manual_update", "track", track_id, before, _bpm_state(track), commit=False)
        session.commit()
    return _bpm_payload(track)


class KeyByHand(BaseModel):
    """A key picked by hand, in any notation `to_camelot` reads ("8A", "Am", "A minor", "1m")."""
    value: str


def _key_payload(track: Track) -> dict:
    return {"track_id": track.id, "key_manual": track.key_manual, "effective_key": effective_key(track)}


@router.post("/{track_id}/key")
def set_key(track_id: int, req: KeyByHand, session: Session = Depends(get_session)):
    """A key picked by hand: stored as its Camelot code in `tracks.key_manual` and nowhere else, never in tags or
    audio. It is shown before the key tag and the three analyses (`musical_key.resolve_key`), with no uncertain mark."""
    track = _bpm_track(session, track_id)
    code = to_camelot(req.value)
    if code is None:
        raise HTTPException(422, "Αυτό δεν είναι key")
    if track.key_manual != code:
        before = {"key_manual": track.key_manual}
        track.key_manual = code
        session.add(track)
        audit.log(session, "key_manual_update", "track", track_id, before, {"key_manual": code}, commit=False)
        session.commit()
    return _key_payload(track)


@router.delete("/{track_id}/key")
def reset_key(track_id: int, session: Session = Depends(get_session)):
    """Drop a key picked by hand, so the automatic rule decides again; a no-op otherwise. Nothing is analysed again."""
    track = _bpm_track(session, track_id)
    if track.key_manual is not None:
        before = {"key_manual": track.key_manual}
        track.key_manual = None
        session.add(track)
        audit.log(session, "key_manual_update", "track", track_id, before, {"key_manual": None}, commit=False)
        session.commit()
    return _key_payload(track)


@router.get("/{track_id}/audio")
def stream_audio(track_id: int, request: Request, session: Session = Depends(get_session)):
    """Stream an indexed track's audio for in-app audition.

    Security: the file is resolved from the DB by integer id only — the client
    never supplies a path, so arbitrary-file access is impossible. Read-only;
    never mutates the file. Supports HTTP Range so the browser can seek.
    """
    track = session.get(Track, track_id)
    if track is None:
        raise HTTPException(404, "track not found")

    from ..services import aiff_wav

    aiff = aiff_wav.is_aiff(track.extension)
    content_type = aiff_wav.CONTENT_TYPE if aiff else streaming.content_type_for(track.extension)
    if content_type is None:
        raise HTTPException(415, f"unsupported audio format for in-browser audition: .{track.extension}")

    from ..services.library_paths import resolve_source_path

    try:
        path = resolve_source_path(track.absolute_path)
    except OSError as error:
        raise HTTPException(410, "Το αρχείο ήχου δεν είναι διαθέσιμο σε αυτή τη συσκευή.") from error
    if not path.is_file():
        raise HTTPException(410, "audio file no longer present on disk")
    if aiff:
        # An AIFF goes out as the WAV of its own samples, re-wrapped while it is read (nothing is written).
        view = aiff_wav.open_view(path)
        if view is None:
            raise HTTPException(415, "Αυτό το αρχείο AIFF δεν παίζει στο CrateMind: δεν είναι ασυμπίεστο PCM ή είναι κατεστραμμένο.")
        size = view.size

        def body(start: int, end: int):
            return aiff_wav.iter_range(path, view, start, end)
    else:
        size = path.stat().st_size

        def body(start: int, end: int):
            return streaming.iter_file_range(path, start, end)

    rng = streaming.parse_range(request.headers.get("range"), size)
    base_headers = {"Accept-Ranges": "bytes"}

    if rng == "invalid":
        return Response(
            status_code=416,
            headers={"Content-Range": f"bytes */{size}", "Accept-Ranges": "bytes"},
        )

    if rng is None:
        return StreamingResponse(
            body(0, max(size - 1, 0)),
            media_type=content_type,
            headers={**base_headers, "Content-Length": str(size)},
        )

    start, end = rng
    return StreamingResponse(
        body(start, end),
        status_code=206,
        media_type=content_type,
        headers={
            **base_headers,
            "Content-Range": f"bytes {start}-{end}/{size}",
            "Content-Length": str(end - start + 1),
        },
    )


@router.get("/{track_id}/playback-loudness")
def get_track_playback_loudness(track_id: int, session: Session = Depends(get_session)):
    """Loudness for optional, peak-safe playback leveling: the stored measurement, else one made now
    (ffmpeg only reads the file; the result is stored on the track)."""
    from ..services.playback_loudness import (
        MeasurementBusy, SourceUnavailable, get_playback_loudness,
    )

    track = session.get(Track, track_id)
    if track is None:
        raise HTTPException(404, "track not found")
    try:
        return get_playback_loudness(session, track)
    except SourceUnavailable as error:
        raise HTTPException(410, "Το αρχείο ήχου δεν είναι διαθέσιμο σε αυτή τη συσκευή.") from error
    except MeasurementBusy as error:
        raise HTTPException(503, "Η μέτρηση έντασης είναι απασχολημένη.",
                            headers={"Retry-After": "2"}) from error


@router.get("/{track_id}/waveform")
def get_track_waveform(track_id: int, session: Session = Depends(get_session)):
    """Get real audio waveform peaks for a track.
    Cached on disk so subsequent calls return in <1ms.
    """
    track = session.get(Track, track_id)
    if track is None:
        raise HTTPException(404, "track not found")
    if not track.absolute_path:
        return {"peaks": []}

    from ..services.waveform import get_or_compute_waveform
    return get_or_compute_waveform(track.id, track.absolute_path)


@router.get("/{track_id}/waveform/detail")
def get_track_waveform_detail(track_id: int, request: Request, session: Session = Depends(get_session)):
    """CMWD v2 RMS/peak/RGB detail waveform; see services/waveform_detail.py."""
    from ..services.waveform_detail import detail_etag, get_or_compute_detail

    track = session.get(Track, track_id)
    if track is None:
        raise HTTPException(404, "track not found")
    headers = {"Cache-Control": "private, no-cache"}
    etag = detail_etag(track.absolute_path) if track.absolute_path else None
    if etag is None:
        raise HTTPException(404, "detail waveform unavailable")
    headers["ETag"] = etag
    candidates = {t.strip().removeprefix("W/") for t in request.headers.get("if-none-match", "").split(",")}
    if etag in candidates or "*" in candidates:
        return Response(status_code=304, headers=headers)
    result = get_or_compute_detail(track.id, track.absolute_path)
    if result is None:
        raise HTTPException(404, "detail waveform unavailable")
    headers["ETag"] = result[0]
    return Response(result[1], media_type="application/octet-stream", headers=headers)


@router.get("/{track_id}/waveform/density")
async def get_track_waveform_density(
    track_id: int, request: Request,
    tile_index: int = Query(0, ge=0),
    pixels_per_second: float = Query(128, ge=16, le=8192, allow_inf_nan=False),
    height: int = Query(240, ge=2, le=1024),
    dpr: float = Query(2, ge=.5, le=8, allow_inf_nan=False),
    detail_digest: str | None = Query(None, pattern=r"^[0-9a-fA-F]{32}$"),
    session: Session = Depends(get_session),
):
    """Render signed source-PCM density in a bounded, cancellable alpha tile."""
    import asyncio
    import threading
    import time

    from ..services import waveform_density as density
    from ..services.waveform_detail import detail_etag

    try:
        geometry = density.Geometry(tile_index, pixels_per_second, height, dpr)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
    track = session.get(Track, track_id)
    if track is None or not track.absolute_path:
        raise HTTPException(404, "Δεν είναι διαθέσιμο το αρχείο ήχου.")
    if (detail_digest is not None
            and detail_etag(track.absolute_path) != '"' + detail_digest.lower() + '"'):
        raise HTTPException(409, "Το αρχείο ήχου άλλαξε· απαιτείται ανανέωση κυματομορφής.")
    try:
        etag = density.density_etag(track.absolute_path, geometry)
    except density.DensityUnavailable as error:
        raise HTTPException(404, str(error)) from error
    headers = {"Cache-Control": "private, no-cache", "ETag": etag}
    candidates = {value.strip().removeprefix("W/")
                  for value in request.headers.get("if-none-match", "").split(",")}
    if etag in candidates or "*" in candidates:
        return Response(status_code=304, headers=headers)
    if not density.ADMISSION.acquire(False):
        raise HTTPException(503, "Η απόδοση κυματομορφής είναι απασχολημένη.", headers={"Retry-After": "1"})
    cancel_event = threading.Event()
    deadline = time.monotonic() + density.TIMEOUT_S
    # The worker owns this reservation even if the HTTP task is cancelled.
    worker = asyncio.create_task(asyncio.to_thread(
        density.render_density, track.absolute_path, geometry, cancel_event=cancel_event,
        deadline=deadline, admitted=True, detail_digest=detail_digest,
    ))
    try:
        while not worker.done():
            if await request.is_disconnected():
                cancel_event.set()
            await asyncio.wait({worker}, timeout=.05)
        etag, blob = worker.result()
        headers["ETag"] = etag
        return Response(blob, media_type="application/octet-stream", headers=headers)
    except asyncio.CancelledError:
        cancel_event.set()
        # asyncio.wait leaves the worker alive; let it reap FFmpeg and release its slot.
        try:
            await asyncio.shield(worker)
        except (density.DensityCancelled, density.DensityUnavailable, density.DensityChanged, TimeoutError):
            pass
        raise
    except density.DensityChanged as error:
        raise HTTPException(409, str(error)) from error
    except density.DensityCancelled as error:
        raise HTTPException(499, str(error)) from error
    except density.DensityUnavailable as error:
        raise HTTPException(404, str(error)) from error
    except TimeoutError as error:
        raise HTTPException(504, str(error)) from error
    finally:
        cancel_event.set()


@router.get("/{track_id}/artwork")
def get_track_artwork(track_id: int, size: int | None = None, session: Session = Depends(get_session)):
    """Get track artwork: embedded in audio file if present, else SoundCloud match, else 404. `size`: the width in
    pixels the page draws it at; the cover then comes scaled down to the nearest kept width that covers it."""
    from ..services.artwork import get_track_artwork_response
    return get_track_artwork_response(session, track_id, size)


def _check_profile_values(stored: TrackDJProfile | None, data: dict) -> None:
    """Refuse a status, role, voice or floor-risk word outside its list, unless it is the stored one."""
    error = taste_profile.profile_value_error(stored, data)
    if error:
        raise HTTPException(422, error)


def _apply_profile(session: Session, track_id: int, update: ProfileUpdate, *, bulk: bool = False):
    """Write a partial profile. With ``bulk=True`` it only applies the fields
    and returns ``{"before", "after"}`` for the changed ones (None when nothing
    changes): no commit, audit or reindex, and no profile row is created when
    the update sets nothing. The bulk caller owns all of that."""
    if bulk:
        return _apply_profile_fields(session, track_id, update)
    prof = session.get(TrackDJProfile, track_id)
    before = prof.model_dump(mode="json") if prof else None
    if prof is None:
        prof = TrackDJProfile(track_id=track_id)
    data = update.model_dump(exclude_unset=True)
    _check_profile_values(prof if before is not None else None, data)
    for k, v in data.items():
        setattr(prof, k, v)
    prof.updated_at = datetime.now(UTC)
    session.add(prof)
    session.commit()
    reindex_track(session, track_id)  # notes feed FTS
    audit.log(session, "profile_update", "track", track_id, before, prof.model_dump(mode="json"))
    return prof


def _apply_profile_fields(session: Session, track_id: int, update: ProfileUpdate) -> dict | None:
    prof = session.get(TrackDJProfile, track_id)
    data = update.model_dump(exclude_unset=True)
    _check_profile_values(prof, data)
    current = prof or TrackDJProfile(track_id=track_id)
    before, after = {}, {}
    for key, value in data.items():
        if prof is None:  # a new row is a change even when a value equals its default
            if value is not None:  # but clearing a field never creates an empty row
                after[key] = value
        elif getattr(current, key) != value:
            before[key], after[key] = getattr(current, key), value
    if not after:
        return None
    for key, value in after.items():
        setattr(current, key, value)
    current.updated_at = datetime.now(UTC)
    session.add(current)
    session.flush()
    return {"before": before, "after": after}


@router.patch("/{track_id}/profile")
def update_profile(track_id: int, update: ProfileUpdate, session: Session = Depends(get_session)):
    if session.get(Track, track_id) is None:
        raise HTTPException(404, "track not found")
    prof = _apply_profile(session, track_id, update)
    return prof.model_dump(mode="json")


@router.post("/{track_id}/play")
def log_play(track_id: int, req: PlayLog, session: Session = Depends(get_session)):
    """Record a play: drives play_count / last_played_at, which feed the
    not_recent / played_recently / never_played search tokens."""
    track = session.get(Track, track_id)
    if track is None:
        raise HTTPException(404, "track not found")
    now = datetime.now(UTC)
    session.add(PlayEvent(
        track_id=track_id, set_id=req.set_id, played_at=now,
        context=req.context, crowd_reaction=req.crowd_reaction, notes=req.notes,
    ))
    track.play_count += 1
    track.last_played_at = now
    session.add(track)
    session.commit()
    return {"track_id": track_id, "play_count": track.play_count,
            "last_played_at": now.isoformat()}


@router.post("/batch-profile")
def batch_profile(req: BatchProfileUpdate, session: Session = Depends(get_session)):
    from ..services.bulk_edit import run_batch
    from ..services.facets import FacetError
    from .facets import http_error

    try:
        return run_batch(session, req)
    except FacetError as error:
        raise http_error(error) from error


@router.post("/batch-profile/{batch_id}/undo")
def undo_batch_profile(batch_id: int, session: Session = Depends(get_session)):
    """«Αναίρεση» of one bulk edit (services/bulk_edit.undo_batch): catalog rows only."""
    from ..services.bulk_edit import undo_batch
    from ..services.facets import FacetError
    from .facets import http_error

    try:
        return undo_batch(session, batch_id)
    except FacetError as error:
        if error.code == "busy":
            raise HTTPException(503, str(error)) from error
        raise http_error(error) from error
