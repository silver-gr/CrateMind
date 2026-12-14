import { describe, expect, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import type { ComponentProps, ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import DeckViewSlot from "../src/components/DeckViewSlot";
import { PhraseMeterView } from "../src/components/PhraseMeterStrip";
import { WholeTrackRow } from "../src/components/WholeTrackRow";
import { MixTrackLink } from "../src/components/mix/MixTrackLink";
import * as nextUpStrip from "../src/components/NextUpStrip";
import * as mixViewComponent from "../src/components/mix/MixView";
import { PartStrip, type PartStripProps } from "../src/components/structure/PartStrip";
import { buildBeatGrid } from "../src/lib/beatGrid";
import {
  TOP_BAR_HEIGHT, TRACKS_LANE_DEFAULT, TRACKS_LANE_MIN, TRACKS_METER_MIN_ROW,
  deckViewHeight, deckViewLayoutOf, deckViewMode, fittedWaveHeight, getDeckSlots, setDeckView,
  type DeckViewLayout, type DeckViewMode,
} from "../src/lib/deckView";
import { registerDeckTransport, type DeckTransport } from "../src/lib/mix/deckTransport";
import * as liveBrackets from "../src/lib/mix/liveBrackets";
import { LIVE_COPY, readLiveDeck } from "../src/lib/mix/liveBrackets";
import * as mixSession from "../src/lib/mix/mixSession";
import { getMixSession, nextStep, type MixSession, type PlannedWindow } from "../src/lib/mix/mixSession";
import * as mixView from "../src/lib/mix/mixView";
import { nextUpFits } from "../src/lib/nextUp";
import * as blockSeek from "../src/lib/phraseBlockSeek";
import { phraseBlocks } from "../src/lib/phraseBlocks";
import type { DeckId } from "../src/lib/player";
import { PHRASE_METER_HEIGHT, phraseMeterFits } from "../src/lib/phraseMeter";
import { DEFAULT_PREFS, getPref, setPref } from "../src/lib/prefs";
import { preferenceStorage } from "../src/lib/preferenceStorage";
import * as structureStore from "../src/lib/trackStructureStore";
import type { TrackStructure } from "../src/lib/trackStructure";
import type { Track } from "../src/lib/types";

const source = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
const DOCK = 262;
const LANE = TRACKS_LANE_DEFAULT;

describe("whole-track panel sizing", () => {
  test("the whole-track block, 60 px facts and one 96 px row account for the full height", () => {
    const modes = ["hidden", "compact", "headers", "full"] as const;
    for (const blocks of [false, true]) {
      expect(modes.map(mode => deckViewHeight(mode, LANE, blocks, "tracks"))).toEqual([0, 34, 228, 324]);
    }
  });

  test("shorter windows shrink one lane row down to 48 px, then drop it", () => {
    const windows = [866, 865, 818, 817];
    const heights = windows.map(h => fittedWaveHeight(h, DOCK, LANE, TOP_BAR_HEIGHT, true, "tracks"));
    expect(heights).toEqual([96, 95, 48, 96]);
    expect(windows.map((h, i) => deckViewMode(h, DOCK, heights[i], TOP_BAR_HEIGHT, true, "tracks")))
      .toEqual(["full", "full", "full", "headers"]);
    expect([770, 769, 576, 575].map(h => deckViewMode(h, DOCK, LANE, TOP_BAR_HEIGHT, true, "tracks")))
      .toEqual(["headers", "compact", "compact", "hidden"]);
  });

  test("the 52 px strip and next-up spend only the height the whole-track panel leaves", () => {
    expect(phraseMeterFits(917, DOCK, "full", LANE, true, "tracks")).toBe(false);
    expect(phraseMeterFits(918, DOCK, "full", LANE, true, "tracks")).toBe(true);
    expect(phraseMeterFits(821, DOCK, "headers", LANE, false, "tracks")).toBe(false);
    expect(phraseMeterFits(822, DOCK, "headers", LANE, false, "tracks")).toBe(true);
    expect(phraseMeterFits(2000, DOCK, "compact", LANE, true, "tracks")).toBe(false);
    expect(phraseMeterFits(2000, DOCK, "hidden", LANE, true, "tracks")).toBe(false);
    expect(nextUpFits(911, DOCK, "full", LANE, TOP_BAR_HEIGHT, true, "tracks")).toBe(false);
    expect(nextUpFits(912, DOCK, "full", LANE, TOP_BAR_HEIGHT, true, "tracks")).toBe(true);
    expect(nextUpFits(815, DOCK, "headers", LANE, TOP_BAR_HEIGHT, true, "tracks")).toBe(false);
    expect(nextUpFits(816, DOCK, "headers", LANE, TOP_BAR_HEIGHT, true, "tracks")).toBe(true);
    expect(nextUpFits(963, DOCK, "full", LANE, TOP_BAR_HEIGHT + PHRASE_METER_HEIGHT, true, "tracks")).toBe(false);
    expect(nextUpFits(964, DOCK, "full", LANE, TOP_BAR_HEIGHT + PHRASE_METER_HEIGHT, true, "tracks")).toBe(true);
    expect(nextUpFits(2000, DOCK, "compact", LANE, TOP_BAR_HEIGHT, true, "tracks")).toBe(false);
    expect(nextUpFits(2000, DOCK, "hidden", LANE, TOP_BAR_HEIGHT, true, "tracks")).toBe(false);
    const withMixStrip = DOCK + 28;
    expect(deckViewMode(900, withMixStrip, LANE, TOP_BAR_HEIGHT, true, "tracks")).toBe("full");
    expect(900 - TOP_BAR_HEIGHT - withMixStrip - deckViewHeight("full", LANE, true, "tracks")).toBe(246);
    expect(phraseMeterFits(900, withMixStrip, "full", LANE, true, "tracks")).toBe(false);
    expect(nextUpFits(900, withMixStrip, "full", LANE, TOP_BAR_HEIGHT, true, "tracks")).toBe(false);
  });

  test("omitting the layout keeps the stacked-lane heights and fit rules", () => {
    const modes: DeckViewMode[] = ["hidden", "compact", "headers", "full"];
    for (const blocks of [false, true]) {
      for (const mode of modes) {
        expect(deckViewHeight(mode, 130, blocks)).toBe(deckViewHeight(mode, 130, blocks, "lanes"));
        expect(phraseMeterFits(900, DOCK, mode, 130, blocks)).toBe(phraseMeterFits(900, DOCK, mode, 130, blocks, "lanes"));
        expect(nextUpFits(900, DOCK, mode, 130, TOP_BAR_HEIGHT, blocks)).toBe(nextUpFits(900, DOCK, mode, 130, TOP_BAR_HEIGHT, blocks, "lanes"));
      }
      expect(fittedWaveHeight(800, DOCK, 130, TOP_BAR_HEIGHT, blocks)).toBe(fittedWaveHeight(800, DOCK, 130, TOP_BAR_HEIGHT, blocks, "lanes"));
      expect(deckViewMode(800, DOCK, LANE, TOP_BAR_HEIGHT, blocks)).toBe(deckViewMode(800, DOCK, LANE, TOP_BAR_HEIGHT, blocks, "lanes"));
    }
  });
});

test("the overview slot is per deck and each ref clears only its own slot", () => {
  const savedA = getDeckSlots("A"), savedB = getDeckSlots("B");
  const overviewA = {} as HTMLElement, overviewB = {} as HTMLElement;
  try {
    setDeckView({ overviewA, overviewB });
    expect(getDeckSlots("A").overview).toBe(overviewA);
    expect(getDeckSlots("B").overview).toBe(overviewB);
    const b = getDeckSlots("B");
    setDeckView({ overviewA: null });
    expect(getDeckSlots("A").overview).toBeNull();
    expect(getDeckSlots("B")).toBe(b);
  } finally {
    setDeckView({ overviewA: savedA.overview, overviewB: savedB.overview });
  }
});

test("only the saved tracks literal opts into the whole-track layout", async () => {
  expect(DEFAULT_PREFS.deckViewLayout).toBe("lanes");
  expect(deckViewLayoutOf("tracks")).toBe("tracks");
  for (const value of ["lanes", undefined, null, 7, true, {}, "Tracks"]) expect(deckViewLayoutOf(value)).toBe("lanes");
  const storage = spyOn(preferenceStorage, "getItem").mockImplementation(key =>
    key === "cratemind:prefs:v1" ? JSON.stringify({ libraryProfile: "dj", profileChosen: true }) : null);
  try {
    const old = await import("../src/lib/prefs.ts?deck-tracks-old-blob");
    expect(old.getPref("profileChosen")).toBe(true);
    expect(old.getPref("deckViewLayout")).toBe("lanes");
    storage.mockImplementation(key =>
      key === "cratemind:prefs:v1" ? JSON.stringify({ libraryProfile: "dj", profileChosen: true, deckViewLayout: 7 }) : null);
    const junk = await import("../src/lib/prefs.ts?deck-tracks-junk-blob");
    expect(junk.getPref("profileChosen")).toBe(true);
    expect(junk.getPref("deckViewLayout")).toBe("lanes");
    storage.mockImplementation(key =>
      key === "cratemind:prefs:v1" ? JSON.stringify({ libraryProfile: "dj", deckViewLayout: "tracks" }) : null);
    const tracks = await import("../src/lib/prefs.ts?deck-tracks-saved-blob");
    expect(tracks.getPref("deckViewLayout")).toBe("tracks");
  } finally {
    storage.mockRestore();
  }
});

const track: Track = { id: 9201, absolute_path: "/synthetic/whole.wav", file_name: "whole.wav", extension: "wav", missing: false, play_count: 0 };
// At 120 BPM the first downbeat is at 2 s, and the next part starts at 34 s.
const grid = buildBeatGrid({ bpm: 120, straight: true, anchor_s: 2, first_downbeat_index: 0, beats: null }, null, null)!;
const duration = 66;
const structure: TrackStructure = {
  quality: 0.9,
  sections: [{ start_s: 2, beats: 64, bass: false, level: 0.3 }, { start_s: 34, beats: 64, bass: true, level: 0.8 }],
  anchors: [34],
  phrases: [2, 18, 34, 50],
} as TrackStructure;
const row = (props: Partial<ComponentProps<typeof WholeTrackRow>> = {}) => renderToStaticMarkup(
  <WholeTrackRow deck="A" track={track} grid={grid} duration={duration} time={36} {...props}><i data-overview /></WholeTrackRow>);

function expectOrder(html: string, marks: string[]) {
  let prev = -1;
  for (const mark of marks) {
    const at = html.indexOf(mark);
    expect(at).toBeGreaterThan(prev);
    prev = at;
  }
}

describe("whole-track row markup", () => {
  test("A's chips precede its waveform, B's follow it, and the lit chip boxes its share of the waveform", () => {
    const stub = spyOn(structureStore, "useDeckStructure").mockReturnValue(structure);
    try {
      const a = row();
      expectOrder(a, ['data-whole-track="A"', "data-whole-chips", "data-part-strip", "data-whole-wave", "data-overview", "data-whole-playing"]);
      expect(a).toContain('aria-label="Μέρη του Deck A"');
      expect(a).toContain("rounded-b-none");
      expect(a).toMatch(/data-part-chip="[^"]+" data-playing="" aria-current="true"/);
      expect(a).toMatch(/data-whole-playing[^>]*pointer-events-none[^>]*border-\[var\(--deck\)\][^>]*style="left:[^"]+"/);
      expect(a).toContain(`left:${100 * 34 / duration}%;width:${100 * 32 / duration}%`);
      expect(a).not.toContain("data-strip-position");
      const b = row({ deck: "B" });
      expectOrder(b, ['data-whole-track="B"', "data-whole-wave", "data-overview", "data-whole-chips", "data-part-strip"]);
      expect(b).toContain('aria-label="Μέρη του Deck B"');
      expect(b).toContain("rounded-t-none");
    } finally {
      stub.mockRestore();
    }
  });

  test("while the duration or the structure is loading the strip is empty, with no playing box", () => {
    const stub = spyOn(structureStore, "useDeckStructure").mockReturnValue(structure);
    try {
      const pendingDuration = row({ duration: 0 });
      stub.mockReturnValue(undefined);
      for (const html of [pendingDuration, row()]) {
        expect(html).toContain("data-part-strip");
        expect(html).not.toContain("data-part-chip");
        expect(html).not.toContain("data-whole-playing");
        expect(html).not.toContain("χωρίς μετρημένη δομή");
      }
      stub.mockReturnValue(null);
      expect(row()).toContain("χωρίς μετρημένη δομή");
    } finally {
      stub.mockRestore();
    }
  });

  test("an estimated grid gives display-only sections until overridden, and unsure chips are dimmed", () => {
    const stub = spyOn(structureStore, "useDeckStructure").mockReturnValue(structure);
    try {
      const estimated = { ...grid, estimated: true, overridden: false };
      const sections = row({ grid: estimated });
      expect(sections.match(/<div data-part-chip/g)).toHaveLength(structure.sections.length);
      expect(sections).not.toMatch(/<button[^>]*data-part-chip/);
      const overridden = { ...estimated, overridden: true };
      const corrected = row({ grid: overridden });
      expect(corrected.match(/<button[^>]*data-part-chip/g)).toHaveLength(phraseBlocks(structure, overridden, duration)!.blocks.length);
      stub.mockReturnValue({ ...structure, quality: 0.1 });
      expect(row()).toMatch(/data-part-chip[^>]*opacity-45/);
      expect(row()).toContain("η δομή δεν είναι σίγουρη");
    } finally {
      stub.mockRestore();
    }
  });

  test("chip zero covers the lead-in but pressing it passes the first block's bar line to seekToBlock", () => {
    const structures = spyOn(structureStore, "useDeckStructure").mockReturnValue(structure);
    // Capture the props passed to the actual memoised strip during SSR.
    const strip = spyOn(PartStrip as typeof PartStrip & { type: (props: PartStripProps) => ReactElement }, "type");
    const seek = spyOn(blockSeek, "seekToBlock").mockReturnValue(true);
    try {
      row();
      const { chips, onPick, positionLine } = strip.mock.calls[0][0];
      expect(positionLine).toBe(false);
      expect(chips[0].start_s).toBe(0);
      expect(chips[chips.length - 1].end_s).toBe(duration);
      const start = phraseBlocks(structure, grid, duration)!.blocks[0].start_s;
      expect(start).toBe(2);
      onPick!(chips[0], 0);
      expect(seek).toHaveBeenCalledTimes(1);
      expect(seek).toHaveBeenCalledWith("A", start);
    } finally {
      seek.mockRestore();
      strip.mockRestore();
      structures.mockRestore();
    }
  });
});

/** The «Ολόκληρα tracks» panel. The defaults (dock folded, so shape "tracks"; a 262 px dock; meter on; next-up off;
 *  «Γραμμή φράσεων» at its default; no mix) keep the meaning of every call written before the "display" shape.
 *  `mix`: a set mix or Automix has a next transition, and the strip is a stub. */
function renderPanel(innerHeight: number, { dockFolded = true, dock = DOCK, meter = true, nextUp = false, blocks = DEFAULT_PREFS.overviewBlocks, collapsed = false, layout = "tracks" as DeckViewLayout, mix = false } = {}) {
  const shown = mix ? spyOn(mixView, "useMixStripShown").mockReturnValue(true) : null;
  const stub = mix ? spyOn(mixViewComponent, "MixView").mockImplementation(() => <div data-mix-strip-stub />) : null;
  const saved = Object.getOwnPropertyDescriptor(globalThis, "window");
  const oldLayout = getPref("deckViewLayout"), oldCollapsed = getPref("deckViewCollapsed");
  const oldMeter = getPref("phraseMeter"), oldNextUp = getPref("deckNextUp");
  const oldDockFolded = getPref("dockCollapsed"), oldBlocks = getPref("overviewBlocks");
  Object.defineProperty(globalThis, "window", { configurable: true, value: { innerHeight } });
  try {
    setPref("deckViewLayout", layout);
    setPref("deckViewCollapsed", collapsed);
    setPref("phraseMeter", meter);
    setPref("deckNextUp", nextUp);
    setPref("dockCollapsed", dockFolded);
    setPref("overviewBlocks", blocks);
    return renderToStaticMarkup(<DeckViewSlot dockHeight={dock} onHeight={() => {}} position="top" />);
  } finally {
    setPref("deckViewLayout", oldLayout);
    setPref("deckViewCollapsed", oldCollapsed);
    setPref("phraseMeter", oldMeter);
    setPref("deckNextUp", oldNextUp);
    setPref("dockCollapsed", oldDockFolded);
    setPref("overviewBlocks", oldBlocks);
    stub?.mockRestore();
    shown?.mockRestore();
    if (saved) Object.defineProperty(globalThis, "window", saved);
    else Reflect.deleteProperty(globalThis, "window");
  }
}

test("whole-track slots, facts and lanes are in order; folding keeps the whole tracks", () => {
  const full = renderPanel(1050);
  const headers = renderPanel(1050, { collapsed: true });
  expect(full).toContain('data-deck-view-layout="tracks"');
  expect(full).toContain('data-deck-view-shape="tracks"');
  expect(full.match(/data-whole-empty="true"/g)).toHaveLength(2);
  const top = ['data-deck-screen="true"', 'data-deck-whole="A"', 'data-deck-whole="B"', "data-deck-facts-row"];
  expectOrder(full, [...top, "data-deck-lanes-row", 'data-deck-lane="A"', 'data-deck-lane="B"', "data-phrase-meter"]);
  expect(full).toContain('style="height:376px"');
  expectOrder(headers, [...top, "data-phrase-meter"]);
  expect(headers).toContain('style="height:280px"');
  expect(headers).not.toContain("data-deck-lanes-row");
  const compact = renderPanel(576);
  expect(compact).toContain('style="height:34px"');
  expect(compact).toContain("data-deck-facts-row");
  expect(compact).not.toMatch(/data-deck-whole|data-deck-lanes-row|data-phrase-meter/);
  expect(renderPanel(575)).toBe("");
});

test("the panel measures before observing, and the meter fills the lanes only at the full-mode width threshold", () => {
  const panel = source("components/DeckViewSlot.tsx");
  expect(TRACKS_METER_MIN_ROW).toBe(1396);
  expect(panel).toMatch(/useLayoutEffect\(\(\) => \{\s*const panel = panelRef.current;[\s\S]*?setWidth\(panel.getBoundingClientRect\(\).width\);[\s\S]*?new ResizeObserver[\s\S]*?observer.observe\(panel\);[\s\S]*?\}, \[hidden, layout\]\);/);
  expect(panel).toContain('const meterInRow = tracks && mode === "full" && width >= TRACKS_METER_MIN_ROW;');
  expect(panel).toContain('const meterStrip = meter && !meterInRow;');
  const lanes = panel.slice(panel.indexOf("<div data-deck-lanes-row"), panel.indexOf("{meterStrip && <PhraseMeterStrip />}"));
  expectOrder(lanes, ['lane("A", true)', "meter && meterInRow", "<PhraseMeterStrip fill />", 'lane("B", true)']);
  expect(lanes.match(/<PhraseMeterStrip[^>]*>/g)).toEqual(["<PhraseMeterStrip fill />"]);
  const filled = renderToStaticMarkup(<PhraseMeterView view={{ A: null, B: null, centre: null }} fill onSync={() => {}} onNudge={() => {}} />);
  expect(filled).toMatch(/data-phrase-meter[^>]*class="h-full shrink-0"/);
  expect(filled).toMatch(/data-phrase-box[^>]*content-center/);
});

describe("the display shape: «Ολόκληρα tracks» with the dock open", () => {
  const DISPLAY_DOCK = 214;
  const display = (innerHeight: number, options: Parameters<typeof renderPanel>[1] = {}) =>
    renderPanel(innerHeight, { dockFolded: false, dock: DISPLAY_DOCK, ...options });

  test("heights: the whole tracks plus the lanes box, no compact form, a 60 px lane floor", () => {
    const modes = ["hidden", "compact", "headers", "full"] as const;
    for (const blocks of [false, true]) {
      expect(modes.map(mode => deckViewHeight(mode, LANE, blocks, "display"))).toEqual([0, 0, 228, 264]);
    }
    expect(TRACKS_LANE_MIN).toBe(60);
    const windows = [758, 757, 722, 721];
    const heights = windows.map(h => fittedWaveHeight(h, DISPLAY_DOCK, LANE, TOP_BAR_HEIGHT, false, "display"));
    expect(heights).toEqual([96, 95, 60, 96]);
    expect(windows.map((h, i) => deckViewMode(h, DISPLAY_DOCK, heights[i], TOP_BAR_HEIGHT, false, "display")))
      .toEqual(["full", "full", "full", "hidden"]);
    // Full at the 60 px floor equals headers, so a short window goes from full straight to hidden; never compact.
    for (const h of [721, 600, 400]) expect(deckViewMode(h, DISPLAY_DOCK, LANE, TOP_BAR_HEIGHT, false, "display")).toBe("hidden");
  });

  test("the meter strip and next-up fit one pixel under and at their thresholds", () => {
    expect(phraseMeterFits(809, DISPLAY_DOCK, "full", LANE, false, "display")).toBe(false);
    expect(phraseMeterFits(810, DISPLAY_DOCK, "full", LANE, false, "display")).toBe(true);
    expect(phraseMeterFits(773, DISPLAY_DOCK, "headers", LANE, false, "display")).toBe(false);
    expect(phraseMeterFits(774, DISPLAY_DOCK, "headers", LANE, false, "display")).toBe(true);
    expect(nextUpFits(803, DISPLAY_DOCK, "full", LANE, TOP_BAR_HEIGHT, false, "display")).toBe(false);
    expect(nextUpFits(804, DISPLAY_DOCK, "full", LANE, TOP_BAR_HEIGHT, false, "display")).toBe(true);
    expect(nextUpFits(767, DISPLAY_DOCK, "headers", LANE, TOP_BAR_HEIGHT, false, "display")).toBe(false);
    expect(nextUpFits(768, DISPLAY_DOCK, "headers", LANE, TOP_BAR_HEIGHT, false, "display")).toBe(true);
    expect(nextUpFits(855, DISPLAY_DOCK, "full", LANE, TOP_BAR_HEIGHT + PHRASE_METER_HEIGHT, false, "display")).toBe(false);
    expect(nextUpFits(856, DISPLAY_DOCK, "full", LANE, TOP_BAR_HEIGHT + PHRASE_METER_HEIGHT, false, "display")).toBe(true);
    for (const mode of ["compact", "hidden"] as const) {
      expect(phraseMeterFits(2000, DISPLAY_DOCK, mode, LANE, false, "display")).toBe(false);
      expect(nextUpFits(2000, DISPLAY_DOCK, mode, LANE, TOP_BAR_HEIGHT, false, "display")).toBe(false);
    }
  });

  test("the shape is derived from the layout and the dock; the width effect and the lane floor follow it", () => {
    const panel = source("components/DeckViewSlot.tsx");
    expect(panel).toContain('const layout: DeckPanelShape = layoutPref !== "tracks" ? "lanes" : dockFolded ? "tracks" : "display";');
    expect(panel).toContain("const tracks = layout !== \"lanes\";");
    // The shape is known before the lane hooks, which take the display's floor.
    expect(panel.indexOf("const layout: DeckPanelShape")).toBeLessThan(panel.indexOf("const tracksWave = useResizable"));
    expect(panel).toContain('min: layout === "display" ? TRACKS_LANE_MIN : WAVE_MIN_HEIGHT');
    expect(panel).toContain('const wanted = layout === "display" ? Math.max(TRACKS_LANE_MIN, wave.size) : wave.size;');
    // The mix strip's 52 px joins the chrome of every fit (stage 2).
    expect(panel).toContain("const chrome = TOP_BAR_HEIGHT + (strip ? MIX_STRIP_HEIGHT : 0);");
    expect(panel).toContain("fittedWaveHeight(windowHeight, dockHeight, wanted, chrome, blocks, layout)");
    // «Γραμμή φράσεων» only in «Κυλιόμενες», so `tallFacts` stays off in both tracks shapes.
    expect(panel).toContain('const blocks = blocksOn === true && layout === "lanes";');
    // The width effect measures in both tracks shapes, so the meter enters the box from a 1,396 px panel in "display" too.
    expect(panel).toContain("if (hidden || !tracks || !panel || typeof ResizeObserver === \"undefined\") return;");
    expect(TRACKS_METER_MIN_ROW).toBe(1396);
    const box = panel.slice(panel.indexOf("<div data-deck-lanes-row"), panel.indexOf("{meterStrip && <PhraseMeterStrip />}"));
    expectOrder(box, ['{mode === "full" && lane("A", true)}', '{layout === "display" && centre}', "meter && meterInRow", "<PhraseMeterStrip fill />", '{mode === "full" && lane("B", true)}']);
  });

  test("full: screen, whole A, whole B, the lanes box with lane A, the centre and lane B; no facts row", () => {
    const full = display(1050);
    expect(full).toContain('data-deck-view-layout="tracks"');
    expect(full).toContain('data-deck-view-shape="display"');
    expectOrder(full, ['data-deck-screen="true"', 'data-deck-whole="A"', 'data-deck-whole="B"', "data-deck-lanes-row",
      'data-deck-lane="A"', "data-deck-spine", 'data-deck-lane="B"', "data-phrase-meter"]);
    expect(full).not.toContain("data-deck-facts-row");
    expect(full).not.toContain("data-deck-facts=");
    expect(full.match(/data-deck-spine/g)).toHaveLength(1);
    expect(full).toMatch(/data-deck-lanes-row[^>]*style="height:96px"[^>]*class="[^"]*\bjustify-center\b/);
    // 168 + 96, then the meter as its 52 px strip (the static render measures no width).
    expect(full).toContain('style="height:316px"');
    expect(display(1050, { meter: false })).toContain('style="height:264px"');
    // With «Γραμμή φράσεων» on, the centre keeps its small KEY and BPM lines and the panel gains nothing.
    expect(full).not.toContain("my-auto w-full");
    expect(display(1050, { meter: false, blocks: true })).toBe(display(1050, { meter: false, blocks: false }));
    // The smallest full panel, then hidden: never a compact row.
    const smallest = display(722, { meter: false });
    expect(smallest).toContain('style="height:228px"');
    expect(smallest).toMatch(/data-deck-lanes-row[^>]*style="height:60px"/);
    expect(smallest).toContain('data-deck-lane="A"');
    expect(display(721)).toBe("");
  });

  test("headers (folded lanes): the 60 px box holds the centre alone, centred", () => {
    const headers = display(1050, { collapsed: true });
    expect(headers).toContain('data-deck-view-shape="display"');
    expect(headers).toMatch(/data-deck-lanes-row[^>]*style="height:60px"[^>]*class="[^"]*\bjustify-center\b/);
    expect(headers).toContain("data-deck-spine");
    expect(headers).not.toContain("data-deck-lane=");
    expect(headers).not.toContain("data-deck-facts-row");
    expectOrder(headers, ['data-deck-whole="A"', 'data-deck-whole="B"', "data-deck-lanes-row", "data-deck-spine", "data-phrase-meter"]);
    // 168 + 60, then the meter strip.
    expect(headers).toContain('style="height:280px"');
  });

  test("«Κυλιόμενες» ignores the dock, and folding the dock brings plan C's panel back", () => {
    const lanes = (dockFolded: boolean) => renderPanel(1050, { layout: "lanes", dockFolded });
    expect(lanes(false)).toBe(lanes(true));
    expect(lanes(false)).toContain('data-deck-view-shape="lanes"');
    expect(lanes(false)).toContain("data-deck-facts-row");
    const folded = renderPanel(1050);
    expect(folded).toContain('data-deck-view-shape="tracks"');
    expectOrder(folded, ['data-deck-whole="B"', "data-deck-facts-row", "data-deck-spine", "data-deck-lanes-row"]);
    expect(folded.slice(folded.indexOf("data-deck-lanes-row"))).not.toContain("data-deck-spine");
    expect(folded).not.toMatch(/data-deck-lanes-row[^>]*justify-center/);
  });
});

