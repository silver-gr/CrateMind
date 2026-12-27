// Today's set column on «Μία οθόνη» (src/one/set/): what is active, what adds to it, and whom the keys mean while it is open, closed
// or covered. The column itself is today's and is stood in for here; its own tests are librarySplit and setColumn.
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { act, useEffect, useLayoutEffect, type ComponentProps } from "react";
import { MemoryRouter } from "react-router-dom";
import { toast } from "sonner";
import * as crates from "../src/components/library/LibraryCrates";
import * as panel from "../src/components/library/ActiveSetPanel";
import * as drawer from "../src/components/library/SetPaneDrawer";
import * as column from "../src/components/library/SetSplitColumn";
import { api } from "../src/lib/api";
import { cycleFocus, focusBrowseList, getFocusedBrowseId, moveBrowse, resetBrowseForTests, useBrowseList } from "../src/lib/browseTarget";
import { announceProfile } from "../src/lib/profileUpdates";
import { attachBlankListListeners, clearBlankList, storeBlankList } from "../src/lib/libraryListCache";
import * as trackMenu from "../src/lib/menus/useTrackMenu";
import { setOne } from "../src/lib/onePrefs";
import { getPref, resetPrefs, setPref } from "../src/lib/prefs";
import * as removed from "../src/lib/removedTracks";
import { SET_CHANGED } from "../src/lib/setChanges";
import * as platform from "../src/lib/settingsWindow";
import type { DJSet, SetSummary, Track } from "../src/lib/types";
import * as addition from "../src/lib/useSetTrackAddition";
import { LIST, registerPane, useCurrentRow, type PaneKeys } from "../src/one/keys";
import { geometry } from "../src/one/layout";
import { menuLoads } from "../src/one/loadDeck";
import { resetCatalogueForTests } from "../src/one/set/catalogue";
import { addToSet, OneSet, SetWord } from "../src/one/set/OneSet";
import { OneLayoutContext } from "../src/one/useLayout";
import { onePage } from "./onePage";

const at = onePage();
const track = (id: number) => ({ id, title: `Δοκιμή ${id}`, file_name: `${id}.wav` }) as Track;
const summary = (id: number, title: string, track_count = 3): SetSummary => ({ id, title, track_count, created_at: "", duration_seconds: 0 }) as SetSummary;
type Props = ComponentProps<typeof column.default>;

/** The column's stand-in: today's rows as buttons, its place in the browse store, its drawer's host. */
let props: Props;
const rows = [track(11), track(12), track(13)];
function Column(given: Props) {
  props = given;
  const covered = given.paneDrawer !== null && given.room! < 700;
  const { bind } = useBrowseList("library-set", { rows: () => (covered ? [] : rows), onCursor: t => given.onOpenTrack(t.id) }, given.selectedTrackId, !covered);
  const mode = given.paneDrawer ? (covered ? "overlay" : "column") : null;
  useLayoutEffect(() => given.onPaneLayout({ mode, covered }), [given.onPaneLayout, mode, covered]);
  return <div>
    <button aria-haspopup="dialog">Sets</button>
    <button aria-controls="library-pane-crates-drawer" onClick={() => given.onPaneDrawer("crates")}>Crates</button>
    <div {...bind} data-rows>{rows.map(t => <button key={t.id} data-row={t.id} onClick={() => given.onOpenTrack(t.id)}>{t.title}</button>)}</div>
    <div ref={given.drawerHost} />
  </div>;
}

let sets: SetSummary[];
let answers: ((value: SetSummary[]) => void)[];
let hold: boolean;
let added: [number, number[]][];
let adding: (() => void) | null;
let told: string[];
let current: Track | null;
const top = track(1);
const list: PaneKeys = { step() {}, current: () => top, element: () => at.document.querySelector("[data-list]") as unknown as HTMLElement };

function Screen({ W }: { W: number }) {
  const g = geometry(W, 1300, { decks: "mouse", setOpen: getOpen(), fit: false, wide: false, gap: 0, playhead: 1 / 3, hide: [] });
  useBrowseList(LIST, { rows: () => [track(1), track(2)], onCursor() {} });
  useEffect(() => focusBrowseList(LIST), []);
  current = useCurrentRow();
  return <OneLayoutContext value={g}><div data-list tabIndex={-1} /><SetWord /><OneSet /></OneLayoutContext>;
}
const getOpen = () => (getPref("one") as { setOpen?: boolean } | null)?.setOpen !== false;
const settle = () => act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); });
/** Again after a preference of its own: the size function is asked where the test renders. */
const show = async (W = 2300) => { await act(async () => { await at.render(<MemoryRouter><Screen W={W} /></MemoryRouter>); }); await settle(); };
let undo: (() => void)[] = [];

