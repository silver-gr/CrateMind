import { barLineUncertain, type BeatGrid, type GridBeat } from "../beatGrid";
import {
  LANE_LINE_PX, SECTION_STRIP_ALPHA, SECTION_STRIP_UNSURE_ALPHA,
  laneBarLabel, laneLabelSpan, selectLaneLabels, type LaneBarLabel,
} from "../deckScroll";
import { partSpans, phraseBlocks, type PhraseBlocks } from "../phraseBlocks";
import { sectionSpans, type SectionSpan } from "../sectionSpans";
import { STRUCTURE_SURE, type SectionKind, type TrackStructure } from "../trackStructure";
import { audioToX, editorLabelEvery, LABEL_ROW, sourceToAudio, type LaneMap, type ViewGeometry } from "./dualWaveform";

export interface LaneParts {
  blocks: PhraseBlocks | null;
  spans: SectionSpan[];
  unsure: boolean;
}

export function laneParts(structure: TrackStructure | null, grid: BeatGrid | null, duration: number): LaneParts | null {
  if (!structure) return null;
  const blocks = phraseBlocks(structure, grid, duration);
  return {
    blocks,
    spans: blocks ? partSpans(blocks, duration) : sectionSpans(structure.sections, duration),
    unsure: structure.quality < STRUCTURE_SURE,
  };
}

/** The editor's own label rows and tints (D2 of the redesign); the decks' `laneLabelGeometry` and `laneLabelStyle` stay theirs. */
export const EDITOR_TINT_ALPHA = 0.07;
export const EDITOR_TINT_UNSURE_ALPHA = 0.035;
export const EDITOR_TAG_ALPHA = 0.16;
export const EDITOR_TAG_UNSURE_ALPHA = 0.08;

/** A grid whose bar numbers may be a beat off: an unsure bar line, or an estimate the user has not corrected. It drives
 *  the rail's «Αβέβαιο beatgrid» chip and the lane's unsure look alike. */
export function laneUnsure(grid: BeatGrid): boolean {
  return barLineUncertain(grid) || (grid.estimated && !grid.overridden);
}

/**
 * Device pixels in a lane bitmap of `height`, which holds the lane and its label row: the outgoing lane ("top") has its
 * row above it, the incoming lane ("bottom") below it. Tints fill the lane, never the row; the part line sits on the
 * lane's outer edge; the labels are centred in the row.
 */
export function editorLaneGeometry(edge: "top" | "bottom", height: number, dpr: number) {
  const row = Math.round(LABEL_ROW * dpr);
  const laneTop = edge === "top" ? row : 0;
  const laneHeight = Math.max(0, height - row);
  const line = (cssHeight: number) => {
    const lineHeight = Math.max(1, Math.round(cssHeight * dpr));
    return { top: edge === "top" ? laneTop : laneTop + laneHeight - lineHeight, height: lineHeight };
  };
  return {
    laneTop, laneHeight,
    bassLine: line(LANE_LINE_PX),
    softLine: line(1),
    labelCenter: edge === "top" ? row / 2 : laneHeight + row / 2,
    tintTop: laneTop,
    tintHeight: laneHeight,
  };
}

/** The rows' type: numbers in JetBrains Mono 11 px in `--cm-faint` with no halo; tags 16 px tall in the interface face at
 *  11 px, the part's colour on a 16 % fill of it, no border, radius 4. Device pixels. */
export function editorLaneStyle(dpr: number) {
  return {
    numberFont: `400 ${11 * dpr}px "JetBrains Mono Variable", ui-monospace, monospace`,
    tagFont: `500 ${11 * dpr}px "IBM Plex Sans Variable", ui-sans-serif, system-ui, sans-serif`,
    numberInk: "--cm-faint",
    tagHeight: 16 * dpr,
    tagRadius: 4 * dpr,
    // `laneLabelSpan` gives a tag 5 px each side of its text (the decks' padding and border).
    tagTextInset: 5 * dpr,
  };
}

/** Layout pixels from the left of the stage. */
export interface LaneLabelExclusions {
  statusRight: number | null;
  cornerLeft: number | null;
}

interface PartRect { x: number; y: number; width: number; height: number; kind: SectionKind; alpha: number }
type PartLabel = ReturnType<typeof laneLabelSpan> & { label: LaneBarLabel; part: boolean };

/** Which tag stays when two part tags collide: where the bass returns first, then where it builds or leaves. */
const TAG_RANK: Record<SectionKind, number> = { drop: 0, buildup: 1, breakdown: 2, break: 2, groove: 3, main: 3, intro: 4, outro: 4 };

