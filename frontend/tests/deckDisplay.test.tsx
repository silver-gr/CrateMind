import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";

// These assets are emitted by Vite. Use the same stand-ins as deckFacts.test.tsx.
mock.module("../src/lib/audio/peak-limiter.worklet.js?worker&url", () => ({ default: "/test/peak-limiter.worklet.js" }));
mock.module("../src/lib/audio/master-tap.worklet.js?worker&url", () => ({ default: "/test/master-tap.worklet.js" }));
mock.module("../src/lib/audio/masterTap.worker.ts?worker&url", () => ({ default: "/test/masterTap.worker.js" }));
(globalThis as { __MAXIMIZER__?: boolean }).__MAXIMIZER__ = true;
mock.module("virtual:maximizer-engine", () => ({ loadMaximizer: async () => new ArrayBuffer(8), createMaximizer: () => { throw new Error("not stubbed"); } }));
const { DeckFacts } = await import("../src/components/DeckFacts");
const { DeckInfo } = await import("../src/components/DeckHeader");
const { MixPointView } = await import("../src/components/MixPointChip");
import { UNCERTAIN_KEY_TITLE } from "../src/components/ui/KeyBadge";
import { api } from "../src/lib/api";
import { isPurePlaying, setPurePlaying } from "../src/lib/audio/purePlayState";
import { buildBeatGrid } from "../src/lib/beatGrid";
import {
  DISPLAY_WIDTH, getDeckClocks, getDeckKeys, getDeckTempos, publishDeckKey,
  subscribeDeckClock, subscribeDeckKey, subscribeDeckTempo,
} from "../src/lib/deckFacts";
import { registerDeckTransport } from "../src/lib/mix/deckTransport";
import { getMixer, setDeckKeylock, setDeckKeyShift } from "../src/lib/mixer";
import { getPrefs, setPref } from "../src/lib/prefs";
import { PURE_PLAYING_TIP } from "../src/lib/purePlayText";
import { forgetStructures, peekTrackStructure } from "../src/lib/trackStructureStore";
import type { Track } from "../src/lib/types";

type FactsProps = Parameters<typeof DeckFacts>[0];
const track: Track = { id: 9613, absolute_path: "/synthetic/a.wav", file_name: "a.wav", extension: "wav", title: "Συνθετικό", artist: "Δοκιμή", key_text: "8A", missing: false, play_count: 0, modified_time: 1764500000 };
// The same 150 BPM grid and phrase structure as deckFacts.test.tsx.
const grid = buildBeatGrid({ bpm: 150, straight: true, anchor_s: 0, first_downbeat_index: 0, beats: null }, null, null)!;
const section = (startBar: number, bars: number, bass: boolean) => ({ start_s: startBar * 1.6, beats: bars * 4, bass, level: bass ? 0.8 : 0.3 });
const sections = [section(0, 16, false), section(16, 32, true), section(48, 16, false), section(64, 32, true), section(96, 8, false)];
const facts: FactsProps = { deck: "A", track, time: 228, duration: 480, tempo: 145, pitch: "-0.7%", grid, loop: { beats: 4, on: false }, keyFormat: "camelot" };
const transport = <><button data-playback-toggle>Αναπαραγωγή</button><button aria-pressed={false}>SYNC ×2</button></>;
const display = (props: Partial<FactsProps> = {}) => renderToString(
  <DeckFacts {...facts} variant="display" transport={transport} {...props} />,
).replaceAll("<!-- -->", "");

let prefs: ReturnType<typeof getPrefs>;
beforeEach(() => {
  prefs = getPrefs();
  setPref("mixPointHelper", false);
  setPref("preTrigger", false);
  setPref("overviewBlocks", false);
  setPref("factsPartView", "phrase");
});
afterEach(() => {
  setPref("mixPointHelper", prefs.mixPointHelper);
  setPref("preTrigger", prefs.preTrigger);
  setPref("overviewBlocks", prefs.overviewBlocks);
  setPref("factsPartView", prefs.factsPartView);
  forgetStructures([track.id]);
});

const tag = (html: string, marker: string) => html.match(/<[^/!][^>]*>/g)?.find(open => open.includes(marker)) ?? "";

