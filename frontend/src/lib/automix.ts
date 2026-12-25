// «Αυτόματη μίξη»: a Library selection or a crate played as one mix, with no saved set. The dialog's source and form
// live here (module stores), with the pure helpers the dialog and its view use; the request is `api.automixPlan`.
import { useSyncExternalStore } from "react";
import { totalDurationLabel } from "./libraryExtras";
import { JUMP_PERCENT } from "./setReorder";
import type { SetTransition } from "./transitions/types";
import type { SavedSearch, Track } from "./types";
import { trackLine } from "./visuals";

/** The most tracks one automix plays (twin of AUTOMIX_MAX in backend/app/services/automix.py). */
export const AUTOMIX_MAX = 500;
/** The most tracks «Ταξινόμηση για ροή» takes (twin of MAX_REORDER_ROWS in backend/app/api/set_reorder.py). */
export const AUTOMIX_SORT_MAX = 300;

export interface AutomixNumbers { transitions: number; key_known: number; key_compatible: number; jumps: number }
export interface AutomixPlan {
  track_ids: number[];
  skipped: number[];
  sorted: boolean;
  sort_refused: "too_many" | "no_gain" | null;
  before: AutomixNumbers | null;
  after: AutomixNumbers | null;
  transitions: SetTransition[];
}

/** `from`: «Αυτόματη μίξη από εδώ…», one track and the recommender's next one, then on with suggestions. */
export type AutomixSource = { kind: "tracks"; tracks: Track[] } | { kind: "crate"; crate: SavedSearch } | { kind: "from"; track: Track };

// ---- the open source (null: the dialog is closed) ----
let source: AutomixSource | null = null;
const sourceListeners = new Set<() => void>();
const subscribeSource = (l: () => void) => { sourceListeners.add(l); return () => { sourceListeners.delete(l); }; };
const getSource = () => source;
export function openAutomix(next: AutomixSource): void { source = next; sourceListeners.forEach(l => l()); }
export function closeAutomix(): void { if (source === null) return; source = null; sourceListeners.forEach(l => l()); }
export const useAutomixSource = (): AutomixSource | null => useSyncExternalStore(subscribeSource, getSource, getSource);

// ---- the form, kept for the app's run ----
export interface AutomixForm { mode: "mix" | "play"; sort: boolean; endless: boolean }
let form: AutomixForm = { mode: "mix", sort: false, endless: false };
const formListeners = new Set<() => void>();
const subscribeForm = (l: () => void) => { formListeners.add(l); return () => { formListeners.delete(l); }; };
export const getAutomixForm = (): AutomixForm => form;
export function setAutomixForm(patch: Partial<AutomixForm>): void { form = { ...form, ...patch }; formListeners.forEach(l => l()); }
export const useAutomixForm = (): AutomixForm => useSyncExternalStore(subscribeForm, getAutomixForm, getAutomixForm);

/** The tracks a mix can play: each once (the first kept), none without its file, at most AUTOMIX_MAX. `truncated`:
 *  the source itself was cut (a crate's list asked for one row more than the cap). */
export function usable(tracks: readonly Track[], truncated = false): { tracks: Track[]; skipped: number; cut: boolean } {
  const seen = new Set<number>();
  const present: Track[] = [];
  let skipped = 0;
  for (const t of tracks) {
    if (seen.has(t.id)) continue;
    seen.add(t.id);
    if (t.missing) { skipped++; continue; }
    present.push(t);
  }
  return { tracks: present.slice(0, AUTOMIX_MAX), skipped, cut: truncated || present.length > AUTOMIX_MAX };
}

/** The tracks in `ids` order; an id with no track drops out. */
export function orderTracks(tracks: readonly Track[], ids: readonly number[]): Track[] {
  const byId = new Map(tracks.map(t => [t.id, t]));
  return ids.flatMap(id => { const t = byId.get(id); return t ? [t] : []; });
}

/** The request key: one plan per sort choice and list. */
export const planKey = (ids: readonly number[], sort: boolean): string => `${sort ? "s" : "u"}:${ids.join(",")}`;

