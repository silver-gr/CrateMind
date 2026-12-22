// A track's measured bass sections, internal sound changes and phrase lines (services/track_structure.py).
// Pure helpers for the Phrase Finder page and the deck's phrase lines.
import { beatPosition, shiftByBeats, snapToBar, timeAfterBars, type BeatGrid } from "./beatGrid";

/** Version 5 internal changes describe a section's sound. A role names it on the decks and maps. */
export type StructureChangeKind = "high_up" | "high_down" | "mid_up" | "mid_down" | "pattern";
export type StructureRole = "drop" | "groove" | "breakdown" | "buildup";
export type StructureChange = { start_s: number; offset_beats: number; kind: StructureChangeKind; role?: StructureRole };
/** A measured bass build-up has kind "buildup" since version 4. Only this kind affects mix timing. */
export type StructureSection = { start_s: number; beats: number; bass: boolean; level: number; kind?: string; changes?: StructureChange[]; role?: StructureRole; entrance_drop?: boolean; drop_verdict?: boolean };
export type TrackStructure = {
  track_id: number; version: number; quality: number;
  sections: StructureSection[];
  /** Seconds: where the bass comes in. */
  anchors: number[];
  /** Seconds: every phrase line (8 bars apart, counted from each anchor), anchors included. */
  phrases: number[];
  /** Seconds: where the last audible sound ends (a file can end in silence). Absent or null: unknown. */
  sound_end_s?: number | null;
};
/** What the list needs for a row's mini map. */
export type StructureSummary = Pick<TrackStructure, "quality" | "sections">;

/** Below this the bass on/off split is weak: the lines are shown, marked as uncertain. */
export const STRUCTURE_SURE = 0.8;

export type BaseSectionKind = "intro" | "buildup" | "main" | "break" | "outro";
/** Visual roles enrich the measured bass structure; automation keeps using BaseSectionKind. */
export type SectionKind = BaseSectionKind | "drop" | "groove" | "breakdown";
export const ROLE_LABELS: Record<StructureRole, string> = { drop: "Drop", groove: "Groove", breakdown: "Breakdown", buildup: "Build-up" };
export const SECTION_LABELS: Record<BaseSectionKind, string> = { intro: "Εισαγωγή", buildup: "Build-up", main: "Κύριο μέρος", break: "Break", outro: "Κλείσιμο" };
/** A main part named as a drop by `realDrops`. */
export const DROP_LABEL = "Drop";

/** Default threshold when the bass pause by itself makes a return a drop (8 bars). */
export const REAL_DROP_GAP_BEATS = 32;
const USE_ENTRANCE_DROPS = true; // Set false to ignore the classifier's marks.
let dropGapBeats = REAL_DROP_GAP_BEATS;
let learnedDrops = false;
export function setLearnedDrops(on: boolean): void { learnedDrops = on; }
export const learnedDropsOn = (): boolean => learnedDrops;
/** «Drop μετά από παύση μπάσου»: "4" bars, else 8. */
export const dropGapBeatsFrom = (bars: unknown): number => (bars === "4" ? 16 : REAL_DROP_GAP_BEATS);
/** Set by main.tsx once the preferences load and on every change of «Drop μετά από παύση μπάσου»; read when names are computed. */
export function setDropGapBeats(beats: number): void { dropGapBeats = beats === 16 ? 16 : REAL_DROP_GAP_BEATS; }
export const getDropGapBeats = (): number => dropGapBeats;

/**
 * What each section is: a build-up as the backend marked it, any other bass the main part, and the rest from where it
 * sits (no bass before the first bass is the intro, after the last the outro).
 */
export function sectionKinds(sections: readonly StructureSection[]): BaseSectionKind[] {
  const first = sections.findIndex(s => s.bass);
  const last = sections.reduce((at, s, i) => (s.bass ? i : at), -1);
  return sections.map((s, i) => s.kind === "buildup" ? "buildup" : s.bass ? "main" : i < first || first < 0 ? "intro" : i > last ? "outro" : "break");
}

