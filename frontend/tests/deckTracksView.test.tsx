import { describe, expect, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import type { ComponentProps, ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import DeckViewSlot from "../src/components/DeckViewSlot";
import { PhraseMeterView } from "../src/components/PhraseMeterStrip";
import { WholeTrackRow } from "../src/components/WholeTrackRow";
import { PartStrip, type PartStripProps } from "../src/components/structure/PartStrip";
import { buildBeatGrid } from "../src/lib/beatGrid";
import {
  TOP_BAR_HEIGHT, TRACKS_LANE_DEFAULT, TRACKS_METER_MIN_ROW,
  deckViewHeight, deckViewLayoutOf, deckViewMode, fittedWaveHeight, getDeckSlots, setDeckView,
  type DeckViewMode,
} from "../src/lib/deckView";
import { nextUpFits } from "../src/lib/nextUp";
import * as blockSeek from "../src/lib/phraseBlockSeek";
import { phraseBlocks } from "../src/lib/phraseBlocks";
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

function renderPanel(innerHeight: number, collapsed = false) {
  const saved = Object.getOwnPropertyDescriptor(globalThis, "window");
  const oldLayout = getPref("deckViewLayout"), oldCollapsed = getPref("deckViewCollapsed");
  const oldMeter = getPref("phraseMeter"), oldNextUp = getPref("deckNextUp");
  Object.defineProperty(globalThis, "window", { configurable: true, value: { innerHeight } });
  try {
    setPref("deckViewLayout", "tracks");
    setPref("deckViewCollapsed", collapsed);
    setPref("phraseMeter", true);
    setPref("deckNextUp", false);
    return renderToStaticMarkup(<DeckViewSlot dockHeight={DOCK} onHeight={() => {}} position="top" />);
  } finally {
    setPref("deckViewLayout", oldLayout);
    setPref("deckViewCollapsed", oldCollapsed);
    setPref("phraseMeter", oldMeter);
    setPref("deckNextUp", oldNextUp);
    if (saved) Object.defineProperty(globalThis, "window", saved);
    else Reflect.deleteProperty(globalThis, "window");
  }
}

test("whole-track slots, facts and lanes are in order; folding keeps the whole tracks", () => {
  const full = renderPanel(1050);
  const headers = renderPanel(1050, true);
  expect(full).toContain('data-deck-view-layout="tracks"');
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
  expect(TRACKS_METER_MIN_ROW).toBe(1256);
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
