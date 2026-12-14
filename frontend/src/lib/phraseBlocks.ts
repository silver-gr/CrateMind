// The phrase blocks of a track, after djay Pro 6's song sections: the measured parts (lib/trackStructure.ts), each cut
// into blocks of mostly 16 bars, on the deck's own beat grid. Pure: the seek overview's block row, the facts row's
// «14/16 · Drop», the lanes' bar numbers and tags and the phrase panel's rulers all read it. No memo here: a React caller
// wraps `phraseBlocks` in a `useMemo` keyed on (structure, grid, duration); a caller outside React calls it directly.
import { beatPosition, timeAtBeat, type BeatGrid } from "./beatGrid";
import type { SectionSpan } from "./sectionSpans";
import { CHANGE_SHORT, DROP_LABEL, STRUCTURE_SURE, sectionParts, structureDuration, type StructureChangeKind, type BaseSectionKind, type SectionPart, type SectionKind, type TrackStructure } from "./trackStructure";

/** A block is two of the backend's 8-bar phrases (djay shows mostly 16). */
export const BLOCK_BARS = 16;
/** A shorter piece joins its neighbour inside the same part. */
export const MIN_BLOCK_BARS = 2;
/** A main piece with no phrase line longer than this is cut every BLOCK_BARS from its start. */
export const MAX_MAIN_PIECE = 32;
/** The count is urgent from here down. */
export const NEXT_PART_SOON_BARS = 8;

/** One displayed part or subdivision, on bar lines: bars are 0-based grid bar indexes (bar k is beat 4k; the lanes print k + 1). */
export type PhrasePart = { index: number; kind: SectionKind; name: string; short: string; startBar: number; endBar: number; start_s: number; end_s: number; bass: boolean; baseKind?: BaseSectionKind; baseName?: string; detail?: string; change?: StructureChangeKind };
/** One block of a part; `first` marks the part's first block. */
export type PhraseBlock = { index: number; part: number; kind: SectionKind; name: string; short: string; first: boolean; detail?: string; startBar: number; bars: number; start_s: number; end_s: number; bass: boolean };
/** `unsure`: the bass on/off split is weak (quality under STRUCTURE_SURE); the blocks are made and drawn faint. */
export type PhraseBlocks = { grid: BeatGrid; parts: PhrasePart[]; blocks: PhraseBlock[]; unsure: boolean };

/** A part's short name, for a narrow block. */
export const PART_SHORT: Record<SectionKind, string> = { intro: "Εισ.", buildup: "Build", main: "Κύριο", break: "Break", outro: "Κλείσ.", drop: "Drop", groove: "Groove", breakdown: "Down" };
const shortOf = (kind: SectionKind, name: string) => (name === DROP_LABEL ? DROP_LABEL : PART_SHORT[kind]);

const EPS = 1e-6;                     // in bars: a time on a bar line (up to float error) counts as on it
const SNAP_BEATS = 4;                 // a part that starts this close to a phrase line starts on the line

type Structure = Pick<TrackStructure, "quality" | "sections" | "anchors" | "phrases">;

/** A grid the blocks can stand on: stored, or an estimate the user gave a downbeat (the rule `nextPart` and the lanes' bar numbers use). */
const usable = (grid: BeatGrid | null | undefined): grid is BeatGrid => grid != null && (!grid.estimated || grid.overridden);

/** Why a track has no blocks: no measured structure (checked first), or no grid they can stand on; null otherwise. */
export function blocksMissing(structure: Structure | null | undefined, grid: BeatGrid | null | undefined): "structure" | "grid" | null {
  if (!structure || structure.sections.length === 0) return "structure";
  if (!usable(grid)) return "grid";
  return null;
}

/** Cut bars strictly inside (start, end), sorted, without repeats. */
const inside = (cuts: number[], start: number, end: number) => [...new Set(cuts.filter(k => k > start && k < end))].sort((a, b) => a - b);

/** Every `step` bars forward from `start`, or (`back`) back from `end`. */
function every(start: number, end: number, step: number, back: boolean): number[] {
  const out: number[] = [];
  if (back) for (let k = end - step; k > start; k -= step) out.push(k);
  else for (let k = start + step; k < end; k += step) out.push(k);
  return out;
}

