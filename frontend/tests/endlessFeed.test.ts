import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { FEED_COPY, FEED_EXCLUDE_MAX, FEED_LIMIT, FEED_TRIES, pickNext, runEndlessFeed, wantsFeed, type FeedDeps } from "../src/lib/mix/endlessFeed";
import { TO_LOAD, dispatchMix, getMixSession, setMixEndless, startMixSession, stopMixSession } from "../src/lib/mix/mixSession";
import type { SetTransition } from "../src/lib/transitions/types";
import type { Track } from "../src/lib/types";

const track = (id: number, over: Partial<Track> = {}): Track => ({ id, title: `T${id}`, file_name: `t${id}.mp3`, missing: false, ...over }) as Track;
const restore = { keylock: { A: false, B: false }, range: { A: 0.08, B: 0.08 } };
const blend = (from: number, to: number): SetTransition => ({
  id: null, set_id: 0, from_track_id: from, to_track_id: to, persisted: false, resolved_preset: "blend", reasons: [], updated_at: null,
  preset: "auto", bars: 8, volume_curve: "overlap", eq_curve: "three_band", filter_curve: "none", loop_beats: null,
  out_anchor_s: null, in_anchor_s: null, tempo_match: true,
});
const settle = () => new Promise(resolve => setTimeout(resolve, 0));
const queueIds = () => getMixSession().queue.map(q => q.trackId);

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

type Body = { after_track_id: number; limit: number; exclude_ids: number[] };
/** Stub deps: each recommend call waits on its own answer; tracks 1–99 exist, 50 has no file. */
function stubs(over: Partial<FeedDeps> = {}) {
  const asks: { body: Body; answer: ReturnType<typeof deferred<{ track_id: number }[]>> }[] = [];
  const toasts: string[] = [];
  const resolved: [number, number][] = [];
  const deps: FeedDeps = {
    recommend: body => { const answer = deferred<{ track_id: number }[]>(); asks.push({ body, answer }); return answer.promise; },
    getTrack: async id => (id === 404 ? Promise.reject(new Error("gone")) : track(id, { missing: id === 50 })),
    excluded: () => new Set([70, 71]),
    resolve: async (a, b) => { resolved.push([a, b]); return blend(a, b); },
    toast: message => { toasts.push(message); },
    ...over,
  };
  return { deps, asks, toasts, resolved };
}

/** A list session ([1, 2]) cut back to its first track: playing the last one. */
function lastTrack(o: { endless?: boolean; plain?: boolean; setId?: number | null; mode?: "set" | "preview" } = {}) {
  startMixSession({
    mode: o.mode ?? "set", setId: o.setId === undefined ? null : o.setId, setTitle: "Επιλογή", tracks: [track(1), track(2)], transitions: [],
    startIndex: 0, restore, plain: o.plain, endless: o.endless ?? true,
  });
  dispatchMix({ type: "setChanged", tracks: [track(1)], transitions: [] });
}

let dispose: (() => void) | null = null;
const feed = (deps: FeedDeps) => { dispose = runEndlessFeed(deps); };
afterEach(() => {
  dispose?.();
  dispose = null;
  stopMixSession("test");
  dispatchMix({ type: "stopped" });
});

