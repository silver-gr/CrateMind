"""Artist intelligence foundation endpoints."""
from __future__ import annotations

import json
import threading
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func
from sqlmodel import Session, select

from ..artist_vocab import KNOWN_ARTIST_GENRES, genre_scene_cluster, normalize_artist_genre
from ..db import get_session
from ..jobs import worker
from ..models import ArtistProfile, ArtistReview, AuditLog, Job, Track
from ..schemas import ArtistEnrichRequest, ArtistReviewChoice, ArtistStatsResponse, ProfileUpdate
from ..services import artist_genre_research, artist_intelligence, export_folder, llm_client, names_store, names_switch
from ..services.artist_catalog import rebuild_artist_profiles
from .tracks import _apply_profile

router = APIRouter(prefix="/artists", tags=["artists"])
_mutation_lock = threading.Lock()
NAMES_WAIT_TEXT = "Περίμενε να τελειώσει η ενημέρωση ονομάτων και ξαναδοκίμασε."


def _ensure_idle(session: Session):
    active = session.exec(select(Job).where(Job.kind.in_(["artist_enrich", "artist_compare"]), Job.status.in_(["pending", "running"]))).first()
    if active:
        raise HTTPException(409, f"Εκτελείται ήδη έρευνα καλλιτεχνών (#{active.id}). Περίμενε να ολοκληρωθεί ή διάκοψέ τη.")
    # With «Καθαρά ονόματα» on, a names run that waits or runs ends in a rebuild that can move the artist keys
    # under a research job's fixed list, so research (and «Ενημέρωση λίστας») waits for it.
    if names_switch.is_on(session) and names_store.run_state()["state"] != "idle":
        raise HTTPException(409, NAMES_WAIT_TEXT)



def _confirmed(review: ArtistReview | None) -> bool:
    return review is not None and (review.confirmed_at is not None or review.state == "confirmed")


def confirmed_genre(profile: ArtistProfile, review: ArtistReview | None) -> str | None:
    """The genre the owner confirmed, whatever the finding's shape (artists confirmed before the research envelope
    existed have none): a known genre in its canonical spelling ("hi-tech" -> "Hi-Tech"), any other as stored."""
    if not _confirmed(review):
        return None
    value = (profile.primary_subgenre or "").strip()
    return normalize_artist_genre(value) or value or None


def _artist_payload(profile: ArtistProfile, review: ArtistReview | None = None) -> dict:
    item = profile.model_dump(mode="json")
    item["research"] = artist_genre_research.research_info(profile.raw_llm_json)
    item["research_pending"] = artist_intelligence.research_pending(profile, review)
    # The page's and the panel's two states: confirmed, or not (a waiting finding, an error, or no research yet).
    item["confirmed"] = _confirmed(review)
    item["confirmed_genre"] = confirmed_genre(profile, review)
    # A credit that is no artist («Various Artists», «Unknown», …): it takes no genre, by hand or from a finding.
    item["placeholder"] = profile.normalized_name in artist_intelligence.PLACEHOLDER_ARTISTS
    return item


