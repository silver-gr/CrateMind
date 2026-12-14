import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { MATCH_TIP, NextUpCard } from "../src/components/NextUpCard";
import { UNCERTAIN_KEY_TITLE } from "../src/components/ui/KeyBadge";
import { DECK_DEFAULT_HEIGHT } from "../src/lib/playerLayout";
import { WAVE_DEFAULT_HEIGHT } from "../src/lib/deckView";
import { getDeckPlayState, noteDeckPlaying, resetLastPlayingDeck, subscribeDeckPlayState } from "../src/lib/lastPlayingDeck";
import {
  NEXT_UP_COUNT, NEXT_UP_DEBOUNCE_MS, NEXT_UP_HEIGHT, NEXT_UP_LIMIT, NEXT_UP_RECENT_MS, askNextUp, excludedTracks, forgetNextUp,
  keepAnchor, keepAnswer, keepDirection, keptAnchor, keptAnswer, keptDirection, liveAnchor, loadRefusal, nextUpBody, nextUpFits,
  nextUpKey, nextUpView, resetNextUp, resolveAnchor, sessionDeckLoads, shownSuggestions, withoutRemoved, type NextUpAnchor,
  type NextUpAnswer,
} from "../src/lib/nextUp";
import { DECK_HISTORY_CAP, recordDeckLoad, rememberDeckLoad } from "../src/lib/deckHistory";
import { DEFAULT_PREFS } from "../src/lib/prefs";
import type { Recommendation } from "../src/lib/types";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const ids = (A: number | null, B: number | null) => ({ A, B });
const state = (A: boolean, B: boolean, lastStarted: "A" | "B" | null = null) => ({ playing: { A, B }, lastStarted });
const rec = (track_id: number, extra: Partial<Recommendation> = {}): Recommendation => ({
  track_id, artist: `Artist ${track_id}`, title: `Title ${track_id}`, bpm: 145, key: "8A", personal_status: "approved",
  score: 10, match: 80, style: null, bpm_delta_pct: 0, reasons: [], ...extra,
});

