// What «Μία οθόνη»'s list shows (src/one/list/useListRows.ts, sources.ts): one read at a time, what he types, patches in place, groups.
import { afterEach, beforeEach, expect, jest, spyOn, test } from "bun:test";
import { act, Profiler } from "react";
import { api } from "../src/lib/api";
import { ANALYSIS_FINISHED, BPM_UPDATED } from "../src/lib/bpmUpdates";
import { apiError } from "../src/lib/labels";
import { attachBlankListListeners, blankList, clearBlankList } from "../src/lib/libraryListCache";
import { TRACKS_REMOVED } from "../src/lib/libraryRemoval";
import { PlayerProvider } from "../src/lib/player";
import { resetPrefs, setPref } from "../src/lib/prefs";
import { PROFILE_UPDATED } from "../src/lib/profileUpdates";
import { SET_CHANGED } from "../src/lib/setChanges";
import type { Track } from "../src/lib/types";
import { readListAddress } from "../src/one/address";
import { useSourceGroups } from "../src/one/list/sources";
import { useListRows, type ListRows } from "../src/one/list/useListRows";
import { changeStep, currentStep, openStep, resetStepsForTests, useStep } from "../src/one/steps";
import { onePage } from "./onePage";

const at = onePage();
const track = (id: number, more: Partial<Track> = {}) => ({
  id, title: `T${id}`, file_name: `${id}.wav`, absolute_path: `/x/${id}.wav`, duration: 60, missing: false, play_count: 0,
  personal_status: null, energy: null, darkness: null, valence: null, metadata_provenance: { bpm: { basis: "tag" } }, ...more,
}) as unknown as Track;
const ALL = [1, 2, 3, 4, 5].map(id => track(id, { energy: 6 - id, bpm: 140 + id }));

/** Every list the server was asked for, answered when the test says so. */
interface Asked { q: string; gone: boolean; answer(rows: Track[]): Promise<void>; fail(): Promise<void> }
let asked: Asked[];
let list: ListRows, renders: number;
let spies: { mockRestore(): void }[];
const spy = <K extends keyof typeof api>(name: K, answer: (...args: never[]) => unknown) => {
  const made = spyOn(api, name).mockImplementation(answer as never);
  spies.push(made);
  return made;
};

function List() {
  const [path, search = ""] = useStep().split("?");
  list = useListRows(readListAddress(path, `?${search}`)!);
  return null;
}
const show = () => at.render(<PlayerProvider><Profiler id="list" onRender={() => { renders++; }}><List /></Profiler></PlayerProvider>);
const ids = (rows: readonly Track[] | null = list.view) => rows?.map(row => row.id);
const wait = (ms: number) => act(async () => { jest.advanceTimersByTime(ms); });
const step = (address: string) => act(async () => openStep(address));
const type = (text: string) => act(async () => list.typed(text));
const copy = (rows: Track[]) => structuredClone(rows);

beforeEach(() => {
  jest.useFakeTimers();
  resetPrefs(); resetStepsForTests(); clearBlankList();
  asked = []; spies = []; renders = 0;
  attachBlankListListeners(window);   // as the app does when it starts; the page of a test comes later than its imports
  spy("listTracks", (q: string, _limit: number, _offset: number, _after: undefined, signal: AbortSignal) => new Promise<Track[]>((resolve, reject) => {
    asked.push({
      q: q ?? "", get gone() { return signal.aborted; },
      answer: rows => act(async () => resolve(rows)), fail: () => act(async () => reject(new Error("no"))),
    });
  }));
});
afterEach(() => { jest.useRealTimers(); spies.forEach(made => made.mockRestore()); clearBlankList(); resetStepsForTests(); resetPrefs(); });

test("the collection: read once, from memory when he comes back, and never read again while it is fresh", async () => {
  await show();
  expect([list.loading, list.view, list.source?.name, list.answer]).toEqual([true, [], "Συλλογή", null]);
  await asked[0].answer(ALL);
  expect([ids(), list.loading, list.total, list.seconds, list.answer]).toEqual([[1, 2, 3, 4, 5], false, 5, 300, { by: "step" }]);
  expect(list.rows[4]).toEqual({ kind: "track", index: 4 });
  await step("/library?q=goa");
  expect([ids()?.length, list.loading]).toEqual([5, true]);
  await asked[1].answer([ALL[2]]);
  await step("/library");
  expect([ids()?.length, list.loading, asked.length]).toEqual([5, false, 2]);
  // An analysis since then: the rows stand at once and are read again behind them.
  await step("/library?q=goa");
  await asked[2].answer([ALL[2]]);
  await at.tell(ANALYSIS_FINISHED);
  await asked[3].answer([ALL[2]]);
  await step("/library");
  expect([ids()?.length, list.loading, asked.map(one => one.q)]).toEqual([5, false, ["", "goa", "goa", "goa", ""]]);
});

