// The taste profile's measured facts (stage 2): «Έτοιμο για mix» and «Μεγαλύτερο break». Pure: every input is data the
// app already stores for the decks (the served grid, the user's downbeat, the structure), read for one track at a time.
// A fact that cannot be measured says «άγνωστο»; it is never counted as a pass.
import { BAR_LINE_GUESS_HINT, barLineUncertain, barLineUnscored, buildBeatGrid, gridBpm } from "./beatGrid";
import type { ChipTone } from "./queryChips";
import { quantizeGrid } from "./quantize";
import { STRUCTURE_SURE, sectionKinds, type StructureSection, type TrackStructure } from "./trackStructure";
import type { BeatGridDto } from "./types";

/** What a track is missing for a mix, in the order shown. */
export type MixGate = "downbeat" | "grid" | "structure";
/** Why a fact is unknown: never analysed, unreadable data, or a grid measured before the bar line was scored. */
export type UnknownReason = "unmeasured" | "failed" | "unscored";
export type MixReadiness =
  | { state: "loading" }
  | { state: "unknown"; reason: UnknownReason }
  | { state: "missing"; gates: MixGate[] }
  | { state: "ready" };

export interface MeasuredInputs {
  /** Whether the analysis measured the track's own grid: undefined while loading, null when the read failed. */
  measured: boolean | null | undefined;
  /** The grid the app serves: undefined while loading, null when there is none (or the read failed, as on the decks). */
  dto: BeatGridDto | null | undefined;
  /** The user's downbeat, as `useDownbeat` gives it. */
  downbeat: { value: number | null; ready: boolean; failed: boolean };
  /** The stored structure: undefined while loading, null when there is none. */
  structure: TrackStructure | null | undefined;
  /** The track's resolved BPM. */
  bpm: number | null;
}

function validStructureMeasurements({ quality, sections }: TrackStructure): boolean {
  if (!Number.isFinite(quality) || !Array.isArray(sections) || sections.length === 0) return false;
  for (const section of sections) {
    if (!section || !Number.isFinite(section.start_s) || section.start_s < 0 ||
        !Number.isFinite(section.beats) || section.beats <= 0 ||
        typeof section.bass !== "boolean" || !Number.isFinite(section.level)) return false;
  }
  return true;
}

/**
 * «Έτοιμο για mix»: the three gates the decks already act on. A bar line that is not a guess (`barLineUncertain`, or the
 * user's downbeat), a grid Sync trusts (`quantizeGrid` with the tempo `loadSettings` gives it), and a sure structure
 * (`STRUCTURE_SURE`). Every failing gate is named. An own grid with no bar-line score (measured before 2026-11-27) and
 * nothing else missing is unknown, not ready.
 */
export function mixReadiness({ measured, dto, downbeat, structure, bpm }: MeasuredInputs): MixReadiness {
  if (measured === false) return { state: "unknown", reason: "unmeasured" };
  if (measured === null || downbeat.failed) return { state: "unknown", reason: "failed" };
  if (measured === undefined || dto === undefined || structure === undefined || !downbeat.ready) return { state: "loading" };
  if (structure && !validStructureMeasurements(structure)) return { state: "unknown", reason: "failed" };
  const grid = buildBeatGrid(dto, bpm, null, downbeat.value);
  const gates: MixGate[] = [];
  if (barLineUncertain(grid)) gates.push("downbeat");
  if (!quantizeGrid(grid, gridBpm(grid, bpm) ?? bpm)) gates.push("grid");
  if (!structure || !(structure.quality >= STRUCTURE_SURE)) gates.push("structure");
  if (gates.length) return { state: "missing", gates };
  return barLineUnscored(grid) ? { state: "unknown", reason: "unscored" } : { state: "ready" };
}

/** The longest section that is a break (no bass, between two bass parts); of equal ones the first. null: no break. */
export function longestBreak(sections: readonly StructureSection[]): StructureSection | null {
  const kinds = sectionKinds(sections);
  let best: StructureSection | null = null;
  sections.forEach((section, i) => { if (kinds[i] === "break" && (!best || section.beats > best.beats)) best = section; });
  return best;
}

export type BreakFact =
  | { state: "loading" }
  | { state: "unknown"; reason: "unmeasured" | "failed" | "unsure" }
  | { state: "none" }
  | { state: "bars"; bars: number; start_s: number };

/** «Μεγαλύτερο break»: the longest break of a sure structure in whole bars. It does not wait for the grid or the downbeat. */
export function breakFact(measured: boolean | null | undefined, structure: TrackStructure | null | undefined): BreakFact {
  if (structure && !validStructureMeasurements(structure)) return { state: "unknown", reason: "failed" };
  if (structure && structure.quality >= STRUCTURE_SURE) {
    const longest = longestBreak(structure.sections);
    return longest ? { state: "bars", bars: Math.max(1, Math.round(longest.beats / 4)), start_s: longest.start_s } : { state: "none" };
  }
  if (measured === false) return { state: "unknown", reason: "unmeasured" };
  if (measured === null) return { state: "unknown", reason: "failed" };
  if (measured === undefined || structure === undefined) return { state: "loading" };
  return { state: "unknown", reason: "unsure" };
}

