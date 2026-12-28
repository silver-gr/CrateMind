import { describe, expect, test } from "bun:test";
import { readFileSync, statSync } from "node:fs";
import { dirname, extname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { renderToString } from "react-dom/server";
import { PartStripView, type PartStripProps, type StripBracket } from "../src/components/structure/PartStrip";
import { timeAfterBars, type BeatGrid } from "../src/lib/beatGrid";
import { chipEdges, chipIndexAt, chipLabels, chipTitle, partChips, snapEdge, stepEdge, type PartChip } from "../src/lib/partStrip";
import { blockLabels, phraseBlocks } from "../src/lib/phraseBlocks";
import { sectionSpans } from "../src/lib/sectionSpans";
import type { TrackStructure } from "../src/lib/trackStructure";
import { PAIR_COPY, bracketEdges, bracketWindow } from "../src/lib/transitions/brackets";
import { snapWindow } from "../src/lib/transitions/dualWaveform";

const grid: BeatGrid = { kind: "straight", anchor: 0, period: 0.5, estimated: false, overridden: false, source: "cratemind" };
const duration = 224;
const structure: Pick<TrackStructure, "quality" | "sections" | "anchors" | "phrases"> = {
  quality: 0.8,
  sections: [
    { start_s: 0, beats: 64, bass: false, level: 0.2 },
    { start_s: 32, beats: 192, bass: true, level: 0.8, role: "groove",
      changes: [{ start_s: 64, offset_beats: 64, kind: "pattern", role: "groove" }] },
    { start_s: 128, beats: 64, bass: false, level: 0.4 },
    { start_s: 160, beats: 64, bass: true, level: 0.9 },
    { start_s: 192, beats: 64, bass: false, level: 0.1 },
  ],
  anchors: [],
  phrases: [],
};
const chips = partChips(structure, grid, duration);

describe("part chips", () => {
  test("keep the blocks' bar counts and extend the outer chips to the track boundaries", () => {
    const shifted = { ...grid, anchor: 0.4 };
    const unsure = { ...structure, quality: 0.79 };
    const pb = phraseBlocks(unsure, shifted, duration)!;
    const actual = partChips(unsure, shifted, duration);
    expect(pb.blocks[0].start_s).toBe(0.4);
    expect(pb.blocks.at(-1)!.end_s).toBeLessThan(duration);
    expect(actual[0].start_s).toBe(0);
    expect(actual.at(-1)!.end_s).toBe(duration);
    expect(actual.map(chip => chip.bars)).toEqual(pb.blocks.map(block => block.bars));
    expect(actual.slice(1).map(chip => chip.start_s)).toEqual(pb.blocks.slice(1).map(block => block.start_s));
    expect(actual.every(chip => chip.unsure)).toBe(true);
    expect(chips.every(chip => !chip.unsure)).toBe(true);
    expect(chips.map(chip => chip.name)).toEqual(["Εισαγωγή", "Groove", "Αλλαγή μοτίβου", "", "Break", "Drop", "Κλείσιμο"]);
    expect(chips.slice(1, 4).map(chip => [chip.part, chip.short, chip.kind])).toEqual([
      ["Groove", "Groove", "groove"], ["Groove", "Μοτίβο", "groove"], ["Groove", "Μοτίβο", "groove"],
    ]);
  });

  test("an estimated grid without downbeat gives measured sections with no bar count", () => {
    const [intro, groove, pause, drop, outro] = structure.sections;
    const measured = { ...structure, sections: [
      intro, { ...groove, changes: [{ ...groove.changes![0], role: undefined }] }, pause, drop, { ...outro, start_s: 192.4 },
    ] };
    const estimate: BeatGrid = { ...grid, estimated: true };
    const spans = sectionSpans(measured.sections, duration);
    const fallback = partChips(measured, estimate, duration);
    expect(fallback.map(({ start_s, end_s, kind, name }) => ({ start_s, end_s, kind, name })))
      .toEqual(spans.map(({ bass: _bass, ...span }) => span));
    expect(fallback.every(chip => chip.bars === 0)).toBe(true);
    expect(fallback.find(chip => chip.name === "Αλλαγή μοτίβου")?.short).toBe("Μοτίβο");
    expect(partChips(measured, null, duration)).toEqual(fallback);
    expect(partChips(measured, { ...estimate, overridden: true }, duration).every(chip => chip.bars > 0)).toBe(true);
  });

  test("null, undefined and empty structure give an empty strip", () => {
    expect(partChips(null, grid, duration)).toEqual([]);
    expect(partChips(undefined, grid, duration)).toEqual([]);
    expect(partChips({ ...structure, sections: [] }, grid, duration)).toEqual([]);
  });

  test.each([900, 400, 150])("deck labels agree at %i px, including a same-name subdivision", width => {
    const pb = phraseBlocks(structure, grid, duration)!;
    expect(chipLabels(chips, width, duration)).toEqual(blockLabels(pb, width, duration));
  });

  test("a spanning caption covers only its own part, and zero bars are omitted", () => {
    expect(chipLabels(chips, 150, duration).slice(2, 4)).toEqual([{ text: "Μοτίβο", span: 2 }, { text: "", span: 0 }]);
    const noBars = [{ ...chips[5], bars: 0 }, { ...chips[6], bars: 0, name: "" }];
    expect(chipLabels(noBars, 900, duration)).toEqual([{ text: "Drop", span: 1 }, { text: "", span: 1 }]);
    expect(chipLabels(noBars, 0, duration)).toEqual([{ text: "", span: 1 }, { text: "", span: 1 }]);
  });

  test("titles use the part on both first and later chips, with or without a bar count", () => {
    const chip = { ...chips[2], start_s: 192.9 };
    expect(chipTitle(chip)).toBe("Groove · 16 bars · 3:12");
    expect(chipTitle({ ...chip, name: "" })).toBe("Groove · 16 bars · 3:12");
    expect(chipTitle({ ...chip, bars: 0 })).toBe("Groove · 3:12");
    expect(chipTitle({ ...chip, bars: 0, name: "" })).toBe("Groove · 3:12");
    expect(chipTitle({ ...chip, bars: 1, part: "", unsure: true })).toBe("Μοτίβο · 1 bar · 3:12 · η δομή δεν είναι σίγουρη");
  });

  test("boundaries are unique and track intervals are half-open", () => {
    expect(chipEdges(chips)).toEqual([0, 32, 64, 96, 128, 160, 192, 224]);
    expect(chipEdges([])).toEqual([]);
    expect(chipIndexAt(chips, -1)).toBe(-1);
    expect(chipIndexAt(chips, 0)).toBe(0);
    expect(chipIndexAt(chips, 32)).toBe(1);
    expect(chipIndexAt(chips, 223.99)).toBe(6);
    expect(chipIndexAt(chips, duration)).toBe(-1);
  });

  test("snaps to the nearest edge and moves to the next edge in the given direction", () => {
    const edges = [0, 5, 15];
    expect([snapEdge(edges, -1), snapEdge(edges, 8), snapEdge(edges, 10), snapEdge(edges, 25)]).toEqual([0, 5, 5, 15]);
    expect(snapEdge([], 8)).toBe(8);
    expect([stepEdge(edges, 5, 1), stepEdge(edges, 5, -1), stepEdge(edges, 8, 1), stepEdge(edges, 8, -1)]).toEqual([15, 0, 15, 5]);
    expect([stepEdge(edges, 0, -1), stepEdge(edges, 15, 1), stepEdge([], 8, 1)]).toEqual([0, 15, 8]);
  });
});

describe("bracket windows", () => {
  const w = { outStartS: 64, bars: 8, inStartS: 32 };
  const out = { grid, duration, rate: 1 };
  const inn = out;

  test("the end sets the outgoing start one window length earlier, and the start sets the incoming entry", () => {
    expect(bracketWindow("end", 128, w, grid)).toEqual({ outStartS: 112, bars: 8, inStartS: 32 });
    expect(bracketWindow("start", 128, w, grid)).toEqual({ outStartS: 64, bars: 8, inStartS: 128 });
    expect(w).toEqual({ outStartS: 64, bars: 8, inStartS: 32 });
  });

  test("a straight grid offers only ends and entries with room for the original length", () => {
    expect(bracketEdges("end", chips, w, out, inn)).toEqual([32, 64, 96, 128, 160, 192, 224]);
    expect(bracketEdges("start", chips, w, out, inn)).toEqual([0, 32, 64, 96, 128, 160, 192]);
  });

  test("a variable grid drops an end that would pull the incoming entry earlier", () => {
    const times = Array.from({ length: 257 }, (_, i) => i < 64 ? i * 0.5 : 32 + (i - 64) * 0.75);
    const list: BeatGrid = { kind: "list", times, downIndex: 0, estimated: false, overridden: false, source: "cratemind" };
    const measured = { ...structure, sections: [{ start_s: 0, beats: 256, bass: true, level: 0.8 }] };
    const variableChips = partChips(measured, list, 176);
    const variableOut = { grid: list, duration: 176, rate: 1 };
    const shortIn = { ...inn, duration: 50 };
    expect(chipEdges(variableChips)).toEqual([0, 32, 80, 128, 176]);
    const next = snapWindow(bracketWindow("end", 80, w, list), variableOut, shortIn, "bar");
    expect(next.bars).toBe(w.bars);
    expect(timeAfterBars(list, next.outStartS, next.bars)).toBe(80);
    expect(next.inStartS).toBe(26);
    expect(bracketEdges("end", variableChips, w, variableOut, shortIn)).toEqual([32]);
  });

  test("incoming rate 0.94 leaves room at an edge that fails at rate 1", () => {
    const shortIn = { ...inn, duration: 111.1 };
    expect(bracketEdges("start", chips, w, out, shortIn)).toEqual([0, 32, 64]);
    expect(bracketEdges("start", chips, w, out, { ...shortIn, rate: 0.94 })).toEqual([0, 32, 64, 96]);
  });

  test("an exhausted lane, off-grid sections and the outgoing time limit rule out edges", () => {
    expect(bracketEdges("end", chips, w, out, { ...inn, duration: 40 })).toEqual([]);
    expect(bracketEdges("start", chips, { ...w, bars: 1 }, out, { ...inn, duration: 1 })).toEqual([]);
    expect(bracketEdges("start", partChips(structure, null, duration), w, out, inn)).toEqual([]);
    expect(bracketEdges("end", [{ ...chips[0], bars: 0 }, ...chips.slice(1)], w, out, inn)).toEqual([]);
    expect(bracketEdges("end", chips, w, out, inn, 80)).toEqual([96, 128, 160, 192, 224]);
    expect(bracketEdges("start", chips, w, out, inn, 65)).toEqual([]);
  });
});

const render = (props: Partial<PartStripProps & { width: number }> = {}) =>
  renderToString(<PartStripView chips={chips} duration={duration} width={900} label={PAIR_COPY.outParts} {...props} />);
const bracket: StripBracket = { kind: "end", atS: 32, edges: [32, 64, 96, 128], label: PAIR_COPY.outEnd };

describe("PartStripView", () => {
  test("time sets each chip's percentage width, with no side padding or root stacking style", () => {
    const html = render({ chips: [{ ...chips[0], end_s: 4 }, { ...chips[1], start_s: 4, end_s: 16 }], duration: 16 });
    const root = html.match(/^<div[^>]*>/)![0];
    expect(root).toContain(`role="group" aria-label="${PAIR_COPY.outParts}"`);
    expect(root).toContain('class="relative h-full"');
    expect(html).toMatch(/data-part-chip="intro"[^>]*left:0%;width:25%/);
    expect(html).toMatch(/data-part-chip="groove"[^>]*left:25%;width:75%/);
    expect(html).toContain("var(--part)_20%");
    expect(html).not.toContain("<button");
    expect(html.match(/<div[^>]*data-part-chip[^>]*aria-hidden="true"/g)).toHaveLength(2);
  });

  test("one playing chip follows the clock even when the position line is hidden", () => {
    const playing = render({ positionS: 68 });
    expect(playing.match(/data-playing/g)).toHaveLength(1);
    expect(playing).toMatch(/data-part-chip="groove" data-playing="" aria-current="true"/);
    expect(playing).toContain("var(--part)_35%");
    expect(playing).toMatch(/data-strip-position[^>]*w-0\.5/);
    const noLine = render({ positionS: 68, positionLine: false });
    expect(noLine.match(/data-playing/g)).toHaveLength(1);
    expect(noLine).not.toContain("data-strip-position");
    expect(render({ positionS: null })).not.toMatch(/data-playing|data-strip-position/);
    expect(render()).not.toMatch(/data-playing|data-strip-position/);
  });

  test("empty chips and unusable durations keep the host height without any marks", () => {
    for (const html of [render({ chips: [], positionS: 0, brackets: [bracket] }), render({ duration: 0, positionS: 0, brackets: [bracket] })]) {
      expect(html).toContain('class="relative h-full"');
      expect(html).not.toMatch(/data-part-chip|data-strip-position|data-strip-bracket/);
    }
  });

  test("pickable chips have the same title and accessible label, outside the tab order", () => {
    const buttons = render({ onPick: () => {} }).match(/<button[^>]*>/g)!;
    expect(buttons).toHaveLength(chips.length);
    for (const [i, button] of buttons.entries()) {
      expect(button).toContain('type="button" tabindex="-1"');
      expect(button).toContain(`title="${chipTitle(chips[i])}" aria-label="${chipTitle(chips[i])}"`);
      expect(button).toContain("focus-visible:outline-2");
    }
  });

  test("spanning captions are overlays, with dense edge styling and per-chip uncertainty", () => {
    const html = render({ chips: chips.map(chip => ({ ...chip, unsure: true })), width: 150, dense: true, edge: "bottom", brackets: [bracket] });
    expect(html).toMatch(/data-strip-label[^>]*pointer-events-none[^>]*opacity-45[^>]*>Μοτίβο<\/span>/);
    expect(html).toMatch(/data-part-chip[^>]*rounded-\[3px\][^>]*border-r[^>]*rounded-b-none[^>]*opacity-45/);
    expect(html).toContain("w-[5px]");
  });

  test("the soft look: separate rounded blocks with captions at the left, on whole pixels, and a run of chips as one block", () => {
    const html = render({ soft: true, width: 200, brackets: [bracket] });
    const labels = chipLabels(chips, 200, duration, 7, 14);
    const drawn = labels.filter(label => label.span > 0).length;
    expect(html.match(/data-part-chip/g)).toHaveLength(drawn);
    expect(drawn).toBeLessThan(chips.length);
    expect(html).not.toContain("data-strip-label");
    expect(html).toMatch(/left:round\(0%, 1px\);width:max\(1px, calc\(round\([\d.]+%, 1px\) - round\(0%, 1px\) - 2px\)\)/);
    // The last block has no neighbour to keep a gap from.
    expect(html).toContain("- 0px))");
    expect(html).toMatch(/data-part-chip[^>]*rounded-md[^>]*pl-1\.5/);
    // Its brackets are in ink and as tall as the tray; the decks' and the mix view's strips keep the cyan ones.
    expect(html).toContain("-inset-y-1 border-cm-text -translate-x-full");
    expect(render({ width: 150, brackets: [bracket] })).toContain("inset-y-0 border-cm-cyan -translate-x-full");
  });

  test("movable brackets are sliders and announce the chip on the correct side of the edge", () => {
    const html = render({ brackets: [bracket, { ...bracket, kind: "start", label: PAIR_COPY.inStart }] });
    expect(html.match(/role="slider"/g)).toHaveLength(2);
    expect(html).toContain(`aria-label="${PAIR_COPY.outEnd}" aria-valuemin="32" aria-valuemax="128" aria-valuenow="32" aria-valuetext="Εισαγωγή 16 · 0:32"`);
    expect(html).toContain(`aria-label="${PAIR_COPY.inStart}" aria-valuemin="32" aria-valuemax="128" aria-valuenow="32" aria-valuetext="Groove 16 · 0:32"`);
    expect(html).toContain('role="slider" tabindex="0"');
    expect(html).toContain("w-4");
    const nearEdge = render({ brackets: [{ ...bracket, kind: "start", atS: 31.9995 }] });
    expect(nearEdge).toContain('aria-valuenow="32" aria-valuetext="Groove 16 · 0:32"');
  });

  test("a locked bracket or one without edges has only the cyan mark, with the locked tooltip when present", () => {
    const locked = "Αλλάζει στην «Επεξεργασία μετάβασης» του set.";
    const html = render({ brackets: [{ ...bracket, locked }, { ...bracket, kind: "start", edges: [] }] });
    expect(html.match(/data-strip-bracket/g)).toHaveLength(2);
    expect(html).toContain(`title="${locked}"`);
    expect(html).toMatch(/data-strip-bracket[^>]*border-cm-cyan/);
    expect(html).not.toMatch(/tabindex|role="slider"|opacity-/);
  });

  test("on a strip that moves brackets, a locked bracket stays one focusable slider, disabled, so a lock never drops the focus", () => {
    const locked = "Αποθήκευση στο set…";
    const html = render({ onBracket: () => {}, brackets: [{ ...bracket, edges: undefined, locked }] });
    expect(html.match(/role="slider"/g)).toHaveLength(1);
    expect(html).toMatch(/role="slider" tabindex="0"[^>]*aria-disabled="true" title="Αποθήκευση στο set…"/);
    expect(html).toContain('aria-valuemin="32" aria-valuemax="32" aria-valuenow="32"');
    expect(html).toContain("cursor-default");
    expect(html).not.toContain("cursor-ew-resize");
    // Without a lock and without edges it is the plain mark, as on a strip that does not move brackets.
    expect(render({ onBracket: () => {}, brackets: [{ ...bracket, edges: [] }] })).not.toContain('role="slider"');
  });

  test("a bracket stands on a whole pixel, whatever share of the strip its place is", () => {
    const html = render({ brackets: [{ ...bracket, atS: 32 }, { ...bracket, kind: "start", atS: 7, edges: [] }] });
    const marks = [...html.matchAll(/<span aria-hidden="true"[^>]*style="([^"]*)"[^>]*border-cm-cyan/g)].map(([, style]) => style);
    expect(marks).toEqual([32, 7].map(at => `left:round(${(at / duration) * 100}%, 1px)`));
  });

  test("a slider's grab area stays inside the strip at its ends, and its range always holds its value", () => {
    const atZero = render({ brackets: [{ ...bracket, kind: "start", atS: 0, label: PAIR_COPY.inStart }] });
    expect(atZero).toMatch(/role="slider"[^>]*left:clamp\(8px, 0%, calc\(100% - 8px\)\)/);
    // The planner's end past the last edge (not yet on one): the range reaches it.
    const past = render({ brackets: [{ ...bracket, atS: 130.4 }] });
    expect(past).toContain('aria-valuemin="32" aria-valuemax="130" aria-valuenow="130"');
  });
});

const src = fileURLToPath(new URL("../src/", import.meta.url));
const modulePath = "components/structure/PartStrip.tsx";
const helpersPath = "lib/partStrip.ts";

test("the strip reads current callback refs and leaves context menus to the host", () => {
  const source = readFileSync(resolve(src, modulePath), "utf8");
  expect(source).toContain("callbacks.current = { onBracket, onPick }");
  expect(source).toContain("callbacks.current.onBracket?.(kind, next)");
  expect(source).toContain("callbacks.current.onPick?.(chip, i)");
  expect(source).toContain("if (event.button !== 0 || event.ctrlKey) return;");
  expect(source).not.toMatch(/contextmenu|text-\[|text-legend/i);
});

test("the bracket target holds its press position for movement under four pixels in either direction", () => {
  const source = readFileSync(resolve(src, modulePath), "utf8");
  expect(source).toContain("const DRAG_PX = 4;");
  const target = source.slice(source.indexOf("const target ="), source.indexOf("const drop ="));
  expect(target).toContain("const dx = event.clientX - press.x;");
  expect(target).toContain("Math.abs(dx) < DRAG_PX ? press.startS : snapEdge(edges, press.startS + dx * press.secondsPerPx)");
});

// Use the bundler's import scanner so mixed type/value imports, re-exports and dynamic imports
// are followed, while type-only references never enter the walk.
const transpilers = {
  ".ts": new Bun.Transpiler({ loader: "ts" }),
  ".tsx": new Bun.Transpiler({ loader: "tsx" }),
  ".js": new Bun.Transpiler({ loader: "js" }),
  ".jsx": new Bun.Transpiler({ loader: "jsx" }),
};
const forbidden = /^(?:lib\/(?:(?:deckScroll|deckFacts)[./]|player|mix\/|transitions\/)|components\/(?:transitions\/|.*\b(?:MiniPlayer|DeckScrollWaveform)[./]))/;

test.each([modulePath, helpersPath])("%s has no forbidden transitive value import", root => {
  const queue = [[root]];
  const visited = new Set<string>();
  const chains: string[] = [];
  for (const chain of queue) {
    const file = chain[chain.length - 1];
    if (visited.has(file)) continue;
    visited.add(file);
    if (forbidden.test(file)) {
      chains.push(chain.join(" → "));
      continue;
    }
    const transpiler = transpilers[extname(file) as keyof typeof transpilers];
    if (!transpiler) continue;
    const imports = transpiler.scanImports(readFileSync(resolve(src, file), "utf8"));
    for (const { path } of imports) {
      if (!path.startsWith(".") && !path.startsWith("@/")) continue;
      const request = path.split("?")[0];
      const base = request.startsWith("@/") ? resolve(src, request.slice(2)) : resolve(src, dirname(file), request);
      const candidates = [base, ...Object.keys(transpilers).flatMap(ext => [base + ext, resolve(base, "index" + ext)])];
      const target = candidates.find(candidate => statSync(candidate, { throwIfNoEntry: false })?.isFile());
      if (!target) throw new Error(`Cannot resolve ${[...chain, path].join(" → ")}`);
      queue.push([...chain, relative(src, target)]);
    }
  }
  expect(chains).toEqual([]);
});
