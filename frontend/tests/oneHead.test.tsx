// The head of «Μία οθόνη»'s list (src/one/list/ListHead.tsx, FindField.tsx) and what it opens: the sources, the columns, and the reasons of
// a number under «Μετά». Radix needs more than the page of these tests, so a pop-up's body is drawn by itself.
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { act, type ReactNode } from "react";
import { toast } from "sonner";
import { api } from "../src/lib/api";
import { resetBrowseForTests } from "../src/lib/browseTarget";
import { CLOSED_AT_FIRST, normalizeOne } from "../src/lib/onePrefs";
import { PlayerProvider } from "../src/lib/player";
import { getPref, resetPrefs } from "../src/lib/prefs";
import * as platform from "../src/lib/settingsWindow";
import type { Track } from "../src/lib/types";
import { readListAddress } from "../src/one/address";
import { closePop, isPopOpen, type PopSpec } from "../src/one/blocks/pop";
import { registerPane } from "../src/one/keys";
import { geometry, type Situation } from "../src/one/layout";
import { columnsPop } from "../src/one/list/ColumnsPop";
import * as fits from "../src/one/list/fit";
import { fitPop } from "../src/one/list/FitPop";
import { ListHead, type HeadKeys } from "../src/one/list/ListHead";
import { sourcePop } from "../src/one/list/SourcePop";
import * as sources from "../src/one/list/sources";
import type { ListRows } from "../src/one/list/useListRows";
import * as loads from "../src/one/loadDeck";
import * as set from "../src/one/set/OneSet";
import { changeStep, currentStep, goStep, openStep, resetStepsForTests, useStep } from "../src/one/steps";
import { OneLayoutContext } from "../src/one/useLayout";
import { onePage, type OnePage } from "./onePage";

const at = onePage();
const track = (id: number) => ({ id, title: `Δοκιμή ${id}`, file_name: `${id}.wav`, artist: null }) as unknown as Track;
const query = (q = "") => ({ id: "all", name: "Συλλογή", count: null, read: { kind: "query" as const, q } });
const keys: { current: HeadKeys | null } = { current: null };

let rows: ListRows, typed: string[], selected: Track[], arrives: ((ok: boolean) => void) | null, pane: () => void, spies: { mockRestore(): void }[];
const spy = (made: { mockRestore(): void }) => { spies.push(made); };

function Head() {
  const [path, search = ""] = useStep().split("?");
  return <ListHead a={readListAddress(path, search)!} rows={rows} keys={keys} selected={selected} menu={{ entries: () => [] }} />;
}
const draw = (W = 2300, H = 1300, more: Partial<Situation> = {}, inside: ReactNode = <Head />) => at.render(
  <PlayerProvider><OneLayoutContext value={geometry(W, H, { decks: "slim", setOpen: true, fit: false, wide: false, gap: 0, playhead: 0.5, hide: [...CLOSED_AT_FIRST], ...more })}><div id="rows" tabIndex={0} />{inside}</OneLayoutContext></PlayerProvider>);
const field = () => at.get("[data-one-find]");
const chips = () => at.all('[aria-label^="Αφαίρεση φίλτρου"]').map(box => box.textContent);
const button = (text: string) => at.all("button").find(box => box.textContent.includes(text))!;
const inList = () => at.document.activeElement.id === "rows";
const step = (address: string) => act(async () => openStep(address));
/** The answer to what he typed: its address, as useListRows writes it. */
const asked = () => act(async () => changeStep(`/library?q=${encodeURIComponent(typed.at(-1)!.trim())}`));
const body = ({ Body }: Pick<PopSpec, "Body">, more?: Partial<Situation>) => draw(2300, 1300, more, <Body />);
type Box = ReturnType<OnePage["get"]>;