describe("the mix strip in the panel", () => {
  const DISPLAY_DOCK = 214;
  const display = (innerHeight: number, options: Parameters<typeof renderPanel>[1] = {}) =>
    renderPanel(innerHeight, { dockFolded: false, dock: DISPLAY_DOCK, meter: false, mix: true, ...options });
  const lanes = (innerHeight: number, options: Parameters<typeof renderPanel>[1] = {}) =>
    renderPanel(innerHeight, { layout: "lanes", meter: false, mix: true, ...options });

  test("comes first in the fit, stands after the facts row's block and before the lanes box, and adds its height", () => {
    const panel = source("components/DeckViewSlot.tsx");
    expect(mixView.MIX_STRIP_HEIGHT).toBe(52);
    expect(panel).toContain("const strip = shown && windowHeight - dockHeight - TOP_BAR_HEIGHT - MAIN_MIN_HEIGHT >= MIX_STRIP_HEIGHT;");
    expect(panel.indexOf("const strip = shown")).toBeLessThan(panel.indexOf("const laneHeight = fittedWaveHeight("));
    expect(panel).toContain("deckViewMode(windowHeight, dockHeight, laneHeight, chrome, blocks, layout)");
    expect(panel).toContain("phraseMeterFits(windowHeight - (strip ? MIX_STRIP_HEIGHT : 0), dockHeight, mode, laneHeight, blocks, layout)");
    expect(panel).toMatch(/const nextUp = nextUpOn && nextUpFits\([^\n]*\) && !strip;/);
    expect(panel).toMatch(/const height = deckViewHeight\([^\n]*\+ \(strip \? MIX_STRIP_HEIGHT : 0\);/);
    // One element, mounted in one of two places: alone in a panel too short for the rest, or in the panel.
    expect(panel.match(/<MixView\b/g)).toHaveLength(1);
    expect(panel).toContain("const mixStrip = strip && <MixView />;");
    expect(panel.match(/\{mixStrip\}/g)).toHaveLength(2);
    expectOrder(panel, ["const mixStrip", "if (hidden) return strip ?", "{mixStrip}</div> : null;"]);
    expectOrder(panel.slice(panel.indexOf("{facts(\"B\")}")), ["{facts(\"B\")}", "{mixStrip}", "<div data-deck-lanes-row"]);
  });

  test("«Ολόκληρα tracks» with the dock open: between the whole tracks and the lanes box", () => {
    const html = display(1050);
    expectOrder(html, ['data-deck-screen="true"', 'data-deck-whole="A"', 'data-deck-whole="B"', "data-mix-strip-stub",
      "data-deck-lanes-row", 'data-deck-lane="A"', "data-deck-spine", 'data-deck-lane="B"']);
    expect(html).toContain('data-deck-view-mix=""');
    // 168 + 96 + 52.
    expect(html).toContain('style="height:316px"');
    expect(html).not.toContain("data-deck-facts-row");
  });

  test("«Ολόκληρα tracks» with the dock folded: after the facts row, before the lanes box", () => {
    expectOrder(renderPanel(1050, { mix: true }), ['data-deck-whole="B"', "data-deck-facts-row", "data-mix-strip-stub", "data-deck-lanes-row"]);
  });

  test("«Κυλιόμενες»: under the facts row; 394 px at 1,300; the lanes give 52 px at 900 (112 each)", () => {
    const tall = lanes(1300);
    expectOrder(tall, ['data-deck-lane="A"', 'data-deck-lane="B"', "data-deck-facts-row", "data-mix-strip-stub"]);
    // 2 × 130 + 60 + 22 («Γραμμή φράσεων») + 52.
    expect(DEFAULT_PREFS.overviewBlocks).toBe(true);
    expect(tall).toContain('style="height:394px"');
    const short = lanes(900);
    expect(short.match(/data-deck-lane="[AB]" style="[^"]*height:112px"/g)).toHaveLength(2);
    expect(short).toContain('style="height:358px"');
  });

  test("next-up gives way while the strip shows", () => {
    // The real strip needs the player; a stub shows where it would stand.
    const strip = spyOn(nextUpStrip, "default").mockImplementation(() => <div data-next-up-stub />);
    try {
      const without = lanes(1300, { nextUp: true, mix: false });
      expect(without).toContain("data-next-up-stub");
      expect(without).toContain('style="height:388px"');
      const html = lanes(1300, { nextUp: true });
      expect(html).toContain("data-mix-strip-stub");
      expect(html).not.toContain("data-next-up-stub");
      expect(html).toContain('style="height:394px"');
    } finally {
      strip.mockRestore();
    }
  });

  test("a 404 px dock at 900: «Κυλιόμενες» folds to its facts row and the strip; the display stands as the strip alone", () => {
    const folded = lanes(900, { dock: 404 });
    expect(folded).not.toContain("data-deck-lane=");
    expectOrder(folded, ["data-deck-facts-row", "data-mix-strip-stub"]);
    expect(folded).toContain('style="height:134px"');
    const alone = display(900, { dock: 404 });
    expect(alone).toBe('<div data-deck-view-panel="true" data-deck-view-mix="" style="height:52px" class="relative z-20 flex shrink-0 flex-col"><div data-mix-strip-stub="true"></div></div>');
    expect(alone).not.toContain("data-deck-facts-row");
  });

  test("the display's headers (folded lanes) keep the strip at 214 / 900", () => {
    const headers = display(900, { collapsed: true });
    expectOrder(headers, ['data-deck-whole="B"', "data-mix-strip-stub", "data-deck-lanes-row", "data-deck-spine"]);
    expect(headers).not.toContain("data-deck-lane=");
    // 168 + 60 + 52.
    expect(headers).toContain('style="height:280px"');
  });

  test("34 to 51 px of room keeps the compact facts row without the strip; 52 px is the strip alone", () => {
    // 576 − 262 − 40 − 240 = 34; 593 leaves 51.
    for (const h of [576, 593]) {
      const html = lanes(h);
      expect(html).toContain('style="height:34px"');
      expect(html).toContain("data-deck-facts-row");
      expect(html).not.toMatch(/data-mix-strip-stub|data-deck-view-mix/);
    }
    expect(lanes(594)).toContain('<div data-deck-view-panel="true" data-deck-view-mix="" style="height:52px"');
  });

  test("with no session the panel is unchanged", () => {
    expect(getMixSession().status).toBe("idle");
    for (const options of [{}, { dockFolded: false, dock: DISPLAY_DOCK }, { layout: "lanes" as DeckViewLayout }]) {
      const today = renderPanel(1050, options);
      expect(today).not.toMatch(/data-deck-view-mix|data-mix-strip/);
      const stub = spyOn(mixViewComponent, "MixView").mockImplementation(() => <div data-mix-strip-stub />);
      try { expect(renderPanel(1050, options)).toBe(today); }
      finally { stub.mockRestore(); }
    }
    expect(renderPanel(575)).toBe("");
  });
});

test("MiniPlayer creates one overview and keeps its portal after the dialogs; chips have their own guarded seek", () => {
  const player = source("components/MiniPlayer.tsx");
  expect(player.match(/<DeckOverview\b/g)).toHaveLength(1);
  expect(player).toContain('compact={view.mode === "compact" || whole}');
  expectOrder(player, ["{deckMenu.dialogs}", "{overviewPortal}"]);
  const whole = source("components/WholeTrackRow.tsx");
  expect(whole).toContain("positionLine={false}");
  expect(whole).toContain("<ActionContextMenu pick={pickDeck} menu={menu}>");
  expect(whole).not.toMatch(/\bseekTo\b|\bonSeek\b/);
  const portal = player.slice(player.indexOf("const overviewPortal"), player.indexOf("function toggle()"));
  expect(portal).toContain("<WholeTrackRow");
  expect(portal).not.toMatch(/\bseekTo\b|\bonSeek\b/);
});

describe("the mix's brackets on the whole-track rows", () => {
  const nextTrack: Track = { ...track, id: 9202, absolute_path: "/synthetic/next.wav", file_name: "next.wav" };
  // 8 bars at 120 BPM: the playing track mixes out over 34-50 s, the next one comes in at 0 s.
  const mixWindow: PlannedWindow = {
    kind: "mix", outStartS: 34, outEndS: 50, inStartS: 0, inEndS: 16, bars: 8, windowAudioS: 16, rateIn: 1, provisional: false,
  };
  const cutWindow: PlannedWindow = { ...mixWindow, kind: "cut", outStartS: duration, outEndS: duration, inEndS: 0, windowAudioS: 0 };
  /** A set mix playing on `deck`, its window 20 s ahead (the mix clock at 0, the hand-over at 20). */
  function playingMix(deck: DeckId = "A"): MixSession {
    let s = nextStep({ ...getMixSession(), status: "idle" }, {
      type: "start", id: 71, mode: "set", setId: 7, setTitle: "Set", tracks: [track, nextTrack], transitions: [],
      startIndex: 0, restore: null, deck,
    });
    s = nextStep(nextStep(s, { type: "ready", deck: "A" }), { type: "ready", deck: "B" });
    return nextStep(s, { type: "tick", now: 0, t0: 20, outEnd: 36, window: mixWindow });
  }
  const transport = (trackId: number, positionS: number, playing: boolean, changes: Partial<DeckTransport> = {}): DeckTransport => ({
    trackId, grid, duration, ready: true, playing, rate: 1, position: () => positionS, engine: null, media: null,
    onEngine: false, cues: [], bpm: 120, trackBpm: 120, play() {}, pause() {}, seekTo() {}, ...changes,
  });
  /** The rows read the decks through the real transport registry; the sampler's interval does not run in a static
   *  render, so its hook reads the registered transports once, at `now`. */
  function withMix(s: MixSession, run: () => void, { now = 0, A = transport(track.id, 14 + now, true), B = transport(nextTrack.id, 0, false),
    structureOf = (_id: number | null): TrackStructure | null | undefined => structure }: {
    now?: number; A?: DeckTransport | null; B?: DeckTransport | null; structureOf?: (id: number | null) => TrackStructure | null | undefined;
  } = {}) {
    const decks = { A, B };
    const off = (["A", "B"] as const).flatMap(d => decks[d] ? [registerDeckTransport(d, () => decks[d]!)] : []);
    const session = spyOn(mixSession, "useMixSession").mockReturnValue(s);
    const sample = spyOn(liveBrackets, "useLiveSample").mockImplementation(active => active
      ? { decks: { A: readLiveDeck("A"), B: readLiveDeck("B") }, now, outPlaying: true }
      : { decks: { A: null, B: null }, now: 0, outPlaying: false });
    const structures = spyOn(structureStore, "useDeckStructure").mockImplementation(structureOf);
    try { run(); }
    finally {
      structures.mockRestore(); sample.mockRestore(); session.mockRestore();
      for (const unregister of off) unregister();
    }
  }
  const sliderOf = (html: string, kind: "end" | "start") => html.match(new RegExp(`<div role="slider"[^>]*data-strip-bracket="${kind}"[^>]*>`))?.[0];

  test("20 s ahead, ] and its band on the playing row and [ on the next, both movable", () => {
    withMix(playingMix(), () => {
      const a = row();
      const end = sliderOf(a, "end");
      expect(end).toBeDefined();
      expect(end).not.toContain("aria-disabled");
      expect(a).not.toContain('data-strip-bracket="start"');
      expectOrder(a, ["data-whole-chips", "data-whole-mix-band", "data-part-strip"]);
      expect(a).toMatch(/<span aria-hidden="true" data-whole-mix-band="true" class="pointer-events-none absolute inset-y-0 border-x border-cm-cyan\/60 bg-cm-cyan\/15" style="left:[^"]+"/);
      expect(a).toContain(`style="left:${100 * (34 / duration)}%;right:${100 * (1 - 50 / duration)}%"`);
      const b = row({ deck: "B", track: nextTrack, time: 0 });
      const start = sliderOf(b, "start");
      expect(start).toBeDefined();
      expect(start).not.toContain("aria-disabled");
      expect(b).not.toContain('data-strip-bracket="end"');
      expect(b).toContain(`style="left:0%;right:${100 * (1 - 16 / duration)}%"`);
    });
  });

  test("5 s ahead the bracket stands fixed, titled with the lock", () => {
    const s = playingMix();
    withMix(s, () => {
      expect(s.transitionAt! - 15).toBe(5);
      const end = sliderOf(row(), "end");
      expect(end).toContain('aria-disabled="true"');
      expect(end).toContain(`title="${LIVE_COPY.soon}"`);
      expect(sliderOf(row({ deck: "B", track: nextTrack, time: 0 }), "start")).toContain(`title="${LIVE_COPY.soon}"`);
    }, { now: 15 });
  });

  test("a loading row has no band, and an end 1 µs past the duration stops the band at 100 %", () => {
    withMix(playingMix(), () => {
      const loading = row({ duration: 0 });
      expect(loading).not.toContain("data-whole-mix-band");
      expect(loading).not.toContain("data-strip-bracket");
    });
    const past = { ...playingMix(), window: { ...mixWindow, outStartS: 50, outEndS: duration + 1e-6 } };
    withMix(past, () => {
      expect(row()).toContain(`style="left:${100 * (50 / duration)}%;right:0%"`);
    });
  });

  test("a preview, idle and a deck holding another track render the no-mix markup exactly", () => {
    const other: Track = { ...track, id: 9203, absolute_path: "/synthetic/other.wav", file_name: "other.wav" };
    const stub = spyOn(structureStore, "useDeckStructure").mockReturnValue(structure);
    let today: string[];
    try {
      today = [row(), row({ deck: "B", track: nextTrack, time: 0 }), row({ track: other }), row({ deck: "B", track: other })];
    } finally {
      stub.mockRestore();
    }
    for (const html of today) expect(html).not.toMatch(/data-strip-bracket|data-whole-mix-band/);
    const s = playingMix();
    for (const quiet of [{ ...s, mode: "preview" }, { ...s, status: "idle" }] as const) {
      withMix(quiet, () => {
        expect(row()).toBe(today[0]);
        expect(row({ deck: "B", track: nextTrack, time: 0 })).toBe(today[1]);
      });
    }
    withMix(s, () => {
      expect(row({ track: other })).toBe(today[2]);
      expect(row({ deck: "B", track: other })).toBe(today[3]);
    });
  });

  const link = () => renderToStaticMarkup(<MixTrackLink />);
  const lines = (html: string) => [...html.matchAll(/<span class="([^"]+)" style="([^"]+)"/g)].map(([, cls, style]) => [cls, style]);

  test("the link draws three dashed lines: ]'s deck, the seam, ['s deck, for a mix and a cut, started on A or B", () => {
    const out = 100 * (50 / duration);
    withMix(playingMix(), () => {
      const html = link();
      expect(html).toMatch(/^<div aria-hidden="true" data-mix-track-link="true" class="pointer-events-none absolute inset-0 z-10">/);
      expect(lines(html)).toEqual([
        ["absolute border-l border-dashed border-cm-cyan/60", `left:${out}%;top:20px;height:64px`],
        ["absolute border-t border-dashed border-cm-cyan/60", `left:0%;width:${out}%;top:84px`],
        ["absolute border-l border-dashed border-cm-cyan/60", "left:0%;top:84px;height:64px"],
      ]);
    });
    // Started on B: ] is on deck B's row, [ on deck A's.
    withMix(playingMix("B"), () => {
      expect(lines(link()).map(([, style]) => style)).toEqual([
        "left:0%;top:20px;height:64px", `left:0%;width:${out}%;top:84px`, `left:${out}%;top:84px;height:64px`,
      ]);
    }, { A: transport(nextTrack.id, 0, false), B: transport(track.id, 14, true) });
    withMix({ ...playingMix(), window: cutWindow }, () => {
      expect(lines(link()).map(([, style]) => style)).toEqual([
        "left:100%;top:20px;height:64px", "left:0%;width:100%;top:84px", "left:0%;top:84px;height:64px",
      ]);
    });
  });

  test("no link while provisional, idle, or when either track has no structure, no grid or an uncorrected estimate", () => {
    const s = playingMix();
    withMix({ ...s, window: { ...mixWindow, provisional: true } }, () => expect(link()).toBe(""));
    withMix({ ...s, status: "idle" }, () => expect(link()).toBe(""));
    withMix({ ...s, mode: "preview" }, () => expect(link()).toBe(""));
    withMix({ ...s, window: null }, () => expect(link()).toBe(""));
    for (const id of [track.id, nextTrack.id]) {
      withMix(s, () => expect(link()).toBe(""), { structureOf: asked => asked === id ? null : structure });
      withMix(s, () => expect(link()).toBe(""), { structureOf: asked => asked === id ? undefined : structure });
    }
    const estimated = { ...grid, estimated: true, overridden: false };
    for (const changes of [{ grid: null }, { grid: estimated }, { duration: 0 }, { trackId: 9203 }]) {
      withMix(s, () => expect(link()).toBe(""), { A: transport(track.id, 14, true, changes) });
      withMix(s, () => expect(link()).toBe(""), { B: transport(nextTrack.id, 0, false, changes) });
    }
    withMix(s, () => expect(link()).toBe(""), { B: null });
    // The corrected estimate counts bars again.
    withMix(s, () => expect(link()).toContain("data-mix-track-link"), { A: transport(track.id, 14, true, { grid: { ...estimated, overridden: true } }) });
  });

  test("the tracks branch draws the link after both whole-track slots, inside the screen block", () => {
    const panel = source("components/DeckViewSlot.tsx");
    const branch = panel.slice(panel.indexOf('key="whole"'), panel.indexOf("<div data-deck-facts-row"));
    expectOrder(branch, ['{wholeSlot("A")}', '{wholeSlot("B")}', "<MixTrackLink />", "className={hairline}"]);
    expect(panel.match(/<MixTrackLink \/>/g)).toHaveLength(1);
    withMix(playingMix(), () => {
      expectOrder(renderPanel(1050), ['data-deck-whole="A"', 'data-deck-whole="B"', "data-mix-track-link", "data-deck-facts-row"]);
    });
    expect(renderPanel(1050)).not.toContain("data-mix-track-link");
  });

  test("in the display shape the link stays in the screen, above the lanes box and its centre", () => {
    withMix(playingMix(), () => {
      const html = renderPanel(1050, { dockFolded: false, dock: 214 });
      expectOrder(html, ['data-deck-screen="true"', 'data-deck-whole="A"', 'data-deck-whole="B"', "data-mix-track-link",
        "data-deck-lanes-row", 'data-deck-lane="A"', "data-deck-spine", 'data-deck-lane="B"']);
      expect(html).not.toContain("data-deck-facts-row");
    });
  });
});
