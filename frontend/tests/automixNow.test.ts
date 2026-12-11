import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { automixNowState, automixPress, pressAutomixNow, type AutomixNowDeps, type AutomixPress } from "../src/lib/mix/automixNow";
import type { DeckTransport } from "../src/lib/mix/deckTransport";
import { dispatchMix, getMixSession, startMixSession, stopMixSession, type MixSession } from "../src/lib/mix/mixSession";
import { AUTOMIX_NOW_TITLE } from "../src/lib/mix/mixStart";
import type { DeckId, DeckSlots } from "../src/lib/player";
import type { Track } from "../src/lib/types";

const track = (id: number, missing = false) => ({ id, missing }) as Track;
const a = track(1), b = track(2), missing = track(3, true);
const restore = { keylock: { A: true, B: false }, range: { A: 0.08, B: 0.16 } };

function resetMix() {
  stopMixSession("test");
  dispatchMix({ type: "stopped" });
}
beforeEach(resetMix);
afterEach(resetMix);

const session = (patch: Partial<MixSession> = {}): MixSession => ({
  ...getMixSession(), status: "idle", mode: "set", setId: null, endless: false, ...patch,
});
const list = { status: "playing", endless: true } as const;
const preview = { ...list, mode: "preview" } as const;
const saved = { ...list, setId: 7 };

describe("the lit state", () => {
  test.each(["loading", "playing", "armed", "transitioning"] as const)("on for an endless list in %s", status => {
    expect(automixNowState(session({ ...list, status }))).toBe("on");
  });
  test("off for a stopped session, ordinary list, saved set or preview", () => {
    for (const patch of [{ endless: true }, { ...list, status: "stopping" } as const, { ...list, endless: false }, saved, preview]) {
      expect(automixNowState(session(patch))).toBe("off");
    }
  });
});

type Decks = Parameters<typeof automixPress>[1];
const facts = (track: Track | null = null, playing = false, ended = false) => ({ track, playing, ended });
const empty = facts();
const loaded = { A: facts(a), B: facts(b) };
const bothPlaying = { A: facts(a, true), B: facts(b, true) };
const refuse = (message: string): AutomixPress => ({ kind: "refuse", message });
const start = (deck: DeckId, track: Track, play: boolean): AutomixPress => ({ kind: "start", deck, track, play });
const emptyRefusal = refuse("Φόρτωσε ένα κομμάτι σε ένα deck και πάτα ξανά.");
const missingRefusal = refuse("Το αρχείο του κομματιού λείπει.");

const decisions: [string, Partial<MixSession>, Decks, DeckId | null, AutomixPress][] = [
  ["live preview", preview, bothPlaying, null, refuse("Τρέχει προεπισκόπηση μετάβασης· σταμάτησέ την πρώτα.")],
  ["live saved set", saved, bothPlaying, null, refuse("Τρέχει μίξη set· σταμάτησέ την πρώτα.")],
  ["live endless list", list, bothPlaying, null, { kind: "stop" }],
  ["live ordinary list", { ...list, endless: false }, bothPlaying, null, { kind: "resume" }],
  ["session stopping", { ...saved, status: "stopping" }, loaded, null, refuse("Η μίξη σταματά· δοκίμασε ξανά σε λίγο.")],
  ["both decks playing", {}, bothPlaying, null, refuse("Παίζουν και τα δύο decks· η αυτόματη μίξη ξεκινά όταν παίζει ένα.")],
  ["only A playing", {}, { ...loaded, A: facts(a, true) }, "B", start("A", a, false)],
  ["only B playing", {}, { ...loaded, B: facts(b, true) }, "A", start("B", b, false)],
  ["last paused deck takes priority", {}, loaded, "B", start("B", b, true)],
  ["A takes priority among paused decks", {}, loaded, null, start("A", a, true)],
  ["last deck ended, use A", {}, { ...loaded, B: facts(b, false, true) }, "B", start("A", a, true)],
  ["last deck empty, use A", {}, { ...loaded, B: empty }, "B", start("A", a, true)],
  ["A ended, use B", {}, { ...loaded, A: facts(a, false, true) }, "A", start("B", b, true)],
  ["neither deck holds a track", {}, { A: empty, B: empty }, null, emptyRefusal],
  ["only track ended", {}, { A: facts(a, false, true), B: empty }, "A", emptyRefusal],
  ["playing deck's file missing", {}, { ...loaded, B: facts(missing, true) }, "A", missingRefusal],
  ["chosen paused deck's file missing", {}, { ...loaded, B: facts(missing) }, "B", missingRefusal],
];

describe("what a press does", () => {
  test.each(decisions)("%s", (_name, patch, decks, lastPlaying, expected) => {
    expect(automixPress(session(patch), decks, lastPlaying)).toEqual(expected);
  });
});

