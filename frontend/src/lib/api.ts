import type { ImportedListDetail, ImportedLists } from "./importedLists";
import type { PlaylistCreated, PlaylistPreview } from "./playlistImport";
import type { BackendCapabilities } from "./capabilities";
import type { DesktopConfig, LibraryRoot } from "./desktopRuntime";
import type { ExchangePreview, ExchangeExport } from "./libraryExchange";
import type { SetStoryReading } from "./setStory";
import { announceSetCatalogChanged, announceSetChanged } from "./setChanges";
import type { AutomixPlan } from "./automix";
import { reorderQuery, type OrderProposal, type ReorderOptions } from "./setReorder";
import type { DjStats } from "./djStats";
import type { LlmSettingsView, LlmTestResult } from "./llmSettings";
import type { BackupsOverview, RestoreRequested } from "./backups";
import {
  checkForm, type FileService, type ImportCheck, type ImportPreview, type ImportReport, type ImportRunning, type LikesSnapshot, type StreamingAccount,
} from "./fileImport";
import type { ConnectStarted, LiveAttempt, LiveDecision, LiveItem, LiveItems, LiveListsAnswer, LiveService, LiveStatus } from "./liveLists";
import type { Places } from "./wherePlaces";
import type { ExportFolder, ExportFolderChoice } from "./exportFolder";
import type { SimilarSoundResult } from "./similarSound";
import type { SimilarOrder } from "./soundSort";
import type { PreviewList, ReplaceList } from "./replaceList";
import type { SoundFamiliesResult } from "./soundFamilies";
import type { EnergyDirection } from "./energyDirection";
import type { RecordingReview, RecordingReviewFile, RecordingReviewJob } from "./recordingReview";
import type { CopyDestination, CopyJob, CopyPlan, GigCheck } from "./gigPrep";
import type { RekordboxExportBody, RekordboxExported } from "./rekordboxExport";
import type { MusicMirror, MusicMirrorChoice } from "./musicMirror";
import { catalogFrom, favouritesFrom, presetAnswer, type MilkdropCatalog, type MilkdropJob, type MilkdropOverview, type MilkdropPack, type MilkdropTexture } from "./projectm";
import type { PresetFetch } from "./projectmController";
import type { OscBody } from "./oscOut";
import type {
  NameAnswer,
  NameAnswerInput,
  NameCount,
  NameQuestions,
  NameReview,
  NameReviewSection,
  NameWhy,
  NamesRunState,
  NamesStatus,
} from "./types";
import { API_UNREACHABLE, apiError, errorStatus, translateApiError } from "./labels";
import { getPref } from "./prefs";
import { announceProfile, announceTrackTags } from "./profileUpdates";
import { DEFAULT_DJ_RANGE, isTempoRangeKey, validRootRanges, type DjRangeKey, type TempoRangeKey } from "./tempoRanges";
import type {
  ArtistName,
  ArtistProfile,
  ArtistStats,
  BpmAnalysisSummary,
  BpmUpdate,
  BpmReviewPage,
  BpmReviewTrack,
  DeckRescueBody,
  DeckRescueSnapshot,
  DJSet,
  SetPlan,
  SetPlanArc,
  SetPlanRequest,
  SetSummary,
  DuplicateGroup,
  MovedTracks,
  ReplacePreview,
  ReplaceResult,
  BatchEditRequest,
  BatchEditResult,
  BatchUndoResult,
  BeatGridDto,
  Facet,
  FacetValue,
  FolderCount,
  Job,
  DjayImportStatus,
  TraktorImportReport,
  TraktorImportStatus,
  KeyStats,
  CollectionGaps,
  KeyUpdate,
  PairNote,
  PlayHistoryEntry,
  PlayRecord,
  Profile,
  RecordingEnvelope,
  RecordingFile,
  RecordingTracklist,
  RecordingVideoStatus,
  RecordingStatus,
  SetVideoArtItem,
  SetVideoArtList,
  SetVideoRender,
  FitScore,
  Recommendation,
  SavedSearch,
  SearchMembership,
  SetAnalysis,
  SetTrackRow,
  SoundCloudImportResult,
  SoundCloudReviewPage,
  SoundCloudSummary,
  Tag,
  Track,
  TrackCue,
  TrackCueCreate,
  TrackCueUpdate,
  SoundCloudTrackDetail,
  TasteConversionKind,
  TasteConversionRequest,
  TasteConversionRun,
  TasteConversionUndo,
  LibraryRemovalOverview,
  LibraryRemovalRequest,
  LibraryRemovalResult,
  TasteConversionsOverview,
} from "./types";
import type { SetTransition, TransitionParams } from "./transitions/types";
import type { PartId, PartWaiting } from "./analysisParts";
import type { CarriedTransition } from "./transitions/carry";
import { learnedDropsOn, type StructureSummary, type TrackStructure } from "./trackStructure";
import type { DropLearningStatus, DropVerdictResult } from "./learnedDrops";
import type { WaveStripDto } from "./waveStrip";

const BASE = "/api";

export type AnalyzeOptions = {
  force?: boolean;
  limit?: number;
  tempoRange?: TempoRangeKey;
  rootRanges?: Record<string, DjRangeKey>;
  /** A scope (track ids XOR query; "" is the whole library) re-analyses exactly those tracks. */
  trackIds?: number[];
  query?: string;
  dryRun?: boolean;
  /** «Ανάλυση στη φόρτωση»: with one track id; the job analyses only what the track lacks, in its folder's window. */
  onLoad?: boolean;
  /** Only these parts of an «Ανάλυση · μόνο νέα» (lib/analysisParts.ts); without it, all of them. */
  parts?: PartId[];
};

/** Request body for POST /scan/analyze. Stale stored window keys are sent as the default, never as a 422. */
export function analyzeRequestBody(opts: AnalyzeOptions = {}): Record<string, unknown> {
  const tempo_range = isTempoRangeKey(opts.tempoRange) ? opts.tempoRange : DEFAULT_DJ_RANGE;
  const scope = opts.trackIds ? { track_ids: opts.trackIds } : opts.query !== undefined ? { query: opts.query } : null;
  if (scope) return {
    tempo_range, ...scope,
    ...(opts.onLoad ? { on_load: true, root_ranges: validRootRanges(opts.rootRanges) } : {}),
    ...(opts.dryRun ? { dry_run: true } : {}),
  };
  return { force: opts.force ?? false, limit: opts.limit ?? null, tempo_range, root_ranges: validRootRanges(opts.rootRanges),
    ...(opts.parts ? { parts: opts.parts } : {}) };
}

/** `fetch` rejects with a TypeError whose text is the browser's own English; aborts pass through untouched. */
async function send(path: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(BASE + path, init);
  } catch (cause) {
    if (cause instanceof TypeError) throw new Error(API_UNREACHABLE);
    throw cause;
  }
}