test("another design's rows stand at once, and are read again quietly", async () => {
  await show();
  await asked[0].answer(ALL);
  await at.unmount();
  await show();
  expect([ids()?.length, list.loading, asked.length, list.answer?.by]).toEqual([5, false, 2, "step"]);
  const { view, rows } = list;
  await asked[1].answer(copy(ALL));
  expect(list.answer?.by).toBe("quiet");
  expect([list.view === view, list.rows === rows]).toEqual([true, true]);
  // One track came back different: the rest keep their objects.
  await at.tell(ANALYSIS_FINISHED);
  await asked[2].answer(copy(ALL).map(row => (row.id === 3 ? { ...row, bpm: 99 } : row)));
  expect(list.view.map((row, i) => row === view[i])).toEqual([true, true, false, true, true]);
  expect(list.view[2].bpm).toBe(99);
});

test("typing asks once, 150 ms after the last key, and a late answer lands nowhere", async () => {
  await show();
  await asked[0].answer(ALL);
  await type("g"); await wait(100); await type("go"); await wait(100); await type("goa ");
  expect([asked.length, currentStep()]).toEqual([1, "/library"]);
  await wait(150);
  expect([asked.length, asked[1].q, currentStep(), list.loading, ids()?.length]).toEqual([2, "goa", "/library?q=goa", true, 5]);
  await type("goa t"); await wait(150);
  expect(asked[1].gone).toBe(true);
  await asked[1].answer([ALL[0]]);
  expect(ids()?.length).toBe(5);
  await asked[2].answer([ALL[3], ALL[1]]);
  expect([ids(), list.answer, list.loading]).toEqual([[4, 2], { by: "typed" }, false]);
  // The field emptied: the rows of before at once, also an answer to what he typed.
  await type(""); await wait(150);
  expect([ids()?.length, list.answer, asked.length, currentStep()]).toEqual([5, { by: "typed" }, 3, "/library"]);
  // Typed and taken back before anything was asked: nothing happens.
  await type("x"); await type(""); await wait(500);
  expect([asked.length, list.waiting()]).toEqual([3, null]);
  // Another list in the middle of a word: the word is dropped.
  await type("late"); await step("/library?src=missing"); await wait(500);
  expect([asked.length, asked[3].q, currentStep()]).toEqual([4, "missing", "/library?src=missing"]);
  // An order in the middle of a word is kept beside it.
  await type("x"); await act(async () => changeStep("/library?src=missing&sort=-bpm")); await wait(150);
  expect([asked[4].q, currentStep()]).toEqual(["missing x", "/library?q=x&src=missing&sort=-bpm"]);
});

test("⌘2 right after typing: asks at once and comes true with the new rows, false when nothing came of it", async () => {
  await show();
  await asked[0].answer(ALL);
  expect(list.waiting()).toBeNull();
  const press = async () => {
    const told: (string | number)[] = [];
    await act(async () => { void list.waiting()!.then(ok => told.push(ok ? list.view[0].id : "no")); });
    return told;
  };
  await type("goa");
  let told = await press();
  expect([asked.length, told]).toEqual([2, []]);
  const again = await press();
  await asked[1].answer([ALL[3]]);
  expect([told, again, list.waiting()]).toEqual([[4], [4], null]);

  await type("goa x"); told = await press();
  await type("goa xy");
  expect(told).toEqual(["no"]);
  told = await press();
  await asked[3].fail();
  expect([told, list.failed, ids()]).toEqual([["no"], true, [4]]);
  // After a failure he presses it again: it is asked again.
  told = await press();
  expect([asked.length, list.failed]).toEqual([5, false]);
  await asked[4].answer([]);
  expect([told, list.view]).toEqual([["no"], []]);

  await type("goa"); told = await press();
  await step("/library?src=missing");
  expect(told).toEqual(["no"]);
  await type("z"); told = await press();
  await at.unmount();
  expect(told).toEqual(["no"]);
});

