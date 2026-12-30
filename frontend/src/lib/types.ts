import type { JobResult } from "./scanResult";
export type TrackCueKind = "entry" | "exit" | "cue";

export interface KeyStats {
  total: number;
  keyed: number;
  missing: number;
  unrecognized: number;
  /** Tracks whose shown key was picked by hand. */
  manual: number;
  metadata: number;
  djay: number;
  traktor: number;
  analyzed: number;
  /** Tracks whose shown key is KeyNet's (marked, in place of CrateMind's unsure key; `musical_key.resolve_key`). */
  keynet: number;
  counts: Record<string, number>;
}

/** «Κενά συλλογής» (GET /tracks/collection-gaps, backend/app/services/collection_gaps.py). */
export interface GapCell {
  /** A key map row is a Camelot code; an energy map row a sub-genre id. */
  row: string;
  /** A key map column is a tempo band id; an energy map column an energy band (1-5) or "none". */
  col: number | string;
  count: number;
  /** Plays of the cell's tracks in the last `played_days` days. */
  plays: number;
  /** Among the cells that hold half those plays. */
  core: boolean;
  /** Thin beside a busy or played-most neighbour: that neighbour. */
  gap?: { row: string; col: number | string; count: number };
}

export interface GapMap<Row, Col> {
  rows: Row[];
  cols: Col[];
  busy: number;
  thin: number;
  /** Only the cells with tracks or a gap. */
  cells: GapCell[];
}

export interface GapTrack {
  id: number;
  artist: string | null;
  title: string | null;
  status: string | null;
  play_count: number;
  last_played_at: string | null;
  sessions?: number;
  recent_plays?: number;
}

export interface CollectionGaps {
  total: number;
  /** The search term of a playable track: every cell's search starts with it. */
  query: string;
  key_map: GapMap<{ id: string; term: string }, { id: number; lo: number | null; hi: number | null; term: string }> & {
    no_key: number;
    no_tempo: number;
  };
  energy_map: GapMap<{ id: string; term: string }, { id: number | string; term: string }> & {
    no_substyle: number;
    other_substyle: number;
  };
  played_days: number;
  gems: { total: number; days: number; query: string; tracks: GapTrack[] };
  most_played: { total: number; days: number; min_sessions: number; tracks: GapTrack[] };
  elapsed_ms: number;
}

/** What «Εισαγωγή key» from Traktor did (backend/app/services/traktor_import.py COUNTS). */
export interface TraktorImportReport {
  entries: number;
  matched: number;
  added: number;
  updated: number;
  unchanged: number;
  without_key: number;
  no_entry: number;
  collection: string;
}

export interface TraktorImportStatus {
  report: TraktorImportReport | null;
  report_at: string | null;
  /** Tracks that hold a Traktor key now. */
  keys: number;
}

export interface TrackCueCreate {
  position_ms: number;
  kind: TrackCueKind;
  label?: string | null;
}

export type TrackCueUpdate = Partial<TrackCueCreate>;

export interface TrackCue {
  id: number;
  track_id: number;
  position_ms: number;
  kind: TrackCueKind;
  label: string | null;
  created_at: string;
  updated_at: string;
}

/** GET /api/tracks/{id}/beatgrid (Lane J). `anchor_s` is a downbeat time; `beats` is set when the grid is not straight. */
export interface BeatGridDto {
  confidence?: number | null;
  bpm: number;
  straight: boolean;
  anchor_s: number | null;
  first_downbeat_index: number | null;
  beats: number[] | null;
  /** "cratemind" (detected from the audio) or "djay" (imported). */
  source?: string;
  /** Seconds: the track's phrase lines, sent only with CrateMind's own grid when it has a structure. */
  phrases?: number[] | null;
  /** CrateMind's own grid: the bar line's share of its bar vote (0.25 = a coin toss). Null for djay and for rows measured before it was stored. */
  downbeat_confidence?: number | null;
}

