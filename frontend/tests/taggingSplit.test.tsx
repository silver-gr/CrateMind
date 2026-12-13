import { afterEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { cycleFocus, focusBrowseList, getFocusedBrowseId, holdBrowseFocus, registerBrowseList, resetBrowseForTests, syncBrowseCursor } from "../src/lib/browseTarget";
import { snapshot } from "../src/lib/deckTelemetry";
import { createMidiState, decodeMidi } from "../src/lib/midi";
import { performMidiAction } from "../src/lib/midiActions";
import { emptyNowPlaying, stepNowPlaying } from "../src/lib/nowPlaying";
import { emptyOpenPlays, isTaggingScreen, stepPlayHistory, type PlayAction } from "../src/lib/playHistory";
import { applyRemotePrefs, DEFAULT_PREFS, getPref } from "../src/lib/prefs";
import { setTaggingShown } from "../src/lib/taggingMode";
import type { Track } from "../src/lib/types";

const source = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");

test("the rating section is named and its hidden split is inert; the shell supplies main", () => {
  const queue = source("pages/TaggingQueue.tsx");
  expect(queue).not.toMatch(/<main\b|:\s*"main"/);
  expect(queue).toContain('inert={embedded && !splitVisible}');
  expect(queue).toContain('<section data-tagging-scroll={embedded || undefined}');
  expect(queue).toContain('aria-label={embedded ? "Αξιολόγηση" : "Χαρακτηρισμός κομματιών"}');
  expect(source("components/layout/AppShell.tsx")).toMatch(/<main\b/);
});

afterEach(() => {
  setTaggingShown(false);
  resetBrowseForTests();
});

test("the split defaults to the set and unknown saved choices fall back to it", () => {
  expect(DEFAULT_PREFS.librarySplitPart).toBe("set");
  const previous = getPref("librarySplitPart");
  try {
    applyRemotePrefs({ librarySplitPart: "tag" });
    expect(getPref("librarySplitPart")).toBe("tag");
    applyRemotePrefs({ librarySplitPart: "unknown" as never });
    expect(getPref("librarySplitPart")).toBe("set");
    expect(source("lib/prefs.ts")).toContain('librarySplitPart: stored?.librarySplitPart === "tag" ? "tag" : "set"');
  } finally {
    applyRemotePrefs({ librarySplitPart: previous });
  }
});

test("the standalone tagging page keeps its header, queue management, and resizable right rail", () => {
  const queue = source("pages/TaggingQueue.tsx");
  const header = queue.slice(queue.indexOf("{!embedded && <PageHeader"), queue.indexOf('<div className="flex min-h-0 flex-1">'));
  expect(header).toMatch(/<PageHeader\s+icon=\{ClipboardCheck\}\s+title="Χαρακτηρισμός tracks"/);
  expect(header).toContain("{queuePosition}");
  expect(header).toContain("{queueNavigation}");
  expect(header).toContain("{queueManagement}");
  expect(queue).toContain('embedded ? "p-4 wrap-anywhere" : "p-6"');
  const rail = queue.slice(queue.indexOf("function TaggingQueueRail"));
  expect(rail).toContain('usePagePanel("right", "Πληκτρολόγιο και στοιχεία track", "πλαϊνού panel", !panelHidden, () => setPanelHidden(!panelHidden));');
  expect(rail).toMatch(/<PageRail>\s*<div[\s\S]*?<ResizeHandle[\s\S]*?ariaLabel="Αλλαγή πλάτους δεξιού panel"[\s\S]*?<aside data-rail-cards[^>]*>\s*\{children\}/);
  expect(source("app/App.tsx")).toContain('<Route path="/tag" element={<TaggingQueue />} />');
});

test("the embedded queue shows one set of controls, progress, and inline help with the Library still owning the rail", () => {
  const queue = source("pages/TaggingQueue.tsx");
  const embedded = queue.slice(queue.indexOf("<header data-tagging-split-head"), queue.indexOf("</header>"));
  expect(embedded).toContain("Αξιολόγηση");
  expect(embedded).toContain("Όσο είναι ανοιχτή η Αξιολόγηση, τα plays δεν καταγράφονται στο «Ιστορικό».");
  expect(embedded).not.toContain("{queueControls}");
  expect(embedded).toContain("{queuePosition}");
  expect(embedded).toContain("{queueNavigation}");
  expect(embedded).toContain("{queueManagement}");
  for (const style of ["cm-page-header", "panel-head-edge", "bg-cm-bg", "px-4 pt-3.5 pb-4"]) expect(embedded).toContain(style);
  expect(queue).toMatch(/\{embedded && splitVisible && \(\s*<header data-tagging-split-head/);
  expect(queue.indexOf("</header>", queue.indexOf("<header data-tagging-split-head"))).toBeLessThan(queue.indexOf("<section data-tagging-scroll"));
  expect(queue).toMatch(/const queueNavigation = \([\s\S]*?Προηγούμενο[\s\S]*?Επόμενο/);
  expect(queue).toMatch(/const queueManagement = \([\s\S]*?Διαχείριση ουράς[\s\S]*?filters\.map[\s\S]*?Τυχαία σειρά[\s\S]*?\{embedded && [\s\S]*?\{folderSelect\}/);
  expect(queue).toMatch(/<section data-tagging-scroll[\s\S]*?scroll-fade-y[\s\S]*?\{!embedded && queueControls\}/);
  expect(queue).toContain('aria-label="Από φάκελο"');
  expect(queue).toMatch(/const queuePosition = \([\s\S]*?Απομένουν[\s\S]*?counts\.position[\s\S]*?progressLine\(progress\.done, progress\.total\)/);
  expect(queue).toMatch(/\) : emptyQueue\}\s*\{embedded && <aside data-tagging-inline-cards>\{railCards\}<\/aside>\}/);
  expect(queue).toContain("{!embedded && <TaggingQueueRail>{railCards}</TaggingQueueRail>}");
  expect(queue.slice(0, queue.indexOf("function TaggingQueueRail"))).not.toContain('usePagePanel("right"');
  expect(queue).toContain('embedded ? "@min-[60rem]/tagging:grid-cols-2" : "xl:grid-cols-2"');
});

test("the visibility walk gates keys and all four tagging-mode readers and resumes play history", () => {
  const library = source("pages/Library.tsx");
  const queue = source("pages/TaggingQueue.tsx");
  expect(library).toContain('const tagShown = splitShown && splitPart === "tag";');
  expect(library).toContain("<TaggingQueue embedded shown={tagShown} />");
  expect(library).toContain("if (inView || tagShown) return;");
  expect(library).toContain("{!inView && !tagShown && <span aria-hidden data-list-keys");
  expect(queue).toMatch(/if \(!splitVisible\) return;\s*setTaggingShown\(true\);[\s\S]*?return \(\) => \{\s*setTaggingShown\(false\);[\s\S]*?\}, \[splitVisible\]/);
  expect(queue).toContain("const canRate = useCallback(() => !embedded || taggingShown(), [embedded]);");
  expect(queue).toMatch(/function onKey\(e: KeyboardEvent\) \{\s*if \(!isTaggingScreen\(window\.location\.pathname\).*return;/);
  expect(queue).toContain("if (isCueJumpKey(k, e.shiftKey, hasPlaybackKeyOwner())) return;");
  for (const path of ["lib/usePlayHistory.ts", "lib/useNowPlaying.ts"]) {
    expect(source(path)).toContain("!isTaggingScreen(pathRef.current)");
  }
  expect(source("lib/midi.ts")).toContain('tagRoute: window.location.pathname === "/tag" || taggingShown()');

  let time = 0;
  let open = emptyOpenPlays();
  let playing = emptyNowPlaying();
  const log: PlayAction[] = [];
  for (const [phase, visible] of [["shown", true], ["narrow", false], ["shown again", true], ["closed", false]] as const) {
    setTaggingShown(visible);
    expect([phase, isTaggingScreen("/library"), snapshot().tagRoute]).toEqual([phase, visible, visible]);
    expect(isTaggingScreen("/tag")).toBe(true);
    const previousHeardMs = open.A?.heardMs ?? 0;
    for (let tick = 0; tick < 17; tick++) {
      time += 1_000;
      const sample = { deck: "A" as const, trackId: 1, regTrackId: 1, token: 1, playing: true };
      const step = stepPlayHistory(open, [{ ...sample, audible: true, currentTime: time / 1_000 }], time, 1_000, !isTaggingScreen("/library"));
      open = step.open;
      log.push(...step.actions);
      const nowPlaying = stepNowPlaying(playing, [{ ...sample, gain: 1 }], time, 1_000, true, !isTaggingScreen("/library"));
      playing = nowPlaying.state;
      if (visible) expect(nowPlaying.write).toBeNull();
    }
    expect(open.A?.heardMs).toBe(previousHeardMs + (visible ? 0 : 16_000));
  }
  expect(log).toEqual([expect.objectContaining({ kind: "create", trackId: 1 })]);
});

test("focus holds against pointer/wheel requests and a focus cycle, then knob and Load use the queue row", () => {
  const track = (id: number): Track => ({
    id, file_name: `${id}.wav`, absolute_path: `/fixture/${id}.wav`, extension: "wav", play_count: 0, missing: false,
  });
  const first = track(7), next = track(8);
  const selected: number[] = [];
  registerBrowseList("library", () => ({ rows: () => [track(100)], onCursor: () => {} }));
  const hideQueue = registerBrowseList("tagging-queue", () => ({
    rows: () => [first, next], onCursor: row => selected.push(row.id),
  }));
  syncBrowseCursor("tagging-queue", first.id);
  const release = holdBrowseFocus("tagging-queue");
  focusBrowseList("library"); // both pointerdown and wheel call this
  cycleFocus();
  expect(getFocusedBrowseId()).toBe("tagging-queue");

  const loaded: number[] = [];
  const player = {
    playRouted: () => {}, eject: () => {}, deckIsPlaying: () => false,
    load: (_deck: string, row: Track) => { loaded.push(row.id); return true; },
  };
  const midi = createMidiState();
  const messages: [number, [number, number, number]][] = [
    [0, [0xbf, 0x00, 0x01]], [1, [0x9f, 0x02, 0x7f]], [2, [0x8f, 0x02, 0x00]],
  ];
  for (const [now, bytes] of messages) {
    for (const output of decodeMidi(bytes, midi, { tagRoute: true, now })) {
      if (output.kind === "action") performMidiAction(output.action, player);
    }
  }
  expect(selected).toEqual([next.id]);
  expect(loaded).toEqual([next.id]);

  release();
  hideQueue();
  cycleFocus();
  expect(getFocusedBrowseId()).toBe("library");
});