beforeEach(() => {
  resetPrefs(); resetBrowseForTests(); resetCatalogueForTests(); clearBlankList();
  sets = [summary(1, "Παλιό"), summary(2, "Warm-up 138", 14)];
  answers = []; hold = false; added = []; adding = null; told = []; current = null;
  spyOn(api, "setSummaries").mockImplementation(() => (hold ? new Promise(done => { answers.push(done); }) : Promise.resolve(sets)));
  spyOn(column, "default").mockImplementation(Column as never);
  spyOn(drawer, "default").mockImplementation((({ id, children }: { id: string; children: unknown }) => <section id={`library-pane-${id}-drawer`} data-set-pane-drawer={id} tabIndex={-1}>{children as never}</section>) as never);
  spyOn(crates, "default").mockImplementation((() => <p>crates</p>) as never);
  spyOn(panel, "default").mockImplementation((() => <p>ανάλυση</p>) as never);
  spyOn(platform, "isMacPlatform").mockReturnValue(true);   // the keys here are the Mac's (⌘\); CI runs this file on Linux
  spyOn(trackMenu, "useTrackMenu").mockReturnValue({ menu: {}, trackRows: {}, dialogs: null } as never);
  spyOn(addition, "useSetTrackAddition").mockImplementation(() => ({
    addToSet: async (set: number, id: number) => { if (adding) await new Promise<void>(done => { adding = done; }); added.push([set, [id]]); return true; },
    addManyToSet: async (set: number, ids: number[]) => { added.push([set, ids]); return ids.length; }, duplicateDialog: null,
  }) as never);
  for (const kind of ["info", "success", "error"] as const) spyOn(toast, kind).mockImplementation((text => { told.push(String(text)); return ""; }) as never);
  undo.push(registerPane(LIST, list), attachBlankListListeners(at.window as unknown as EventTarget));
});
afterEach(() => { for (const run of undo.splice(0).reverse()) run(); mock.restore(); resetPrefs(); resetBrowseForTests(); resetCatalogueForTests(); clearBlankList(); });

test("the last chosen set is active, else the newest; the closed word names it and opens it", async () => {
  await show();
  expect(props.activeSetId).toBe(2);
  await act(async () => setPref("setsLastId", 1));
  expect(props.activeSetId).toBe(1);
  await act(async () => setOne({ setOpen: false }));
  await show();
  expect(at.text()).toContain("Παλιό 3");
  await at.press(at.get("button"));
  await show();
  expect(at.text()).toContain("Κλείσιμο set");
});

test("a new set is there and active at once, a deleted one never shows again, and a late answer is dropped", async () => {
  await show();
  hold = true;
  await act(async () => { props.onSetUpsert({ id: 9, title: "Νέο" } as DJSet); props.onActiveSetChange(9); });
  expect([props.activeSetId, props.sets.map(set => set.id)]).toEqual([9, [9, 1, 2]]);
  await act(async () => props.onSetsChanged([2]));
  expect(props.sets.map(set => set.id)).toEqual([9, 1]);
  // The first question was asked before the set was deleted.
  await act(async () => answers[0]([summary(1, "Παλιό"), summary(2, "Warm-up 138")]));
  expect(props.sets.map(set => set.id)).toEqual([9, 1]);
  await act(async () => answers[1]([summary(9, "Νέο", 1), summary(1, "Παλιό")]));
  expect(props.sets.map(set => set.id)).toEqual([9, 1]);
});

test("two quick additions, and one after «Προσθήκη σε άλλο set», all land, in order, in the set active at the press", async () => {
  await show();
  adding = () => {};
  const first = props.addToSet(5, 70);
  void addToSet([track(1)]);
  await act(async () => setPref("setsLastId", 1));
  void addToSet([track(2), track(3)]);
  await settle();
  expect(added).toEqual([]);
  const open = adding; adding = null;
  await act(async () => { open?.(); await first; });
  await settle();
  expect(added).toEqual([[5, [70]], [2, [1]], [1, [2, 3]]]);
  expect(told).toEqual(["Προστέθηκε «Δοκιμή 1» στο «Warm-up 138»", "Προστέθηκαν 2 στο «Παλιό»"]);
});

