// The keys of «Μία οθόνη» (src/one/keys.ts, list/rowRating.ts): what each does, on which pane, and when all of them rest.
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { act } from "react";
import { toast } from "sonner";
import { cycleFocus, focusBrowseList, getFocusedBrowseId, registerBrowseList, resetBrowseForTests } from "../src/lib/browseTarget";
import * as bulk from "../src/lib/bulkUndo";
import * as rating from "../src/lib/fastRating";
import { resetMixer } from "../src/lib/mixer";
import { PlayerProvider, usePlayer } from "../src/lib/player";
import { resetPrefs } from "../src/lib/prefs";
import * as platform from "../src/lib/settingsWindow";
import type { Track } from "../src/lib/types";
import { closeVisuals, openVisuals } from "../src/lib/visuals";
import { closePop, openPop } from "../src/one/blocks/pop";
import { activePane, LIST, paneChanged, registerPane, useCurrentRow, useOneKeys, type PaneKeys } from "../src/one/keys";
import * as loads from "../src/one/loadDeck";
import * as set from "../src/one/set/OneSet";
import { currentStep, openStep, resetStepsForTests } from "../src/one/steps";
import { onePage } from "./onePage";

const at = onePage();
const track = (id: number, more: object = {}) => ({
  id, title: `Δοκιμή ${id}`, file_name: `${id}.wav`, missing: false, personal_status: null, energy: 4, darkness: null, valence: null, melody: null, set_role: null, ...more,
}) as unknown as Track;

let did: unknown[];
let row: Track | null;
let targets: Track[] | null;
let out: Promise<boolean> | null;
let player: ReturnType<typeof usePlayer>;
let shown: Track | null;
let undo: (() => void)[];
let spies: { mockRestore(): void }[];
let mac: boolean;
const note = (name: string) => (...args: unknown[]) => { did.push([name, ...args]); };

const pane = (name: string, more: Partial<PaneKeys> = {}): PaneKeys => ({
  step: note(`${name} step`), current: () => row, element: () => document.querySelector<HTMLElement>(`#${name}`), ...more,
});
const list: PaneKeys = pane("list", {
  edge: note("edge"), toggleOpen: note("open"), listen: note("listen"), clear: note("clear"), targets: () => targets ?? (row ? [row] : []), waiting: () => out,
  find: note("find"), sources: note("sources"), byFit: note("byFit"),
});

beforeEach(async () => {
  resetPrefs(); resetMixer(); resetBrowseForTests(); resetStepsForTests(); closePop();
  did = []; row = track(7); targets = null; out = null; mac = true;
  spies = [
    spyOn(platform, "isMacPlatform").mockImplementation(() => mac),
    spyOn(rating, "writeRating").mockImplementation(async (action, of, values) => { did.push(["rate", of.id, action?.patch, values]); return true; }),
    spyOn(bulk, "applyBulkProfile").mockImplementation(async (ids, patch) => { did.push(["bulk", ids, patch]); }),
    spyOn(loads, "loadOnDeck").mockImplementation((deck, of) => { did.push(["load", deck, of.id]); return deck === "B" ? "όχι" : null; }),
    spyOn(set, "addToSet").mockImplementation(async of => { did.push(["add", ...of.map(one => one.id)]); }),
    spyOn(toast, "info").mockImplementation(text => { did.push(["say", text]); return ""; }),
  ];
  function Keys() { useOneKeys(); player = usePlayer(); shown = useCurrentRow(); return null; }
  await at.render(<PlayerProvider><Keys />
    <div id="list" tabIndex={0}><button id="b" /></div><div id="set" tabIndex={0}><i data-set-pane-drawer=""><button id="drawer" /></i></div>
    <input data-one-find="" /><textarea /><i data-one-decks=""><b role="slider" tabIndex={0} /></i>
  </PlayerProvider>);
  await act(async () => { undo = [registerBrowseList(LIST, () => ({ rows: () => [], onCursor() {} })), registerPane(LIST, list)]; });
  at.get("#list").focus();
});
afterEach(async () => { await act(async () => { closeVisuals(); closePop(); undo.forEach(one => one()); }); spies.forEach(one => one.mockRestore()); resetBrowseForTests(); resetStepsForTests(); resetPrefs(); });

