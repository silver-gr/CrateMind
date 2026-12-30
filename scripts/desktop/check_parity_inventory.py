#!/usr/bin/env python3
"""Validate migration scope; inventory coverage is not behavioral parity.

The default check is stdlib-only and never imports the backend. Optional runtime
discovery imports an app in a child process with private temporary settings; it
does not enter the lifespan, execute handlers, start jobs, or scan any library.
"""
from __future__ import annotations

import argparse
import ast
import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BASELINE = ROOT / "docs/superpowers/specs/2026-10-27-tauri-parity-baseline.json"
ACCEPTANCE = ROOT / "backend/tests/fixtures/desktop_parity/acceptance.json"
BASELINE_COMMIT = "f71dc17ac596732ab14c3e81d9fe984210733c62"
# Authenticated native-supervisor readiness, not a public product API contract.
INTERNAL_DESKTOP_ROUTES = {"GET /api/desktop/health"}
# Separately authorized product work after the approved migration scope. Never
# append these to the historical 104-route capture or its nine migration tasks.
FOLLOWUP_ROUTES = [{
    "method": "GET",
    "path": "/api/tracks/{track_id}/playback-loudness",
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "read_source_cache_only",
    "verification_owner": "playback_loudness",
    "oracle": ("backend/tests/test_playback_loudness.py::"
               "test_route_status_shape_missing_source_busy_and_stored_measurement"),
}, {
    "method": "GET",
    "path": "/api/tracks/{track_id}/waveform/detail",
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "read_source_cache_only",
    "verification_owner": "waveform_detail",
    "oracle": "backend/tests/test_waveform_detail.py::test_route_etag_304_and_cache_headers",
}, {
    "method": "GET",
    "path": "/api/tracks/{track_id}/waveform/density",
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "read_source_cache_only",
    "verification_owner": "waveform_density",
    "oracle": "backend/tests/test_waveform_density.py::test_route_density_geometry_busy_etag_and_stale_detail",
}, {
    "method": "GET",
    "path": "/api/tracks/{track_id}/beatgrid",
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "read_source_cache_only",
    "verification_owner": "djay_import",
    "oracle": "backend/tests/test_djay_import.py::test_beatgrid_route_returns_stored_grid_or_404",
}, {
    "method": "GET",
    "path": "/api/import/djay",
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "read_source_cache_only",
    "verification_owner": "djay_import",
    "oracle": "backend/tests/test_djay_import.py::test_import_job_end_to_end_and_remove",
}, {
    # Mutations act only on CrateMind's own track_beatgrids table; djay's files
    # are only ever read (library from a private copy, plists in place).
    "method": "POST",
    "path": "/api/import/djay",
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "allow_shared",
    "verification_owner": "djay_import",
    "oracle": "backend/tests/test_djay_import.py::test_import_job_end_to_end_and_remove",
}, {
    "method": "DELETE",
    "path": "/api/import/djay",
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "allow_shared",
    "verification_owner": "djay_import",
    "oracle": "backend/tests/test_djay_import.py::test_remove_deletes_only_djay_rows_and_is_rejected_while_busy",
}, {
    # The Settings card's last report and count: catalog reads only, Traktor's folder is not looked for.
    "method": "GET",
    "path": "/api/import/traktor",
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "read_source_cache_only",
    "verification_owner": "traktor_import",
    "oracle": "backend/tests/test_traktor_import.py::test_route_imports_keys_and_is_refused_while_busy",
}, {
    # Writes only tracks.key_traktor (and one audit row); Traktor's collection.nml is only
    # ever read from a private copy, never written, moved or locked.
    "method": "POST",
    "path": "/api/import/traktor",
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "allow_shared",
    "verification_owner": "traktor_import",
    "oracle": "backend/tests/test_traktor_import.py::test_route_imports_keys_and_is_refused_while_busy",
}, {
    # Mutations act only on CrateMind's own track_downbeats table.
    "method": "GET",
    "path": "/api/tracks/{track_id}/downbeat",
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "read_source_cache_only",
    "verification_owner": "track_downbeat",
    "oracle": "backend/tests/test_track_downbeat.py::test_downbeat_round_trip_and_validation",
}, {
    "method": "POST",
    "path": "/api/tracks/{track_id}/downbeat",
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "allow_shared",
    "verification_owner": "track_downbeat",
    "oracle": "backend/tests/test_track_downbeat.py::test_downbeat_round_trip_and_validation",
}, {
    "method": "DELETE",
    "path": "/api/tracks/{track_id}/downbeat",
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "allow_shared",
    "verification_owner": "track_downbeat",
    "oracle": "backend/tests/test_track_downbeat.py::test_downbeat_round_trip_and_validation",
}, {
    # Read-only: the sections and phrase lines the analysis stored in CrateMind's own track_structures table.
    "method": "GET",
    "path": "/api/tracks/{track_id}/structure",
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "read_source_cache_only",
    "verification_owner": "track_structure",
    "oracle": "backend/tests/test_track_structure.py::test_structure_routes_serve_stored_rows_only",
}, {
    "method": "GET",
    "path": "/api/tracks/structures",
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "read_source_cache_only",
    "verification_owner": "track_structure",
    "oracle": "backend/tests/test_track_structure.py::test_structure_routes_serve_stored_rows_only",
}, {
    # Read-only: «Παρόμοιος ήχος», the nearest sounds among the vectors the analysis stored in track_sounds.
    "method": "GET",
    "path": "/api/tracks/{track_id}/similar",
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "read_source_cache_only",
    "verification_owner": "sound_similarity",
    "oracle": "backend/tests/test_sound_similarity.py::test_similar_route",
}, {
    # Read-only: the Library's «Ταξινόμηση κατά ήχο», every comparable track id nearest first from the stored vectors.
    "method": "GET",
    "path": "/api/tracks/{track_id}/similar-order",
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "read_source_cache_only",
    "verification_owner": "sound_similarity",
    "oracle": "backend/tests/test_sound_similarity.py::test_similar_order_route",
}, {
    # Read-only: «Προτάσεις από τον ήχο», a suggested band from the stored sound vectors and ratings; writes nothing.
    "method": "GET",
    "path": "/api/tracks/{track_id}/rating-hints",
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "read_source_cache_only",
    "verification_owner": "rating_hints",
    "oracle": "backend/tests/test_rating_hints.py::test_rating_hints_route_reads_only",
}, {
    # Read-only: «Οικογένειες ήχου», the families the analysis stored on track_sounds and the facts that name them.
    "method": "GET",
    "path": "/api/sound-families",
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "read_source_cache_only",
    "verification_owner": "sound_families",
    "oracle": "backend/tests/test_sound_families.py::test_route_serves_the_stored_families",
}, {
    # Read-only: «Κενά συλλογής», the playable tracks by key x tempo and energy x sub-genre, plus two track lists.
    "method": "GET",
    "path": "/api/tracks/collection-gaps",
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "read_source_cache_only",
    "verification_owner": "collection_gaps",
    "oracle": "backend/tests/test_collection_gaps.py::test_route_answers_the_report_and_writes_nothing",
}, {
    # Read-only: the list's mini waveforms, reduced from the detail waveforms already in the waveform cache; no decode.
    "method": "GET",
    "path": "/api/tracks/waveform-strips",
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "read_source_cache_only",
    "verification_owner": "waveform_strip",
    "oracle": "backend/tests/test_waveform_strip.py::test_route_serves_stored_strips_only",
}, {
    # Read-only: whether CrateMind's own track_beatgrids row exists for the track (measured, with or without a grid).
    "method": "GET",
    "path": "/api/tracks/{track_id}/grid-measured",
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "read_source_cache_only",
    "verification_owner": "measured_facts",
    "oracle": "backend/tests/test_measured_facts.py::test_grid_measured_route_tells_never_measured_from_no_grid",
}, {
    # Manual «×½ / ×2» fix: writes only the CrateMind consensus columns plus an
    # audit row; never tags, audio or djay data.
    "method": "POST",
    "path": "/api/tracks/{track_id}/bpm",
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "allow_shared",
    "verification_owner": "manual_bpm",
    "oracle": "backend/tests/test_manual_bpm.py::test_desktop_core_routes_without_dsp",
}, {
    "method": "DELETE",
    "path": "/api/tracks/{track_id}/bpm",
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "allow_shared",
    "verification_owner": "manual_bpm",
    "oracle": "backend/tests/test_manual_bpm.py::test_reset_recomputes_auto",
}, {
    # A key picked by hand: writes only tracks.key_manual plus an audit row; never tags, audio, or
    # djay's or Traktor's data.
    "method": "POST",
    "path": "/api/tracks/{track_id}/key",
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "allow_shared",
    "verification_owner": "manual_key",
    "oracle": "backend/tests/test_manual_key.py::test_desktop_core_key_routes_without_dsp",
}, {
    "method": "DELETE",
    "path": "/api/tracks/{track_id}/key",
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "allow_shared",
    "verification_owner": "manual_key",
    "oracle": "backend/tests/test_manual_key.py::test_a_reset_empties_only_the_column_and_the_automatic_rule_decides_again",
}, {
    # Read-only folder list for the triage queue's folder picker.
    "method": "GET",
    "path": "/api/tracks/folders",
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "read_source_cache_only",
    "verification_owner": "triage",
    "oracle": "backend/tests/test_triage_routes.py::test_folders_route_groups_normalised_parents",
}, {
    # Library «Ομαδοποίηση» by crates: each crate's track ids; reads only
    # CrateMind's own saved_searches and track tables.
    "method": "GET",
    "path": "/api/searches/membership",
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "read_source_cache_only",
    "verification_owner": "library_grouping",
    "oracle": "backend/tests/test_saved_search_membership.py::test_membership_returns_crate_ids_in_list_order",
}, {
    # Flow Finder's next-track / bridge suggestions without a set; read-only scoring.
    "method": "POST",
    "path": "/api/recommend",
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "allow_shared",
    "verification_owner": "recommendations",
    "oracle": "backend/tests/test_recommender_paging.py::test_recommend_route_needs_no_set_and_caps_at_96",
}, {
    # The same scoring for the tracks named, without a limit; read-only.
    "method": "POST",
    "path": "/api/recommend/score",
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "allow_shared",
    "verification_owner": "recommendations",
    "oracle": "backend/tests/test_recommend_score.py::test_score_route",
}] + [{
    # User vocabularies: writes touch only CrateMind's own facets/tags/track_tags.
    "method": method,
    "path": path,
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "read_source_cache_only" if method == "GET" else "allow_shared",
    "verification_owner": "facets",
    "oracle": "backend/tests/test_facet_routes.py::test_facet_routes_crud_and_counts",
} for method, path in (
    ("GET", "/api/facets"),
    ("POST", "/api/facets"),
    ("POST", "/api/facets/{facet_id}"),
    ("DELETE", "/api/facets/{facet_id}"),
    ("POST", "/api/facets/{facet_id}/values"),
    ("POST", "/api/facets/values/{value_id}"),
    ("DELETE", "/api/facets/values/{value_id}"),
    ("POST", "/api/facets/presets/{name}"),
    ("GET", "/api/facets/counts"),
)] + [{
    # Per-set transitions: writes touch only CrateMind's own set_transitions
    # rows plus an audit row; playback and audio files are never involved.
    "method": method,
    "path": path,
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "read_source_cache_only" if method == "GET" else "allow_shared",
    "verification_owner": "set_transitions",
    "oracle": oracle,
} for method, path, oracle in (
    ("GET", "/api/sets/{set_id}/transitions",
     "backend/tests/test_set_transitions.py::test_list_returns_auto_for_unsaved_pairs"),
    ("POST", "/api/sets/{set_id}/transitions",
     "backend/tests/test_set_transitions.py::test_upsert_round_trip_and_validation"),
    ("DELETE", "/api/sets/{set_id}/transitions/{from_track_id}/{to_track_id}",
     "backend/tests/test_set_transitions.py::test_delete_resets_to_auto"),
    ("GET", "/api/sets/{set_id}/transitions/elsewhere",
     "backend/tests/test_set_transitions_carry.py::test_newest_wins_and_the_same_set_is_excluded"),
    ("POST", "/api/transitions/auto", "backend/tests/test_automix.py::test_plan_resolves_auto_for_each_neighbour_pair_and_writes_nothing"),
)] + [{
    # Set deletion: removes only CrateMind's own sets, set_tracks and
    # set_transitions rows, unlinks play_events and adds an audit row; tracks,
    # taste data and audio files are never touched.
    "method": "DELETE",
    "path": "/api/sets/{set_id}",
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "allow_shared",
    "verification_owner": "sets",
    "oracle": "backend/tests/test_set_delete.py::test_delete_removes_set_rows_and_transitions_and_keeps_the_rest",
}] + [{
    # «Διαχείριση sets»: the summary reads CrateMind's own sets, set_tracks and
    # tracks; the rename changes only a set's title and adds an audit row.
    "method": method,
    "path": path,
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "read_source_cache_only" if method == "GET" else "allow_shared",
    "verification_owner": "sets",
    "oracle": oracle,
} for method, path, oracle in (
    ("GET", "/api/sets/summary",
     "backend/tests/test_set_manage.py::test_summary_lists_every_set_with_track_count_and_length"),
    ("POST", "/api/sets/{set_id}", "backend/tests/test_set_manage.py::test_rename_changes_only_the_title_and_audits"),
)] + [{
    # Playlist import also supports saved searches with fixed membership.
    # «Αυτόματο set»: the plan only reads the catalog (the recommender's scoring); the create makes a NEW set
    # with its set_tracks and an audit row, never touching an existing set, tracks or audio files.
    "method": "POST",
    "path": path,
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "allow_shared",
    "verification_owner": "sets",
    "oracle": oracle,
} for path, oracle in (
    ("/api/playlist-import/preview", "backend/tests/test_playlist_import.py::test_preview_only_reads_and_explains"),
    ("/api/playlist-import/create", "backend/tests/test_playlist_import.py::test_create_set_and_crate_from_one_playlist"),
    ("/api/set-plan", "backend/tests/test_set_planner.py::test_route_plans_and_refuses_therapy_and_bad_input"),
    ("/api/set-plan/create", "backend/tests/test_set_planner.py::test_create_saves_a_new_set_in_order_and_audits"),
)] + [{
    # Play history: writes touch only CrateMind's own play_events, the tracks'
    # play stats, sets/set_tracks and an audit row; never audio, tags or djay files.
    "method": method,
    "path": path,
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "read_source_cache_only" if method == "GET" else "allow_shared",
    "verification_owner": "play_history",
    "oracle": oracle,
} for method, path, oracle in (
    ("GET", "/api/history", "backend/tests/test_play_history.py::test_list_orders_pages_and_overlays_tracks"),
    ("GET", "/api/history/stats", "backend/tests/test_dj_stats.py::test_route_reads_and_writes_nothing"),
    ("POST", "/api/history/plays", "backend/tests/test_play_history.py::test_create_logs_play_and_bumps_stats"),
    ("POST", "/api/history/plays/{play_id}",
     "backend/tests/test_play_history.py::test_update_is_monotonic_and_keeps_counts"),
    ("POST", "/api/history/delete", "backend/tests/test_play_history.py::test_delete_recomputes_stats_and_audits"),
    ("POST", "/api/history/save-set", "backend/tests/test_play_history.py::test_save_set_orders_and_dedupes"),
)] + [{
    # Set recording: creates new WAV or AAC files only in the guarded export folder;
    # never audio sources, tags, the catalog or djay files.
    "method": "POST",
    "path": path,
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "allow_shared",
    "verification_owner": "set_recording",
    "oracle": oracle,
} for path, oracle in (
    ("/api/recordings/start", "backend/tests/test_recordings.py::test_round_trip_writes_a_valid_wav_in_the_export_folder"),
    ("/api/recordings/{rid}/chunk",
     "backend/tests/test_recordings.py::test_retry_is_idempotent_and_a_gap_or_bad_length_is_refused"),
    ("/api/recordings/{rid}/stop", "backend/tests/test_recordings.py::test_round_trip_writes_a_valid_wav_in_the_export_folder"),
)] + [{
    # «Πακέτο για YouTube»: reads chapters from play_events and decodes recordings from the export folder,
    # with envelopes cached beside the catalog in its cache directory. Artwork is kept in the app's local
    # set-video-art folder. Renders create new files in the guarded export folder and only read the recordings.
    "method": method,
    "path": path,
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "read_source_cache_only" if method == "GET" else "allow_shared",
    "verification_owner": "set_video",
    "oracle": oracle,
} for method, path, oracle in (
    ("GET", "/api/recordings/files", "backend/tests/test_set_video.py::test_a_recording_keeps_its_start_beside_it_and_is_listed"),
    ("GET", "/api/recordings/files/{name}/tracklist",
     "backend/tests/test_set_video.py::test_tracklist_from_the_plays_heard_inside_the_recording"),
    ("GET", "/api/recordings/files/{name}/envelope",
     "backend/tests/test_set_video.py::test_envelope_reads_without_writing_to_export_folder"),
    ("POST", "/api/recordings/files/{name}/video",
     "backend/tests/test_set_video.py::test_the_route_stops_a_running_render"),
    ("GET", "/api/recordings/video", "backend/tests/test_set_video.py::test_the_route_stops_a_running_render"),
    ("DELETE", "/api/recordings/video", "backend/tests/test_set_video.py::test_the_route_stops_a_running_render"),
    ("GET", "/api/recordings/art", "backend/tests/test_set_video_art.py::test_art_routes_and_guards"),
    ("POST", "/api/recordings/art", "backend/tests/test_set_video_art.py::test_art_routes_and_guards"),
    ("GET", "/api/recordings/art/{id}", "backend/tests/test_set_video_art.py::test_art_routes_and_guards"),
    ("DELETE", "/api/recordings/art/{id}", "backend/tests/test_set_video_art.py::test_art_routes_and_guards"),
)] + [{
    # «Αναφορά ηχογράφησης» (services/recording_review.py): lists the recordings of the export folder, measures one
    # read-only with ffmpeg and keeps the measurement as a JSON file in CrateMind's own cache folder; the report reads
    # play_events. Never writes a recording, audio sources, tags, the catalog's rows or djay files.
    "method": method,
    "path": path,
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "read_source_cache_only" if method == "GET" else "allow_shared",
    "verification_owner": "recording_review",
    "oracle": oracle,
} for method, path, oracle in (
    ("GET", "/api/recordings/reviews",
     "backend/tests/test_recording_review.py::test_routes_measure_keep_and_report_with_the_plays"),
    ("GET", "/api/recordings/reviews/{name}",
     "backend/tests/test_recording_review.py::test_routes_measure_keep_and_report_with_the_plays"),
    ("POST", "/api/recordings/reviews/{name}",
     "backend/tests/test_recording_review.py::test_routes_measure_keep_and_report_with_the_plays"),
    ("GET", "/api/recordings/review-job",
     "backend/tests/test_recording_review.py::test_routes_refuse_a_bad_name_a_missing_file_and_a_second_job"),
    ("DELETE", "/api/recordings/review-job",
     "backend/tests/test_recording_review.py::test_the_stop_route_ends_a_review_under_way_and_keeps_nothing"),
)] + [{
    "method": method,
    "path": "/api/mix-debrief" + path,
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "read_source_cache_only" if method == "GET" else "allow_shared",
    "verification_owner": "mix_debrief",
    "oracle": "backend/tests/test_mix_debrief.py::" + oracle,
} for method, path, oracle in (
    ("POST", "/samples", "test_append_and_loss"),
    ("GET", "/report/{play_id}", "test_report_matches_members_and_reads_only_measured_reviews"),
    ("POST", "/preview/{play_id}", "test_written_preview_and_confirmed_send"),
    ("POST", "/write", "test_written_preview_and_confirmed_send"),
    ("GET", "/unlinked", "test_history_availability_and_confirmed_delete"),
    ("DELETE", "/logs/{log_id}", "test_history_availability_and_confirmed_delete"),
)] + [{
    # Deck rescue: one JSON file in CrateMind's own cache folder; never the
    # catalog, audio, tags or djay files.
    "method": method,
    "path": "/api/deck-rescue",
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "read_source_cache_only" if method == "GET" else "allow_shared",
    "verification_owner": "deck_rescue",
    "oracle": "backend/tests/test_deck_rescue.py::test_round_trip_writes_one_file_in_the_cache_folder",
} for method in ("GET", "POST", "DELETE")] + [{
    # Moved tracks (review-only relink): the list is read-only; the merge moves
    # CrateMind's own rows from a missing track to its confirmed new row and
    # adds an audit row. Audio files, tags and djay files are never touched.
    "method": method,
    "path": path,
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "read_source_cache_only" if method == "GET" else "allow_shared",
    "verification_owner": "relink",
    "oracle": oracle,
} for method, path, oracle in (
    ("GET", "/api/duplicates/moved", "backend/tests/test_relink.py::test_moved_and_retagged_track_is_offered"),
    ("POST", "/api/duplicates/moved/merge",
     "backend/tests/test_relink.py::test_confirmed_merge_keeps_profile_tags_sets_and_plays"),
)] + [{
    # «Αντικατάσταση αρχείου»: the preview reads the catalog and decodes the two files to measure the offset; the
    # write takes a backup, moves CrateMind's own rows to the new file's track and drops the old row. No audio
    # file, tag or DJ-app file is written.
    "method": method,
    "path": "/api/duplicates/replace",
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "read_source_cache_only" if method == "GET" else "allow_shared",
    "verification_owner": "relink",
    "oracle": oracle,
} for method, oracle in (
    ("GET", "backend/tests/test_replace_file.py::test_preview_counts_what_moves_and_gives_the_offset"),
    ("POST", "backend/tests/test_replace_file.py::test_the_work_moves_to_the_new_file_at_the_measured_offset"),
)] + [{
    # Stop a running BPM/key analysis: touches a stop file beside the job's plan
    # file in the temp folder; finished tracks stay saved. No audio, tags or djay files.
    "method": "POST",
    "path": "/api/scan/analyze/{job_id}/stop",
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "allow_shared",
    "verification_owner": "analysis_stop",
    "oracle": "backend/tests/test_analysis_stop.py::test_stop_route_asks_only_the_running_analysis_to_stop",
}] + [{
    # «Διακοπή» of a running scan: sets an in-memory flag the walk reads before each file, and touches the
    # stop file of its new-track analysis child. What was read stays saved and a walk that did not finish
    # marks nothing missing. No audio, tags or djay files.
    "method": "POST",
    "path": "/api/scan/{job_id}/stop",
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "allow_shared",
    "verification_owner": "scan_stop",
    "oracle": "backend/tests/test_scan_upkeep.py::test_stop_route_asks_only_the_running_scan_to_stop",
}, {
    # How many tracks wait for «BPM + Key · μόνο νέα»: one count over the catalog; reads no file, stores nothing.
    "method": "GET",
    "path": "/api/scan/analysis-pending",
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "read_source_cache_only",
    "verification_owner": "analysis_pending",
    "oracle": "backend/tests/test_scan_upkeep.py::test_pending_route_and_its_cost_on_a_large_library",
}, {
    # What waits in each part of «Ανάλυση · μόνο νέα»: counts over the catalog and the headers of the list-waveform
    # cache files; no audio file is touched, stores nothing.
    "method": "GET",
    "path": "/api/scan/analysis-parts",
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "read_source_cache_only",
    "verification_owner": "analysis_pending",
    "oracle": "backend/tests/test_analysis_parts.py::test_the_parts_route",
}] + [{
    # «Διακοπή» of a running artist research job: sets an in-memory flag; the job starts no
    # new provider call and keeps what came back. Writes nothing itself. No audio, tags or djay files.
    "method": "POST",
    "path": "/api/artists/enrich/{job_id}/stop",
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "allow_shared",
    "verification_owner": "artist_research_stop",
    "oracle": "backend/tests/test_artist_research_again.py::test_stop_route_stops_only_a_running_artist_job",
}] + [{
    # «Η αφήγηση του set»: reads the set's rows and measured fields; stores nothing.
    "method": "GET",
    "path": "/api/sets/{set_id}/story",
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "read_source_cache_only",
    "verification_owner": "set_story",
    "oracle": "backend/tests/test_set_story.py::test_story_route_reads_the_set_in_order",
}] + [{
    # «Βελτίωση σειράς»: the proposal reads the set's rows, profiles and pair notes and stores nothing; the save
    # creates a NEW set (sets, set_tracks) and an audit row, never changing the original. No audio, tags or djay files.
    "method": method,
    "path": path,
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "read_source_cache_only" if method == "GET" else "allow_shared",
    "verification_owner": "set_reorder",
    "oracle": oracle,
} for method, path, oracle in (
    ("GET", "/api/sets/{set_id}/order-proposal",
     "backend/tests/test_set_order_proposal.py::test_proposal_route_reads_only_and_improves_the_keys"),
    ("POST", "/api/sets/{set_id}/order-proposal/save",
     "backend/tests/test_set_order_proposal.py::test_save_route_makes_a_new_set_and_leaves_the_original"),
)] + [{
    # Automatic source links: the lists read the identity catalog; an undo revokes
    # only a ledger row an automatic rule wrote (a pair of remote records too) and
    # restores the recordings as they were. Never audio, tags or djay files.
    "method": method,
    "path": path,
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "read_source_cache_only" if method == "GET" else "allow_shared",
    "verification_owner": "automatic_links",
    "oracle": oracle,
} for method, path, oracle in (
    ("GET", "/api/identity/automatic-links", "backend/tests/test_auto_link.py::test_desktop_lists_automatic_links_and_folds"),
    ("GET", "/api/identity/automatic-links/review",
     "backend/tests/test_auto_link.py::test_desktop_lists_automatic_links_and_folds"),
    ("POST", "/api/identity/automatic-links/undo",
     "backend/tests/test_auto_link.py::test_desktop_may_undo_an_automatic_fold_between_two_remote_records"),
)] + [{
    # Settings «Μοντέλο τεχνητής νοημοσύνης»: one user-only file beside the app's
    # config, outside every dataset; no response returns the API key. The test
    # makes one GET to the configured provider. No catalog, audio, tags or djay files.
    "method": method,
    "path": path,
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "read_source_cache_only" if method == "GET" else "allow_shared",
    "verification_owner": "llm_settings",
    "oracle": oracle,
} for method, path, oracle in (
    ("GET", "/api/llm-settings", "backend/tests/test_llm_settings.py::test_no_route_returns_the_key"),
    ("POST", "/api/llm-settings", "backend/tests/test_llm_settings.py::test_save_writes_one_user_only_file_atomically"),
    ("DELETE", "/api/llm-settings/api-key", "backend/tests/test_llm_settings.py::test_delete_removes_only_the_key"),
    ("POST", "/api/llm-settings/test",
     "backend/tests/test_llm_settings.py::test_connection_route_uses_the_draft_and_the_saved_key"),
)] + [{
    # «Καθαρά ονόματα», stage 1 (api/names_status.py): the status, the switch, «Ενημέρωση ονομάτων» and one
    # track's why. Catalog rows only (name_decisions, track_names); no audio file, tag or djay file.
    "method": method,
    "path": path,
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "read_source_cache_only" if method == "GET" else "allow_shared",
    "verification_owner": "names_show",
    "oracle": oracle,
} for method, path, oracle in (
    ("GET", "/api/names/status",
     "backend/tests/test_names_show.py::test_status_counts_and_the_switch_refusal_while_a_track_is_unread"),
    ("POST", "/api/names/switch",
     "backend/tests/test_names_show.py::test_status_counts_and_the_switch_refusal_while_a_track_is_unread"),
    ("POST", "/api/names/run",
     "backend/tests/test_names_show.py::test_status_counts_and_the_switch_refusal_while_a_track_is_unread"),
    ("GET", "/api/names/tracks/{track_id}",
     "backend/tests/test_names_show.py::test_why_tells_the_rules_the_facts_the_question_and_the_decision"),
)] + [{
    # «Καθαρά ονόματα», stage 2 (api/names_decisions.py): questions, answers and their undo, a hand
    # correction, «Εντάξει» and «Άλλαξαν». Catalog rows only; no audio file, tag or djay file.
    "method": method,
    "path": path,
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "read_source_cache_only" if method == "GET" else "allow_shared",
    "verification_owner": "names_decisions",
    "oracle": oracle,
} for method, path, oracle in (
    ("GET", "/api/names/questions", "backend/tests/test_names_decisions.py::test_question_and_answer_routes"),
    ("GET", "/api/names/answers", "backend/tests/test_names_decisions.py::test_question_and_answer_routes"),
    ("POST", "/api/names/answers", "backend/tests/test_names_decisions.py::test_question_and_answer_routes"),
    ("POST", "/api/names/answers/{decision_id}/undo",
     "backend/tests/test_names_decisions.py::test_question_and_answer_routes"),
    ("POST", "/api/names/tracks/{track_id}/correct",
     "backend/tests/test_names_decisions.py::test_correction_accept_acknowledge_and_review_routes"),
    ("POST", "/api/names/tracks/{track_id}/artist-split",
     "backend/tests/test_names_artist_split.py::test_the_route_answers_and_refuses_in_greek"),
    ("POST", "/api/names/accept",
     "backend/tests/test_names_decisions.py::test_correction_accept_acknowledge_and_review_routes"),
    ("POST", "/api/names/acknowledge",
     "backend/tests/test_names_decisions.py::test_correction_accept_acknowledge_and_review_routes"),
    ("GET", "/api/names/review",
     "backend/tests/test_names_decisions.py::test_correction_accept_acknowledge_and_review_routes"),
)] + [{
    # The search suggestions of the Library and the «Καλλιτέχνες» page: the artist profiles' names and track
    # counts. Reads only; no audio file, tag or djay file.
    "method": "GET",
    "path": "/api/artists/names",
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "read_source_cache_only",
    "verification_owner": "search_suggestions",
    "oracle": "backend/tests/test_artist_lists.py::test_names_route_lists_every_artist_with_a_track_most_first",
}] + [{
    # Stage 4 of the taste profile: three opt-in copies from retired profile fields into empty new ones,
    # counted, backed up, undone as a batch. Catalog rows only (track_dj_profile, track_tags, audit_log)
    # plus a bundle in the backup folder; no audio file, tag or djay file.
    "method": method,
    "path": path,
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "read_source_cache_only" if method == "GET" else "allow_shared",
    "verification_owner": "taste_conversions",
    "oracle": oracle,
} for method, path, oracle in (
    ("GET", "/api/taste-conversions",
     "backend/tests/test_taste_conversions.py::test_conversion_routes_count_write_and_refuse"),
    ("POST", "/api/taste-conversions/{kind}",
     "backend/tests/test_taste_conversions.py::test_conversion_routes_count_write_and_refuse"),
    ("POST", "/api/taste-conversions/batches/{batch_id}/undo",
     "backend/tests/test_taste_conversions.py::test_undo_restores_exactly_and_keeps_later_changes"),
)] + [{
    # «Αφαίρεση από τη συλλογή»: removes track records (missing tracks, a switched-off folder's tracks, a
    # selection) with every catalog row that names them, counted first, after a verified bundle in the backup
    # folder, with audit rows; retires their local observations in the identity library. No audio file is
    # opened, moved or deleted.
    "method": method,
    "path": "/api/library-removal",
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "read_source_cache_only" if method == "GET" else "allow_shared",
    "verification_owner": "library_removal",
    "oracle": "backend/tests/test_library_removal.py::test_removal_routes_count_write_and_refuse",
} for method in ("GET", "POST")] + [{
    # «Λίστα αντικατάστασης»: the suspect files in priority order (catalog reads), «Αγνόησε» and its undo (one
    # tracks column and an audit row), and the list's CSV / Markdown in the export folder. No audio file is opened,
    # and nothing is fetched: the stores' search addresses are only opened by the owner's click.
    "method": method,
    "path": path,
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "read_source_cache_only" if method == "GET" else "allow_shared",
    "verification_owner": "replace_list",
    "oracle": oracle,
} for method, path, oracle in (
    ("GET", "/api/quality/replace-list", "backend/tests/test_replace_list.py::test_route_lists_ignores_and_exports"),
    ("POST", "/api/quality/ignore", "backend/tests/test_replace_list.py::test_route_lists_ignores_and_exports"),
    ("POST", "/api/quality/replace-list/export", "backend/tests/test_replace_list.py::test_route_lists_ignores_and_exports"),
    # «Πιθανά previews»: catalog and identity catalog reads only.
    ("GET", "/api/quality/previews",
     "backend/tests/test_preview_finder.py::test_the_route_lists_the_files_in_use_first_with_their_search_words"),
)] + [{
    # Settings › «Αντίγραφα ασφαλείας»: the kept backup bundles and restoring one. The desktop app only:
    # the web runner registers the three routes and answers 501 on each. A request reads the library, writes
    # a bundle, a pin and an intent file in the dataset root; the swap itself is made by the next start
    # (services/restore.py), never while a database is open. No audio file, tag or djay file.
    "method": method,
    "path": path,
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "read_source_cache_only" if method == "GET" else "allow_shared",
    "verification_owner": "backup_restore",
    "oracle": oracle,
} for method, path, oracle in (
    ("GET", "/api/backups",
     "backend/tests/test_backup_restore.py::test_backup_routes_list_request_restore_and_report"),
    ("POST", "/api/backups/{name}/restore",
     "backend/tests/test_backup_restore.py::test_backup_routes_list_request_restore_and_report"),
    ("DELETE", "/api/backups/outcome",
     "backend/tests/test_backup_restore.py::test_the_web_runner_answers_501"),
)] + [{
    # Settings › «Σύστημα» › «Διαδρομές»: the export folder (api/export_folder.py). The desktop app only: the web
    # runner registers the three routes and answers 501 on each. POST asks the shell for its folder dialog and
    # writes one key of desktop-config.json; DELETE removes it. Nothing is moved, copied or deleted in either
    # folder, and a folder that is, holds or lies in a music folder is refused. No catalog, audio or djay file.
    "method": method,
    "path": "/api/export-folder",
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "read_source_cache_only" if method == "GET" else "allow_shared",
    "verification_owner": "export_folder",
    "oracle": oracle,
} for method, oracle in (
    ("GET", "backend/tests/test_export_folder.py::test_routes_show_choose_and_reset_the_folder"),
    ("POST", "backend/tests/test_export_folder.py::test_routes_show_choose_and_reset_the_folder"),
    ("DELETE", "backend/tests/test_export_folder.py::test_routes_show_choose_and_reset_the_folder"),
)] + [{
    # «Now playing» for streams (api/now_playing.py, services/now_playing.py): GET names the two files in the export
    # folder; POST, sent by the page only while its switch is on, writes now-playing.txt and now-playing.json there
    # (export_folder.for_writing: never a music folder), each through a temporary file renamed over the old one, at
    # most once a second. Catalog reads only; no audio file, tag or djay file.
    "method": method,
    "path": "/api/now-playing",
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "read_source_cache_only" if method == "GET" else "allow_shared",
    "verification_owner": "now_playing",
    "oracle": oracle,
} for method, oracle in (
    ("GET", "backend/tests/test_now_playing.py::test_get_names_the_two_files_without_creating_anything"),
    ("POST", "backend/tests/test_now_playing.py::test_route_writes_both_files_into_the_export_folder"),
)] + [{
    # «Έξοδος OSC» (api/osc_out.py, services/osc_out.py): the page, only while its switch is on, posts both decks'
    # state once a second; the backend sends it as OSC over UDP to 127.0.0.1 and to no other address. No catalog
    # read or write, no file, no audio, tag or djay file (exempt from RuntimeBoundary's dataset operations).
    "method": "POST",
    "path": "/api/osc-out",
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "allow_shared",
    "verification_owner": "osc_out",
    "oracle": "backend/tests/test_osc_out.py::test_route_sends_one_bundle_per_deck_to_loopback",
}] + [{
    # Settings › «Συλλογή» › «Αντίγραφο μουσικής» (api/music_mirror.py). The desktop app only: the web runner
    # registers the four routes and answers 501 on each. POST /destination asks the shell for its folder dialog and
    # writes one key of desktop-config.json; /run copies the music folders' audio files into that folder (opened
    # read-only at the source, never deleting in the copy) or reads both sides to compare them; /stop ends a run.
    # No catalog row, tag or djay file.
    "method": method,
    "path": path,
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "read_source_cache_only" if method == "GET" else "allow_shared",
    "verification_owner": "music_mirror",
    "oracle": "backend/tests/test_music_mirror.py::test_routes_choose_run_verify_and_report",
} for method, path in (
    ("GET", "/api/music-mirror"),
    ("POST", "/api/music-mirror/destination"),
    ("POST", "/api/music-mirror/run"),
    ("POST", "/api/music-mirror/stop"),
)] + [{
    # «Οπτικά» › MilkDrop and Settings › «MilkDrop» (api/milkdrop.py, services/milkdrop_presets.py). Reads and writes
    # only CrateMind's own presets folder (`milkdrop/` in its data folder), `milkdrop-favourites.json` and
    # `milkdrop-categories.json` beside it.
    # /download fetches a preset pack's GitHub archive at a pinned commit (no redirects), checks it against a pinned
    # manifest digest and publishes its `.milk` files (the texture pack: its images, under `textures/`) into that folder without ever replacing a file; /job follows
    # or stops it. No catalog row, audio file, tag or djay file.
    "method": method,
    "path": path,
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "read_source_cache_only" if method == "GET" else "allow_shared",
    "verification_owner": "milkdrop",
    "oracle": oracle,
} for method, path, oracle in (
    ("GET", "/api/milkdrop",
     "backend/tests/test_milkdrop_presets.py::test_routes_describe_list_read_and_favourite"),
    ("GET", "/api/milkdrop/presets",
     "backend/tests/test_milkdrop_presets.py::test_routes_describe_list_read_and_favourite"),
    ("GET", "/api/milkdrop/presets/{name}",
     "backend/tests/test_milkdrop_presets.py::test_a_name_with_url_characters_survives_the_round_trip"),
    ("GET", "/api/milkdrop/textures",
     "backend/tests/test_milkdrop_presets.py::test_texture_routes_list_and_read"),
    ("GET", "/api/milkdrop/textures/{name}",
     "backend/tests/test_milkdrop_presets.py::test_texture_routes_list_and_read"),
    ("POST", "/api/milkdrop/favourites",
     "backend/tests/test_milkdrop_presets.py::test_routes_describe_list_read_and_favourite"),
    ("POST", "/api/milkdrop/download",
     "backend/tests/test_milkdrop_presets.py::test_download_routes_start_follow_and_stop"),
    ("GET", "/api/milkdrop/job",
     "backend/tests/test_milkdrop_presets.py::test_download_routes_start_follow_and_stop"),
    ("DELETE", "/api/milkdrop/job",
     "backend/tests/test_milkdrop_presets.py::test_download_routes_start_follow_and_stop"),
)] + [{
    # «Αναίρεση» of one bulk edit (services/bulk_edit.undo_batch): restores the before values the batch's
    # audit rows recorded, only where a track still holds what the batch wrote. Catalog rows only
    # (track_dj_profile, track_tags, audit_log, the search index); no audio file, tag or djay file.
    "method": "POST",
    "path": "/api/tracks/batch-profile/{batch_id}/undo",
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "allow_shared",
    "verification_owner": "bulk_edit_undo",
    "oracle": "backend/tests/test_bulk_undo.py::test_undo_restores_profile_and_tags_exactly",
}, {
    # «Εξαγωγή για Rekordbox (XML)» (services/exporter_rekordbox.py): reads the catalog and checks that each
    # track's file exists; writes one rekordbox.xml into the export folder (export_folder.for_writing), never
    # beside the music, never into a DJ app's files.
    "method": "POST",
    "path": "/api/export/rekordbox",
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "allow_shared",
    "verification_owner": "rekordbox_export",
    "oracle": "backend/tests/test_export_rekordbox.py::test_nothing_is_written_beside_the_music",
}] + [{
    # Set Builder › «Προετοιμασία gig…» (api/gig_prep.py). The check reads the set's rows and opens each audio file
    # read-only (4 KB). The copy reads the set's audio files and only creates files in a NEW folder of the export
    # folder or of a folder picked through the shell's dialog (kept in the backend; a music folder or the app's
    # data is refused), never overwriting; nothing in the catalog, an audio file, a tag or a djay file changes.
    "method": method,
    "path": path,
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "read_source_cache_only" if method == "GET" else "allow_shared",
    "verification_owner": "gig_prep",
    "oracle": oracle,
} for method, path, oracle in (
    ("GET", "/api/sets/{set_id}/gig-check",
     "backend/tests/test_gig_prep.py::test_the_check_reads_files_grids_downbeats_structures_and_cues_in_set_order"),
    ("GET", "/api/sets/{set_id}/gig-copy/plan",
     "backend/tests/test_gig_prep.py::test_a_copy_makes_a_new_folder_with_verified_files_a_playlist_and_a_tracklist"),
    ("POST", "/api/sets/{set_id}/gig-copy",
     "backend/tests/test_gig_prep.py::test_a_copy_makes_a_new_folder_with_verified_files_a_playlist_and_a_tracklist"),
    ("GET", "/api/gig-copy",
     "backend/tests/test_gig_prep.py::test_a_copy_makes_a_new_folder_with_verified_files_a_playlist_and_a_tracklist"),
    ("POST", "/api/gig-copy/stop",
     "backend/tests/test_gig_prep.py::test_a_stopped_copy_keeps_finished_files_and_removes_only_its_part_file"),
    ("POST", "/api/gig-copy/pick",
     "backend/tests/test_gig_prep.py::test_a_picked_folder_takes_the_copy_and_a_music_folder_is_refused"),
)] + [{
    # «Drops που μαθαίνουν από εσένα» (api/drop_learning.py). The owner's drop answers and the learned models live
    # only in CrateMind's own drop_verdicts and drop_models tables (and audit rows); the fit is NumPy inside the
    # request. Nothing reads audio, a tag or a DJ app's files.
    "method": method,
    "path": path,
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "read_source_cache_only" if method == "GET" else "allow_shared",
    "verification_owner": "drop_learning",
    "oracle": "backend/tests/test_drop_learning_api.py::" + oracle,
} for method, path, oracle in (
    ("POST", "/api/tracks/{track_id}/drop-verdict", "test_an_answer_is_stored_replaced_and_served"),
    ("DELETE", "/api/tracks/{track_id}/drop-verdict", "test_delete_removes_every_match_within_half_a_beat"),
    ("GET", "/api/drop-learning", "test_the_status_writes_nothing"),
    ("POST", "/api/drop-learning/adopt", "test_adopt_takes_only_the_latest_proposal"),
    ("POST", "/api/drop-learning/revert", "test_revert_swaps_through_the_base"),
)] + [{
    # «Ενεργοποίηση» of «Πηγές» (api/identity.py, services/identity_activation.py): creates the identity library of a
    # library that has none, under maintenance (outside RuntimeBoundary's operations), after a verified bundle in the
    # backup folder; it reads the catalog, writes the new identity.sqlite and then active.json. Nothing is fetched,
    # and no audio file, tag or djay file is opened.
    "method": "POST",
    "path": "/api/identity/activate",
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "allow_shared",
    "verification_owner": "identity_activation",
    "oracle": "backend/tests/test_identity_activation.py::test_a_fresh_dataset_activates_and_the_sources_routes_answer",
}] + [{
    # «Εισαγωγή αρχείου…» of «Πηγές» (api/streaming_sync.py, services/streaming_sync/): the music-service accounts in
    # the per-user streaming-settings.json (never in a dataset), and an export file the user downloaded himself,
    # checked in memory and applied to the identity library after a verified paired bundle. Nothing is fetched; no
    # audio file, tag or DJ app's file is opened.
    "method": method,
    "path": path,
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "read_source_cache_only" if method == "GET" else "allow_shared",
    "verification_owner": "streaming_file_import",
    "oracle": "backend/tests/test_streaming_file_import.py::" + oracle,
} for method, path, oracle in (
    ("GET", "/api/streaming/accounts", "test_accounts_live_in_a_user_only_file_and_an_unreadable_one_is_an_error"),
    ("POST", "/api/streaming/accounts", "test_accounts_live_in_a_user_only_file_and_an_unreadable_one_is_an_error"),
    ("POST", "/api/streaming/accounts/{account_id}", "test_accounts_live_in_a_user_only_file_and_an_unreadable_one_is_an_error"),
    ("GET", "/api/streaming/likes-snapshots", "test_a_superseded_likes_list_no_longer_makes_a_track_liked"),
    ("POST", "/api/streaming/imports/check", "test_a_file_imports_once_and_the_same_file_again_changes_only_imported_at"),
    ("POST", "/api/streaming/imports/apply", "test_a_file_imports_once_and_the_same_file_again_changes_only_imported_at"),
    # The state of an import still running after its POST answered 202 (in memory, it writes nothing).
    ("GET", "/api/streaming/imports/apply/{preview_id}", "test_a_long_import_answers_202_and_its_report_waits_for_the_poll"),
)] + [{
    # «Πού το έχω» (api/identity.py places, services/library_places.py): one row per track with a mark per place, read
    # from the identity library in one read transaction. It writes nothing, fetches nothing and opens no audio file.
    "method": "GET",
    "path": "/api/identity/places",
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "read_source_cache_only",
    "verification_owner": "library_places",
    "oracle": "backend/tests/test_library_places.py::test_the_route_answers_in_both_profiles",
}] + [{
    # «Λίστες» of the Library page (api/identity.py lists and one_list, services/library_lists.py): the imported lists by
    # date, the Likes by month and one list with its tracks. Reads the identity library only and fetches nothing.
    "method": "GET",
    "path": path,
    "profiles": ["web", "desktop-core"],
    "desktop_guard": "read_source_cache_only",
    "verification_owner": "library_lists",
    "oracle": "backend/tests/test_library_lists.py::test_the_routes_answer_in_both_profiles",
} for path in ("/api/identity/lists", "/api/identity/list")]
# Follow-up work that only the desktop app has: every one of these must be there, and none on the web runner, where a
# route that stores a sign-in in the computer's password store has no place.
DESKTOP_ONLY_ROUTES = [{
    # «Ζωντανές λίστες» (api/streaming_live.py, services/streaming_sync/live_*): signs in to a music service with the
    # user's own client id, reads his lists and Likes and compares them with the library. What the service answered is
    # kept only in cache/streaming.sqlite in the data folder, for 30 days, outside every dataset, backup and export. The
    # identity library is read, never written; no audio file, tag or DJ app's file is opened.
    "method": method,
    "path": "/api/streaming/live" + path,
    "profiles": ["desktop-core"],
    "desktop_guard": "read_source_cache_only" if method == "GET" else "allow_shared",
    "verification_owner": "live_connections",
    "oracle": "backend/tests/" + oracle,
} for method, path, oracle in (
    ("GET", "/status", "test_live_routes.py::test_the_six_states_with_every_reason"),
    ("POST", "/connect", "test_live_routes.py::test_connecting_pulling_and_reading"),
    ("GET", "/connect/{attempt}", "test_live_routes.py::test_connecting_pulling_and_reading"),
    ("POST", "/connect/{attempt}/cancel", "test_live_races.py::test_two_clicks_on_each_button"),
    ("POST", "/connect/{attempt}/replace", "test_live_races.py::test_two_clicks_on_each_button"),
    ("POST", "/{service}/pull", "test_live_routes.py::test_connecting_pulling_and_reading"),
    ("POST", "/stop", "test_live_routes.py::test_a_late_stop_does_not_stop_a_newer_run"),
    ("POST", "/{service}/disconnect", "test_live_routes.py::test_stop_works_during_an_activation"),
    ("GET", "/lists", "test_live_routes.py::test_numbers_are_null_without_a_comparison"),
    ("GET", "/items", "test_live_routes.py::test_filters_search_and_pages"),
    ("POST", "/answers", "test_live_answers.py::test_yes_no_a_second_no_and_undo"),
)]
# Separately authorized changes to a captured route's desktop disposition. They
# are applied to copies by effective_routes(); the historical capture keeps its
# original classification.
RECLASSIFIED_ROUTES = [{
    # Desktop analyses BPM/key locally; providers and the BPM review stay web-only.
    "method": "POST",
    "path": "/api/scan/analyze",
    "from_disposition": "deferred_to_web",
    "desktop_disposition": "retain_shared_implementation",
    "desktop_guard": "allow_shared",
    "verification_owner": "desktop_local_analysis",
    "oracle": "backend/tests/test_desktop_analysis.py::test_desktop_analyze_route_starts_a_job",
    "authorized": "user, 2026-11-02",
}]
# Separately authorized changes to a captured, retained route's desktop guard. Like
# the dispositions above they are applied to copies only; the capture keeps the
# guard it recorded, and the deferred count is not touched.
ADDED_GUARD_SEMANTICS = {
    "local_file_side": (
        "Resolve both entity services from the current identity database; allow an explicit link, reject or "
        "undo when both records are stored and at least one is a local file; two remote records stay "
        "web-only; no provider request."),
}
RECLASSIFIED_GUARDS = [{
    # A hand link between a local file and a SoundCloud or Spotify record already
    # in the identity library; revoke-identity keeps local_pair_only.
    "method": "POST",
    "path": path,
    "from_guard": "local_pair_only",
    "desktop_guard": "local_file_side",
    "verification_owner": "desktop_remote_links",
    "oracle": ("backend/tests/test_desktop_profile.py::"
               "test_desktop_links_a_local_file_with_a_stored_remote_record"),
    "authorized": "user, 2026-11-30",
} for path in (
    "/api/identity/confirm-identity",
    "/api/identity/reject-identity",
    "/api/identity/undo-identity",
)]