@router.get("")
def list_artists(
    q: str | None = None,
    confidence_label: str | None = None,
    needs_review: bool | None = None,
    min_track_count: int = 0,
    # «1 κομμάτι»: min_track_count=1&max_track_count=1 lists the artists with one track (never researched).
    max_track_count: int | None = None,
    limit: int = Query(200, le=5000),
    offset: int = 0,
    session: Session = Depends(get_session),
):
    stmt = select(ArtistProfile)
    if q:
        pattern = f"%{q}%"
        stmt = stmt.where(
            ArtistProfile.canonical_name.ilike(pattern)
            | (ArtistProfile.normalized_name.ilike(pattern) & ~ArtistProfile.normalized_name.startswith("act:"))
        )
    if confidence_label:
        stmt = stmt.where(ArtistProfile.confidence_label == confidence_label)
    if needs_review is not None:
        stmt = stmt.where(ArtistProfile.needs_review == needs_review)
    if min_track_count > 0:
        stmt = stmt.where(ArtistProfile.track_count >= min_track_count)
    if max_track_count is not None:
        stmt = stmt.where(ArtistProfile.track_count <= max_track_count)

    # `limit <= 0` is the whole list, as on GET /tracks: the artist pages ask for it, so no artist is left out.
    stmt = stmt.order_by(ArtistProfile.track_count.desc(), ArtistProfile.canonical_name).offset(offset)
    rows = session.exec(stmt.limit(limit) if limit > 0 else stmt).all()
    # A long id list would pass SQLite's bound-parameter limit: past a few hundred rows, read every review.
    wanted = select(ArtistReview)
    if len(rows) <= 500:
        wanted = wanted.where(ArtistReview.artist_id.in_([p.id for p in rows]))
    reviews = {r.artist_id: r for r in session.exec(wanted).all()}
    payload = []
    for row in rows:
        review = reviews.get(row.id)
        item = _artist_payload(row, review)
        if review:
            item["review"] = {"state": review.state,
                              "error": artist_genre_research.failure_text(review.error) if review.error else None,
                              "current": json.loads(review.baseline_json),
                              "candidate": json.loads(review.candidate_json) if review.candidate_json else None,
                              "confirmed_choice": review.confirmed_choice}
        payload.append(item)
    return payload


@router.get("/stats")
def artist_stats(session: Session = Depends(get_session)) -> ArtistStatsResponse:
    total_artists = session.exec(
        select(func.count()).select_from(ArtistProfile).where(ArtistProfile.track_count >= 2)
    ).one()
    active_artists = session.exec(
        select(func.count()).select_from(ArtistProfile).where(ArtistProfile.track_count >= 2).where(ArtistProfile.track_count > 0)
    ).one()
    profiles = session.exec(select(ArtistProfile).where(ArtistProfile.track_count >= 2)).all()
    reviews = {r.artist_id: r for r in session.exec(select(ArtistReview)).all()}
    unenriched_artists = sum(artist_intelligence.research_pending(p, reviews.get(p.id)) for p in profiles)
    model = llm_client.current_config().llm1_model or None
    again = sum(artist_intelligence.research_again_pending(p, reviews.get(p.id), model) for p in profiles) if model else 0
    needs_review_artists = session.exec(
        select(func.count()).select_from(ArtistProfile).where(ArtistProfile.track_count >= 2).where(ArtistProfile.needs_review == True)  # noqa: E712
    ).one()
    return ArtistStatsResponse(
        total_artists=int(total_artists),
        active_artists=int(active_artists),
        unenriched_artists=int(unenriched_artists),
        needs_review_artists=int(needs_review_artists),
        research_again_artists=int(again),
        research_model=model,
    )


@router.get("/names")
def artist_names(session: Session = Depends(get_session)) -> list[dict]:
    """Every artist with at least one track, as its shown name and the profile's own track count (a collaboration
    EP's members included: never a count by `artist_normalized`), most tracks first. Read-only and light on purpose:
    no review or research JSON. Its callers are the search suggestions of the Library and of the «Καλλιτέχνες»
    page, which fetch it when the field takes the focus, never per keystroke."""
    rows = session.exec(
        select(ArtistProfile.canonical_name, ArtistProfile.track_count)
        .where(ArtistProfile.track_count >= 1)
        .order_by(ArtistProfile.track_count.desc(), ArtistProfile.canonical_name)
    ).all()
    return [{"name": name.strip(), "track_count": int(count)} for name, count in rows if name and name.strip()]


@router.post("/rebuild")
def rebuild_artists(session: Session = Depends(get_session)):
    with _mutation_lock:
        _ensure_idle(session)
        return rebuild_artist_profiles(session)


@router.post("/enrich")
def enrich_artists(req: ArtistEnrichRequest, session: Session = Depends(get_session)):
    with _mutation_lock:
        _ensure_idle(session)
        if not llm_client.is_configured():
            raise HTTPException(400, "Ρύθμισε πρώτα το μοντέλο AI στις Ρυθμίσεις («Μοντέλο AI»).")
        job = worker.create_job(session, "artist_enrich")
        worker.start_artist_enrich(job.id, req.limit, req.force, False, req.again)
        return job


