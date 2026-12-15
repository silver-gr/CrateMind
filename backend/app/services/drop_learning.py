"""Drops that learn from the owner's explicit answers (PhraseCraft's learn.py design, NumPy only).

An answer («Ναι, είναι drop» / «Όχι, δεν είναι drop») is about one main section of one track. It shows on that
track at once. When it lands on a v6 entrance candidate whose 57 features method 7 stored, it keeps a snapshot of
them and trains: every 25 new trainable answers a logistic fit, pulled toward the frozen v6 weights, is judged on
the newest answers against the model in use and, when it is no worse, proposed for «Χρήση». Nothing here reads
audio, and nothing moves a section, an anchor or a phrase line: only `entrance_drop` among v6 candidates and the
answered sections' `drop_verdict` change, and only in a response that asked for them (`drops=learned`).
"""
from __future__ import annotations

import json
import math
from dataclasses import dataclass
from datetime import UTC, datetime
from fractions import Fraction
from typing import Optional

import numpy as np
from sqlalchemy import func
from sqlalchemy.exc import OperationalError
from sqlmodel import Session, select

from ..models import DropModel, DropVerdict, Track, TrackStructure
from . import audit
from .drop_entrances import _COEF, FEATURE_SET, FEATURES, _peaks, probability, standardized
from .drop_weights import CUTOFF, INTERCEPT
from .sql_ids import ids_in

EVERY = 25                   # a round after this many new trainable answers
MIN_TRACKS = 10              # cross-validation needs answers from this many tracks
MIN_SIDE = 5                 # and this many «ναι» and «όχι» among the new answers
FOLDS = 5
TOLERANCE = Fraction(3, 100)  # the candidate may be this much worse (balanced accuracy) than the current model
LAMBDA = 1 / 0.25            # the v6 fit's own strength (C = 0.25), here pulling toward the v6 weights
MAX_STEPS = 100
MAX_HALVINGS = 30
STEP_TOL = 1e-10
HISTORY = 10

BUSY = "Η συλλογή είναι απασχολημένη. Δεν άλλαξε τίποτα· δοκίμασε ξανά σε λίγο."
NO_STRUCTURE = "Το track δεν έχει μετρημένη δομή."
NO_BASS = "Δεν μπαίνει μπάσο σε αυτό το σημείο."
NEWER = "Υπάρχει νεότερη μάθηση."
NO_PREVIOUS = "Δεν υπάρχει προηγούμενο μοντέλο."


class LearningError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status
        self.message = message


# --- matching an answer to a section -------------------------------------------------------------------

def is_main(section: dict) -> bool:
    """A main section: bass that is not a build-up (the line `sectionKinds` and `drop_entrances` share)."""
    return bool(section.get("bass")) and section.get("kind") != "buildup"


def half_beat(bpm: object) -> float:
    if isinstance(bpm, (int, float)) and not isinstance(bpm, bool) and math.isfinite(bpm) and bpm > 0:
        return 30.0 / bpm
    return 0.25


def main_section(sections: list[dict], start_s: float, bpm: object) -> Optional[int]:
    """The main section whose start lies within half a beat of `start_s` (the nearest), or None."""
    window = half_beat(bpm)
    best, gap = None, math.inf
    for i, section in enumerate(sections):
        distance = abs(float(section.get("start_s", math.inf)) - start_s)
        if is_main(section) and distance <= window and distance < gap:
            best, gap = i, distance
    return best


def entrance_rows(text: Optional[str]) -> Optional[list[tuple[int, int, list[float]]]]:
    """The stored candidates of the current feature set, in stored order; None when the row was measured before
    method 7 (or with another set). Malformed rows are left out."""
    if text is None:
        return None
    try:
        stored = json.loads(text)
    except ValueError:
        return None
    if not isinstance(stored, dict) or stored.get("set") != FEATURE_SET or not isinstance(stored.get("rows"), list):
        return None
    rows = []
    for row in stored["rows"]:
        if not isinstance(row, dict):
            continue
        i, beat, x = row.get("i"), row.get("beat"), row.get("x")
        if (isinstance(i, int) and not isinstance(i, bool) and isinstance(beat, int) and not isinstance(beat, bool)
                and _features(x) is not None):
            rows.append((i, beat, [float(v) for v in x]))
    return rows


def _features(x: object) -> Optional[list[float]]:
    if not isinstance(x, list) or len(x) != len(FEATURES):
        return None
    if not all(isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) for v in x):
        return None
    return [float(v) for v in x]


# --- the fit ----------------------------------------------------------------------------------------------

