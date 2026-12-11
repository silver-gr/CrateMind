// «Ενέργειες στο τέλος του μέρους» on screen: the chip's texts, the facts row with the switch off and on, and the source pins of
// the places a click queues from.
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
mock.module("../src/lib/audio/peak-limiter.worklet.js?worker&url", () => ({ default: "/test/peak-limiter.worklet.js" }));
mock.module("../src/lib/audio/master-tap.worklet.js?worker&url", () => ({ default: "/test/master-tap.worklet.js" }));
mock.module("../src/lib/audio/masterTap.worker.ts?worker&url", () => ({ default: "/test/masterTap.worker.js" }));
(globalThis as { __MAXIMIZER__?: boolean }).__MAXIMIZER__ = true;
mock.module("virtual:maximizer-engine", () => ({ loadMaximizer: async () => new ArrayBuffer(8), createMaximizer: () => { throw new Error("not stubbed"); } }));
const { DeckFacts } = await import("../src/components/DeckFacts");
const { PreTriggerView } = await import("../src/components/PreTriggerChip");
import { api } from "../src/lib/api";
import type { StretchDeck } from "../src/lib/audio/stretchDeck";
import type { BeatGrid } from "../src/lib/beatGrid";
import { registerDeckTransport, type DeckTransport } from "../src/lib/mix/deckTransport";
import { stopMixSession } from "../src/lib/mix/mixSession";
import { DEFAULT_PREFS, setPref } from "../src/lib/prefs";
import { chipText, chipTitle, type Item } from "../src/lib/preTrigger";
import { cancelAll, getPreTrigger, queuePause } from "../src/lib/preTriggerStore";
import type { StructureSection, TrackStructure } from "../src/lib/trackStructure";
import { forgetStructures, peekTrackStructure } from "../src/lib/trackStructureStore";
import type { Track } from "../src/lib/types";

const src = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
let n = 1;
const item = (kind: Item["kind"], over: Partial<Item> = {}): Item =>
  ({ id: n++, kind, label: "", target: null, source: null, pad: null, at: null, loopRef: null, near: false, otherTrackId: null, ...over });

describe("the chip", () => {
  const view = (items: Item[], deck: "A" | "B" = "A") => {
    const other = deck === "A" ? "B" : "A";
    return renderToString(<PreTriggerView deck={deck} text={chipText(items, other)} title={chipTitle(items, other)} onCancel={() => {}} />);
  };
  test("one jump, a jump and a pause, a start naming the other deck", () => {
    const one = view([item("jump", { label: "Drop 2:31" })]);
    expect(one).toContain("data-pre-trigger");
    expect(one).toContain("Στο τέλος → Drop 2:31");
    expect(one).toContain('aria-label="1. Drop 2:31. Κλικ για ακύρωση, Deck A"');
    expect(view([item("jump", { label: "Drop 2:31" }), item("pause")])).toContain("Στο τέλος → Drop 2:31 +1");
    const start = view([item("start", { label: "Break" })], "B");
    expect(start).toContain("Ξεκινά με το επόμενο μέρος του Deck A · Break");
    expect(start).toContain("Με Sync τα beats κλειδώνουν");
  });
  test("its classes stay on the type scale", () => {
    expect(src("components/PreTriggerChip.tsx")).not.toContain("text-[");
    expect(src("components/PreTriggerChip.tsx")).not.toContain("text-legend");
  });
});