/** The pieces [from, to) the cuts give, a piece under MIN_BLOCK_BARS joined to the piece after it (the part's first) or before it. */
function pieces(start: number, end: number, cuts: number[]): [number, number][] {
  const bounds = [start, ...cuts, end];
  const out: [number, number][] = bounds.slice(0, -1).map((k, i) => [k, bounds[i + 1]]);
  for (;;) {
    const i = out.findIndex(([a, b]) => b - a < MIN_BLOCK_BARS);
    if (i < 0 || out.length < 2) return out;
    if (i === 0) out.splice(0, 2, [out[0][0], out[1][1]]);
    else out.splice(i - 1, 2, [out[i - 1][0], out[i][1]]);
  }
}

/**
 * The track's parts and phrase blocks on the grid, or null: no structure or no section, no grid or an estimate without the
 * user's downbeat, no usable duration (`duration`, else the structure's own), or less than one bar between the first and the
 * last bar line. The parts are the sections on bar lines (a part that starts under 4 beats from a phrase line starts on
 * it; one that lands on or before the previous part, or at the end, joins the part before it). Main parts are cut at the
 * even phrase lines (16 bars from each bass entrance); a part before bass is cut every 16 bars back from its end, so its
 * last block ends on the entrance; any other part every 16 bars from its start. A one-bar piece joins its neighbour.
 */
export function phraseBlocks(structure: Structure | null | undefined, grid: BeatGrid | null | undefined, duration: number): PhraseBlocks | null {
  if (!structure || structure.sections.length === 0 || !usable(grid)) return null;
  const { sections, anchors, phrases } = structure;
  const dur = duration > 0 ? duration : structureDuration(sections);
  if (!(dur > 0)) return null;
  const pos = (t: number) => beatPosition(grid, t);
  const barOf = (t: number) => Math.round(pos(t) / 4) + 0;
  const list = grid.kind === "list";
  const firstBeat = list ? grid.times[0] : 0;
  const lastBeat = list ? grid.times[grid.times.length - 1] : dur;
  // `+ 0` turns a -0 (Math.ceil of a hair under 0) into 0.
  const k0 = Math.max(barOf(sections[0].start_s), Math.ceil(pos(0) / 4 - EPS), list ? Math.ceil(pos(firstBeat) / 4 - EPS) : -Infinity) + 0;
  const kEnd = Math.min(Math.floor(pos(dur) / 4 + EPS), list ? Math.floor(pos(lastBeat) / 4 + EPS) : Infinity) + 0;
  if (!Number.isFinite(k0) || !Number.isFinite(kEnd) || kEnd - k0 < 1) return null;

  // Parts: one per section, on its bar line, or on a phrase line under 4 beats away (the nearest).
  const kept: { section: number; startBar: number }[] = [];
  sections.forEach((s, i) => {
    let startBar = k0;
    if (i > 0) {
      const at = pos(s.start_s);
      let best: number | null = null;
      for (const line of phrases) {
        const gap = Math.abs(pos(line) - at);
        if (gap < SNAP_BEATS && (best == null || gap < Math.abs(pos(best) - at))) best = line;
      }
      startBar = barOf(best ?? s.start_s);
      if (startBar <= kept[kept.length - 1].startBar || startBar >= kEnd) return;
    }
    kept.push({ section: i, startBar });
  });
  const time = (bar: number) => timeAtBeat(grid, 4 * bar);
  // The measured sections keep their snapped starts. A sound change inside one takes its
  // own nearest bar, using its measured time even on a variable-tempo grid.
  const bySection = sections.map((): SectionPart[] => []);
  for (const part of sectionParts(sections, dur)) bySection[part.section].push(part);
  const parts: PhrasePart[] = [];
  kept.forEach(({ section, startBar }, i) => {
    const endBar = kept[i + 1]?.startBar ?? kEnd;
    for (const p of bySection[section]) {
      const bar = p.change ? barOf(p.start_s) : startBar;
      if (p.change) {
        const previous = parts[parts.length - 1];
        if (bar <= previous.startBar || bar >= endBar) continue;
        previous.endBar = bar;
        previous.end_s = time(bar);
      }
      const short = p.change && p.name === p.detail ? CHANGE_SHORT[p.change] : shortOf(p.kind, p.name);
      parts.push({ index: parts.length, kind: p.kind, name: p.name, short, bass: p.bass, baseKind: p.baseKind,
        baseName: p.baseName, startBar: bar, endBar, start_s: time(bar), end_s: time(endBar), change: p.change, detail: p.detail });
    }
  });

  // The anchor a phrase line counts from: the last at or before it, else the first.
  const anchorOf = (t: number) => anchors.reduce<number | null>((found, a) => (pos(a) <= pos(t) + EPS ? a : found), null) ?? anchors[0];
  const blocks: PhraseBlock[] = [];
  for (const part of parts) {
    const { startBar, endBar } = part;
    let cuts: number[];
    if ((part.baseKind ?? part.kind) === "main") {
      if (anchors.length === 0) cuts = every(startBar, endBar, BLOCK_BARS, false);
      else cuts = phrases.filter(t => {
        const k = barOf(t);
        if (k <= startBar || k >= endBar) return false;
        return Math.round((pos(t) - pos(anchorOf(t))) / 32) % 2 === 0;
      }).map(barOf);
      cuts = inside(cuts, startBar, endBar);
      // A piece longer than MAX_MAIN_PIECE (no phrase line in it) is cut every BLOCK_BARS from its start.
      const bounds = [startBar, ...cuts, endBar];
      cuts = inside([...cuts, ...bounds.slice(0, -1).flatMap((k, i) => (bounds[i + 1] - k > MAX_MAIN_PIECE ? every(k, bounds[i + 1], BLOCK_BARS, false) : []))], startBar, endBar);
    } else {
      const next = parts[part.index + 1];
      cuts = inside(every(startBar, endBar, BLOCK_BARS, next != null && next.bass), startBar, endBar);
    }
    pieces(startBar, endBar, cuts).forEach(([a, b], i) => blocks.push({
      index: blocks.length, part: part.index, kind: part.kind, name: part.name, short: part.short, first: i === 0, ...(part.detail ? { detail: part.detail } : {}),
      startBar: a, bars: b - a, start_s: time(a), end_s: time(b), bass: part.bass,
    }));
  }
  return { grid, parts, blocks, unsure: structure.quality < STRUCTURE_SURE };
}

