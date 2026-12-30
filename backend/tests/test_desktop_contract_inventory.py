"""Executable scope and generated state fixtures, not an installed-parity claim."""
from __future__ import annotations

import importlib.util
import json
import sqlite3
from copy import deepcopy
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
FIXTURES = Path(__file__).parent / "fixtures/desktop_parity"
SPEC = importlib.util.spec_from_file_location(
    "desktop_parity_inventory", ROOT / "scripts/desktop/check_parity_inventory.py",
)
inventory = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(inventory)


def documents():
    return (json.loads(inventory.BASELINE.read_text()),
            json.loads(inventory.ACCEPTANCE.read_text()))


def test_approved_routes_screens_guards_and_oracles_have_acceptance_owners():
    report = inventory.validate_inventory(*documents())
    assert report == {
        "baseline_routes": 104, "retained_routes": 93, "deferred_routes": 11,
        "planned_routes": 9, "screens": 32,
        "behavioral_parity": "not established by inventory",
    }


def test_route_keys_ignore_parameter_names_but_preserve_converters_and_methods():
    assert inventory.route_key({"method": "get", "path": "/api/tracks/{id}"}) == (
        inventory.route_key({"method": "GET", "path": "/api/tracks/{track_id}"})
    )
    assert inventory.route_key({"method": "GET", "path": "/api/files/{path:path}"}) != (
        inventory.route_key({"method": "GET", "path": "/api/files/{id}"})
    )
    assert inventory.route_key({"method": "POST", "path": "/api/tracks/{id}"}) != (
        inventory.route_key({"method": "GET", "path": "/api/tracks/{id}"})
    )


def test_historical_handlers_and_source_lines_can_move():
    baseline, acceptance = documents()
    for route in baseline["routes"]:
        route.update(source="backend/app/another_module.py", line=999, handler="renamed")
        route["path"] = route["path"].replace("{track_id}", "{id}")
    inventory.validate_inventory(baseline, acceptance)
    inventory.compare_runtime(baseline, baseline["routes"], "web")


@pytest.mark.parametrize("change", ["missing", "duplicate", "owner", "guard", "capability",
                                          "planned", "screen", "oracle"])
def test_inventory_rejects_unclassified_or_unowned_contracts(change):
    baseline, acceptance = documents()
    if change == "missing":
        acceptance["routes"].pop()
    elif change == "duplicate":
        acceptance["routes"].append(deepcopy(acceptance["routes"][0]))
    elif change == "owner":
        acceptance["routes"][0]["verification_owner"] = ""
    elif change == "guard":
        baseline["routes"][-2]["desktop_guard"] = "read_shared"
    elif change == "capability":
        acceptance["routes"][0].pop("capability")
    elif change == "planned":
        acceptance["planned_routes"][0]["profiles"] = ["web"]
    elif change == "screen":
        acceptance["screens"]["/accidental-roadmap"] = acceptance["screens"]["/library"]
    elif change == "oracle":
        acceptance["behaviors"]["tracks"]["oracles"] = [
            "backend/tests/test_search.py::test_does_not_exist",
        ]
    with pytest.raises(ValueError):
        inventory.validate_inventory(baseline, acceptance)


def test_runtime_comparison_requires_retained_routes_and_classifies_new_routes():
    baseline, _ = documents()
    retained = [route for route in inventory.effective_routes(baseline)
                if route["desktop_disposition"] == "retain_shared_implementation"] + inventory.DESKTOP_ONLY_ROUTES
    inventory.compare_runtime(baseline, retained, "desktop-core")
    # Either absent deferred routes or registered feature-unavailable stubs are structural matches.
    inventory.compare_runtime(baseline, baseline["routes"] + inventory.DESKTOP_ONLY_ROUTES, "desktop-core")
    desktop_planned = baseline["planned_routes"]
    inventory.compare_runtime(baseline, retained + desktop_planned, "desktop-core")
    internal = {"method": "GET", "path": "/api/desktop/health"}
    report = inventory.compare_runtime(baseline, retained + [internal], "desktop-core")
    assert report["internal_present"] == ["GET /api/desktop/health"]
    with pytest.raises(ValueError, match="missing="):
        inventory.compare_runtime(baseline, retained[1:], "desktop-core")
    with pytest.raises(ValueError, match="unclassified="):
        inventory.compare_runtime(baseline, retained + [{"method": "POST", "path": "/api/new"}],
                                  "desktop-core")
    with pytest.raises(ValueError, match="unclassified="):
        inventory.compare_runtime(baseline, baseline["routes"] + desktop_planned, "web")


