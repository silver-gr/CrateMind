// The deck and mixer settings of Settings › Decks: each one's pure function, and that the defaults are today's behaviour.
import { beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  CUT_TRAVEL, NEUTRAL_FX, PITCH_RANGE, crossfaderGain, cycleRange, deckGain, getMixer, mixCentreRoom, resetDeckTone, resetMixer, setDeckEq, setDeckFilter,
  setCrossfaderCurve, setDeckKeylock, setDeckPitch, setDeckRangePitch, setDeckTrim, setMixerVolume, setStartPitchRange, subscribeMixer, type MixerState,
} from "../src/lib/mixer";
import { afterLoad, loadStartSeconds, resetsOnLoad, seekWhenLoaded } from "../src/lib/loadSettings";
import { buildBeatGrid, type BeatGrid } from "../src/lib/beatGrid";
import { registerDeckTransport, setTransportOwner, type DeckTransport } from "../src/lib/mix/deckTransport";
import { dispatchMix, getMixSession } from "../src/lib/mix/mixSession";

/** Other test files leave a set mix or a transition owner behind in this shared process: start from an idle deck. */
function idleDecks() {
  resetMixer();
  setTransportOwner("A", null);
  setTransportOwner("B", null);
  if (getMixSession().status !== "idle") { dispatchMix({ type: "stop", reason: "test" }); dispatchMix({ type: "stopped" }); }
}
/** A set mix that has started loading its decks. */
function startMix() {
  const tracks = [{ id: 1, extension: "mp3" }, { id: 2, extension: "mp3" }] as Track[];
  dispatchMix({ type: "start", id: 999, mode: "set", setId: 1, setTitle: "", tracks, transitions: [], startIndex: 0, restore: null });
  expect(getMixSession().status).not.toBe("idle");
}
import type { BeatGridDto, TrackCue } from "../src/lib/types";
import { api } from "../src/lib/api";
import type { LoadOptions } from "../src/lib/player";
import { engage, getFxRack, resetFxRack, setAvailable } from "../src/lib/fxRack";
import type { Track } from "../src/lib/types";
import { DEFAULT_PREFS, setPref } from "../src/lib/prefs";
import { SETTINGS_SECTIONS, matchSettingsSections } from "../src/lib/settingsSections";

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
  test("the setting reaches deckGain through the mixer; main.tsx applies it at start", () => {
    resetMixer();
    setCrossfaderCurve("off");
    expect(deckGain("B", mix(-1))).toBe(1);
    resetMixer();
    expect(deckGain("B", mix(-1))).toBe(0);
    const main = read("../src/main.tsx");
    expect(main.indexOf('setCrossfaderCurve(getPref("crossfaderCurve"))')).toBeGreaterThan(main.indexOf("await loadPreferences()"));
    expect(read("../src/lib/mixer.ts")).not.toMatch(/^import \{[^}]*\} from "\.\/prefs"/m); // types only: no window listener in the audio engine's imports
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
  test("a set mix asks to centre the crossfader only where a deck would be cut: as before for «Ομαλό»", () => {
    expect(mixCentreRoom("smooth")).toBe(0.05);
    const room = mixCentreRoom("cut");
    for (const xf of [-room, room]) for (const d of ["A", "B"] as const) expect(crossfaderGain(d, xf, "cut")).toBeCloseTo(1, 9);
    expect(crossfaderGain("A", room + 0.01, "cut")).toBeLessThan(1);
    expect(mixCentreRoom("off")).toBe(Infinity);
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
  beforeEach(idleDecks);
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
    afterLoad("A", { id: 1 } as Track, undefined);
    expect(getMixer()).toBe(mixer);
    expect(getFxRack()).toBe(fx);
  });
  test("on, a plain load and Phrase Finder's load at a point reset; deck rescue and a set mix's loads do not", () => {
    setPref("resetOnLoad", true);
    try {
      for (const [placed, resets] of [[undefined, true], ["seek", true], ["deck", false]] as const) {
        idleDecks();
        setDeckEq("A", "hi", 0.5);
        afterLoad("A", { id: 1 } as Track, placed);
        expect(getMixer().fx.A.eq.hi, String(placed)).toBe(resets ? 0 : 0.5);
      }
    } finally {
      setPref("resetOnLoad", false);
    }
  });
  test("on, a load onto a deck a transition owns or while a set mix runs does not reset", () => {
    setPref("resetOnLoad", true);
    try {
      setDeckEq("A", "hi", 0.5);
      setTransportOwner("A", "transition");
      afterLoad("A", { id: 1 } as Track, undefined);
      setTransportOwner("A", null);
      expect(getMixer().fx.A.eq.hi).toBe(0.5);
      startMix();
      afterLoad("A", { id: 1 } as Track, undefined);
      expect(getMixer().fx.A.eq.hi).toBe(0.5);
    } finally {
      setPref("resetOnLoad", false);
    }
  });
  test("on, the same track loaded again turns the FX off here; a new track is left to the FX host's own release", () => {
    setPref("resetOnLoad", true);
    const off = registerDeckTransport("A", () => ({ trackId: 1 }) as DeckTransport);
    try {
      setAvailable(true);
      engage("A", "latch");
      afterLoad("A", { id: 2 } as Track, undefined);
      expect(getFxRack().decks.A.on).toBe(true);
      afterLoad("A", { id: 1 } as Track, undefined);
      expect(getFxRack().decks.A.on).toBe(false);
      expect(read("../src/lib/fxRackHost.ts")).toContain("if (!first) releaseNow(unit.deck);");
    } finally {
      off();
      resetFxRack();
      setPref("resetOnLoad", false);
    }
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
    expect(read("../src/lib/useDeckRescue.ts")).toContain('{ play: false, placed: "deck" }');
    expect(read("../src/lib/mix/mixStart.ts").match(/placed: "deck"/g)?.length).toBe(4);
    expect(read("../src/lib/mix/mixSession.ts")).toContain('{ play: false, placed: "deck" }');
    expect(read("../src/pages/PhraseFinder.tsx")).toContain('placed: seconds != null ? "seek" : undefined');
  });

  // The module does not load under bun (it imports the stretch worklet): the rule was driven in Chromium on 2026-12-11.
  test("Deck B's first track moves a paused Deck A to the engine, and nothing that places the decks itself does", () => {
    const player = read("../src/lib/player.tsx");
    expect(player).toContain('if (deck === "B" && !wasTwoDeck && opts.placed !== "deck") moveDeckAToEngine();');
    expect(player).toContain('if (!track || deckIsPlaying("A") || deck?.onEngine || transportOwnerOf("A")) return;');
    expect(player.indexOf("const wasTwoDeck")).toBeLessThan(player.indexOf("const next = loadIntoSlots(slotsRef.current, deck, track, opts"));
  });
});