for (const deck of ["A", "B"] as const) {
  test(`deck ${deck}: display rows, readouts, and both width forms in the inline markup`, () => {
    const props = { deck, mirrored: deck === "B", onArtist: () => {}, status: <i data-loading />, lit: true };
    const html = display(props);
    const row = renderToString(<DeckFacts {...facts} {...props} />);
    const labels = ["Συνθετικό", "Δοκιμή", "data-loading", "Χρόνος αναπαραγωγής", "Υπόλοιπο χρόνου", ">8A<", "Tempo", "data-playback-toggle", "SYNC ×2", "Loop, Deck", "LOOP 4"];
    const positions = labels.map(label => html.indexOf(label));
    expect(positions.every((at, i) => at > -1 && (i === 0 || at > positions[i - 1]))).toBe(true);
    expect(html).toContain(`data-deck-display="${deck}" role="group" aria-label="Οθόνη Deck ${deck}"`);
    expect(html).toContain("size-7.5 shrink-0 rounded-md");
    expect(html).toContain("shadow-[0_0_0_2px_color-mix(in_oklch,var(--deck)_70%,transparent)");
    expect(html).toContain("v=1764500000&amp;size=60");
    expect(html).toContain('title="Δοκιμή · εμφάνιση στα Αρχεία"');
    for (const markup of [html, row]) {
      expect(markup).toMatch(new RegExp(`aria-label="Υπόλοιπο χρόνου, Deck ${deck}"[^>]*>-4:12<`));
      expect(markup).toMatch(new RegExp(`aria-label="Tempo, Deck ${deck}"[^>]*>145\\.0<`));
      expect(markup).toContain(">8A<");
      expect(markup).toContain(">-0.7%<");
    }
    const rows = html.match(/<div class="flex (?:h-7\.5 )?min-w-0 shrink-0 items-center justify-between gap-2[^"]*">/g) ?? [];
    expect(rows).toHaveLength(4);
    for (const line of rows) expect(line.includes("flex-row-reverse text-right")).toBe(deck === "B");
    expect(tag(html, "Υπόλοιπο χρόνου")).toContain("text-3xl");
    expect(tag(html, "Υπόλοιπο χρόνου")).toContain("@max-[256px]/display:text-2xl");
    for (const label of ["Μισό μήκος loop", "Διπλό μήκος loop"]) {
      expect(tag(html, `aria-label="${label}`)).toContain("@max-[256px]/display:hidden");
    }
    const controls = tag(html, "[&amp;_[data-playback-toggle]]:size-8");
    expect(controls).toContain("flex shrink-0 items-center gap-1");
    expect(controls).toContain("[&amp;_[data-playback-toggle]_svg]:size-3.5");
    expect(controls).toContain("@max-[256px]/display:[&amp;_button[aria-pressed]]:px-1.5");
    expect(controls.includes("flex-row-reverse")).toBe(deck === "B");
    expect(html).toMatch(/hidden has-\[\*\]:flex flex-wrap items-center gap-1[^"]*"><\/div>/);
    expect(html).not.toContain("@container/facts");
    expect(html).not.toContain("/facts:");
    expect(html).not.toContain("data-deck-facts-half");
    expect(tag(display({ ...props, time: 449 }), "Υπόλοιπο χρόνου")).not.toContain("text-cm-rose");
    expect(tag(display({ ...props, time: 450 }), "Υπόλοιπο χρόνου")).toContain("text-cm-rose");
  });
}

test("both key formats in the tip; key shift, uncertainty and pure playback remain legible", () => {
  const previous = getMixer().fx.A;
  const pure = isPurePlaying("A");
  setDeckKeyShift("A", 1);
  setPurePlaying("A", true);
  try {
    const html = display({ track: { ...track, key_text: null, key_analyzed: "8A" }, keyFormat: "both", pitch: "0.0%", onEngine: true, playing: true });
    expect(html).toMatch(/data-tip="3A · A#m"[^>]*>3A</);
    expect(html).toMatch(/data-key-shift[^>]*data-tip="Μετατόπιση τονικότητας \+1: το αρχικό key είναι 8A · Am"[^>]*>↑1</);
    expect(tag(html, "data-key-unsure")).toContain(`aria-label="${UNCERTAIN_KEY_TITLE}"`);
    expect(tag(html, "data-pure-play")).toContain(`aria-label="0.0%, ${PURE_PLAYING_TIP}"`);
    expect(tag(html, "data-pure-play")).toContain(`data-tip="${PURE_PLAYING_TIP}"`);
  } finally {
    setPurePlaying("A", pure);
    setDeckKeyShift("A", previous.keyShift);
    setDeckKeylock("A", previous.keylock);
  }
});

test("phrase place and countdown keep their numbers; the part name remains in their tip in compact form", async () => {
  const request = spyOn(api, "getTrackStructure").mockResolvedValue({
    track_id: track.id, version: 4, quality: 0.9, sections, anchors: [16 * 1.6, 64 * 1.6], phrases: Array.from({ length: 13 }, (_, i) => i * 8 * 1.6),
  });
  try {
    peekTrackStructure(track.id);
    await Promise.resolve();
    await Promise.resolve();
    expect(peekTrackStructure(track.id)?.sections).toEqual(sections);
    const place = display({ time: 20.5 * 1.6 });
    expect(tag(place, "data-facts-place")).toContain('data-tip="Bar 5 από 16 της φράσης · Κύριο μέρος · 28 bars ως το Break"');
    expect(tag(place, "data-facts-part-name")).toContain("@max-[256px]/display:hidden");
    setPref("factsPartView", "countdown");
    const countdown = display({ time: 20.5 * 1.6 });
    expect(tag(countdown, "data-facts-next-part")).toContain('data-tip="Bars μέχρι το επόμενο μέρος: Break"');
    expect(tag(countdown, "data-facts-part-name")).toContain("@max-[256px]/display:hidden");
    expect(countdown).toMatch(/data-facts-next-part[^>]*>.*>28<.*>bars<.*→ Break</);
  } finally { request.mockRestore(); }
});

test("the helper uses one line, keeps the cue and chevron, and drops the exit target when compact", () => {
  const html = renderToString(<MixPointView deck="B" display
    state={{ count: { lead: "Ξεκίνα σε", count: "44", unit: "bars", tone: "plain" }, title: "Στο Κλείσιμο" }}
    cue={{ title: "Cue για drop", onCue: () => {} }} target={{ label: "Κλείσιμο", onStep: () => {} }}
    returns={<button data-bass-returns />} />);
  const cue = tag(html, "data-mix-point-cue");
  expect(cue).toContain('aria-label="Cue για drop, Deck B"');
  expect(cue).not.toContain("hidden");
  expect(html).toContain("data-bass-returns");
  expect(html).toContain('class="text-xs font-medium text-cm-muted hidden">Ξεκίνα σε');
  expect(html).toMatch(/text-sm font-bold leading-4[^>]*>44</);
  expect(tag(html, "data-mix-point-target")).toContain("max-w-16");
  expect(tag(html, "data-mix-point-target")).toContain("@max-[256px]/display:hidden");
  expect(html).not.toContain("flex-col");
});

test("a key shift offer keeps the short command and its full explanation", () => {
  const previous = getDeckKeys().B;
  publishDeckKey("B", { key: "9A", shift: 0 });
  // 3A clashes with 9A, and the first compatible step is up to 10A.
  try {
    const html = display({ onEngine: true, track: { ...track, key_text: "3A" } });
    expect(tag(html, "data-key-shift-offer")).toContain("ταιριάζει");
    expect(html).toContain("+1 → 10A</button>");
    expect(html).not.toContain("> ταιριάζει</span>");
  } finally { publishDeckKey("B", previous); }
});

test("the stack drops its time row and FX hairline; only B's display FX line clears the fold button", () => {
  for (const deck of ["A", "B"] as const) {
    const html = renderToString(<DeckInfo deck={deck} mirrored={deck === "B"} track={track} time={228} duration={480} timeRow={false} transport={transport} />);
    expect(html).not.toContain("data-deck-time-row");
    expect(html).not.toContain("data-playback-toggle");
    expect(tag(html, "data-deck-info")).toContain("flex-col gap-2");
    expect(tag(html, "data-deck-info")).not.toContain("/player:gap-3");
    const fx = tag(html, `aria-label="Εφέ Deck ${deck}"`);
    expect(fx).not.toContain("before:");
    expect(fx.includes("pr-3")).toBe(deck === "B");
  }
});

test("MiniPlayer reserves one publisher and one overview and clamps the correct dock height", () => {
  const source = readFileSync(new URL("../src/components/MiniPlayer.tsx", import.meta.url), "utf8");
  expect(source).toContain("const factsPortal = twoDeck && (");
  expect(source).toContain('variant={deckDisplay ? "display" : "row"} slot={deckDisplay ? displaySlot : view.facts}');
  expect(source.match(/<DeckFacts\b/g)).toHaveLength(1);
  expect(source.match(/<DeckOverview\b/g)).toHaveLength(1);
  expect(source).toContain("playerDockHeight(height, twoDeck, tracksDock)");
  expect(source).toContain("data-deck-display-slot style={{ width: DISPLAY_WIDTH }}");
  expect(DISPLAY_WIDTH).toBe("clamp(204px, 100cqw - 452px, 260px)");
});

// Like playHistoryBody.test.tsx, use a small in-memory host for React's commits, with element
// operations for the real portals. The host gives no layout, CSS, playback or network behaviour.
class ElementHost extends EventTarget {
  readonly nodeType = 1;
  readonly namespaceURI = "http://www.w3.org/1999/xhtml";
  readonly tagName: string;
  readonly attributes = new Map<string, string>();
  readonly children: (ElementHost | object)[] = [];
  readonly style = { setProperty() {} };
  textContent = "";
  constructor(readonly ownerDocument: EventTarget, name = "div") {
    super();
    this.tagName = name.toUpperCase();
  }
  setAttribute(name: string, value: string) { this.attributes.set(name, value); }
  removeAttribute(name: string) { this.attributes.delete(name); }
  appendChild(node: object) { this.children.push(node); }
  removeChild(node: object) { this.children.splice(this.children.indexOf(node), 1); }
}

async function withRoot(run: (root: ReturnType<typeof createRoot>, makeSlot: () => ElementHost) => Promise<void>) {
  const document = Object.assign(new EventTarget(), {
    nodeType: 9, activeElement: null,
    createElement(name: string) { return new ElementHost(document, name); },
    createElementNS(_ns: string, name: string) { return new ElementHost(document, name); },
    createTextNode(value: string) { return { nodeType: 3, nodeValue: value }; },
  });
  const window = Object.assign(new EventTarget(), { document, HTMLIFrameElement: class {}, setTimeout, clearTimeout });
  const globals = { document, window, IS_REACT_ACT_ENVIRONMENT: true };
  const saved = Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  const makeSlot = () => new ElementHost(document);
  const root = createRoot(makeSlot() as unknown as Element);
  try {
    await run(root, makeSlot);
  } finally {
    try { await act(async () => root.unmount()); }
    finally {
      for (const [key, descriptor] of saved) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
      }
    }
  }
}