test("without a set nothing is added, and it says why; a closed column hands the running mix its new order", async () => {
  const follow = spyOn(removed, "followRemovalInMix").mockResolvedValue(undefined);
  hold = true;
  await show();
  await addToSet([track(1)]);
  await act(async () => answers[0]([]));
  await addToSet([track(1)]);
  expect(told).toEqual(["Τα sets δεν έχουν φορτωθεί ακόμη.", "Δεν υπάρχει set. Φτιάξε ένα με «Νέο set»."]);
  hold = false;
  await act(async () => { props.onRetrySets(); });
  await settle();
  await act(async () => addToSet([track(1)]));
  expect(follow).not.toHaveBeenCalled();
  await act(async () => setOne({ setOpen: false }));
  await show();
  await act(async () => addToSet([track(1)]));
  expect(follow.mock.calls).toEqual([[[2]]]);
});

test("a press on a set row makes it the current row, with its ratings; the wheel over the column changes neither pane nor row", async () => {
  storeBlankList([{ ...track(12), energy: 7 } as Track]);
  await show();
  expect(current?.id).toBe(1);
  await at.send(at.get("[data-rows]"), "wheel", { deltaY: 30 });
  expect([getFocusedBrowseId(), current?.id]).toEqual([LIST, 1]);
  await at.press(at.get('[data-row="12"]'));
  expect(current).toMatchObject({ id: 12, energy: 7 });
  await act(async () => announceProfile(12, { energy: 3 }));
  expect(current).toMatchObject({ id: 12, energy: 3 });
  await act(async () => moveBrowse(1));
  expect([current?.id, props.selectedTrackId]).toEqual([13, 13]);
  // A row the collection has not been read for is still the current one.
  expect(current?.energy).toBeUndefined();
});

test("closed, or under a drawer that covers it, the column takes no key, and the knob's push stays on the list; the focus stays in the drawer", async () => {
  await show(1440);
  await at.press(at.get('[data-row="11"]'));
  expect([getFocusedBrowseId(), current?.id]).toEqual(["library-set", 11]);
  await at.press(at.get('[aria-controls="library-pane-crates-drawer"]'));
  await settle();
  expect(current?.id).toBe(1);
  await act(async () => cycleFocus());
  expect(getFocusedBrowseId()).toBe(LIST);
  at.get("[data-set-pane-drawer]").focus();
  await act(async () => setOne({ setOpen: false }));
  await show(1440);
  await act(async () => cycleFocus());
  expect([getFocusedBrowseId(), current?.id]).toEqual([LIST, 1]);
});

test("⌘\\ opens and closes it, not behind a window; a track dropped on the closed word is added; the cover asks the one load rule", async () => {
  await show();
  expect(props.onPlay).toBe(menuLoads.play);
  const press = () => at.key("Backslash", "\\", { metaKey: true, ctrlKey: false });
  await press();
  expect(getOpen()).toBe(false);
  const open = at.document.body.appendChild(at.document.createElement("div"));
  open.setAttribute("role", "dialog"); open.setAttribute("data-state", "open");
  await press();
  expect(getOpen()).toBe(false);
  open.remove();
  await show();
  const word = at.get("button"), drag = await import("../src/lib/trackDrag");
  const dataTransfer = { types: [drag.TRACK_DRAG_TYPE], setData() {}, setDragImage() {}, getData: () => "7", dropEffect: "" };
  drag.startTrackDrag({ dataTransfer } as never, track(7));
  await at.send(word, "dragenter", { dataTransfer });
  expect(word.className).toContain("bg-(--cm-selected)");
  await at.send(word, "drop", { dataTransfer });
  await settle();
  expect(added).toEqual([[2, [7]]]);
  await press();
  expect(getOpen()).toBe(true);
});

test("after the mouse the list of sets does not keep the focus from the pane; a key that brought it there leaves it", async () => {
  await show();
  const picker = at.get('[aria-haspopup="dialog"]');
  await at.press(at.get('[data-row="12"]'));
  await at.press(picker);
  const box = at.document.activeElement!;
  expect(box === picker).toBe(false);
  expect(box.contains(picker)).toBe(true);
  await at.key("Tab", "Tab");
  await act(async () => picker.focus());
  expect(at.document.activeElement === picker).toBe(true);
});

test("the list of sets is read again a moment after the last change, once", async () => {
  await show();
  const before = (api.setSummaries as unknown as { mock: { calls: unknown[] } }).mock.calls.length;
  for (let i = 0; i < 5; i++) await at.tell(SET_CHANGED, { setId: 2 });
  await act(async () => { await Bun.sleep(260); });
  expect((api.setSummaries as unknown as { mock: { calls: unknown[] } }).mock.calls.length).toBe(before + 1);
});