test("a failed read keeps the old rows and can be asked again", async () => {
  await show();
  await asked[0].answer(ALL);
  await step("/library?q=goa");
  await asked[1].fail();
  expect([list.failed, list.loading, ids()?.length]).toEqual([true, false, 5]);
  await act(async () => list.retry());
  expect([list.failed, list.loading]).toEqual([false, true]);
  await asked[2].answer([ALL[1]]);
  expect([ids(), list.answer?.by]).toEqual([[2], "step"]);
});

test("a bulk edit is one render, moves no row, and leaves every other track as it was", async () => {
  await step("/library?sort=-energy");
  await show();
  const many = Array.from({ length: 1000 }, (_, i) => track(i + 1, { energy: (i % 10) + 1 }));
  await asked[0].answer(many);
  const { view, rows, answer } = list;
  expect(view[0].energy).toBe(10);
  renders = 0;
  await act(async () => { for (let id = 1; id <= 300; id++) window.dispatchEvent(new CustomEvent(PROFILE_UPDATED, { detail: { trackId: id, patch: { energy: 1 } } })); });
  expect(renders).toBe(1);
  expect(ids()).toEqual(ids(view));
  expect([list.rows === rows, list.answer === answer, asked.length]).toEqual([true, true, 1]);
  expect(list.view.filter((row, i) => row !== view[i]).map(row => [row.id <= 300, row.energy])).toEqual(Array(300).fill([true, 1]));
  // Nothing of it is in the list: nothing changes.
  const now = list.view;
  await at.tell(PROFILE_UPDATED, { trackId: 5000, patch: { energy: 1 } });
  expect([list.view === now, renders]).toEqual([true, 1]);
});

test("a rating written while the list is read again outlives the older answer", async () => {
  await show();
  await asked[0].answer(ALL);
  await step("/library?q=goa");
  await at.tell(PROFILE_UPDATED, { trackId: 2, patch: { energy: 9 } });
  await asked[1].answer(copy(ALL));
  expect(list.view[1].energy).toBe(9);
});

test("a BPM by hand reads a `bpm:` text again, but never «Χωρίς χαρακτηρισμό», where a rated row stays", async () => {
  await step("/library?q=bpm:140-150");
  await show();
  await asked[0].answer(ALL);
  await at.tell(BPM_UPDATED, { trackId: 1, fields: { bpm_consensus: 70, bpm_consensus_sources: "manual:x0.5" } });
  expect([asked.length, list.loading, list.view[0].bpm_consensus]).toEqual([2, false, 70]);
  await asked[1].answer(ALL.slice(1));
  expect([ids(), list.answer?.by]).toEqual([[2, 3, 4, 5], "quiet"]);
  await step("/library?src=untagged&q=bpm:140-150");
  expect(asked[2].q).toBe("untagged bpm:140-150");
  await asked[2].answer(ALL);
  await at.tell(BPM_UPDATED, { trackId: 1, fields: { bpm_consensus: 70, bpm_consensus_sources: "manual:x0.5" } });
  await at.tell(PROFILE_UPDATED, { trackId: 2, patch: { personal_status: "approved" } });
  expect([asked.length, ids()?.length, list.view[1].personal_status]).toEqual([3, 5, "approved"]);
  await at.tell(TRACKS_REMOVED, { trackIds: [2, 4], setIds: [] });
  expect([ids(), list.rows.length, list.total, list.seconds, asked.length]).toEqual([[1, 3, 5], 3, 3, 180, 3]);
});