DESKTOP_ONLY = {"GET /api/streaming/live/status", "POST /api/streaming/live/connect", "GET /api/streaming/live/connect/{str}",
                "POST /api/streaming/live/connect/{str}/cancel", "POST /api/streaming/live/connect/{str}/replace",
                "POST /api/streaming/live/{str}/pull", "POST /api/streaming/live/stop", "POST /api/streaming/live/{str}/disconnect",
                "GET /api/streaming/live/lists", "GET /api/streaming/live/items", "POST /api/streaming/live/answers"}


def test_desktop_only_routes_are_required_on_the_desktop_and_refused_on_web():
    baseline, _ = documents()
    only = inventory.validate_desktop_only(baseline)
    assert set(only) == DESKTOP_ONLY and {route["verification_owner"] for route in only.values()} == {"live_connections"}
    retained = [route for route in inventory.effective_routes(baseline)
                if route["desktop_disposition"] == "retain_shared_implementation"]
    report = inventory.compare_runtime(baseline, retained + inventory.DESKTOP_ONLY_ROUTES, "desktop-core")
    assert set(report["desktop_only_present"]) == DESKTOP_ONLY and report["followup_present"] == []
    assert inventory.compare_runtime(baseline, baseline["routes"], "web")["desktop_only_present"] == []
    for n, route in enumerate(inventory.DESKTOP_ONLY_ROUTES):
        # One that is not mounted is noticed, and so is one that the web runner would have.
        without = inventory.DESKTOP_ONLY_ROUTES[:n] + inventory.DESKTOP_ONLY_ROUTES[n + 1:]
        with pytest.raises(ValueError, match="missing="):
            inventory.compare_runtime(baseline, retained + without, "desktop-core")
        with pytest.raises(ValueError, match="unclassified="):
            inventory.compare_runtime(baseline, baseline["routes"] + [route], "web")


@pytest.mark.parametrize("change", ["owner", "guard", "profile", "oracle", "both"])
def test_a_desktop_only_route_needs_an_owner_a_guard_one_profile_and_a_real_oracle(monkeypatch, change):
    baseline, acceptance = documents()
    routes = deepcopy(inventory.DESKTOP_ONLY_ROUTES)
    if change == "both":
        monkeypatch.setattr(inventory, "FOLLOWUP_ROUTES", [
            *inventory.FOLLOWUP_ROUTES, {**routes[0], "profiles": ["web", "desktop-core"]}])
    else:
        routes[0].update({"owner": {"verification_owner": ""}, "guard": {"desktop_guard": "allow_shared"},
                          "profile": {"profiles": ["web", "desktop-core"]},
                          "oracle": {"oracle": "backend/tests/test_live_routes.py::test_does_not_exist"}}[change])
    monkeypatch.setattr(inventory, "DESKTOP_ONLY_ROUTES", routes)
    with pytest.raises(ValueError):
        inventory.validate_inventory(baseline, acceptance)


def test_reclassified_analyze_route_is_an_overlay_not_a_baseline_edit():
    baseline, _ = documents()
    original = deepcopy(baseline)
    captured = [route for route in baseline["routes"]
                if inventory.route_key(route) == "POST /api/scan/analyze"]
    assert [(route["desktop_disposition"], route["desktop_guard"]) for route in captured] == [
        ("deferred_to_web", "web_only")]
    effective = [route for route in inventory.effective_routes(baseline)
                 if inventory.route_key(route) == "POST /api/scan/analyze"]
    assert [(route["desktop_disposition"], route["desktop_guard"]) for route in effective] == [
        ("retain_shared_implementation", "allow_shared")]
    assert baseline == original


IDENTITY_DECISION_ROUTES = ["POST /api/identity/confirm-identity", "POST /api/identity/reject-identity",
                            "POST /api/identity/undo-identity"]