/**
 * The owner's answer takes precedence on a main part. Otherwise a detector mark, a build-up or at least `gapBeats`
 * without bass makes it a drop. Only the sections since the last bass count toward the gap.
 */
export function realDrops(sections: readonly StructureSection[], gapBeats: number = dropGapBeats): boolean[] {
  const kinds = sectionKinds(sections);
  let gap = 0, seen = false, built = false;
  return sections.map((s, i) => {
    if (kinds[i] === "main") {
      const drop = typeof s.drop_verdict === "boolean" ? s.drop_verdict
        : (USE_ENTRANCE_DROPS && s.entrance_drop === true) || built || (seen && gap >= gapBeats);
      seen = true; gap = 0; built = false;
      return drop;
    }
    if (kinds[i] === "buildup") { gap = 0; built = true; return false; }
    gap += s.beats;
    if (s.role === "buildup" || (Array.isArray(s.changes) && s.changes.some(c => c?.role === "buildup"))) built = true;
    return false;
  });
}

/** Each section's name: `labels` by kind, «Drop» for a real drop (`realDrops`) and «Groove» for any other return of the bass. */
export function sectionNames(sections: readonly StructureSection[], labels: Record<BaseSectionKind, string> = SECTION_LABELS): string[] {
  const kinds = sectionKinds(sections), drops = realDrops(sections);
  const first = kinds.indexOf("main");
  return kinds.map((kind, i) => (drops[i] ? DROP_LABEL : kind === "main" && i !== first ? ROLE_LABELS.groove : labels[kind]));
}

export const CHANGE_LABELS: Record<StructureChangeKind, string> = {
  high_up: "Πρίμα ↑", high_down: "Πρίμα ↓", mid_up: "Μεσαία ↑", mid_down: "Μεσαία ↓", pattern: "Αλλαγή μοτίβου",
};
export const CHANGE_SHORT: Record<StructureChangeKind, string> = { ...CHANGE_LABELS, pattern: "Μοτίβο" };

/** A display subpart, retaining its measured parent and its colour unless it carries a display role. Playback helpers keep reading the original sections. */
export type SectionPart = { section: number; start_s: number; beats: number; offset_beats: number; bass: boolean; level: number; kind: SectionKind; name: string; baseKind: BaseSectionKind; baseName: string; change?: StructureChangeKind; detail?: string };
export function sectionParts(sections: StructureSection[], duration = structureDuration(sections), labels = SECTION_LABELS): SectionPart[] {
  const kinds = sectionKinds(sections), names = sectionNames(sections, labels), drops = realDrops(sections);
  const first = kinds.indexOf("main");
  const roleOf = (role?: StructureRole) => role && Object.prototype.hasOwnProperty.call(ROLE_LABELS, role) ? role : undefined;
  // A main part's stored drop/groove role gives way to the rule: a real drop, else a groove (the first main part keeps
  // what it had: «Groove» with a v5 role, «Κύριο μέρος» without). An inner change marked as a drop is the groove going on.
  const sectionRole = (s: StructureSection, i: number): StructureRole | undefined => {
    const role = roleOf(s.role);
    if (kinds[i] !== "main" || role === "buildup" || role === "breakdown") return role;
    return drops[i] ? "drop" : i === first ? (role ? "groove" : undefined) : "groove";
  };
  const changeRole = (role?: StructureRole) => (roleOf(role) === "drop" ? "groove" : roleOf(role));
  return sections.flatMap((s, section) => {
    const end = sections[section + 1]?.start_s ?? duration;
    const changes = (Array.isArray(s.changes) ? s.changes : []).filter(c => c && Number.isInteger(c.offset_beats) && c.offset_beats > 0 && c.offset_beats < s.beats
      && Number.isFinite(c.start_s) && c.start_s > s.start_s && c.start_s < end && Object.prototype.hasOwnProperty.call(CHANGE_LABELS, c.kind))
      .sort((a, b) => a.start_s - b.start_s)
      .filter((c, i, all) => i === 0 || (c.start_s > all[i - 1].start_s && c.offset_beats > all[i - 1].offset_beats));
    const own = sectionRole(s, section);
    const starts: { start_s: number; offset_beats: number; kind?: StructureChangeKind; role?: StructureRole }[] = [{ start_s: s.start_s, offset_beats: 0, role: own },
      ...changes.map(c => ({ ...c, role: changeRole(c.role) }))];
    const parentKind: SectionKind = own ?? kinds[section];
    return starts.map((c, i) => ({ section, start_s: c.start_s, offset_beats: c.offset_beats,
      beats: (starts[i + 1]?.offset_beats ?? s.beats) - c.offset_beats, bass: s.bass, level: s.level, kind: c.role ?? parentKind,
      name: c.role ? ROLE_LABELS[c.role] : c.kind ? CHANGE_LABELS[c.kind] : names[section],
      baseKind: kinds[section], baseName: names[section], ...(c.kind ? { change: c.kind, detail: CHANGE_LABELS[c.kind] } : {}),
    }));
  });
}