def route_key(route: dict) -> str:
    # Names are implementation details; Starlette converters affect matching.
    path = re.sub(r"\{[^}:]+(?::([^}]+))?\}",
                  lambda match: "{" + (match[1] or "str") + "}", route["path"])
    return f"{route['method'].upper()} {path}"


def keyed(routes: list[dict], label: str) -> dict[str, dict]:
    result = {}
    for route in routes:
        key = route_key(route)
        if key in result:
            raise ValueError(f"{label}: duplicate normalized route {key}")
        result[key] = route
    return result


def validate_oracle(reference: str, root: Path) -> None:
    path, _, test_name = reference.partition("::")
    source = root / path
    if not source.is_file():
        raise ValueError(f"Missing oracle: {reference}")
    if source.suffix == ".py" and test_name:
        tree = ast.parse(source.read_text())
        names = {node.name for node in ast.walk(tree)
                 if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))}
        if test_name not in names:
            raise ValueError(f"Missing oracle test: {reference}")


def validate_followups(baseline: dict, root: Path = ROOT) -> dict[str, dict]:
    """Keep post-migration additions explicit, owned, and independently verified."""
    return _owned(baseline, FOLLOWUP_ROUTES, {"web", "desktop-core"}, root)


def validate_desktop_only(baseline: dict, root: Path = ROOT) -> dict[str, dict]:
    """The same for the additions that the web runner must not have."""
    only = _owned(baseline, DESKTOP_ONLY_ROUTES, {"desktop-core"}, root)
    if set(only) & set(validate_followups(baseline, root)):
        raise ValueError("A route is for both profiles or for the desktop alone")
    return only