def test_reclassified_identity_guards_are_an_overlay_not_a_baseline_edit():
    baseline, acceptance = documents()
    original = deepcopy(baseline)
    guards = lambda routes: {inventory.route_key(route): route["desktop_guard"] for route in routes}
    revoke = "POST /api/identity/canonical/revoke-identity"
    captured, effective = guards(baseline["routes"]), guards(inventory.effective_routes(baseline))
    assert [captured[key] for key in IDENTITY_DECISION_ROUTES] == ["local_pair_only"] * 3
    assert [effective[key] for key in IDENTITY_DECISION_ROUTES] == ["local_file_side"] * 3
    assert captured[revoke] == effective[revoke] == "local_pair_only"
    # Nothing else moves, no route is deferred or retained by it, and the capture is as it was.
    assert {key for key in captured if captured[key] != effective[key]} - {"POST /api/scan/analyze"} == set(IDENTITY_DECISION_ROUTES)
    assert "local_file_side" not in baseline["guard_semantics"] and "local_file_side" in inventory.ADDED_GUARD_SEMANTICS
    assert inventory.validate_inventory(baseline, acceptance)["deferred_routes"] == 11
    assert baseline == original


@pytest.mark.parametrize("change", ["from_guard", "absent", "deferred", "owner", "oracle", "authorized", "guard",
                                    "acceptance"])
def test_guard_reclassification_requires_captured_guard_owner_oracle_and_authorization(monkeypatch, change):
    baseline, acceptance = documents()
    reclassified = deepcopy(inventory.RECLASSIFIED_GUARDS)
    if change == "from_guard":
        reclassified[0]["from_guard"] = "allow_shared"
    elif change == "absent":
        reclassified[0]["path"] = "/api/identity/confirm-everything"
    elif change == "deferred":
        reclassified[0].update(path="/api/soundcloud/sync", from_guard="web_only")
    elif change == "owner":
        reclassified[0]["verification_owner"] = ""
    elif change == "oracle":
        reclassified[0]["oracle"] = "backend/tests/test_desktop_profile.py::test_does_not_exist"
    elif change == "authorized":
        reclassified[0].pop("authorized")
    elif change == "guard":
        reclassified[0]["desktop_guard"] = "anything_goes"
    elif change == "acceptance":
        # The acceptance fixture must name the new guard too, or the two documents disagree.
        next(route for route in acceptance["routes"]
             if inventory.route_key(route) == IDENTITY_DECISION_ROUTES[0])["desktop_guard"] = "local_pair_only"
    monkeypatch.setattr(inventory, "RECLASSIFIED_GUARDS", reclassified)
    with pytest.raises(ValueError):
        inventory.validate_inventory(baseline, acceptance)


def test_desktop_runtime_without_the_analyze_route_is_reported_missing():
    baseline, _ = documents()
    retained = [route for route in inventory.effective_routes(baseline)
                if route["desktop_disposition"] == "retain_shared_implementation"] + inventory.DESKTOP_ONLY_ROUTES
    without = [route for route in retained if inventory.route_key(route) != "POST /api/scan/analyze"]
    assert len(without) == len(retained) - 1
    with pytest.raises(ValueError, match=r"missing=\['POST /api/scan/analyze'\]"):
        inventory.compare_runtime(baseline, without, "desktop-core")


@pytest.mark.parametrize("change", ["disposition", "absent", "owner", "oracle"])
def test_reclassification_requires_captured_route_owner_and_real_oracle(monkeypatch, change):
    baseline, acceptance = documents()
    reclassified = deepcopy(inventory.RECLASSIFIED_ROUTES)
    if change == "disposition":
        reclassified[0]["from_disposition"] = "retain_shared_implementation"
    elif change == "absent":
        reclassified[0]["path"] = "/api/scan/analyze-everything"
    elif change == "owner":
        reclassified[0]["verification_owner"] = ""
    elif change == "oracle":
        reclassified[0]["oracle"] = "backend/tests/test_desktop_analysis.py::test_does_not_exist"
    monkeypatch.setattr(inventory, "RECLASSIFIED_ROUTES", reclassified)
    with pytest.raises(ValueError):
        inventory.validate_inventory(baseline, acceptance)