describe("«Σημείο εκκίνησης στη φόρτωση»", () => {
  beforeEach(idleDecks);
  const cue = (position_ms: number, kind: TrackCue["kind"] = "cue") => ({ id: position_ms, position_ms, kind }) as TrackCue;
  const steady = (anchor_s: number, bpm = 120) => buildBeatGrid({ bpm, straight: true, anchor_s, source: "cratemind" } as BeatGridDto, bpm, null);
  test("the default is the file's start, which is 0 whatever the track holds", () => {
    expect(DEFAULT_PREFS.loadStartPoint).toBe("file");
    expect(loadStartSeconds("file", [cue(12_000)], steady(1.1), 120)).toBe(0);
  });
  test("first cue: the earliest entry or plain cue, never an exit cue; none: the start", () => {
    expect(loadStartSeconds("cue", [cue(64_000), cue(16_500, "entry"), cue(8_000, "exit")], null, null)).toBe(16.5);
    expect(loadStartSeconds("cue", [cue(8_000, "exit")], null, null)).toBe(0);
    expect(loadStartSeconds("cue", [], null, null)).toBe(0);
  });
  test("first beat: the first beat at or after 0:00 of a grid Sync trusts", () => {
    expect(loadStartSeconds("beat", [], steady(1.1), 120)).toBeCloseTo(0.1); // beats every 0.5 s through 1.1 s
    expect(loadStartSeconds("beat", [], steady(-0.01), 120)).toBe(0); // a few ms early counts as 0:00
    const list: BeatGrid = { kind: "list", times: [7.25, 7.75, 8.25, 8.75, 9.25], downIndex: 0, estimated: false, overridden: false };
    expect(loadStartSeconds("beat", [], list, 120)).toBeCloseTo(7.25); // a beat list: its first beat
  });
  test("first beat: no trusted grid (none, a plain estimate, a grid the tempo contradicts) is the start", () => {
    expect(loadStartSeconds("beat", [], null, 120)).toBe(0);
    expect(loadStartSeconds("beat", [], buildBeatGrid(null, 120, 3.3), 120)).toBe(0);
    expect(loadStartSeconds("beat", [], steady(1.1, 120), 140)).toBe(0);
    expect(loadStartSeconds("beat", [], buildBeatGrid(null, 120, 3.3, 3.3), 120)).toBeCloseTo(0.3); // estimate + the user's downbeat
  });

  // A fake deck: its source turns ready and fires loadedmetadata, as MiniPlayer's do.
  function fakeDeck(trackId: number) {
    const media = Object.assign(new EventTarget(), { error: null }) as unknown as DeckTransport["media"];
    const deck = { trackId, ready: false, position: 0, seeks: [] as number[] };
    const off = registerDeckTransport("B", () => ({
      trackId: deck.trackId, ready: deck.ready, media, position: () => deck.position, seekTo: (s: number) => { deck.seeks.push(s); },
    }) as DeckTransport);
    const loaded = () => { deck.ready = true; media!.dispatchEvent(new Event("loadedmetadata")); };
    return { deck, loaded, off };
  }
  const settle = () => new Promise(resolve => setTimeout(resolve, 5));
  test("the deck is moved there when its new source is loaded", async () => {
    const { deck, loaded, off } = fakeDeck(1);
    seekWhenLoaded("B", 2, Promise.resolve(32));
    await settle();
    deck.trackId = 2;
    await settle();
    loaded();
    expect(deck.seeks).toEqual([32]);
    off();
  });
  test("a deck that already moved on, a transition's deck and a newer load are never jumped", async () => {
    const moved = fakeDeck(1);
    seekWhenLoaded("B", 2, Promise.resolve(32));
    moved.deck.trackId = 2; moved.deck.position = 4;
    await settle();
    moved.loaded();
    expect(moved.deck.seeks).toEqual([]);
    moved.off();

    const owned = fakeDeck(1);
    seekWhenLoaded("B", 2, Promise.resolve(32));
    setTransportOwner("B", "transition");
    owned.deck.trackId = 2;
    await settle();
    owned.loaded();
    setTransportOwner("B", null);
    expect(owned.deck.seeks).toEqual([]);
    owned.off();

    const replaced = fakeDeck(1);
    seekWhenLoaded("B", 2, Promise.resolve(32));
    afterLoad("B", { id: 3 } as Track, "deck"); // a later load (here deck rescue's) ends the wait
    replaced.deck.trackId = 2;
    await settle();
    replaced.loaded();
    expect(replaced.deck.seeks).toEqual([]);
    replaced.off();
  });
  test("through player.load's afterLoad: a plain load seeks; deck rescue, a set mix, a load at a point, an owned deck and a running mix never do", async () => {
    const getTrackCues = api.getTrackCues;
    api.getTrackCues = async () => [cue(16_000)];
    setPref("loadStartPoint", "cue");
    try {
      const run = async (setUp: () => void, placed: LoadOptions["placed"], after: () => void) => {
        idleDecks();
        const { deck, loaded, off } = fakeDeck(1);
        setUp();
        afterLoad("B", { id: 2 } as Track, placed);
        after(); // the owner or the mix is gone before the deck loads, so only afterLoad's own check keeps the seek away
        deck.trackId = 2;
        await settle();
        loaded();
        await settle();
        off();
        return deck.seeks;
      };
      const none = () => {};
      expect(await run(none, undefined, none)).toEqual([16]);
      expect(await run(none, "deck", none)).toEqual([]);
      expect(await run(none, "seek", none)).toEqual([]);
      expect(await run(() => setTransportOwner("B", "transition"), undefined, () => setTransportOwner("B", null))).toEqual([]);
      expect(await run(startMix, undefined, idleDecks)).toEqual([]);
    } finally {
      api.getTrackCues = getTrackCues;
      setPref("loadStartPoint", "file");
    }
  });
  test("the same track loaded again waits for the reload instead of seeking the old source", async () => {
    const { deck, loaded, off } = fakeDeck(2);
    deck.ready = true;
    seekWhenLoaded("B", 2, Promise.resolve(16));
    await settle();
    expect(deck.seeks).toEqual([]);
    deck.ready = false;
    await settle();
    loaded();
    expect(deck.seeks).toEqual([16]);
    off();
  });
});