/** Beats as bars: «32 bars», or one decimal when it is not a whole number of bars. */
export function formatBars(beats: number): string {
  const bars = beats / 4;
  return `${Number.isInteger(bars) ? bars : bars.toFixed(1)} bars`;
}
export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, "0")}`;
}

/** One line for a list row: «Εισαγωγή 32 bars · πρώτο μπάσο 0:52 · 2 breaks · κλείσιμο 48 bars». */
export function structureSummary(sections: StructureSection[]): string {
  const kinds = sectionKinds(sections);
  const sum = (kind: BaseSectionKind) => sections.reduce((n, s, i) => n + (kinds[i] === kind ? s.beats : 0), 0);
  const firstBass = sections[kinds.indexOf("main")];
  const breaks = kinds.filter(k => k === "break").length;
  const buildUps = kinds.filter(k => k === "buildup").length;
  const parts: string[] = [];
  if (sum("intro") > 0) parts.push(`Εισαγωγή ${formatBars(sum("intro"))}`);
  if (firstBass) parts.push(`πρώτο μπάσο ${formatClock(firstBass.start_s)}`);
  parts.push(breaks === 1 ? "1 break" : `${breaks} breaks`);
  if (buildUps > 0) parts.push(buildUps === 1 ? "1 build-up" : `${buildUps} build-ups`);
  if (sum("outro") > 0) parts.push(`κλείσιμο ${formatBars(sum("outro"))}`);
  const line = parts.join(" · ");
  return line.charAt(0).toUpperCase() + line.slice(1);
}

export type MixPoint = { time_s: number; label: string; kind: "first-bass" | "build-up" | "break" | "return" | "last-out"; detail: string };
/**
 * The points a DJ mixes around: the first bass (the first drop, when a build-up leads into it), each build-up and
 * break, the bass coming back after them («Drop» for a real drop, else «Groove»), and where the bass ends.
 * `detail`: how long what starts there lasts (for the first bass: how long the intro or the build-up before it was).
 */
export function mixPoints(sections: StructureSection[]): MixPoint[] {
  const kinds = sectionKinds(sections), drops = realDrops(sections);
  const first = kinds.indexOf("main");
  const points: MixPoint[] = [];
  sections.forEach((s, i) => {
    const length = formatBars(s.beats);
    if (kinds[i] === "main") points.push(i === first
      ? { time_s: s.start_s, label: "Πρώτο μπάσο", kind: "first-bass", detail: i === 0 ? "από την αρχή"
        : kinds[i - 1] === "buildup" ? `drop μετά από ${formatBars(sections[i - 1].beats)} build-up` : `μετά από ${formatBars(sections[i - 1].beats)} εισαγωγής` }
      : { time_s: s.start_s, label: drops[i] ? DROP_LABEL : ROLE_LABELS.groove, kind: "return", detail: `παίζει ${length}` });
    else if (kinds[i] === "buildup") points.push({ time_s: s.start_s, label: "Build-up", kind: "build-up", detail: `κρατάει ${length} ως το drop` });
    else if (kinds[i] === "break") points.push({ time_s: s.start_s, label: "Break", kind: "break", detail: `κρατάει ${length}` });
    else if (kinds[i] === "outro" && i > 0) points.push({ time_s: s.start_s, label: "Τέλος μπάσου", kind: "last-out", detail: `κλείσιμο ${length}` });
  });
  return points;
}

/** The track's length when the catalog has none: the last section's start plus its beats at the track's beat length. */
export function structureDuration(sections: StructureSection[]): number {
  if (sections.length === 0) return 0;
  const last = sections[sections.length - 1];
  const beats = sections.slice(0, -1).reduce((n, s) => n + s.beats, 0);
  const beat = beats > 0 ? (last.start_s - sections[0].start_s) / beats : 0.5;
  return last.start_s + last.beats * beat;
}

export type MapBlock = { left: number; width: number; bass: boolean; level: number; kind: SectionKind; section: number; start_s: number; beats: number; name: string; detail?: string };
/** The sections as blocks along the track: `left` and `width` in 0..1 of `duration`. */
export function mapBlocks(sections: StructureSection[], duration: number): MapBlock[] {
  if (!(duration > 0)) return [];
  const parts = sectionParts(sections, duration);
  return parts.map((p, i) => {
    const start = Math.max(0, Math.min(duration, i === 0 ? 0 : p.start_s));
    const end = Math.max(start, Math.min(duration, parts[i + 1]?.start_s ?? duration));
    return { left: start / duration, width: (end - start) / duration, bass: p.bass, level: p.level, kind: p.kind,
      section: p.section, start_s: p.start_s, beats: p.beats, name: p.name, ...(p.detail ? { detail: p.detail } : {}) };
  });
}

/** Whether `time` is a phrase line: `phrases` sorted, `tolerance` in seconds (a fraction of a beat). */
export function isPhraseTime(phrases: readonly number[], time: number, tolerance: number): boolean {
  let lo = 0, hi = phrases.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (Math.abs(phrases[mid] - time) <= tolerance) return true;
    if (phrases[mid] < time) lo = mid + 1; else hi = mid - 1;
  }
  return false;
}

/** A section start as the scrolling deck waveform prints it: «Break · 16 bars». */
export type SectionMark = { time_s: number; text: string; bass: boolean };
const MARK_LABELS: Record<BaseSectionKind, string> = { intro: "Εισαγωγή", buildup: "Build-up", main: "Μπάσο", break: "Break", outro: "Κλείσιμο" };
export function sectionMarks(sections: StructureSection[]): SectionMark[] {
  return sectionParts(sections, structureDuration(sections), MARK_LABELS)
    .map(p => ({ time_s: p.start_s, text: `${p.name} · ${formatBars(p.beats)}`, bass: p.bass }));
}

/**
 * A cue the structure suggests for a pad (`slot` is 0-based). `source_s` is the section start it stands for (the
 * point itself for «Πριν το drop», which no section starts at); `beat_s` is the beat length there.
 */
export type CueSuggestion = { slot: number; label: string; time_s: number; source_s: number; beat_s: number; kind?: SectionKind };

const LONG_BREAK_BEATS = 32; // a break here is 8 bars or more: shorter gaps (old rows keep 2-bar pauses as sections) neither count nor block
const LEAD_IN_BEATS = 32;
const CLOSING_BEATS = 16;
const MOST_BREAKS = 3;
const PRE_DROP_BARS = 8;
const BEAT_EPS = 1e-6;

export type CuePointId = "first-bass" | "break" | "pre-drop" | "last-bass";   // must equal Prefs["cuePointsOff"][number]
/** In pad order: CUE_POINT_IDS[slot - 4]. */
export const CUE_POINT_IDS: readonly CuePointId[] = ["first-bass", "break", "pre-drop", "last-bass"];
/** The placement rules of the suggested cues: the points switched off, and how many bars before the drop pad 7 sits. */
export type CueRules = { off: ReadonlySet<CuePointId>; preDropBars: 0 | 4 | 8 | 16 };
/** The rules that give the suggestions from before the rules existed: all four points, pad 7 8 bars before the drop. */
export const DEFAULT_CUE_RULES: CueRules = { off: new Set(), preDropBars: PRE_DROP_BARS };
/** The rules from the two preferences («Cue πριν το drop», «Σημεία που προτείνονται»); anything unknown reads as the default. */
export function cueRulesFrom(p: { cuePreDrop?: unknown; cuePointsOff?: unknown }): CueRules {
  const preDropBars = p.cuePreDrop === "0" ? 0 : p.cuePreDrop === "4" ? 4 : p.cuePreDrop === "16" ? 16 : 8;
  const listed: readonly unknown[] = Array.isArray(p.cuePointsOff) ? p.cuePointsOff : [];
  return { off: new Set(CUE_POINT_IDS.filter(id => listed.includes(id))), preDropBars };
}

type CueStructure = Pick<TrackStructure, "quality" | "sections" | "anchors">;

function cueGridPoints(grid: BeatGrid, anchors: readonly number[]) {
  const apart = (a: number, b: number) => Math.abs(beatPosition(grid, a) - beatPosition(grid, b));
  const cleanStep = (t: number) => anchors.some(a => apart(a, t) <= 1 + BEAT_EPS);
  const bar = (t: number) => snapToBar(grid, t, "nearest");
  const at = (slot: number, label: string, time_s: number, source_s: number): CueSuggestion =>
    ({ slot, label, time_s, source_s, beat_s: shiftByBeats(grid, time_s, 1) });
  return { apart, cleanStep, bar, at };
}

/**
 * The cues suggested for pads 5–8, each on the grid's nearest bar line: «Πρώτο μπάσο» (the first drop, not a build-up
 * before it), «Break» (start of the longest break), «Πριν το drop» (N bars before the bass returns from it, N from
 * `rules.preDropBars`, 8 by default; with 0 the pad sits where the bass returns, named «Drop») and «Τέλος μπάσου». `rules.off` drops points after every gate has run: a rule never
 * makes a track pass or fail, and the slots never move (5 first bass, 6 break, 7 pre-drop, 8 last bass). Only a track of the common
 * structure gets any: a sure split, a lead-in of 8 bars or more, a first bass that comes in as a clean step in the
 * first half, a closing of 4 bars or more that starts in the second half, at most three breaks of 8 bars or more (the
 * bass returning from the longest as a clean step), and every point within a beat of a bar line of a real grid. A
 * track with no long break gets the first and the last only; a break no longer than N bars gets no «Πριν το drop» (it
 * would sit on or before «Break»). `DEFAULT_CUE_RULES` gives the suggestions from before the rules existed.
 */
function staticCueSuggestions(structure: CueStructure, grid: BeatGrid | null, duration: number, rules: CueRules): CueSuggestion[] {
  const { sections, anchors } = structure;
  if (!grid || grid.estimated || structure.quality < STRUCTURE_SURE) return [];
  const kinds = sectionKinds(sections);
  const first = kinds.indexOf("main");
  const outro = kinds.indexOf("outro");
  if (first < 1 || outro < 0) return [];
  const half = (duration > 0 ? duration : structureDuration(sections)) / 2;
  const beats = (from: number, to: number) => sections.slice(from, to).reduce((n, s) => n + s.beats, 0);
  const { apart, cleanStep, bar, at } = cueGridPoints(grid, anchors);
  const firstS = sections[first].start_s;
  const lastS = sections[outro].start_s;
  if (beats(0, first) < LEAD_IN_BEATS || firstS > half || !cleanStep(firstS)) return [];
  if (beats(outro, sections.length) < CLOSING_BEATS || lastS < half) return [];
  const breaks = sections.map((_, i) => i).filter(i => kinds[i] === "break" && sections[i].beats >= LONG_BREAK_BEATS);
  if (breaks.length > MOST_BREAKS) return [];
  const longest = breaks.reduce<number | null>((best, i) => (best == null || sections[i].beats > sections[best].beats ? i : best), null);
  const returnIdx = longest == null ? -1 : kinds.indexOf("main", longest);
  if (longest != null && returnIdx < 0) return [];   // a break with no main part after it
  const returnS = returnIdx < 0 ? null : sections[returnIdx].start_s;
  if (returnS != null && !cleanStep(returnS)) return [];

  const sources = [firstS, lastS, ...(longest == null || returnS == null ? [] : [sections[longest].start_s, returnS])];
  if (sources.some(t => apart(t, bar(t)) > 1 + BEAT_EPS)) return [];
  const out = [at(4, "Πρώτο μπάσο", bar(firstS), firstS)];
  if (longest != null && returnS != null) {
    const breakS = bar(sections[longest].start_s);
    const n = rules.preDropBars;
    out.push(at(5, "Break", breakS, sections[longest].start_s));
    if (n > 0) {
      const preDropS = timeAfterBars(grid, bar(returnS), -n);
      if (preDropS > breakS + BEAT_EPS) out.push(at(6, "Πριν το drop", preDropS, preDropS));
    } else {
      const dropS = bar(returnS);
      if (dropS > breakS + BEAT_EPS) out.push(at(6, DROP_LABEL, dropS, returnS));
    }
  }
  out.push(at(7, "Τέλος μπάσου", bar(lastS), lastS));
  return out.filter(s => !rules.off.has(CUE_POINT_IDS[s.slot - 4]));
}

type DeckCueCandidates = {
  firstBass: CueSuggestion | undefined;
  breaks: CueSuggestion[];
  entries: CueSuggestion[];
  lastBass: CueSuggestion | undefined;
};

/** Prepare the deck's fixed points and the eligible breaks and entries in track order. */
export function deckCueCandidates(structure: CueStructure, grid: BeatGrid, duration: number, rules: CueRules): DeckCueCandidates | null {
  if (grid.estimated || structure.quality < STRUCTURE_SURE) return null;
  const { sections, anchors } = structure;
  const fixed = staticCueSuggestions(structure, grid, duration, rules);
  const kinds = sectionKinds(sections);
  const drops = realDrops(sections);
  const { apart, cleanStep, bar, at } = cueGridPoints(grid, anchors);
  const breaks: CueSuggestion[] = [];
  const entries: CueSuggestion[] = [];
  const n = rules.preDropBars;
  let leadIn = 0;
  for (const [i, section] of sections.entries()) {
    const start = section.start_s;
    if (kinds[i] === "break" && section.beats >= LONG_BREAK_BEATS) {
      const line = bar(start);
      if (apart(start, line) <= 1 + BEAT_EPS) breaks.push(at(5, "Break", line, start));
    }
    if (kinds[i] !== "main") continue;
    const leadInStart = sections[leadIn].start_s;
    leadIn = i + 1;
    if (!drops[i] || !cleanStep(start)) continue;
    const line = bar(start);
    if (apart(start, line) > 1 + BEAT_EPS) continue;
    const entry = n > 0 ? timeAfterBars(grid, line, -n) : line;
    if (entry > leadInStart + BEAT_EPS) {
      entries.push(at(6, n > 0 ? "Πριν το drop" : DROP_LABEL, entry, n > 0 ? entry : start));
    }
  }
  return {
    firstBass: fixed.find(s => s.slot === 4),
    breaks: rules.off.has("break") ? [] : breaks,
    entries: rules.off.has("pre-drop") ? [] : entries,
    lastBass: fixed.find(s => s.slot === 7),
  };
}

/** The two candidate references stay stable until the playhead passes their one-beat threshold. */
export function nextDeckCues(candidates: DeckCueCandidates, grid: BeatGrid, from: number) {
  const after = from + shiftByBeats(grid, from, 1);
  return [candidates.breaks.find(s => s.time_s > after), candidates.entries.find(s => s.time_s > after)] as const;
}

export function deckCueSuggestions(candidates: DeckCueCandidates, nextBreak: CueSuggestion | undefined, nextEntry: CueSuggestion | undefined): CueSuggestion[] {
  return [candidates.firstBass, nextBreak, nextEntry, candidates.lastBass].filter(s => s !== undefined);
}

/** Prep and Phrase Finder use the whole track. A deck can select the next break and entry from its position. */
export function cueSuggestions(structure: CueStructure, grid: BeatGrid | null, duration: number, rules: CueRules = DEFAULT_CUE_RULES, from?: number): CueSuggestion[] {
  if (from === undefined) return staticCueSuggestions(structure, grid, duration, rules);
  if (!grid) return [];
  const candidates = deckCueCandidates(structure, grid, duration, rules);
  return candidates ? deckCueSuggestions(candidates, ...nextDeckCues(candidates, grid, from)) : [];
}

/**
 * The suggestions that show, one entry per pad: only on an empty pad, and never where a saved cue already sits within
 * a beat of the point. In deck mode a saved pad 6 or 7 can move its suggestion to a free pad 1–4.
 */
export function ghostPads(suggestions: readonly CueSuggestion[], slots: readonly (number | null)[], cues: readonly { id: number; position_ms: number }[], moving = false): (CueSuggestion | null)[] {
  const ghosts: (CueSuggestion | null)[] = slots.map(() => null);
  const displaced: CueSuggestion[] = [];
  for (const s of suggestions) {
    if (cues.some(cue => Math.abs(cue.position_ms / 1000 - s.time_s) <= s.beat_s + BEAT_EPS)) continue;
    if (cues.some(cue => cue.id === slots[s.slot])) {
      if (moving && (s.slot === 5 || s.slot === 6)) displaced[s.slot - 5] = s;
    } else if (s.slot < ghosts.length) ghosts[s.slot] = s;
  }
  for (const s of displaced) {
    if (!s) continue;
    const slot = slots.findIndex((id, i) => i < 4 && ghosts[i] === null && !cues.some(cue => cue.id === id));
    if (slot === -1) break;
    ghosts[slot] = { ...s, slot };
  }
  return ghosts;
}

/** A suggestion as a pad's tooltip: «Πρόταση: Break 3:12 · πάτησε για να πας εκεί». */
export const suggestionTitle = (s: CueSuggestion) => `Πρόταση: ${s.label} ${formatClock(s.time_s)} · πάτησε για να πας εκεί`;

export type PadMixPoint = Omit<MixPoint, "kind"> & { kind: MixPoint["kind"] | "pre-drop"; pad: number | null };
/** The mix points with the pad number (1-based) each is suggested on, plus the suggested points that are not mix points, in time order. */
export function padMixPoints(points: readonly MixPoint[], suggestions: readonly CueSuggestion[], preDropBars: number = PRE_DROP_BARS): PadMixPoint[] {
  const rows: PadMixPoint[] = points.map(p => ({ ...p, pad: (suggestions.find(s => s.source_s === p.time_s)?.slot ?? -1) + 1 || null }));
  for (const s of suggestions) {
    if (!points.some(p => p.time_s === s.source_s)) rows.push({ time_s: s.time_s, label: s.label, kind: "pre-drop", detail: `${preDropBars} bars πριν επιστρέψει το μπάσο`, pad: s.slot + 1 });
  }
  return rows.sort((a, b) => a.time_s - b.time_s);
}
