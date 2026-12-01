"""Recommender scoring behaviour and transparency."""
from __future__ import annotations

from app.models import Track, TrackDJProfile
from app.services import recommender


def _track(db, path, bpm=150, key=None, **profile) -> Track:
    t = Track(absolute_path=path, bpm=bpm, key_text=key, missing=False)
    db.add(t)
    db.commit()
    db.refresh(t)
    if profile:
        db.add(TrackDJProfile(track_id=t.id, **profile))
        db.commit()
    return t


def test_weapon_outranks_unknown(db):
    _track(db, "/weapon.wav", bpm=150, energy=8, personal_status="weapon")
    _track(db, "/plain.wav", bpm=150, energy=8, personal_status="unknown")
    ctx = recommender.Context(target_bpm=150, target_energy=8)
    ranked = recommender.recommend(db, ctx)
    assert ranked[0]["personal_status"] == "weapon"
    assert ranked[0]["score"] > ranked[1]["score"]


def test_results_carry_the_voice_for_display_and_it_scores_nothing(db):
    _track(db, "/vocal.wav", bpm=150, energy=8, personal_status="approved", vocal_density="vocal")
    _track(db, "/plain.wav", bpm=150, energy=8, personal_status="approved")
    _track(db, "/bare.wav", bpm=150)
    ranked = recommender.recommend(db, recommender.Context(target_bpm=150, target_energy=8))
    voices = sorted((r["vocal_density"] or "") for r in ranked)
    assert voices == ["", "", "vocal"]
    rated = [r for r in ranked if r["personal_status"] == "approved"]
    assert len(rated) == 2 and rated[0]["score"] == rated[1]["score"]
    assert rated[0]["reasons"] == rated[1]["reasons"]


def test_retired_excluded(db):
    _track(db, "/retired.wav", personal_status="retired")
    _track(db, "/ok.wav", personal_status="approved")
    ranked = recommender.recommend(db, recommender.Context())
    paths = {r["personal_status"] for r in ranked}
    assert "retired" not in paths


def test_reasons_present(db):
    _track(db, "/a.wav", bpm=150, energy=8, personal_status="approved")
    ctx = recommender.Context(target_bpm=150, target_energy=8)
    ranked = recommender.recommend(db, ctx)
    assert ranked[0]["reasons"]
    assert any("BPM" in r for r in ranked[0]["reasons"])


def test_approved_only_filters(db):
    _track(db, "/a.wav", personal_status="testing")
    _track(db, "/b.wav", personal_status="approved")
    ranked = recommender.recommend(db, recommender.Context(approved_only=True))
    assert all(r["personal_status"] in ("approved", "weapon") for r in ranked)


def test_effective_prefers_tag_over_analyzed(db):
    t = Track(absolute_path="/e.wav", bpm=150, key_text="Am",
              bpm_analyzed=120, key_analyzed="C major", missing=False)
    assert recommender.effective_bpm(t) == 150
    assert recommender.effective_key(t) == "Am"


def test_effective_falls_back_to_analyzed(db):
    t = Track(absolute_path="/f.wav", bpm=None, key_text=None,
              bpm_analyzed=128, key_analyzed="A minor", missing=False)
    assert recommender.effective_bpm(t) == 128
    assert recommender.effective_key(t) == "A minor"


def test_analyzed_bpm_used_in_ranking(db):
    t = Track(absolute_path="/g.wav", bpm=None, bpm_analyzed=150, missing=False)
    db.add(t)
    db.commit()
    ranked = recommender.recommend(db, recommender.Context(target_bpm=150))
    row = next(r for r in ranked if r["track_id"] == t.id)
    assert row["bpm"] == 150
    assert row["bpm_is_analyzed"] is True
    assert any("BPM" in r for r in row["reasons"])


