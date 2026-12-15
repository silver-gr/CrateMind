"""The drop learner (services/drop_learning.py): matcher, fit, guard, rounds and serving, on hand-built rows."""
from __future__ import annotations

import itertools
import json
from fractions import Fraction
from pathlib import Path

import numpy as np
import pytest
from sqlmodel import Session, select

from app.models import DropModel, DropVerdict, Track, TrackStructure
from app.services import drop_learning as dl
from app.services.drop_entrances import _COEF, _MEAN, _SCALE, FEATURE_SET, FEATURES, _peaks, probability, standardized
from app.services.drop_weights import INTERCEPT

BPM = 120.0          # half a beat = 0.25 s
INTRO, MAIN, BREAK = 32, 32, 16
_NAMES = itertools.count()


def raw(z) -> list[float]:
    """Raw features whose standardised values are `z` (a vector, or a scalar for all)."""
    return (_MEAN + _SCALE * np.broadcast_to(np.asarray(z, dtype=float), (len(FEATURES),))).tolist()


def base_yes(x) -> bool:
    return bool(probability(standardized(np.asarray(x)), INTERCEPT, _COEF) >= dl.CUTOFF)


DIRECTION = np.sign(_COEF)


def leaning(yes: bool, jitter: float = 0.0) -> list[float]:
    """Features the frozen v6 fit clearly calls «ναι» (or «όχι»)."""
    return raw((1.0 if yes else -1.0) * DIRECTION * (1.0 + jitter))


def layout(mains: int, bpm: float = BPM) -> tuple[list[dict], list[int]]:
    """An intro, then main / break pairs; the main sections' indices."""
    beat = 60.0 / bpm
    sections = [{"start_s": 0.0, "beats": INTRO, "bass": False, "level": 0.3}]
    at, indices = INTRO, []
    for _ in range(mains):
        indices.append(len(sections))
        sections.append({"start_s": at * beat, "beats": MAIN, "bass": True, "level": 0.8, "role": "groove"})
        at += MAIN
        sections.append({"start_s": at * beat, "beats": BREAK, "bass": False, "level": 0.3})
        at += BREAK
    return sections, indices


def beat_of(sections: list[dict], i: int, bpm: float = BPM) -> int:
    return round(sections[i]["start_s"] * bpm / 60.0)


def make_track(session: Session, xs: list[list[float]] | None, *, mains: int | None = None, bpm: float = BPM,
               name: str | None = None, marks: bool = False) -> tuple[int, list[dict]]:
    """A track with a measured structure. `xs` are the stored candidates' features, one per main section
    (None: a row measured before method 7, `entrances` NULL). `marks` stores the base's own marks, as v6 would."""
    count = mains if mains is not None else len(xs or [])
    sections, indices = layout(count, bpm)
    track = Track(absolute_path=f"/x/{name or "t"}-{next(_NAMES)}.wav", file_name="t.wav")
    session.add(track)
    session.flush()
    rows = [] if xs is None else [{"i": i, "beat": beat_of(sections, i, bpm), "x": x} for i, x in zip(indices, xs)]
    if marks and rows:
        beats = np.array([r["beat"] for r in rows])
        scores = probability(standardized(np.array([r["x"] for r in rows])), INTERCEPT, _COEF)
        for j in _peaks(beats, scores):
            sections[rows[j]["i"]]["entrance_drop"] = True
    session.add(TrackStructure(
        track_id=track.id, version=7, quality=0.9,
        data=json.dumps({"sections": sections, "anchors": [], "phrases": [], "fills": [], "bpm": bpm},
                        separators=(",", ":")),
        entrances=None if xs is None else json.dumps({"set": FEATURE_SET, "rows": rows}, separators=(",", ":"))))
    session.commit()
    return track.id, sections


def add_verdict(session: Session, track_id: int, start_s: float, verdict: bool, x: list[float] | None,
                revision: int | None = None) -> DropVerdict:
    row = DropVerdict(track_id=track_id, start_s=start_s, verdict=verdict,
                      features=None if x is None else json.dumps(x), feature_set=None if x is None else FEATURE_SET,
                      revision=revision if revision is not None else dl.next_revision(session))
    session.add(row)
    session.commit()
    return row