def _sigmoid(eta: np.ndarray) -> np.ndarray:
    out = np.empty_like(eta)
    pos = eta >= 0
    out[pos] = 1 / (1 + np.exp(-eta[pos]))
    e = np.exp(eta[~pos])
    out[~pos] = e / (1 + e)
    return out


def fit(z: np.ndarray, y: np.ndarray, theta0: Optional[np.ndarray] = None,
        lam: float = LAMBDA) -> Optional[tuple[float, np.ndarray]]:
    """Σ log-loss + (λ/2)·‖θ − θ₀‖² over intercept and coefficients, by Newton with step halving.

    Returns (intercept, coef) or None when anything turns non-finite or it does not converge in 100 steps."""
    if theta0 is None:
        theta0 = np.r_[INTERCEPT, _COEF]
    z = np.asarray(z, dtype=float)
    y = np.asarray(y, dtype=float)
    if z.ndim != 2 or z.shape[1] != len(FEATURES) or len(y) != len(z) or not (
            np.isfinite(z).all() and np.isfinite(y).all() and np.isfinite(theta0).all()):
        return None
    x = np.c_[np.ones(len(z)), z]
    prior = np.full(x.shape[1], float(lam))

    def objective(theta: np.ndarray) -> float:
        eta = x @ theta
        return float(np.sum(np.logaddexp(0, eta) - y * eta) + 0.5 * np.sum(prior * (theta - theta0) ** 2))

    theta = np.array(theta0, dtype=float)
    with np.errstate(all="ignore"):
        current = objective(theta)
        for _ in range(MAX_STEPS):
            if not math.isfinite(current):
                return None
            p = _sigmoid(x @ theta)
            gradient = x.T @ (p - y) + prior * (theta - theta0)
            hessian = x.T @ (x * (p * (1 - p))[:, None]) + np.diag(prior)
            try:
                step = -np.linalg.solve(hessian, gradient)
            except np.linalg.LinAlgError:
                return None
            if not np.isfinite(step).all():
                return None
            # "Does not rise" allows rounding noise: at the optimum a step of 1e-9 can raise the sum by 1e-19.
            allowed = current + 64 * np.finfo(float).eps * max(1.0, abs(current))
            for _ in range(MAX_HALVINGS + 1):
                trial = objective(theta + step)
                if math.isfinite(trial) and trial <= allowed:
                    break
                step = step / 2
            else:
                return None
            theta = theta + step
            current = trial
            if not np.isfinite(theta).all():
                return None
            if np.max(np.abs(step)) < STEP_TOL:
                return float(theta[0]), theta[1:].copy()
    return None


def calls(z: np.ndarray, intercept: float, coef: np.ndarray) -> np.ndarray:
    """Each answer judged alone at the v6 cutoff."""
    with np.errstate(over="ignore"):
        return probability(z, intercept, coef) >= CUTOFF


def out_of_fold(z: np.ndarray, y: np.ndarray, groups: np.ndarray) -> Optional[np.ndarray]:
    """Grouped K-fold by track (tracks sorted by id, fold = rank mod 5), each fold fitted with the same prior."""
    ranks = {track: rank for rank, track in enumerate(sorted(set(groups.tolist())))}
    fold = np.array([ranks[g] % FOLDS for g in groups.tolist()])
    out = np.zeros(len(y), dtype=bool)
    for k in range(FOLDS):
        held = fold == k
        if not held.any():
            continue
        fitted = fit(z[~held], y[~held])
        if fitted is None:
            return None
        out[held] = calls(z[held], *fitted)
    return out


def balanced(correct: dict, total: dict) -> Fraction:
    """The mean of the «ναι» and «όχι» shares (both sides have answers whenever this is used)."""
    return (Fraction(correct["yes"], total["yes"]) + Fraction(correct["no"], total["no"])) / 2


def passes(candidate: dict, current: dict, new: dict) -> bool:
    return balanced(candidate, new) >= balanced(current, new) - TOLERANCE


def _counts(y: np.ndarray) -> dict:
    return {"yes": int(np.sum(y == 1)), "no": int(np.sum(y == 0))}


def _correct(predicted: np.ndarray, y: np.ndarray) -> dict:
    return {"yes": int(np.sum(predicted & (y == 1))), "no": int(np.sum(~predicted & (y == 0)))}


# --- models ----------------------------------------------------------------------------------------------

def _weights(model: Optional[DropModel]) -> Optional[tuple[float, np.ndarray]]:
    """A model's weights in FEATURES order, or None when it cannot be applied (another set, no fit, bad JSON)."""
    if model is None or model.feature_set != FEATURE_SET or model.weights is None:
        return None
    try:
        stored = json.loads(model.weights)
        intercept = float(stored["intercept"])
        coef = stored["coef"]
        if set(coef) != set(FEATURES):
            return None
        values = np.array([float(coef[name]) for name in FEATURES])
    except (ValueError, KeyError, TypeError):
        return None
    if not (math.isfinite(intercept) and np.isfinite(values).all()):
        return None
    return intercept, values


