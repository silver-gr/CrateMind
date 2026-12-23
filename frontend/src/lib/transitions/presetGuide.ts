// The guidance beside the transition types (pure): what is measured about the pair on screen, what each type makes of it,
// which one is suggested and where the change sits. Rules and numbers: .claude/rules/transition-recipes.md; the words: copy.ts.
import { barSeconds, beatPosition, snapToBar, timeAfterBars, type BeatGrid } from "../beatGrid";
import { resolveKey, toCamelot, camelotCode, type KeySources } from "../camelot";
import { STRUCTURE_SURE, formatClock, realDrops, sectionKinds, type StructureSection, type TrackStructure } from "../trackStructure";
import { texturePair } from "../tasteProfile";
import { GUIDE_COPY, PRESET_LABELS } from "./copy";
import { leadBars, ringLeadBars } from "./curves";
import { keyClashBars, type FlagWindow } from "./flags";
import { STRETCH_WARN, tempoDeviation } from "./planner";
import { PRESET_GRID, type CellPreset } from "./presetGroups";
import { bassStopS, entrance, structureLine } from "./structurePlacement";
import type { Preset } from "./types";

/** The types with guidance: every one the picker offers but «Γενικά», in its order. */
export type GuidedPreset = "bass_swap" | "journey" | "top_first" | "borrowed_drop" | "cut_on_one" | "short_lull" | "echo_tail" | "fade" | "afterglow";
export const GUIDED = PRESET_GRID.slice(1).flat() as GuidedPreset[];
export const isGuided = (p: Preset): p is GuidedPreset => (GUIDED as Preset[]).includes(p);
/** A saved transition can hold a type the picker no longer offers. */
export const isOldType = (p: Preset): boolean => p !== "custom" && !PRESET_GRID.flat().includes(p as CellPreset);

export interface GuideLane { track: KeySources; bpm: number | null; grid: BeatGrid; duration: number; structure: Pick<TrackStructure, "sections" | "quality"> | null }
type Side = "out" | "in" | "both";
type Unknown = "missing" | "unsure" | "lines";
export interface PairFacts {
  /** Whole BPM, as the cards show them: the tempo rules read what the sentence says. */
  outBpm: number; inBpm: number;
  gap: number | null;
  key: "fits" | "texture" | "clash" | "unknown";
  /** «8A → 9A»; null when either key is missing or unsure. */
  keys: string | null;
  /** Why the structure of a side cannot be read; null when both are sure and their phrase lines are on the grid. */
  unknown: { why: Unknown; side: Side } | null;
  /** Whole incoming bars before its first bass (or the drop its build-up leads to); 0: bass from the start; null: none found. */
  introBars: number | null;
  introEnd: "bass" | "drop";
  opensWithDrop: boolean;
  bassEntryS: number | null;
  /** The outgoing track: where its bass stops for good, the whole bars after it, and its last real drop in the second half. */
  bassStopS: number | null;
  tailBars: number;
  lateDropS: number | null;
  halfS: number;
  out: GuideLane; in: GuideLane;
}
export type Verdict = "good" | "ok" | "avoid" | "unknown";
export interface Judged { verdict: Verdict; why: string }
export type Verdicts = Record<GuidedPreset, Judged>;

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

