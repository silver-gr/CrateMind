// The list of «Μία οθόνη» on the page (src/one/list/OneList.tsx, Row.tsx): how much of it is drawn, what a press does, where the focus
// stays, and what an address asks for once.
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { act, type ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import * as artwork from "../src/components/ui/Artwork";
import * as contextMenu from "../src/components/ui/context-menu";
import * as wave from "../src/components/WaveStripCell";
import { api } from "../src/lib/api";
import { resetBrowseForTests } from "../src/lib/browseTarget";
import * as menus from "../src/lib/menus/useTrackMenu";
import { resetMixer } from "../src/lib/mixer";
import { normalizeOne, setOne } from "../src/lib/onePrefs";
import { PlayerProvider } from "../src/lib/player";
import { getPref, resetPrefs } from "../src/lib/prefs";
import type { FitScore, Track } from "../src/lib/types";
import * as platform from "../src/lib/settingsWindow";
import * as structures from "../src/lib/trackStructureStore";
import * as removals from "../src/lib/useLibraryRemoval";
import * as plays from "../src/lib/useSessionPlays";
import { closePop, isPopOpen } from "../src/one/blocks/pop";
import { useOneKeys } from "../src/one/keys";
import { geometry } from "../src/one/layout";
import { forgetPlaces } from "../src/one/list/cursor";
import * as listening from "../src/one/list/listen";
import { OneList } from "../src/one/list/OneList";
import * as rating from "../src/one/list/rowRating";
import * as reads from "../src/one/list/useListRows";
import * as loads from "../src/one/loadDeck";
import { currentStep, openStep, resetStepsForTests } from "../src/one/steps";
import { OneLayoutContext } from "../src/one/useLayout";
import { onePage, type OnePage } from "./onePage";

const at = onePage();
type Box = ReturnType<OnePage["get"]>;
const track = (id: number, more: object = {}) => ({
  id, title: `Δοκιμή ${id}`, artist: "Κάποιος", file_name: `${id}.wav`, missing: false, personal_status: "approved", energy: 4, darkness: null, melody: 8, bpm: 140, key_text: "8A",
  play_count: 0, duration: 300, ...more,
}) as unknown as Track;
const source = (id: string) => ({ id, name: id, count: null, read: { kind: "query" as const, q: "" } });
const g = geometry(2300, 1300, { decks: "slim", setOpen: false, fit: true, wide: false, gap: 0, playhead: 0.5, hide: [] });

let rows: reads.ListRows, did: unknown[], drawn: number[], menu: { pick(row: Box): unknown; menu: { onOpenChange(open: boolean, subject: unknown): void } }, spies: { mockRestore(): void }[];
const note = (name: string) => (...args: unknown[]) => { did.push([name, ...args]); return null; };
const lines = (view: Track[]) => view.map((_, index) => ({ kind: "track" as const, index }));
const give = (view: Track[], more: Partial<reads.ListRows> = {}) => { rows = { ...rows, view, rows: lines(view), total: view.length, ...more }; };
async function draw() {
  await at.render(<MemoryRouter><PlayerProvider><OneLayoutContext value={g}><Keys /><OneList /></OneLayoutContext></PlayerProvider></MemoryRouter>);
  scroller().rect = { x: 0, y: 0, width: g.list.w, height: g.body };
  await at.measured(scroller());
}
function Keys() { useOneKeys(); return null; }
const row = (id: number) => at.get(`#one-row-${id}`);
const lit = () => at.all('[data-cur="true"]').map(box => box.dataset.oneRow);
const scroller = () => at.get('[role="grid"]');
const focused = () => at.document.activeElement === scroller();

beforeEach(() => {
  resetPrefs(); resetMixer(); resetBrowseForTests(); resetStepsForTests(); forgetPlaces(); closePop();
  did = []; drawn = [];
  rows = {
    source: source("all"), view: [], rows: [], order: null, total: 0, seconds: 0, loading: false, failed: false, retry: note("retry") as never, answer: { by: "step" },
    toggleGroup: note("fold") as never, typed: note("typed") as never, waiting: () => null, ref: null, fit: { scores: new Map(), ready: false },
  };
  give(Array.from({ length: 4800 }, (_, i) => track(i + 1)));
  const listen = { id: null, at: (of: Track, s: number) => note("hear")(of.id, s), toggle: (of: Track) => note("hear")(of.id), follow() {}, stop() {}, position: () => null };
  spies = [
    spyOn(platform, "isMacPlatform").mockReturnValue(true),
    spyOn(reads, "useListRows").mockImplementation(() => rows),
    spyOn(listening, "useListen").mockReturnValue(listen as unknown as listening.Listen),
    // Every row draws its cover once each time it draws.
    spyOn(artwork, "Artwork").mockImplementation((p: { trackId?: number }) => { drawn.push(p.trackId!); return <i />; }),
    spyOn(wave, "WaveStripCell").mockImplementation((p: { trackId: number; onPick?(s: number): void }) => <div data-wave-strip tabIndex={-1} onClick={e => { e.stopPropagation(); p.onPick?.(12); }} />),
    spyOn(contextMenu, "ActionContextMenu").mockImplementation((p: unknown) => { menu = p as typeof menu; return (p as { children: ReactNode }).children as never; }),
    spyOn(menus, "useTrackMenu").mockReturnValue({ menu: { entries: () => [] }, dialogs: null } as never),
    spyOn(removals, "useLibraryRemoval").mockReturnValue({ request: async () => {}, busy: false, dialog: null }),
    spyOn(plays, "useSessionPlays").mockReturnValue(new Set([2])),
    spyOn(api, "listTracks").mockResolvedValue([track(1)]), spyOn(structures, "useStructureSummary").mockImplementation(id => (id < 3 ? { quality: 1, sections: [] } : null)),
    spyOn(loads, "loadOnDeck").mockImplementation((deck, of) => note("load")(deck, of.id)), spyOn(loads, "loadOnFree").mockImplementation(of => note("free")(of.id)),
    spyOn(rating, "rateRows").mockImplementation((action, of) => { note("rate")(of.map(one => one.id), action.patch); }),
  ];
});
afterEach(async () => { await at.unmount(); await act(async () => closePop()); spies.forEach(one => one.mockRestore()); resetBrowseForTests(); resetStepsForTests(); resetPrefs(); });

test("of 4,800 rows under 60 stand on the page, on their places from the top, and a step draws two again", async () => {
  await draw();
  const boxes = at.all("[data-one-row]");
  expect(boxes.length).toBeGreaterThan(25);
  expect(boxes.length).toBeLessThan(60);
  expect(boxes.slice(0, 3).map(box => [box.parentElement!.style.top, box.parentElement!.style.height, box.parentElement!.style.transform])).toEqual([["0", "40px", undefined], ["40px", "40px", undefined], ["80px", "40px", undefined]] as never);
  expect([lit(), scroller().getAttribute("aria-activedescendant"), at.all('[role="grid"] [tabindex="0"]').length]).toEqual([["1"], "one-row-1", 0]);
  // What sticks out of the rows' box for a moment as the decks open would give the whole screen scrollbars, for good.
  expect(scroller().parentElement!.classes()).toContain("overflow-hidden");
  drawn = [];
  await act(async () => scroller().focus());
  await at.key("KeyJ", "j");
  expect([lit(), drawn.sort()]).toEqual([["2"], [1, 2]]);
  // What is current stays on the page however far he has scrolled, and a step brings it back into view.
  await act(async () => scroller().scrollTo({ top: 40_000 }));
  expect([lit(), at.all("[data-one-row]").length < 60]).toEqual([["2"], true]);
  await at.key("KeyJ", "j");
  expect([lit(), scroller().scrollTop]).toEqual([["3"], 80]);
});

test("what the cells say", async () => {
  const known = { analyzed_at: "2020-01-01", set_role: "opener", psy_substyle: null, artist_substyle: "forest", loudness_lufs: -7.14, imported_at: "2020-03-05 10:00:00", play_count: 3 };
  give([track(1, { ...known, title: "Ένα (Άλλος Remix)", missing: true }), track(2, { ...known, personal_status: "unknown" }), track(3, { ...known, set_role: null }), track(4)]);
  rows = { ...rows, ref: { id: 99, deck: "A" }, fit: { ready: true, scores: new Map([[2, { track_id: 2, match: 93, score: 1, bpm_delta_pct: 0 } as FitScore]]) } };
  await draw();
  const says = (id: number) => row(id).querySelectorAll('[role="gridcell"]').map(box => box.textContent);
  expect(says(1)).toEqual(["ΈναΚάποιος (Άλλος Remix) · λείπει το αρχείοAB", "140", "8A", "", "", "5:00", "εγκεκριμένο", "", "", "Άνοιγμα", "Forest", "Χρειάζεται downbeat", "−7,1", "ποτέ", "3", "5 Μαρ 2020", "–", "–"]);
  expect([says(2)[6], says(2)[11], says(3)[9], says(3)[11], says(4)[11]]).toEqual(["–", "Έτοιμο", "–", "Αβέβαιο grid", "–"]);
  expect([row(1).getAttribute("draggable"), row(2).getAttribute("draggable"), row(2).querySelector("[data-opens]")!.textContent]).toEqual(["false", "true", "93απόψε"]);
});

test("«Παίχτηκε» says «απόψε» for what was played since the list was read, with no deck to count from too", async () => {
  // The spy says that track 2 was played since the app started.
  give([track(1, { last_played_at: null }), track(2, { last_played_at: null }), track(3, { last_played_at: "2020-03-05 10:00:00" })]);
  await draw();
  const played = (id: number) => row(id).querySelectorAll('[role="gridcell"]').map(box => box.textContent).filter(text => /ποτέ|απόψε|2020/.test(text));
  expect([1, 2, 3].map(played)).toEqual([["ποτέ"], ["απόψε"], ["5 Μαρ 2020"]]);
});

test("the open row has its place under the current one and moves with it", async () => {
  await draw();
  await act(async () => scroller().focus());
  await at.key("Enter", "Enter");
  const strip = at.get("[data-open-row]");
  await at.key("KeyJ", "j");
  expect([strip.dataset.openRow, strip.isConnected, strip.parentElement!.style.top]).toEqual(["2", true, "80px"]);
  expect([1, 2, 3].map(id => [row(id).parentElement!.style.top, row(id).parentElement!.style.height])).toEqual([["0", "40px"], ["40px", `${40 + g.card}px`], [`${80 + g.card}px`, "40px"]]);
});

test("each press does its own thing, makes its row current, and leaves the focus with the list", async () => {
  await draw();
  const inside = (id: number, what: string) => row(id).querySelector(what)!;
  const meter = inside(4, '[aria-label^="Ενέργεια"]');
  meter.rect = { x: 500, y: 0, width: 96, height: 24 };
  for (const [box, init, what, cur] of [
    [inside(2, '[aria-label^="Ακρόαση"]'), {}, ["hear", 2], "2"], [inside(3, "[data-wave-strip]"), {}, ["hear", 3, 12], "3"],
    [meter, { clientX: 550 }, ["rate", [4], { energy: 6 }], "4"], [meter, { clientX: 525 }, ["rate", [4], { energy: null }], "4"],
    [inside(5, '[aria-label="Φόρτωση στο Deck B"]'), {}, ["load", "B", 5], "4"], [inside(6, "[role=gridcell]"), {}, null, "6"],
  ] as [Box, object, unknown, string][]) {
    did = [];
    await at.press(box, init);
    expect([did, lit(), focused()]).toEqual([what ? [what] : [], [cur], true]);
  }
  expect(at.all("[data-open-row]")).toHaveLength(0);
  did = [];
  await at.key("Digit3", "3");
  expect(did).toEqual([["rate", [6], { energy: 6 }]]);
});

test("a rating shown as a number: a press on the bar writes the band under it, a press on the number is the row's and writes nothing", async () => {
  await act(async () => setOne({ list: { marks: "digits" } }));
  await draw();
  const meter = row(4).querySelector('[aria-label^="Ενέργεια"]')!, number = meter.children[0], bar = meter.children[1];
  expect([number.textContent, bar.textContent]).toEqual(["2", ""]);
  meter.rect = { x: 500, y: 0, width: 96, height: 24 };
  // The number stands in the first 24 px and the bar in the other 72.
  for (const clientX of [500, 512, 523]) await at.press(number, { clientX });
  expect([did, lit(), focused()]).toEqual([[], ["4"], true]);
  await at.press(bar, { clientX: 524 });
  await at.press(bar, { clientX: 595 });
  expect(did).toEqual([["rate", [4], { energy: 2 }], ["rate", [4], { energy: 10 }]]);
});

test("a double press loads on a free deck, but not from what has a press of its own", async () => {
  await draw();
  await at.press(row(7)); await at.press(row(7), { detail: 2 });
  expect([did, at.all("[data-open-row]").length]).toEqual([[["free", 7]], 0]);
  did = [];
  const a = row(8).querySelector('[aria-label="Φόρτωση στο Deck A"]')!;
  await at.press(a); await at.press(a, { detail: 2 });
  expect(did).toEqual([["load", "A", 8], ["load", "A", 8]]);
});

test("the number opens why, once its track is known; a right click takes the row, or the whole selection it is in", async () => {
  rows = { ...rows, ref: { id: 99, deck: "A" }, fit: { ready: true, scores: new Map([[1, { track_id: 1, match: 93, score: 1, bpm_delta_pct: -1.24 } as FitScore], [3, { track_id: 3, match: 40, score: 1, bpm_delta_pct: 8 } as FitScore]]) } };
  await draw();
  const number = (id: number) => row(id).querySelector(`[data-opens="fit:${id}"]`)!;
  expect([number(1).textContent, number(3).textContent, at.all('[data-opens^="fit:"]').length]).toEqual(["93−1,2%", "40+8,0%", 2]);
  await at.press(number(1));
  expect(isPopOpen()).toBe(true);
  await act(async () => closePop());
  // A finger asks at every touch; only the menu that opens moves the current row.
  const subject = menu.pick(row(5));
  expect([subject, lit()]).toMatchObject([{ kind: "track", track: { id: 5 } }, ["1"]]);
  await act(async () => menu.menu.onOpenChange(true, subject));
  expect(lit()).toEqual(["5"]);
  await at.press(row(7), { metaKey: true });
  expect(menu.pick(row(7))).toMatchObject({ kind: "selection", tracks: [{ id: 5 }, { id: 7 }] });
});

test("an address that names a track shows it once: in this list, out of a folded group, else in the whole collection", async () => {
  await act(async () => openStep("/library?track=300&show=1"));
  await draw();
  expect([lit(), currentStep(), normalizeOne(getPref("one")).list.last]).toEqual([["300"], "/library", "/library"]);
  expect(scroller().scrollTop).toBe(299 * 40 - Math.round((g.body - 40) / 2));

  const some = [track(1), track(2), track(3)];
  rows = { ...rows, source: source("crate:4"), answer: { by: "step" } };
  give([some[0]], { order: some, rows: [{ kind: "header", groupId: "x", label: "Χ", count: 1, collapsed: false }, { kind: "track", index: 0 }, { kind: "header", groupId: "y", label: "Ψ", count: 2, collapsed: true }] });
  await act(async () => openStep("/library?src=crate%3A4&track=3")); await draw();
  expect(did).toEqual([["fold", "y"]]);
  give(some, { order: null }); await draw();
  expect(lit()).toEqual(["3"]);
  await act(async () => openStep("/library?src=crate%3A4&track=4000")); await draw();
  expect(currentStep()).toBe("/library");

  // The rating page's address opens the first row.
  give(some, { source: source("untagged"), answer: { by: "step" } });
  await act(async () => openStep("/tag")); await draw();
  expect([currentStep(), at.get("[data-open-row]").dataset.openRow]).toEqual(["/library?src=untagged", "1"]);
});

test("a list without rows says why, and gives the way out", async () => {
  await act(async () => openStep("/library?q=x"));
  give([]); await draw();
  expect(at.text()).toContain("Κανένα track δεν ταιριάζει εδώ.");
  await at.press(at.all("button").find(box => box.textContent === "Χωρίς φίλτρα")!);
  expect(currentStep()).toBe("/library");
  rows = { ...rows, failed: true }; await draw();
  expect(at.text()).toContain("Δεν φορτώθηκε η λίστα");
  await at.press(at.all("button").find(box => box.textContent === "Ξανά")!);
  expect(did).toHaveLength(1);
});