def _slot(session: Session, state: str) -> Optional[DropModel]:
    return session.exec(select(DropModel).where(DropModel.state == state).order_by(DropModel.id.desc())).first()


def _max_trained(session: Session) -> int:
    return session.exec(select(func.max(DropModel.trained_through))).one() or 0


def next_revision(session: Session) -> int:
    top = session.exec(select(func.max(DropVerdict.revision))).one() or 0
    return 1 + max(top, _max_trained(session))


# --- the live answers ------------------------------------------------------------------------------------

@dataclass
class Live:
    verdict: DropVerdict
    section: Optional[int]
    kind: str                          # trainable | fillable | waiting | override_only
    x: Optional[list[float]] = None    # the features (stored snapshot, or what a fill would store)


def _parsed(row: Optional[TrackStructure]) -> tuple[Optional[dict], Optional[list]]:
    if row is None or row.data is None:
        return None, None
    return json.loads(row.data), entrance_rows(row.entrances)


def survey(session: Session) -> list[Live]:
    """Every live answer, one per section (the higher revision wins, as after a merge), classified. Reads only."""
    verdicts = session.exec(
        select(DropVerdict).order_by(DropVerdict.revision.desc(), DropVerdict.id.desc())).all()
    track_ids = {v.track_id for v in verdicts}
    rows = session.exec(select(TrackStructure).where(ids_in(TrackStructure.track_id, track_ids))).all() if track_ids else []
    parsed = {row.track_id: _parsed(row) for row in rows}
    seen: set = set()
    live = []
    for v in verdicts:
        data, entrances = parsed.get(v.track_id, (None, None))
        section = main_section(data["sections"], v.start_s, data.get("bpm")) if data else None
        key = (v.track_id, section) if section is not None else (v.track_id, "at", round(v.start_s, 3))
        if key in seen:
            continue
        seen.add(key)
        snapshot = _snapshot(v)
        if snapshot is not None:
            live.append(Live(v, section, "trainable", snapshot))
        elif v.features is not None:
            live.append(Live(v, section, "override_only"))
        elif data is None or entrances is None:
            live.append(Live(v, section, "waiting"))
        else:
            x = next((x for i, _beat, x in entrances if i == section), None) if section is not None else None
            live.append(Live(v, section, "fillable", x) if x is not None else Live(v, section, "override_only"))
    return live


def _snapshot(v: DropVerdict) -> Optional[list[float]]:
    if v.features is None or v.feature_set != FEATURE_SET:
        return None
    try:
        return _features(json.loads(v.features))
    except ValueError:
        return None


def _since_last(live: list[Live], trained: int) -> int:
    return sum(1 for item in live if (item.kind == "trainable" and item.verdict.revision > trained)
               or item.kind == "fillable")


# --- rounds ----------------------------------------------------------------------------------------------

def maybe_train(session: Session) -> Optional[DropModel]:
    """Run a round when at least 25 trainable answers are newer than every round; else nothing."""
    live = survey(session)
    trained = _max_trained(session)
    fresh = [item for item in live if item.kind == "trainable" and item.verdict.revision > trained]
    if len(fresh) < EVERY:
        return None
    return run_round(session, live)


def run_round(session: Session, live: list[Live]) -> DropModel:
    train = [item for item in live if item.kind == "trainable"]
    x = np.array([item.x for item in train], dtype=float).reshape(len(train), len(FEATURES))
    y = np.array([1.0 if item.verdict.verdict else 0.0 for item in train])
    groups = np.array([item.verdict.track_id for item in train])
    revisions = np.array([item.verdict.revision for item in train])
    active = _slot(session, "active")
    new = revisions > (active.trained_through if active else 0)
    scores = {"all": _counts(y), "new": _counts(y[new]), "candidate": None, "current": None}
    fitted = None
    if len(set(groups.tolist())) < MIN_TRACKS:
        reason = "few_tracks"
    elif min(scores["new"].values()) < MIN_SIDE:
        reason = "one_sided"
    else:
        z = standardized(x)
        fitted = fit(z, y)
        held = out_of_fold(z, y, groups) if fitted is not None else None
        if fitted is None or held is None:
            reason, fitted = "no_fit", None
        else:
            current = _weights(active) or (INTERCEPT, _COEF)
            scores["candidate"] = _correct(held[new], y[new])
            scores["current"] = _correct(calls(z[new], *current), y[new])
            reason = None if passes(scores["candidate"], scores["current"], scores["new"]) else "guard"
    for open_ in session.exec(select(DropModel).where(DropModel.state == "proposed")).all():
        open_.state, open_.reason = "not_adopted", "superseded"
        session.add(open_)
    row = DropModel(
        feature_set=FEATURE_SET,
        weights=None if fitted is None else json.dumps(
            {"intercept": fitted[0], "coef": dict(zip(FEATURES, fitted[1].tolist(), strict=True))}),
        trained_through=int(revisions.max()) if len(revisions) else _max_trained(session),
        verdicts=len(train), tracks=len(set(groups.tolist())), scores=json.dumps(scores),
        adopted=False, state="proposed" if reason is None else "not_adopted", reason=reason,
    )
    session.add(row)
    session.flush()
    return row