describe("the facts row", () => {
  const BAR = 1.6;
  const grid: BeatGrid = { kind: "straight", anchor: 0, period: 0.4, estimated: false, overridden: false };
  const sec = (startBar: number, bass: boolean): StructureSection => ({ start_s: startBar * BAR, beats: 64, bass, level: 0.5 });
  const structure: TrackStructure = { track_id: 951, version: 4, quality: 0.9, sections: [sec(0, false), sec(16, true), sec(32, false)], anchors: [], phrases: [] };
  const track = { id: 951, title: "T", artist: "", file_name: "t.mp3", bpm: 150 } as unknown as Track;
  const engine = { loop: null, startsAt: null, playbackRate: 1, landsAt: () => 10, positionAt: () => 5, currentTime: 5 } as unknown as StretchDeck;
  const transport = (): DeckTransport => ({
    trackId: 951, engine, media: null, onEngine: true, ready: true, playing: true, rate: 1, position: () => 5, duration: 80, grid, cues: [],
    bpm: 150, trackBpm: 150, play: () => {}, pause: () => {}, seekTo: () => {},
  });
  const undo: (() => void)[] = [];
  beforeEach(() => stopMixSession("test"));   // another file's mix may still be in the store, and nothing queues during one
  afterEach(() => { cancelAll("A"); undo.splice(0).forEach(fn => fn()); forgetStructures([951]); setPref("preTrigger", DEFAULT_PREFS.preTrigger); });
  const facts = () => renderToString(<DeckFacts deck="A" track={track} time={5} duration={80} tempo={150} pitch="0.0%" grid={grid} loop={{ beats: 4, on: false }} keyFormat="camelot" />);

  test("off by default, and off no chip even with an item waiting; on, the chip shows", async () => {
    expect(DEFAULT_PREFS.preTrigger).toBe(false);
    undo.push(registerDeckTransport("A", transport));
    const original = api.getTrackStructure;
    (api as { getTrackStructure: typeof api.getTrackStructure }).getTrackStructure = async (id: number) => ({ ...structure, track_id: id });
    undo.push(() => { (api as { getTrackStructure: typeof api.getTrackStructure }).getTrackStructure = original; });
    peekTrackStructure(951);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(facts()).not.toContain('data-pre-trigger="');
    setPref("preTrigger", true);
    expect(facts()).not.toContain('data-pre-trigger="');
    expect(queuePause("A")).toBe(true);
    expect(getPreTrigger("A").items.length).toBe(1);
    expect(facts()).toContain('data-pre-trigger="');
    setPref("preTrigger", false);
    expect(facts()).not.toContain('data-pre-trigger="');
  });
});

describe("source pins", () => {
  test("DeckFacts: the chip's room rule stands outside the mix helper's", () => {
    const text = src("components/DeckFacts.tsx");
    const rule = text.indexOf('preTriggerOn && "@max-[760px]/facts:[&:has([data-pre-trigger])_[data-facts-loop]]:hidden');
    expect(rule).toBeGreaterThan(0);
    const helper = text.indexOf('mixHelper && "@max-[760px]');
    expect(helper).toBeGreaterThan(0);
    expect(text.slice(helper, rule)).toMatch(/hidden",\s*\n/);
    expect(text).toContain("{preTriggerOn && <PreTriggerChip deck={deck} />}");
  });
  test("CuePads: Shift + click queues right after the Control-click guard", () => {
    expect(src("components/CuePads.tsx")).toMatch(/if \(event\.ctrlKey\) return;\n\s*if \(compact && deck && event\.shiftKey && getPref\("preTrigger"\)\) \{ queuePad\(deck, index\); return; \}/);
  });
  test("StructureMarkers: a menu, a queue or an align never falls through to a seek", () => {
    const text = src("components/StructureMarkers.tsx");
    const at = text.indexOf("tickClick(");
    const seek = text.indexOf("onSeek(point.time_s);", at);
    expect(at).toBeGreaterThan(0);
    const between = text.slice(at, seek);
    for (const what of ["menu", "queue", "align"]) expect(between).toMatch(new RegExp(`if \\(what === "${what}"\\)[^\\n]*return;`));
    // The hooks come before the early return (rules of hooks).
    const early = text.indexOf("if (!structure || !Number.isFinite(duration) || duration <= 0) return null;");
    expect(early).toBeGreaterThan(0);
    expect(text.indexOf('usePref("preTrigger")')).toBeLessThan(early);
    expect(text.indexOf("usePreTrigger(deck ?? null)")).toBeLessThan(early);
  });
  test("Settings names both switches and lists the Shift shortcuts, flat", () => {
    const text = src("pages/Settings.tsx");
    expect(text).toContain('label="Ενέργειες στο τέλος του μέρους"');
    expect(text).toContain('label="Shift + cue pad: άλμα στο τέλος του μέρους"');
    expect(text).toContain("SHIFT_SHORTCUT_HELP.map(");
  });
});