@router.post("/enrich/{job_id}/stop")
def stop_enrich(job_id: int, session: Session = Depends(get_session)):
    """«Διακοπή»: the artist research job `job_id` starts no new call; calls already out finish and are kept."""
    job = session.get(Job, job_id)
    if job is None:
        raise HTTPException(404, "Η εργασία δεν βρέθηκε.")
    if job.kind not in ("artist_enrich", "artist_compare") or job.status not in ("pending", "running"):
        raise HTTPException(409, "Αυτή η εργασία δεν είναι έρευνα καλλιτεχνών σε εξέλιξη.")
    artist_intelligence.request_stop(job_id)
    return job


@router.get("/comparison-status")
def comparison_status(session: Session = Depends(get_session)):
    return session.exec(select(Job).where(Job.kind.in_(["artist_compare", "artist_enrich"])).order_by(Job.id.desc())).first()


@router.post("/compare")
def compare_artists(session: Session = Depends(get_session)):
    with _mutation_lock:
        _ensure_idle(session)
        if not llm_client.is_configured():
            raise HTTPException(400, "Ρύθμισε πρώτα το μοντέλο AI στις Ρυθμίσεις («Μοντέλο AI»).")
        profiles = session.exec(select(ArtistProfile).where(ArtistProfile.track_count >= 2)).all()
        stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%S%fZ")
        try:  # the export folder set in Settings › «Διαδρομές»
            folder = export_folder.for_writing() / "artist-comparisons"
        except export_folder.ExportFolderError as error:
            raise HTTPException(error.status, error.detail) from error
        folder.mkdir(exist_ok=True)
        snapshot = folder / f"profiles-{stamp}.json"
        snapshot.write_text(json.dumps([_artist_payload(p) for p in profiles], ensure_ascii=False, indent=2), encoding="utf-8")
        for profile in profiles:
            review = session.get(ArtistReview, profile.id)
            if review is not None:
                continue  # retain pending/ready findings and human confirmations
            placeholder = profile.normalized_name in artist_intelligence.PLACEHOLDER_ARTISTS
            session.add(ArtistReview(artist_id=profile.id, baseline_json=json.dumps(_artist_payload(profile), ensure_ascii=False),
                                    state="skipped" if placeholder else "pending",
                                    error="Placeholder artist credit; manual correction needed." if placeholder else None))
        session.commit()
        job = worker.create_job(session, "artist_compare")
        worker.start_artist_enrich(job.id, None, False, True)
        return {"job": job, "snapshot": str(snapshot)}