def test_tempo_fit_folds_half_and_double_tempo():
    same, _ = recommender.bpm_fit(138.0, 138.0)
    half, reason = recommender.bpm_fit(276.0, 138.0)
    assert half == same - recommender.HALF_DOUBLE_PENALTY
    assert reason == "BPM close at half tempo: 138->276"
    double, reason = recommender.bpm_fit(70.0, 138.0)
    assert double > 0 and reason == "BPM near at double tempo: 138->70"
    # a 3:4 jump is not a tempo match: scored as before
    assert recommender.bpm_fit(200.0, 146.0) == (-4.0, "BPM far: 146->200")
    assert recommender.fold_bpm(200.0, 146.0) == 200.0


def test_double_tempo_track_is_suggested_after_its_half(db):
    a = _track(db, "/a138.wav", bpm=138)
    double = _track(db, "/c276.wav", bpm=276)
    other = _track(db, "/c160.wav", bpm=160)
    rows = {r["track_id"]: r for r in recommender.recommend(db, recommender.build_context(db, a))}
    assert rows[double.id]["score"] > rows[other.id]["score"]
    assert rows[double.id]["bpm_delta_pct"] == 0.0
    assert rows[double.id]["match"] == 70  # the half-tempo penalty shows in the match too
    assert rows[double.id]["reasons"] == ["+ BPM close at half tempo: 138->276"]


def test_bridge_midpoint_folds_a_double_tempo_b(db):
    a = _track(db, "/a138.wav", bpm=138)
    b = _track(db, "/b280.wav", bpm=280)
    between = _track(db, "/c139.wav", bpm=139)
    row = next(r for r in recommender.recommend(db, recommender.build_context(db, a, b)) if r["track_id"] == between.id)
    assert row["reasons"] == ["+ BPM between A and B: 138->139->280"]


def _own_key(db, path, key, confidence, **extra) -> Track:
    t = Track(absolute_path=path, bpm=150, key_analyzed=key, key_analyzed_confidence=confidence,
              key_analyzed_method="cqt-octave-trained-v2", missing=False, **extra)
    db.add(t)
    db.commit()
    db.refresh(t)
    return t


def test_key_weight_follows_the_resolved_key_order(db):
    assert recommender.key_weight(_track(db, "/tag.wav", key="8A")) == 1.0
    assert recommender.key_weight(_own_key(db, "/sure.wav", "8A", 0.9)) == 1.0
    assert recommender.key_weight(_own_key(db, "/agree.wav", "8A", 0.4, key_djay="A minor")) == 1.0
    assert recommender.key_weight(_own_key(db, "/djay.wav", "8A", 0.4, key_djay="9A")) == recommender.APP_KEY_WEIGHT
    assert recommender.key_weight(_own_key(db, "/sure-djay.wav", "8A", 0.9, key_djay="9A")) == 0.9
    assert recommender.key_weight(_own_key(db, "/apps.wav", "8A", 0.4, key_djay="9A", key_traktor="E minor")) == 1.0
    assert recommender.key_weight(_own_key(db, "/unsure.wav", "8A", 0.4)) == 0.4


def test_a_marked_app_key_counts_less_and_says_so(db):
    a = _track(db, "/a.wav", key="8A")
    marked = _own_key(db, "/marked.wav", "2B", 0.4, key_djay="8A")       # two keys that differ: djay's, marked
    row = next(r for r in recommender.recommend(db, recommender.build_context(db, a)) if r["track_id"] == marked.id)
    assert row["key"] == "8A"
    assert "+ key match 8a (uncertain key)" in row["reasons"]


def test_uncertain_key_counts_less_and_says_so(db):
    a = _track(db, "/a.wav", key="8A")
    sure = _own_key(db, "/sure.wav", "8A", 0.9)
    unsure = _own_key(db, "/unsure.wav", "8A", 0.4)
    sure_clash = _own_key(db, "/sure-clash.wav", "2B", 0.9)
    unsure_clash = _own_key(db, "/unsure-clash.wav", "2B", 0.4)
    rows = {r["track_id"]: r for r in recommender.recommend(db, recommender.build_context(db, a))}
    assert rows[sure.id]["reasons"][1] == "+ key match 8a"
    assert rows[unsure.id]["reasons"][1] == "+ key match 8a (uncertain key)"
    assert rows[unsure_clash.id]["reasons"][1] == "- key clash 8a->2b (uncertain key)"
    # a match helps less and a clash hurts less, in the score and in the match percentage
    assert rows[sure.id]["score"] - rows[unsure.id]["score"] == 6.0
    assert round(rows[unsure_clash.id]["score"] - rows[sure_clash.id]["score"], 2) == 1.8
    assert (rows[sure_clash.id]["match"], rows[unsure_clash.id]["match"]) == (50, 71)