@pytest.mark.parametrize("profile", ["web", "desktop-core"])
def test_playback_loudness_is_a_separately_owned_followup_for_both_profiles(profile):
    baseline, acceptance = documents()
    original = deepcopy(baseline)
    additions = inventory.validate_followups(baseline)
    key = "GET /api/tracks/{str}/playback-loudness"
    assert set(additions) == {key, "GET /api/tracks/{str}/waveform/detail", "GET /api/tracks/{str}/waveform/density",
                              "GET /api/tracks/{str}/beatgrid",
                              "GET /api/tracks/{str}/structure", "GET /api/tracks/structures", "GET /api/tracks/waveform-strips",
                              "GET /api/import/djay", "POST /api/import/djay", "DELETE /api/import/djay",
                              "GET /api/tracks/{str}/downbeat", "POST /api/tracks/{str}/downbeat",
                              "DELETE /api/tracks/{str}/downbeat",
                              "GET /api/facets", "POST /api/facets", "POST /api/facets/{str}",
                              "DELETE /api/facets/{str}", "POST /api/facets/{str}/values",
                              "POST /api/facets/values/{str}", "DELETE /api/facets/values/{str}",
                              "POST /api/facets/presets/{str}", "GET /api/facets/counts",
                              "GET /api/tracks/folders", "GET /api/tracks/collection-gaps", "POST /api/recommend",
                              "POST /api/recommend/score",
                              "POST /api/tracks/{str}/bpm", "DELETE /api/tracks/{str}/bpm",
                              "GET /api/sets/{str}/transitions", "POST /api/sets/{str}/transitions",
                              "DELETE /api/sets/{str}/transitions/{str}/{str}",
                              "GET /api/sets/{str}/transitions/elsewhere", "POST /api/transitions/auto",
                              "POST /api/mix-debrief/samples", "GET /api/mix-debrief/report/{str}",
                              "POST /api/mix-debrief/preview/{str}", "POST /api/mix-debrief/write",
                              "GET /api/mix-debrief/unlinked", "DELETE /api/mix-debrief/logs/{str}",
                              "GET /api/history", "GET /api/history/stats", "POST /api/history/plays", "POST /api/history/plays/{str}",
                              "POST /api/history/delete", "POST /api/history/save-set",
                              "POST /api/recordings/start", "POST /api/recordings/{str}/chunk",
                              "POST /api/recordings/{str}/stop",
                              "GET /api/recordings/files", "GET /api/recordings/files/{str}/tracklist",
                              "GET /api/recordings/files/{str}/envelope", "POST /api/recordings/files/{str}/video",
                              "GET /api/recordings/art", "POST /api/recordings/art", "GET /api/recordings/art/{str}",
                              "DELETE /api/recordings/art/{str}",
                              "GET /api/recordings/video", "DELETE /api/recordings/video",
                              "GET /api/recordings/reviews", "GET /api/recordings/reviews/{str}",
                              "POST /api/recordings/reviews/{str}", "GET /api/recordings/review-job",
                              "DELETE /api/recordings/review-job",
                              "GET /api/searches/membership",
                              "POST /api/playlist-import/preview", "POST /api/playlist-import/create",
                              "GET /api/deck-rescue", "POST /api/deck-rescue", "DELETE /api/deck-rescue",
                              "GET /api/duplicates/moved", "POST /api/duplicates/moved/merge",
                              "GET /api/duplicates/replace", "POST /api/duplicates/replace",
                              "DELETE /api/sets/{str}", "POST /api/scan/analyze/{str}/stop",
                              "GET /api/sets/{str}/story",
                              "GET /api/sets/{str}/order-proposal", "POST /api/sets/{str}/order-proposal/save",
                              "GET /api/sets/summary", "POST /api/sets/{str}", "POST /api/set-plan", "POST /api/set-plan/create",
                              "GET /api/identity/automatic-links", "GET /api/identity/automatic-links/review",
                              "POST /api/identity/automatic-links/undo",
                              "GET /api/llm-settings", "POST /api/llm-settings", "DELETE /api/llm-settings/api-key",
                              "POST /api/llm-settings/test", "POST /api/artists/enrich/{str}/stop",
                              "GET /api/names/status", "POST /api/names/switch", "POST /api/names/run",
                              "GET /api/names/tracks/{str}", "GET /api/names/questions", "GET /api/names/answers",
                              "POST /api/names/answers", "POST /api/names/answers/{str}/undo",
                              "POST /api/names/tracks/{str}/correct", "POST /api/names/tracks/{str}/artist-split",
                              "POST /api/names/accept",
                              "POST /api/names/acknowledge", "GET /api/names/review",
                              "GET /api/artists/names",
                              "GET /api/tracks/{str}/grid-measured",
                              "GET /api/taste-conversions", "POST /api/taste-conversions/{str}",
                              "POST /api/taste-conversions/batches/{str}/undo",
                              "POST /api/scan/{str}/stop", "GET /api/scan/analysis-pending", "GET /api/scan/analysis-parts", "GET /api/library-removal", "POST /api/library-removal", "GET /api/backups", "POST /api/backups/{str}/restore", "DELETE /api/backups/outcome",
                              "POST /api/import/traktor", "GET /api/import/traktor",
                              "POST /api/tracks/batch-profile/{str}/undo", "POST /api/export/rekordbox",
                              "POST /api/tracks/{str}/key", "DELETE /api/tracks/{str}/key",
                              "GET /api/export-folder", "POST /api/export-folder", "DELETE /api/export-folder",
                              "GET /api/tracks/{str}/similar",
                              "GET /api/tracks/{str}/similar-order",
                              "GET /api/quality/replace-list", "POST /api/quality/ignore",
                              "POST /api/quality/replace-list/export", "GET /api/quality/previews",
                              "GET /api/tracks/{str}/rating-hints",
                              "GET /api/sound-families",
                              "GET /api/sets/{str}/gig-check", "GET /api/sets/{str}/gig-copy/plan", "POST /api/sets/{str}/gig-copy", "GET /api/gig-copy", "POST /api/gig-copy/stop", "POST /api/gig-copy/pick",
                              "GET /api/now-playing", "POST /api/now-playing", "POST /api/osc-out",
                              "GET /api/music-mirror", "POST /api/music-mirror/destination", "POST /api/music-mirror/run", "POST /api/music-mirror/stop",
                              "GET /api/milkdrop", "GET /api/milkdrop/presets", "GET /api/milkdrop/presets/{str}",
                              "GET /api/milkdrop/textures", "GET /api/milkdrop/textures/{str}",
                              "POST /api/milkdrop/favourites", "POST /api/milkdrop/download", "GET /api/milkdrop/job",
                              "DELETE /api/milkdrop/job",
                              "POST /api/tracks/{str}/drop-verdict", "DELETE /api/tracks/{str}/drop-verdict",
                              "GET /api/drop-learning", "POST /api/drop-learning/adopt", "POST /api/drop-learning/revert",
                              "POST /api/identity/activate",
                              "GET /api/streaming/accounts", "POST /api/streaming/accounts", "POST /api/streaming/accounts/{str}",
                              "GET /api/streaming/likes-snapshots", "POST /api/streaming/imports/check",
                              "POST /api/streaming/imports/apply", "GET /api/streaming/imports/apply/{str}",
                              "GET /api/identity/places", "GET /api/identity/lists", "GET /api/identity/list"}
    assert {additions[k]["verification_owner"] for k in additions if k != key} == {
        "djay_import", "waveform_detail", "waveform_density", "track_downbeat", "facets", "triage", "manual_bpm",
        "set_transitions", "track_structure", "waveform_strip", "recommendations", "play_history",
        "library_grouping", "set_recording", "set_video", "recording_review", "deck_rescue", "relink", "sets",
        "analysis_stop", "set_story", "set_reorder",
        "automatic_links", "llm_settings", "artist_research_stop", "names_show", "names_decisions",
        "search_suggestions",
        "measured_facts", "collection_gaps", "taste_conversions", "scan_stop", "analysis_pending", "library_removal", "backup_restore",
        "traktor_import", "bulk_edit_undo", "manual_key",
        "export_folder", "sound_similarity", "replace_list",
        "rating_hints",
        "sound_families",
        "gig_prep",
        "now_playing", "rekordbox_export", "osc_out",
        "music_mirror", "milkdrop", "drop_learning", "mix_debrief", "identity_activation", "streaming_file_import",
        "library_places", "library_lists"}
    assert {additions[k]["desktop_guard"] for k in additions if k.startswith(("POST", "DELETE"))} == {"allow_shared"}
    followup = additions[key]
    assert followup["desktop_guard"] == "read_source_cache_only"
    assert followup["verification_owner"] == "playback_loudness"
    assert followup["oracle"].startswith("backend/tests/test_playback_loudness.py::")
    only = inventory.DESKTOP_ONLY_ROUTES if profile == "desktop-core" else []
    report = inventory.compare_runtime(baseline, baseline["routes"] + only + [followup], profile)
    assert report["followup_present"] == [key]
    assert report["planned_present"] == []
    assert baseline == original
    assert len(baseline["routes"]) == 104 and len(baseline["planned_routes"]) == 9
    assert len(acceptance["routes"]) == 104 and len(acceptance["planned_routes"]) == 9