const put = (deck: "A" | "B") => act(async () => { player.load(deck, track(90), { play: false }); });
/** What one key did, and whether it was taken. */
const press = async (code: string, key: string, init = {}) => { did = []; const event = await at.key(code, key, init); return [...did, ...(event.defaultPrevented ? ["taken"] : [])]; };
const alt = { altKey: true }, cmd = { metaKey: true, ctrlKey: false };

test("each key does one thing, on a Greek layout too, and only a step repeats", async () => {
  for (const [code, key, what] of [
    ["KeyJ", "j", ["list step", 1]], ["KeyJ", "ξ", ["list step", 1]], ["KeyK", "κ", ["list step", -1]], ["ArrowDown", "ArrowDown", ["list step", 1]], ["ArrowUp", "ArrowUp", ["list step", -1]],
    ["Home", "Home", ["edge", "first"]], ["End", "End", ["edge", "last"]], ["Enter", "Enter", ["open"]], ["KeyS", "σ", ["add", 7]], ["KeyN", "ν", ["byFit"]], ["KeyG", "γ", ["sources"]],
    ["Slash", "/", ["find"]], ["Space", " ", ["listen"]],
  ] as const) {
    expect(await press(code, key), code).toEqual([[...what], "taken"]);
    expect((await press(code, key, { repeat: true })).filter(one => one !== "taken"), code).toEqual(what[0] === "list step" ? [[...what]] : []);
  }
  expect(await press("Escape", "Escape")).toEqual([["clear"]]);
  // Another combination is somebody else's.
  for (const held of [cmd, alt, { shiftKey: true }]) expect(await press("KeyJ", "j", held)).toEqual([]);
});

test("with the focus on the pitch fader the list's letters and the ratings go on", async () => {
  await act(async () => at.get('[role="slider"]').focus());
  expect(await press("KeyJ", "ξ")).toEqual([["list step", 1], "taken"]);
  expect(await press("KeyW", "∑", alt)).toEqual([["rate", 7, { personal_status: "weapon" }, { personal_status: null }], "taken"]);
});

test("with empty decks the plain keys rate, with a loaded one only ⌥ does, and M is free", async () => {
  expect(await press("Digit3", "3")).toEqual([["rate", 7, { energy: 6 }, { energy: 4 }], "taken"]);
  expect(await press("Digit3", "#", { shiftKey: true })).toEqual([["rate", 7, { darkness: 6 }, { darkness: null }], "taken"]);
  expect(await press("KeyA", "α")).toEqual([["rate", 7, { personal_status: "approved" }, { personal_status: null }], "taken"]);
  expect(await press("KeyT", "t")).toEqual([["rate", 7, { personal_status: "testing" }, { personal_status: null }], "taken"]);
  expect(await press("KeyM", "m")).toEqual([]);
  expect(await press("Digit3", "3", { repeat: true })).toEqual([]);
  await put("B");
  for (const [code, key] of [["Digit3", "3"], ["KeyA", "a"], ["KeyX", "x"], ["Space", " "]]) expect(await press(code, key), code).toEqual([]);
  expect(await press("Digit7", "§", alt)).toEqual([["rate", 7, { melody: 5 }, { melody: null }], "taken"]);
  expect(await press("KeyW", "∑", alt)).toEqual([["rate", 7, { personal_status: "weapon" }, { personal_status: null }], "taken"]);
  expect(await press("Digit2", "€", { altKey: true, shiftKey: true })).toEqual([["rate", 7, { darkness: 4 }, { darkness: null }], "taken"]);
  // AltGr on Windows arrives as Ctrl and Alt.
  expect(await press("Digit3", "3", { altKey: true, ctrlKey: true })).toEqual([]);
});