beforeEach(() => {
  resetPrefs(); resetBrowseForTests(); resetStepsForTests(); openStep("/library"); closePop();
  typed = []; selected = []; arrives = null;
  rows = {
    source: query(), view: [track(1), track(2)], rows: [], order: null, total: 2, seconds: 7500, loading: false, failed: false, retry() {}, answer: { by: "step" }, toggleGroup() {},
    typed: text => { typed.push(text); }, waiting: () => (arrives === null ? null : new Promise(done => { arrives = done; })), ref: null, fit: { scores: new Map(), ready: false },
  };
  pane = registerPane("one-list", { step() {}, current: () => null, element: () => at.get("#rows") as unknown as HTMLElement });
  spies = [
    spyOn(api, "artistNames").mockResolvedValue([{ name: "Kova", track_count: 12 }, { name: "Kovara", track_count: 3 }] as never),
    spyOn(platform, "isMacPlatform").mockReturnValue(true),   // the head's words are the Mac's (⌘K); CI runs this file on Linux
  ];
});
afterEach(async () => { await at.unmount(); pane(); await act(async () => closePop()); spies.forEach(one => one.mockRestore()); resetPrefs(); resetStepsForTests(); resetBrowseForTests(); });

test("every key goes to the list at once, and the answer never moves the text he is typing", async () => {
  await draw();
  await at.type(field(), "ko");
  expect(typed).toEqual(["ko"]);
  await asked();
  await at.type(field(), "kova ");
  expect([typed.at(-1), field().value]).toEqual(["kova ", "kova "]);
  await asked();
  expect([currentStep(), field().value]).toEqual(["/library?q=kova", "kova "]);
  // A title, a crate and ⌘[ do, also while the focus stands in the field.
  await act(async () => changeStep("/library?q=kova+status%3Aapproved"));
  expect([field().value, chips()]).toEqual(["kova", ["Εγκεκριμένο"]]);
  await step("/library?src=crate%3A4");
  expect([field().value, chips()]).toEqual(["", []]);
  await act(async () => goStep(-1));
  expect([field().value, chips()]).toEqual(["kova", ["Εγκεκριμένο"]]);
});

test("the words he types stand beside his filters; a filter goes with a press or a Backspace, a written one becomes a chip", async () => {
  await step("/library?q=status%3Aapproved+energy%3A7-8+night&sort=bpm");
  await draw();
  await at.type(field(), "melu");
  expect(typed.at(-1)).toBe("status:approved energy:7-8 melu");
  await asked();
  await at.press(at.get('[aria-label="Αφαίρεση φίλτρου: Εγκεκριμένο"]'));
  expect([currentStep(), chips(), field().value]).toEqual(["/library?q=energy%3A7-8+melu", ["Ενέργεια ώθηση"], "melu"]);
  await at.type(field(), "");
  await at.key("Backspace", "Backspace");
  expect([currentStep(), chips()]).toEqual(["/library", []]);
  await at.type(field(), "bpm:140-150 kova");
  expect(chips()).toEqual([]);
  await at.key("Enter", "Enter");
  expect([chips(), field().value, inList()]).toEqual([["140–150 BPM"], "kova", true]);
});

test("Esc empties the words, a second one leaves; ⌘K comes back to them", async () => {
  await step("/library?q=status%3Aapproved+kova");
  await draw();
  await act(async () => keys.current!.find());
  expect([at.document.activeElement === field(), field().selectionEnd]).toEqual([true, 4]);
  await at.key("Escape", "Escape");
  expect([field().value, typed, chips(), inList()]).toEqual(["", ["status:approved"], ["Εγκεκριμένο"], false]);
  await at.key("Escape", "Escape");
  expect(inList()).toBe(true);
});