def answers(session: Session, plan: list[tuple[int, bool]], *, tracks: int) -> None:
    """Store trainable answers straight in the table: `plan` is (track rank, verdict) per answer."""
    made: dict[int, tuple[int, list[dict], list[int]]] = {}
    used: dict[int, int] = {}
    per = max(sum(1 for t, _ in plan if t == rank) for rank in range(tracks))
    for rank in range(tracks):
        track_id, sections = make_track(session, [leaning(True)] * per, name=f"r{rank}")
        made[rank] = (track_id, sections, [i for i, s in enumerate(sections) if s["bass"]])
    for rank, verdict in plan:
        track_id, sections, mains = made[rank]
        k = used.get(rank, 0)
        used[rank] = k + 1
        add_verdict(session, track_id, sections[mains[k]]["start_s"], verdict, leaning(verdict, 0.05 * k))


# --- the matcher (twin of verdictTarget through entrance_candidates.json) ------------------------------

def test_the_main_section_test_matches_the_shared_entrance_vectors():
    cases = json.loads((Path(__file__).parent / "fixtures/twins/entrance_candidates.json").read_text())
    for case in cases:
        sections = case["sections"]
        for i in case["candidates"]:
            assert dl.main_section(sections, sections[i]["start_s"], 120.0) == i, case["name"]
        for i, section in enumerate(sections):
            if section.get("kind") == "buildup" or not section["bass"]:
                assert not dl.is_main(section), case["name"]
                assert dl.main_section([section], section["start_s"], 120.0) is None, case["name"]


def test_half_a_beat_is_the_window_and_without_bpm_a_quarter_second():
    sections, mains = layout(1)
    start = sections[mains[0]]["start_s"]
    assert dl.main_section(sections, start + 0.25, 120.0) == mains[0]
    assert dl.main_section(sections, start + 0.26, 120.0) is None
    assert dl.main_section(sections, start + 0.4, 60.0) == mains[0]     # 0.5 s at 60 BPM
    assert dl.main_section(sections, start + 0.25, None) == mains[0]
    assert dl.main_section(sections, start + 0.3, None) is None


# --- the fit -------------------------------------------------------------------------------------------

def test_newton_with_halving_settles_where_full_steps_swing_for_ever():
    z = np.zeros((25, len(FEATURES)))
    z[:, FEATURES.index("pulse_before")] = 4
    y = np.ones(25)
    fitted = dl.fit(z, y)
    assert fitted is not None
    logit = fitted[0] + z[0] @ fitted[1]
    assert logit == pytest.approx(2.7653, abs=1e-3)


def test_a_logit_past_709_still_fits():
    z = np.zeros((6, len(FEATURES)))
    y = np.array([1, 1, 1, 0, 1, 1], dtype=float)
    theta0 = np.r_[800.0, _COEF]
    fitted = dl.fit(z, y, theta0)
    assert fitted is not None and np.isfinite(fitted[1]).all() and np.isfinite(fitted[0])


def test_a_non_finite_input_is_a_failed_fit():
    z = np.zeros((4, len(FEATURES)))
    z[1, 3] = np.nan
    assert dl.fit(z, np.ones(4)) is None
    assert dl.fit(np.zeros((4, 3)), np.ones(4)) is None


def test_a_fit_with_no_answers_against_the_base_stays_at_the_base():
    z = standardized(np.array([leaning(True), leaning(False)] * 5))
    y = np.array([1.0, 0.0] * 5)
    intercept, coef = dl.fit(z, y)
    assert (dl.calls(z, intercept, coef) == (y == 1)).all()


# --- the guard -----------------------------------------------------------------------------------------

def test_the_guard_passes_at_exactly_three_points_and_refuses_below():
    new = {"yes": 50, "no": 50}
    current = {"yes": 40, "no": 40}
    assert dl.balanced(current, new) == Fraction(80, 100)
    assert dl.passes({"yes": 40, "no": 37}, current, new)
    assert not dl.passes({"yes": 40, "no": 36}, current, new)


def test_a_candidate_right_on_every_old_answer_but_worse_on_the_new_is_refused():
    # PhraseCraft's rule would compare 100/100 on all answers with the current model's 20/25 on the new ones.
    new = {"yes": 10, "no": 15}
    assert not dl.passes({"yes": 2, "no": 3}, {"yes": 8, "no": 12}, new)


# --- rounds --------------------------------------------------------------------------------------------

