// Which row of «Μία οθόνη»'s list is current, open or selected, and what becomes of it when the rows change (src/one/list/cursor.ts).
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { act } from "react";
import { cycleFocus, focusBrowseList, getBrowseSelected, moveBrowse, registerBrowseList, resetBrowseForTests } from "../src/lib/browseTarget";
import { resetMixer } from "../src/lib/mixer";
import { getOpenTrack } from "../src/lib/openTrack";
import * as platform from "../src/lib/settingsWindow";
import type { Track } from "../src/lib/types";
import type { ListAddress } from "../src/one/address";
import { registerPane, useCurrentRow } from "../src/one/keys";
import { forgetPlaces, useCursor, type Cursor } from "../src/one/list/cursor";
import type { Listen } from "../src/one/list/listen";
import type { ListRows } from "../src/one/list/useListRows";
import * as set from "../src/one/set/OneSet";
import { onePage } from "./onePage";

const at = onePage();
const tracks = (...ids: number[]) => ids.map(id => ({ id, title: `Δοκιμή ${id}` }) as Track);
const base: ListRows = {
  source: null, view: [], rows: [], order: null, total: 0, seconds: 0, loading: false, failed: false, retry() {}, answer: null,
  toggleGroup() {}, typed() {}, waiting: () => null, ref: null, fit: { scores: new Map(), ready: false },
};
let rows: ListRows, a: ListAddress, cursor: Cursor, shown: Track | null, followed: number[], added: number[];
let spies: { mockRestore(): void }[];
const top = { current: 0 };

function List() {
  const listen: Listen = { id: null, at() {}, toggle() {}, follow: track => { followed.push(track.id); }, stop() {}, position: () => null };
  cursor = useCursor(rows, a, listen, top, () => null);
  shown = useCurrentRow();
  return null;
}
const draw = () => at.render(<List />);
/** Other rows on the screen: `by` as the list's reader says it, none when nothing was read. */
const give = (ids: number[], by?: "typed" | "step" | "quiet", more: Partial<ListRows> = {}) => { rows = { ...rows, view: tracks(...ids), order: null, ...(by && { answer: { by } }), ...more }; return draw(); };
const does = (what: () => void) => act(async () => what());
const press = (id: number, keys: object = {}) => does(() => cursor.press({ detail: 1, shiftKey: false, metaKey: false, ctrlKey: false, ...keys } as never, rows.view.find(one => one.id === id)!, 80));
/** The current row, whether it is open, the selection. */
const now = () => [cursor.current?.id ?? null, cursor.open, [...cursor.selected]];

beforeEach(async () => {
  resetBrowseForTests(); resetMixer(); forgetPlaces();
  a = { src: "all", q: "", order: null, group: "none" }; rows = base; followed = []; added = []; top.current = 0;
  spies = [spyOn(platform, "isMacPlatform").mockReturnValue(true), spyOn(set, "addToSet").mockImplementation(async of => { added.push(...of.map(one => one.id)); })];
  await draw();
  expect([cursor.current, shown]).toEqual([null, null]);
  await give([1, 2, 3, 4, 5], "step");
});
afterEach(async () => { await at.unmount(); spies.forEach(one => one.mockRestore()); resetBrowseForTests(); });

test("a list opens on its first row; steps stop at both ends, and an open row and a listen go along", async () => {
  expect(now()).toEqual([1, false, []]);
  await does(() => cursor.keys.step(-1));
  await does(() => cursor.keys.toggleOpen!());
  await does(() => cursor.keys.step(1));
  expect([now(), followed, shown?.id, getOpenTrack()?.id]).toEqual([[2, true, []], [2], 2, 2]);
  await does(() => cursor.keys.edge!("last"));
  await does(() => cursor.keys.step(1));
  expect([now(), followed]).toEqual([[5, true, []], [2, 5]]);
  // Two before the page has drawn once.
  await does(() => { cursor.keys.edge!("first"); cursor.keys.step(1); cursor.keys.step(1); expect(cursor.keys.current()?.id).toBe(3); });
  await at.unmount();
  expect(getOpenTrack()).toBeNull();
});

test("a press makes a row current, a second one opens and closes it, a double press changes nothing", async () => {
  await press(3); expect(now()).toEqual([3, false, []]);
  await press(3); expect(now()).toEqual([3, true, []]);
  await press(4); expect(now()).toEqual([4, true, []]);
  await press(4); expect(now()).toEqual([4, false, []]);
  await press(4, { detail: 2 }); expect(now()).toEqual([4, true, []]);
  expect(cursor.twice(rows.view[3])).toBe(true);
  // The second press fell on another row, because the first one moved the rows: it means nothing twice.
  await press(5); await press(2, { detail: 2 });
  expect([now(), cursor.twice(rows.view[1])]).toEqual([[2, true, []], false]);
});