test("a selection is one edit, a row without its profile gets no undo, and without a row nothing is written", async () => {
  targets = [track(1), track(7)];
  expect(await press("Digit5", "5")).toEqual([["bulk", [1, 7], { energy: 10 }], "taken"]);
  expect(await press("KeyS", "s")).toEqual([["add", 1, 7], "taken"]);
  targets = null; row = track(7, { energy: undefined });
  expect(await press("Digit5", "5")).toEqual([["rate", 7, { energy: 10 }, undefined], "taken"]);
  row = null;
  for (const [code, key, init] of [["Digit5", "5", {}], ["KeyS", "s", {}], ["Digit1", "1", cmd]] as const) expect(await press(code, key, init), code).toEqual(["taken"]);
});

test("behind a window, a menu, a pop-up or «Οπτικά» no key of the list acts, and ⌘K goes on to the palette", async () => {
  const boxes = ["dialog", "menu"].map(role => () => {
    const box = document.body.appendChild(document.createElement("div"));
    box.setAttribute("role", role); box.setAttribute("data-state", "open");
    return () => box.remove();
  });
  for (const open of [...boxes, () => { openVisuals(); return closeVisuals; }, () => { openPop({ id: "x", at: { x: 0, y: 0 }, w: 9, Body: () => null }); return closePop; }]) {
    const close = open();
    for (const [code, key, init] of [["KeyJ", "j", {}], ["Digit3", "3", {}], ["Digit3", "3", alt], ["KeyS", "s", {}], ["KeyN", "n", {}], ["Digit2", "2", cmd], ["KeyK", "k", cmd], ["Space", " ", {}]] as const)
      expect(await press(code, key, init), `${code} ${open}`).toEqual([]);
    close();
  }
  expect(await press("KeyJ", "j")).toHaveLength(2);
});

test("⌘1, ⌘2 and ⌥S act while he types in the list's field, and in no other", async () => {
  expect(await press("Digit2", "2", cmd)).toEqual([["load", "B", 7], ["say", "όχι"], "taken"]);
  at.get("input").focus();
  expect(await press("Digit1", "1", cmd)).toEqual([["load", "A", 7], "taken"]);
  expect(await press("KeyS", "ß", alt)).toEqual([["add", 7], "taken"]);
  for (const [code, key, init] of [["KeyJ", "j", {}], ["Digit3", "3", alt], ["Space", " ", {}], ["Slash", "/", {}], ["Home", "Home", {}]] as const) expect(await press(code, key, init), code).toEqual([]);
  mac = false;
  expect(await press("Digit1", "1", { ctrlKey: true })).toEqual([["load", "A", 7], "taken"]);
  expect(await press("Digit1", "1", cmd)).toEqual([]);
  mac = true;
  at.get("textarea").focus();
  expect(await press("Digit1", "1", cmd)).toEqual([]);
  expect(await press("KeyS", "ß", alt)).toEqual([]);
});

test("with a search out ⌘2 waits, then loads the first row of the new text, and nothing when none came", async () => {
  let stand!: (ok: boolean) => void;
  const search = () => { out = new Promise<boolean>(done => { stand = done; }); };
  search();
  expect(await press("Digit1", "1", cmd)).toEqual(["taken"]);
  row = track(8);
  await act(async () => stand(true));
  expect(did).toEqual([["load", "A", 8]]);
  search();
  await press("KeyS", "ß", alt);
  await act(async () => stand(false));
  expect(did).toEqual([]);
});