describe("when the feed asks", () => {
  test("never for a saved set's mix, a list mix without endless, a preview, or while a next track exists", () => {
    const { deps, asks } = stubs();
    feed(deps);
    lastTrack({ setId: 7 });
    expect(getMixSession().endless).toBe(false);
    lastTrack({ endless: false });
    lastTrack({ mode: "preview" });
    startMixSession({ mode: "set", setId: null, setTitle: "x", tracks: [track(1), track(2)], transitions: [], startIndex: 0, restore, endless: true });
    expect(wantsFeed(getMixSession())).toBe(false);
    expect(asks).toEqual([]);
  });

  test("once per (session, last track), with every id the queue held and the next-up exclusions, never the current one", async () => {
    const { deps, asks } = stubs();
    feed(deps);
    lastTrack();
    expect(asks.length).toBe(1);
    const body = asks[0].body;
    expect(body.after_track_id).toBe(1);
    expect(body.limit).toBe(FEED_LIMIT);
    expect(body.exclude_ids).toContain(2); // left the queue, still held once
    expect(body.exclude_ids).toContain(70);
    expect(body.exclude_ids).toContain(71);
    expect(body.exclude_ids).not.toContain(1);
    // store changes while in flight ask nothing more
    dispatchMix({ type: "ready", deck: "A" });
    setMixEndless(true);
    expect(asks.length).toBe(1);
    asks[0].answer.resolve([{ track_id: 9 }]);
    await settle();
    expect(queueIds()).toEqual([1, 9]);
    dispatchMix({ type: "ready", deck: "A" });
    expect(asks.length).toBe(1);
  });

  test("the exclusions are capped at 2,000 ids", async () => {
    const many = new Set(Array.from({ length: 2_500 }, (_, i) => 1_000 + i));
    let body: Body | null = null;
    await pickNext(1, new Set([1]), { recommend: async b => { body = b; return []; }, getTrack: async id => track(id), excluded: () => many });
    expect(body!.exclude_ids.length).toBe(FEED_EXCLUDE_MAX);
    expect(body!.exclude_ids).not.toContain(1);
  });
});

describe("pickNext", () => {
  test("skips seen, excluded and missing-file tracks and stops after FEED_TRIES fetched candidates", async () => {
    const fetched: number[] = [];
    const deps = {
      recommend: async () => [{ track_id: 1 }, { track_id: 3 }, { track_id: 70 }, { track_id: 50 }, { track_id: 404 }, { track_id: 51 }, { track_id: 52 }],
      getTrack: async (id: number) => { fetched.push(id); if (id === 404) throw new Error("gone"); return track(id, { missing: id === 50 || id === 51 }); },
      excluded: () => new Set([70]),
    };
    expect(await pickNext(1, new Set([1, 3]), deps)).toBeNull();
    expect(fetched).toEqual([50, 404, 51]);
    expect(fetched.length).toBe(FEED_TRIES);
    const found = await pickNext(1, new Set([1]), { ...deps, recommend: async () => [{ track_id: 50 }, { track_id: 7 }] });
    expect(found?.id).toBe(7);
    expect(await pickNext(1, new Set([1]), { ...deps, recommend: async () => [] })).toBeNull();
  });

  test("its numbers are the backend's (schemas.py, RecommendQuery)", () => {
    const text = readFileSync(new URL("../../backend/app/schemas.py", import.meta.url), "utf8");
    const excludeLine = text.split("\n").find(line => line.includes("exclude_ids") && line.includes("max_length="));
    const max = excludeLine?.match(/max_length=(\d+)/);
    if (!max) throw new Error("no exclude_ids max_length in schemas.py");
    expect(FEED_EXCLUDE_MAX).toBe(Number(max[1]));
    const query = text.slice(text.indexOf("class RecommendQuery"));
    const limitLine = query.split("\n").find(line => line.trim().startsWith("limit:"));
    const le = limitLine?.match(/le=(\d+)/);
    if (!le) throw new Error("no RecommendQuery.limit le in schemas.py");
    expect(FEED_LIMIT).toBeLessThanOrEqual(Number(le[1]));
  });
});