def test_an_uncertain_key_on_track_a_counts_less_too(db):
    a = _own_key(db, "/a.wav", "8A", 0.5)
    cand = _track(db, "/c.wav", key="8A")
    ctx = recommender.build_context(db, a)
    assert ctx.previous_key_weight == 0.5
    row = next(r for r in recommender.recommend(db, ctx) if r["track_id"] == cand.id)
    assert "+ key match 8a (uncertain key)" in row["reasons"]


def _rows(db, ctx) -> dict[int, dict]:
    return {r["track_id"]: r for r in recommender.recommend(db, ctx)}


def _same_as(row: dict, base: dict) -> bool:
    return (row["score"], row["match"], row["reasons"]) == (base["score"], base["match"], base["reasons"])


# --- the taste profile's readers (stage 3): DJ profile only, and never on a track without the rating ---

def test_the_bridge_bonus_reads_the_role_and_only_in_a_bridge_request(db):
    a = _track(db, "/a.wav", bpm=140)
    b = _track(db, "/b.wav", bpm=148)
    plain = _track(db, "/plain.wav", bpm=144)
    bridge = _track(db, "/bridge.wav", bpm=144, set_role="bridge")
    two_roles = _track(db, "/two.wav", bpm=144, set_role="reset, Bridge")
    old_only = _track(db, "/old.wav", bpm=144, transition_role="safe_blend,Bridge")
    other_role = _track(db, "/closer.wav", bpm=144, set_role="closer", transition_role="bridge")
    old_number = _track(db, "/number.wav", bpm=144, tempo_bridge_score=5)
    not_the_word = _track(db, "/word.wav", bpm=144, transition_role="tempo_bridge")

    rows = _rows(db, recommender.build_context(db, a, b, recent_days=None))
    base = rows[plain.id]
    for track in (bridge, two_roles, old_only):
        assert rows[track.id]["score"] == base["score"] + recommender.BRIDGE_ROLE_BONUS == base["score"] + 6
        assert rows[track.id]["reasons"] == base["reasons"] + ["+ bridge candidate"]
        assert rows[track.id]["match"] == base["match"]  # a role is intent, not musical fit
    # a track with another role is not a bridge whatever the older column says; the old number adds nothing
    for track in (other_role, old_number, not_the_word):
        assert _same_as(rows[track.id], base), track.absolute_path

    # a next-track request (no Track B) never gives it
    rows = _rows(db, recommender.build_context(db, a, recent_days=None))
    assert all(_same_as(row, rows[plain.id]) for row in rows.values() if row["track_id"] != b.id)

    # therapy never reads the role; the older column counts there as it did
    rows = _rows(db, recommender.build_context(db, a, b, recent_days=None, dj=False))
    for track in (bridge, two_roles, old_number, not_the_word):
        assert _same_as(rows[track.id], rows[plain.id]), track.absolute_path
    for track in (old_only, other_role):
        assert rows[track.id]["score"] == rows[plain.id]["score"] + 6


def test_melody_key_factor_needs_both_ratings_and_one_texture_side():
    both, one = recommender.TEXTURE_KEY_BOTH, recommender.TEXTURE_KEY_ONE
    assert (both, one) == (0.25, 0.75) and both < one <= 1  # never above 1: no key term grows
    for a, b, want in ((None, 2, 1.0), (2, None, 1.0), (None, None, 1.0), (2, 2, both), (0, 3, both), (2, 5, one),
                       (8, 3, one), (3, 4, one), (5, 8, 1.0), (4, 4, 1.0), (10, 10, 1.0)):
        assert recommender.melody_key_factor(a, b)[0] == want, (a, b)
        assert recommender.melody_key_factor(b, a)[0] == want, (b, a)
    assert recommender.melody_key_factor(2, 1)[1] == " (texture: both)"
    assert recommender.melody_key_factor(2, 9)[1] == " (texture: one)"
    assert recommender.melody_key_factor(2, None)[1] == recommender.melody_key_factor(6, 9)[1] == ""