@pytest.mark.parametrize("method,path", [
    ("POST", "/api/tracks/{id}/playback-loudness"),
    ("GET", "/api/tracks/{id}/playback-loudness/new"),
    ("GET", "/api/tracks/{id}/unreviewed-analysis"),
    ("GET", "/api/tracks/{id:path}/playback-loudness"),
])
@pytest.mark.parametrize("profile", ["web", "desktop-core"])
def test_followup_classification_does_not_allow_neighboring_routes(method, path, profile):
    baseline, _ = documents()
    only = inventory.DESKTOP_ONLY_ROUTES if profile == "desktop-core" else []
    actual = baseline["routes"] + only + [{"method": method, "path": path}]
    with pytest.raises(ValueError, match=r"missing=\[\]; unclassified="):
        inventory.compare_runtime(baseline, actual, profile)


@pytest.mark.parametrize("change", ["owner", "guard", "profile", "oracle", "overlap"])
def test_followup_requires_owner_source_cache_guard_both_profiles_and_real_oracle(monkeypatch, change):
    baseline, acceptance = documents()
    followups = deepcopy(inventory.FOLLOWUP_ROUTES)
    followup = followups[0]
    if change == "owner":
        followup["verification_owner"] = ""
    elif change == "guard":
        followup["desktop_guard"] = "allow_shared"
    elif change == "profile":
        followup["profiles"] = ["web"]
    elif change == "oracle":
        followup["oracle"] = "backend/tests/test_playback_loudness.py::test_does_not_exist"
    elif change == "overlap":
        followup.update(method=baseline["routes"][0]["method"], path=baseline["routes"][0]["path"])
    monkeypatch.setattr(inventory, "FOLLOWUP_ROUTES", followups)
    with pytest.raises(ValueError):
        inventory.validate_inventory(baseline, acceptance)