export interface Track {
  canonical_recording_id?: string;
  canonical_state?: string;
  canonical_soundcloud?: boolean;
  original_artist?: string | null;
  /** «Καθαρά ονόματα»: present only while the switch is on and the track has an engine name. */
  names_status?: NameStatus;
  /** The artist and title shown with the switch off (what `artist` and `title` replaced). */
  names_off?: { artist: string | null; title: string | null };
  original_title?: string | null;
  comment?: string | null;
  metadata_comments?: { kind: string; text: string; source_id?: string }[];
  display_bpm?: number | null;
  display_bpm_hint?: number | null;
  metadata_provenance?: Record<string, { basis: string; source_id?: string; inferred?: boolean; match_score?: number; accepted_identity?: boolean }>;
  id: number;
  absolute_path: string;
  file_name: string;
  extension: string;
  duration?: number | null;
  bitrate?: number | null;
  artist?: string | null;
  artist_normalized?: string | null;
  title?: string | null;
  album?: string | null;
  label?: string | null;
  year?: number | null;
  genre?: string | null;
  bpm?: number | null;
  key_text?: string | null;
  bpm_analyzed?: number | null;
  bpm_analyzed_raw?: number | null;
  bpm_analyzed_confidence?: number | null;
  bpm_analyzed_method?: string | null;
  bpm_consensus?: number | null;
  bpm_consensus_sources?: string | null;
  /** Tempo of CrateMind's own beatgrid when it is confident and steady; second in the BPM order, after a manual BPM. */
  bpm_grid?: number | null;
  key_analyzed?: string | null;
  key_analyzed_confidence?: number | null;
  key_analyzed_method?: string | null;
  key_djay?: string | null;
  /** Traktor's key, read from its collection by «Εισαγωγή από Traktor · key». */
  key_traktor?: string | null;
  /** A key picked by hand in the inspector (a Camelot code); shown before the tag and the analyses. */
  key_manual?: string | null;
  /** KeyNet's key, a fourth analysis that counts only next to CrateMind's own key, and the method that made it. */
  key_keynet?: string | null;
  key_keynet_method?: string | null;
  /** Whole-track integrated loudness (LUFS) and true peak (dBTP); null until measured (or silent). */
  loudness_lufs?: number | null;
  loudness_peak_db?: number | null;
  /** The file's codec as ffprobe names it (`mp3`, `aac`, `pcm_s24be`, `flac`). */
  codec?: string | null;
  /** File quality (backend services/audio_quality.py, lib/fileQuality.ts): a verdict code, the measured bandwidth (Hz),
   * the audio stream's own kbps (lossy files), clipping events per minute and the decoder's error lines; null until
   * the analysis measures the file. */
  quality?: string | null;
  quality_cutoff_hz?: number | null;
  quality_kbps?: number | null;
  quality_clips?: number | null;
  quality_errors?: number | null;
  analyzed_at?: string | null;
  analysis_error?: string | null;
  play_count: number;
  last_played_at?: string | null;
  imported_at?: string | null; // when CrateMind imported the row (DB time)
  modified_time?: number | null; // filesystem st_mtime (unix seconds)
  created_time?: number | null; // filesystem creation time (unix seconds)
  missing: boolean;
  // list-summary extras (merged in by the /tracks endpoint; null when a track has no profile yet)
  personal_status?: string | null;
  energy?: number | null;
  darkness?: number | null;
  valence?: number | null;
  melody?: number | null;
  weirdness?: number | null;
  set_role?: string | null;
  psy_substyle?: string | null;
  /** The genre of the track's artist, once confirmed in «Καλλιτέχνες», as a substyle: shown when the track has none. */
  artist_substyle?: string | null;
}

/** Additive fields returned by the Library list endpoint for confirmed matches. */
export interface SoundCloudListTrack extends Track {
  soundcloud_playback_count: number | null;
  soundcloud_likes_count: number | null;
}

export interface Profile {
  track_id: number;
  energy?: number | null;
  intensity?: number | null;
  darkness?: number | null;
  valence?: number | null;
  melody?: number | null;
  weirdness?: number | null;
  mixability?: number | null;
  confidence?: number | null;
  chaos_level?: number | null;
  set_role?: string | null;
  transition_role?: string | null;
  groove_type?: string | null;
  vocal_density?: string | null;
  breakdown_profile?: string | null;
  drop_profile?: string | null;
  bassline_type?: string | null;
  lead_character?: string | null;
  psy_substyle?: string | null;
  festival_time?: string | null;
  ritual_factor?: string | null;
  crowd_risk?: string | null;
  personal_status?: string | null;
  tempo_bridge_score?: number | null;
  bpm_jump_tolerance?: string | null;
  can_cut_into?: boolean | null;
  can_cut_out_of?: boolean | null;
  dramatic_transition_candidate?: boolean | null;
  notes?: string | null;
  human_confirmed?: boolean | null;
}

export interface Tag {
  id: number;
  name: string;
  category?: string | null;
}

/** A user vocabulary. Its values are tags named `key:value`; `id` of a value is the Tag id. */
export interface FacetValue {
  id: number;
  value: string;
  count: number;
}

export interface Facet {
  id: number;
  key: string;
  label: string;
  multi: boolean;
  sort_order: number;
  values: FacetValue[];
}

/** POST /api/tracks/batch-profile. Send either `track_ids` or `query` ("" = whole library), never both. */
export interface BatchEditRequest {
  track_ids?: number[];
  query?: string;
  profile?: Partial<Profile>;
  add_tag_ids?: number[];
  remove_tag_ids?: number[];
  dry_run?: boolean;
}

export interface BatchEditResult {
  updated: number;
  matched: number;
  replaced: number;
  dry_run: boolean;
  /** A real write only: the tracks in its scope, so the written profile is announced without listing them again. */
  track_ids?: number[];
  /** A real write that changed something: the batch «Αναίρεση» names (lib/bulkUndo.ts); null when nothing changed. */
  batch_id?: number | null;
  /** A real write only: how many tracks it changed (the edit's toast); `updated` is the scope's size. */
  changed?: number;
}