def test_the_key_counts_less_between_texture_tracks_and_an_unrated_track_scores_as_before(db):
    a = _track(db, "/a.wav", key="8A", melody=2)
    unrated_clash = _track(db, "/unrated-clash.wav", key="2B")
    texture_clash = _track(db, "/texture-clash.wav", key="2B", melody=2)
    melodic_clash = _track(db, "/melodic-clash.wav", key="2B", melody=8)
    unrated_match = _track(db, "/unrated-match.wav", key="8A")
    texture_match = _track(db, "/texture-match.wav", key="8A", melody=3)
    motif_match = _track(db, "/motif-match.wav", key="8A", melody=5)
    unrated_keyless = _track(db, "/unrated-keyless.wav")
    texture_keyless = _track(db, "/texture-keyless.wav", melody=1)
    unsure_texture = _own_key(db, "/unsure-texture.wav", "8A", 0.4)
    db.add(TrackDJProfile(track_id=unsure_texture.id, melody=2))
    db.commit()
    rows = _rows(db, recommender.build_context(db, a, recent_days=None))

    def got(track):
        row = rows[track.id]
        return row["score"], row["match"], row["reasons"][1:]  # every candidate has the same tempo line

    # the unrated candidates: exactly the numbers they had before «Μελωδία» was read
    assert got(unrated_clash) == (7.0, 50, ["- key clash 8a->2b"])
    assert got(unrated_match) == (20.0, 100, ["+ key match 8a"])
    assert got(unrated_keyless) == (10.0, 62, [])
    # both «υφή»: a quarter of the key term, and a quarter of its share of the match
    assert got(texture_clash) == (9.25, 80, ["- key clash 8a->2b (texture: both)"])
    assert got(texture_match) == (12.5, 100, ["+ key match 8a (texture: both)"])
    assert got(texture_keyless) == (10.0, 62, [])  # no key reason is printed, so the match does not move either
    assert got(unsure_texture) == (11.0, 100, ["+ key match 8a (uncertain key) (texture: both)"])
    # one «υφή» and the other rated: three quarters
    assert got(melodic_clash) == (7.75, 57, ["- key clash 8a->2b (texture: one)"])
    assert got(motif_match) == (17.5, 100, ["+ key match 8a (texture: one)"])

    # therapy rates «Μελωδία» on ten steps with another meaning: nothing is read
    therapy = _rows(db, recommender.build_context(db, a, recent_days=None, dj=False))
    for rated, unrated in ((texture_clash, unrated_clash), (melodic_clash, unrated_clash), (texture_match, unrated_match),
                           (motif_match, unrated_match), (texture_keyless, unrated_keyless)):
        assert _same_as(therapy[rated.id], rows[unrated.id]), rated.absolute_path


def test_no_texture_side_or_an_unrated_track_a_leaves_the_key_alone(db):
    melodic_a = _track(db, "/a.wav", key="8A", melody=8)
    cand = _track(db, "/c.wav", key="2B", melody=5)
    row = _rows(db, recommender.build_context(db, melodic_a, recent_days=None))[cand.id]
    assert (row["score"], row["match"], row["reasons"][1]) == (7.0, 50, "- key clash 8a->2b")
    unrated_a = _track(db, "/a2.wav", key="8A")
    texture = _track(db, "/t.wav", key="2B", melody=2)
    row = _rows(db, recommender.build_context(db, unrated_a, recent_days=None))[texture.id]
    assert (row["score"], row["match"], row["reasons"][1]) == (7.0, 50, "- key clash 8a->2b")