export function pairFacts(out: GuideLane, inn: GuideLane): PairFacts {
  const bpmOf = (lane: GuideLane) => lane.bpm ?? 240 / barSeconds(lane.grid);
  const outWhy = unread(out), inWhy = unread(inn);
  const [a, b] = [sureCode(out.track), sureCode(inn.track)];
  const outSections = out.structure?.sections ?? [], inSections = inn.structure?.sections ?? [];
  // The entrance the placement times itself on: past a teaser, the drop.
  const into = inn.structure ? entrance(inn.structure, inn.grid, inn.duration) : null;
  const first = into?.index ?? sectionKinds(inSections).indexOf("main");
  const entry = into?.atS ?? null;
  const lead = entry == null ? null : wholeBars(beatPosition(inn.grid, entry) - beatPosition(inn.grid, snapToBar(inn.grid, 0, "up")));
  const drops = realDrops(outSections), kinds = sectionKinds(outSections);
  const late = outSections.reduce((at, s, i) => (kinds[i] === "main" && drops[i] && s.start_s >= out.duration / 2 ? i : at), -1);
  const stop = out.structure && bassStopS(out.structure);
  const built = first > 0 && inSections.slice(0, first).some(buildsUp);
  return {
    outBpm: Math.round(bpmOf(out)), inBpm: Math.round(bpmOf(inn)), gap: tempoDeviation(bpmOf(out), bpmOf(inn)),
    key: texturePair(out.track.melody, inn.track.melody) ? "texture" : !a || !b ? "unknown" : keyClashBars(out.track, inn.track, TOGETHER) != null ? "clash" : "fits",
    keys: a && b ? `${a} → ${b}` : null,
    unknown: outWhy && outWhy === inWhy ? { why: outWhy, side: "both" } : inWhy ? { why: inWhy, side: "in" } : outWhy ? { why: outWhy, side: "out" } : null,
    introBars: first === 0 ? 0 : lead == null ? null : lead < NO_INTRO_BARS ? 0 : lead,
    introEnd: built || into?.teaser ? "drop" : "bass",
    opensWithDrop: built && realDrops(inSections)[first],
    bassEntryS: entry,
    bassStopS: stop == null ? null : structureLine(out.grid, stop),
    tailBars: stop == null ? 0 : wholeBars(beatPosition(out.grid, out.duration) - beatPosition(out.grid, structureLine(out.grid, stop))),
    lateDropS: late < 0 ? null : structureLine(out.grid, outSections[late].start_s),
    halfS: out.duration / 2,
    out, in: inn,
  };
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
  const { introBars: n, introEnd: end, keys } = f;
  /** What reads the incoming intro: nothing is said about it without a sure structure and a first bass. */
  const byIntro = (judge: (bars: number) => Judged): Judged =>
    unknown ?? (n == null ? { verdict: "unknown", why: GUIDE_COPY.unknown.noBass } : judge(n));
  return {
    bass_swap: byIntro(bars => bars === 0 ? { verdict: "avoid", why: W.bassFirst }
      : bars >= 8 ? { verdict: "good", why: W.swapGood(bars, end) }
        : bars >= 4 ? { verdict: "ok", why: W.swapOk(bars, end) } : { verdict: "avoid", why: W.swapAvoid(bars) }),
    journey: byIntro(bars => bars === 0 ? { verdict: "avoid", why: W.journeyBass }
      : bars < 9 ? { verdict: "avoid", why: W.journeyShort(bars) }
        : f.tailBars < 4 ? { verdict: "avoid", why: W.journeyTail(f.tailBars) }
          : bars >= 16 ? { verdict: "good", why: W.journeyGood(bars, end, f.tailBars) } : { verdict: "ok", why: W.journeyOk(bars, end) }),
    top_first: f.key === "clash" ? { verdict: "avoid", why: W.topClash(keys!) }
      : byIntro(bars => bars === 0 ? { verdict: "ok", why: W.topBass }
        : bars < 4 ? { verdict: "avoid", why: W.swapAvoid(bars) }
          : bars < 16 ? { verdict: "ok", why: W.topShort(bars, end) }
            : f.key === "unknown" ? { verdict: "ok", why: W.topKey }
              : { verdict: "good", why: f.key === "texture" ? W.topTexture(bars, end) : W.topGood(bars, end, keys!) }),
    borrowed_drop: unknown ?? (f.lateDropS != null ? { verdict: "good", why: W.dropGood(formatClock(f.lateDropS)) } : { verdict: "avoid", why: W.dropAvoid(formatClock(f.halfS)) }),
    cut_on_one: f.outBpm < 143 ? { verdict: "avoid", why: W.cutAvoid(f.outBpm) }
      : unknown ?? (f.outBpm >= 145 ? { verdict: "good", why: W.cutGood(f.outBpm) } : { verdict: "ok", why: W.cutOk(f.outBpm) }),
    short_lull: unknown ?? (f.opensWithDrop && f.bassEntryS != null ? { verdict: "good", why: W.lullGood(formatClock(f.bassEntryS)) } : { verdict: "ok", why: W.lullOk }),
    echo_tail: (f.gap ?? 0) > STRETCH_WARN ? { verdict: "good", why: W.echoTempo(pct) }
      : f.key === "clash" ? { verdict: "good", why: W.echoKey(keys!) } : { verdict: "ok", why: W.echoOk(pct) },
    fade: unknown ?? fadeVerdict(f, fade),
    afterglow: { verdict: "ok", why: W.afterglow },
  };
}

/** The one type marked «Προτείνεται»: the echo for tempos too far apart, else the first good one in the order of the
 *  outgoing tempo, else the first that will do. */
export function suggestedPreset(f: PairFacts, verdicts: Verdicts): GuidedPreset {
  if ((f.gap ?? 0) > STRETCH_WARN) return "echo_tail";
  const order: GuidedPreset[] = f.outBpm < 143 ? ["bass_swap", "journey", "borrowed_drop"]
    : f.outBpm < 173 ? ["bass_swap", "borrowed_drop", "top_first", "cut_on_one"] : ["bass_swap", "cut_on_one", "top_first"];
  return order.find(p => verdicts[p].verdict === "good")
    ?? [...order, "short_lull" as const, "afterglow" as const].find(p => verdicts[p].verdict === "ok")!;
}

/** Bars into the window at which the change is heard, as the type's own curves have it; null for a type without one. */
export function swapOffsetBars(preset: GuidedPreset, bars: number): number | null {
  if (preset === "fade") return null;
  if (preset === "echo_tail" || preset === "afterglow") return bars / 2;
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
      const gap = sure && f.bassEntryS != null ? Math.round((w.outStartS + (f.bassEntryS - w.inStartS) / (w.rateIn ?? 1) - swapS) / bar) : null;
      return gap == null ? P.swap(at, "") : P.journey(at, gap);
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
    return {
      ...verdicts[preset], suggested: preset === suggested,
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
