import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { NextUpCard } from "../src/components/NextUpCard";
import { DECK_DEFAULT_HEIGHT } from "../src/lib/playerLayout";
import { WAVE_DEFAULT_HEIGHT } from "../src/lib/deckView";
import { getDeckPlayState, noteDeckPlaying, resetLastPlayingDeck, subscribeDeckPlayState } from "../src/lib/lastPlayingDeck";
import {
  NEXT_UP_COUNT, NEXT_UP_HEIGHT, NEXT_UP_LIMIT, NEXT_UP_RECENT_MS, excludedTracks, liveAnchor, loadRefusal, nextUpBody,
  nextUpFits, nextUpKey, resolveAnchor, shownSuggestions, type NextUpAnchor,
} from "../src/lib/nextUp";
import { DEFAULT_PREFS } from "../src/lib/prefs";
import type { Recommendation } from "../src/lib/types";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const ids = (A: number | null, B: number | null) => ({ A, B });
const state = (A: boolean, B: boolean, lastStarted: "A" | "B" | null = null) => ({ playing: { A, B }, lastStarted });
const rec = (track_id: number, extra: Partial<Recommendation> = {}): Recommendation => ({
  track_id, artist: `Artist ${track_id}`, title: `Title ${track_id}`, bpm: 145, key: "8A", personal_status: "approved",
  score: 10, match: 80, style: null, bpm_delta_pct: 0, reasons: [], ...extra,
});

afterEach(resetLastPlayingDeck);

describe("which deck the cards are for", () => {
  test("the playing deck is the anchor and the other deck the target", () => {
    expect(liveAnchor(state(true, false, "A"), ids(1, 2))).toEqual({ from: "A", target: "B", trackId: 1 });
    expect(liveAnchor(state(false, true, "B"), ids(1, 2))).toEqual({ from: "B", target: "A", trackId: 2 });
    // The target may be empty: the cards are what to load there.
    expect(liveAnchor(state(true, false, "A"), ids(1, null))).toEqual({ from: "A", target: "B", trackId: 1 });
  });
  test("with both decks playing, the one that started last is the anchor (its track is the newer one)", () => {
    expect(liveAnchor(state(true, true, "B"), ids(1, 2))).toEqual({ from: "B", target: "A", trackId: 2 });
    expect(liveAnchor(state(true, true, "A"), ids(1, 2))).toEqual({ from: "A", target: "B", trackId: 1 });
  });
  test("no deck playing, or a playing deck with no track, is no anchor", () => {
    expect(liveAnchor(state(false, false, "A"), ids(1, 2))).toBeNull();
    expect(liveAnchor(state(true, false, "A"), ids(null, 2))).toBeNull();
  });
  test("a pause keeps the last anchor while its deck still holds its track; an eject or a new load drops it", () => {
    const before: NextUpAnchor = { from: "A", target: "B", trackId: 1 };
    expect(resolveAnchor(null, before, ids(1, 2))).toEqual(before);
    expect(resolveAnchor(null, before, ids(null, 2))).toBeNull();
    expect(resolveAnchor(null, before, ids(7, 2))).toBeNull();
    expect(resolveAnchor(null, null, ids(1, 2))).toBeNull();
    const live: NextUpAnchor = { from: "B", target: "A", trackId: 2 };
    expect(resolveAnchor(live, before, ids(1, 2))).toEqual(live);
  });
});

describe("when the strip asks", () => {
  test("the question changes only with the anchor's track, the target deck or the direction", () => {
    const a: NextUpAnchor = { from: "A", target: "B", trackId: 1 };
    const key = nextUpKey(a, "free");
    expect(nextUpKey({ ...a }, "free")).toBe(key);
    expect(nextUpKey({ ...a, trackId: 3 }, "free")).not.toBe(key);
    expect(nextUpKey({ from: "B", target: "A", trackId: 1 }, "free")).not.toBe(key);
    expect(nextUpKey(a, "up")).not.toBe(key);
    expect(nextUpKey(null, "free")).toBeNull();
  });
  test("a pause asks nothing: the kept anchor gives the same question", () => {
    const live = liveAnchor(state(true, false, "A"), ids(1, 2));
    const paused = resolveAnchor(liveAnchor(state(false, false, "A"), ids(1, 2)), live, ids(1, 2));
    expect(nextUpKey(paused, "hold")).toBe(nextUpKey(live, "hold"));
  });
  test("the body is Flow Finder's, with a direction only off «Ελεύθερα»", () => {
    const a: NextUpAnchor = { from: "A", target: "B", trackId: 9 };
    expect(nextUpBody(a, "free")).toEqual({ after_track_id: 9, limit: NEXT_UP_LIMIT });
    expect(nextUpBody(a, "down")).toEqual({ after_track_id: 9, limit: NEXT_UP_LIMIT, energy_direction: "down" });
    expect(NEXT_UP_LIMIT).toBeLessThanOrEqual(96); // RecommendQuery.limit's bound
  });
  test("the deck play store tells its listeners only of a real change", () => {
    let calls = 0;
    const stop = subscribeDeckPlayState(() => { calls++; });
    const first = getDeckPlayState();
    noteDeckPlaying("A", false);
    expect(calls).toBe(0);
    expect(getDeckPlayState()).toBe(first);
    noteDeckPlaying("A", true);
    expect(calls).toBe(1);
    expect(getDeckPlayState()).toEqual({ playing: { A: true, B: false }, lastStarted: "A" });
    noteDeckPlaying("A", true);
    expect(calls).toBe(1);
    noteDeckPlaying("B", true);
    expect(getDeckPlayState()).toEqual({ playing: { A: true, B: true }, lastStarted: "B" });
    stop();
    noteDeckPlaying("B", false);
    expect(calls).toBe(2);
  });
});

