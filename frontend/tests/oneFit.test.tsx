// «Μετά το A» (src/one/list/fit.ts): which track counts, when its numbers are asked for, and the order that a rating never moves.
import { afterEach, beforeEach, expect, jest, spyOn, test } from "bun:test";
import { act, useMemo } from "react";
import { api } from "../src/lib/api";
import { noteDeckPlaying, resetLastPlayingDeck } from "../src/lib/lastPlayingDeck";
import { clearBlankList, storeBlankList } from "../src/lib/libraryListCache";
import { PLAY_LOGGED } from "../src/lib/playHistory";
import { PlayerProvider, usePlayer, type DeckId } from "../src/lib/player";
import { resetPrefs } from "../src/lib/prefs";
import { PROFILE_UPDATED } from "../src/lib/profileUpdates";
import type { FitScore, Track } from "../src/lib/types";
import { readListAddress } from "../src/one/address";
import { resetReferenceForTests, useFit, usePairFit, useReference, type Fit, type Reference } from "../src/one/list/fit";
import { useListRows, type ListRows } from "../src/one/list/useListRows";
import { changeStep, openStep, resetStepsForTests, useStep } from "../src/one/steps";
import { onePage } from "./onePage";

const at = onePage();
const NOTE = "cratemind:pair-note";
const track = (id: number, more: Partial<Track> = {}) => ({ id, title: `T${id}`, file_name: `${id}.wav`, missing: false, personal_status: null, ...more }) as Track;
const score = (track_id: number, match: number | null = track_id, rank = 0): FitScore => ({ track_id, match, score: rank, bpm_delta_pct: 0 });

interface Asked { after: number; ids: number[]; reasons: boolean; gone: boolean; answer(items: FitScore[]): Promise<void>; fail(): Promise<void> }
let asked: Asked[];
let spies: { mockRestore(): void }[];
let player: ReturnType<typeof usePlayer>;
let seen: { ref: Reference | null; fit: Fit & { failed: boolean } };
let ids: number[];

function Numbers({ list }: { list: string }) {
  player = usePlayer();
  const ref = useReference();
  seen = { ref, fit: useFit(ref, useMemo(() => (ids = list.split(" ").filter(Boolean).map(Number)), [list])) };
  return null;
}
const show = (list: string) => at.render(<PlayerProvider><Numbers list={list} /></PlayerProvider>);
const load = (deck: DeckId, id: number) => act(async () => { player.load(deck, track(id), { play: false }); });
const plays = (deck: DeckId, on = true) => act(async () => noteDeckPlaying(deck, on));
/** With fake timers. */
const wait = (ms: number) => act(async () => { jest.advanceTimersByTime(ms); });
const rated = (trackId: number, patch: object = { energy: 4 }) => at.tell(PROFILE_UPDATED, { trackId, patch });

beforeEach(() => {
  resetPrefs(); resetLastPlayingDeck(); resetReferenceForTests(); resetStepsForTests(); clearBlankList();
  asked = [];
  spies = [spyOn(api, "scoreTracks").mockImplementation((after, wanted, reasons = false, signal) => new Promise((resolve, reject) => {
    asked.push({
      after, ids: wanted, reasons, get gone() { return signal!.aborted; },
      answer: items => act(async () => resolve({ items })), fail: () => act(async () => reject(new Error("no"))),
    });
  }))];
});
afterEach(() => { jest.useRealTimers(); spies.forEach(made => made.mockRestore()); resetPrefs(); resetLastPlayingDeck(); resetReferenceForTests(); resetStepsForTests(); clearBlankList(); });

test("the track that counts: the playing one, of two the one that started last once it has played for 2 s, through a pause; else a loaded one", async () => {
  jest.useFakeTimers();
  await show("");
  expect(seen.ref).toBeNull();
  await load("B", 2);
  expect(seen.ref).toEqual({ id: 2, deck: "B" });
  await load("A", 1);
  expect(seen.ref).toEqual({ id: 1, deck: "A" });
  await plays("B");
  const { ref } = seen;
  expect(ref).toEqual({ id: 2, deck: "B" });
  await plays("A"); await wait(1999);
  expect(seen.ref).toBe(ref);
  await wait(1);
  expect(seen.ref).toEqual({ id: 1, deck: "A" });
  await plays("A", false);
  expect(seen.ref).toEqual({ id: 2, deck: "B" });
  await plays("B", false);
  const paused = seen.ref;
  expect(paused).toEqual({ id: 2, deck: "B" });
  await show("");
  expect(seen.ref).toBe(paused);
  // Another track on the deck that played: nothing played since, so A counts again.
  await load("B", 3);
  expect(seen.ref).toEqual({ id: 1, deck: "A" });
  await act(async () => player.clear());
  expect(seen.ref).toBeNull();
});

