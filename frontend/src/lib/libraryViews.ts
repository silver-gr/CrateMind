import { AudioWaveform, ChartLine, Clusters, Copy, Heart, Piano, Puzzle, Replace, Tags, TextSpellcheck, Zap, type AppIcon } from "./icons";
import { energyMapTitle } from "./energyMapAxes";
import type { MenuSource } from "./menus/entries";
import type { LibraryProfile } from "./prefs";
import type { Track } from "./types";

/** The screens that live inside the Library, drawn in the place of its track table (`/library?view=<id>`). */
export type LibraryViewId = "lists" | "energy" | "key" | "gaps" | "tags" | "phrases" | "families" | "stats" | "names" | "duplicates" | "replace";

export interface LibraryViewInfo {
  id: LibraryViewId;
  /** The screen's full name, as the page was called. */
  label: string;
  /** The screen's short name. */
  short: string;
  icon: AppIcon;
  /** The screen's old address, which still redirects to the view. */
  route: string;
  /** The view counts or lists only what the Library's search shows, so the search controls stay with it. */
  usesQuery: boolean;
}

/** The table's own entry in the switcher. */
export const TABLE_VIEW_LABEL = "Tracks";

const VIEWS: readonly LibraryViewInfo[] = [
  // The imported playlists and Likes (pages/ImportedLists.tsx), picked in the left panel's «Λίστες» tab (`&list=`, `&when=`).
  { id: "lists", label: "Λίστες και Likes", short: "Λίστες", icon: Heart, route: "/lists", usesQuery: false },
  { id: "energy", label: "Χάρτες ενέργειας", short: "Ενέργεια", icon: Zap, route: "/energy-maps", usesQuery: true },
  { id: "key", label: "Αρμονία", short: "Αρμονία", icon: Piano, route: "/key-harmony", usesQuery: true },
  { id: "gaps", label: "Κενά συλλογής", short: "Κενά", icon: Puzzle, route: "/collection-gaps", usesQuery: true },
  { id: "tags", label: "Ετικέτες", short: "Ετικέτες", icon: Tags, route: "/tag-cloud", usesQuery: true },
  { id: "phrases", label: "Δομή και φράσεις", short: "Δομή", icon: AudioWaveform, route: "/phrase-finder", usesQuery: true },
  // «Οικογένειες ήχου» (lib/soundFamilies.ts): its counts are the whole library's, and with a search it says how many of
  // each family the search shows, so the search controls stay with it.
  { id: "families", label: "Οικογένειες ήχου", short: "Ήχος", icon: Clusters, route: "/sound-families", usesQuery: true },
  { id: "stats", label: "Στατιστικά DJ", short: "Στατιστικά", icon: ChartLine, route: "/dj-stats", usesQuery: false },
  { id: "names", label: "Καθαρισμός ονομάτων", short: "Ονόματα", icon: TextSpellcheck, route: "/names", usesQuery: false },
  { id: "duplicates", label: "Διπλότυπα", short: "Διπλότυπα", icon: Copy, route: "/duplicates", usesQuery: false },
  // The files the quality check calls suspect (pages/ReplaceList.tsx); new in 2026-12, so its address is new too.
  { id: "replace", label: "Λίστα αντικατάστασης", short: "Ποιότητα", icon: Replace, route: "/replace-list", usesQuery: false },
];

/** Which views each library profile has, in the switcher's order. In the DJ profile the tags stay the «Ετικέτες» drawer;
 *  «Στατιστικά DJ» reads the DJ profile's energy bands, so therapy has no such view. */
const PROFILE_VIEWS: Record<LibraryProfile, readonly LibraryViewId[]> = {
  dj: ["lists", "energy", "key", "gaps", "phrases", "families", "stats", "names", "duplicates", "replace"],
  therapy: ["lists", "energy", "tags", "families", "names", "duplicates", "replace"],
};

/** The profile's views; the energy view takes the profile's name for it. */
export function libraryViews(profile: LibraryProfile): LibraryViewInfo[] {
  return PROFILE_VIEWS[profile].map(id => {
    const view = VIEWS.find(item => item.id === id)!;
    if (id !== "energy") return view;
    return { ...view, label: energyMapTitle(profile), short: profile === "therapy" ? "Συναίσθημα" : view.short };
  });
}

/** The view a `?view=` value names: the table for none, an unknown id, or an id this profile does not have. */
export function libraryView(param: string | null | undefined, profile: LibraryProfile): LibraryViewId | "table" {
  return PROFILE_VIEWS[profile].find(id => id === param) ?? "table";
}

/** The view's address, with the Library search it should open on. */
export function viewHref(id: LibraryViewId, query?: string): string {
  const params = new URLSearchParams({ view: id });
  if (query?.trim()) params.set("q", query.trim());
  return `/library?${params.toString()}`;
}

/** Where the command palette sends a view's old address: from the Library itself straight to the view, keeping the
 *  Library's params (its search, so a counting view counts it, and the page stays mounted; the names view's `section`
 *  only for that view, as the switcher does); anywhere else, the old address, which redirects. */
export function viewFromLibraryHref(to: string, pathname: string, search: string): string {
  const view = pathname === "/library" ? VIEWS.find(item => item.route === to) : undefined;
  if (!view) return to;
  const params = new URLSearchParams(search);
  params.set("view", view.id);
  if (view.id !== "names") params.delete("section");
  return `/library?${params.toString()}`;
}

/** The present search narrowed by one more term: the query, a space, the term; the term alone for a blank query.
 *  A bare `OR` at the query's end is dropped (the search ignores it), so it never joins the term. */
export function narrowQuery(query: string, term: string): string {
  const base = query.trim().replace(/(?:^|\s+)OR$/, "").trim();
  return base ? `${base} ${term}` : term;
}

/** Whether the search holds a `limit:N` (the search keeps only a positive whole number). */
export function queryHasLimit(query: string): boolean {
  return /(?:^|\s)-?limit:0*[1-9]\d*(?=\s|$)/i.test(query);
}

/** A view counts within the search, its `limit:` included, but a click narrows the search, where the limit applies after
 *  the narrowing: the list can then hold more tracks than the count showed. The views say so. */
export const LIMIT_NOTE = "Η αναζήτηση έχει limit:, οπότε ένα κλικ εδώ φέρνει έως τόσα κομμάτια από όλη τη συλλογή, όχι μόνο όσα μετρήθηκαν.";

/** What the Library hands a view. */
export interface LibraryViewProps {
  /** The Library's applied search. */
  query: string;
  /** The Library's own list for it, in the table's order (at most the list cap). */
  rows: readonly Track[];
  rowsLoading: boolean;
  /** Runs `q` as the Library's search and returns to the table. */
  onQuery: (q: string) => void;
  /** Opens the track in the Library's inspector without leaving the view. */
  onOpenTrack: (id: number) => void;
  /** «Λίστες και Likes» only: the list on show, the year or month its Likes are narrowed to, and another choice of either. */
  list?: string | null;
  when?: string | null;
  onList?: (id: string | null, when?: string | null) => void;
  /** Brings the «Λίστες» tab on screen; absent while it is. */
  onShowLists?: () => void;
  /** The track open in the inspector, marked among the view's rows. */
  selectedId?: number;
  /** The Library's track menu, for a view whose rows are tracks. */
  trackMenu?: MenuSource<Track>;
  /** Adds the track to the active set; absent without one. */
  onAddToSet?: (track: Track) => void;
}