@router.post("/{artist_id}/review")
def choose_artist_finding(artist_id: int, req: ArtistReviewChoice, session: Session = Depends(get_session)):
    with _mutation_lock:
        profile = session.get(ArtistProfile, artist_id)
        review = session.get(ArtistReview, artist_id)
        # A genre set by hand needs no finding: an artist that was never researched (no AI model configured, or
        # one track) gets its review row here, so the choice is confirmed like any other and research skips it.
        by_hand = profile is not None and review is None and req.choice == "manual"
        # «Διόρθωση» on a confirmed card: the hand choice again, on an artist that is already confirmed.
        corrected = req.choice == "manual" and _confirmed(review)
        if profile is None or (review is None and not by_hand):
            raise HTTPException(404, "Artist comparison not found.")
        # With a review row or without one (the old compare run wrote a "skipped" row for every placeholder):
        # a confirmed genre here would reach every track credited to it through the recommender.
        if profile.normalized_name in artist_intelligence.PLACEHOLDER_ARTISTS:
            raise HTTPException(409, "Αυτή η εγγραφή δεν είναι καλλιτέχνης: δεν παίρνει είδος.")
        if req.choice == "manual" and not (req.subgenre or "").strip():
            raise HTTPException(422, "Γράψε ένα μουσικό είδος.")
        if by_hand:
            review = ArtistReview(artist_id=profile.id, baseline_json=json.dumps(_artist_payload(profile), ensure_ascii=False))
        before = profile.model_dump(mode="json")
        if req.choice == "candidate":
            if not review.candidate_json:
                raise HTTPException(409, "New finding is not ready.")
            candidate = json.loads(review.candidate_json)
            research = artist_genre_research.research_info(candidate.get("raw_llm_json"))
            if research is not None:
                if (review.state != "ready" or research.get("status") != "classified"
                        or candidate.get("primary_subgenre") not in KNOWN_ARTIST_GENRES  # a stored Psydub stays confirmable
                        or not research.get("sources")):
                    raise HTTPException(409, "Το εύρημα δεν έχει επιβεβαιωμένο είδος. Επίλεξε χειροκίνητα.")
                fields = artist_genre_research.GENRE_PROFILE_FIELDS
            else:
                fields = ("scene_cluster", "primary_subgenre", "secondary_subgenres_json", "typical_bpm_min", "typical_bpm_max",
                          "energy_min", "energy_max", "set_role_hints_json", "confidence_label", "notes", "raw_llm_json")
            for key in fields:
                if key in candidate:
                    setattr(profile, key, candidate[key])
            profile.last_enriched_at = datetime.now(UTC)
        elif req.choice == "manual":
            profile.primary_subgenre = req.subgenre.strip()
            if by_hand or corrected:
                known = normalize_artist_genre(profile.primary_subgenre)
                if known:
                    profile.primary_subgenre = known
                # A correction drops the old genre's scene cluster, also for a genre outside the list.
                if known or corrected:
                    profile.scene_cluster = genre_scene_cluster(known)
            if review.candidate_json:
                candidate = json.loads(review.candidate_json)
                research = artist_genre_research.research_info(candidate.get("raw_llm_json"))
                if research is not None:
                    raw = json.loads(candidate["raw_llm_json"])
                    raw["research"] = {**research, "manual_genre": profile.primary_subgenre}
                    profile.raw_llm_json = json.dumps(raw, ensure_ascii=False)
                    profile.notes = f"Χειροκίνητα επιβεβαιωμένο είδος: {profile.primary_subgenre}. Αρχική έρευνα: {research.get('reason', '')}"
                    profile.scene_cluster = genre_scene_cluster(normalize_artist_genre(profile.primary_subgenre))
                    profile.secondary_subgenres_json = "[]"
                    profile.confidence_label = "unknown"
        profile.needs_review = False
        profile.updated_at = datetime.now(UTC)
        review.confirmed_choice = req.choice
        review.confirmed_at = datetime.now(UTC)
        review.state = "confirmed"
        review.error = None
        review.updated_at = datetime.now(UTC)
        session.add(profile); session.add(review)
        session.add(AuditLog(action="artist_genre_confirmation", entity_type="artist_profile", entity_id=profile.id,
                             before_json=json.dumps(before, ensure_ascii=False),
                             after_json=json.dumps(profile.model_dump(mode="json"), ensure_ascii=False)))
        session.commit()
        session.refresh(profile)
        session.refresh(review)
        return _artist_payload(profile, review)


# The app no longer calls this (its panel was removed on 2026-11-18); kept because the desktop parity baseline
# (scripts/desktop/check_parity_inventory.py) lists it. It is a plain profile update.
@router.post("/tracks/{track_id}/accept-prefill")
def accept_artist_prefill(
    track_id: int,
    update: ProfileUpdate,
    session: Session = Depends(get_session),
):
    track = session.get(Track, track_id)
    if track is None:
        raise HTTPException(404, "track not found")
    profile = _apply_profile(session, track_id, update)
    return profile.model_dump(mode="json")


@router.get("/{artist_id}")
def get_artist(artist_id: int, session: Session = Depends(get_session)):
    profile = session.get(ArtistProfile, artist_id)
    if profile is None:
        raise HTTPException(404, "artist not found")
    return _artist_payload(profile, session.get(ArtistReview, artist_id))