const countText = (count: number) => `${count.toLocaleString("el-GR")} ${count === 1 ? "κομμάτι" : "κομμάτια"}`;

/** The mix's title on the strip: «Επιλογή · 24 κομμάτια», the crate's name, or «Από: Καλλιτέχνης – τίτλος». */
export function listTitle(src: AutomixSource, count: number): string {
  if (src.kind === "crate") return src.crate.name;
  if (src.kind === "from") return `Από: ${trackLine(src.track) ?? ""}`;
  return `Επιλογή · ${countText(count)}`;
}

/** The dialog's description: «24 κομμάτια · 2 ώ 41 λ», or «Crate «Night» · 37 κομμάτια · 3 ώ 12 λ». */
export function describeList(src: AutomixSource, tracks: readonly Track[]): string {
  const seconds = tracks.reduce((sum, t) => sum + (t.duration ?? 0), 0);
  const line = `${countText(tracks.length)} · ${totalDurationLabel(seconds)}`;
  return src.kind === "crate" ? `Crate «${src.crate.name}» · ${line}` : line;
}

/** «Συμβατά keys: 9/20 → 16/20 · Άλματα BPM πάνω από 4%: 7 → 1». */
export function sortLine(before: AutomixNumbers, after: AutomixNumbers): string {
  return `Συμβατά keys: ${before.key_compatible}/${before.key_known} → ${after.key_compatible}/${after.key_known}`
    + ` · Άλματα BPM πάνω από ${JUMP_PERCENT}%: ${before.jumps} → ${after.jumps}`;
}

export const AUTOMIX_COPY = {
  title: "Αυτόματη μίξη",
  mode: "Τρόπος",
  mix: "Μίξη",
  mixHelp: "Ταίριασμα tempo και μετάβαση «Αυτόματο» για κάθε ζευγάρι.",
  play: "Απλή αναπαραγωγή",
  playHelp: "Κάθε κομμάτι ολόκληρο στο δικό του tempo, με σύντομο ξεθώριασμα 4 bars.",
  sort: "Ταξινόμηση για ροή",
  sortHelp: "Η σειρά αλλάζει ώστε τα διπλανά κομμάτια να ταιριάζουν σε tempo και key. Η λίστα σου δεν αλλάζει.",
  timing: "Χρονισμός από τη δομή",
  endless: "Συνέχεια με προτάσεις",
  endlessHelp: "Όταν τελειώσει η λίστα, το επόμενο κομμάτι έρχεται από τις προτάσεις.",
  picking: "Ψάχνω το επόμενο κομμάτι…",
  noPick: "Δεν βρέθηκε επόμενο κομμάτι για αυτό.",
  timingHelp: "Η είσοδος πέφτει στο πρώτο μπάσο, ή στο πρώτο drop αν το μπάσο πριν από αυτό κρατά λίγο, και η έξοδος σε γραμμή φράσης, όπου υπάρχει μετρημένη δομή. Ισχύει για όλες τις μεταβάσεις.",
  cut: `Τα πρώτα ${AUTOMIX_MAX} κομμάτια.`,
  tooMany: `Η ταξινόμηση δέχεται έως ${AUTOMIX_SORT_MAX} κομμάτια.`,
  noGain: "Η σειρά σου ταιριάζει ήδη καλύτερα· έμεινε όπως ήταν.",
  needTwo: "Χρειάζονται τουλάχιστον δύο κομμάτια με αρχείο.",
  loadingTracks: "Φόρτωση κομματιών…",
  loadingPlan: "Ετοιμάζω τη μίξη…",
  loadingSort: "Ταξινόμηση… μπορεί να πάρει λίγα δευτερόλεπτα",
  retry: "Δοκίμασε ξανά",
  cancel: "Άκυρο",
  start: "Έναρξη",
} as const;

/** «N κομμάτια χωρίς αρχείο έμειναν έξω.» (null for none). */
export function skippedNote(count: number): string | null {
  if (count <= 0) return null;
  return count === 1 ? "1 κομμάτι χωρίς αρχείο έμεινε έξω." : `${count.toLocaleString("el-GR")} κομμάτια χωρίς αρχείο έμειναν έξω.`;
}