test("order and groups come from the address; a `sort:` in the text wins over the title's order", async () => {
  await step("/library?sort=energy");
  await show();
  await asked[0].answer(ALL);
  expect(ids()).toEqual([5, 4, 3, 2, 1]);
  await act(async () => changeStep("/library?sort=-bpm&group=energy"));
  expect(list.answer).toEqual({ by: "step" });
  expect(list.rows.slice(0, 3)).toEqual([
    { kind: "header", groupId: "energy:1", label: "Ενέργεια 1", count: 1, collapsed: false }, { kind: "track", index: 0 },
    { kind: "header", groupId: "energy:2", label: "Ενέργεια 2", count: 1, collapsed: false },
  ]);
  await act(async () => list.toggleGroup("energy:1"));
  expect([ids(), ids(list.order), list.rows[0]]).toEqual([[4, 3, 2, 1], [5, 4, 3, 2, 1], expect.objectContaining({ collapsed: true })]);
  // A rating in the folded group changes nothing that shows.
  const { view, rows } = list;
  await at.tell(PROFILE_UPDATED, { trackId: 5, patch: { energy: 8 } });
  expect([list.view === view, list.rows === rows, list.order?.[0].energy]).toEqual([true, true, 8]);
  await step("/library?q=sort:title&sort=-bpm");
  await asked[1].answer([ALL[2], ALL[4], ALL[0]]);
  expect(ids()).toEqual([3, 5, 1]);
});

test("grouped by crate: their tracks are asked for, and until then the list has no groups", async () => {
  let give!: (value: unknown) => void;
  const members = spy("searchMembership", () => new Promise(resolve => { give = resolve; }));
  await show();
  await asked[0].answer(ALL);
  expect(members).not.toHaveBeenCalled();
  await act(async () => changeStep("/library?group=crates"));
  expect(list.rows.every(row => row.kind === "track")).toBe(true);
  await act(async () => give([{ id: 4, name: "Βράδυ", query: "energy:5", track_ids: [2, 1] }]));
  expect(list.rows.filter(row => row.kind === "header").map(row => [row.groupId, row.label, row.count])).toEqual([["crate:4", "Βράδυ", 2], ["unsorted", "Χωρίς crate", 3]]);
  expect([members.mock.calls.length, list.answer?.by]).toEqual([1, "step"]);
});

test("a crate brings its own search; a list that no longer exists is the collection", async () => {
  const crates = spy("listSearches", async () => [{ id: 4, name: "Βράδυ", query: "darkness:7+", pinned: false, sort_order: 0, count: 2 }]);
  await step("/library?src=crate:4&q=goa");
  await show();
  expect([list.source?.name, list.source?.count, asked[0].q]).toEqual(["Βράδυ", 2, "darkness:7+ goa"]);
  await asked[0].answer([ALL[1]]);
  await step("/library?src=crate:9&q=goa");
  expect([crates.mock.calls.length, currentStep(), list.source?.name, asked[1].q]).toEqual([2, "/library?q=goa", "Συλλογή", "goa"]);
  await step("/library?src=nothing");
  expect(currentStep()).toBe("/library");
});

test("a name that cannot be read is a failed list, asked again from the same button", async () => {
  let ok = false;
  spy("listSearches", async () => { if (!ok) throw new Error("no"); return [{ id: 4, name: "Βράδυ", query: "x", pinned: false, sort_order: 0, count: 2 }]; });
  await step("/library?src=crate:4");
  await show();
  expect([list.failed, list.source, asked.length]).toEqual([true, null, 0]);
  ok = true;
  await act(async () => list.retry());
  expect([list.failed, list.source?.name, asked.length]).toEqual([false, "Βράδυ", 1]);
});

const setRow = (one: Track, position: number, profile: object | null) => {
  const { personal_status: _s, energy: _e, darkness: _d, valence: _v, ...bare } = one;
  return { position, track: bare, profile };
};

