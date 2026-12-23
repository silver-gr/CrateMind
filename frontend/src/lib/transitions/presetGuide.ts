// The guidance beside the transition types (pure): what is measured about the pair on screen, what each type makes of it,
// which one is suggested and where the change sits. Rules and numbers: .claude/rules/transition-recipes.md; the words: copy.ts.
import { barSeconds, beatPosition, timeAfterBars, type BeatGrid } from "../beatGrid";
import { resolveKey, toCamelot, camelotCode, type KeySources } from "../camelot";
import { STRUCTURE_SURE, formatClock, realDrops, sectionKinds, type StructureSection, type TrackStructure } from "../trackStructure";
import { texturePair } from "../tasteProfile";
import { GUIDE_COPY, PRESET_LABELS } from "./copy";
import { leadBars, ringLeadBars } from "./curves";
import { keyClashBars, type FlagWindow } from "./flags";
import { MAX_TEMPO_DEVIATION, STRETCH_WARN, entryCueS, exitCueS, tempoDeviation, type LaneInput } from "./planner";
import { PRESET_GRID, type CellPreset } from "./presetGroups";
import { applyPreset } from "./presets";
import { recipeWindow } from "./recipePlacement";
import { bassStopS, entrance, firstBarLine, sectionLine, structureLine } from "./structurePlacement";
import { isRecipe, type Preset, type Recipe } from "./types";
import type { TrackCue } from "../types";

/** The types with guidance: every one the picker offers but «Γενικά», in its order. */
export type GuidedPreset = "bass_swap" | "journey" | "top_first" | "borrowed_drop" | "cut_on_one" | "short_lull" | "echo_tail" | "fade" | "afterglow";
export const GUIDED = PRESET_GRID.slice(1).flat() as GuidedPreset[];
export const isGuided = (p: Preset): p is GuidedPreset => (GUIDED as Preset[]).includes(p);
/** A saved transition can hold a type the picker no longer offers. */
export const isOldType = (p: Preset): boolean => p !== "custom" && !PRESET_GRID.flat().includes(p as CellPreset);

/** `cues`: the track's own; the planner reads an entry cue of the incoming track and an exit cue of the outgoing one. */
export interface GuideLane { track: KeySources; bpm: number | null; grid: BeatGrid; duration: number; cues?: TrackCue[]; structure: Pick<TrackStructure, "sections" | "quality" | "sound_end_s"> | null }
type Side = "out" | "in" | "both";
type Unknown = "missing" | "unsure" | "lines";
export interface PairFacts {
  /** Whole BPM, as the cards show them: the tempo rules read what the sentence says. */
  outBpm: number; inBpm: number;
  gap: number | null;
  /** One tempo is about double the other: the pair is matched beat for two beats, and `gap` is what is left. */
  octave: boolean;
  key: "fits" | "texture" | "clash" | "unknown";
  /** «8A → 9A»; null when either key is missing or unsure. */
  keys: string | null;
  /** Why the structure of a side cannot be read; null when both are sure and their phrase lines are on the grid. */
  unknown: { why: Unknown; side: Side } | null;
  /** Whole incoming bars before its first bass (or the drop its build-up leads to), from its entry cue when it has one
   *  (`introCue`); 0: bass from the start; null: none found. `introOutBars`: the same in the outgoing track's bars, which the
   *  placement counts in. They differ at half or double tempo only. */
  introBars: number | null;
  introOutBars: number;
  introCue: boolean;
  introEnd: "bass" | "drop";
  opensWithDrop: boolean;
  bassEntryS: number | null;
  /** The outgoing track: where its bass stops for good, the bars after it that are heard (a file can end in silence), and its
   *  last real drop in the second half. */
  bassStopS: number | null;
  tailBars: number;
  lateDropS: number | null;
  halfS: number;
  /** With an entry or exit cue: the types whose window still stands where their sentence says. Null: no cue. */
  cued: Recipe[] | null;
  out: GuideLane; in: GuideLane;
}
export type Verdict = "good" | "ok" | "avoid" | "unknown";
export interface Judged { verdict: Verdict; why: string }
export type Verdicts = Record<GuidedPreset, Judged>;