def test_the_bridge_leg_into_a_texture_b_weighs_its_own_key(db):
    a = _track(db, "/a.wav", key="8A")
    b = _track(db, "/b.wav", key="8A", melody=2)
    texture = _track(db, "/t.wav", key="2B", melody=1)
    unrated = _track(db, "/u.wav", key="2B")
    rows = _rows(db, recommender.build_context(db, a, b, recent_days=None))
    assert rows[unrated.id]["reasons"][1:] == ["- key clash 8a->2b", "- → into B key clash 2b->8a"]
    assert rows[texture.id]["reasons"][1:] == ["- key clash 8a->2b", "- → into B key clash 2b->8a (texture: both)"]
    assert round(rows[texture.id]["score"] - rows[unrated.id]["score"], 2) == 2.25  # -0.75 for -3 on the leg into B
    assert rows[texture.id]["match"] > rows[unrated.id]["match"]


def test_darkness_step_is_one_penalty_from_two_bands_apart():
    penalty = recommender.DARKNESS_STEP_PENALTY
    assert penalty == 3.0
    assert recommender.darkness_step(4, 4) == recommender.darkness_step(4, 6) == recommender.darkness_step(3, 2) == (0.0, None)
    assert recommender.darkness_step(4, 8) == (-penalty, "darkness step 2->4")
    assert recommender.darkness_step(8, 3) == (-penalty, "darkness step 4->2")
    assert recommender.darkness_step(0, 10) == (-penalty, "darkness step 1->5")  # four bands cost what two do
    assert recommender.darkness_step(2, 5) == (-penalty, "darkness step 1->3")
    for a, b in ((None, 10), (10, None), (None, None)):
        assert recommender.darkness_step(a, b) == (0.0, None)


def test_a_darkness_step_costs_a_rated_candidate_and_never_an_unrated_one(db):
    a = _track(db, "/a.wav", darkness=4)
    unrated = _track(db, "/unrated.wav")
    same = _track(db, "/same.wav", darkness=3)
    one = _track(db, "/one.wav", darkness=6)
    darker = _track(db, "/darker.wav", darkness=8)
    darkest = _track(db, "/darkest.wav", darkness=10)
    rows = _rows(db, recommender.build_context(db, a, recent_days=None))
    base = rows[unrated.id]
    assert base["reasons"] == ["+ BPM close: 150->150"] and base["score"] == 10.0
    for track in (same, one):
        assert _same_as(rows[track.id], base), track.absolute_path
    for track, bands in ((darker, "2->4"), (darkest, "2->5")):
        assert rows[track.id]["score"] == base["score"] - 3
        assert rows[track.id]["reasons"] == base["reasons"] + [f"- darkness step {bands}"]
        assert rows[track.id]["match"] == base["match"]  # mood, not musical fit
    # an unrated Track A, and a therapy library, take no step
    for ctx in (recommender.build_context(db, unrated, recent_days=None),
                recommender.build_context(db, a, recent_days=None, dj=False)):
        rows = _rows(db, ctx)
        assert all(not any("darkness" in reason for reason in row["reasons"]) for row in rows.values())
        assert rows[darkest.id]["score"] == rows[same.id]["score"] == 10.0


def test_a_bridge_counts_the_darkness_step_on_each_leg(db):
    a = _track(db, "/a.wav", darkness=10)
    b = _track(db, "/b.wav", darkness=9)
    unrated_a = _track(db, "/a2.wav")
    light = _track(db, "/light.wav", darkness=2)
    near = _track(db, "/near.wav", darkness=8)
    plain = _track(db, "/plain.wav")
    rows = _rows(db, recommender.build_context(db, a, b, recent_days=None))
    assert _same_as(rows[near.id], rows[plain.id])
    assert rows[light.id]["score"] == rows[plain.id]["score"] - 6
    assert rows[light.id]["reasons"] == rows[plain.id]["reasons"] + ["- darkness step 5->1", "- → into B darkness step 1->5"]
    rows = _rows(db, recommender.build_context(db, unrated_a, b, recent_days=None))
    assert rows[light.id]["score"] == rows[plain.id]["score"] - 3
    assert rows[light.id]["reasons"] == rows[plain.id]["reasons"] + ["- → into B darkness step 1->5"]


