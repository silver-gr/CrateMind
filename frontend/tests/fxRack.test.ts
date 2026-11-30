import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import {
  SAVE_IDLE_MS, controllerAmount, controllerBeats, controllerDisconnected, deckBeatsIndex, deckSlider, engage,
  fxRackFromPrefs, getFxRack, latchHeld, paddle, release, releaseHeld, resetFxRack, saveFxRackNow, selectPreset,
  setAmount, setAvailable, setBeats, setNodeState, setPhraseRelease, setSlider, stepBeats, stepSlider, subscribe,
  toggleFavourite,
} from "../src/lib/fxRack";
import { DEFAULT_FAVOURITES, FX_PRESETS, presetById } from "../src/lib/fxRack/presets";
import { sliderRestX, sliderStep, sliderX } from "../src/lib/fxRack/slider";
import { getPref, resetPrefs, setPref, type FxRackPrefs } from "../src/lib/prefs";

const deck = (d: "A" | "B") => getFxRack().decks[d];

beforeEach(() => {
  resetPrefs();
  resetFxRack();
});
afterEach(() => {
  jest.useRealTimers();
  resetFxRack();
});

describe("state and prefs", () => {
  test("first run: Polyrhythmic Delay on both decks at 0.7, default favourites, phrase release on", () => {
    const s = getFxRack();
    for (const d of ["A", "B"] as const) {
      expect(s.decks[d]).toEqual({ preset: "polyrhythmic-delay", amount: 0.7, beats: {}, sliders: {}, on: false, held: false, releasing: false, tail: false });
    }
    expect(s.favourites).toEqual([...DEFAULT_FAVOURITES]);
    expect(s.phraseRelease).toEqual({ A: true, B: true });
    expect(s.available).toBe(true);
  });

  test("saved prefs are sanitised on read", () => {
    const saved = {
      A: { preset: "nope", amount: 3, beats: { echo: 0, reverb: 1, "tape-echo": 7, gone: 2, "bit-crusher": 0, gate: 1.5 } },
      B: { preset: "roll", amount: Number.NaN, beats: "x" },
      favourites: ["roll", "nope", "roll", 4, "echo"],
      phraseRelease: { A: false, B: "yes" },
    } as unknown as FxRackPrefs;
    const s = fxRackFromPrefs(saved);
    // echo 0 is a non-default choice; reverb 1 is its default; the rest are out of range, unknown or BEATS-less.
    expect(s.decks.A).toMatchObject({ preset: "polyrhythmic-delay", amount: 1, beats: { echo: 0 } });
    expect(s.decks.B).toMatchObject({ preset: "roll", amount: 0.7, beats: {} });
    expect(s.favourites).toEqual(["roll", "echo"]);
    expect(s.phraseRelease).toEqual({ A: false, B: true });
    expect(fxRackFromPrefs({ junk: 1 } as unknown as FxRackPrefs).favourites).toEqual([...DEFAULT_FAVOURITES]);
  });

  test("the store starts from the saved prefs", () => {
    setPref("fxRack", { A: { preset: "echo", amount: 0.4, beats: { echo: 5 } }, B: { preset: "roll", amount: 1, beats: {} },
      favourites: ["echo"], phraseRelease: { A: true, B: false } });
    resetFxRack();
    expect(deck("A")).toMatchObject({ preset: "echo", amount: 0.4, beats: { echo: 5 } });
    expect(deckBeatsIndex(deck("A"))).toBe(5);
    expect(getFxRack().phraseRelease.B).toBe(false);
  });

  test("writes after 500 ms idle, only the persisted fields, with sparse beats", () => {
    jest.useFakeTimers();
    selectPreset("A", "echo");
    setBeats("A", 1);
    setAmount("A", 0.5);
    engage("A", "latch");
    jest.advanceTimersByTime(SAVE_IDLE_MS - 1);
    expect(getPref("fxRack")).toBeNull();
    setAmount("A", 0.6); // restarts the idle wait
    jest.advanceTimersByTime(SAVE_IDLE_MS - 1);
    expect(getPref("fxRack")).toBeNull();
    jest.advanceTimersByTime(1);
    expect(getPref("fxRack")).toEqual({
      A: { preset: "echo", amount: 0.6, beats: { echo: 1 } },
      B: { preset: "polyrhythmic-delay", amount: 0.7, beats: {} },
      favourites: [...DEFAULT_FAVOURITES],
      phraseRelease: { A: true, B: true },
    });
    setBeats("A", 3); // back to the default: the entry disappears
    jest.advanceTimersByTime(SAVE_IDLE_MS);
    expect(getPref("fxRack")?.A.beats).toEqual({});
  });

  test("knob release saves a pending change at once; nothing pending writes nothing", () => {
    jest.useFakeTimers();
    saveFxRackNow();
    expect(getPref("fxRack")).toBeNull();
    setAmount("B", 0.25);
    saveFxRackNow();
    expect(getPref("fxRack")?.B.amount).toBe(0.25);
    expect(jest.getTimerCount()).toBe(0);
  });

  test("live flags never trigger a write", () => {
    jest.useFakeTimers();
    engage("A", "hold");
    latchHeld("A");
    release("A");
    setNodeState("A", { engaged: false, tail: true });
    setAvailable(false);
    expect(jest.getTimerCount()).toBe(0);
  });

  test("amount and BEATS are clamped; presets without BEATS ignore them", () => {
    setAmount("A", 2);
    expect(deck("A").amount).toBe(1);
    setAmount("A", Number.NaN);
    expect(deck("A").amount).toBe(1);
    selectPreset("A", "echo");
    stepBeats("A", 1);
    stepBeats("A", 1);
    stepBeats("A", 1);
    stepBeats("A", 1);
    expect(deckBeatsIndex(deck("A"))).toBe(6);
    setBeats("A", -4);
    expect(deckBeatsIndex(deck("A"))).toBe(0);
    selectPreset("A", "bit-crusher");
    setBeats("A", 2);
    expect(deck("A").beats).toEqual({ echo: 0 });
    selectPreset("A", "nope");
    expect(deck("A").preset).toBe("bit-crusher");
  });

  test("a stored slider that is not a real offset of an effect with a slider reads as the mark", () => {
    const saved = {
      A: { preset: "lowpass", amount: 0.5, beats: {},
        sliders: { lowpass: 0.5, echo: -1, highpass: 0, bandpass: 1.5, lofi: -1.0001, roll: 0.3, reverse: 0.3, nope: 0.2, grinder: "0.4", gate: Number.NaN, reverb: Infinity, "noise-layer": null, "bit-crusher": [0.2] } },
      B: { preset: "echo", amount: 0.5, beats: {}, sliders: "x" },
      favourites: [], phraseRelease: { A: true, B: true },
    } as unknown as FxRackPrefs;
    const s = fxRackFromPrefs(saved);
    // Out of range is dropped, never clamped: a value this file's writer could not have written means the mark.
    expect(s.decks.A.sliders).toEqual({ lowpass: 0.5, echo: -1 });
    expect(s.decks.B.sliders).toEqual({});
    expect(deckSlider(s.decks.A)).toBe(0.5);
    expect(deckSlider(s.decks.B)).toBe(0);
    expect(deckSlider({ ...s.decks.A, preset: "echo" })).toBe(-1);
    expect(deckSlider({ ...s.decks.A, preset: "highpass" })).toBe(0);
    // A preset without a slider reads 0 whatever the record holds.
    expect(deckSlider({ ...s.decks.A, preset: "roll", sliders: { roll: 0.3 } })).toBe(0);
  });

  test("a rack saved before sliders loads with every slider at its mark and saves back as it was", () => {
    jest.useFakeTimers();
    const old: FxRackPrefs = {
      A: { preset: "lowpass", amount: 0.4, beats: { echo: 5 } }, B: { preset: "gate", amount: 1, beats: {} },
      favourites: ["echo", "lowpass"], phraseRelease: { A: true, B: false },
    };
    setPref("fxRack", JSON.parse(JSON.stringify(old)));
    resetFxRack();
    for (const d of ["A", "B"] as const) {
      expect(deck(d).sliders).toEqual({});
      for (const p of FX_PRESETS) expect(deckSlider({ ...deck(d), preset: p.id })).toBe(0);
    }
    // Any save of an untouched rack writes the old shape: no `sliders` key at all.
    setAmount("A", 0.9);
    setAmount("A", 0.4);
    jest.advanceTimersByTime(SAVE_IDLE_MS);
    expect(JSON.stringify(getPref("fxRack"))).toBe(JSON.stringify(old));
    // A slider moved and put back on its mark leaves no trace either.
    setSlider("A", 0.5);
    jest.advanceTimersByTime(SAVE_IDLE_MS);
    expect(getPref("fxRack")?.A).toEqual({ preset: "lowpass", amount: 0.4, beats: { echo: 5 }, sliders: { lowpass: 0.5 } });
    expect("sliders" in getPref("fxRack")!.B).toBe(false);
    setSlider("A", 0);
    jest.advanceTimersByTime(SAVE_IDLE_MS);
    expect(JSON.stringify(getPref("fxRack"))).toBe(JSON.stringify(old));
  });

  test("each effect keeps its own slider on each deck; a move is clamped and saved; the mark is not stored", () => {
    jest.useFakeTimers();
    selectPreset("A", "lowpass");
    setSlider("A", 0.5);
    selectPreset("A", "echo");
    expect(deckSlider(deck("A"))).toBe(0);
    setSlider("A", -0.25);
    selectPreset("B", "lowpass");
    expect(deckSlider(deck("B"))).toBe(0);
    setSlider("B", -3);
    expect(deck("A").sliders).toEqual({ lowpass: 0.5, echo: -0.25 });
    expect(deck("B").sliders).toEqual({ lowpass: -1 });
    selectPreset("A", "lowpass");
    expect(deckSlider(deck("A"))).toBe(0.5);
    setSlider("A", 7);
    expect(deckSlider(deck("A"))).toBe(1);
    // Not a number: ignored. A hair off the mark is the mark, and its entry goes.
    for (const bad of [Number.NaN, Infinity, -Infinity]) setSlider("A", bad);
    expect(deckSlider(deck("A"))).toBe(1);
    setSlider("A", 1e-12);
    expect(deckSlider(deck("A"))).toBe(0);
    expect(deck("A").sliders).toEqual({ echo: -0.25 });
    // A preset without a slider ignores it (Reverse keeps «—»; Roll has BEATS only).
    for (const id of ["reverse", "roll", "polyrhythmic-delay"]) {
      selectPreset("A", id);
      const before = deck("A");
      setSlider("A", 0.5);
      stepSlider("A", 1);
      expect(deck("A")).toBe(before);
    }
    jest.advanceTimersByTime(SAVE_IDLE_MS);
    expect(getPref("fxRack")?.A.sliders).toEqual({ echo: -0.25 });
    expect(getPref("fxRack")?.B.sliders).toEqual({ lowpass: -1 });
    // The same position again changes nothing and schedules no save.
    selectPreset("A", "echo");
    jest.advanceTimersByTime(SAVE_IDLE_MS);
    const same = deck("A");
    setSlider("A", -0.25);
    expect(deck("A")).toBe(same);
    expect(jest.getTimerCount()).toBe(0);
    // The effect being on or off plays no part, and a move never turns it on.
    setSlider("A", 0.1);
    expect(deck("A").on).toBe(false);
  });

  test("a step is 1/40 of the track in the sign of the direction and stops on the mark", () => {
    selectPreset("A", "highpass");
    const sp = presetById("highpass")!.slider!;
    stepSlider("A", 1);
    expect(deckSlider(deck("A"))).toBe(sliderStep(sp, 0, 1));
    expect(sliderX(sp, deckSlider(deck("A"))) - sliderRestX(sp)).toBeCloseTo(1 / 40, 12);
    stepSlider("A", -5);
    expect(deckSlider(deck("A"))).toBe(0);
    stepSlider("A", 0);
    expect(deckSlider(deck("A"))).toBe(0);
    stepSlider("A", -1);
    expect(sliderX(sp, deckSlider(deck("A"))) - sliderRestX(sp)).toBeCloseTo(-1 / 40, 12);
    setSlider("A", 0.5 * sliderStep(sp, 0, -1));
    stepSlider("A", 1);
    expect(deckSlider(deck("A"))).toBe(0);
    expect(deck("A").sliders).toEqual({});
    setSlider("A", 1);
    stepSlider("A", 1);
    expect(deckSlider(deck("A"))).toBe(1);
  });

  test("favourites toggle; unknown ids are ignored", () => {
    toggleFavourite("echo");
    expect(getFxRack().favourites).not.toContain("echo");
    toggleFavourite("echo");
    expect(getFxRack().favourites.at(-1)).toBe("echo");
    toggleFavourite("nope");
    expect(getFxRack().favourites).toHaveLength(DEFAULT_FAVOURITES.length);
  });

  test("subscribers hear changes and slices keep their identity", () => {
    let calls = 0;
    const off = subscribe(() => { calls++; });
    const b = deck("B");
    setAmount("A", 0.1);
    setAmount("A", 0.1);
    expect(calls).toBe(1);
    expect(deck("B")).toBe(b);
    off();
  });
});