/** POST /api/tracks/batch-profile/{batch_id}/undo. */
export interface BatchUndoResult {
  batch_id: number;
  /** Tracks on which something was put back. */
  restored: number;
  /** Tracks on which something stays as it is now, because it changed after the bulk edit. */
  kept: number;
  /** The profile fields put back, per track. */
  changes: { track_id: number; patch: Partial<Profile> }[];
  /** The tracks whose tags or vocabulary values were put back. */
  tag_track_ids: number[];
}

/** GET /api/tracks/folders: a parent folder ("/" separators) and its track count. */
export interface FolderCount {
  path: string;
  count: number;
}

export interface TrackDetail {
  track: Track;
  profile: Profile | null;
  tags: Tag[];
}

export interface SoundCloudTrackSnapshot {
  soundcloud_track_id: number;
  urn?: string | null;
  permalink_url?: string | null;
  title?: string | null;
  display_title?: string | null;
  display_artist?: string | null;
  uploader_id?: number | null;
  uploader_username?: string | null;
  uploader_permalink_url?: string | null;
  duration_ms?: number | null;
  full_duration_ms?: number | null;
  genre?: string | null;
  tag_list?: string | null;
  description?: string | null;
  label_name?: string | null;
  release_date?: string | null;
  created_at?: string | null;
  display_date?: string | null;
  liked_at?: string | null;
  liked_by_me?: boolean;
  likes_count?: number | null;
  reposts_count?: number | null;
  playback_count?: number | null;
  comment_count?: number | null;
  download_count?: number | null;
  downloadable?: boolean | null;
  artwork_url?: string | null;
  waveform_url?: string | null;
  available: boolean;
  last_seen_run_id?: string | null;
  fetched_at?: string | null;
}

export interface SoundCloudMatch {
  track_id: number;
  soundcloud_track_id: number;
  confidence: number;
  method: string;
  reasons: string[];
  matched_at?: string | null;
  confirmed_at?: string | null;
}

export interface SoundCloudCandidate {
  track_id: number;
  soundcloud_track_id: number;
  score: number;
  reasons: string[];
  status: "pending" | "accepted" | "rejected";
  evaluated_at?: string | null;
  decided_at?: string | null;
  soundcloud_track: SoundCloudTrackSnapshot;
}

export interface SoundCloudConfirmedMetadata {
  track: SoundCloudTrackSnapshot;
  match: SoundCloudMatch;
  counter_source_id?: string;
}

/**
 * Detail-only response. Track list responses deliberately remain `Track[]` and
 * do not carry provider snapshots.
 */
export interface SoundCloudTrackDetail extends TrackDetail {
  canonical?: import("../components/CanonicalTrackCard").Canonical;
  /** Where the live connections have the track; the desktop app's alone, and missing when their cache cannot be read. */
  live?: import("./liveLists").LiveCardLine[];
  legacy_soundcloud?: SoundCloudConfirmedMetadata | null;
  soundcloud: SoundCloudConfirmedMetadata | null;
  soundcloud_candidates: SoundCloudCandidate[];
}

export interface SoundCloudSummary {
  snapshots: number;
  available: number;
  unavailable: number;
  confirmed_local_tracks: number;
  pending_candidates: number;
  pending_local_tracks: number;
  rejected_candidates: number;
  unmatched_soundcloud_tracks: number;
  last_import_run_id?: string | null;
}

export interface SoundCloudReviewLocalTrack {
  id: number;
  artist?: string | null;
  title?: string | null;
  file_name: string;
  duration?: number | null;
}

export interface SoundCloudReviewItem {
  local_track: SoundCloudReviewLocalTrack;
  candidate: SoundCloudCandidate;
}

export interface SoundCloudReviewPage {
  total: number;
  offset: number;
  limit: number;
  items: SoundCloudReviewItem[];
}

export interface SoundCloudImportResult {
  received: number;
  inserted: number;
  updated: number;
  auto_confirmed: number;
  pending_candidates: number;
  malformed: number;
  completed: boolean;
}

/** POST/DELETE /tracks/{id}/bpm: the manual «×½ / ×2» fix, stored only in CrateMind. */
export interface BpmUpdate {
  track_id: number;
  bpm_consensus: number | null;
  bpm_consensus_sources: string | null;
  effective_bpm: number | null;
}

/** POST/DELETE /tracks/{id}/key: a key picked by hand, stored only in CrateMind. */
export interface KeyUpdate {
  track_id: number;
  key_manual: string | null;
  effective_key: string | null;
}

export interface Job {
  id: number;
  kind: string;
  status: string;
  processed: number;
  total?: number;
  message?: string | null;
  error?: string | null;
  /** A scan or an «Ανάλυση» of the whole library that ended: what it found and what each part did (lib/scanResult.ts). */
  result?: JobResult | null;
  created_at?: string;
  updated_at?: string;
}

export interface DjayImportSample { uuid: string; file_name: string; reason: string }

export interface DjayImportReport {
  library: string;
  metadata: string;
  items: number;
  matched: number;
  ambiguous: number;
  unmatched: number;
  /** Matched songs with a key and a tempo but no beat positions; missing in reports from before 2026-12-22. */
  key_only?: number;
  edited: number;
  non_straight: number;
  unknown_version: number;
  denied: number;
  transient: number;
  added: number;
  updated: number;
  unchanged: number;
  removed: number;
  samples: Record<string, DjayImportSample[]>;
}