/** «Αλλαγή μπάσου» on a key clash: as short as «Αυτόματο» makes it (`KEY_CLASH_BARS` in the backend's `set_transitions.py`). */
export const CLASH_BARS = 8;
/** An intro shorter than this is bass from the start (the placement's own rule). */
const NO_INTRO_BARS = 2;
const EPS = 1e-6;
const wholeBars = (beats: number) => Math.max(0, Math.floor(beats / 4 + EPS));
/** Everything heard together, for asking `keyClashBars` about the keys alone. */
const TOGETHER = { preset: "custom", bars: 32, volume_curve: "overlap", eq_curve: "none", filter_curve: "none", loop_beats: null } as const;

const unread = (lane: GuideLane): Unknown | null =>
  !lane.structure ? "missing" : !(lane.structure.quality >= STRUCTURE_SURE) ? "unsure" : !lane.grid.phrases?.length ? "lines" : null;
const sureCode = (track: KeySources): string | null => {
  const { key, uncertain } = resolveKey(track);
  const code = uncertain || !key || key.startsWith("~") ? null : toCamelot(key);
  return code && camelotCode(code);
};
const buildsUp = (s: StructureSection) => s.kind === "buildup" || s.role === "buildup" || (s.changes ?? []).some(c => c.role === "buildup");

/** Where a track's bass is next heard from `from` on, `from` itself inside a part with bass; a build-up brings its own. */
function nextBassS({ structure, grid, duration }: GuideLane, from: number): number | null {
  const sections = structure!.sections, half = barSeconds(grid, from) / 2;
  const next = sections.find((s, i) => s.bass && (sections[i + 1]?.start_s ?? duration) > from + half);
  return next ? Math.max(from, sectionLine(grid, next.start_s)) : null;
}

const laneInput = (lane: GuideLane): LaneInput => ({ trackId: 0, grid: lane.grid, duration: lane.duration, cues: lane.cues ?? [], rate: 1, onEngine: true, structure: lane.structure, soundEndS: lane.structure?.sound_end_s });
const NO_TYPE = { preset: "custom", bars: 0, volume_curve: "smooth", eq_curve: "none", filter_curve: "none", loop_beats: null, out_anchor_s: null, in_anchor_s: null, tempo_match: true } as const;

/** A cue fixes its side of the window, so a type can miss the place its sentence names: asked from the placement itself. */
function placedWithCues(f: Omit<PairFacts, "cued">): Recipe[] {
  const out = laneInput(f.out), inn = laneInput(f.in);
  const near = (a: number, b: number | null, grid: BeatGrid) => b != null && Math.abs(a - b) < barSeconds(grid, a);
  return GUIDED.filter(isRecipe).filter(preset => {
    const params = applyPreset(preset, NO_TYPE, f.out.bpm);
    const w = recipeWindow(out, inn, preset, preset === "bass_swap" && f.key === "clash" ? CLASH_BARS : params.bars, params);
    if (!w) return false;
    if (preset === "journey") return !w.reasons.includes("no_intro");
    if (preset === "borrowed_drop") return near(timeAfterBars(f.out.grid, w.outStartS, w.swapBar), f.lateDropS, f.out.grid);
    return preset !== "short_lull" || !f.opensWithDrop || near(timeAfterBars(f.in.grid, w.inStartS, w.swapBar), f.bassEntryS, f.in.grid);
  });
}

