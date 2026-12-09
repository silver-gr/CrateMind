/**
 * «Αυτόματο set»: the dialog's form, the request it sends and the Greek it shows for a plan.
 * The planner itself is the backend's (`services/set_planner.py`): every transition is scored by the recommender,
 * so a plan's reasons are recommendation reasons and read through `translateRecommendationReason`.
 */
import { camelotCode, toCamelot } from "./camelot";
import { translateRecommendationReason } from "./labels";
import { formatSetDuration } from "./setDuration";
import { BANDS } from "./tasteProfile";
import type { SetPlanArc, SetPlanRequest, SetPlanRow, SetPlanSummary } from "./types";

/** The backend's arcs, in its order (`api/set_plan.py`; compared by tests/setPlan.test.tsx). */
export const SET_PLAN_ARCS: readonly SetPlanArc[] = ["journey", "steady", "rising", "peak_first"];
export const SET_PLAN_ARC_LABEL: Record<SetPlanArc, string> = {
  journey: "Ζέσταμα → κορύφωση → κλείσιμο",
  steady: "Σταθερή ροή",
  rising: "Ανοδική",
  peak_first: "Κορύφωση από την αρχή",
};
export const SET_PLAN_ARC_HINT: Record<SetPlanArc, string> = {
  journey: "Ξεκινά στο ζέσταμα, φτάνει στην αιχμή λίγο μετά τη μέση και κλείνει στη ροή.",
  steady: "Κρατά τη ζώνη ενέργειας του αρχικού track (χωρίς βαθμολογία: τη ροή).",
  rising: "Ανεβαίνει σιγά σιγά από το ζέσταμα ως την αιχμή.",
  peak_first: "Μπαίνει στην αιχμή από την αρχή και πέφτει λίγο στο τέλος.",
};

/** The backend's limits (`set_planner.MAX_TRACKS`, `MAX_MINUTES`, and the 10-minute floor). */
export const PLAN_MAX_TRACKS = 80;
export const PLAN_MIN_MINUTES = 10;
export const PLAN_MAX_MINUTES = 600;

export type DriftChoice = "2" | "4" | "8" | "free";
export const DRIFT_CHOICES: readonly DriftChoice[] = ["2", "4", "8", "free"];
export const DRIFT_LABEL: Record<DriftChoice, string> = { "2": "±2", "4": "±4", "8": "±8", free: "Ελεύθερα" };

export type PlayedChoice = "off" | "7" | "30" | "90";
export const PLAYED_CHOICES: readonly PlayedChoice[] = ["off", "7", "30", "90"];
export const PLAYED_LABEL: Record<PlayedChoice, string> = { off: "Όχι", "7": "7 μέρες", "30": "30 μέρες", "90": "90 μέρες" };

export type LengthKind = "minutes" | "tracks";

export interface PlanForm {
  startId: number | null;
  endId: number | null;
  lengthKind: LengthKind;
  /** As typed: the field may hold anything while it is edited. */
  minutes: string;
  tracks: string;
  arc: SetPlanArc;
  drift: DriftChoice;
  played: PlayedChoice;
  excludeInSets: boolean;
  approvedOnly: boolean;
  energyRatedOnly: boolean;
}

export const DEFAULT_PLAN_FORM: PlanForm = {
  startId: null, endId: null, lengthKind: "minutes", minutes: "90", tracks: "14", arc: "journey", drift: "4",
  played: "off", excludeInSets: false, approvedOnly: false, energyRatedOnly: false,
};

/** The request for a form, or the Greek reason it cannot be sent. */
export function planRequest(form: PlanForm): SetPlanRequest | string {
  if (form.startId === null) return "Διάλεξε αρχικό track.";
  const body: SetPlanRequest = {
    start_track_id: form.startId,
    arc: form.arc,
    bpm_drift: form.drift === "free" ? null : Number(form.drift),
    exclude_in_sets: form.excludeInSets,
    approved_only: form.approvedOnly,
    energy_rated_only: form.energyRatedOnly,
  };
  if (form.endId !== null && form.endId !== form.startId) body.end_track_id = form.endId;
  if (form.played !== "off") body.exclude_played_days = Number(form.played);
  if (form.lengthKind === "minutes") {
    const minutes = wholeNumber(form.minutes);
    if (minutes === null || minutes < PLAN_MIN_MINUTES || minutes > PLAN_MAX_MINUTES)
      return `Η διάρκεια πρέπει να είναι από ${PLAN_MIN_MINUTES} έως ${PLAN_MAX_MINUTES} λεπτά.`;
    body.minutes = minutes;
  } else {
    const count = wholeNumber(form.tracks);
    const least = body.end_track_id !== undefined ? 3 : 2;
    if (count === null || count < least || count > PLAN_MAX_TRACKS)
      return `Ο αριθμός tracks πρέπει να είναι από ${least} έως ${PLAN_MAX_TRACKS}.`;
    body.track_count = count;
  }
  return body;
}