test("taps on CUE beside a deck that plays ask for nothing and change no number; the mix itself does, 2 s in", async () => {
  jest.useFakeTimers();
  await show("1 2 3");
  await load("A", 1); await plays("A"); await load("B", 2);
  await asked[0].answer([score(2), score(3)]);
  const { ref, fit } = seen;
  for (let tap = 0; tap < 4; tap++) { await plays("B"); await wait(700); await plays("B", false); await wait(200); }
  await wait(5000);
  expect([asked.length, seen.ref === ref, seen.fit === fit]).toEqual([1, true, true]);
  await plays("B"); await wait(1999);
  expect([asked.length, seen.ref === ref]).toEqual([1, true]);
  await wait(1);
  expect([seen.ref, asked.length, asked[1].after]).toEqual([{ id: 2, deck: "B" }, 2, 2]);
  // The deck that counted stops first: the other one counts at once.
  await plays("B", false); await plays("B");
  expect(seen.ref).toEqual({ id: 1, deck: "A" });
  await plays("A", false);
  expect(seen.ref).toEqual({ id: 2, deck: "B" });
  await wait(5000);
  expect(seen.ref).toEqual({ id: 2, deck: "B" });
});

test("the whole list is asked once for each reference; the next reference ends it; what has its number is not asked again", async () => {
  await show("");
  await load("A", 1);
  expect(asked).toEqual([]);
  await show("1 2 3");
  expect(asked.map(one => [one.after, one.ids, one.reasons])).toEqual([[1, [1, 2, 3], false]]);
  expect([seen.fit.scores.size, seen.fit.ready]).toEqual([0, false]);
  // Narrowed while it is on its way.
  await show("2");
  expect(asked.length).toBe(1);
  // The track itself comes back without a number, and is answered all the same.
  await asked[0].answer([score(2), score(3)]);
  expect([seen.fit.scores.get(3)?.match, seen.fit.ready]).toEqual([3, true]);
  await show("1 2 3");
  expect([asked.length, seen.fit.ready]).toEqual([1, true]);
  await show("2 4 5");
  expect([asked[1].ids, seen.fit.ready, seen.fit.scores.size]).toEqual([[4, 5], false, 2]);
  await load("B", 9); await plays("B");
  expect([asked[1].gone, asked[2].after, asked[2].ids, seen.fit.scores.size, seen.fit.ready]).toEqual([true, 9, [2, 4, 5], 0, false]);
  await asked[1].answer([score(4), score(5)]);
  expect(seen.fit.scores.size).toBe(0);
  await asked[2].fail();
  expect([seen.fit.ready, seen.fit.failed, asked.length]).toEqual([false, true, 3]);
  // It is not asked in a circle, but with the next thing that asks.
  await rated(4);
  expect(asked[3].ids).toEqual([2, 4, 5]);
  await asked[3].answer([score(2), score(4), score(5)]);
  expect([seen.fit.ready, seen.fit.failed]).toEqual([true, false]);
  await at.unmount();
  expect([at.window.listeners(PROFILE_UPDATED), at.window.listeners(PLAY_LOGGED)]).toEqual([0, 0]);
});

test("one track after its rating, the decks' two after a play, the list after a note; an equal number changes nothing", async () => {
  await show("1 2 3 4");
  await load("A", 1); await load("B", 2);
  await asked[0].answer([score(2), score(3), score(4)]);
  const { fit } = seen, two = fit.scores.get(2);
  await rated(3);
  expect(asked[1].ids).toEqual([3]);
  // Rated again before the answer: it is asked once more after it.
  await rated(3); await rated(4);
  expect(asked.length).toBe(2);
  await asked[1].answer([score(3)]);
  expect([seen.fit === fit, asked[2].ids]).toEqual([true, [3, 4]]);
  await asked[2].answer([score(3, 50), score(4)]);
  expect([seen.fit.scores.get(3)?.match, seen.fit.scores.get(2) === two, seen.fit.ready]).toEqual([50, true, true]);
  await rated(77);
  expect(asked.length).toBe(3);
  await at.tell(PLAY_LOGGED);
  expect(asked[3].ids).toEqual([1, 2]);
  await asked[3].answer([score(2)]);
  await act(async () => { window.dispatchEvent(new Event(NOTE)); for (const id of [3, 4]) window.dispatchEvent(new CustomEvent(PROFILE_UPDATED, { detail: { trackId: id } })); });
  expect([asked.length, asked[4].ids]).toEqual([5, [1, 2, 3, 4]]);
  await asked[4].answer([score(2), score(3, 50), score(4)]);
  // The track that counts was edited: every number may be another.
  await rated(1);
  expect(asked[5].ids).toEqual([1, 2, 3, 4]);
});