export function pairFacts(out: GuideLane, inn: GuideLane): PairFacts {
  const bpmOf = (lane: GuideLane) => lane.bpm ?? 240 / barSeconds(lane.grid);
  const outWhy = unread(out), inWhy = unread(inn);
  const [a, b] = [sureCode(out.track), sureCode(inn.track)];
  const outSections = out.structure?.sections ?? [], inSections = inn.structure?.sections ?? [];
  // The entrance the placement times itself on: past a teaser, the drop.
  const into = inn.structure ? entrance(inn.structure, inn.grid, inn.duration) : null;
  const first = into?.index ?? sectionKinds(inSections).indexOf("main");
  const entry = into?.atS ?? null;
  const entryCue = entryCueS(laneInput(inn), inn.grid), exitCue = exitCueS(laneInput(out), out.grid);
  const from = Math.max(firstBarLine(inn.grid), entryCue ?? -Infinity), introCue = from > firstBarLine(inn.grid) + EPS;
  // A cue past the entrance leaves the quiet bars after it, if there are any.
  const until = entry != null && entry > from - EPS ? entry : introCue && (entry != null || first === 0) ? nextBassS(inn, from) ?? inn.duration : null;
  const leadBeats = until == null ? 0 : beatPosition(inn.grid, until) - beatPosition(inn.grid, from), lead = wholeBars(leadBeats);
  // How many outgoing bars one incoming bar lasts once the tempos are matched: 1, or 2 and ½ an octave apart.
  const fold = 2 ** Math.round(Math.log2(barSeconds(inn.grid) / barSeconds(out.grid)));
  const drops = realDrops(outSections), kinds = sectionKinds(outSections);
  const late = outSections.reduce((at, s, i) => (kinds[i] === "main" && drops[i] && s.start_s >= out.duration / 2 ? i : at), -1);
  const stop = out.structure && bassStopS(out.structure), stopS = stop == null ? null : structureLine(out.grid, stop);
  const beatsAfterStop = (t: number) => beatPosition(out.grid, t) - beatPosition(out.grid, stopS!);
  const soundEnd = out.structure?.sound_end_s;
  const built = first > 0 && inSections.slice(0, first).some(buildsUp);
  const facts: Omit<PairFacts, "cued"> = {
    outBpm: Math.round(bpmOf(out)), inBpm: Math.round(bpmOf(inn)), gap: tempoDeviation(bpmOf(out), bpmOf(inn)), octave: fold !== 1,
    key: texturePair(out.track.melody, inn.track.melody) ? "texture" : !a || !b ? "unknown" : keyClashBars(out.track, inn.track, TOGETHER) != null ? "clash" : "fits",
    keys: a && b ? `${a} → ${b}` : null,
    unknown: outWhy && outWhy === inWhy ? { why: outWhy, side: "both" } : inWhy ? { why: inWhy, side: "in" } : outWhy ? { why: outWhy, side: "out" } : null,
    introBars: first === 0 && !introCue ? 0 : until == null ? null : lead < NO_INTRO_BARS ? 0 : lead,
    introOutBars: wholeBars(leadBeats * fold), introCue,
    introEnd: built || into?.teaser ? "drop" : "bass",
    opensWithDrop: built && realDrops(inSections)[first],
    bassEntryS: entry,
    bassStopS: stopS,
    // The last hit dies away a little before its bar ends, so the sound's end counts to the nearest bar.
    tailBars: stopS == null ? 0 : Math.max(0, Math.min(wholeBars(beatsAfterStop(out.duration)), soundEnd == null ? Infinity : Math.round(beatsAfterStop(soundEnd) / 4))),
    lateDropS: late < 0 ? null : structureLine(out.grid, outSections[late].start_s),
    halfS: out.duration / 2,
    out, in: inn,
  };
  return { ...facts, cued: entryCue == null && exitCue == null ? null : placedWithCues(facts) };
}

/** Whether a track has bass anywhere between two of its seconds (half a second at either end does not count). */
const bassBetween = (sections: readonly StructureSection[], from: number, to: number) =>
  sections.some((s, i) => s.bass && Math.min(to, sections[i + 1]?.start_s ?? Infinity) - Math.max(from, s.start_s) > 0.5);

function fadeVerdict(f: PairFacts, w: FlagWindow | null): Judged {
  if (!w || !(w.bars > 0)) return { verdict: "unknown", why: GUIDE_COPY.unknown.window };
  const span = timeAfterBars(f.out.grid, w.outStartS, w.bars) - w.outStartS;
  const n = Number(bassBetween(f.out.structure!.sections, w.outStartS, w.outStartS + span))
    + Number(bassBetween(f.in.structure!.sections, w.inStartS, w.inStartS + span * (w.rateIn ?? 1)));
  const why = GUIDE_COPY.why;
  return n === 0 ? { verdict: "good", why: why.fadeGood(w.bars) } : n === 1 ? { verdict: "ok", why: why.fadeOk(w.bars) } : { verdict: "avoid", why: why.fadeAvoid(w.bars) };
}