/** The parts as spans for the waveforms' colours: the first from 0:00, the last to the duration, the changes on the blocks' bar lines. */
export function partSpans(pb: PhraseBlocks, duration: number): SectionSpan[] {
  const { parts } = pb;
  if (parts.length === 0) return [];
  const dur = Number.isFinite(duration) && duration > 0 ? duration : parts[parts.length - 1].end_s;
  return parts.map((p, i) => {
    const start_s = Math.max(0, Math.min(dur, i === 0 ? 0 : p.start_s));
    const end_s = Math.max(start_s, Math.min(dur, i + 1 < parts.length ? parts[i + 1].start_s : dur));
    return { start_s, end_s, kind: p.kind, name: p.name, bass: p.bass };
  });
}

/** An 11 px label's average character, and its box's padding (px). */
export const BLOCK_CHAR_PX = 6, BLOCK_PAD_PX = 6;
const fits = (text: string, px: number) => text.length * BLOCK_CHAR_PX + BLOCK_PAD_PX <= px;

/**
 * Each block's label for a row `width` px wide. A part's first block tries, against its own width, «Εισαγωγή 16»,
 * «Εισαγωγή», «Εισ. 16», «Εισ.»; then the name and the short name against the whole part, running over the fewest of its
 * blocks that hold it (`span` > 1; the blocks it covers get «» and span 0); then its bars; else «». A later block not
 * covered shows its bars when they fit. A label never crosses a part boundary.
 */
export function blockLabels(pb: PhraseBlocks, width: number, duration: number): { text: string; span: number }[] {
  const out = pb.blocks.map(() => ({ text: "", span: 1 }));
  if (!(width > 0) || !(duration > 0)) return out;
  const px = (b: PhraseBlock) => ((b.end_s - b.start_s) / duration) * width;
  for (const part of pb.parts) {
    const own = pb.blocks.filter(b => b.part === part.index);
    if (own.length === 0) continue;
    const first = own[0];
    const bars = String(first.bars);
    // Two adjacent Grooves need a way to tell them apart. Only the printed caption changes.
    const change = part.name === pb.parts[part.index - 1]?.name ? part.change : undefined;
    const name = change ? part.detail ?? part.name : part.name;
    const short = change ? CHANGE_SHORT[change] : part.short;
    const alone = [`${name} ${bars}`, name, `${short} ${bars}`, short].find(t => fits(t, px(first)));
    let covered = 1;
    if (alone != null) out[first.index] = { text: alone, span: 1 };
    else {
      const whole = own.reduce((sum, b) => sum + px(b), 0);
      const wide = [name, short].find(t => fits(t, whole));
      if (wide != null) {
        const need = wide.length * BLOCK_CHAR_PX + BLOCK_PAD_PX;
        let sum = 0;
        covered = own.findIndex(b => (sum += px(b)) >= need - EPS) + 1;
        out[first.index] = { text: wide, span: covered };
        own.slice(1, covered).forEach(b => { out[b.index] = { text: "", span: 0 }; });
      } else if (fits(bars, px(first))) out[first.index] = { text: bars, span: 1 };
    }
    for (const b of own.slice(covered)) if (fits(String(b.bars), px(b))) out[b.index] = { text: String(b.bars), span: 1 };
  }
  return out;
}