def _owned(baseline: dict, additions: list[dict], profiles: set[str], root: Path) -> dict[str, dict]:
    followups = keyed(additions, "follow-up")
    historical = set(keyed(baseline["routes"], "baseline")) | set(
        keyed(baseline["planned_routes"], "planned"))
    if set(followups) & historical:
        raise ValueError("Follow-up routes overlap the approved migration scope")
    for key, route in followups.items():
        guard = "read_source_cache_only" if route["method"] == "GET" else "allow_shared"
        if (route["method"] not in {"GET", "POST", "DELETE"}
                or set(route["profiles"]) != profiles
                or route["desktop_guard"] != guard
                or not route.get("verification_owner") or not route.get("oracle")):
            raise ValueError(f"Unclassified or unowned follow-up contract: {key}")
        validate_oracle(route["oracle"], root)
    return followups


def effective_routes(baseline: dict, root: Path = ROOT) -> list[dict]:
    """Return copies of the captured routes with authorized reclassifications applied."""
    routes = [dict(route) for route in baseline["routes"]]
    by_key = keyed(routes, "baseline")
    for key, change in keyed(RECLASSIFIED_ROUTES, "reclassified").items():
        route = by_key.get(key)
        if route is None or route["desktop_disposition"] != change["from_disposition"]:
            raise ValueError(f"Reclassification does not match the captured route: {key}")
        if not change.get("verification_owner") or not change.get("authorized"):
            raise ValueError(f"Unowned or unauthorized reclassification: {key}")
        validate_oracle(change["oracle"], root)
        route.update(desktop_disposition=change["desktop_disposition"],
                     desktop_guard=change["desktop_guard"])
    for key, change in keyed(RECLASSIFIED_GUARDS, "reclassified guard").items():
        route = by_key.get(key)
        if (route is None or route["desktop_disposition"] != "retain_shared_implementation"
                or route["desktop_guard"] != change["from_guard"]):
            raise ValueError(f"Guard reclassification does not match the captured route: {key}")
        if not change.get("verification_owner") or not change.get("authorized"):
            raise ValueError(f"Unowned or unauthorized guard reclassification: {key}")
        if change["desktop_guard"] not in ADDED_GUARD_SEMANTICS:
            raise ValueError(f"Guard reclassification names an undescribed guard: {key}")
        validate_oracle(change["oracle"], root)
        route.update(desktop_guard=change["desktop_guard"])
    return routes