function wholeNumber(text: string): number | null {
  return /^\s*\d+\s*$/.test(text) ? Number(text) : null;
}

/** A band's name («ροή»), or «—» for none. */
export function energyBandName(band: number | null | undefined): string {
  return band ? BANDS.energy[band - 1]?.name ?? "—" : "—";
}

/** «m:ss», or «h:mm:ss» from an hour: where a row starts in the set. */
export function planClock(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60;
  const ss = String(s).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** The row's key as the app shows keys: a Camelot code where it reads as one, with «?» when uncertain. */
export function planKey(row: Pick<SetPlanRow, "key" | "key_uncertain">): string {
  if (!row.key) return "—";
  const code = toCamelot(row.key);
  return (code ? camelotCode(code) : row.key) + (row.key_uncertain ? "?" : "");
}

/** The recommender's «A» and «B» as a plan reads them: the previous row and the plan's end track. */
const PLAN_AB: readonly [string, string][] = [
  ["→ προς B ", "→ προς το τελικό track: "],
  ["BPM ανάμεσα σε A και B:", "BPM ανάμεσα στο προηγούμενο και στο τελικό track:"],
  ["BPM εκτός διαδρομής A→B:", "BPM εκτός διαδρομής προς το τελικό track:"],
  ["σημείωση A→αυτό", "σημείωση προηγούμενο→αυτό"],
  ["σημείωση αυτό→B", "σημείωση αυτό→τελικό track"],
  ["μετάβαση A→αυτό", "μετάβαση από το προηγούμενο σε αυτό"],
  ["μετάβαση αυτό→B", "μετάβαση από αυτό στο τελικό track"],
];

/** A recommender reason in Greek; «A» is the previous row and «B» the plan's end track here. */
export function planReasonText(reason: string): string {
  return PLAN_AB.reduce((text, [from, to]) => text.replace(from, to), translateRecommendationReason(reason));
}

const countWord = (n: number) => `${n} ${n === 1 ? "κομμάτι" : "κομμάτια"}`;

/** The plan in one line: length, tempo span, keys and fit. */
export function planSummaryText(summary: SetPlanSummary): string {
  const parts = [countWord(summary.track_count), formatSetDuration(summary.duration_seconds)];
  const lo = Math.round(summary.bpm_min), hi = Math.round(summary.bpm_max);
  parts.push(lo === hi ? `BPM ${lo}` : `BPM ${lo}–${hi}`);
  if (summary.key_pairs) parts.push(`συμβατά key ${summary.key_compatible}/${summary.key_pairs}`);
  if (summary.mean_match !== null) parts.push(`μέσο ταίριασμα ${summary.mean_match}`);
  return parts.join(" · ");
}

/** How much of the plan the arc could steer: only a track with an energy rating has a band. */
export function planArcText(summary: SetPlanSummary): string {
  if (!summary.energy_rated) return "Κανένα κομμάτι του σχεδίου δεν έχει βαθμολογία ενέργειας: η καμπύλη δεν μπόρεσε να το οδηγήσει.";
  return `Βαθμολογία ενέργειας έχουν ${summary.energy_rated} από τα ${summary.track_count} κομμάτια· ${summary.on_arc} πέφτουν στη ζώνη της καμπύλης.`;
}

/** Said when the limits left no way to the asked length or to the end track. */
export function planShortText(summary: SetPlanSummary, withEnd: boolean): string | null {
  if (!summary.short) return null;
  if (summary.capped)
    return `Το σχέδιο σταμάτησε στο όριο των ${PLAN_MAX_TRACKS} κομματιών (${formatSetDuration(summary.duration_seconds)}). `
      + "Για μεγαλύτερο set, φτιάξε ένα δεύτερο από το τελευταίο του track.";
  return `Τα όρια άφησαν μόνο ${countWord(summary.track_count)}${withEnd ? " και κανέναν δρόμο ως το τελικό track" : ""}. `
    + "Δοκίμασε μεγαλύτερη απόκλιση BPM ή λιγότερους αποκλεισμούς.";
}

/** The curve's two lines: the arc's band per position, and the band of each rated track (null for none). */
export function planArc(rows: readonly SetPlanRow[]): { target: (number | null)[]; actual: (number | null)[] } {
  return { target: rows.map(row => row.target_band), actual: rows.map(row => row.energy_band) };
}

/** The new set's name until the DJ types one: «Αυτόματο set · 9/12». */
export function defaultPlanTitle(now: Date): string {
  return `Αυτόματο set · ${now.getDate()}/${now.getMonth() + 1}`;
}