export interface DjayImportStatus {
  sources: { library: string; metadata: string };
  /** No folder is set and this system is not a Mac: there is nothing to import from here. */
  mac_only?: boolean;
  job: Job | null;
  report: DjayImportReport | null;
  report_at: string | null;
  grids: number;
  keys: number;
}

export interface BpmAnalysisSummary {
  total: number;
  trusted_metadata: number;
  local_analyzed: number;
  reccobeats_analyzed: number;
  reccobeats_failed: number;
  getsongbpm_matches: number;
  getsongbpm_misses: number;
  provider_disagreements: number;
  consensus: number;
  needs_review: number;
  manual_resolutions: number;
  actionable_conflicts: number;
  bulk_getsongbpm_enabled: boolean;
}

export interface BpmCandidate {
  source: "metadata" | "local" | "essentia" | "reccobeats" | "getsongbpm" | "cyanite";
  value: number;
  confidence?: number | null;
  trusted: boolean;
}

export interface BpmReviewTrack {
  id: number;
  artist?: string | null;
  title?: string | null;
  file_name: string;
  consensus?: number | null;
  consensus_source?: string | null;
  disagreement_percent?: number | null;
  needs_review?: boolean | null;
  candidates: BpmCandidate[];
}

export interface BpmReviewPage {
  total: number;
  offset: number;
  limit: number;
  items: BpmReviewTrack[];
}

export interface ArtistResearch {
  workflow: string;
  status: "classified" | "outside_list" | "unresolved";
  sources: { url: string; evidence: string }[];
  outside_genre?: string | null;
  manual_genre?: string;
  reason: string;
  model: string;
  reasoning_effort: string;
}

/** GET /artists/names: a shown artist name and its profile's track count (search suggestions). */
export interface ArtistName { name: string; track_count: number }