def validate_inventory(baseline: dict, acceptance: dict, root: Path = ROOT) -> dict:
    """Validate classification and acceptance ownership without importing app code."""
    routes = keyed(effective_routes(baseline, root), "baseline")
    planned = keyed(baseline["planned_routes"], "planned")
    mapped = keyed(acceptance["routes"], "acceptance")
    if baseline["git_commit"] != BASELINE_COMMIT or acceptance["baseline_commit"] != BASELINE_COMMIT:
        raise ValueError("Inventory must reference the approved source baseline")
    if len(routes) != 104 or len(planned) != 9:
        raise ValueError("Approved scope is 104 baseline and 9 separately planned routes")
    if set(routes) & set(planned):
        raise ValueError("Planned routes overlap the captured baseline")
    if set(mapped) != set(routes):
        raise ValueError(f"Route mapping drift: missing={sorted(set(routes) - set(mapped))}; "
                         f"extra={sorted(set(mapped) - set(routes))}")
    groups = acceptance["behaviors"]
    deferred = 0
    for key, route in routes.items():
        retained = route["desktop_disposition"] == "retain_shared_implementation"
        if not retained and route["desktop_disposition"] != "deferred_to_web":
            raise ValueError(f"Unknown disposition: {key}")
        deferred += not retained
        guard = route["desktop_guard"]
        if guard not in baseline["guard_semantics"] and guard not in ADDED_GUARD_SEMANTICS:
            raise ValueError(f"Unclassified guard: {key}")
        if (not retained) != (guard == "web_only"):
            raise ValueError(f"Disposition/guard mismatch: {key}")
        if route["method"] not in {"GET", "HEAD"} and guard == "read_shared":
            raise ValueError(f"Mutation has a read guard: {key}")
        mapping = mapped[key]
        if not mapping.get("verification_owner") or mapping.get("desktop_guard") != guard:
            raise ValueError(f"Missing owner or changed guard: {key}")
        behavior = groups.get(mapping["behavior"])
        if not behavior or not behavior.get("acceptance") or not behavior.get("pending"):
            raise ValueError(f"Missing behavior acceptance: {key}")
        if retained and not behavior.get("oracles"):
            raise ValueError(f"Retained behavior has no oracle: {key}")
        if not retained and mapping.get("capability") not in {"analysis", "provider_workflows"}:
            raise ValueError(f"Deferred route has no capability gate: {key}")
    # The capture deferred 12 routes; each reclassification retains one of them.
    expected_deferred = 12 - len(RECLASSIFIED_ROUTES)
    if deferred != expected_deferred:
        raise ValueError(f"Expected exactly {expected_deferred} deferred routes, got {deferred}")
    planned_mapping = keyed(acceptance["planned_routes"], "planned acceptance")
    if planned_mapping != planned:
        raise ValueError("Planned routes/profiles/tasks/guards differ from approved baseline")
    for behavior in groups.values():
        if behavior["oracle_scope"] not in {"api", "service", "partial", "future"}:
            raise ValueError("Oracle scope must disclose the existing coverage boundary")
        for reference in behavior["oracles"]:
            validate_oracle(reference, root)
    source = (root / "frontend/src/app/App.tsx").read_text()
    screen_paths = re.findall(r'<Route\s+path="([^"]+)"', source)
    # Quick Prep opens over the Library. Its classified alias now shares the path constant
    # used by the cue preparation links. Resolve that constant only while the route exists.
    prep_routes = re.findall(r'<Route\s+path=\{PREP_PATH\}', source)
    if prep_routes:
        prep = (root / "frontend/src/lib/prepQueue.ts").read_text()
        match = re.search(r'export const PREP_PATH = "([^"]+)"', prep)
        if not match:
            raise ValueError("Cannot resolve Quick Prep route")
        screen_paths.extend([match[1]] * len(prep_routes))
    screens = acceptance["screens"]
    if len(screen_paths) != len(set(screen_paths)) or set(screen_paths) != set(screens):
        raise ValueError("Unclassified or removed frontend route/screen")
    for path, screen in screens.items():
        if not screen.get("verification_owner") or not screen.get("acceptance"):
            raise ValueError(f"Missing screen acceptance: {path}")
        if not (root / screen["source"]).is_file():
            raise ValueError(f"Missing screen source: {path}")
        for behavior in screen["behaviors"]:
            if behavior not in groups:
                raise ValueError(f"Unknown screen behavior: {path}/{behavior}")
        if screen["status"] == "placeholder":
            if "ComingSoon" not in (root / screen["source"]).read_text():
                raise ValueError(f"Placeholder grew into unreviewed roadmap scope: {path}")
        elif screen["status"] not in {"retained", "redirect"}:
            raise ValueError(f"Unclassified screen status: {path}")
    validate_followups(baseline, root)
    validate_desktop_only(baseline, root)
    return {"baseline_routes": len(routes), "retained_routes": len(routes) - deferred,
            "deferred_routes": deferred, "planned_routes": len(planned),
            "screens": len(screens), "behavioral_parity": "not established by inventory"}


