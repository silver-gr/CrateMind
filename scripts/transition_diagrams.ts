// Draws the transition types for docs/TRANSITIONS.md: `bun scripts/transition_diagrams.ts` writes docs/images/transitions/*.svg.
// The levels come from the player's own curves (`curvesAt`) at the length a pick gives, so frontend/tests/firstSteps.test.tsx
// fails when a type changes and its picture was not drawn again. What the tracks themselves play around the change is a
// model (`CONTENT`): the drawings are schematic.
import { mkdirSync, writeFileSync } from "node:fs";
import { curvesAt } from "../frontend/src/lib/transitions/curves";
import { applyPreset } from "../frontend/src/lib/transitions/presets";
import { GUIDED, swapOffsetBars, type GuidedPreset } from "../frontend/src/lib/transitions/presetGuide";
import type { TransitionParams } from "../frontend/src/lib/transitions/types";

const NONE: TransitionParams = { preset: "custom", bars: 0, volume_curve: "smooth", eq_curve: "none", filter_curve: "none", loop_beats: null, out_anchor_s: null, in_anchor_s: null, tempo_match: true };
/** The tempo the lengths are drawn for: «Αλλαγή μπάσου» takes its longest window, 48 bars. */
const BPM = 138;

type Bands = { hi: number; mid: number; lo: number };
const FULL: Bands = { hi: 1, mid: 1, lo: 1 }, SILENT: Bands = { hi: 0, mid: 0, lo: 0 };
/** What a track plays by itself at `u` of the window, where the type is about it: the build-up that leads to the borrowed
 *  drop, and the intro of «Ταξίδι», whose bass comes after the breath. */
const CONTENT: Partial<Record<GuidedPreset, { out?: (u: number) => Bands; in?: (u: number) => Bands }>> = {
  borrowed_drop: { out: u => ({ hi: 0.5 + 0.5 * u, mid: 0.4 + 0.6 * u, lo: 0.1 + 0.4 * u }) },
  journey: { in: () => ({ hi: 1, mid: 1, lo: 0 }) },
};

const W = 720, H = 158, LEFT = 40, RIGHT = 706, TOP = 14, ROW = 52, GAP = 10;
const BAND = { hi: { at: 5, h: 8, ink: 0.4 }, mid: { at: 19, h: 14, ink: 0.65 }, lo: { at: 40, h: 22, ink: 1 } } as const;
const A = "#62d47c", B = "#ff9d42", LINE = "#f2c94c", FAINT = "#8b9696";
const r = (n: number) => Math.round(n * 10) / 10;
/** A knob at −1 is −26 dB, which is drawn as nothing. */
const level = (knob: number) => Math.max(0, (10 ** ((26 * Math.min(0, knob)) / 20) - 0.05) / 0.95);