# --- writes (one BEGIN IMMEDIATE transaction each) --------------------------------------------------------

def _lock(session: Session) -> None:
    session.connection().exec_driver_sql("BEGIN IMMEDIATE")


def _begin(session: Session) -> None:
    session.rollback()
    try:
        _lock(session)
    except OperationalError as error:
        session.rollback()
        if "locked" in str(error):
            raise LearningError(503, BUSY) from error
        raise


def _fill(session: Session) -> None:
    """Give a snapshot and a fresh revision to every waiting answer whose track now holds a candidate there."""
    for item in survey(session):
        if item.kind == "fillable":
            item.verdict.features = json.dumps(item.x)
            item.verdict.feature_set = FEATURE_SET
            item.verdict.revision = next_revision(session)
            item.verdict.updated_at = datetime.now(UTC)
            session.add(item.verdict)
            session.flush()


def answer(session: Session, track_id: int, start_s: float, verdict: bool) -> dict:
    """POST …/drop-verdict: store (or replace) the answer at the main section there, fill waiting snapshots,
    run a round when 25 new trainable answers are in."""
    _begin(session)
    try:
        row = session.exec(select(TrackStructure).where(TrackStructure.track_id == track_id)).first()
        if session.get(Track, track_id) is None or row is None or row.data is None:
            raise LearningError(404, NO_STRUCTURE)
        data = json.loads(row.data)
        sections = data["sections"]
        section = main_section(sections, start_s, data.get("bpm"))
        if section is None:
            raise LearningError(422, NO_BASS)
        start = float(sections[section]["start_s"])
        revision = next_revision(session)                 # before the replaced answers go: a change is new
        _remove(session, track_id, start, half_beat(data.get("bpm")))
        entrances = entrance_rows(row.entrances)
        x = next((x for i, _beat, x in entrances if i == section), None) if entrances is not None else None
        stored = DropVerdict(track_id=track_id, start_s=start, verdict=bool(verdict),
                             features=json.dumps(x) if x is not None else None,
                             feature_set=FEATURE_SET if x is not None else None,
                             revision=revision)
        session.add(stored)
        session.flush()
        counts_as = "trainable" if x is not None else "waiting" if entrances is None else "override_only"
        _fill(session)
        training = maybe_train(session)
        result = {"verdict": {"start_s": start, "verdict": bool(verdict), "counts_as": counts_as},
                  "training": round_payload(training)}
        session.commit()
        return result
    except BaseException:
        session.rollback()
        raise


def _remove(session: Session, track_id: int, start_s: float, window: float) -> int:
    rows = session.exec(select(DropVerdict).where(DropVerdict.track_id == track_id)).all()
    gone = [v for v in rows if abs(v.start_s - start_s) <= window]
    for v in gone:
        session.delete(v)
    session.flush()
    return len(gone)


def forget(session: Session, track_id: int, start_s: float) -> dict:
    """DELETE …/drop-verdict: remove every answer within half a beat of `start_s` on that track."""
    _begin(session)
    try:
        row = session.exec(select(TrackStructure).where(TrackStructure.track_id == track_id)).first()
        data = json.loads(row.data) if row is not None and row.data is not None else {}
        removed = _remove(session, track_id, start_s, half_beat(data.get("bpm")))
        session.commit()
        return {"removed": removed > 0}
    except BaseException:
        session.rollback()
        raise