export interface ArtistProfile {
  review?: { state: string; error?: string | null; current: ArtistProfile; candidate?: Partial<ArtistProfile> | null; confirmed_choice?: string | null };
  research?: ArtistResearch | null;
  research_pending?: boolean;
  /** Confirmed in «Καλλιτέχνες» (the page's and the panel's «Επιβεβαιωμένα»), and the genre confirmed: a known genre
   *  in its canonical spelling, any other as stored, null when none. Set by every artist route. */
  confirmed?: boolean;
  confirmed_genre?: string | null;
  /** A credit that is no artist («Various Artists», «Unknown», …; the backend's PLACEHOLDER_ARTISTS): takes no genre. */
  placeholder?: boolean;
  id: number;
  normalized_name: string;
  canonical_name: string;
  aliases_json?: string | null;
  track_count: number;
  scene_cluster?: string | null;
  primary_subgenre?: string | null;
  secondary_subgenres_json?: string | null;
  typical_bpm_min?: number | null;
  typical_bpm_max?: number | null;
  energy_min?: number | null;
  energy_max?: number | null;
  set_role_hints_json?: string | null;
  confidence_label?: string | null;
  needs_review: boolean;
  notes?: string | null;
  raw_llm_json?: string | null;
  last_enriched_at?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface ArtistStats {
  total_artists: number;
  active_artists: number;
  unenriched_artists: number;
  needs_review_artists: number;
  /** «Νέα έρευνα για όλους»: artists whose finding the configured model did not make, and that model. */
  research_again_artists: number;
  research_model: string | null;
}

export interface DJSet {
  id: number;
  title: string;
  date?: string | null;
  notes?: string | null;
}

/** «Αυτόματο set»: the energy arc presets (`set_planner.ARCS`, `api/set_plan.py`'s `arc`). */
export type SetPlanArc = "journey" | "steady" | "rising" | "peak_first";

/** POST /set-plan: what the planner is asked (DJ profile only). */
export interface SetPlanRequest {
  start_track_id: number;
  end_track_id?: number;
  minutes?: number;
  track_count?: number;
  arc: SetPlanArc;
  /** BPM either side of the start (and end) tempo; null: no corridor. */
  bpm_drift: number | null;
  exclude_played_days?: number;
  exclude_in_sets: boolean;
  approved_only: boolean;
  energy_rated_only: boolean;
}

/** One row of a planned set; `reasons` are the recommender's, for the transition INTO this row. */
export interface SetPlanRow {
  track_id: number;
  artist?: string | null;
  title?: string | null;
  file_name?: string | null;
  bpm: number | null;
  key: string | null;
  key_uncertain: boolean;
  energy: number | null;
  /** 1-5, null for a track without an energy rating. */
  energy_band: number | null;
  personal_status: string;
  set_role: string | null;
  style: string | null;
  duration: number | null;
  start_seconds: number;
  score: number | null;
  match: number | null;
  reasons: string[];
  /** The arc's band for this position. */
  target_band: number | null;
  /** The track was scored to lead into the end track too. */
  into_end: boolean;
}

export interface SetPlanSummary {
  track_count: number;
  duration_seconds: number;
  /** The limits left no way to the length (or to the end track): the plan is shorter than asked. */
  short: boolean;
  /** In minutes: the plan stopped at the track cap (`set_planner.MAX_TRACKS`), not at the limits. */
  capped: boolean;
  arc: SetPlanArc;
  key_pairs: number;
  key_compatible: number;
  bpm_min: number;
  bpm_max: number;
  mean_match: number | null;
  energy_rated: number;
  on_arc: number;
  milliseconds: number;
}

export interface SetPlan {
  rows: SetPlanRow[];
  summary: SetPlanSummary;
}

/** GET /sets/summary: a set with its track count and total length («Διαχείριση sets»). */
export interface SetSummary extends DJSet {
  created_at: string;
  track_count: number;
  duration_seconds: number;
}

/** A logged play (GET /history); manual and set-logged rows have no deck, end or seconds. */
export interface PlayRecord {
  id: number;
  track_id: number;
  set_id: number | null;
  deck: "A" | "B" | null;
  played_at: string;
  ended_at: string | null;
  played_seconds: number | null;
  context: string | null;
}
export interface PlayHistoryEntry extends PlayRecord {
  mix_logs?: string[];
  track: Track;
}

/** A recording converted to AAC (.m4a); the WAV it came from is gone. */
/** A set recording in the export folder; `seconds` counts the audio written so far. `file`/`path` are the recording's
 *  first file; `files` every file it has written (a WAV continues in a new file every ~4 hours, a stopped AAC encoder
 *  in a new file at once), `current` the one being written; `notes` one Greek line per such change. */
export interface RecordingStatus {
  id: string;
  file: string;
  path: string;
  files: string[];
  current: string;
  format: "wav" | "aac";
  seconds: number;
  clipped: number;
  notes: { text: string; level: "info" | "warning" }[];
}

/** A finished set recording in the export folder, under its own name or one he gave it (`approximate`: its start time
 *  was not kept; `start_source`: where the start came from, null until known; `seconds` may be null until the selected
 *  recording's tracklist is read). */
export interface RecordingFile {
  file: string;
  seconds: number | null;
  started_at: string | null;
  approximate: boolean;
  audio: "aac" | "wav";
  bytes: number;
  start_source?: "sidecar" | "cut" | "matched" | "birth" | "name" | "written" | null;
}

/** A recording's loudness for the cover's strip: 1,400 buckets of RMS and peak, 0..1 (`GET …/envelope`). */
export interface RecordingEnvelope {
  seconds: number | null;
  rms: number[];
  peak: number[];
}

/** One of «Τα αρχεία μου»: his picture or loop, kept in the app's data folder on this computer (`GET /recordings/art`). */
export interface SetVideoArtItem {
  id: string;
  kind: "image" | "loop";
  /** The file's name when it was added (a tooltip, never a path). */
  label: string;
  width: number;
  height: number;
  alpha: boolean;
  seconds: number | null;
  fps: number | null;
  frames: number | null;
  bytes: number;
  sha256: string;
  added_at: string;
}

export interface SetVideoArtList {
  items: SetVideoArtItem[];
  bytes: number;
  limit: number;
}

/** What the page sends to make the video: one flattened still, or the layers the backend stacks over his loops. */
export type SetVideoRender =
  | { image: Blob }
  | {
      back: Blob;
      front: Blob;
      ground: string | null;
      box: string | null;
      boxRect: { x: number; y: number; w: number; h: number } | null;
      every: 300 | 120 | null;
    };

/** A recording's YouTube chapters (backend services/set_video.py). */
export interface RecordingTracklist {
  file: string;
  seconds: number | null;
  started_at: string | null;
  approximate: boolean;
  chapters: { seconds: number; track_id: number; label: string }[];
  text: string;
  youtube_ready: boolean;
  notes: string[];
}

/** The set video being made, or the last one (`share` 0..1 of the current `phase` while it runs, null when the length
 *  is unknown; `phase`: the loop's pieces first, then the video; `expected_bytes`: the file's size once known). */
export type RecordingVideoStatus =
  | { state: "idle" }
  | {
      state: "running" | "done" | "failed" | "stopped";
      id: string;
      source: string;
      output: string;
      seconds: number | null;
      done_seconds: number;
      share: number | null;
      copy_audio: boolean;
      message: string | null;
      phase?: "pieces" | "video";
      expected_bytes?: number | null;
    };

/** One deck in a deck-rescue snapshot, in the mixer store's own units (lib/mixer.ts). */
export interface DeckRescueDeck {
  track_id: number;
  position_s: number;
  pitch: number;
  range: number;
  keylock: boolean;
  eq: { hi: number; mid: number; lo: number };
  filter: number;
  trim: number;
  loop: { start_s: number; end_s: number } | null;
}
/** The decks' last state as the page sends it (POST /deck-rescue); at least one deck is not null. */
export interface DeckRescueBody {
  v: 1;
  decks: { A: DeckRescueDeck | null; B: DeckRescueDeck | null };
  mixer: { volume: { A: number; B: number }; crossfader: number; master: number };
}
/** A stored snapshot: the server stamps `saved_at` (unix seconds). */
export interface DeckRescueSnapshot extends DeckRescueBody {
  saved_at: number;
}

export type { SetTransition } from "./transitions/types";

export interface SetTrackRow {
  position: number;
  note?: string | null;
  track: Track;
  profile: Profile | null;
}

export interface SetAnalysis {
  track_count: number;
  total_duration: number;
  bpm_curve: (number | null)[];
  energy_curve: (number | null)[];
  darkness_curve: (number | null)[];
  /** Therapy's second line (valence 1-10); absent from an older backend. */
  valence_curve?: (number | null)[];
  repeated_artists: Record<string, number>;
  /** Why each is a risk: its status, or the floor-risk rule (the switch, or an old «Ιδιορρυθμία»). Greek in lib/setChecks.ts. */
  risky_tracks: { position: number; track_id: number; label: string; reason: "retired" | "avoid" | "floor" }[];
  not_approved: { position: number; track_id: number; label: string }[];
  /** One per neighbouring pair and kind; positions are the two rows' own. `message` is English and never shown. */
  transition_warnings: {
    kind: string; from_position: number; to_position: number; message: string;
    from_bpm?: number; to_bpm?: number; artist?: string;
    /** `noted_clash`: the 1 or 2 of the newest pair note for this order. */
    rating?: number;
  }[];
  /** Indexes into the curves where the style moves more than one rung of the style ladder. */
  style_breaks: number[];
}

export interface Recommendation {
  track_id: number;
  artist?: string | null;
  title?: string | null;
  bpm?: number | null;
  key?: string | null;
  bpm_is_analyzed?: boolean;
  key_is_analyzed?: boolean;
  /** The shown key carries the uncertain mark (`resolve_key`): the card's pill draws it as the Library does. */
  key_uncertain?: boolean;
  energy?: number | null;
  set_role?: string | null;
  /** «Φωνή», for the card's chip only. */
  vocal_density?: string | null;
  personal_status: string;
  score: number;
  /** Absolute musical fit 0–100 (tempo, key, style); null when nothing is comparable. */
  match: number | null;
  /** Canonical genre such as "Hi-Tech" or "Goa Trance". */
  style: string | null;
  /** Candidate BPM vs Track A in %, signed, one decimal. */
  bpm_delta_pct: number | null;
  reasons: string[];
}

/** How well one given track follows another, as `Recommendation` counts it; `reasons` only when they were asked for. */
export interface FitScore { track_id: number; match: number | null; score: number; bpm_delta_pct: number | null; reasons?: string[] }

export interface DuplicateGroup {
  id: number;
  reason?: string | null;
  status: string;
  tracks: {
    track_id: number;
    role?: string | null;
    artist?: string | null;
    title?: string | null;
    duration?: number | null;
    bpm?: number | null;
    extension: string;
    absolute_path: string;
    /** The last scan did not find the file. */
    missing?: boolean;
    /** The user's work (profile, tags, cues, sets, plays) is on this copy. */
    has_taste?: boolean;
    /** The file-quality verdict and its numbers (lib/fileQuality.ts); null before the analysis measured it. */
    quality?: string | null;
    quality_cutoff_hz?: number | null;
    quality_kbps?: number | null;
    quality_clips?: number | null;
    quality_errors?: number | null;
    codec?: string | null;
    bitrate?: number | null;
  }[];
  /** A suggestion only; `reason` is a key for `keeperReasonLabel`. */
  suggested_keep?: { track_id: number; reason: string } | null;
  /** The copies with the best quality verdict, when every copy is measured and the verdicts differ; else empty. */
  best_quality?: number[];
}

export interface MovedTrack {
  track_id: number;
  artist?: string | null;
  title?: string | null;
  duration?: number | null;
  extension: string;
  absolute_path: string;
}

/** A missing track with the user's work on it, and the present file that is the same recording. */
export interface MovedPair { old: MovedTrack; new: MovedTrack }

export interface MovedTracks {
  pairs: MovedPair[];
  missing_with_data: number;
  not_checked: number;
  ambiguous: number;
}

export type ReplaceMove = "profile" | "tags" | "cues" | "downbeat" | "drops" | "sets" | "lists" | "transitions" | "pair_notes" | "plays";

/** `GET /duplicates/replace`: what «Αντικατάσταση αρχείου» would move from the old track to the new one. */
export interface ReplacePreview {
  old: MovedTrack & { missing: boolean };
  new: MovedTrack & { missing: boolean };
  moves: Record<ReplaceMove, number>;
  bpm_by_hand: boolean;
  key_by_hand: boolean;
  /** One-per-track records the new file already has: its own stay. */
  kept_own: ("profile" | "downbeat")[];
  /** Seconds to add to a time in the old file to reach the same moment in the new one; null when not measured. */
  offset_s: number | null;
  /** The old track's timed work (cues, a hand downbeat, drop answers, saved transition points), and how much of it
   *  falls outside the new file. */
  timed: number;
  left_out: number;
}

export interface ReplaceResult {
  old_id: number;
  new_id: number;
  offset_s: number | null;
  moved_timed: number;
  left_out: number;
  set_ids: number[];
  backup: string;
  warning: string | null;
}

export interface SavedSearch {
  id: number;
  name: string;
  query: string;
  description?: string | null;
  pinned: boolean;
  sort_order: number;
  count: number;
}

/** One crate's matches for Library grouping (`GET /searches/membership`). */
export interface SearchMembership {
  id: number;
  name: string;
  query: string;
  track_ids: number[];
}

export interface PairNote {
  id: number;
  from_track_id: number;
  to_track_id: number;
  rating?: number | null;
  transition_type?: string | null;
  notes?: string | null;
}

export const STATUS_VALUES = [
  "unknown", "testing", "approved", "weapon", "retired", "avoid",
];

/** One automatic link (local file ↔ remote record) or fold (two remote records) from GET /identity/automatic-links. */
export interface AutomaticLinkRow {
  left_id: string;
  left_service: string;
  left_title: string | null;
  left_artist: string | null;
  left_duration_ms: number | null;
  left_permalink: string | null;
  left_file_name: string | null;
  right_id: string;
  right_service: string;
  right_title: string | null;
  right_artist: string | null;
  right_duration_ms: number | null;
  right_permalink: string | null;
  right_file_name: string | null;
  rule: string;
  accepted_at: string;
  batch: string | null;
  delta_seconds: number | null;
}
export interface AutomaticLinkBatch { id: string | null; link: number; fold: number; accepted_at: string }
export interface AutomaticLinks {
  total: number;
  items: AutomaticLinkRow[];
  rules: { link: Record<string, number>; fold: Record<string, number> };
  batches: AutomaticLinkBatch[];
}

// ---------------------------------------------------------------- «Καθαρά ονόματα»
// Mirrors of backend/app/api/names_status.py and names_decisions.py: change both sides together.
export type NameStatus = "sure" | "look" | "open" | "none" | "hand";
export interface NamesRunState { state: "idle" | "queued" | "running"; cause: string | null; job_id: number | null }
export interface NamesLastRun { finished_at: string; ruleset: string; cause: string; written: number; seconds: number }
export interface NamesStatus {
  on: boolean;
  can_turn_on: boolean;
  /** Greek; set while `can_turn_on` is false. */
  blocked_reason: string | null;
  ruleset: string;
  present: number;
  named: number;
  /** Present tracks whose raw tags were never read: «κάνε σάρωση». */
  unread: number;
  unreadable: number;
  counts: Record<NameStatus, number>;
  accepted: number;
  /** Rows whose name differs from the switch-off name (`names:changed`). */
  changed: number;
  /** Rows with an unacknowledged change (`names:new`). */
  new: number;
  run: NamesRunState;
  last_run: NamesLastRun | null;
  refusal: "key_version" | null;
  refusal_text: string | null;
}
export interface NameWhyStep { rule: string; field: string; text: string }
export interface NameWhyFact { label: string; value: string }
export interface NameWhyDecision {
  id: number;
  kind: string;
  source: string;
  source_text: string;
  undoable: boolean;
  created_at: string;
}
export interface NameWhyChange {
  prev_artist: string | null;
  prev_title: string | null;
  prev_folder: string | null;
  changed_at: string | null;
  cause_text: string;
}
export interface NameWhy {
  track_id: number;
  on: boolean;
  /** False: unread, missing or no run yet; every field below is then empty. */
  has_row: boolean;
  status: NameStatus | null;
  status_text: string;
  artist: string;
  title: string;
  folder: string;
  off_artist: string;
  off_title: string;
  open_question: string | null;
  open_code?: string;
  steps: NameWhyStep[];
  facts: NameWhyFact[];
  raw: {
    artist: string | null;
    title: string | null;
    album: string | null;
    track_no: string | null;
    state: "ok" | "unreadable" | null;
  };
  accepted: boolean;
  decision: NameWhyDecision | null;
  change: NameWhyChange | null;
  note: string | null;
  ruleset: string;
  /** A folder that names two or more of the track's artists: who they are, and whether «Καλλιτέχνες» counts
   *  the track for each of them (`split`) or for the folder as one artist. */
  artist_split?: { folder: string; members: string[]; split: boolean } | null;
}
export interface NameExampleTrack { track_id: number; artist: string; title: string; off_artist: string; off_title: string }
export interface NameAnswer {
  id: number;
  kind: string;
  scope: string;
  track_id: number | null;
  value: string;
  /** Greek: what was answered, readable without the question. */
  text: string;
  source: string;
  provisional: boolean;
  created_at: string;
  /** «άλλαξε N κομμάτια»; null until the run after the answer has finished. */
  reach: number | null;
  undoable: boolean;
  track: NameExampleTrack | null;
}
export interface NameQuestion {
  /** kind + "|" + scope */
  id: string;
  kind: string;
  scope: string;
  section: "open" | "pattern";
  /** Internal; never shown. */
  code: string;
  question: string;
  options: { letter: string; text: string }[];
  /** «Άλλο…» */
  allows_text: boolean;
  text_hint: string | null;
  recommended: string | null;
  why: string | null;
  track_count: number;
  examples: NameExampleTrack[];
  answer: NameAnswer | null;
}
export interface NameQuestions { open: NameQuestion[]; patterns: NameQuestion[]; has_run: boolean; run: NamesRunState }
export interface NameAnswerInput { kind: string; scope: string; letter?: string; text?: string }
export type NameReviewSection = "look" | "none" | "changed" | "open";
export interface NameReviewRow {
  track_id: number;
  artist: string;
  title: string;
  folder: string;
  off_artist: string;
  off_title: string;
  status: string;
  /** The deciding rule (look) or the cause key (changed). */
  group: string;
  reason: string;
  accepted: boolean;
  prev_artist: string | null;
  prev_title: string | null;
  prev_folder: string | null;
  changed_at: string | null;
  cause_text: string;
}
export interface NameReview {
  section: string;
  total: number;
  groups: { key: string; label: string; count: number }[];
  items: NameReviewRow[];
  offset: number;
  limit: number;
}
export interface NameCount { count: number; dry_run: boolean }

// Optional conversions from old profile fields (backend api/taste_conversions.py; Settings › «Metadata» › «Παλιά πεδία»)
export type TasteConversionKind = "intensity_energy" | "break_character" | "bridge_role";
/** One «Διάλειμμα» word and the vocabulary value it becomes; `missing` when the vocabulary has no such value. */
export interface TasteConversionPart { source: string; target: string; count: number; missing: boolean }
export interface TasteConversion {
  kind: TasteConversionKind;
  /** Tracks a run would write now. */
  count: number;
  blocked: "no_vocabulary" | null;
  vocabulary_label: string | null;
  source_count: number;
  parts: TasteConversionPart[];
}
/** A run that was not undone. `undo_count` values are still as the run wrote them; `kept` changed since. */
export interface TasteConversionBatch {
  id: number;
  kind: TasteConversionKind;
  created_at: string;
  count: number;
  undo_count: number;
  kept: number;
}
export interface TasteConversionsOverview { conversions: TasteConversion[]; batches: TasteConversionBatch[] }
/** `expected` is the count the DJ confirmed; a real call without it is refused. */
export interface TasteConversionRequest { profile: "dj" | "therapy"; dry_run?: boolean; expected?: number }
export interface TasteConversionChange { track_id: number; value: number | string | null }
export interface TasteConversionRun {
  kind: TasteConversionKind;
  dry_run: boolean;
  count: number;
  parts: TasteConversionPart[];
  written: number;
  batch_id: number | null;
  backup: string | null;
  /** The profile field written; null is the vocabulary. */
  field: "energy" | "set_role" | null;
  changes: TasteConversionChange[];
}
/** «Αφαίρεση από τη συλλογή» (backend services/library_removal.py): records only, never a file. */
export type LibraryRemovalScope =
  | { scope: "missing" }
  | { scope: "folder"; root_key: string }
  | { scope: "tracks"; track_ids: number[] };
export type LibraryRemovalRequest = LibraryRemovalScope & {
  /** The tracks loaded on this page's decks: a removal that names one is refused. */
  deck_track_ids: number[];
  dry_run?: boolean;
  /** The count the user confirmed; a real call without it is refused. */
  expected?: number;
  /** The dry run's `digest`: the same count of other tracks is refused too. */
  digest?: string;
};
/** What goes with the tracks, as counts. Empty when no track is named. */
export interface LibraryRemovalLost {
  rated: number;
  tagged: number;
  with_cues: number;
  with_downbeat: number;
  with_grid: number;
  in_sets: number;
  set_rows: number;
  sets: number;
  transitions: number;
  pair_notes: number;
  plays: number;
  played: number;
  name_answers: number;
  source_links: number;
  drop_answers: number;
}
export interface LibraryRemovalResult {
  scope: "missing" | "folder" | "tracks";
  dry_run: boolean;
  count: number;
  /** How many of them are marked as missing. */
  missing: number;
  /** How many still have their file inside a music folder that is switched on: the next scan lists them again. */
  returning: number;
  lost: Partial<LibraryRemovalLost>;
  removed: number;
  batch_id: number | null;
  backup: string | null;
  track_ids: number[];
  set_ids: number[];
  /** Which tracks `count` stands for; sent back with `expected`. */
  digest: string;
  /** Greek; the removal stands, something that follows it did not finish. */
  warning: string | null;
}
export interface LibraryRemovalOverview {
  missing: number;
  /** Every music folder with the tracks the library holds for it. */
  folders: { root_key: string; path: string; enabled: boolean; count: number }[];
}
export interface TasteConversionUndo {
  batch_id: number;
  kind: TasteConversionKind;
  dry_run: boolean;
  count: number;
  kept: number;
  cleared: number;
  backup: string | null;
  field: "energy" | "set_role" | null;
  changes: TasteConversionChange[];
}