test("the order by «Μετά» stands still through ratings, plays and notes, and changes with the reference when its numbers are here", async () => {
  const rows = [track(1), track(2), track(3), track(4, { personal_status: "avoid" }), track(5), track(6)];
  let asks = 0;
  spies.push(spyOn(api, "listTracks").mockImplementation(async () => (asks++, structuredClone(rows))));
  storeBlankList(rows);
  let list!: ListRows;
  function List() { player = usePlayer(); list = useListRows(readListAddress("/library", useStep().slice(8))!); return null; }
  const order = () => list.view.map(row => row.id);
  await at.render(<PlayerProvider><List /></PlayerProvider>);
  await load("A", 1);
  // N before the numbers are here: the rows stay, then stand in their order. 1 is the track itself: first, so that J leads from it to
  // the best match. 4 he put aside.
  await act(async () => changeStep("/library?sort=-fit"));
  expect([order(), list.ref]).toEqual([[1, 2, 3, 4, 5, 6], { id: 1, deck: "A" }]);
  const numbers = [score(2, 40), score(3, 90, 1), score(4, 95), score(5, 90, 7), score(6, 60)];
  await asked[0].answer(numbers);
  expect([order(), list.answer?.by]).toEqual([[1, 5, 3, 6, 2, 4], "step"]);
  const { rows: lines, answer } = list;
  await rated(2);
  await asked[1].answer([score(2, 99)]);
  await at.tell(PLAY_LOGGED);
  await asked[2].answer([]);
  await at.tell(NOTE);
  await asked[3].answer(numbers.map(one => ({ ...one, score: -one.score })));
  expect([order(), list.rows === lines, list.answer === answer]).toEqual([[1, 5, 3, 6, 2, 4], true, true]);
  expect(list.fit.scores.get(5)?.score).toBe(-7);
  // The other way round: the track itself stays first, and what has no place in it last.
  await act(async () => changeStep("/library?sort=fit"));
  expect(order()).toEqual([1, 2, 6, 5, 3, 4]);
  await act(async () => changeStep("/library?sort=-fit"));
  // Another reference: the old order stays until the new numbers are here.
  const before = order();
  await load("B", 6); await plays("B");
  expect([order(), list.fit.ready, list.fit.scores.size]).toEqual([before, false, 0]);
  await asked[4].answer([score(1, 10), score(2, 20), score(3, 30), score(4, 40), score(5, 50)]);
  expect([order(), list.answer?.by, asks]).toEqual([[6, 5, 3, 2, 1, 4], "quiet", 1]);
});

test("⌘2 right after typing waits for the order too, when new tracks came without their numbers", async () => {
  jest.useFakeTimers();
  spies.push(spyOn(api, "listTracks").mockImplementation(async () => [track(1), track(2), track(3)]));
  let list!: ListRows;
  function List() { player = usePlayer(); const [, search = ""] = useStep().split("?"); list = useListRows(readListAddress("/library", search)!); return null; }
  await act(async () => openStep("/library?q=x&sort=-fit"));
  await at.render(<PlayerProvider><List /></PlayerProvider>);
  await load("A", 9);
  await asked[0].answer([score(1), score(2), score(3)]);
  spies.push(spyOn(api, "listTracks").mockImplementation(async () => [track(1), track(4)]));
  const first: unknown[] = [];
  await act(async () => { list.typed("y"); void list.waiting()!.then(ok => first.push(ok, list.view[0].id)); });
  expect([first, list.view.map(row => row.id)]).toEqual([[], [1, 4]]);
  await asked[1].answer([score(4)]);
  expect([first, list.answer?.by]).toEqual([[true, 4], "typed"]);
  jest.useRealTimers();
});

test("a pair: 300 ms after it last changed, with its reasons in Greek, and again after a rating of either", async () => {
  jest.useFakeTimers();
  let pair: ReturnType<typeof usePairFit> = null;
  function Pair({ a, b }: { a: number | null; b: number | null }) { pair = usePairFit(a ? { id: a } : null, b ? { id: b } : null); return null; }
  await at.render(<Pair a={1} b={null} />); await wait(500);
  await at.render(<Pair a={1} b={1} />); await wait(500);
  await at.render(<Pair a={1} b={2} />); await wait(299);
  await at.render(<Pair a={1} b={3} />); await wait(299);
  expect(asked).toEqual([]);
  await wait(1);
  expect(asked.map(one => [one.after, one.ids, one.reasons])).toEqual([[1, [3], true]]);
  await asked[0].answer([{ ...score(3, 88), reasons: ["+ BPM close: 145->146"] }]);
  const known = pair!;
  expect(known.match).toBe(88);
  expect(known.reasons[0]).toMatch(/[α-ω]/);
  await at.render(<Pair a={1} b={3} />);
  expect(pair).toBe(known);
  await rated(5); await wait(500);
  expect(asked.length).toBe(1);
  await rated(3); await wait(300);
  expect([asked.length, pair === known]).toEqual([2, true]);
  await at.render(<Pair a={1} b={4} />);
  expect([asked[1].gone, pair]).toEqual([true, null]);
  await wait(300);
  // A copy of the first track has no number: known, and none.
  await asked[2].answer([]);
  expect(pair).toEqual({ match: null, reasons: [] });
  jest.useRealTimers();
});