def adopt(session: Session, model_id: int) -> dict:
    """«Χρήση»: the latest round, still proposed, becomes the active model."""
    _begin(session)
    try:
        latest = session.exec(select(DropModel).order_by(DropModel.id.desc())).first()
        if latest is None or latest.id != model_id or latest.state != "proposed":
            raise LearningError(409, NEWER)
        active, previous = _slot(session, "active"), _slot(session, "previous")
        before = {"active": active.id if active else None, "previous": previous.id if previous else None}
        if previous is not None:
            previous.state = "old"
            session.add(previous)
        if active is not None:
            active.state = "previous"
            session.add(active)
        latest.state, latest.adopted = "active", True
        session.add(latest)
        session.flush()
        audit.log(session, "drop_model_adopt", "drop_model", latest.id, before,
                  {"active": latest.id, "previous": active.id if active else None}, commit=False)
        session.commit()
    except BaseException:
        session.rollback()
        raise
    return status(session)


def revert(session: Session) -> dict:
    """«Επαναφορά προηγούμενου»: swap the active and previous models (an empty slot is the base)."""
    _begin(session)
    try:
        active, previous = _slot(session, "active"), _slot(session, "previous")
        if active is None and previous is None:
            raise LearningError(409, NO_PREVIOUS)
        before = {"active": active.id if active else None, "previous": previous.id if previous else None}
        if active is not None:
            active.state = "previous"
            session.add(active)
        if previous is not None:
            previous.state = "active"
            session.add(previous)
        for open_ in session.exec(select(DropModel).where(DropModel.state == "proposed")).all():
            open_.state, open_.reason = "not_adopted", "superseded"
            session.add(open_)
        session.flush()
        audit.log(session, "drop_model_revert", "drop_model", (previous or active).id, before,
                  {"active": previous.id if previous else None, "previous": active.id if active else None},
                  commit=False)
        session.commit()
    except BaseException:
        session.rollback()
        raise
    return status(session)


# --- reads -----------------------------------------------------------------------------------------------

def round_payload(row: Optional[DropModel]) -> Optional[dict]:
    if row is None:
        return None
    return {"id": row.id, "created_at": row.created_at.isoformat(), "trained_through": row.trained_through,
            "verdicts": row.verdicts, "tracks": row.tracks,
            "scores": json.loads(row.scores) if row.scores else None,
            "adopted": row.adopted, "state": row.state, "reason": row.reason}


def status(session: Session) -> dict:
    """GET /api/drop-learning: counts (one answer per section), the slots and the last rounds. Writes nothing."""
    live = survey(session)
    kinds = [item.kind for item in live]
    history = session.exec(select(DropModel).order_by(DropModel.id.desc()).limit(HISTORY)).all()
    return {
        "verdicts": len(live),
        "trainable": kinds.count("trainable") + kinds.count("fillable"),
        "waiting": kinds.count("waiting"),
        "override_only": kinds.count("override_only"),
        "since_last": _since_last(live, _max_trained(session)),
        "every": EVERY,
        "active": round_payload(_slot(session, "active")),
        "previous": round_payload(_slot(session, "previous")),
        "proposed": round_payload(_slot(session, "proposed")),
        "history": [round_payload(row) for row in history],
    }


def apply(session: Session, structures: dict[int, tuple[dict, Optional[str]]]) -> None:
    """Serve learned names in place on each parsed structure (`data` JSON, the row's `entrances`).

    (1) With an active personal model of this feature set, re-score the track's stored candidates and set or remove
    `entrance_drop` on them; otherwise the stored marks stay. (2) Each answer marks its main section's
    `drop_verdict`. Times never change."""
    if not structures:
        return
    weights = _weights(_slot(session, "active"))
    if weights is not None:
        for data, entrances in structures.values():
            _rescore(data["sections"], entrance_rows(entrances), weights)
    verdicts = session.exec(select(DropVerdict).where(ids_in(DropVerdict.track_id, structures)).order_by(
        DropVerdict.revision.desc(), DropVerdict.id.desc())).all()
    answered: set = set()
    for v in verdicts:
        data, _ = structures[v.track_id]
        section = main_section(data["sections"], v.start_s, data.get("bpm"))
        if section is None or (v.track_id, section) in answered:
            continue
        answered.add((v.track_id, section))
        data["sections"][section]["drop_verdict"] = bool(v.verdict)


def _rescore(sections: list[dict], rows: Optional[list], weights: tuple[float, np.ndarray]) -> None:
    if not rows or not all(0 <= i < len(sections) and is_main(sections[i]) for i, _beat, _x in rows):
        return
    beats = np.array([beat for _i, beat, _x in rows])
    with np.errstate(over="ignore"):
        scores = probability(standardized(np.array([x for _i, _beat, x in rows])), *weights)
    chosen = set(_peaks(beats, scores))
    for j, (i, _beat, _x) in enumerate(rows):
        if j in chosen:
            sections[i]["entrance_drop"] = True
        else:
            sections[i].pop("entrance_drop", None)