def test_the_breather_role_rises_only_when_the_dj_asks_to_come_down(db):
    a = _track(db, "/a.wav")
    b = _track(db, "/b.wav")
    plain = _track(db, "/plain.wav")
    breather = _track(db, "/breather.wav", set_role="reset")
    two_roles = _track(db, "/two.wav", set_role="Bridge, Reset")
    closer = _track(db, "/closer.wav", set_role="closer")
    assert recommender.RESET_ROLE_BONUS == 4.0

    def rows(direction, before=None, dj=True):
        return _rows(db, recommender.build_context(db, a, before, recent_days=None, dj=dj, energy_direction=direction))

    down = rows("down")
    for track in (breather, two_roles):
        assert down[track.id]["score"] == down[plain.id]["score"] + 4
        assert down[track.id]["reasons"] == down[plain.id]["reasons"] + ["+ breather role"]
        assert down[track.id]["match"] == down[plain.id]["match"]  # a role is intent, not musical fit
    assert _same_as(down[closer.id], down[plain.id])
    # any other direction, and a therapy library: nothing
    for answer in (rows("free"), rows("hold"), rows("up"), rows("down", dj=False)):
        for track in (breather, two_roles, closer):
            assert _same_as(answer[track.id], answer[plain.id]), track.absolute_path
    # a bridge request that comes down gives it too, beside the bridge role's own bonus
    bridge = rows("down", before=b)
    assert bridge[breather.id]["score"] == bridge[plain.id]["score"] + 4
    assert bridge[two_roles.id]["reasons"][-2:] == ["+ bridge candidate", "+ breather role"]
    assert bridge[two_roles.id]["score"] == bridge[plain.id]["score"] + 10


def test_energy_fit_counts_bands():
    assert recommender.energy_fit(4, 4) == (8.0, "energy band on target: 4")
    assert recommender.energy_fit(3, 4) == (5.0, "energy band near: 3 vs 4")
    assert recommender.energy_fit(5, 4) == (5.0, "energy band near: 5 vs 4")
    assert recommender.energy_fit(2, 4) == (1.0, "energy band ok: 2 vs 4")
    assert recommender.energy_fit(1, 4) == (-3.0, "energy band off: 1 vs 4")
    assert recommender.energy_fit(1, 5) == (-3.0, "energy band off: 1 vs 5")
    assert recommender.energy_fit(None, 4) == recommender.energy_fit(4, None) == (0.0, None)
    assert recommender.ENERGY_STEP == {"hold": 0, "up": 1, "down": -1}


def _energy_library(db):
    tracks = {
        "a": _track(db, "/a.wav", psy_substyle="Full-On", energy=6),                  # band 3 «ροή»
        "same": _track(db, "/same.wav", psy_substyle="Full-On", energy=5),            # band 3
        "above": _track(db, "/above.wav", psy_substyle="Full-On", energy=8),          # band 4
        "below": _track(db, "/below.wav", psy_substyle="Full-On", energy=4),          # band 2
        "top": _track(db, "/top.wav", psy_substyle="Full-On", energy=10),             # band 5
        "bottom": _track(db, "/bottom.wav", psy_substyle="Full-On", energy=1),        # band 1
        "unrated": _track(db, "/unrated.wav", psy_substyle="Full-On"),
        "next_rung": _track(db, "/night.wav", psy_substyle="Night Full-On", energy=6),
        "two_rungs": _track(db, "/prog.wav", psy_substyle="Prog-psy", energy=6),
        "no_style": _track(db, "/nostyle.wav", energy=6),
    }
    return tracks


def _energy_reasons(db, tracks, direction, a="a", dj=True) -> dict[str, tuple[float, str | None]]:
    """name -> (points against the same request on «Ελεύθερα», the energy reason or None)."""
    free = _rows(db, recommender.build_context(db, tracks[a], recent_days=None, dj=dj))
    rows = _rows(db, recommender.build_context(db, tracks[a], recent_days=None, dj=dj, energy_direction=direction))
    out = {}
    for name, track in tracks.items():
        if track.id not in rows:
            continue
        row, base = rows[track.id], free[track.id]
        extra = [reason for reason in row["reasons"] if reason not in base["reasons"]]
        assert len(extra) <= 1 and row["match"] == base["match"]  # the direction never moves the match
        out[name] = (round(row["score"] - base["score"], 2), extra[0] if extra else None)
    return out