/** Each type's verdict for the pair and the sentence that names the fact behind it. `fade`: the window «Ξεθώριασμα» would take. */
export function pairVerdicts(f: PairFacts, fade: FlagWindow | null): Verdicts {
  const W = GUIDE_COPY.why;
  const pct = Math.round((f.gap ?? 0) * 100);
  const unknown = f.unknown && { verdict: "unknown" as const, why: GUIDE_COPY.unknown[f.unknown.why](f.unknown.side) };
  const { introBars: n, introOutBars: bars, keys } = f, clash = f.key === "clash";
  const intro = { bars: n ?? 0, outBars: bars, end: f.introEnd, cue: f.introCue };
  /** Two rhythms that cannot be matched, heard together for the whole window. */
  const far = (f.gap ?? 0) > MAX_TEMPO_DEVIATION ? { verdict: "avoid" as const, why: W.farTempo(pct) } : null;
  /** What enters on the incoming bass: nothing is said about it without a sure structure and a first bass. */
  const noBass = unknown ?? (n == null ? { verdict: "unknown" as const, why: GUIDE_COPY.unknown.noBass } : null);
  /** With a cue, only a type whose window still stands where its sentence says is praised. */
  const placed = (preset: Recipe, judged: Judged): Judged =>
    judged.verdict !== "avoid" && judged.verdict !== "unknown" && f.cued && !f.cued.includes(preset) ? { verdict: "unknown", why: GUIDE_COPY.unknown.cue } : judged;
  return {
    bass_swap: placed("bass_swap", far ?? noBass ?? (n === 0 ? { verdict: "avoid", why: f.introCue ? W.cueBass : W.bassFirst }
      : bars < 4 ? { verdict: "avoid", why: W.swapAvoid(intro) }
        : clash ? { verdict: "ok", why: W.swapClash(keys!, CLASH_BARS) }
          : bars >= 8 ? { verdict: "good", why: W.swapGood(intro) } : { verdict: "ok", why: W.swapOk(intro) })),
    journey: placed("journey", far ?? noBass ?? (n === 0 ? { verdict: "avoid", why: f.introCue ? W.cueBass : W.journeyBass }
      : bars < 9 ? { verdict: "avoid", why: W.journeyShort(intro) }
        : f.tailBars < 4 ? { verdict: "avoid", why: W.journeyTail(f.tailBars) }
          : clash ? { verdict: "ok", why: W.journeyClash(keys!) }
            : bars >= 16 ? { verdict: "good", why: W.journeyGood(intro, f.tailBars) } : { verdict: "ok", why: W.journeyOk(intro) })),
    top_first: placed("top_first", clash ? { verdict: "avoid", why: W.topClash(keys!) }
      : far ?? noBass ?? (n === 0 ? { verdict: "ok", why: W.topBass }
        : bars < 4 ? { verdict: "avoid", why: W.swapAvoid(intro) }
          : bars < 16 ? { verdict: "ok", why: W.topShort(intro) }
            : f.key === "unknown" ? { verdict: "ok", why: W.topKey }
              : { verdict: "good", why: f.key === "texture" ? W.topTexture(intro) : W.topGood(intro, keys!) })),
    borrowed_drop: placed("borrowed_drop", unknown ?? (f.lateDropS == null ? { verdict: "avoid", why: W.dropAvoid(formatClock(f.halfS)) }
      : noBass ?? { verdict: "good", why: W.dropGood(formatClock(f.lateDropS)) })),
    cut_on_one: placed("cut_on_one", f.outBpm < 143 ? { verdict: "avoid", why: W.cutAvoid(f.outBpm) }
      : noBass ?? (f.outBpm >= 145 ? { verdict: "good", why: W.cutGood(f.outBpm) } : { verdict: "ok", why: W.cutOk(f.outBpm) })),
    short_lull: placed("short_lull", noBass ?? (f.opensWithDrop && f.bassEntryS != null ? { verdict: "good", why: W.lullGood(formatClock(f.bassEntryS)) } : { verdict: "ok", why: W.lullOk })),
    echo_tail: (f.gap ?? 0) > STRETCH_WARN ? { verdict: "good", why: W.echoTempo(pct) }
      : clash ? { verdict: "good", why: W.echoKey(keys!) } : { verdict: "ok", why: W.echoOk(pct, f.octave) },
    fade: unknown ?? fadeVerdict(f, fade),
    afterglow: { verdict: "ok", why: W.afterglow },
  };
}

/** The one type marked «Προτείνεται»: the echo for tempos too far apart, else the first good one in the order of the
 *  outgoing tempo, then a good echo (a key clash) or lull, else the first that will do. «Απόηχος» says that nothing fits
 *  better, so it stands back for a good fade. */
export function suggestedPreset(f: PairFacts, verdicts: Verdicts): GuidedPreset {
  if ((f.gap ?? 0) > STRETCH_WARN) return "echo_tail";
  const order: GuidedPreset[] = f.outBpm < 143 ? ["bass_swap", "journey", "borrowed_drop"]
    : f.outBpm < 173 ? ["bass_swap", "borrowed_drop", "top_first", "cut_on_one"] : ["bass_swap", "cut_on_one", "top_first"];
  return [...order, "echo_tail" as const, "short_lull" as const].find(p => verdicts[p].verdict === "good")
    ?? [...order, "short_lull" as const].find(p => verdicts[p].verdict === "ok")
    ?? (verdicts.fade.verdict === "good" ? "fade" : "afterglow");
}