describe("«FILTER με εφέ»", () => {
  test("is off on both decks by default", () => {
    expect(DEFAULT_PREFS.filterFxA).toBe("none");
    expect(DEFAULT_PREFS.filterFxB).toBe("none");
  });

  test("subscribeMixer hears a mixer change until it is removed", () => {
    expect(typeof subscribeMixer).toBe("function");
    let heard = 0;
    const off = subscribeMixer(() => { heard += 1; });
    setDeckFilter("A", 0.2);
    expect(heard).toBeGreaterThan(0);
    off();
    const before = heard;
    setDeckFilter("A", 0.4);
    expect(heard).toBe(before);
    resetMixer();
  });

  test("the host follows the knob only after a poll and on mixer changes, never from follow(), and does nothing when off", () => {
    const host = read("../src/lib/fxRackHost.ts");
    expect(host).toContain('if (choice === "none" && !unit.ff) return;');
    const start = host.indexOf("function follow(unit: Unit)");
    const end = host.indexOf("function releaseFf");
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    expect(host.slice(start, end)).not.toContain("followFilter(");
    expect(host).toContain("if (!units[deck].failed) { pollUnit(units[deck]); followFilter(units[deck]); }");
  });
});

test("the section search finds every new row in «Decks»", () => {
  for (const q of ["crossfader", "απότομο", "εύρος pitch", "μηδενισμός", "σημείο εκκίνησης", "πρώτο beat", "filter με εφέ"]) {
    expect(matchSettingsSections(SETTINGS_SECTIONS, q).map(section => section.id), q).toContain("decks");
  }
});