describe("what the cards leave out", () => {
  test("the decks' tracks and the loads of the last four hours", () => {
    const now = 10 * NEXT_UP_RECENT_MS;
    const loads = [{ id: 5, deck: "A" as const, at: now - 60_000 }, { id: 6, deck: "B" as const, at: now - NEXT_UP_RECENT_MS - 1 }];
    expect([...excludedTracks(ids(1, 2), loads, now)].sort()).toEqual([1, 2, 5]);
    expect([...excludedTracks(ids(null, null), [], now)]).toEqual([]);
  });
  test("three cards in the recommender's order, after the left-out tracks", () => {
    const recs = [1, 2, 3, 4, 5, 6].map(id => rec(id));
    expect(shownSuggestions(recs, new Set([2, 4])).map(r => r.track_id)).toEqual([1, 3, 5]);
    expect(shownSuggestions(recs, new Set()).length).toBe(NEXT_UP_COUNT);
    expect(shownSuggestions(recs.slice(0, 2), new Set([1])).map(r => r.track_id)).toEqual([2]);
  });
  test("a load is refused onto a playing deck, a deck in a transition and during a set mix, in Greek", () => {
    expect(loadRefusal("B", { targetPlaying: false, targetOwned: false, mixRunning: false })).toBeNull();
    expect(loadRefusal("B", { targetPlaying: true, targetOwned: false, mixRunning: false })).toBe("Το Deck B παίζει — δεν φορτώθηκε");
    expect(loadRefusal("A", { targetPlaying: false, targetOwned: true, mixRunning: false })).toBe("Το Deck A είναι σε μετάβαση — δεν φορτώθηκε");
    expect(loadRefusal("A", { targetPlaying: false, targetOwned: false, mixRunning: true })).toBe("Τρέχει μίξη set — δεν φορτώθηκε");
  });
});

describe("where it stands", () => {
  test("only beside the lanes or the facts row, and only when the page keeps its height: never from the lanes", () => {
    const dock = DECK_DEFAULT_HEIGHT;
    // 40 top bar + 262 dock + 320 panel + 240 page = 862: the strip's 46 px need a 908 px window.
    expect(nextUpFits(907, dock, "full", WAVE_DEFAULT_HEIGHT)).toBe(false);
    expect(nextUpFits(908, dock, "full", WAVE_DEFAULT_HEIGHT)).toBe(true);
    expect(nextUpFits(2000, dock, "compact", WAVE_DEFAULT_HEIGHT)).toBe(false);
    expect(nextUpFits(2000, dock, "hidden", WAVE_DEFAULT_HEIGHT)).toBe(false);
    expect(nextUpFits(700, dock, "headers", WAVE_DEFAULT_HEIGHT)).toBe(true);
    expect(NEXT_UP_HEIGHT).toBe(46);
  });
  test("off by default, and with it off the panel mounts no strip and adds no height", () => {
    expect(DEFAULT_PREFS.deckNextUp).toBe(false);
    const slot = read("../src/components/DeckViewSlot.tsx");
    expect(slot).toContain('const nextUp = nextUpOn && nextUpFits(');
    expect(slot).toContain("deckViewHeight(mode, laneHeight) + (nextUp ? NEXT_UP_HEIGHT : 0)");
    expect(slot).toContain("{nextUp && <NextUpStrip />}");
    // The strip is the only place that asks, and only DeckViewSlot mounts it: off, nothing is rendered or requested.
    const users = ["DeckDock", "MiniPlayer", "DeckFacts", "layout/AppShell"].map(f => read(`../src/components/${f}.tsx`));
    for (const source of users) expect(source).not.toContain("NextUpStrip");
  });
  test("the strip asks only from an effect keyed on the question, after the debounce, and loads paused and never over a playing deck", () => {
    const strip = read("../src/components/NextUpStrip.tsx");
    expect(strip).toContain("}, [key]);");
    expect(strip).toContain("NEXT_UP_DEBOUNCE_MS");
    expect(strip).toContain("{ play: false, ifIdle: true }");
    expect(strip.match(/api\.recommend\(/g)?.length).toBe(1);
  });
});

describe("a card", () => {
  test("shows the cover, title, artist, match, BPM and key, and names its deck", () => {
    const html = renderToString(<NextUpCard rec={rec(12, { title: "Τίτλος", artist: "Καλλιτέχνης", match: 87.4, bpm: 144.6, key: "8A" })} target="B" blocked={false} onLoad={() => {}} />);
    expect(html).toContain("Τίτλος");
    expect(html).toContain("Καλλιτέχνης");
    expect(html).toContain("87%");
    expect(html).toContain("145");
    expect(html).toContain("8A");
    expect(html).toContain('aria-label="Φόρτωση στο Deck B: Καλλιτέχνης — Τίτλος"');
    expect(html).toContain('data-track-id="12"');
    expect(html).not.toContain("aria-disabled");
  });
  test("an uncertain key carries «?», a missing title and artist read in Greek, a playing target dims the card", () => {
    const html = renderToString(<NextUpCard rec={rec(3, { title: null, artist: null, key_uncertain: true, match: null })} target="A" blocked onLoad={() => {}} />);
    expect(html).toContain("8A?");
    expect(html).toContain("χωρίς τίτλο");
    expect(html).toContain("—");
    expect(html).toContain('aria-disabled="true"');
  });
});