export function diagram(preset: GuidedPreset): string {
  const p = applyPreset(preset, NONE, BPM), { bars } = p, beat = 1 / (4 * bars);
  const side = bars / 4, x = (bar: number) => LEFT + ((bar + side) / (bars + 2 * side)) * (RIGHT - LEFT);
  const heard = (track: "out" | "in", bar: number): Bands => {
    if (bar < 0) return track === "out" ? FULL : SILENT;
    if (bar >= bars) return track === "in" ? FULL : SILENT;
    const u = bar / bars, c = curvesAt(p, u, beat, bars), own = CONTENT[preset]?.[track]?.(u) ?? FULL;
    const filter = c.filter[track], volume = c.volume[track];
    return {
      hi: own.hi * volume * level(c.eq[track].hi) * (1 - Math.max(0, -filter)),
      mid: own.mid * volume * level(c.eq[track].mid) * (1 - Math.abs(filter) / 2),
      lo: own.lo * volume * level(c.eq[track].lo) * (1 - Math.min(1, Math.max(0, 2 * filter))),
    };
  };
  // Every pixel, less the points that change nothing: a jump keeps the point before it, so it stays upright.
  const steps = Array.from({ length: RIGHT - LEFT + 1 }, (_, i) => -side + (i / (RIGHT - LEFT)) * (bars + 2 * side));
  const strip = (track: "out" | "in", band: keyof typeof BAND, top: number, ink: string) => {
    const { at, h, ink: opacity } = BAND[band], y = top + at;
    const points = steps.map(bar => [r(x(bar)), r((h / 2) * heard(track, bar)[band])] as const);
    const kept = points.filter((q, i) => i === 0 || i === points.length - 1 || q[1] !== points[i - 1][1] || q[1] !== points[i + 1][1]);
    if (kept.every(q => q[1] === 0)) return "";
    const upper = kept.map(q => `${q[0]} ${r(y - q[1])}`), lower = kept.toReversed().map(q => `${q[0]} ${r(y + q[1])}`);
    return `<path fill="${ink}" fill-opacity="${opacity}" d="M${upper.join("L")}L${lower.join("L")}Z"/>`;
  };
  const rowA = TOP, rowB = TOP + ROW + GAP, end = rowB + ROW, from = r(x(0)), to = r(x(bars));
  const change = swapOffsetBars(preset, bars), at = change == null ? null : r(x(change));
  const label = (a: number, b: number, n: number) => `<text x="${r((a + b) / 2)}" y="${end + 22}" text-anchor="middle" fill="#d9e0df">${n} ${n === 1 ? "bar" : "bars"}</text>`;
  const spans = at == null || change === bars ? label(from, to, bars) : label(from, at, change!) + label(at, to, bars - change!);
  // The echo's own repeats, one per beat and quieter each time, over the second half of the window.
  const echo = preset !== "echo_tail" ? "" : Array.from({ length: 4 * (bars - change!) }, (_, i) => {
    const g = 0.82 ** (i + 1), h = r(40 * g), w = r((x(1) - x(0)) / 8);
    return `<rect x="${r(x(change! + i / 4))}" y="${r(rowA + 26 - h / 2)}" width="${w}" height="${h}" fill="${A}" fill-opacity="${r(0.7 * g)}"/>`;
  }).join("");
  const ticks = Array.from({ length: bars + 1 }, (_, i) => (bars > 16 && i % 4 ? "" : `M${r(x(i))} ${end + 4}v${i % 8 ? 3 : 6}`)).join("");
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="ui-monospace, Menlo, Consolas, monospace" font-size="12">`,
    `<rect x="0.5" y="0.5" width="${W - 1}" height="${H - 1}" rx="10" fill="#141a1a" stroke="#2c3636"/>`,
    `<rect x="${from}" y="${rowA - 4}" width="${r(to - from)}" height="${end - rowA + 8}" fill="#ffffff" fill-opacity="0.05"/>`,
    `<text x="20" y="${rowA + 30}" text-anchor="middle" font-size="14" font-weight="700" fill="${A}">A</text><text x="20" y="${rowB + 30}" text-anchor="middle" font-size="14" font-weight="700" fill="${B}">B</text>`,
    ...(["hi", "mid", "lo"] as const).map(band => strip("out", band, rowA, A)), echo,
    ...(["hi", "mid", "lo"] as const).map(band => strip("in", band, rowB, B)),
    // The brackets of the editor: where B enters and where A has gone.
    `<path fill="none" stroke="#ffffff" stroke-width="2" d="M${from + 6} ${rowB}h-6v${ROW}h6M${to - 6} ${rowA}h6v${ROW}h-6"/>`,
    at == null ? "" : `<path stroke="${LINE}" stroke-width="2" d="M${at} ${rowA - 6}V${end + 6}"/>`,
    `<path stroke="${FAINT}" d="${ticks}"/>`,
    spans,
    "</svg>",
  ].filter(Boolean).join("\n") + "\n";
}

/** «Αλλαγή μπάσου» → `bass-swap.svg`. */
export const diagramFile = (preset: GuidedPreset) => `${preset.replaceAll("_", "-")}.svg`;

if (import.meta.main) {
  const folder = new URL("../docs/images/transitions/", import.meta.url).pathname;
  mkdirSync(folder, { recursive: true });
  for (const preset of GUIDED) writeFileSync(folder + diagramFile(preset), diagram(preset));
  console.log(GUIDED.map(diagramFile).join(" "));
}