test("what he says in his own words is offered as filters, and ↵ takes it when no title carries the words", async () => {
  const said = "σκοτεινά γύρω στα 148 σε 8A", meant = "/library?q=darkness%3A5%2B+bpm%3A146-150+key%3A8A";
  await draw();
  await at.type(field(), said);
  expect(at.get('[role="listbox"]').textContent).toBe("ΚατάλαβαΣκοτεινότητα αρκετό και πάνω · 146–150 BPM · Κλειδί 8AΔείξε στη λίστα");
  arrives = () => {};
  await at.key("Enter", "Enter");
  expect([inList(), at.all('[role="listbox"]').length]).toEqual([true, 0]);
  await asked(); await act(async () => arrives!(true));
  expect([field().value, chips()]).toEqual([said, []]);
  await at.type(field(), ""); await at.type(field(), said);
  await at.key("Enter", "Enter");
  await asked(); await act(async () => arrives!(false));
  expect([currentStep(), chips().length, field().value]).toEqual([meant, 3, ""]);
  // Another list came in between: what he said was for the one before.
  await step("/library"); await at.type(field(), said); await at.key("Enter", "Enter"); await step("/library?src=untagged"); await act(async () => arrives!(false));
  expect([currentStep(), field().value]).toEqual(["/library?src=untagged", ""]);
});

test("an artist is offered by name and becomes a filter beside the others, one artist at a time", async () => {
  await step("/library?q=artist%3AMelu+status%3Aapproved");
  await draw();
  await at.type(field(), "kov");
  const offered = () => at.all('[role="option"]').map(box => box.textContent);
  expect(offered()).toEqual(["Kova12", "Kovara3"]);
  expect(field().getAttribute("aria-expanded")).toBe("true");
  await at.press(at.all('[role="option"]')[0]);
  expect([currentStep(), chips(), field().value, inList()]).toEqual(["/library?q=status%3Aapproved+artist%3A%22Kova%22", ["Εγκεκριμένο", "Καλλιτέχνης Kova"], "", true]);
});

test("the head says how much there is, and which words find room", async () => {
  const says = () => at.get("[data-one-head]").textContent;
  await draw();
  expect(says()).toContain("Συλλογή▾2 tracks · 2 ώ 5 λ");
  rows = { ...rows, total: 23412 }; await draw();
  expect(says()).toContain("2 από 23.412 κομμάτια");
  rows = { ...rows, total: 2, ref: { id: 9, deck: "A" }, source: { ...query("untagged"), name: "Χωρίς χαρακτηρισμό" } };
  await step("/library?src=untagged&sort=-fit"); await draw(1440, 900);
  expect([says().startsWith("Χωρίς χαρακτηρισμό▾2⌘K"), !!button("Σειρά: τι μπαίνει μετά")]).toEqual([true, true]);
  selected = [track(1), track(2)]; await draw(1440, 900);
  expect([says().includes("Σειρά"), !!button("2 επιλεγμένα ▾"), !!button("Στήλες")]).toEqual([false, true, true]);
  selected = []; await draw();
  await at.press(button("Σειρά: τι μπαίνει μετά"));
  expect(currentStep()).toBe("/library?src=untagged");
  await act(async () => keys.current!.byFit());
  expect(currentStep()).toBe("/library?src=untagged&sort=-fit");
  // Without a track to follow N does nothing.
  await step("/library"); rows = { ...rows, ref: null }; await draw(); await act(async () => keys.current!.byFit());
  expect(currentStep()).toBe("/library");
  await act(async () => keys.current!.sources());
  expect(isPopOpen()).toBe(true);
});