def test_the_energy_direction_aims_one_band_from_track_a(db):
    tracks = _energy_library(db)
    free = _rows(db, recommender.build_context(db, tracks["a"], recent_days=None, energy_direction="free"))
    assert not any("energy" in reason for row in free.values() for reason in row["reasons"])

    hold = _energy_reasons(db, tracks, "hold")
    assert hold["same"] == (8.0, "+ energy band on target: 3")
    assert hold["above"] == (5.0, "+ energy band near: 4 vs 3")
    assert hold["below"] == (5.0, "+ energy band near: 2 vs 3")
    assert hold["top"] == (1.0, "+ energy band ok: 5 vs 3")
    assert hold["bottom"] == (1.0, "+ energy band ok: 1 vs 3")
    up = _energy_reasons(db, tracks, "up")
    assert up["above"] == (8.0, "+ energy band on target: 4")
    assert up["same"] == (5.0, "+ energy band near: 3 vs 4")
    assert up["top"] == (5.0, "+ energy band near: 5 vs 4")
    assert up["below"] == (1.0, "+ energy band ok: 2 vs 4")
    assert up["bottom"] == (-3.0, "- energy band off: 1 vs 4")
    down = _energy_reasons(db, tracks, "down")
    assert down["below"] == (8.0, "+ energy band on target: 2")
    assert down["top"] == (-3.0, "- energy band off: 5 vs 2")

    # the gate: both tracks rated, both styles known, and the same rung or one apart
    for answer in (hold, up, down):
        assert answer["unrated"] == answer["two_rungs"] == answer["no_style"] == (0.0, None)
    assert hold["next_rung"] == (8.0, "+ energy band on target: 3")


def test_the_energy_target_stays_inside_the_scale(db):
    tracks = _energy_library(db)
    assert _energy_reasons(db, tracks, "up", a="top")["above"] == (5.0, "+ energy band near: 4 vs 5")
    assert _energy_reasons(db, tracks, "up", a="top")["same"] == (1.0, "+ energy band ok: 3 vs 5")
    assert _energy_reasons(db, tracks, "down", a="bottom")["below"] == (5.0, "+ energy band near: 2 vs 1")
    assert _energy_reasons(db, tracks, "down", a="bottom")["top"] == (-3.0, "- energy band off: 5 vs 1")


def test_no_energy_term_without_track_as_rating_or_style_or_in_therapy(db):
    tracks = _energy_library(db)
    for a in ("unrated", "no_style"):  # Track A has no energy / no style
        for direction in ("hold", "up", "down"):
            assert set(_energy_reasons(db, tracks, direction, a=a).values()) == {(0.0, None)}
    for direction in ("hold", "up", "down"):
        assert set(_energy_reasons(db, tracks, direction, dj=False).values()) == {(0.0, None)}


def test_a_target_energy_compares_bands_with_no_gate(db):
    """`target_energy` is an API field no screen sends; a direction, when there is one, takes its place."""
    tracks = _energy_library(db)
    rows = _rows(db, recommender.Context(target_bpm=150, target_energy=7))  # band 4
    assert "+ energy band on target: 4" in rows[tracks["above"].id]["reasons"]
    assert "+ energy band near: 3 vs 4" in rows[tracks["no_style"].id]["reasons"]
    assert "- energy band off: 1 vs 4" in rows[tracks["bottom"].id]["reasons"]
    assert not any("energy" in reason for reason in rows[tracks["unrated"].id]["reasons"])
    ctx = recommender.build_context(db, tracks["a"], recent_days=None, target_energy=10, energy_direction="hold")
    assert "+ energy band on target: 3" in _rows(db, ctx)[tracks["same"].id]["reasons"]