def _round(db) -> DropModel:
    return dl.run_round(db, dl.survey(db))


def test_under_ten_tracks_is_few_tracks(db):
    answers(db, [(k % 9, k % 2 == 0) for k in range(30)], tracks=9)
    row = _round(db)
    assert (row.state, row.reason, row.tracks, row.verdicts, row.weights) == ("not_adopted", "few_tracks", 9, 30, None)
    assert json.loads(row.scores)["all"] == {"yes": 15, "no": 15}


def test_four_yes_among_the_new_is_one_sided(db):
    answers(db, [(k % 12, k < 4) for k in range(30)], tracks=12)
    row = _round(db)
    assert (row.state, row.reason) == ("not_adopted", "one_sided")
    assert json.loads(row.scores)["new"] == {"yes": 4, "no": 26}


def test_a_failed_fit_is_no_fit_and_changes_nothing(db, monkeypatch):
    answers(db, [(k % 12, k % 2 == 0) for k in range(30)], tracks=12)
    monkeypatch.setattr(dl, "fit", lambda *a, **k: None)
    row = _round(db)
    assert (row.state, row.reason, row.weights) == ("not_adopted", "no_fit", None)
    assert dl._slot(db, "active") is None


def test_answers_that_agree_with_the_base_give_a_proposal(db):
    answers(db, [(k % 12, k % 2 == 0) for k in range(30)], tracks=12)
    row = _round(db)
    scores = json.loads(row.scores)
    assert (row.state, row.reason, row.adopted) == ("proposed", None, False)
    assert scores["new"] == {"yes": 15, "no": 15}
    assert scores["current"] == {"yes": 15, "no": 15}
    assert scores["candidate"] == {"yes": 15, "no": 15}
    weights = json.loads(row.weights)
    assert list(weights["coef"]) == list(FEATURES)
    assert row.trained_through == max(v.revision for v in db.exec(select(DropVerdict)).all())


def test_a_candidate_worse_on_the_new_answers_is_refused_by_the_guard(db, monkeypatch):
    answers(db, [(k % 12, k % 2 == 0) for k in range(30)], tracks=12)
    monkeypatch.setattr(dl, "out_of_fold", lambda z, y, groups: y == 0)   # every call wrong
    row = _round(db)
    assert (row.state, row.reason) == ("not_adopted", "guard")
    assert json.loads(row.scores)["candidate"] == {"yes": 0, "no": 0}


def test_the_guard_scores_only_answers_newer_than_the_active_model(db):
    answers(db, [(k % 12, k % 2 == 0) for k in range(30)], tracks=12)
    first = _round(db)
    first.state, first.adopted = "active", True
    db.add(first)
    db.commit()
    answers(db, [(k % 11, k % 2 == 1) for k in range(26)], tracks=11)
    row = _round(db)
    assert json.loads(row.scores)["new"] == {"yes": 13, "no": 13}
    assert json.loads(row.scores)["all"] == {"yes": 28, "no": 28}


def test_out_of_fold_groups_by_track():
    seen = []
    z = np.zeros((12, len(FEATURES)))
    y = np.array([1.0, 0.0] * 6)
    groups = np.array([5, 5, 9, 9, 1, 1, 7, 7, 3, 3, 2, 2])

    def fake(zz, yy, *a, **k):
        seen.append(len(yy))
        return INTERCEPT, _COEF

    original = dl.fit
    dl.fit = fake
    try:
        held = dl.out_of_fold(z, y, groups)
    finally:
        dl.fit = original
    # 6 tracks: ranks 0..5 → folds 0,1,2,3,4,0 → fold 0 holds two tracks (4 answers)
    assert sorted(seen) == [8, 10, 10, 10, 10]
    assert held.dtype == bool and len(held) == 12


# --- serving -------------------------------------------------------------------------------------------

def _model(session: Session, intercept: float, coef: np.ndarray, *, feature_set: int = FEATURE_SET,
           state: str = "active") -> DropModel:
    row = DropModel(feature_set=feature_set, trained_through=0, verdicts=0, tracks=0, state=state, adopted=True,
                    weights=json.dumps({"intercept": intercept, "coef": dict(zip(FEATURES, coef.tolist()))}))
    session.add(row)
    session.commit()
    return row


def _structure(session: Session, track_id: int) -> tuple[dict, str | None]:
    row = session.exec(select(TrackStructure).where(TrackStructure.track_id == track_id)).one()
    return json.loads(row.data), row.entrances