def compare_runtime(baseline: dict, actual: list[dict], profile: str) -> dict:
    """Allow only baseline, planned migration, and explicitly owned follow-up routes.

    Deferred routes may be registered as 501 stubs or omitted by desktop-core.
    This structural check deliberately cannot prove a stub's response or guard.
    """
    observed = keyed(actual, "runtime")
    routes = keyed(effective_routes(baseline), "baseline")
    required = {key for key, route in routes.items()
                if profile != "desktop-core" or route["desktop_disposition"] != "deferred_to_web"}
    additions = {route_key(route) for route in baseline["planned_routes"]
                 if profile in route["profiles"]}
    followups = {key for key, route in validate_followups(baseline).items()
                 if profile in route["profiles"]}
    desktop_only = {key for key, route in validate_desktop_only(baseline).items() if profile in route["profiles"]}
    internal = INTERNAL_DESKTOP_ROUTES if profile == "desktop-core" else set()
    missing = (required | desktop_only) - set(observed)
    extra = set(observed) - set(routes) - additions - followups - desktop_only - internal
    if missing or extra:
        raise ValueError(f"{profile} runtime route drift: missing={sorted(missing)}; "
                         f"unclassified={sorted(extra)}")
    return {"profile": profile, "observed_routes": len(observed),
            "planned_present": sorted(set(observed) & additions),
            "followup_present": sorted(set(observed) & followups),
            "desktop_only_present": sorted(set(observed) & desktop_only),
            "internal_present": sorted(set(observed) & internal)}