/**
 * The decks keep colliding tags from left to right, which is right at their zoom. With a whole track on screen an 8-bar
 * break is narrower than its own tag and would hide the drop after it, so here the tag that matters more for a mix
 * wins. Labels without a tag pass through for `selectLaneLabels` to place around the kept tags.
 */
function keepLeadingTags(labels: readonly PartLabel[], dpr: number): PartLabel[] {
  const gap = 4 * dpr;
  const kept: PartLabel[] = [];
  const tags = labels.filter(l => l.label.tag).sort((a, b) => TAG_RANK[a.label.tag!.kind] - TAG_RANK[b.label.tag!.kind] || a.left - b.left);
  for (const tag of tags) {
    if (!kept.some(other => tag.left < other.right + gap && tag.right + gap > other.left)) kept.push(tag);
  }
  return [...kept, ...labels.filter(l => !l.label.tag)];
}

/** Device-pixel geometry in a lane bitmap of `height` (the lane and its label row, `editorLaneGeometry`). Measure text in
 *  the same fonts and units that the painter will use (a bar number, or a part tag). */
export function lanePartRects(parts: LaneParts | null | undefined, options: {
  grid: BeatGrid | null; duration: number; beats: readonly GridBeat[]; barPx: number;
  map: LaneMap; g: ViewGeometry; height: number; dpr: number; edge: "top" | "bottom";
  mode: "phrase" | "continuous"; exclusions: LaneLabelExclusions; measureText: (text: string, kind: "number" | "tag") => number;
}) {
  const { grid, duration, beats, barPx, map, g, height, dpr, edge, mode, exclusions, measureText } = options;
  const W = Math.max(1, Math.round(g.width * dpr));
  const geometry = editorLaneGeometry(edge, height, dpr);
  const column = (time: number) => Math.round(audioToX(g, sourceToAudio(map, time)) * dpr);
  const unsure = parts?.unsure ?? false;
  const tints: PartRect[] = [], lines: PartRect[] = [];
  for (const span of parts?.spans ?? []) {
    const x = Math.max(0, column(span.start_s));
    const width = Math.min(W, column(span.end_s)) - x;
    if (!(width > 0)) continue;
    const line = span.bass ? geometry.bassLine : geometry.softLine;
    tints.push({ x, width, y: geometry.tintTop, height: geometry.tintHeight, kind: span.kind, alpha: unsure ? EDITOR_TINT_UNSURE_ALPHA : EDITOR_TINT_ALPHA });
    lines.push({ x, width, y: line.top, height: line.height, kind: span.kind, alpha: unsure ? SECTION_STRIP_UNSURE_ALPHA : SECTION_STRIP_ALPHA });
  }

  const candidates: PartLabel[] = [];
  if (grid) {
    const pb = parts?.blocks ?? null;
    const every = editorLabelEvery(barPx);
    // At far zoom the measured 8-bar lines still draw without adding numbers to the row.
    const trusted = parts != null && (!grid.estimated || grid.overridden) && barPx * 8 >= 34;
    const blockOnes = mode === "phrase" && pb != null && barPx * 8 < 34;
    const minLeft = 4 * dpr;
    const maxRight = Math.min(W - minLeft, (exclusions.cornerLeft ?? g.width) * dpr);
    for (const beat of beats) {
      if (!beat.downbeat || beat.time < 0 || beat.time > duration) continue;
      // No «?» after a number: the rail's «Αβέβαιο beatgrid» chip says it once for the lane.
      let label = laneBarLabel(beat, { grid, pb, mode, every, trusted, guess: "", tags: pb != null });
      if (!label) continue;
      // Counted per phrase block at far zoom, every number left is a block's «1»: the row keeps the part tags alone.
      if (blockOnes) {
        if (!label.tag) continue;
        label = { text: "", tag: label.tag };
      }
      const span = laneLabelSpan(column(beat.time), label.text ? measureText(label.text, "number") : 0, label.tag ? measureText(label.tag.text, "tag") : null, dpr);
      if (span.left < minLeft || span.right > maxRight) continue;
      candidates.push({ ...span, label, part: label.tag != null });
    }
  }
  const statusRight = exclusions.statusRight == null ? null : exclusions.statusRight * dpr;
  return {
    tints, lines, labels: selectLaneLabels(keepLeadingTags(candidates, dpr), dpr, statusRight), labelCenter: geometry.labelCenter,
    tagAlpha: unsure ? EDITOR_TAG_UNSURE_ALPHA : EDITOR_TAG_ALPHA,
    tagInkAlpha: unsure ? 0.72 : 1,
  };
}
