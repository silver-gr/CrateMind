// «Ακρόαση από το σημείο»: where a strip click goes (rules R1–R5), its refusals, and the waiter that seeks, reads the
// position back and only then plays, on fake deck transports.
import { afterEach, describe, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import type { AuditionEnv, DeckFacts } from "../src/lib/auditionAt";
import type { DeckId, DeckSlots, LoadOptions } from "../src/lib/player";
import { registerDeckTransport, setTransportOwner, type DeckTransport } from "../src/lib/mix/deckTransport";
import { dispatchMix, getMixSession } from "../src/lib/mix/mixSession";
import { setMidiConnected } from "../src/lib/mixer";
import type { Track } from "../src/lib/types";

// player.tsx pulls in playbackAudio, whose worklet URL import only resolves under Vite (as in deckSlots.test.ts).
mock.module("../src/lib/audio/peak-limiter.worklet.js?worker&url", () => ({ default: "/test/peak-limiter.worklet.js" }));
const { emptySlots, routePlay } = await import("../src/lib/player");
const { auditionPlan, cancelAudition, refusalText, runAudition } = await import("../src/lib/auditionAt");

const track = (id: number) => ({ id, title: `T${id}`, extension: "mp3" }) as Track;
const facts = (f: Partial<DeckFacts> = {}): DeckFacts => ({ ready: true, failed: false, playing: false, owned: false, ...f });
function slotsOf(a: number | null, b: number | null): DeckSlots {
  const s = emptySlots();
  if (a !== null) s.A.track = track(a);
  if (b !== null) s.B.track = track(b);
  return s;
}
const plan = (o: { twoDeck?: boolean; mixing?: boolean; a?: number | null; b?: number | null; A?: Partial<DeckFacts>; B?: Partial<DeckFacts>; last?: DeckId | null }) =>
  auditionPlan(7, {
    twoDeck: o.twoDeck ?? true, mixing: o.mixing ?? false, slots: slotsOf(o.a ?? null, o.b ?? null),
    decks: { A: facts(o.A), B: facts(o.B) }, lastActive: o.last ?? null,
  });

describe("auditionPlan", () => {
  test("single deck: deck A only", () => {
    expect(plan({ twoDeck: false, a: 7, A: { playing: true } })).toEqual({ kind: "seek", deck: "A", mode: "move" });
    expect(plan({ twoDeck: false, a: 7 })).toEqual({ kind: "seek", deck: "A", mode: "play" });
    expect(plan({ twoDeck: false, a: 7, A: { ready: false } })).toEqual({ kind: "seek", deck: "A", mode: "play" });
    expect(plan({ twoDeck: false, a: 7, A: { failed: true } })).toEqual({ kind: "load", deck: "A", mode: "play" });
    expect(plan({ twoDeck: false, a: 3 })).toEqual({ kind: "load", deck: "A", mode: "play" });
    expect(plan({ twoDeck: false })).toEqual({ kind: "load", deck: "A", mode: "play" });
    expect(plan({ twoDeck: false, a: 7, A: { owned: true } })).toEqual({ kind: "refuse", why: "owned", deck: "A" });
  });

  test("two decks, neither playing", () => {
    expect(plan({ a: 3, b: 7 })).toEqual({ kind: "seek", deck: "B", mode: "play" });
    expect(plan({ a: 7, b: 7, last: "A" })).toEqual({ kind: "seek", deck: "B", mode: "play" });
    expect(plan({ a: 7, b: 7, last: "B" })).toEqual({ kind: "seek", deck: "A", mode: "play" });
    expect(plan({ a: 3, b: 7, B: { failed: true } })).toEqual({ kind: "load", deck: "B", mode: "play" });
    const slots = slotsOf(3, 4);
    const route = routePlay(slots, () => false, "A", true)!;
    expect(plan({ a: 3, b: 4, last: "A" })).toEqual({ kind: "load", deck: route.deck, mode: "play" });
    expect(plan({ a: null, b: 4 })).toEqual({ kind: "load", deck: "A", mode: "play" });
    expect(plan({ a: null, b: 4, A: { owned: true } })).toEqual({ kind: "refuse", why: "owned", deck: "A" });
  });

  test("two decks, exactly one playing", () => {
    expect(plan({ a: 7, b: 3, A: { playing: true } })).toEqual({ kind: "refuse", why: "live", deck: "A" });
    expect(plan({ a: 3, b: null, A: { playing: true } })).toEqual({ kind: "load", deck: "B", mode: "cue" });
    expect(plan({ a: 3, b: 7, A: { playing: true } })).toEqual({ kind: "seek", deck: "B", mode: "cue" });
    expect(plan({ a: 3, b: 7, A: { playing: true }, B: { failed: true } })).toEqual({ kind: "load", deck: "B", mode: "cue" });
    expect(plan({ a: 3, b: 4, A: { playing: true } })).toEqual({ kind: "refuse", why: "occupied", deck: "B" });
    expect(plan({ a: 3, b: null, A: { playing: true }, B: { owned: true } })).toEqual({ kind: "refuse", why: "owned", deck: "B" });
    expect(plan({ a: null, b: 3, B: { playing: true } })).toEqual({ kind: "load", deck: "A", mode: "cue" });
  });

  test("both playing, and a mix", () => {
    expect(plan({ a: 3, b: 4, A: { playing: true }, B: { playing: true } })).toEqual({ kind: "refuse", why: "both" });
    expect(plan({ a: 7, mixing: true })).toEqual({ kind: "refuse", why: "mixing" });
  });
});

test("refusalText: the four texts", () => {
  expect(refusalText({ kind: "refuse", why: "live", deck: "A" })).toBe("Το Deck A παίζει αυτό το κομμάτι — άλλαξε θέση από το deck");
  expect(refusalText({ kind: "refuse", why: "occupied", deck: "B" })).toBe("Το Deck B έχει ήδη κομμάτι — δεν αντικαταστάθηκε όσο παίζει το Deck A");
  expect(refusalText({ kind: "refuse", why: "both" })).toBe("Και τα δύο decks παίζουν");
  expect(refusalText({ kind: "refuse", why: "mixing" })).toBe("Τρέχει μίξη — η ακρόαση από τη λίστα δεν είναι διαθέσιμη");
  expect(refusalText({ kind: "refuse", why: "owned", deck: "A" })).toBe("Τρέχει μίξη — η ακρόαση από τη λίστα δεν είναι διαθέσιμη");
});

// A fake deck transport: the fields the waiter reads, and a log of what it was asked to do.
type Fake = { trackId: number | null; ready: boolean; playing: boolean; duration: number; error: unknown; position: number; stuck: boolean; log: string[] };
const offs: Array<() => void> = [];
function fakeDeck(deck: DeckId, f: Partial<Fake> = {}): Fake {
  const state: Fake = { trackId: null, ready: false, playing: false, duration: 300, error: null, position: 0, stuck: false, log: [], ...f };
  offs.push(registerDeckTransport(deck, () => ({
    trackId: state.trackId, ready: state.ready, playing: state.playing, duration: state.duration,
    media: { error: state.error }, position: () => state.position,
    seekTo: (s: number) => { state.log.push(`seek ${s}`); if (!state.stuck) state.position = s; },
    play: () => { state.log.push("play"); state.playing = true; },
  }) as unknown as DeckTransport));
  return state;
}
function envOf(slots: DeckSlots) {
  const tokens = { A: slots.A.token, B: slots.B.token };
  const rec = { loads: [] as Array<[DeckId, number, LoadOptions | undefined]>, unlocks: 0, toasts: [] as string[], tokens };
  const env: AuditionEnv = {
    slots,
    load: (d, t, o) => { rec.loads.push([d, t.id, o]); return true; },
    token: d => tokens[d],
    unlock: () => { rec.unlocks += 1; },
    toast: text => { rec.toasts.push(text); },
  };
  return { env, rec };
}
const poll = () => new Promise(r => setTimeout(r, 70));
function startMix() {
  dispatchMix({ type: "start", id: 999, mode: "set", setId: 1, setTitle: "", tracks: [track(1), track(2)], transitions: [], startIndex: 0, restore: null });
  expect(getMixSession().status).not.toBe("idle");
}

afterEach(() => {
  cancelAudition();
  while (offs.length) offs.pop()!();
  setTransportOwner("A", null);
  setTransportOwner("B", null);
  setMidiConnected(false);
  if (getMixSession().status !== "idle") { dispatchMix({ type: "stop", reason: "test" }); dispatchMix({ type: "stopped" }); }
});

describe("runAudition", () => {
  test("1. seek/play on a ready paused deck acts inside the call: seek, then play", () => {
    const a = fakeDeck("A", { trackId: 7, ready: true });
    const { env, rec } = envOf(slotsOf(7, null));
    expect(runAudition(track(7), 90, env)).toEqual({ kind: "seek", deck: "A", mode: "play" });
    expect(a.log).toEqual(["seek 90", "play"]);
    expect(rec.loads).toEqual([]);
    expect(rec.unlocks).toBe(1);
  });

  test("2. load/play: paused load, nothing until ours and ready, then seek and play", async () => {
    const a = fakeDeck("A", { trackId: 3, ready: true });
    const { env, rec } = envOf(slotsOf(3, null));
    expect(runAudition(track(7), 60, env)).toEqual({ kind: "load", deck: "A", mode: "play" });
    expect(rec.loads).toEqual([["A", 7, { play: false, placed: "seek" }]]);
    await poll();
    expect(a.log).toEqual([]);                          // token still below want
    rec.tokens.A = 1;
    await poll();
    expect(a.log).toEqual([]);                          // still the old track
    a.trackId = 7; a.ready = false;
    await poll();
    expect(a.log).toEqual([]);                          // ours, not ready
    a.ready = true;
    await poll();
    expect(a.log).toEqual(["seek 60", "play"]);
  });

  test("3. a seek that does not land never plays and says so after the tries", async () => {
    const a = fakeDeck("A", { trackId: 7, ready: true, stuck: true });
    const { env, rec } = envOf(slotsOf(7, null));
    runAudition(track(7), 90, env);
    for (let i = 0; i < 24 && rec.toasts.length === 0; i++) await poll();
    expect(a.log).not.toContain("play");
    expect(a.log.filter(l => l.startsWith("seek")).length).toBe(20);
    expect(rec.toasts).toEqual(["Η ακρόαση από το σημείο δεν ξεκίνησε"]);
  }, 10_000);

  test("4. the latest click wins", async () => {
    setMidiConnected(true);
    const a = fakeDeck("A", { trackId: 3, ready: true });
    const b = fakeDeck("B", { trackId: 4, ready: true });
    const first = envOf(slotsOf(3, 4));
    runAudition(track(7), 30, first.env);               // loads on a deck, waits
    const loadedOn = first.rec.loads[0][0];
    const second = envOf(slotsOf(3, 4));
    runAudition(track(8), 40, second.env);              // a newer audition ends the first wait
    first.rec.tokens[loadedOn] += 1;
    const deck = loadedOn === "A" ? a : b;
    deck.trackId = 7;
    await poll();
    expect(deck.log).toEqual([]);
  });

  test("5. a later load, an owner and a mix each end the wait", async () => {
    const a = fakeDeck("A", { trackId: 3, ready: true });
    const later = envOf(slotsOf(3, null));
    runAudition(track(7), 30, later.env);
    later.rec.tokens.A = 2;                             // a later load took the deck
    a.trackId = 7;
    await poll();
    expect(a.log).toEqual([]);

    a.trackId = 3;
    const owned = envOf(slotsOf(3, null));
    runAudition(track(7), 30, owned.env);
    owned.rec.tokens.A = 1;
    setTransportOwner("A", "transition");
    a.trackId = 7;
    await poll();
    setTransportOwner("A", null);
    await poll();
    expect(a.log).toEqual([]);

    a.trackId = 3;
    const mixed = envOf(slotsOf(3, null));
    runAudition(track(7), 30, mixed.env);
    mixed.rec.tokens.A = 1;
    startMix();
    a.trackId = 7;
    await poll();
    dispatchMix({ type: "stop", reason: "test" }); dispatchMix({ type: "stopped" });
    await poll();
    expect(a.log).toEqual([]);
  });

  test("6. a deck found playing is never jumped; a deck started on the other side turns play into cue", async () => {
    const a = fakeDeck("A", { trackId: 3, ready: true });
    const { env, rec } = envOf(slotsOf(3, null));
    runAudition(track(7), 30, env);
    rec.tokens.A = 1;
    a.trackId = 7; a.playing = true;
    await poll();
    expect(a.log).toEqual([]);

    cancelAudition();
    while (offs.length) offs.pop()!();
    setMidiConnected(true);
    const a2 = fakeDeck("A", { trackId: null });
    const b2 = fakeDeck("B", { trackId: null });
    const run2 = envOf(slotsOf(null, null));
    expect(runAudition(track(7), 151, run2.env)).toEqual({ kind: "load", deck: "A", mode: "play" });
    run2.rec.tokens.A = 1;
    b2.playing = true;                                  // the other deck starts during the decode
    a2.trackId = 7; a2.ready = true;
    await poll();
    expect(a2.log).toEqual(["seek 151"]);
    expect(run2.rec.toasts).toEqual(["Φορτώθηκε στο Deck A στο 2:31"]);
  });

  test("7. cue: seeks, never plays, toasts only once landed", async () => {
    setMidiConnected(true);
    fakeDeck("A", { trackId: 3, ready: true, playing: true });
    const b = fakeDeck("B", { trackId: null });
    const loaded = envOf(slotsOf(3, null));
    expect(runAudition(track(7), 151, loaded.env)).toEqual({ kind: "load", deck: "B", mode: "cue" });
    expect(loaded.rec.unlocks).toBe(0);
    loaded.rec.tokens.B = 1;
    await poll();
    expect(loaded.rec.toasts).toEqual([]);
    b.trackId = 7; b.ready = true;
    await poll();
    expect(b.log).toEqual(["seek 151"]);
    expect(loaded.rec.toasts).toEqual(["Φορτώθηκε στο Deck B στο 2:31"]);

    b.log = []; b.position = 0;
    const sought = envOf(slotsOf(3, 7));
    expect(runAudition(track(7), 151, sought.env)).toEqual({ kind: "seek", deck: "B", mode: "cue" });
    expect(b.log).toEqual(["seek 151"]);
    expect(sought.rec.toasts).toEqual(["Deck B στο 2:31"]);
  });

  test("8. move: one seek on the playing single deck, no play, no toast", () => {
    const a = fakeDeck("A", { trackId: 7, ready: true, playing: true });
    const { env, rec } = envOf(slotsOf(7, null));
    expect(runAudition(track(7), 45, env)).toEqual({ kind: "seek", deck: "A", mode: "move" });
    expect(a.log).toEqual(["seek 45"]);
    expect(rec.toasts).toEqual([]);
  });

  test("9. the start is clamped to the deck's duration less 2 s", () => {
    const a = fakeDeck("A", { trackId: 7, ready: true, duration: 100 });
    const { env } = envOf(slotsOf(7, null));
    runAudition(track(7), 150, env);
    expect(a.log).toEqual(["seek 98", "play"]);
  });

  test("10. a refusal toasts, loads and seeks nothing, and leaves a pending wait alone", async () => {
    setMidiConnected(true);
    fakeDeck("A", { trackId: 3, ready: true, playing: true });
    const b = fakeDeck("B", { trackId: null });
    const pending = envOf(slotsOf(3, null));
    runAudition(track(7), 151, pending.env);            // load B, cue
    const refused = envOf(slotsOf(3, null));
    expect(runAudition(track(3), 20, refused.env)).toEqual({ kind: "refuse", why: "live", deck: "A" });
    expect(refused.rec.toasts).toEqual(["Το Deck A παίζει αυτό το κομμάτι — άλλαξε θέση από το deck"]);
    expect(refused.rec.loads).toEqual([]);
    pending.rec.tokens.B = 1;
    b.trackId = 7; b.ready = true;
    await poll();
    expect(b.log).toEqual(["seek 151"]);
  });

  test("11. cancelAudition ends a wait", async () => {
    const a = fakeDeck("A", { trackId: 3, ready: true });
    const { env, rec } = envOf(slotsOf(3, null));
    runAudition(track(7), 30, env);
    cancelAudition();
    rec.tokens.A = 1;
    a.trackId = 7;
    await poll();
    expect(a.log).toEqual([]);
  });
});

test("12. source: a paused load, never an autoplay load or seekWhenLoaded; the Library's handler", () => {
  const source = readFileSync(new URL("../src/lib/auditionAt.ts", import.meta.url), "utf8");
  expect(source).toContain("{ play: false, placed: \"seek\" }");
  expect(source).not.toContain("seekWhenLoaded");
  expect(source).not.toContain("play: true");
  const library = readFileSync(new URL("../src/pages/Library.tsx", import.meta.url), "utf8");
  expect(library).toContain("onPlayAt={(track, seconds) => { void select(track.id); auditionAt(track, seconds); }}");
});