// The recommender and the «Αυτόματο» resolver read some DJ ratings (services/recommender.py, set_transitions.py).
// A therapy library says so, and no such reader acts; a DJ request stays byte for byte what it was.
const isTherapy = () => getPref("libraryProfile") === "therapy";
const profileField = (): { profile?: "therapy" } => (isTherapy() ? { profile: "therapy" } : {});
const profileQuery = () => (isTherapy() ? "?profile=therapy" : "");

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await send(path, {
    ...(init?.body instanceof FormData ? {} : { headers: { "Content-Type": "application/json" } }),
    ...init,
  });
  if (!res.ok) {
    let detail = res.statusText;
    let code: string | undefined;
    try {
      const body = await res.json();
      const value = body.detail;
      if (typeof value === "string") detail = value;
      else if (Array.isArray(value)) detail = value.map(entry => entry.msg).filter(Boolean).join(" · ") || detail;
      if (typeof body.code === "string") code = body.code;
    } catch {
      /* ignore */
    }
    // The message is the Greek text alone (it is shown as is); `status` and `code` (e.g. dataset_busy) let a caller
    // tell errors apart (errorStatus in labels.ts).
    throw apiError(res.status, translateApiError(res.status, detail), code);
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

/** Binary GET (detail waveform). With `etag`, a 304 means the caller's cached copy is still valid. */
async function reqBuffer(path: string, opts: { etag?: string | null; signal?: AbortSignal } = {}):
  Promise<{ status: 200; data: ArrayBuffer; etag: string | null } | { status: 304 }> {
  const res = await send(path, { signal: opts.signal, headers: opts.etag ? { "If-None-Match": opts.etag } : undefined });
  if (res.status === 304) return { status: 304 };
  if (!res.ok) throw apiError(res.status, translateApiError(res.status, res.statusText));
  return { status: 200, data: await res.arrayBuffer(), etag: res.headers.get("ETag") };
}

/** Binary GET as a Blob; a refusal reads as req's Greek message. */
async function reqBlob(path: string, signal?: AbortSignal): Promise<Blob> {
  const res = await send(path, { signal });
  if (!res.ok) {
    let detail = res.statusText;
    try { const body = await res.json(); if (typeof body.detail === "string") detail = body.detail; } catch { /* ignore */ }
    throw apiError(res.status, translateApiError(res.status, detail));
  }
  return res.blob();
}

export const api = {
  capabilities: () => req<BackendCapabilities>("/capabilities"),
  health: () => req<Record<string, unknown>>("/health"),
  settings: () => req<Record<string, unknown>>("/settings"),
  llmSettings: () => req<LlmSettingsView>("/llm-settings"),
  saveLlmSettings: (patch: Record<string, string> | { mix_written: boolean }) =>
    req<LlmSettingsView>("/llm-settings", { method: "POST", body: JSON.stringify(patch) }),
  deleteLlmApiKey: () => req<LlmSettingsView>("/llm-settings/api-key", { method: "DELETE" }),
  testLlmConnection: (draft: Record<string, string>) =>
    req<LlmTestResult>("/llm-settings/test", { method: "POST", body: JSON.stringify(draft) }),
  desktopConfig: () => req<DesktopConfig>("/desktop/config"),
  patchDesktopConfig: (library_roots: LibraryRoot[]) => req<DesktopConfig>("/desktop/config", {
    method: "PATCH", body: JSON.stringify({ library_roots }),
  }),
  /** The skipped subfolders alone: the backend writes them with no restart (the next scan reads them). */
  patchScanSkips: (scan_skips: Record<string, string[]>) => req<DesktopConfig>("/desktop/config", {
    method: "PATCH", body: JSON.stringify({ scan_skips }),
  }),
  exportExchange: (chooseDestination = false) => req<ExchangeExport>("/exchange/export", {
    method: "POST", body: JSON.stringify({ choose_destination: chooseDestination }),
  }),
  inspectExchange: (file: File) => {
    const body = new FormData(); body.append("file", file);
    return req<ExchangePreview>("/exchange/inspect", { method: "POST", body });
  },
  commitExchange: (preview: ExchangePreview, decision: "import" | "replace") =>
    req<{ accepted: boolean }>("/desktop/exchange/commit", { method: "POST", body: JSON.stringify({
      preview_id: preview.preview_id, decision, local_digest: preview.local_digest,
    }) }),

  // tracks
  /** `after` is a keyset cursor (a track id); the server answers 404 when that track is gone. */
  listTracks: (q?: string, limit = 300, offset = 0, after?: number, signal?: AbortSignal) =>
    req<Track[]>(`/tracks?limit=${limit}${offset ? `&offset=${offset}` : ""}${after != null ? `&after=${after}` : ""}${q ? `&q=${encodeURIComponent(q)}` : ""}`, { signal }),
  listFolders: () => req<FolderCount[]>("/tracks/folders"),
  getTrack: (id: number) => req<SoundCloudTrackDetail>(`/tracks/${id}`),
  /** A track's sections and phrase lines; rejects (404) when it has no structure. */
  getTrackStructure: (id: number) => req<TrackStructure>(`/tracks/${id}/structure${learnedDropsOn() ? "?drops=learned" : ""}`),
  /** «Παρόμοιος ήχος»: the tracks whose sound is nearest to this one's, nearest first (read-only). */
  getSimilarSound: (id: number, limit = 12) => req<SimilarSoundResult>(`/tracks/${id}/similar?limit=${limit}`),
  getSimilarOrder: (id: number) => req<SimilarOrder>(`/tracks/${id}/similar-order`),
  getRatingHints: (id: number) => req<unknown>(`/tracks/${id}/rating-hints`),
  /** «Οικογένειες ήχου»: the families the analysis grouped the library into, with the facts that name them (read-only). */
  getSoundFamilies: () => req<SoundFamiliesResult>("/sound-families"),
  /** The sections of up to 300 tracks, keyed by track id; tracks without a structure are left out. */
  getTrackStructures: (ids: number[]) =>
    req<Record<string, StructureSummary>>(`/tracks/structures?ids=${ids.join(",")}${learnedDropsOn() ? "&drops=learned" : ""}`),
  setDropVerdict: (trackId: number, start_s: number, verdict: boolean) =>
    req<DropVerdictResult>(`/tracks/${trackId}/drop-verdict`, { method: "POST", body: JSON.stringify({ start_s, verdict }) }),
  deleteDropVerdict: (trackId: number, start_s: number) =>
    req<{ removed: boolean }>(`/tracks/${trackId}/drop-verdict?start_s=${encodeURIComponent(start_s)}`, { method: "DELETE" }),
  getDropLearning: () => req<DropLearningStatus>("/drop-learning"),
  adoptDropModel: (id: number) =>
    req<DropLearningStatus>("/drop-learning/adopt", { method: "POST", body: JSON.stringify({ id }) }),
  revertDropModel: () => req<DropLearningStatus>("/drop-learning/revert", { method: "POST" }),
  getWaveformStrips: (ids: number[]) => req<Record<string, WaveStripDto | null>>(`/tracks/waveform-strips?ids=${ids.join(",")}`),
  getTrackCues: (trackId: number) => req<TrackCue[]>(`/tracks/${trackId}/cues`),
  createTrackCue: (trackId: number, input: TrackCueCreate) =>
    req<TrackCue>(`/tracks/${trackId}/cues`, { method: "POST", body: JSON.stringify(input) }),
  updateTrackCue: (trackId: number, cueId: number, input: TrackCueUpdate) =>
    req<TrackCue>(`/tracks/${trackId}/cues/${cueId}`, { method: "PATCH", body: JSON.stringify(input) }),
  deleteTrackCue: (trackId: number, cueId: number) =>
    req<void>(`/tracks/${trackId}/cues/${cueId}`, { method: "DELETE" }),
  getWaveform: (id: number) => req<{ peaks: number[]; rms?: number[]; duration?: number; version?: number }>(`/tracks/${id}/waveform`),
  getWaveformDetail: (id: number, opts?: { etag?: string | null; signal?: AbortSignal }) => reqBuffer(`/tracks/${id}/waveform/detail`, opts),
  getWaveformDensity: (id: number, geometry: { tileIndex: number; pixelsPerSecond: number; height: number; dpr: number; detailDigest?: string }, signal?: AbortSignal) => {
    const query = new URLSearchParams({ tile_index: String(geometry.tileIndex), pixels_per_second: String(geometry.pixelsPerSecond), height: String(geometry.height), dpr: String(geometry.dpr) });
    if (geometry.detailDigest) query.set("detail_digest", geometry.detailDigest);
    return reqBuffer(`/tracks/${id}/waveform/density?${query}`, { signal });
  },
  /** The stored beat grid, or null when the track has none (404). */
  getBeatGrid: async (id: number): Promise<BeatGridDto | null> => {
    try { return await req<BeatGridDto>(`/tracks/${id}/beatgrid`); }
    catch (cause) { if (errorStatus(cause) === 404) return null; throw cause; }
  },
  /** Whether the analysis measured the track's own grid (with a grid or without): the grid route answers 404 for both "never" and "none". */
  getGridMeasured: (id: number) => req<{ measured: boolean }>(`/tracks/${id}/grid-measured`),
  /** The user's marked downbeat (CrateMind-owned phase reference), or null. */
  getTrackDownbeat: (id: number) => req<{ downbeat_s: number | null }>(`/tracks/${id}/downbeat`),
  setTrackDownbeat: (id: number, downbeat_s: number) =>
    req<{ downbeat_s: number }>(`/tracks/${id}/downbeat`, { method: "POST", body: JSON.stringify({ downbeat_s }) }),
  deleteTrackDownbeat: (id: number) => req<void>(`/tracks/${id}/downbeat`, { method: "DELETE" }),
  setBpmOctave: (trackId: number, factor: 0.5 | 2) =>
    req<BpmUpdate>(`/tracks/${trackId}/bpm`, { method: "POST", body: JSON.stringify({ factor }) }),
  /** A BPM typed by hand; like ×½ / ×2 it is stored only in CrateMind. */
  setBpmValue: (trackId: number, value: number) =>
    req<BpmUpdate>(`/tracks/${trackId}/bpm`, { method: "POST", body: JSON.stringify({ value }) }),
  resetBpm: (trackId: number) => req<BpmUpdate>(`/tracks/${trackId}/bpm`, { method: "DELETE" }),
  /** A key picked by hand (any notation; stored as its Camelot code, only in CrateMind), and its removal. */
  setKey: (trackId: number, value: string) =>
    req<KeyUpdate>(`/tracks/${trackId}/key`, { method: "POST", body: JSON.stringify({ value }) }),
  resetKey: (trackId: number) => req<KeyUpdate>(`/tracks/${trackId}/key`, { method: "DELETE" }),
  updateProfile: (id: number, patch: Partial<Profile>) =>
    req<Profile>(`/tracks/${id}/profile`, { method: "PATCH", body: JSON.stringify(patch) }),
  batchProfile: (track_ids: number[], profile: Partial<Profile>) =>
    req<{ updated: number }>(`/tracks/batch-profile`, {
      method: "POST",
      body: JSON.stringify({ track_ids, profile }),
    }),
  /** A written profile patch is announced for every track the write's result names (lib/profileUpdates.ts), with no
   * read of its own; a dry run or tags alone announce nothing. */
  batchEdit: async (body: BatchEditRequest): Promise<BatchEditResult> => {
    const result = await req<BatchEditResult>(`/tracks/batch-profile`, { method: "POST", body: JSON.stringify(body) });
    const patch = !body.dry_run && body.profile && Object.keys(body.profile).length ? body.profile : null;
    if (patch) for (const id of result.track_ids ?? body.track_ids ?? []) announceProfile(id, patch);
    return result;
  },
  /** «Αναίρεση» of one bulk edit. The fields put back are announced per track, and the tracks whose tags changed. */
  undoBatchEdit: async (batchId: number): Promise<BatchUndoResult> => {
    const result = await req<BatchUndoResult>(`/tracks/batch-profile/${batchId}/undo`, { method: "POST" });
    for (const { track_id, patch } of result.changes) announceProfile(track_id, patch);
    announceTrackTags(result.tag_track_ids);
    return result;
  },
  /** `within`: count only among the tracks that search selects (a Library view's scope). */
  trackCount: (q: string, within?: string, signal?: AbortSignal) =>
    req<{ count: number }>(
      `/tracks/count?q=${encodeURIComponent(q)}${within?.trim() ? `&within=${encodeURIComponent(within)}` : ""}`, { signal },
    ),
  /** `q`: the statistics of only the tracks that search selects; blank, every track. */
  keyStats: (signal?: AbortSignal, q?: string) =>
    req<KeyStats>(q?.trim() ? `/tracks/key-stats?q=${encodeURIComponent(q)}` : "/tracks/key-stats", { signal }),

  collectionGaps: (signal?: AbortSignal, q?: string) =>
    req<CollectionGaps>(q?.trim() ? `/tracks/collection-gaps?q=${encodeURIComponent(q)}` : "/tracks/collection-gaps", { signal }),

  // artists
  listArtists: (opts?: {
    q?: string;
    confidence_label?: string;
    needs_review?: boolean;
    min_track_count?: number;
    max_track_count?: number;
    limit?: number;
    offset?: number;
  }) => {
    const params = new URLSearchParams();
    if (opts?.q) params.set("q", opts.q);
    if (opts?.confidence_label) params.set("confidence_label", opts.confidence_label);
    if (typeof opts?.needs_review === "boolean") params.set("needs_review", String(opts.needs_review));
    if (typeof opts?.min_track_count === "number") params.set("min_track_count", String(opts.min_track_count));
    if (typeof opts?.max_track_count === "number") params.set("max_track_count", String(opts.max_track_count));
    if (typeof opts?.limit === "number") params.set("limit", String(opts.limit));
    if (typeof opts?.offset === "number") params.set("offset", String(opts.offset));
    const qs = params.toString();
    return req<ArtistProfile[]>(`/artists${qs ? `?${qs}` : ""}`);
  },
  /** Every artist with a track, most tracks first: the search suggestions' names (one light read per focus of the field). */
  artistNames: () => req<ArtistName[]>("/artists/names"),
  getArtist: (id: number) => req<ArtistProfile>(`/artists/${id}`),
  compareArtists: () => req<{job: Job; snapshot: string}>("/artists/compare", {method: "POST", body: "{}"}),
  artistComparisonStatus: () => req<Job | null>("/artists/comparison-status"),
  chooseArtistFinding: (id: number, choice: string, subgenre?: string) => req<ArtistProfile>(`/artists/${id}/review`, {method: "POST", body: JSON.stringify({choice, subgenre})}),
  artistStats: () => req<ArtistStats>("/artists/stats"),
  rebuildArtists: () => req<Record<string, number>>("/artists/rebuild", { method: "POST", body: "{}" }),
  enrichArtists: (body: { limit?: number; again?: boolean } = {}) =>
    req<Job>("/artists/enrich", { method: "POST", body: JSON.stringify(body) }),
  stopArtistEnrich: (jobId: number) => req<Job>(`/artists/enrich/${jobId}/stop`, { method: "POST", body: "{}" }),

  // saved searches / Memory Crates
  listSearches: () => req<SavedSearch[]>("/searches"),
  listPinnedSearches: () => req<Omit<SavedSearch, "count">[]>("/searches?pinned=true"),
  createSearch: (name: string, query: string) =>
    req<SavedSearch>("/searches", { method: "POST", body: JSON.stringify({ name, query }) }),
  updateSearch: (id: number, patch: Partial<SavedSearch>) =>
    req<SavedSearch>(`/searches/${id}`, { method: "PATCH", body: JSON.stringify(patch) }),
  deleteSearch: (id: number) =>
    req<unknown>(`/searches/${id}`, { method: "DELETE" }),
  /** Every crate's track ids over the whole library, in the crate list's order (Library «Ομαδοποίηση»). */
  searchMembership: () => req<SearchMembership[]>("/searches/membership"),

  // pair notes
  listPairNotes: (trackId: number) =>
    req<PairNote[]>(`/pair-notes?track_id=${trackId}`),
  listAllPairNotes: () => req<PairNote[]>("/pair-notes"),
  createPairNote: (body: Record<string, unknown>) =>
    req<PairNote>("/pair-notes", { method: "POST", body: JSON.stringify(body) }),
  logSetPlay: (setId: number, body: Record<string, unknown> = {}) =>
    req<{ tracks_logged: number }>(`/sets/${setId}/log-play`, {
      method: "POST",
      body: JSON.stringify(body),
    }),

  // tags
  listTags: () => req<Tag[]>("/tags"),
  assignTag: (trackId: number, name: string) =>
    req<unknown>(`/tracks/${trackId}/tags`, { method: "POST", body: JSON.stringify({ name }) }),
  removeTag: (trackId: number, tagId: number) =>
    req<unknown>(`/tracks/${trackId}/tags/${tagId}`, { method: "DELETE" }),

  // facets (vocabularies)
  listFacets: () => req<Facet[]>("/facets"),
  createFacet: (body: { label: string; multi: boolean; key?: string }) =>
    req<Facet>("/facets", { method: "POST", body: JSON.stringify(body) }),
  updateFacet: (id: number, body: { label?: string; multi?: boolean; sort_order?: number }) =>
    req<Facet>(`/facets/${id}`, { method: "POST", body: JSON.stringify(body) }),
  deleteFacet: (id: number, force = false) =>
    req<{ deleted_values: number; untagged_tracks: number }>(`/facets/${id}?force=${force}`, { method: "DELETE" }),
  addFacetValue: (facetId: number, value: string) =>
    req<FacetValue>(`/facets/${facetId}/values`, { method: "POST", body: JSON.stringify({ value }) }),
  renameFacetValue: (valueId: number, value: string) =>
    req<FacetValue & { rewritten_searches: number }>(`/facets/values/${valueId}`, {
      method: "POST", body: JSON.stringify({ value }),
    }),
  deleteFacetValue: (valueId: number, force = false) =>
    req<{ removed_assignments: number; broken_searches: string[] }>(`/facets/values/${valueId}?force=${force}`, {
      method: "DELETE",
    }),
  loadFacetPreset: (name: string) =>
    req<{ created_facets: number; created_values: number; adopted_tags: number }>(
      `/facets/presets/${encodeURIComponent(name)}`, { method: "POST", body: "{}" },
    ),
  facetCounts: (q: string) =>
    req<{ total: number; counts: Record<string, number> }>(`/facets/counts?q=${encodeURIComponent(q)}`),

  // scan
  startScan: (roots?: string[], mode: "full" | "delta" = "full", opts?: { tempoRange: TempoRangeKey; rootRanges: Record<string, DjRangeKey>; allowMassMissing?: boolean; fingerprintNew?: boolean }) =>
    req<Job>("/scan/start", {
      method: "POST",
      body: JSON.stringify({
        roots: roots ?? null,
        mode,
        ...(opts ? {
          tempo_range: isTempoRangeKey(opts.tempoRange) ? opts.tempoRange : DEFAULT_DJ_RANGE,
          root_ranges: validRootRanges(opts.rootRanges),
          ...(opts.allowMassMissing ? { allow_mass_missing: true } : {}),
          ...(opts.fingerprintNew ? { fingerprint_new: true } : {}),
        } : {}),
      }),
    }),
  scanStatus: (jobId?: number, signal?: AbortSignal) =>
    req<Job | null>(`/scan/status${jobId ? `?job_id=${jobId}` : ""}`, { signal }),
  getDjayImport: () => req<DjayImportStatus>("/import/djay"),
  startDjayImport: () => req<Job>("/import/djay", { method: "POST", body: "{}" }),
  removeDjayBeatgrids: () => req<{ removed: number }>("/import/djay", { method: "DELETE" }),
  getTraktorImport: () => req<TraktorImportStatus>("/import/traktor"),
  importTraktorKeys: () => req<TraktorImportReport>("/import/traktor", { method: "POST", body: "{}" }),
  startDuplicateScan: () => req<Job>("/scan/duplicates", { method: "POST", body: "{}" }),
  startFingerprint: () => req<Job>("/scan/fingerprint", { method: "POST", body: "{}" }),
  startAnalyze: (opts?: Omit<AnalyzeOptions, "dryRun">) =>
    req<Job>("/scan/analyze", { method: "POST", body: JSON.stringify(analyzeRequestBody(opts)) }),
  stopAnalyze: (jobId: number) => req<Job>(`/scan/analyze/${jobId}/stop`, { method: "POST", body: "{}" }),
  stopScan: (jobId: number) => req<Job>(`/scan/${jobId}/stop`, { method: "POST", body: "{}" }),
  /** Tracks that wait for work «Ανάλυση · μόνο νέα» would do: a count, read once per Library visit. */
  /** What waits in each part of the analysis, for the window that starts it. */
  analysisParts: () => req<PartWaiting[]>("/scan/analysis-parts"),
  analysisPending: () => req<{ new: number; outdated: number }>("/scan/analysis-pending"),
  analyzeDryRun: (opts: { tempoRange: TempoRangeKey; trackIds?: number[]; query?: string }) =>
    req<{ matched: number }>("/scan/analyze", {
      method: "POST",
      body: JSON.stringify(analyzeRequestBody({ ...opts, dryRun: true })),
    }),
  bpmAnalysisSummary: () => req<BpmAnalysisSummary>("/analysis/bpm/summary"),
  bpmReview: (scope: "review" | "conflicts" = "conflicts", limit = 40, offset = 0) =>
    req<BpmReviewPage>(
      `/analysis/bpm/review?scope=${scope}&limit=${limit}&offset=${offset}`,
    ),
  recomputeBpmConsensus: () =>
    req<BpmAnalysisSummary>("/analysis/bpm/recompute", {
      method: "POST",
      body: "{}",
    }),
  retryBpmFailures: () =>
    req<{ reccobeats_reset: number }>("/analysis/bpm/retry-failures", {
      method: "POST",
      body: "{}",
    }),
  resolveBpm: (
    trackId: number,
    source:
      | "auto"
      | "metadata"
      | "local"
      | "essentia"
      | "reccobeats"
      | "getsongbpm"
      | "cyanite",
  ) =>
    req<BpmReviewTrack>(`/analysis/bpm/tracks/${trackId}/resolve`, {
      method: "POST",
      body: JSON.stringify({ source }),
    }),

  // SoundCloud likes metadata
  soundCloudSummary: () => req<SoundCloudSummary>("/soundcloud/summary"),
  soundCloudReview: (limit = 40, offset = 0) =>
    req<SoundCloudReviewPage>(`/soundcloud/review?limit=${limit}&offset=${offset}`),
  acceptSoundCloudCandidate: (trackId: number, soundCloudTrackId: number) =>
    req<unknown>(`/soundcloud/review/${trackId}/${soundCloudTrackId}/accept`, {
      method: "POST",
      body: "{}",
    }),
  rejectSoundCloudCandidate: (trackId: number, soundCloudTrackId: number) =>
    req<unknown>(`/soundcloud/review/${trackId}/${soundCloudTrackId}/reject`, {
      method: "POST",
      body: "{}",
    }),
  importSoundCloudBatch: (body: { run_id: string; items: unknown[]; complete: boolean }) =>
    req<SoundCloudImportResult>("/soundcloud/import-batch", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  // «Λίστα αντικατάστασης» (lib/replaceList.ts): the suspect files, «Αγνόησε» and its undo, the list's export.
  replaceList: () => req<ReplaceList>(`/quality/replace-list${isTherapy() ? "?profile=therapy" : ""}`),
  previewList: () => req<PreviewList>(`/quality/previews${isTherapy() ? "?profile=therapy" : ""}`),
  ignoreQuality: (trackIds: number[], ignored: boolean) =>
    req<{ changed: number; track_ids: number[] }>("/quality/ignore", { method: "POST", body: JSON.stringify({ track_ids: trackIds, ignored }) }),
  exportReplaceList: (body: { format: "csv" | "markdown"; group: "artist" | "folder"; track_ids: number[] }) =>
    req<{ path: string; count: number }>("/quality/replace-list/export", {
      method: "POST", body: JSON.stringify({ ...body, ...profileField(), overwrite: true }),
    }),

  // duplicates
  listDuplicates: (signal?: AbortSignal) => req<DuplicateGroup[]>("/duplicates", { signal }),
  listMovedTracks: (signal?: AbortSignal) => req<MovedTracks>("/duplicates/moved", { signal }),
  mergeMovedTracks: (pairs: { old_id: number; new_id: number }[]) =>
    req<{ merged: number; skipped: number }>("/duplicates/moved/merge", { method: "POST", body: JSON.stringify({ pairs }) }),
  replacePreview: (oldId: number, newId: number, signal?: AbortSignal) =>
    req<ReplacePreview>(`/duplicates/replace?old_id=${oldId}&new_id=${newId}`, { signal }),
  replaceFile: (body: { old_id: number; new_id: number; deck_track_ids: number[] }) =>
    req<ReplaceResult>("/duplicates/replace", { method: "POST", body: JSON.stringify(body) }),
  resolveDuplicate: (
    groupId: number,
    body: { status: string; master_track_id?: number; roles?: Record<number, string> },
  ) => req<unknown>(`/duplicates/${groupId}/resolve`, { method: "POST", body: JSON.stringify(body) }),

  previewPlaylist: (text: string) =>
    req<PlaylistPreview>("/playlist-import/preview", { method: "POST", body: JSON.stringify({ text }) }),
  createPlaylist: (body: { text: string; target: "set" | "crate"; name: string; token: string }) =>
    req<PlaylistCreated>("/playlist-import/create", { method: "POST", body: JSON.stringify(body) })
      .then(result => result.target === "set" ? announceSetCatalogChanged(result) : result),

  // sets
  listSets: (signal?: AbortSignal) => req<DJSet[]>("/sets", { signal }),
  createSet: (title: string) =>
    req<DJSet>("/sets", { method: "POST", body: JSON.stringify({ title }) }).then(announceSetCatalogChanged),
  getSet: (id: number) => req<{ set: DJSet; tracks: SetTrackRow[] }>(`/sets/${id}`),
  deleteSet: (id: number) =>
    req<{ deleted: boolean; set_id: number; track_count: number }>(`/sets/${id}`, { method: "DELETE" }).then(announceSetCatalogChanged),
  setSummaries: (signal?: AbortSignal) => req<SetSummary[]>("/sets/summary", { signal }),
  renameSet: (id: number, title: string) =>
    req<DJSet>(`/sets/${id}`, { method: "POST", body: JSON.stringify({ title }) }).then(announceSetCatalogChanged),
  // The three row writes announce SET_CHANGED once they went through (the Library's active set panel reloads).
  addSetTrack: (setId: number, trackId: number) =>
    req<unknown>(`/sets/${setId}/tracks`, {
      method: "POST",
      body: JSON.stringify({ track_id: trackId }),
    }).then(result => { announceSetChanged(setId); return result; }),
  reorderSet: (setId: number, ordered_track_ids: number[], ordered_positions?: number[]) =>
    req<unknown>(`/sets/${setId}/tracks/reorder`, {
      method: "PATCH",
      body: JSON.stringify({ ordered_track_ids, ordered_positions }),
    }).then(result => { announceSetChanged(setId); return result; }),
  removeSetTrack: (setId: number, trackId: number, position: number) =>
    req<unknown>(`/sets/${setId}/tracks/${trackId}?position=${position}`, { method: "DELETE" })
      .then(result => { announceSetChanged(setId); return result; }),
  setAnalysis: (setId: number) => req<SetAnalysis>(`/sets/${setId}/analysis`),
  /** «Βελτίωση σειράς»: a better order for the set (read-only; the set is not changed). */
  orderProposal: (setId: number, options: ReorderOptions, signal?: AbortSignal) =>
    req<OrderProposal>(`/sets/${setId}/order-proposal?${reorderQuery(options, isTherapy() ? "therapy" : "dj")}`, { signal }),
  /** Saves an order of the set's rows as a NEW set «… (νέα σειρά)»; the original stays as it is. */
  saveOrderAsNewSet: (setId: number, ordered_positions: number[], ordered_track_ids: number[]) =>
    req<DJSet>(`/sets/${setId}/order-proposal/save`, {
      method: "POST", body: JSON.stringify({ ordered_positions, ordered_track_ids }),
    }).then(announceSetCatalogChanged),
  /** «Η αφήγηση του set»: the reader's chapters for the set as it stands. */
  setStory: (setId: number) => req<{ reading: SetStoryReading }>(`/sets/${setId}/story`).then(body => body.reading),
  /** One transition per adjacent pair, in set order (a saved row or the Auto resolution). */
  getSetTransitions: (setId: number) =>
    req<{ transitions: SetTransition[] }>(`/sets/${setId}/transitions${profileQuery()}`).then(body => body.transitions),
  /** Per neighbouring pair, the newest tuned transition another set holds for it (read-only). */
  getSetTransitionsElsewhere: (setId: number) =>
    req<{ pairs: CarriedTransition[] }>(`/sets/${setId}/transitions/elsewhere`).then(body => body.pairs),
  saveSetTransition: (setId: number, body: TransitionParams & { from_track_id: number; to_track_id: number }) =>
    req<SetTransition>(`/sets/${setId}/transitions${profileQuery()}`, { method: "POST", body: JSON.stringify(body) }),
  deleteSetTransition: (setId: number, fromTrackId: number, toTrackId: number) =>
    req<{ removed: boolean }>(`/sets/${setId}/transitions/${fromTrackId}/${toTrackId}`, { method: "DELETE" }),
  recommendNext: (
    setId: number,
    body: Record<string, unknown>,
  ) =>
    req<Recommendation[]>(`/sets/${setId}/recommend-next`, {
      method: "POST",
      body: JSON.stringify({ ...body, ...profileField() }),
    }),

  /** «Αυτόματο set»: a planned set from a start track; the backend writes nothing. */
  planSet: (body: SetPlanRequest) =>
    req<SetPlan>("/set-plan", { method: "POST", body: JSON.stringify({ ...body, ...profileField() }) }),
  /** Saves an accepted plan as a NEW set, in its order. */
  createSetFromPlan: (body: { title: string; track_ids: number[]; target_duration?: number; arc?: SetPlanArc }) =>
    req<DJSet>("/set-plan/create", { method: "POST", body: JSON.stringify(body) }).then(announceSetCatalogChanged),
  /** «Αυτόματη μίξη»: the «Αυτόματο» transition of each neighbouring pair of a track list, optionally re-ordered for flow (read-only). */
  automixPlan: (body: { track_ids: number[]; sort?: boolean }, signal?: AbortSignal) =>
    req<AutomixPlan>("/transitions/auto", { method: "POST", body: JSON.stringify({ ...body, ...profileField() }), signal }),

  /** Set-less next-track / bridge suggestions (Flow Finder; the decks' next-up strip also sends a direction off «Ελεύθερα»). */
  recommend: (body: { after_track_id: number; before_track_id?: number; limit?: number; energy_direction?: Exclude<EnergyDirection, "free">; exclude_ids?: number[] }) =>
    req<Recommendation[]>("/recommend", { method: "POST", body: JSON.stringify({ ...body, ...profileField() }) }),
  /** The same scores for the tracks named, without a limit; the track itself, its open copies and missing files get none. */
  scoreTracks: (after_track_id: number, track_ids: number[], reasons = false, signal?: AbortSignal) =>
    req<{ items: FitScore[] }>("/recommend/score", { method: "POST", signal, body: JSON.stringify({ after_track_id, track_ids, reasons, ...profileField() }) }),

  // play history
  /** Newest first; `beforeId` is a keyset cursor (a play id; 404 when that play is gone). */
  mixDebrief: (play: number, signal?: AbortSignal) =>
    req<import("./mixDebrief").Debrief>(`/mix-debrief/report/${play}`, { signal }),
  previewMixWriting: (play: number, revision: string) =>
    req<import("./mixDebrief").WritingPreview>(`/mix-debrief/preview/${play}`,
      { method: "POST", body: JSON.stringify({ revision }) }),
  writeMixDebrief: (token: string) =>
    req<{ written: import("./mixDebrief").PracticeItem[] }>("/mix-debrief/write",
      { method: "POST", body: JSON.stringify({ token }) }),
  unlinkedMixLogs: (signal?: AbortSignal) => req<import("./mixDebrief").Journal[]>("/mix-debrief/unlinked", { signal }),
  deleteMixLog: ({ id, revision, sessions }: import("./mixDebrief").Journal) =>
    req<{ ok: boolean }>(`/mix-debrief/logs/${id}`, { method: "DELETE", body: JSON.stringify({ revision, sessions }) }),
  mixSamples: (batch: import("./mixSamples").SampleBatch, signal: AbortSignal) =>
    req<{ log: string; next: number }>("/mix-debrief/samples", { method: "POST", body: JSON.stringify(batch), signal }),
  historyList: (beforeId?: number) =>
    req<{ plays: PlayHistoryEntry[]; has_more: boolean }>(`/history${beforeId != null ? `?before_id=${beforeId}` : ""}`),
  historyCreatePlay: (body: { track_id: number; deck: "A" | "B"; started_at: string; ended_at: string; played_seconds: number }) =>
    req<PlayRecord>("/history/plays", { method: "POST", body: JSON.stringify(body) }),
  /** Monotonic on the server: an older end or fewer seconds never shrink the row. */
  historyUpdatePlay: (id: number, body: { track_id: number; ended_at: string; played_seconds: number }) =>
    req<PlayRecord>(`/history/plays/${id}`, { method: "POST", body: JSON.stringify(body) }),
  historyDeletePlays: (ids: number[]) =>
    req<{ deleted: number }>("/history/delete", { method: "POST", body: JSON.stringify({ ids }) }),
  /** «Στατιστικά DJ»: read-only, computed from the recorded deck plays. */
  djStats: () => req<DjStats>("/history/stats"),
  historySaveSet: (playIds: number[], title: string) =>
    req<{ set_id: number; track_count: number }>("/history/save-set", { method: "POST", body: JSON.stringify({ play_ids: playIds, title }) }).then(announceSetCatalogChanged),

  // deck rescue
  deckRescueGet: () => req<{ snapshot: DeckRescueSnapshot | null; age_s: number | null }>("/deck-rescue"),
  deckRescueSave: (body: DeckRescueBody) => req<void>("/deck-rescue", { method: "POST", body: JSON.stringify(body) }),
  deckRescueClear: () => req<void>("/deck-rescue", { method: "DELETE" }),

  // set recording
  recordingStart: (sampleRate: number, format: "wav" | "aac", signal?: AbortSignal) =>
    req<RecordingStatus>("/recordings/start", { method: "POST", body: JSON.stringify({ sample_rate: sampleRate, format }), signal }),
  /** `samples`: interleaved stereo float32; `seq` numbers the chunks so a retry is never written twice. */
  recordingChunk: (id: string, seq: number, samples: Float32Array<ArrayBuffer>, signal?: AbortSignal) =>
    req<RecordingStatus>(`/recordings/${encodeURIComponent(id)}/chunk?seq=${seq}`,
      { method: "POST", body: samples, signal, headers: { "Content-Type": "application/octet-stream" } }),
  /** `events`: the deck log's lines of this recording (lib/deckEventLog.ts); the backend prints them to its log. */
  recordingStop: (id: string, signal?: AbortSignal, events?: string[]) =>
    req<RecordingStatus>(`/recordings/${encodeURIComponent(id)}/stop`,
      { method: "POST", signal, ...(events?.length ? { body: JSON.stringify({ events }) } : {}) }),
  /** No timeout: a 90-minute set takes about a minute. */
  // «Πακέτο για YouTube» (lib/setVideo.ts): a finished recording, by its file name in the export folder
  recordingFiles: () => req<RecordingFile[]>("/recordings/files"),
  /** `shift`: the «Μετατόπιση» in seconds, added to every chapter's time (minus after silence was cut from the head); never stored. */
  recordingTracklist: (file: string, shift = 0, signal?: AbortSignal) =>
    req<RecordingTracklist>(`/recordings/files/${encodeURIComponent(file)}/tracklist${shift ? `?shift=${encodeURIComponent(String(shift))}` : ""}`,
      { signal }),
  /** The recording's loudness for the cover's strip (decoded once, then cached by the backend). */
  recordingEnvelope: (file: string, signal?: AbortSignal) =>
    req<RecordingEnvelope>(`/recordings/files/${encodeURIComponent(file)}/envelope`, { signal }),
  /** One flattened still as a raw PNG, or the layers over his loops as multipart (back, front, ground, box, box_rect, every). */
  recordingVideoStart: (file: string, render: SetVideoRender) => {
    const path = `/recordings/files/${encodeURIComponent(file)}/video`;
    if ("image" in render) {
      return req<RecordingVideoStatus>(path,
        { method: "POST", body: render.image, headers: { "Content-Type": render.image.type || "application/octet-stream" } });
    }
    const form = new FormData();
    form.append("back", render.back, "back.png");
    form.append("front", render.front, "front.png");
    if (render.ground) form.append("ground", render.ground);
    if (render.ground && render.every) form.append("every", String(render.every));
    if (render.box && render.boxRect) {
      const { x, y, w, h } = render.boxRect;
      form.append("box", render.box);
      form.append("box_rect", [x, y, w, h].map(value => String(Math.round(value))).join(","));
    }
    return req<RecordingVideoStatus>(path, { method: "POST", body: form });
  },
  recordingVideoStatus: () => req<RecordingVideoStatus>("/recordings/video"),
  recordingVideoStop: () => req<RecordingVideoStatus>("/recordings/video", { method: "DELETE" }),
  // «Τα αρχεία μου» of the YouTube window: his pictures and loops, kept in the app's data folder on this computer
  setVideoArt: (signal?: AbortSignal) => req<SetVideoArtList>("/recordings/art", { signal }),
  /** One file, streamed raw; the same bytes again answer with the item already kept. */
  setVideoArtAdd: (file: File) =>
    req<SetVideoArtItem>(`/recordings/art?name=${encodeURIComponent(file.name)}`,
      { method: "POST", body: file, headers: { "Content-Type": "application/octet-stream" } }),
  /** `thumb`: a 320 px JPEG; `picture`: the image itself, or a loop's first frame. */
  setVideoArtImage: (id: string, part: "thumb" | "picture", signal?: AbortSignal) =>
    reqBlob(`/recordings/art/${encodeURIComponent(id)}?part=${part}`, signal),
  setVideoArtRemove: (id: string) => req<unknown>(`/recordings/art/${encodeURIComponent(id)}`, { method: "DELETE" }),
  // «Αναφορά ηχογράφησης» (backend services/recording_review.py): a recording is named by its file name, never a path.
  recordingReviews: () => req<{ recordings: RecordingReviewFile[] }>("/recordings/reviews"),
  recordingReview: (file: string) => req<RecordingReview>(`/recordings/reviews/${encodeURIComponent(file)}`),
  recordingReviewStart: (file: string) =>
    req<RecordingReviewJob>(`/recordings/reviews/${encodeURIComponent(file)}`, { method: "POST" }),
  recordingReviewJob: () => req<RecordingReviewJob>("/recordings/review-job"),
  recordingReviewStop: () => req<RecordingReviewJob>("/recordings/review-job", { method: "DELETE" }),

  // export
  exportArtifact: (
    fmt: "m3u" | "csv" | "json-backup" | "markdown",
    body: { all_tracks?: boolean; set_id?: number; track_ids?: number[]; filename?: string; overwrite?: boolean },
  ) => req<{ path: string; count?: number }>(`/export/${fmt}`, {
    method: "POST",
    // The set report names roles and energy bands only in the DJ profile; a DJ request is as it was.
    body: JSON.stringify(fmt === "markdown" ? { ...body, ...profileField() } : body),
  }),

  // «Εξαγωγή για Rekordbox (XML)» (backend services/exporter_rekordbox.py): one cratemind-rekordbox.xml in the export folder, a
  // playlist per set, crate or selection. `pads`: the deck pads' saved cue layouts, so the hot cues are the pads'.
  exportRekordbox: (body: RekordboxExportBody) => req<RekordboxExported>("/export/rekordbox", {
    method: "POST",
    body: JSON.stringify({ ...body, ...profileField() }),
  }),

  // import (desktop backend only — restores a JSON backup's taste metadata)
  importBackup: (payload: unknown) =>
    req<Record<string, number>>("/import/json-backup", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  // Settings › «Αντίγραφα ασφαλείας» (backend api/backups.py; desktop only, 501 on the web runner). The restore
  // request changes nothing: the next start makes the swap.
  backups: () => req<BackupsOverview>("/backups"),
  restoreBackup: (name: string) => req<RestoreRequested>(`/backups/${encodeURIComponent(name)}/restore`, { method: "POST" }),
  dismissRestoreOutcome: () => req<{ ok: boolean }>("/backups/outcome", { method: "DELETE" }),

  // «Ενεργοποίηση» of «Πηγές» (backend api/identity.py activate_sources): a backup, then the identity library. A library
  // that already has one answers { activated: false } and is left as it is.
  activateSources: () => req<{ activated: boolean }>("/identity/activate", { method: "POST" }),
  // «Λίστες» of the Library (backend services/library_lists.py): reads only. No identity library yet is no list yet.
  importedLists: (signal?: AbortSignal) => req<ImportedLists>("/identity/lists", { signal })
    .catch((error: unknown) => { if (errorStatus(error) === 503) return { likes: [], lists: [] }; throw error; }),
  importedList: (id: string, signal?: AbortSignal) => req<ImportedListDetail>(`/identity/list?id=${encodeURIComponent(id)}`, { signal }),
  // «Πού το έχω» (backend api/identity.py places): one page of rows with a mark per place; reads only.
  places: (query: string, signal?: AbortSignal) => req<Places>(`/identity/places?${query}`, { signal }),
  // «Ζωντανές λίστες» (backend api/streaming_live.py, desktop only): connect, pull and disconnect answer at once, and
  // the status tells the rest. The secret goes only into the first request of a sign-in.
  liveStatus: (signal?: AbortSignal) => req<LiveStatus>("/streaming/live/status", { signal }),
  liveConnect: (service: LiveService, client_id: string, client_secret: string) =>
    req<ConnectStarted>("/streaming/live/connect", { method: "POST", body: JSON.stringify({ service, client_id, ...(client_secret ? { client_secret } : {}), consent: true }) }),
  liveAttempt: (attempt: string) => req<LiveAttempt>(`/streaming/live/connect/${encodeURIComponent(attempt)}`),
  answerLiveAttempt: (attempt: string, answer: "cancel" | "replace") =>
    req<object>(`/streaming/live/connect/${encodeURIComponent(attempt)}/${answer}`, { method: "POST" }),
  /** Without `want` the ticks are those of the last time. */
  livePull: (service: LiveService, want?: { likes: boolean; lists: boolean }) =>
    req<{ run: string }>(`/streaming/live/${service}/pull`, { method: "POST", body: JSON.stringify(want ?? {}) }),
  stopLiveRun: (run: string) => req<object>("/streaming/live/stop", { method: "POST", body: JSON.stringify({ run }) }),
  liveDisconnect: (service: LiveService) => req<object>(`/streaming/live/${service}/disconnect`, { method: "POST" }),
  liveLists: (signal?: AbortSignal) => req<LiveListsAnswer>("/streaming/live/lists", { signal }),
  liveItems: (query: string, signal?: AbortSignal) => req<LiveItems>(`/streaming/live/items?${query}`, { signal }),
  /** The track's new row, matched again with his answer. */
  liveAnswer: (item: number, entity_id: string, decision: LiveDecision) =>
    req<LiveItem>("/streaming/live/answers", { method: "POST", body: JSON.stringify({ item, entity_id, decision }) }),
  // «Εισαγωγή αρχείου…» of «Πηγές» (backend api/streaming_sync.py): the accounts, the older Likes lists an import may
  // supersede, a check that writes nothing (its preview lives 15 minutes, once) and the apply, which answers 202 while
  // a large import still runs; its state is then asked for (waitForImport in lib/fileImport.ts).
  streamingAccounts: () => req<{ accounts: StreamingAccount[] }>("/streaming/accounts"),
  likesSnapshots: (service: FileService) =>
    req<{ items: LikesSnapshot[] }>(`/streaming/likes-snapshots?${new URLSearchParams({ service })}`),
  checkFileImport: (check: ImportCheck) => req<ImportPreview>("/streaming/imports/check", { method: "POST", body: checkForm(check) }),
  applyFileImport: (previewId: string, answers: Record<string, string>, confirmOlder: boolean) =>
    req<ImportReport | ImportRunning>("/streaming/imports/apply", { method: "POST", body: JSON.stringify({
      preview_id: previewId, answers, confirm_older: confirmOlder,
    }) }),
  fileImportState: (previewId: string) =>
    req<ImportReport | ImportRunning>(`/streaming/imports/apply/${encodeURIComponent(previewId)}`),

  // Settings › «Σύστημα» › «Διαδρομές» (backend api/export_folder.py; desktop only, 501 on the web runner). The backend
  // opens the folder dialog itself, so the page never names a path; a change moves nothing and needs no restart.
  exportFolder: () => req<ExportFolder>("/export-folder"),
  chooseExportFolder: () => req<ExportFolderChoice>("/export-folder", { method: "POST" }),
  resetExportFolder: () => req<ExportFolder>("/export-folder", { method: "DELETE" }),
  musicMirror: () => req<MusicMirror>("/music-mirror"),
  chooseMusicMirror: () => req<MusicMirrorChoice>("/music-mirror/destination", { method: "POST" }),
  runMusicMirror: (kind: "copy" | "verify") =>
    req<MusicMirror>("/music-mirror/run", { method: "POST", body: JSON.stringify({ kind }) }),
  stopMusicMirror: () => req<MusicMirror>("/music-mirror/stop", { method: "POST" }),

  // «Οπτικά» › MilkDrop (backend api/milkdrop.py): CrateMind's own presets folder in its app data, the starred presets,
  // and one download job at a time. A preset is served as its raw bytes (projectM reads them itself).
  milkdrop: () => req<MilkdropOverview>("/milkdrop"),
  /** The folder's names and recorded categories (`catalogFrom` checks the answer; a malformed one rejects). */
  milkdropPresets: async (): Promise<MilkdropCatalog> => {
    const catalog = catalogFrom(await req<unknown>("/milkdrop/presets"));
    if (!catalog) throw new Error("Δεν ήταν δυνατή η φόρτωση των presets.");
    return catalog;
  },
  /** One preset's bytes; a 404/410 is a file that went, anything else (or no answer) the host's trouble. */
  milkdropPreset: async (name: string): Promise<PresetFetch> => {
    let res: Response;
    try {
      res = await fetch(`${BASE}/milkdrop/presets/${encodeURIComponent(name)}`);
    } catch {
      return { kind: "host" };
    }
    const kind = presetAnswer(res.status);
    if (kind !== "ok") return { kind };
    try {
      return { kind: "ok", bytes: await res.arrayBuffer() };
    } catch {
      return { kind: "host" };
    }
  },
  /** Every image of the folder's `textures/`, bytes included; one that went meanwhile is left out. */
  milkdropTextures: async (): Promise<MilkdropTexture[]> => {
    const { names } = await req<{ names: string[] }>("/milkdrop/textures");
    const read = await Promise.all(names.map(async name => {
      const res = await fetch(`${BASE}/milkdrop/textures/${encodeURIComponent(name)}`);
      return res.ok ? { name, bytes: await res.arrayBuffer() } : null;
    }));
    return read.filter(item => item !== null);
  },
  setMilkdropFavourite: async (name: string, favourite: boolean): Promise<string[]> => {
    const answer = await req<unknown>("/milkdrop/favourites", { method: "POST", body: JSON.stringify({ name, favourite }) });
    const list = favouritesFrom(answer);
    if (!list) throw new Error("Δεν αποθηκεύτηκε το αγαπημένο.");
    return list;
  },
  downloadMilkdrop: (pack: MilkdropPack) =>
    req<MilkdropJob>("/milkdrop/download", { method: "POST", body: JSON.stringify({ pack }) }),
  milkdropJob: () => req<MilkdropJob | null>("/milkdrop/job"),
  stopMilkdropJob: () => req<MilkdropJob | null>("/milkdrop/job", { method: "DELETE" }),

  // Set Builder › «Προετοιμασία gig…» (backend api/gig_prep.py): the checklist reads; the copy only creates files in a
  // new folder. The backend opens the folder dialog itself and keeps the folder, so the page never names a path.
  gigCheck: (setId: number) => req<GigCheck>(`/sets/${setId}/gig-check`),
  gigCopyPlan: (setId: number, destination: CopyDestination, numbered: boolean) =>
    req<CopyPlan>(`/sets/${setId}/gig-copy/plan?destination=${destination}&numbered=${numbered}`),
  startGigCopy: (setId: number, destination: CopyDestination, numbered: boolean) =>
    req<CopyJob>(`/sets/${setId}/gig-copy`, { method: "POST", body: JSON.stringify({ destination, numbered }) }),
  gigCopyStatus: () => req<{ job: CopyJob | null }>("/gig-copy"),
  stopGigCopy: () => req<{ job: CopyJob | null }>("/gig-copy/stop", { method: "POST" }),
  pickGigCopyFolder: () => req<{ canceled: boolean; picked: string | null }>("/gig-copy/pick", { method: "POST" }),

  // «Now playing» for streams (backend api/now_playing.py): the two files' paths in the export folder, and one write,
  // sent by lib/useNowPlaying.ts only while its switch is on (429 within a second of the last write).
  nowPlayingFiles: () => req<{ folder: string; txt: string; json: string }>("/now-playing"),
  writeNowPlaying: (body: { track_id: number; deck: "A" | "B"; started_at: string }) =>
    req<{ written: boolean; txt: string; json: string; line: string }>("/now-playing", { method: "POST", body: JSON.stringify(body) }),
  // «Έξοδος OSC» (backend api/osc_out.py): both decks' state, sent by lib/useOscOut.ts only while its switch is on; the
  // backend sends it as OSC over UDP to 127.0.0.1 only.
  sendOsc: (body: OscBody) => req<{ sent: number }>("/osc-out", { method: "POST", body: JSON.stringify(body) }),

  // Optional conversions from old profile fields (backend api/taste_conversions.py). A real call needs the count
  // the DJ confirmed (`expected`); the caller announces what was written (lib/tasteConversions.ts).
  tasteConversions: () => req<TasteConversionsOverview>("/taste-conversions"),
  runTasteConversion: (kind: TasteConversionKind, body: TasteConversionRequest) =>
    req<TasteConversionRun>(`/taste-conversions/${kind}`, { method: "POST", body: JSON.stringify(body) }),
  undoTasteConversion: (batchId: number, body: TasteConversionRequest) =>
    req<TasteConversionUndo>(`/taste-conversions/batches/${batchId}/undo`, { method: "POST", body: JSON.stringify(body) }),

  // «Αφαίρεση από τη συλλογή» (backend api/library_removal.py): records only. A call with `dry_run` counts; a real
  // call writes only the count the user confirmed (`expected`), after a backup; the caller announces what went.
  libraryRemoval: () => req<LibraryRemovalOverview>("/library-removal"),
  removeFromLibrary: (body: LibraryRemovalRequest) =>
    req<LibraryRemovalResult>("/library-removal", { method: "POST", body: JSON.stringify(body) }),

  // «Καθαρά ονόματα», stage 1 (backend api/names_status.py)
  namesStatus: () => req<NamesStatus>("/names/status"),
  setNamesSwitch: (on: boolean) =>
    req<NamesStatus>("/names/switch", { method: "POST", body: JSON.stringify({ on }) }),
  runNames: () => req<NamesStatus>("/names/run", { method: "POST" }),
  nameWhy: (trackId: number) => req<NameWhy>(`/names/tracks/${trackId}`),

  // «Καθαρά ονόματα», stage 2 (backend api/names_decisions.py)
  nameQuestions: () => req<NameQuestions>("/names/questions"),
  nameAnswers: () => req<{ items: NameAnswer[] }>("/names/answers"),
  answerNameQuestion: (answer: NameAnswerInput) =>
    req<NameAnswer>("/names/answers", { method: "POST", body: JSON.stringify(answer) }),
  undoNameAnswer: (decisionId: number) =>
    req<{ ok: boolean; run: NamesRunState }>(`/names/answers/${decisionId}/undo`, { method: "POST" }),
  correctTrackName: (trackId: number, artist: string, title: string) =>
    req<NameAnswer>(`/names/tracks/${trackId}/correct`, { method: "POST", body: JSON.stringify({ artist, title }) }),
  /** «Είναι ένας καλλιτέχνης» (`one`) / «Είναι δύο καλλιτέχνες» (`two`) for the track's artist folder. */
  splitTrackArtist: (trackId: number, value: "one" | "two") =>
    req<NameAnswer>(`/names/tracks/${trackId}/artist-split`, { method: "POST", body: JSON.stringify({ value }) }),
  acceptNames: (body: { track_ids?: number[]; rule?: string; dry_run?: boolean }) =>
    req<NameCount>("/names/accept", { method: "POST", body: JSON.stringify(body) }),
  acknowledgeNames: (body: { track_ids?: number[]; cause?: string; action?: "ok" | "keep_previous"; dry_run?: boolean }) =>
    req<NameCount>("/names/acknowledge", { method: "POST", body: JSON.stringify(body) }),
  nameReview: (section: NameReviewSection, opts: { group?: string; offset?: number; limit?: number } = {}) => {
    const params = new URLSearchParams({ section });
    if (opts.group) params.set("group", opts.group);
    if (opts.offset) params.set("offset", String(opts.offset));
    if (opts.limit) params.set("limit", String(opts.limit));
    return req<NameReview>(`/names/review?${params}`);
  },
};