test("the sources: another list keeps the order and drops the search; the search he stands on is kept as a crate", async () => {
  spy(spyOn(sources, "useSourceGroups").mockReturnValue([
    { head: null, rows: [{ src: "all", name: "Συλλογή", count: 4802 }] }, { head: "Crates", rows: [{ src: "crate:4", name: "Νύχτα", count: 7 }] },
    { head: "Έτοιμα φίλτρα", rows: [{ src: "all", q: "weapons", name: "Bangers", count: null }] },
  ]));
  const lit = () => at.all('[aria-current="true"]').map(box => box.textContent);
  await step("/library?q=weapons&sort=-bpm");
  await body(sourcePop("weapons"));
  expect([at.text(), lit()]).toEqual(["Συλλογή4.802CratesΚράτα το ως crateΝύχτα7Έτοιμα φίλτραBangers", ["Bangers"]]);
  await act(async () => button("Συλλογή").focus());
  await at.key("ArrowDown", "ArrowDown");
  expect(at.document.activeElement.textContent).toBe("Κράτα το ως crate");
  await at.press(button("Νύχτα"));
  expect([currentStep(), inList()]).toEqual(["/library?src=crate%3A4&sort=-bpm", true]);

  const made = spyOn(api, "createSearch").mockResolvedValue({ id: 9 } as never); spy(made);
  await step("/library?q=weapons&sort=-bpm");
  await at.press(button("Κράτα το ως crate"));
  const name = at.get('[aria-label="Όνομα crate"]');
  expect(name.value).toBe("Bangers");
  await at.type(name, "Τα δυνατά "); await at.send(at.get("form"), "submit");
  expect([made.mock.calls, currentStep()]).toEqual([[["Τα δυνατά", "weapons"]], "/library?src=crate%3A9&sort=-bpm"]);
  await body(sourcePop(""));
  expect(at.text()).not.toContain("Κράτα το ως crate");
});

test("the columns: shown, closed, without room, and how the rows look", async () => {
  await body(columnsPop());
  const box = (name: string) => at.all('[role="checkbox"]').find(one => one.textContent.startsWith(name))!;
  const list = () => normalizeOne(getPref("one")).list;
  expect(at.all('[role="checkbox"]')).toHaveLength(16);
  expect([box("BPM"), box("Μετά"), box("Προστέθηκε")].map(one => [one.textContent, one.getAttribute("aria-checked")])).toEqual([["BPM", "true"], ["Μετά, πόσο ταιριάζειθέλει track σε deck", "true"], ["Προστέθηκεδεν χωρά τώρα", "true"]]);
  await act(async () => at.get("#rows").focus());
  await at.press(box("BPM"));
  // A press of the mouse leaves the focus where it was, so Space stays the deck's.
  expect(inList()).toBe(true);
  expect([list().hide, box("BPM").getAttribute("aria-checked")]).toEqual([[...CLOSED_AT_FIRST, "bpm"], "false"]);
  await at.press(box("BPM")); await at.press(button("Ποιότητα"));
  expect(list().hide).toEqual(CLOSED_AT_FIRST.filter(key => key !== "quality"));
  for (const word of ["Άνετες", "Μεγάλα", "Αριθμοί"]) await at.press(button(word));
  expect(list()).toMatchObject({ rows: "wide", letters: "big", marks: "digits" });
});

test("the number's reasons, with the free deck and the set one press away", async () => {
  const did: unknown[] = [];
  spy(spyOn(fits, "usePairFit").mockReturnValue({ match: 93, reasons: ["+ BPM κοντά: 140->143", "- σύγκρουση key 8A→3A"] }));
  let why: string | null = "Παίζει";
  spy(spyOn(loads, "loadOnDeck").mockImplementation((deck, of) => { did.push([deck, of.id]); return why; }));
  spy(spyOn(set, "addToSet").mockImplementation(async of => { did.push(of.map(one => one.id)); }));
  spy(spyOn(toast, "info").mockImplementation(text => { did.push(text); return 1; }));
  await body(fitPop({ id: 9, deck: "A" }, track(5)));
  expect(at.all("li").map((box: Box) => box.children.map(one => one.textContent))).toEqual([["+", "BPM κοντά: 140 → 143"], ["−", "σύγκρουση key 8A→3A"]]);
  expect(at.text()).toContain("Μετά το A93 στα 100");
  await at.press(button("Φόρτωση στο B")); why = null; await at.press(button("Φόρτωση στο B")); await at.press(button("Στο set"));
  expect(did).toEqual([["B", 5], "Παίζει", ["B", 5], [5]]);
});