function fakeDeps({ A, B }: Decks, last: DeckId | null = null) {
  const toasts: string[] = [];
  const plays: [DeckId, MixSession["status"]][] = [];
  const slots: DeckSlots = { A: { track: A.track, token: 1, autoPlay: false }, B: { track: B.track, token: 2, autoPlay: false } };
  const transport = (deck: DeckId, { track, playing, ended }: Decks[DeckId]): DeckTransport => ({
    trackId: track?.id ?? null, playing, media: { ended } as DeckTransport["media"],
    engine: null, onEngine: false, ready: true, duration: 200, position: () => 0, rate: 1, grid: null, cues: [],
    bpm: null, trackBpm: null, play: () => { plays.push([deck, getMixSession().status]); }, pause: () => {}, seekTo: () => {},
  });
  const transports = { A: transport("A", A), B: transport("B", B) };
  const deps: AutomixNowDeps = {
    session: getMixSession, slots: () => slots, transport: d => transports[d], lastPlaying: () => last,
    mixer: () => ({ fx: { A: { keylock: true, range: 0.08 }, B: { keylock: false, range: 0.16 } } }),
    toast: message => { toasts.push(message); },
  };
  return { deps, plays, toasts, transports };
}

describe("the synchronous action", () => {
  test("adopts playing B without playing it again or loading anything", () => {
    const { deps, plays } = fakeDeps({ ...loaded, B: facts(b, true) });
    expect(pressAutomixNow(deps)).toEqual(start("B", b, false));
    expect(plays).toEqual([]);
    expect(getMixSession()).toMatchObject({
      currentDeck: "B", status: "loading", mode: "set", setId: null, setTitle: AUTOMIX_NOW_TITLE, endless: true, restore,
    });
    expect(getMixSession().queue).toEqual([{ trackId: b.id, track: b, transition: null }]);
  });

  test("plays a paused deck while the store is still idle, then starts on it", () => {
    const { deps, plays } = fakeDeps(loaded);
    expect(pressAutomixNow(deps)).toEqual(start("A", a, true));
    expect(plays).toEqual([["A", "idle"]]);
    expect(getMixSession()).toMatchObject({ currentDeck: "A", status: "loading", endless: true });
    expect(getMixSession().queue).toEqual([{ trackId: a.id, track: a, transition: null }]);
  });

  test("a loading slot ignores playback and end flags from a different transport track", () => {
    const { deps, transports, plays } = fakeDeps({ A: facts(a, false, true), B: facts(b, true, true) }, "A");
    transports.A.trackId = 99;
    transports.B.trackId = 98;
    expect(pressAutomixNow(deps)).toEqual(start("A", a, true));
    expect(plays).toEqual([["A", "idle"]]);
  });

  test("resumes an ordinary list and stops a lit list without touching playback", () => {
    const { deps, plays, toasts } = fakeDeps(loaded);
    startMixSession({ mode: "set", setId: null, setTitle: "Επιλογή", tracks: [a], transitions: [], startIndex: 0, restore });
    const original = getMixSession();
    expect(pressAutomixNow(deps)).toEqual({ kind: "resume" });
    expect(getMixSession()).toEqual({ ...original, endless: true });
    expect(pressAutomixNow(deps)).toEqual({ kind: "stop" });
    expect(getMixSession()).toEqual({ ...original, endless: true, status: "stopping" });
    expect(plays).toEqual([]);
    expect(toasts).toEqual([]);
  });

  test("toasts a refusal once and leaves the store and playback alone", () => {
    const { deps, plays, toasts } = fakeDeps({ A: empty, B: empty });
    const original = getMixSession();
    expect(pressAutomixNow(deps)).toEqual(emptyRefusal);
    expect(toasts).toEqual(["Φόρτωσε ένα κομμάτι σε ένα deck και πάτα ξανά."]);
    expect(getMixSession()).toBe(original);
    expect(plays).toEqual([]);
  });
});

test("the chip exposes its pressed state and both tooltips, with a synchronous click", () => {
  const source = readFileSync(new URL("../src/components/AutomixBarButton.tsx", import.meta.url), "utf8");
  expect(source).toContain("onClick={toggle}");
  expect(source).toContain('type="button" aria-pressed={on} aria-label={TIP[state]}');
  expect(source).toContain('<Tip side="bottom" text={TIP[state]}>');
  expect(source).toContain("Αυτόματη μίξη: όταν τελειώνει το κομμάτι που παίζει, η επόμενη πρόταση μπαίνει στο άλλο deck με αυτόματη μετάβαση");
  expect(source).toContain("Αυτόματη μίξη ενεργή · πάτα για διακοπή");
  expect(source).toContain("useSyncExternalStore(subscribeMix, readState, readState)");
  const handler = source.match(/\n  function toggle\(\) \{([\s\S]*?)\n  \}/)?.[1];
  expect(handler).toContain("pressAutomixNow(");
  expect(handler).not.toContain("await");
});