describe("the answer", () => {
  test("a one-track session on B asks while loading and prepares a suggestion on A", async () => {
    const { deps, asks } = stubs();
    feed(deps);
    startMixSession({ mode: "set", setId: null, setTitle: "Automix", tracks: [track(1)], transitions: [],
      startIndex: 0, restore, endless: true, deck: "B" });
    expect(wantsFeed(getMixSession())).toBe(true);
    expect(asks.map(({ body }) => body.after_track_id)).toEqual([1]);
    dispatchMix({ type: "ready", deck: "B" });
    expect(asks).toHaveLength(1);
    asks[0].answer.resolve([{ track_id: 70 }, { track_id: 9 }]);
    await settle();
    expect(queueIds()).toEqual([1, 9]);
    expect(getMixSession().expected.A).toEqual({ trackId: 9, token: TO_LOAD });
  });

  test("is appended: the free deck expects the pick, with the resolved transition into it", async () => {
    const { deps, asks, resolved } = stubs();
    feed(deps);
    lastTrack();
    asks[0].answer.resolve([{ track_id: 9 }]);
    await settle();
    const s = getMixSession();
    expect(queueIds()).toEqual([1, 9]);
    expect(s.index).toBe(0);
    expect(s.expected.B).toEqual({ trackId: 9, token: TO_LOAD });
    expect(resolved).toEqual([[1, 9]]);
    expect(s.queue[0].transition).toEqual(blend(1, 9));
  });

  test("a plain session resolves nothing; a failed resolve still appends with the default fade", async () => {
    const plain = stubs();
    feed(plain.deps);
    lastTrack({ plain: true });
    plain.asks[0].answer.resolve([{ track_id: 9 }]);
    await settle();
    expect(plain.resolved).toEqual([]);
    expect(queueIds()).toEqual([1, 9]);
    expect(getMixSession().queue[0].transition).toBeNull();
    dispose?.();
    stopMixSession("test");
    dispatchMix({ type: "stopped" });

    const failing = stubs({ resolve: () => Promise.reject(new Error("offline")) });
    feed(failing.deps);
    lastTrack();
    failing.asks[0].answer.resolve([{ track_id: 9 }]);
    await settle();
    expect(queueIds()).toEqual([1, 9]);
    expect(getMixSession().queue[0].transition).toBeNull();
  });
});

describe("late answers are dropped and forgotten", () => {
  test("the session stopped", async () => {
    const { deps, asks } = stubs();
    feed(deps);
    lastTrack();
    stopMixSession("user");
    dispatchMix({ type: "stopped" });
    asks[0].answer.resolve([{ track_id: 9 }]);
    await settle();
    expect(getMixSession().status).toBe("idle");
    expect(queueIds()).toEqual([1]);
  });

  test("a new session started: its own question is asked, the old answer is not appended", async () => {
    const { deps, asks } = stubs();
    feed(deps);
    lastTrack();
    lastTrack();
    expect(asks.length).toBe(2);
    asks[0].answer.resolve([{ track_id: 9 }]);
    await settle();
    expect(queueIds()).toEqual([1]);
    asks[1].answer.resolve([{ track_id: 8 }]);
    await settle();
    expect(queueIds()).toEqual([1, 8]);
  });

  test("endless turned off before the answer: dropped; turned on again it asks again and appends", async () => {
    const { deps, asks, toasts } = stubs();
    feed(deps);
    lastTrack();
    setMixEndless(false);
    asks[0].answer.resolve([{ track_id: 9 }]);
    await settle();
    expect(queueIds()).toEqual([1]);
    expect(toasts).toEqual([]);
    setMixEndless(true);
    expect(asks.length).toBe(2);
    asks[1].answer.resolve([{ track_id: 9 }]);
    await settle();
    expect(queueIds()).toEqual([1, 9]);
  });

  test("off and on while the first request is in flight: no second request, and its answer is appended", async () => {
    const { deps, asks } = stubs();
    feed(deps);
    lastTrack();
    setMixEndless(false);
    setMixEndless(true);
    expect(asks.length).toBe(1);
    asks[0].answer.resolve([{ track_id: 9 }]);
    await settle();
    expect(queueIds()).toEqual([1, 9]);
  });
});

describe("no next track", () => {
  test("a failed request: one toast, endless off, nothing asked until it is turned on again", async () => {
    const { deps, asks, toasts } = stubs();
    feed(deps);
    lastTrack();
    asks[0].answer.reject(new Error("offline"));
    await settle();
    expect(toasts).toEqual([FEED_COPY.failed]);
    expect(getMixSession().endless).toBe(false);
    dispatchMix({ type: "ready", deck: "A" });
    expect(asks.length).toBe(1);
    setMixEndless(true);
    expect(asks.length).toBe(2);
  });

  test("an empty pick: one toast, endless off", async () => {
    const { deps, asks, toasts } = stubs();
    feed(deps);
    lastTrack();
    asks[0].answer.resolve([]);
    await settle();
    expect(toasts).toEqual([FEED_COPY.none]);
    expect(getMixSession().endless).toBe(false);
    expect(queueIds()).toEqual([1]);
  });
});
