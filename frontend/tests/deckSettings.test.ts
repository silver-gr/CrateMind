// The deck and mixer settings of Settings › Decks: each one's pure function, and that the defaults are today's behaviour.
import { beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  CUT_TRAVEL, NEUTRAL_FX, PITCH_RANGE, crossfaderGain, cycleRange, deckGain, getMixer, resetDeckTone, resetMixer, setDeckEq, setDeckFilter,
  setDeckKeylock, setDeckPitch, setDeckRangePitch, setDeckTrim, setMixerVolume, setStartPitchRange, type MixerState,
} from "../src/lib/mixer";
import { afterLoad, resetsOnLoad } from "../src/lib/loadSettings";
import { getFxRack } from "../src/lib/fxRack";
import type { Track } from "../src/lib/types";
import { DEFAULT_PREFS } from "../src/lib/prefs";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const mix = (crossfader: number, a = 1, b = 1): MixerState => ({ volume: { A: a, B: b }, crossfader, midiConnected: false, fx: { A: NEUTRAL_FX, B: NEUTRAL_FX }, master: 1, cueGain: 0.5, cueMix: 0.5, syncLock: null });
const STEPS = Array.from({ length: 41 }, (_, i) => -1 + i * 0.05);

describe("«Crossfader»", () => {
  test("the default is the smooth law, and the gain with default prefs is today's: (1 ∓ xf) clamped to 0..1", () => {
    expect(DEFAULT_PREFS.crossfaderCurve).toBe("smooth");
    for (const xf of STEPS) {
      expect(deckGain("A", mix(xf))).toBe(Math.max(0, Math.min(1, 1 - xf)));
      expect(deckGain("B", mix(xf))).toBe(Math.max(0, Math.min(1, 1 + xf)));
      expect(deckGain("A", mix(xf), "smooth")).toBe(deckGain("A", mix(xf)));
    }
  });
  test("smooth: full in the centre, silent at the other deck's end", () => {
    expect(crossfaderGain("A", 0, "smooth")).toBe(1);
    expect(crossfaderGain("B", 0, "smooth")).toBe(1);
    expect(crossfaderGain("A", 1, "smooth")).toBe(0);
    expect(crossfaderGain("B", -1, "smooth")).toBe(0);
    expect(crossfaderGain("A", 0.5, "smooth")).toBeCloseTo(0.5);
  });
  test("cut: silent at the other deck's end, full a tenth of the travel away from it", () => {
    expect(CUT_TRAVEL).toBe(0.2);
    expect(crossfaderGain("A", 1, "cut")).toBe(0);
    expect(crossfaderGain("B", -1, "cut")).toBe(0);
    expect(crossfaderGain("A", 0.9, "cut")).toBeCloseTo(0.5);
    expect(crossfaderGain("B", -0.9, "cut")).toBeCloseTo(0.5);
    expect(crossfaderGain("A", 0.8, "cut")).toBeCloseTo(1);
    expect(crossfaderGain("B", -0.8, "cut")).toBeCloseTo(1);
    for (const xf of STEPS.filter(x => x <= 0.8 + 1e-9)) expect(crossfaderGain("A", xf, "cut")).toBeCloseTo(1);
    for (const xf of STEPS.filter(x => x >= -0.8 - 1e-9)) expect(crossfaderGain("B", xf, "cut")).toBeCloseTo(1);
  });
  test("off: both decks at full gain wherever it stands; the faders and master still count", () => {
    for (const xf of STEPS) {
      expect(crossfaderGain("A", xf, "off")).toBe(1);
      expect(crossfaderGain("B", xf, "off")).toBe(1);
    }
    expect(deckGain("B", mix(-1, 1, 0.5), "off")).toBeCloseTo(0.25);
  });
  test("a non-finite position is silent, as before", () => {
    expect(crossfaderGain("A", Number.NaN, "smooth")).toBe(0);
    expect(crossfaderGain("A", Number.NaN, "cut")).toBe(0);
  });
  test("transitions never read the crossfader, so they keep their own law under every setting", () => {
    expect(read("../src/lib/mix/transitionRunner.ts")).not.toMatch(/crossfader/i);
  });
  test("the on-screen crossfader is disabled while the setting is «Ανενεργό»", () => {
    const dock = read("../src/components/DeckDock.tsx");
    expect(dock).toContain('const xfOff = xfCurve === "off";');
    expect(dock).toContain("disabled={xfOff}");
  });
});

