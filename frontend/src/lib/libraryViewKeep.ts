// Which Library views stay alive while another one (or the table) shows, and when a kept one starts again.
// Pure: the host (components/library/LibraryViewHost.tsx) feeds it the page's facts.
import { ANALYSIS_FINISHED, BPM_UPDATED } from "./bpmUpdates";
import { FACETS_CHANGED } from "./facets";
import { TRACKS_REMOVED } from "./libraryRemoval";
import type { LibraryViewId } from "./libraryViews";
import { METADATA_IMPORTED } from "./metadataImport";
import { PLAY_LOGGED } from "./playHistory";
import { PROFILE_UPDATED, TRACK_TAGS_CHANGED } from "./profileUpdates";
import { SET_CATALOG_CHANGED, SET_CHANGED } from "./setChanges";

/** A view left out of sight for longer than this starts again when it is shown, whatever else held. */
export const VIEW_KEEP_MS = 10 * 60_000;

/** The announcements after which a view's answer may be another one: any of them makes every kept view start again. */
export const VIEW_STALE_EVENTS: readonly string[] = [
  PROFILE_UPDATED, BPM_UPDATED, ANALYSIS_FINISHED, TRACKS_REMOVED, FACETS_CHANGED, TRACK_TAGS_CHANGED,
  SET_CHANGED, SET_CATALOG_CHANGED, PLAY_LOGGED, METADATA_IMPORTED, "cratemind:pair-note",
];

export interface KeptView {
  id: LibraryViewId;
  /** Raised each time the view starts again; part of its React key. */
  key: number;
  /** The count of announcements when it started. */
  revision: number;
  /** The Library's rows it last drew with (compared by identity). */
  rows: unknown;
  /** When it went out of sight; null while it shows. */
  leftAt: number | null;
}

export interface ViewKeep {
  shown: LibraryViewId | null;
  kept: readonly KeptView[];
}

export const NO_VIEWS: ViewKeep = { shown: null, kept: [] };

export interface ViewFacts {
  /** How many of VIEW_STALE_EVENTS the page has heard. */
  revision: number;
  /** The Library's rows now. */
  rows: unknown;
  time: number;
}

/** A kept view may be shown as it was only while nothing was announced since it started, the Library's rows are the
 *  ones it drew with, and it was not away for long. */
export function viewStale(view: KeptView, now: ViewFacts): boolean {
  return view.revision !== now.revision || view.rows !== now.rows
    || (view.leftAt !== null && now.time - view.leftAt > VIEW_KEEP_MS);
}

/**
 * The state after `shown` becomes the view on screen (null: the table). The view that is left stays mounted, with the
 * rows it had; the one that is entered is added, comes back as it was, or (stale) starts again under a new key.
 * The same `shown` returns the same object, so a caller may compare by identity.
 */
export function keepViews(state: ViewKeep, shown: LibraryViewId | null, now: ViewFacts): ViewKeep {
  if (shown === state.shown) return state;
  let kept = state.kept.map(view => (view.id === state.shown ? { ...view, rows: now.rows, leftAt: now.time } : view));
  if (shown !== null) {
    const fresh = (key: number): KeptView => ({ id: shown, key, revision: now.revision, rows: now.rows, leftAt: null });
    const old = kept.find(view => view.id === shown);
    if (!old) kept = [...kept, fresh(0)];
    else kept = kept.map(view => (view !== old ? view : viewStale(old, now) ? fresh(old.key + 1) : { ...old, leftAt: null }));
  }
  return { shown, kept };
}