export const MIX_LABEL = "Mix";
export const BREAK_LABEL = "Μεγαλύτερο break";
export const UNKNOWN_TEXT = "άγνωστο";
export const MIX_READY_TEXT = "Έτοιμο για mix";
export const MIX_READY_HINT = "Το Sync εμπιστεύεται το grid, το CrateMind ξέρει ποιο beat είναι το 1 του bar (ή το όρισες εσύ) και η δομή είναι σίγουρη.";
export const GATE_TEXT: Record<MixGate, string> = { downbeat: "Χρειάζεται downbeat", grid: "Αβέβαιο grid", structure: "Αβέβαιη δομή" };
export const GATE_HINT: Record<MixGate, string> = {
  downbeat: BAR_LINE_GUESS_HINT,
  grid: "Το Sync δεν έχει grid να εμπιστευτεί: δεν υπάρχει grid του CrateMind με σιγουριά ούτε grid του djay, ή το grid διαφωνεί με το BPM του κομματιού.",
  structure: "Δεν υπάρχει σίγουρη δομή: το μπάσο δεν ξεχωρίζει καθαρά σε μέρη, ή δεν υπάρχει grid του CrateMind με σιγουριά για να μετρηθεί.",
};
export const UNKNOWN_HINT: Record<UnknownReason, string> = {
  unmeasured: "Το κομμάτι δεν έχει αναλυθεί ακόμα. Τρέξε «Ανάλυση · μόνο νέα» στις Ρυθμίσεις.",
  unscored: "Το grid μετρήθηκε πριν το CrateMind αρχίσει να ελέγχει ποιο beat είναι το 1 του bar. Όρισε το downbeat, ή τρέξε «Ανάλυση · μόνο νέα» στις Ρυθμίσεις.",
  failed: "Τα μετρημένα στοιχεία του κομματιού δεν διαβάστηκαν.",
};
export const BREAK_UNSURE_HINT = "Χωρίς σίγουρη δομή το CrateMind δεν ξέρει τα breaks.";
export const BREAK_NONE_TEXT = "κανένα";
export const BREAK_NONE_HINT = "Η μετρημένη δομή δεν δείχνει break. Μετριέται από το μπάσο: ένα break που κρατά το μπάσο δεν φαίνεται.";
export const BREAK_HINT = "Μετρημένο από το μπάσο, γι' αυτό «≈»: ένα break που κρατά το μπάσο δεν φαίνεται, και η μέθοδος δεν έχει μετρημένη ακρίβεια.";

/** One shown line of a fact: ready, something missing, or unknown. `mono`: a number. */
/** `good` marks the one line that says all is well («Έτοιμο για mix»): the track card draws it green with a check. */
export type FactLine = { text: string; hint: string; tone: "ok" | "missing" | "unknown"; mono?: boolean; good?: true };

/** The «Mix» row's lines; null while loading (the cell stays empty). */
export function readinessLines(readiness: MixReadiness): FactLine[] | null {
  if (readiness.state === "loading") return null;
  if (readiness.state === "ready") return [{ text: MIX_READY_TEXT, hint: MIX_READY_HINT, tone: "ok", good: true }];
  if (readiness.state === "unknown") return [{ text: UNKNOWN_TEXT, hint: UNKNOWN_HINT[readiness.reason], tone: "unknown" }];
  return readiness.gates.map(gate => ({ text: GATE_TEXT[gate], hint: GATE_HINT[gate], tone: "missing" as const }));
}

/** The «Μεγαλύτερο break» row's line; null while loading. «≈» stands only before a bar count. */
export function breakLines(fact: BreakFact): FactLine[] | null {
  if (fact.state === "loading") return null;
  if (fact.state === "bars") return [{ text: `≈ ${fact.bars} bars`, hint: BREAK_HINT, tone: "ok", mono: true }];
  if (fact.state === "none") return [{ text: BREAK_NONE_TEXT, hint: BREAK_NONE_HINT, tone: "ok" }];
  return [{ text: UNKNOWN_TEXT, hint: fact.reason === "unsure" ? BREAK_UNSURE_HINT : UNKNOWN_HINT[fact.reason], tone: "unknown" }];
}

export type RailRow = { key: string; label: string; value: string; tone: ChipTone; hint?: string; busy?: boolean };
const RAIL_TONE: Record<FactLine["tone"], ChipTone> = { ok: "cyan", missing: "amber", unknown: "muted" };

/** The two facts as rows of «Στοιχεία κομματιού» on «Χαρακτηρισμός tracks»: one row per line, the label on the first. */
export function measuredRailRows(readiness: MixReadiness, longest: BreakFact): RailRow[] {
  const rows = (key: string, label: string, lines: FactLine[] | null): RailRow[] => lines
    ? lines.map((line, i) => ({ key: `${key}-${i}`, label: i === 0 ? label : "", value: line.text, tone: RAIL_TONE[line.tone], hint: line.hint }))
    : [{ key: `${key}-0`, label, value: "", tone: "muted", busy: true }];
  return [...rows("mix", MIX_LABEL, readinessLines(readiness)), ...rows("break", BREAK_LABEL, breakLines(longest))];
}