test("a set: its own order, each track once, with the ratings a set's rows come without", async () => {
  let rows = [setRow(ALL[4], 0, { energy: 7 }), setRow(ALL[0], 1, null), setRow(ALL[4], 2, { energy: 7 })];
  const sets = spy("getSet", async () => ({ set: { id: 3, title: "Σάββατο" }, tracks: rows }));
  await step("/library?src=set:3");
  await show();
  expect([list.source?.name, ids(), sets.mock.calls.length, asked.length]).toEqual(["Σάββατο", [5, 1], 1, 0]);
  // Without a profile the fields stand empty, not missing: a key may rate the row and take it back.
  expect([list.view[0].energy, list.view[1].energy, list.view[1].personal_status]).toEqual([7, null, null]);
  // What he types is the server's answer kept to the set, in the set's order.
  await type("goa"); await wait(150);
  await asked[0].answer([ALL[0], ALL[1], ALL[4]]);
  expect([ids(), sets.mock.calls.length]).toEqual([[5, 1], 1]);
  rows = [setRow(ALL[2], 0, null), ...rows];
  await at.tell(SET_CHANGED, { setId: 8 });
  expect(sets.mock.calls.length).toBe(1);
  await at.tell(SET_CHANGED, { setId: 3 });
  await asked[1].answer(ALL);
  expect([sets.mock.calls.length, ids(), list.answer?.by, list.source?.count]).toEqual([2, [3, 5, 1], "quiet", 3]);
  // Two changes in a row, answered the other way round: the newer one stands.
  const answers: (() => void)[] = [];
  sets.mockImplementation((() => { const tracks = rows.slice(0, 3 - answers.length); return new Promise(resolve => { answers.push(() => resolve({ set: { id: 3, title: "Σάββατο" }, tracks })); }); }) as never);
  await at.tell(SET_CHANGED, { setId: 3 }); await at.tell(SET_CHANGED, { setId: 3 });
  await act(async () => answers[1]()); await act(async () => answers[0]());
  expect(list.source?.count).toBe(2);
  sets.mockImplementation((async () => { throw apiError(404, "gone"); }) as never);
  await step("/library?src=set:4");
  expect(currentStep()).toBe("/library");
});

test("the last loads, newest first, from the rows in memory and one by one without them", async () => {
  const single = spy("getTrack", async (id: number) => { if (id === 9) throw apiError(404, "gone"); return { track: setRow(track(id), 0, null).track, profile: { energy: 3 } }; });
  setPref("recentDeckLoads", [{ id: 2, deck: "A", at: 2 }, { id: 9, deck: "B", at: 1 }]);
  await step("/library?src=recent");
  await show();
  expect([ids(), list.view[0].energy, single.mock.calls.length, asked.length]).toEqual([[2], 3, 2, 0]);
  await step("/library");
  await asked[0].answer(ALL);
  await at.tell(PROFILE_UPDATED, { trackId: 4, patch: { energy: 10 } });
  await step("/library?src=recent");
  single.mockClear();
  await act(async () => setPref("recentDeckLoads", [{ id: 4, deck: "B", at: 3 }, { id: 2, deck: "A", at: 2 }]));
  expect([ids(), list.view[0].energy, single.mock.calls.length]).toEqual([[4, 2], 10, 0]);
  expect(blankList()?.scrollTop).toBeUndefined();
});

test("«Συλλογή ▾»: nothing is read while it is closed; then the crates and one count after the other", async () => {
  let groups!: ReturnType<typeof useSourceGroups>;
  function Pop({ open }: { open: boolean }) { groups = useSourceGroups(open); return null; }
  spy("listSearches", async () => [
    { id: 1, name: "Β", query: "b", pinned: false, sort_order: 0, count: 5 }, { id: 2, name: "Πρωινά", query: "p", pinned: true, sort_order: 0, count: 6 },
  ]);
  let running = 0, most = 0;
  const counts = spy("trackCount", async (q: string) => { most = Math.max(most, ++running); await Promise.resolve(); running--; return { count: q.length }; });
  await at.render(<Pop open={false} />);
  expect(counts).not.toHaveBeenCalled();
  await at.render(<Pop open />);
  expect(groups.map(group => group.head)).toEqual([null, "Θέλουν δουλειά", "Crates", "Έτοιμα φίλτρα"]);
  expect(groups[0].rows.map(row => [row.src, row.name])).toEqual([["all", "Συλλογή"], ["recent", "Πρόσφατα στα decks"]]);
  expect(groups[1].rows.map(row => [row.src, row.name, row.count])).toEqual([
    ["untagged", "Χωρίς χαρακτηρισμό", 8], ["downbeat", "Χρειάζονται downbeat", 14], ["replace", "Αρχεία για αντικατάσταση", 15], ["missing", "Λείπει το αρχείο", 7],
  ]);
  expect(groups[2].rows.map(row => [row.src, row.name, row.count])).toEqual([["crate:2", "Πρωινά", 6], ["crate:1", "Β", 5]]);
  // A ready filter is the collection with a search, and is left out when a crate has its name.
  expect(groups[3].rows[0]).toEqual({ src: "all", q: "approved", name: "Εγκεκριμένα", count: null });
  expect(groups[3].rows.map(row => row.name)).not.toContain("Πρωινά");
  expect([counts.mock.calls.length, most]).toEqual([4, 1]);
});