test("the same mounted publisher survives row → absent slot → display → folded row, and clears on unmount", async () => {
  setPref("mixPointHelper", true);
  const request = spyOn(api, "getTrackStructure").mockResolvedValue(null);
  const unregister = registerDeckTransport("A", () => ({
    trackId: track.id, ready: true, playing: true, onEngine: false, engine: null, media: null, rate: 1,
    position: () => facts.time, duration: facts.duration, grid, cues: [], bpm: 145, trackBpm: 145,
    play() {}, pause() {}, seekTo() {},
  }));
  const tempos: ReturnType<typeof getDeckTempos>["A"][] = [];
  const keys: ReturnType<typeof getDeckKeys>["A"][] = [];
  const clocks: ReturnType<typeof getDeckClocks>["A"][] = [];
  // Subscribe directly so a null and replacement in the same commit cannot be batched away.
  const unsubs = [
    subscribeDeckTempo(() => tempos.push(getDeckTempos().A)),
    subscribeDeckKey(() => keys.push(getDeckKeys().A)),
    subscribeDeckClock(() => clocks.push(getDeckClocks().A)),
  ];
  try {
    await withRoot(async (root, makeSlot) => {
      const row = makeSlot(), screen = makeSlot(), folded = makeSlot();
      const render = (variant: FactsProps["variant"], slot: ElementHost | null, time: number) => act(async () => {
        root.render(<DeckFacts {...facts} playing compact variant={variant} slot={slot as unknown as HTMLElement | null} time={time} />);
      });
      const has = (slot: ElementHost, attribute: string) =>
        slot.children.some(node => node instanceof ElementHost && node.attributes.has(attribute));
      await render("row", row, 228);
      expect(has(row, "data-deck-facts-half")).toBe(true);
      await render("display", null, 229);
      expect(row.children).toHaveLength(0);
      await render("display", screen, 230);
      expect(has(screen, "class")).toBe(true);
      expect((screen.children[0] as ElementHost).children.some(node => node instanceof ElementHost && node.attributes.has("data-deck-display"))).toBe(true);
      await render("row", folded, 231);
      expect(screen.children).toHaveLength(0);
      expect(has(folded, "data-deck-facts-half")).toBe(true);
      expect(tempos).toEqual([145]);
      expect(keys).toEqual([{ key: "8A", shift: 0 }]);
      expect(clocks).toEqual([228, 229, 230, 231].map(time => ({ time, playing: true })));
      await act(async () => root.render(null));
      expect(folded.children).toHaveLength(0);
      expect(tempos).toEqual([145, null]);
      expect(keys).toEqual([{ key: "8A", shift: 0 }, { key: null, shift: 0 }]);
      expect(clocks.at(-1)).toBeNull();
      expect(clocks).toHaveLength(5);
    });
  } finally {
    for (const unsub of unsubs) unsub();
    unregister();
    request.mockRestore();
  }
});