def discover_runtime(profile: str) -> list[dict]:
    with tempfile.TemporaryDirectory(prefix="cratemind-parity-") as directory:
        env = {key: value for key, value in os.environ.items()
               if not key.startswith("CRATEMIND_")}
        # Without NO_CRATEMIND_ENV_FILE the child reads backend/.env and opens the developer's real dataset.
        env.update(PYTHONPATH=str(ROOT / "backend"), NUMBA_CACHE_DIR=f"{directory}/numba", NO_CRATEMIND_ENV_FILE="1")
        output = Path(directory) / "routes.json"
        result = subprocess.run(
            [sys.executable, str(Path(__file__).resolve()), "--_discover", profile,
             "--_storage", directory], env=env, cwd=directory,
            capture_output=True, text=True, timeout=90, check=False,
        )
        if result.returncode:
            raise ValueError(f"Isolated runtime discovery failed: {result.stderr.strip()}")
        return json.loads(output.read_text())


def _discover(profile: str, directory: str) -> None:
    # Executed only in the child, before any app.db or router import.
    import socket
    from functools import lru_cache

    root = Path(directory).resolve()
    os.environ.update(CRATEMIND_DB_PATH=str(root / "catalog.sqlite"),
                      CRATEMIND_IDENTITY_DB_PATH=str(root / "identity.sqlite"),
                      CRATEMIND_BACKUP_DIR=str(root / "backups"),
                      CRATEMIND_OUTPUT_DIR=str(root / "exports"),
                      CRATEMIND_LIBRARY_ROOTS=str(root / "empty-library"),
                      CRATEMIND_RUNTIME_PROFILE=profile)
    from app import config

    @lru_cache
    def isolated_settings():
        return config.Settings(_env_file=None)

    config.get_settings = isolated_settings

    def no_network(*args, **kwargs):
        raise RuntimeError("Network use is forbidden during route discovery")

    socket.socket.connect = no_network
    socket.socket.connect_ex = no_network
    import importlib.util

    if importlib.util.find_spec("app.app_factory"):
        from app.app_factory import create_app
        from app.runtime_profile import RuntimeProfile

        app = create_app(profile=RuntimeProfile(profile))
    elif profile == "web":
        from app.main import app
    else:
        raise ValueError("desktop-core factory is not implemented yet")
    settings = config.get_settings()
    for path in (settings.db_file, settings.backup_path, settings.output_path, *settings.roots):
        if not path.resolve().is_relative_to(root):
            raise ValueError("Runtime discovery escaped private storage")
    routes = []
    for route in app.routes:
        # FastAPI 0.139 retains included routers lazily. Effective contexts
        # preserve their prefixes and include routes hidden from OpenAPI too.
        contexts = getattr(route, "effective_route_contexts", None)
        candidates = ((context.path, context.original_route) for context in contexts()) \
            if contexts else [(getattr(route, "path", ""), route)]
        for path, candidate in candidates:
            if path.startswith("/api/"):
                routes.extend({"method": method, "path": path}
                              for method in sorted(getattr(candidate, "methods", set())))
    (root / "routes.json").write_text(json.dumps(routes))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--runtime", choices=["web", "desktop-core"])
    parser.add_argument("--_discover", help=argparse.SUPPRESS)
    parser.add_argument("--_storage", help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args._discover:
        _discover(args._discover, args._storage)
        return 0
    try:
        baseline = json.loads(BASELINE.read_text())
        report = validate_inventory(baseline, json.loads(ACCEPTANCE.read_text()))
        if args.runtime:
            report["runtime"] = compare_runtime(baseline, discover_runtime(args.runtime), args.runtime)
        print(json.dumps(report, ensure_ascii=False, indent=2))
        return 0
    except (ValueError, KeyError, OSError, subprocess.TimeoutExpired) as error:
        print(f"Parity inventory failed: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