test("⌘K takes the field, a second one passes; ⌘[ and ⌘] walk the lists and never the browser", async () => {
  let palette = 0;
  const hear = (event: Event) => { if ((event as KeyboardEvent).code === "KeyK" && !event.defaultPrevented) palette++; };
  at.window.addEventListener("keydown", hear);
  expect(await press("KeyK", "κ", cmd)).toEqual([["find"], "taken"]);
  expect(palette).toBe(0);
  at.get("input").focus();
  expect(await press("KeyK", "k", cmd)).toEqual([]);
  expect(palette).toBe(1);
  await act(async () => openStep("/library?q=forest"));
  expect(await press("BracketLeft", "[", cmd)).toEqual(["taken"]);
  expect(currentStep()).toBe("/library");
  openVisuals();
  expect(await press("BracketRight", "]", cmd)).toEqual(["taken"]);
  expect(currentStep()).toBe("/library");
  closeVisuals();
  await press("BracketRight", "]", cmd);
  expect(currentStep()).toBe("/library?q=forest");
});

test("only ⌘K itself is the search's: in a field the Mac's Ctrl+K and ⌘⇧K stay with the field, elsewhere they go on to the palette", async () => {
  let palette = 0;
  // As the palette listens: it asks neither which of the two is held nor whether somebody has taken the key.
  const hear = (event: Event) => { if ((event as KeyboardEvent).code === "KeyK") palette++; };
  at.window.addEventListener("keydown", hear);
  const ctrl = { ctrlKey: true }, others = [ctrl, { metaKey: true, shiftKey: true }, { metaKey: true, altKey: true }];
  for (const field of ["textarea", "input"]) {
    at.get(field).focus();
    for (const held of others) expect(await press("KeyK", "k", held), `${field} ${JSON.stringify(held)}`).toEqual([]);
  }
  expect(palette).toBe(0);
  at.get("textarea").focus();
  expect(await press("KeyK", "k", cmd)).toEqual([["find"], "taken"]);
  at.get("#list").focus();
  for (const held of others) expect(await press("KeyK", "k", held), JSON.stringify(held)).toEqual([]);
  expect(palette).toBe(3);
  mac = false;
  expect(await press("KeyK", "k", ctrl)).toEqual([["find"], "taken"]);
  expect(await press("KeyK", "k", cmd)).toEqual([]);
  expect(palette).toBe(4);
  at.window.removeEventListener("keydown", hear);
});

test("a button with the focus has ↵ and Space for itself", async () => {
  at.get("#b").focus();
  expect(await press("Enter", "Enter")).toEqual([]);
  expect(await press("Space", " ")).toEqual([]);
  expect(await press("KeyJ", "j")).toEqual([["list step", 1], "taken"]);
});

test("the keys follow the knob to the set's pane; closed, it gives keys, knob, row and focus back", async () => {
  const other = track(3);
  let close: () => void = () => {};
  const open = () => act(async () => {
    const knob = registerBrowseList("library-set", () => ({ rows: () => [], onCursor() {} })), keys = registerPane("library-set", pane("set", { current: () => other }));
    close = () => { keys(); knob(); };
  });
  await open();
  expect(shown).toBe(row);
  // A push on the knob tells no pane by itself: the list does (list/cursor.ts).
  await act(async () => { cycleFocus(); paneChanged(); });
  expect(shown).toBe(other);
  expect(activePane()).toBe(at.get("#set") as never);
  expect(await press("KeyJ", "j")).toEqual([["set step", 1], "taken"]);
  expect(await press("KeyS", "s")).toEqual([["add", 3], "taken"]);
  expect(await press("KeyN", "n")).toEqual([["byFit"], "taken"]);
  expect(await press("Enter", "Enter")).toEqual([]);
  at.get("#set").focus();
  await act(async () => close());
  expect([getFocusedBrowseId(), shown, at.document.activeElement.id]).toEqual([LIST, row, "list"]);
  // A drawer over the pane keeps the focus, or its Esc would not close it.
  await open();
  await act(async () => { focusBrowseList("library-set"); });
  at.get("#drawer").focus();
  await act(async () => close());
  expect([getFocusedBrowseId(), at.document.activeElement.id]).toEqual([LIST, "drawer"]);
});