/** The 0-based bar the time is in (the same index everywhere, so a block, the facts row and the lanes never disagree). */
const barAt = (pb: PhraseBlocks, time: number) => Math.floor(beatPosition(pb.grid, time) / 4 + EPS);

/** The block a time is in: -1 before the first block, `blocks.length` past the last (and for a non-finite time). */
export function blockIndexAt(pb: PhraseBlocks, time: number): number {
  const { blocks } = pb;
  if (!Number.isFinite(time) || blocks.length === 0) return blocks.length;
  const bar = barAt(pb, time);
  if (bar < blocks[0].startBar) return -1;
  let lo = 0, hi = blocks.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const b = blocks[mid];
    if (bar < b.startBar) hi = mid - 1;
    else if (bar >= b.startBar + b.bars) lo = mid + 1;
    else return mid;
  }
  return blocks.length;
}

/** Where a time stands: before the first block (`bar` -1 is the bar just before it), in a block, or after the last. */
export type BlockSpot =
  | { at: "before"; bar: number; part: PhrasePart }
  | { at: "in"; index: number; block: PhraseBlock; bar: number; bars: number; part: PhrasePart; barsToPartEnd: number; next: PhrasePart | null }
  | { at: "after" };
export function blockSpot(pb: PhraseBlocks, time: number): BlockSpot {
  const index = blockIndexAt(pb, time);
  if (index >= pb.blocks.length) return { at: "after" };
  const bar = barAt(pb, time);
  if (index < 0) return { at: "before", bar: bar - pb.blocks[0].startBar, part: pb.parts[0] };
  const block = pb.blocks[index];
  const part = pb.parts[block.part];
  return { at: "in", index, block, bar: bar - block.startBar + 1, bars: block.bars, part, barsToPartEnd: part.endBar - bar, next: pb.parts[part.index + 1] ?? null };
}

/** The facts row's «14», «/16», «Drop»: the bar in the block and the part; amber from NEXT_PART_SOON_BARS before the part's end. */
export function spotText(spot: BlockSpot): { num: string; den: string; name: string; kind: SectionKind | null; soon: boolean } | null {
  if (spot.at === "after") return null;
  if (spot.at === "before") return { num: `−${Math.abs(spot.bar)}`, den: "", name: spot.part.name, kind: spot.part.kind, soon: false };
  return { num: String(spot.bar), den: `/${spot.bars}`, name: spot.part.name, kind: spot.part.kind, soon: spot.barsToPartEnd <= NEXT_PART_SOON_BARS };
}

/**
 * A lane's bar number at `barIndex` (0-based). «phrase»: 1 at each block's start, counting on inside it, negative before the
 * first block (−1 the bar just before), the last block counting on past its end. «continuous»: barIndex + 1, none before
 * bar 1. `part`: the part that starts on this bar (both modes).
 */
export function blockBarLabel(pb: PhraseBlocks, barIndex: number, mode: "phrase" | "continuous"): { n: number | null; part: PhrasePart | null } {
  const part = pb.parts.find(p => p.startBar === barIndex) ?? null;
  const { blocks } = pb;
  if (mode === "continuous" || blocks.length === 0) return { n: mode === "continuous" && barIndex >= 0 ? barIndex + 1 : null, part };
  if (barIndex < blocks[0].startBar) return { n: barIndex - blocks[0].startBar, part };
  let block = blocks[blocks.length - 1];
  for (const b of blocks) if (barIndex >= b.startBar && barIndex < b.startBar + b.bars) { block = b; break; }
  return { n: barIndex - block.startBar + 1, part };
}