afterEach(() => { resetLastPlayingDeck(); resetNextUp(); });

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
  test("of two playing decks, one just ejected is passed over for the other", () => {
    expect(liveAnchor(state(true, true, "B"), ids(1, null))).toEqual({ from: "A", target: "B", trackId: 1 });
    expect(liveAnchor(state(true, true, "A"), ids(null, 2))).toEqual({ from: "B", target: "A", trackId: 2 });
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
  test("the question changes only with the anchor's track, the target deck, the direction or the profile", () => {
    const a: NextUpAnchor = { from: "A", target: "B", trackId: 1 };
    const key = nextUpKey(a, "free", "dj");
    expect(nextUpKey({ ...a }, "free", "dj")).toBe(key);
    expect(nextUpKey({ ...a, trackId: 3 }, "free", "dj")).not.toBe(key);
    expect(nextUpKey({ from: "B", target: "A", trackId: 1 }, "free", "dj")).not.toBe(key);
    expect(nextUpKey(a, "up", "dj")).not.toBe(key);
    // api.recommend sends the profile and therapy scores without the DJ ratings: a DJ answer is never shown in therapy.
    expect(nextUpKey(a, "free", "therapy")).not.toBe(key);
    expect(nextUpKey(null, "free", "dj")).toBeNull();
  });
  test("a pause asks nothing: the kept anchor gives the same question", () => {
    const live = liveAnchor(state(true, false, "A"), ids(1, 2));
    const paused = resolveAnchor(liveAnchor(state(false, false, "A"), ids(1, 2)), live, ids(1, 2));
    expect(nextUpKey(paused, "hold", "dj")).toBe(nextUpKey(live, "hold", "dj"));
  });
  test("the body is Flow Finder's, with a direction only off «Ελεύθερα»", () => {
    const a: NextUpAnchor = { from: "A", target: "B", trackId: 9 };
    // Byte for byte: no energy_direction key at all on «Ελεύθερα», not even an undefined one.
    expect(JSON.stringify(nextUpBody(a, "free"))).toBe(JSON.stringify({ after_track_id: 9, limit: NEXT_UP_LIMIT }));
    expect("energy_direction" in nextUpBody(a, "free")).toBe(false);
    expect(JSON.stringify(nextUpBody(a, "down"))).toBe(JSON.stringify({ after_track_id: 9, limit: NEXT_UP_LIMIT, energy_direction: "down" }));
  });
  test("the limit asked for is within RecommendQuery.limit's bounds in schemas.py", () => {
    const schema = read("../../backend/app/schemas.py");
    const block = schema.slice(schema.indexOf("class RecommendQuery("));
    const bound = block.match(/\n\s+limit: int = Field\(\d+, ge=(\d+), le=(\d+)\)/);
    if (!bound) throw new Error("UNKNOWN: RecommendQuery.limit's bounds not found in schemas.py");
    expect(NEXT_UP_LIMIT).toBeGreaterThanOrEqual(Number(bound[1]));
    expect(NEXT_UP_LIMIT).toBeLessThanOrEqual(Number(bound[2]));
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

describe("what a half shows", () => {
  test("an answer for the question asked: its failure, «Καμία πρόταση» or its cards", () => {
    expect(nextUpView(false, false, false, 0)).toBe("searching");
    expect(nextUpView(true, false, true, 0)).toBe("failed");
    expect(nextUpView(true, false, false, 0)).toBe("none");
    expect(nextUpView(true, false, false, 3)).toBe("cards");
  });
  test("while a new question is out, an old failure or an empty answer gives way to the search; old cards stay", () => {
    expect(nextUpView(true, true, true, 0)).toBe("searching");
    expect(nextUpView(true, true, false, 0)).toBe("searching");
    expect(nextUpView(true, true, false, 2)).toBe("cards");
  });
});

describe("what is kept for the app's run", () => {
  const answer = (extra: Partial<NextUpAnswer> = {}): NextUpAnswer => ({ key: "1:B:free:dj", anchorTrackId: 1, target: "B", recs: [rec(5), rec(6), rec(7)], failed: false, ...extra });
  test("a good answer and the last anchor are kept across a remount; a failure is not", () => {
    keepAnswer(answer());
    keepAnswer(answer({ key: "x", failed: true, recs: [] }));
    expect(keptAnswer()?.key).toBe("1:B:free:dj");
    keepAnchor({ from: "A", target: "B", trackId: 1 });
    // A remount while deck A is paused: the kept anchor still names its track, so the same question and cards.
    expect(resolveAnchor(liveAnchor(state(false, false, "A"), ids(1, null)), keptAnchor(), ids(1, null))).toEqual({ from: "A", target: "B", trackId: 1 });
  });
  test("a removal takes its tracks out of the cards, and drops the answer and anchor whose track it removed", () => {
    expect(withoutRemoved(answer(), new Set([6]))?.recs.map(r => r.track_id)).toEqual([5, 7]);
    const same = answer();
    expect(withoutRemoved(same, new Set([99]))).toBe(same);
    expect(withoutRemoved(answer(), new Set([1]))).toBeNull();
    expect(withoutRemoved(null, new Set([1]))).toBeNull();
    keepAnswer(answer());
    keepAnchor({ from: "A", target: "B", trackId: 1 });
    forgetNextUp([5]);
    expect(keptAnswer()?.recs.map(r => r.track_id)).toEqual([6, 7]);
    expect(keptAnchor()).not.toBeNull();
    forgetNextUp([1]);
    expect(keptAnswer()).toBeNull();
    expect(keptAnchor()).toBeNull();
  });
  test("forgetRemovedTracks forgets the strip's kept tracks, and the strip follows TRACKS_REMOVED", () => {
    expect(read("../src/lib/removedTracks.ts")).toContain("forgetNextUp(trackIds);");
    expect(read("../src/components/NextUpStrip.tsx")).toContain("window.addEventListener(TRACKS_REMOVED, onRemoved)");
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
    expect(slot).toContain("deckViewHeight(mode, laneHeight, blocks, layout) + (nextUp ? NEXT_UP_HEIGHT : 0)");
    expect(slot).toContain("{nextUp && <NextUpStrip />}");
    // The strip is the only place that asks, and only DeckViewSlot mounts it: off, nothing is rendered or requested.
    const users = ["DeckDock", "MiniPlayer", "DeckFacts", "layout/AppShell"].map(f => read(`../src/components/${f}.tsx`));
    for (const source of users) expect(source).not.toContain("NextUpStrip");
  });
  test("the strip asks only through askNextUp from one effect keyed on the question and a retry, and loads paused and never over a playing deck", () => {
    const strip = read("../src/components/NextUpStrip.tsx");
    expect(strip).toContain("useEffect(() => askNextUp(key, anchorRef.current, direction, api.recommend, setResult), [key, retry]);");
    expect(strip.match(/api\.recommend/g)?.length).toBe(1);
    expect(strip.match(/askNextUp\(/g)?.length).toBe(1);
    expect(strip).toContain("{ play: false, ifIdle: true }");
    expect(strip).toContain("nextUpKey(anchor, direction, profile)");
    // The retry is a click on the failure line only.
    expect(strip.match(/setRetry\(/g)?.length).toBe(1);
    // Only the latest click loads, and none after the strip unmounted.
    expect(strip).toContain("if (seq !== loadSeq.current) return;");
    expect(strip).toContain("useEffect(() => () => { loadSeq.current++; }, []);");
  });
});

describe("the requests askNextUp makes", () => {
  const anchor: NextUpAnchor = { from: "A", target: "B", trackId: 7 };
  const key = nextUpKey(anchor, "free", "dj");
  // A manual clock: `set` records the wait, `run` fires every pending one, `clear` drops one.
  const clock = () => {
    const waits = new Map<number, { run: () => void; ms: number }>();
    let next = 1;
    return {
      waits,
      timers: { set: (run: () => void, ms: number) => { const id = next++; waits.set(id, { run, ms }); return id; }, clear: (id: number) => { waits.delete(id); } },
      fire: () => { const due = [...waits.values()]; waits.clear(); for (const w of due) w.run(); },
    };
  };
  const recommender = (result: Recommendation[] | Error = [rec(1)]) => {
    const bodies: unknown[] = [];
    return { bodies, recommend: (body: unknown) => { bodies.push(body); return result instanceof Error ? Promise.reject(result) : Promise.resolve(result); } };
  };
  const flush = () => new Promise(resolve => setTimeout(resolve, 0));

  test("no question (no deck has played, or the switch is off and nothing mounts) sends nothing and waits for nothing", () => {
    const c = clock();
    const r = recommender();
    const answers: NextUpAnswer[] = [];
    askNextUp(null, null, "free", r.recommend, a => answers.push(a), c.timers)();
    c.fire();
    expect(c.waits.size).toBe(0);
    expect(r.bodies).toHaveLength(0);
    expect(answers).toHaveLength(0);
  });
  test("one request, only after the 600 ms wait, with Flow Finder's body", async () => {
    expect(NEXT_UP_DEBOUNCE_MS).toBe(600);
    const c = clock();
    const r = recommender([rec(1), rec(2)]);
    const answers: NextUpAnswer[] = [];
    askNextUp(key, anchor, "up", r.recommend, a => answers.push(a), c.timers);
    expect(r.bodies).toHaveLength(0);
    expect([...c.waits.values()].map(w => w.ms)).toEqual([NEXT_UP_DEBOUNCE_MS]);
    c.fire();
    await flush();
    expect(r.bodies).toEqual([{ after_track_id: 7, limit: NEXT_UP_LIMIT, energy_direction: "up" }]);
    expect(answers).toEqual([{ key: key as string, anchorTrackId: 7, target: "B", recs: [rec(1), rec(2)], failed: false }]);
  });
  test("a question changed or dropped inside the wait sends nothing (the effect's cleanup)", () => {
    const c = clock();
    const r = recommender();
    const cancel = askNextUp(key, anchor, "free", r.recommend, () => {}, c.timers);
    cancel();
    c.fire();
    expect(r.bodies).toHaveLength(0);
  });
  test("an answer that arrives after the cleanup is dropped", async () => {
    const c = clock();
    const r = recommender();
    const answers: NextUpAnswer[] = [];
    const cancel = askNextUp(key, anchor, "free", r.recommend, a => answers.push(a), c.timers);
    c.fire();
    cancel();
    await flush();
    expect(r.bodies).toHaveLength(1);
    expect(answers).toHaveLength(0);
  });
  test("a remount on the same question reuses the kept answer at once and sends nothing", () => {
    const kept: NextUpAnswer = { key: key as string, anchorTrackId: 7, target: "B", recs: [rec(3)], failed: false };
    keepAnswer(kept);
    const c = clock();
    const r = recommender();
    const answers: NextUpAnswer[] = [];
    askNextUp(key, anchor, "free", r.recommend, a => answers.push(a), c.timers);
    expect(c.waits.size).toBe(0);
    expect(r.bodies).toHaveLength(0);
    expect(answers).toEqual([kept]);
  });
  test("a failure is answered as failed and is not kept, so asking again (the retry) sends one more request", async () => {
    const c = clock();
    const r = recommender(new Error("503"));
    const answers: NextUpAnswer[] = [];
    const onAnswer = (a: NextUpAnswer) => { answers.push(a); keepAnswer(a); };
    askNextUp(key, anchor, "free", r.recommend, onAnswer, c.timers);
    c.fire();
    await flush();
    expect(answers.map(a => a.failed)).toEqual([true]);
    expect(keptAnswer()).toBeNull();
    askNextUp(key, anchor, "free", r.recommend, onAnswer, c.timers);
    c.fire();
    await flush();
    expect(r.bodies).toHaveLength(2);
  });
});

describe("what lasts beyond a remount", () => {
  test("the chosen direction is kept for the app's run and starts on «Ελεύθερα»", () => {
    expect(keptDirection()).toBe("free");
    keepDirection("up");
    expect(keptDirection()).toBe("up");
    resetNextUp();
    expect(keptDirection()).toBe("free");
    const strip = read("../src/components/NextUpStrip.tsx");
    expect(strip).toContain("useState<EnergyDirection>(keptDirection)");
  });
  test("every load of the run counts for four hours, past the 20 the kept list holds", () => {
    let kept: ReturnType<typeof recordDeckLoad> = [];
    const now = 1_000_000_000;
    for (let id = 1; id <= DECK_HISTORY_CAP + 15; id++) {
      kept = recordDeckLoad(kept, id, "A", now - 1000 * id);
      rememberDeckLoad(id, "A", now - 1000 * id);
    }
    expect(kept).toHaveLength(DECK_HISTORY_CAP);
    const out = excludedTracks(ids(null, null), [...kept, ...sessionDeckLoads()], now);
    for (let id = 1; id <= DECK_HISTORY_CAP + 15; id++) expect(out.has(id)).toBe(true);
    // Still four hours, and a removal forgets its ids (they are given out again).
    expect(excludedTracks(ids(null, null), sessionDeckLoads(), now + NEXT_UP_RECENT_MS + 1000 * 40).size).toBe(0);
    forgetNextUp([1, 2]);
    expect(sessionDeckLoads().some(l => l.id === 1 || l.id === 2)).toBe(false);
    expect(read("../src/components/NextUpStrip.tsx")).toContain("[...recentLoads, ...sessionDeckLoads()]");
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
    expect(html).toContain(`data-tip="${MATCH_TIP}"`);
    expect(html).not.toContain(" title=\"Καλλιτέχνης — Τίτλος\"");
  });
  test("the key follows the chosen key format", () => {
    const html = renderToString(<NextUpCard rec={rec(12, { key: "8A" })} target="B" blocked={false} onLoad={() => {}} keyFormat="musical" />);
    expect(html).toContain("Am");
    expect(html).not.toContain(">8A<");
  });
  test("an uncertain key carries «?», a missing title and artist read in Greek, a playing target dims the card", () => {
    const html = renderToString(<NextUpCard rec={rec(3, { title: null, artist: null, key_uncertain: true, match: null })} target="A" blocked onLoad={() => {}} />);
    expect(html).toContain("8A?");
    expect(html).toContain(`data-tip="${UNCERTAIN_KEY_TITLE}"`);
    expect(html).toContain("χωρίς τίτλο");
    expect(html).toContain("—");
    expect(html).toContain('aria-disabled="true"');
  });
});