def test_a_personal_model_equal_to_the_base_reproduces_the_stored_marks(db):
    xs = [leaning(True), leaning(False), leaning(True, 0.2), raw(0.0)]
    track_id, _ = make_track(db, xs, marks=True)
    data, entrances = _structure(db, track_id)
    before = json.dumps(data)
    assert any(s.get("entrance_drop") for s in data["sections"])
    _model(db, INTERCEPT, _COEF)
    dl.apply(db, {track_id: (data, entrances)})
    assert json.dumps(data) == before


def test_a_personal_model_renames_only_candidates_and_never_moves_a_time(db):
    track_id, _ = make_track(db, [leaning(False), leaning(False)], marks=True)
    data, entrances = _structure(db, track_id)
    times = [s["start_s"] for s in data["sections"]]
    assert not any(s.get("entrance_drop") for s in data["sections"])
    _model(db, 50.0, _COEF)
    dl.apply(db, {track_id: (data, entrances)})
    assert [s["start_s"] for s in data["sections"]] == times
    assert [i for i, s in enumerate(data["sections"]) if s.get("entrance_drop")] == [1, 3]


def test_a_model_of_another_feature_set_is_never_applied(db):
    track_id, _ = make_track(db, [leaning(False)], marks=True)
    data, entrances = _structure(db, track_id)
    before = json.dumps(data)
    _model(db, 50.0, _COEF, feature_set=FEATURE_SET + 1)
    dl.apply(db, {track_id: (data, entrances)})
    assert json.dumps(data) == before


def test_a_row_measured_before_method_7_keeps_its_stored_marks(db):
    track_id, _ = make_track(db, None, mains=2)
    data, entrances = _structure(db, track_id)
    data["sections"][1]["entrance_drop"] = True
    before = json.dumps(data)
    _model(db, -50.0, _COEF)
    dl.apply(db, {track_id: (data, entrances)})
    assert json.dumps(data) == before


def test_answers_mark_their_main_section_and_the_newer_of_two_wins(db):
    track_id, sections = make_track(db, [leaning(True), leaning(True)])
    add_verdict(db, track_id, sections[1]["start_s"] + 0.1, False, None, revision=3)
    add_verdict(db, track_id, sections[1]["start_s"], True, None, revision=5)
    add_verdict(db, track_id, sections[3]["start_s"], False, None, revision=4)
    add_verdict(db, track_id, sections[2]["start_s"], True, None, revision=6)   # a break: ignored
    data, entrances = _structure(db, track_id)
    dl.apply(db, {track_id: (data, entrances)})
    assert [s.get("drop_verdict") for s in data["sections"]] == [None, True, None, False, None]


# --- slots ---------------------------------------------------------------------------------------------

def _states(session: Session) -> list[str]:
    session.expire_all()
    return [row.state for row in session.exec(select(DropModel).order_by(DropModel.id)).all()]


def _single_slots(session: Session) -> None:
    states = _states(session)
    for state in ("active", "previous", "proposed"):
        assert states.count(state) <= 1, states


def test_adopt_revert_and_supersede_keep_one_row_per_slot(db):
    def proposal():
        row = DropModel(feature_set=FEATURE_SET, trained_through=0, verdicts=25, tracks=10, state="proposed",
                        weights=json.dumps({"intercept": INTERCEPT, "coef": dict(zip(FEATURES, _COEF.tolist()))}))
        for open_ in db.exec(select(DropModel).where(DropModel.state == "proposed")).all():
            open_.state, open_.reason = "not_adopted", "superseded"
            db.add(open_)
        db.add(row)
        db.commit()
        return row.id

    a = proposal()
    dl.adopt(db, a)
    _single_slots(db)
    assert _states(db) == ["active"]
    b = proposal()
    dl.adopt(db, b)
    _single_slots(db)
    assert _states(db) == ["previous", "active"]
    c = proposal()
    dl.adopt(db, c)
    assert _states(db) == ["old", "previous", "active"]
    proposal()
    dl.revert(db)
    _single_slots(db)
    assert _states(db) == ["old", "active", "previous", "not_adopted"]
    dl.revert(db)
    assert _states(db) == ["old", "previous", "active", "not_adopted"]
    _single_slots(db)