def test_web_runtime_discovery_uses_private_storage_and_keeps_parent_settings(monkeypatch):
    # Poisoned inherited settings must be discarded in the isolated child.
    monkeypatch.setenv("CRATEMIND_DB_PATH", "/must-never-open-real-catalog.sqlite")
    monkeypatch.setenv("CRATEMIND_IDENTITY_DB_PATH", "/must-never-open-real-identity.sqlite")
    baseline, _ = documents()
    routes = inventory.discover_runtime("web")
    assert inventory.compare_runtime(baseline, routes, "web")["observed_routes"] >= 104
    import os

    assert os.environ["CRATEMIND_DB_PATH"] == "/must-never-open-real-catalog.sqlite"


@pytest.fixture
def parity_client(request, monkeypatch):
    # Existing client fixture owns a private catalog/root. Clear inherited pairing/profile
    # overrides before its lifespan so backups can never attach a user's identity DB.
    for name in ("CRATEMIND_IDENTITY_DB_PATH", "CRATEMIND_DATASET_ROOT"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("CRATEMIND_RUNTIME_PROFILE", "web")
    # conftest already disables backend/.env and `client` clears the settings cache.
    # Never swap get_settings here: create_app() captures it, so an app.main first
    # imported by this fixture kept the stale replacement for every later test.
    return request.getfixturevalue("client")


def test_generated_catalog_fixture_retains_mutations_and_stored_results(parity_client, tmp_path):
    from sqlmodel import Session, select

    from app import db as dbmod
    from app.models import (
        PlayEvent,
        SoundCloudTrack,
        Track,
        TrackCue,
        TrackDJProfile,
        TrackPairNote,
        TrackSoundCloudMatch,
        TrackTag,
    )
    from tests.conftest import make_wav

    client = parity_client
    state = json.loads((FIXTURES / "catalog_state.json").read_text())
    originals = {}
    with Session(dbmod.get_engine()) as session:
        for values in state["tracks"]:
            path = make_wav(tmp_path / "generated-audio" / values["file_name"])
            originals[path] = (path.read_bytes(), path.stat().st_mtime_ns)
            session.add(Track.model_validate({**values, "absolute_path": str(path)}))
        session.add(SoundCloudTrack.model_validate(state["provider_snapshot"]))
        session.commit()
        session.add(TrackSoundCloudMatch.model_validate({
            **state["provider_match"], "track_id": 1, "soundcloud_track_id": 9001,
        }))
        session.commit()

    def call(method, path, body=None):
        response = client.request(method, path, json=body)
        assert response.status_code in {200, 201}, response.text
        return response.json()

    cue = call("POST", "/api/tracks/1/cues", state["cue"])
    tag = call("POST", "/api/tags", state["tag"])
    call("POST", "/api/tracks/1/tags", {"tag_id": tag["id"]})
    call("PATCH", "/api/tracks/1/profile", state["profile"])
    dj_set = call("POST", "/api/sets", state["set"])
    for track_id in (1, 2):
        call("POST", f"/api/sets/{dj_set['id']}/tracks", {"track_id": track_id})
    call("PATCH", f"/api/sets/{dj_set['id']}/tracks/reorder", {"ordered_track_ids": [2, 1]})
    pair = call("POST", "/api/pair-notes", {
        **state["pair_note"], "from_track_id": 1, "to_track_id": 2,
    })
    call("POST", "/api/tracks/1/play", {**state["play"], "set_id": dj_set["id"]})
    detail = call("GET", "/api/tracks/1")
    assert all(detail["track"][key] == value for key, value in state["tracks"][0].items())
    assert all(detail["profile"][key] == value for key, value in state["profile"].items())
    assert detail["tags"] == [tag]
    assert detail["soundcloud"]["track"]["soundcloud_track_id"] == 9001
    assert call("GET", "/api/tracks/1/cues") == [cue]
    assert call("GET", "/api/pair-notes?track_id=1") == [pair]
    ordered = call("GET", f"/api/sets/{dj_set['id']}")
    assert [item["track"]["id"] for item in ordered["tracks"]] == [2, 1]
    # Reopen the database: validate durable values, not just echoed response bodies.
    with Session(dbmod.get_engine()) as session:
        assert session.get(TrackCue, cue["id"]).label == state["cue"]["label"]
        assert session.get(TrackDJProfile, 1).human_confirmed
        assert session.get(TrackTag, (1, tag["id"])) is not None
        assert session.get(TrackPairNote, pair["id"]).notes == state["pair_note"]["notes"]
        assert session.get(Track, 1).play_count == 1
        assert len(session.exec(select(PlayEvent)).all()) == 1
        assert session.get(SoundCloudTrack, 9001).raw_json == state["provider_snapshot"]["raw_json"]
        assert session.get(TrackSoundCloudMatch, 1).confirmed_at == "2026-01-01"
    assert all((path.read_bytes(), path.stat().st_mtime_ns) == original
               for path, original in originals.items())


def test_generated_identity_decisions_survive_reopen(tmp_path):
    from app.services import canonical_library as canonical
    from app.services import manual_identity
    from tests.test_canonical import entity, fixture_db, put

    pairs = json.loads((FIXTURES / "catalog_state.json").read_text())["identity_pairs"]
    db = fixture_db()
    try:
        for pair in pairs.values():
            for sid in pair:
                put(db, entity(sid, "local"))
        canonical.promote(db)
        db.commit()
        left, right = pairs["accepted"]
        preview = manual_identity.comparison(db, left, right)
        manual_identity.link(db, left, right, preview["token"], left, mirror_legacy=False)
        db.commit()
        left, right = pairs["rejected"]
        preview = manual_identity.comparison(db, left, right)
        manual_identity.reject(db, left, right, preview["token"])
        db.commit()
        path = tmp_path / "generated-identity.sqlite"
        with sqlite3.connect(path) as destination:
            db.backup(destination)
    finally:
        db.close()
    with sqlite3.connect(path) as restored:
        accepted = restored.execute(
            "SELECT left_id,right_id,acceptance_mode,revoked_at FROM identity_acceptances",
        ).fetchall()
        assert accepted == [(*pairs["accepted"], "human", None)]
        assert restored.execute(
            "SELECT left_id,right_id,reason FROM canonical_blocks",
        ).fetchall() == [(*pairs["rejected"], "human_rejection")]
        assert {row[0] for row in restored.execute("SELECT action FROM canonical_events")} >= {
            "human_identity_link", "human_identity_rejection",
        }