describe("hold, latch and phrase release", () => {
  test("a hold becomes a latch on a short press, and a latch releases on the next press", () => {
    selectPreset("A", "echo");
    engage("A", "hold");
    expect(deck("A")).toMatchObject({ on: true, held: true });
    latchHeld("A");
    expect(deck("A")).toMatchObject({ on: true, held: false });
    release("A");
    expect(deck("A")).toMatchObject({ on: false, held: false, releasing: false });
  });

  test("a hold releases at once, even on a phrase preset", () => {
    selectPreset("A", "gate");
    engage("A", "hold");
    release("A");
    expect(deck("A").on).toBe(false);
  });

  test("a latched P preset waits for the phrase beat; a second press releases now", () => {
    selectPreset("A", "gate");
    engage("A", "latch");
    release("A");
    expect(deck("A")).toMatchObject({ on: true, releasing: true });
    release("A");
    expect(deck("A")).toMatchObject({ on: false, releasing: false });
  });

  test("the node ending the effect completes a pending phrase release", () => {
    selectPreset("B", "lift");
    engage("B", "latch");
    release("B");
    setNodeState("B", { engaged: true, tail: true });
    expect(deck("B")).toMatchObject({ on: true, releasing: true, tail: true });
    setNodeState("B", { engaged: false, tail: true });
    expect(deck("B")).toMatchObject({ on: false, releasing: false, tail: true });
    setNodeState("B", { engaged: false, tail: false });
    expect(deck("B").tail).toBe(false);
  });

  test("a stale engaged:false does not turn off a latch that is not releasing", () => {
    engage("A", "latch");
    setNodeState("A", { engaged: false, tail: false });
    expect(deck("A").on).toBe(true);
  });

  test("a latch the node ended by itself (a Φ line, Reverse's cap) turns off, and the next press engages again", () => {
    selectPreset("A", "lift");
    engage("A", "latch");
    setNodeState("A", { engaged: true, tail: false });
    setNodeState("A", { engaged: false, tail: true });
    expect(deck("A")).toMatchObject({ on: false, held: false, releasing: false, tail: true });
    engage("A", "latch");
    expect(deck("A")).toMatchObject({ on: true, releasing: false });
    // A stale engaged:false from the old voice, before the node acknowledges this engage, leaves it on.
    setNodeState("A", { engaged: false, tail: true });
    expect(deck("A").on).toBe(true);
    // A hold stays on while it is held.
    setNodeState("A", { engaged: true, tail: false });
    engage("A", "hold");
    setNodeState("A", { engaged: false, tail: true });
    expect(deck("A")).toMatchObject({ on: true, held: true });
  });

  test("phrase release off, `now`, or a non-P preset release at once; re-engage cancels the wait", () => {
    selectPreset("A", "gate");
    setPhraseRelease("A", false);
    engage("A", "latch");
    release("A");
    expect(deck("A").on).toBe(false);
    setPhraseRelease("A", true);
    engage("A", "latch");
    release("A");
    engage("A", "latch");
    expect(deck("A")).toMatchObject({ on: true, releasing: false });
    release("A", true);
    expect(deck("A").on).toBe(false);
    selectPreset("A", "echo");
    engage("A", "latch");
    release("A");
    expect(deck("A").on).toBe(false);
  });

  test("a preset change while on switches live", () => {
    engage("A", "latch");
    selectPreset("A", "roll");
    expect(deck("A")).toMatchObject({ preset: "roll", on: true });
  });

  test("releaseHeld ends holds and leaves latches", () => {
    engage("A", "hold");
    engage("B", "latch");
    releaseHeld();
    expect(deck("A").on).toBe(false);
    expect(deck("B").on).toBe(true);
  });

  test("unavailable: engage is ignored and both decks turn off", () => {
    engage("A", "latch");
    setNodeState("A", { engaged: true, tail: true });
    setAvailable(false);
    expect(deck("A")).toMatchObject({ on: false, tail: false });
    engage("B", "hold");
    expect(deck("B").on).toBe(false);
    setAvailable(true);
    engage("B", "hold");
    expect(deck("B").on).toBe(true);
  });
});