/** Bars into the window at which the change is heard, as the type's own curves have it; null for a type without one. */
export function swapOffsetBars(preset: GuidedPreset, bars: number): number | null {
  if (preset === "fade") return null;
  if (preset === "echo_tail") return Math.floor(bars / 2);
  if (preset === "afterglow") return bars / 2;
  return preset === "bass_swap" ? leadBars(bars) : preset === "journey" ? ringLeadBars(bars) : bars;
}

/** Where the change sits in the window on screen, on the outgoing track's clock. */
function whereText(preset: GuidedPreset, f: PairFacts, w: FlagWindow): string {
  const P = GUIDE_COPY.place;
  const offset = swapOffsetBars(preset, w.bars);
  if (offset == null) return P.fade(formatClock(w.outStartS), formatClock(timeAfterBars(f.out.grid, w.outStartS, w.bars)));
  const swapS = timeAfterBars(f.out.grid, w.outStartS, offset), at = formatClock(swapS);
  const bar = barSeconds(f.out.grid, swapS);
  const sure = !f.unknown;
  switch (preset) {
    case "journey": {
      // Where the incoming track stands at the change, and its next bass from there: a build-up's is heard as well.
      const rate = w.rateIn ?? 1, heardS = w.inStartS + (swapS - w.outStartS) * rate;
      const next = sure && f.introBars != null ? nextBassS(f.in, heardS) : null;
      return next == null ? P.swap(at, "") : P.journey(at, Math.round((next - heardS) / rate / bar));
    }
    case "top_first": return P.top(at);
    case "borrowed_drop": return P.drop(at, sure && f.lateDropS != null && Math.abs(f.lateDropS - swapS) < bar);
    case "cut_on_one": return P.cut(at);
    case "short_lull": return P.lull(at);
    case "echo_tail": return P.echo(at);
    default: {
      const n = sure && f.bassStopS != null ? Math.round((f.bassStopS - swapS) / bar) : null;
      return P.swap(at, n == null || Math.abs(n) > 32 ? "" : n === 0 ? P.atStop : n > 0 ? P.beforeStop(n) : P.afterStop(-n));
    }
  }
}

export interface GuideCard { verdict: Verdict | null; suggested: boolean; why: string; rows: { label: string; text: string }[] }

/** The card for the type in force (Auto's own choice under «Αυτόματο»). `w`: the window on screen; null facts: no pair to read. */
export function guideFor(preset: Preset, f: PairFacts | null, verdicts: Verdicts | null, suggested: GuidedPreset | null, w: FlagWindow | null): GuideCard {
  if (!f || !verdicts || !suggested) return { verdict: null, suggested: false, why: GUIDE_COPY.noPair, rows: [] };
  if (isGuided(preset)) {
    // On a key clash the verdict names the bars a pick gives; the card stands beside a window that can have others.
    const clash = preset === "bass_swap" && f.key === "clash" && verdicts[preset].verdict === "ok" && w && w.bars > 0;
    return {
      ...verdicts[preset], suggested: preset === suggested,
      ...(clash && { why: w.bars > CLASH_BARS ? GUIDE_COPY.why.swapClashLong(f.keys!, w.bars, CLASH_BARS) : GUIDE_COPY.why.swapClash(f.keys!, w.bars) }),
      rows: [
        ...(w && w.bars > 0 ? [{ label: GUIDE_COPY.where, text: whereText(preset, f, w) }] : []),
        { label: GUIDE_COPY.listen, text: GUIDE_COPY.listenFor[preset] },
        { label: GUIDE_COPY.notWhen, text: GUIDE_COPY.avoidWhen[preset] },
      ],
    };
  }
  const why = preset === "custom" ? GUIDE_COPY.custom : preset === "none" ? GUIDE_COPY.none : preset === "auto" ? GUIDE_COPY.auto : GUIDE_COPY.old;
  return { verdict: null, suggested: false, why, rows: [{ label: GUIDE_COPY.suggestion, text: `${PRESET_LABELS[suggested]}. ${verdicts[suggested].why}` }] };
}