describe("«Εύρος pitch fader»", () => {
  beforeEach(resetMixer);
  test("the default is ±8%, and applying it leaves the start mixer exactly as before", () => {
    expect(DEFAULT_PREFS.pitchRange).toBe("8");
    expect(PITCH_RANGE).toBe(0.08);
    const before = getMixer();
    setStartPitchRange(DEFAULT_PREFS.pitchRange);
    expect(getMixer()).toBe(before);
    expect(getMixer().fx.A).toBe(NEUTRAL_FX);
  });
  test("an untouched deck starts at the chosen span, and the range button still cycles from there", () => {
    setStartPitchRange("16");
    expect(getMixer().fx.A.range).toBe(0.16);
    expect(getMixer().fx.B.range).toBe(0.16);
    expect(getMixer().fx.A.pitch).toBe(0);
    expect(cycleRange(getMixer().fx.A)?.range).toBe(0.5);
    setStartPitchRange("50");
    expect(getMixer().fx.B.range).toBe(0.5);
    setStartPitchRange("8");
    expect(getMixer().fx.A).toBe(NEUTRAL_FX);
  });
  test("a deck that was touched keeps its own range; an unknown value changes nothing", () => {
    setDeckPitch("A", 0.25);
    setDeckRangePitch("B", 0.5, 0); // the range button, Sync or deck rescue
    setStartPitchRange("16");
    expect(getMixer().fx.A.range).toBe(0.08);
    expect(getMixer().fx.B.range).toBe(0.5);
    const before = getMixer();
    setStartPitchRange("12" as never);
    expect(getMixer()).toBe(before);
  });
  test("main.tsx applies it once the preferences are loaded", () => {
    const main = read("../src/main.tsx");
    expect(main.indexOf('setStartPitchRange(getPref("pitchRange"))')).toBeGreaterThan(main.indexOf("await loadPreferences()"));
  });
});

describe("«Μηδενισμός EQ, FILTER και FX στη φόρτωση»", () => {
  beforeEach(resetMixer);
  const free = { placed: false, owned: false, mixing: false };
  test("off by default; on, only a load nobody places or owns resets", () => {
    expect(DEFAULT_PREFS.resetOnLoad).toBe(false);
    expect(resetsOnLoad(false, free)).toBe(false);
    expect(resetsOnLoad(true, free)).toBe(true);
    expect(resetsOnLoad(true, { ...free, placed: true })).toBe(false); // deck rescue, a set mix or preview, Phrase Finder's seek
    expect(resetsOnLoad(true, { ...free, owned: true })).toBe(false); // a running transition
    expect(resetsOnLoad(true, { ...free, mixing: true })).toBe(false); // a set mix
  });
  test("with the default prefs a load leaves the mixer and the FX exactly as they were", () => {
    setDeckEq("A", "lo", -1);
    setDeckFilter("A", 0.4);
    const mixer = getMixer();
    const fx = getFxRack();
    afterLoad("A", { id: 1 } as Track, false);
    expect(getMixer()).toBe(mixer);
    expect(getFxRack()).toBe(fx);
  });
  test("the reset sets HIGH, MID, LOW and FILTER to neutral and nothing else", () => {
    setDeckEq("B", "hi", 0.5); setDeckEq("B", "mid", -0.3); setDeckEq("B", "lo", -1); setDeckFilter("B", -0.6);
    setDeckTrim("B", 0.25); setDeckPitch("B", 0.1); setDeckRangePitch("B", 0.16, 0.1); setDeckKeylock("B", true); setMixerVolume("B", 0.7);
    const before = getMixer();
    resetDeckTone("B");
    const after = getMixer();
    expect(after.fx.B).toEqual({ ...before.fx.B, eq: { hi: 0, mid: 0, lo: 0 }, filter: 0 });
    expect(after.fx.A).toBe(before.fx.A);
    expect(after.volume).toEqual(before.volume);
    resetDeckTone("B"); // already neutral: no update at all
    expect(getMixer()).toBe(after);
  });
  test("the controller's knobs are absolute: nothing re-applies a knob at the reset, its next move takes over", () => {
    const midi = read("../src/lib/midi.ts");
    expect(midi).toContain('else if (o.control === "eq") setDeckEq(o.deck, o.band, o.value);');
    expect(midi).toContain('else if (o.control === "filter") setDeckFilter(o.deck, o.value);');
    expect(read("../src/lib/loadSettings.ts")).not.toContain("midi");
  });
  test("every caller that places the deck itself says so", () => {
    expect(read("../src/lib/useDeckRescue.ts")).toContain("{ play: false, placed: true }");
    expect(read("../src/lib/mix/mixStart.ts").match(/placed: true/g)?.length).toBe(4);
    expect(read("../src/lib/mix/mixSession.ts")).toContain("{ play: false, placed: true }");
    expect(read("../src/pages/PhraseFinder.tsx")).toContain("placed: seconds != null");
  });
});