describe("controller", () => {
  test("paddles: 1 latches, 2 holds, 0 releases (a hold at once)", () => {
    selectPreset("A", "gate");
    paddle("A", 1);
    expect(deck("A")).toMatchObject({ on: true, held: false });
    paddle("A", 0);
    expect(deck("A")).toMatchObject({ on: true, releasing: true });
    paddle("A", 0);
    expect(deck("A").on).toBe(false);
    paddle("A", 2);
    expect(deck("A")).toMatchObject({ on: true, held: true });
    paddle("A", 0);
    expect(deck("A").on).toBe(false);
  });

  test("the Wet/Dry knob is ONE deck's amount, with no pickup and no paddle needed; with no deck it does nothing", () => {
    setAmount("A", 0.2);
    setAmount("B", 0.8);
    controllerAmount(0.1, null); // nothing has played and no FX was turned on
    expect([deck("A").amount, deck("B").amount]).toEqual([0.2, 0.8]);
    controllerAmount(0.1, "B"); // far from the deck's amount: applies like a fader
    expect([deck("A").amount, deck("B").amount]).toEqual([0.2, 0.1]);
    engage("B", "latch");
    controllerAmount(0.6, "A"); // whatever is on: the knob follows the deck it is given
    expect([deck("A").amount, deck("B").amount]).toEqual([0.6, 0.1]);
    controllerAmount(2, "A");
    controllerAmount(Number.NaN, "A");
    expect([deck("A").amount, deck("B").amount]).toEqual([1, 0.1]);
  });

  test("a disconnect ends holds only", () => {
    engage("A", "hold");
    engage("B", "latch");
    controllerDisconnected();
    expect([deck("A").on, deck("B").on]).toEqual([false, true]);
  });

  test("Beats steps ONE deck by the sign of the delta, effect on or off; the other deck keeps its length", () => {
    selectPreset("A", "echo");
    selectPreset("B", "echo");
    const before = deckBeatsIndex(deck("B"));
    controllerBeats(-3, "A");
    expect([deckBeatsIndex(deck("A")), deckBeatsIndex(deck("B"))]).toEqual([2, before]);
    controllerBeats(0, "A");
    controllerBeats(1, null);
    expect([deckBeatsIndex(deck("A")), deckBeatsIndex(deck("B"))]).toEqual([2, before]);
  });

  test("Beats moves the slider in BEATS' place by 1/40 of its track, BEATS elsewhere", () => {
    const lp = presetById("lowpass")!.slider!;
    selectPreset("A", "lowpass");
    selectPreset("B", "lowpass");
    controllerBeats(1, "A");
    expect(deckSlider(deck("A"))).toBe(sliderStep(lp, 0, 1));
    expect(deckSlider(deck("A"))).toBeCloseTo(0.1545, 4);
    expect(deckSlider(deck("B"))).toBe(0);
    expect(deck("A").beats).toEqual({});
    // A bigger delta is still one click; down past the mark stops on it, then goes below.
    controllerBeats(-3, "A");
    expect(deckSlider(deck("A"))).toBe(0);
    controllerBeats(-1, "A");
    expect(deckSlider(deck("A"))).toBe(sliderStep(lp, 0, -1));
    expect(deckSlider(deck("A"))).toBeLessThan(0);
    // 41 clicks take Lowpass from one end to the other: 40 steps and the stop on the mark.
    setSlider("A", -1);
    let clicks = 0;
    for (; deckSlider(deck("A")) < 1 && clicks < 100; clicks++) controllerBeats(1, "A");
    expect(clicks).toBe(41);
    // Every effect whose BEATS place holds the slider takes the knob; it works with the effect on, too.
    for (const p of FX_PRESETS.filter(x => x.slider?.place === "stepper")) {
      selectPreset("B", p.id);
      engage("B", "latch");
      controllerBeats(1, "B");
      expect({ id: p.id, s: deckSlider(deck("B")) }).toEqual({ id: p.id, s: sliderStep(p.slider!, 0, 1) });
      controllerBeats(-1, "B");
      expect(deckSlider(deck("B"))).toBe(0);
      release("B", true);
    }
    // A slider beside BEATS has no controller knob: the knob keeps stepping the length.
    for (const p of FX_PRESETS.filter(x => x.slider?.place === "beside")) {
      selectPreset("A", p.id);
      const index = deckBeatsIndex(deck("A"));
      controllerBeats(index === 0 ? 1 : -1, "A");
      expect({ id: p.id, moved: deckBeatsIndex(deck("A")) !== index, s: deckSlider(deck("A")) }).toEqual({ id: p.id, moved: true, s: 0 });
    }
    // Reverse has neither, and no deck means nothing.
    selectPreset("A", "reverse");
    const reverse = deck("A");
    controllerBeats(1, "A");
    expect(deck("A")).toBe(reverse);
    selectPreset("A", "lowpass");
    const before = deck("A");
    controllerBeats(1, null);
    controllerBeats(Number.NaN, "A");
    controllerBeats(0, "A");
    expect(deck("A")).toBe(before);
  });
});