test("⌘ and ⇧ select; what a key writes on is the selection only while the current row is in it", async () => {
  const targets = () => cursor.keys.targets!().map(one => one.id);
  expect(targets()).toEqual([1]);
  await press(4, { metaKey: true }); expect([now(), targets()]).toEqual([[1, false, [1, 4]], [1, 4]]);
  await press(2, { shiftKey: true }); expect(targets()).toEqual([1]);
  expect(now()).toEqual([1, false, [2, 3, 4]]);
  await does(() => cursor.keys.step(1)); expect(targets()).toEqual([2, 3, 4]);
  await does(() => cursor.keys.clear!()); expect(now()).toEqual([2, false, []]);
  // Ctrl and a press is the Mac's right click.
  await press(5, { ctrlKey: true }); expect(now()).toEqual([2, false, []]);
});

test("a track that left the rows leaves no current row: no rating, no LOAD, and J and K go on from there", async () => {
  await press(3);
  await give([1, 2, 4, 5], "quiet");
  expect([now(), cursor.keys.targets!(), shown, getBrowseSelected()]).toEqual([[null, false, []], [], null, null]);
  await does(() => cursor.keys.step(1)); expect(now()[0]).toBe(4);
  await give([1, 2, 5], "quiet");
  await does(() => cursor.keys.step(-1)); expect(now()[0]).toBe(2);
  await give([1, 5], "quiet");
  await does(() => moveBrowse(1)); expect([now()[0], getBrowseSelected()?.id]).toEqual([5, 5]);
  // Rows that moved: the same track, and its new place counts.
  await give([5, 6, 7, 1], "quiet"); expect(now()[0]).toBe(5);
  await give([6, 7, 1], "quiet");
  await does(() => cursor.keys.step(1)); expect(now()[0]).toBe(6);
});

test("in a folded group the row is not current, and a step leaves the group", async () => {
  await press(3);
  const order = tracks(1, 2, 3, 4, 5);
  await give([1, 5], undefined, { order });
  expect(now()[0]).toBeNull();
  await does(() => cursor.keys.step(1)); expect(now()[0]).toBe(5);
  await give([1], undefined, { order });
  await does(() => cursor.keys.step(1)); expect(now()[0]).toBeNull();
  await does(() => cursor.keys.step(-1)); expect(now()[0]).toBe(1);
});

test("typed text begins at its first row; an emptied field keeps the track; every list comes back where it was left", async () => {
  await press(4); top.current = 120;
  a = { ...a, q: "x" }; await give([3, 4], "typed");
  expect([now()[0], cursor.scroll]).toEqual([3, { top: 0 }]);
  await press(4);
  a = { ...a, q: "" }; await give([1, 2, 3, 4, 5], "typed");
  expect([now()[0], cursor.scroll]).toEqual([4, {}]);
  a = { ...a, src: "crate:1" }; await draw();
  // The old rows stand until the answer, and so does their row.
  expect(now()[0]).toBe(4);
  await give([8, 9], "step");
  expect([now()[0], cursor.scroll]).toEqual([8, { top: 0 }]);
  a = { ...a, src: "all" }; await give([1, 2, 3, 4, 5], "step");
  expect([now()[0], cursor.scroll]).toEqual([4, { top: 120 }]);
});

test("another order starts at its top, at once and when the numbers come; another track to follow keeps the row and shows it", async () => {
  await press(4);
  a = { ...a, order: { key: "bpm", dir: "asc" } }; await give([5, 4, 3, 2, 1], "step");
  expect([now()[0], cursor.scroll]).toEqual([5, { top: 0 }]);
  a = { ...a, order: { key: "fit", dir: "desc" } }; const ref = { id: 9, deck: "A" as const };
  await give([5, 4, 3, 2, 1], "step", { ref });
  await give([2, 3, 1, 4, 5], "step", { ref }); expect(now()[0]).toBe(2);
  await press(1);
  await give([2, 3, 4, 1], "quiet", { ref }); expect([now()[0], cursor.scroll]).toEqual([1, { y: 80 }]);
  await give([3, 1, 4, 2], "quiet", { ref: { id: 8, deck: "B" } }); expect([now()[0], cursor.scroll]).toEqual([1, {}]);
  // Another filter keeps a track that is still there.
  a = { ...a, q: "x" }; await give([4, 1], "step"); expect([now()[0], cursor.scroll]).toEqual([1, {}]);
  a = { ...a, q: "y" }; await give([4, 2], "step"); expect([now()[0], cursor.scroll]).toEqual([4, { top: 0 }]);
});

test("the controller: its knob is the same cursor, held LOAD adds to the set, a push tells the keys", async () => {
  await does(() => { moveBrowse(1); moveBrowse(1); expect(getBrowseSelected()?.id).toBe(3); expect(cursor.keys.current()?.id).toBe(3); });
  expect(now()[0]).toBe(3);
  const other = tracks(77)[0];
  await does(() => { registerBrowseList("library-set", () => ({ rows: () => [other], onCursor() {} })); registerPane("library-set", { step() {}, current: () => other, element: () => null }); });
  expect(shown?.id).toBe(3);
  await does(() => cycleFocus()); expect(shown?.id).toBe(77);
  await does(() => focusBrowseList("one-list")); expect(shown?.id).toBe(3);
});
