// The decks of «Μία οθόνη» on a made-up page (src/one/decks/): what each state of a deck says, what a press and a drop do, and that
// nothing of a previewed track can be reached. The waves themselves are painted in a browser only.
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { act } from "react";
import { toast } from "sonner";
import type { BeatGrid } from "../src/lib/beatGrid";
import { publishDeckFace, type DeckFace } from "../src/lib/deckFace";
import { publishDeckKey, publishDeckTempo } from "../src/lib/deckFacts";
import { suppressPlaybackShortcut } from "../src/lib/keyboardGuard";
import { noteDeckPlaying, resetLastPlayingDeck } from "../src/lib/lastPlayingDeck";
import * as deckMenu from "../src/lib/menus/useDeckMenu";
import { resetMixer, setAlwaysTwoDecks, setDeckKeylock, setDeckPitch } from "../src/lib/mixer";
import { phraseBlocks } from "../src/lib/phraseBlocks";
import * as player from "../src/lib/player";
import { resetPrefs, setPref } from "../src/lib/prefs";
import * as system from "../src/lib/settingsWindow";
import { TRACK_DRAG_TYPE, startTrackDrag } from "../src/lib/trackDrag";
import type { TrackStructure } from "../src/lib/trackStructure";
import type { Track } from "../src/lib/types";
import { OneDecks } from "../src/one/decks/OneDecks";
import * as mixer from "../src/one/decks/OneMixer";
import { phraseLine } from "../src/one/decks/OneNumbers";
import { LIST, registerPane } from "../src/one/keys";
import { geometry, type DecksMode } from "../src/one/layout";
import * as scores from "../src/one/list/fit";
import * as loads from "../src/one/loadDeck";
import { OneLayoutContext } from "../src/one/useLayout";
import { onePage } from "./onePage";

const at = onePage();
const track = (id: number, over: Partial<Track> = {}) => ({
  id, title: `Δοκιμή ${id}`, artist: `Καλλιτέχνης ${id}`, file_name: `${id}.wav`, duration: 401, bpm_analyzed: 140, bpm_status: "ok", key_text: "8A", ...over,
}) as unknown as Track;
const face = (id: number, over: Partial<DeckFace> = {}): DeckFace => ({
  trackId: id, time: 149.6, duration: 401, loading: false, error: null, canSeek: true, canCapture: true, onEngine: true, syncFold: 1,
  loopBeats: 4, looping: false, grid: null, slots: [], ghosts: [], ...over,
});
let mac: ReturnType<typeof spyOn<typeof system, "isMacPlatform">>, slots: player.DeckSlots, undo: (() => void)[] = [], told: string[] = [];
const menu = { entries: () => [] };
const realFetch = globalThis.fetch;
const spy = (made: { mockRestore(): void }) => { undo.push(() => made.mockRestore()); };

beforeEach(() => {
  resetPrefs(); resetMixer(); resetLastPlayingDeck(); setAlwaysTwoDecks(true);
  slots = player.emptySlots(); told = [];
  globalThis.fetch = (() => new Promise(() => {})) as unknown as typeof fetch;
  spy(spyOn(player, "usePlayer").mockImplementation(() => ({ slots, load() {}, eject() {}, playRouted() {} }) as unknown as ReturnType<typeof player.usePlayer>));
  spy(mac = spyOn(system, "isMacPlatform").mockReturnValue(true));
  spy(spyOn(deckMenu, "useDeckMenu").mockImplementation((_, one) => ({ menu: one ? menu : undefined, dialogs: null })));
  spy(spyOn(toast, "info").mockImplementation(text => { told.push(String(text)); return ""; }));
});
afterEach(() => {
  undo.splice(0).forEach(run => run());
  globalThis.fetch = realFetch;
  for (const deck of ["A", "B"] as const) { publishDeckFace(deck, null); publishDeckTempo(deck, null); publishDeckKey(deck, null); }
  resetPrefs(); resetMixer(); resetLastPlayingDeck();
});

/** Puts tracks on the decks as the hidden players tell of them. */
function on(deck: player.DeckId, one: Track, over: Partial<DeckFace> = {}) {
  slots[deck] = { track: one, token: 1, autoPlay: false };
  publishDeckFace(deck, face(one.id, over)); publishDeckTempo(deck, 140); publishDeckKey(deck, { key: "8A", shift: 0 });
}
/** The current row of the list. */
const row = (one: Track) => { undo.push(registerPane(LIST, { step() {}, current: () => one, element: () => null })); };
const show = (decks: DecksMode = "mouse", W = 2300, H = 1300) => at.render(
  <OneLayoutContext value={geometry(W, H, { decks, setOpen: true, fit: true, wide: false, gap: 0, playhead: 1 / 3, hide: [] })}><OneDecks /></OneLayoutContext>);
const strip = (deck: player.DeckId) => at.get(`[data-one-deck="${deck}"]`);
const said = (deck: player.DeckId) => strip(deck).querySelectorAll("[data-one-number]").map(one => one.textContent);

test("a loaded deck: time left over «από», BPM over pitch, key over its note, each under a name of its own", async () => {
  on("A", track(1)); on("B", track(2), { time: 372 });
  await show();
  expect(said("A")).toEqual(["-4:11", "2:29 από 6:41", "140.0", "0.0%", "8A"]);
  expect(at.text()).toContain("Δοκιμή 1Καλλιτέχνης 1");
  const time = (deck: player.DeckId) => at.get(`[aria-label="Υπόλοιπο χρόνου, Deck ${deck}"]`).className;
  expect([time("A").includes("text-cm-rose"), time("B").includes("text-cm-rose")]).toEqual([false, true]);
  for (const name of ["Ενέργειες του Deck A: Δοκιμή 1", "BPM και pitch, Deck A: 140.0", "Key, Deck A: 8A", "Μέρη του Deck A", "Μετακίνηση στο track, Deck A"]) at.get(`[aria-label="${name}"]`);
  // Pitch, a moved key and an open key lock speak on the second line.
  await act(async () => { setDeckPitch("A", 0.5); publishDeckTempo("A", 145.6); });
  expect(said("A").slice(2)).toEqual(["145.6", "+4.0%", "8A", "χωρίς lock"]);
  await act(async () => { setDeckKeylock("A", true); publishDeckKey("A", { key: "8A", shift: 1 }); });
  expect(said("A").slice(4)).toEqual(["3A", "από 8A ↑1"]);
  await act(async () => { publishDeckKey("A", { key: "8A", shift: 0 }); setPref("keyFormat", "both"); });
  expect(at.get('[aria-label^="Key, Deck A"]').getAttribute("aria-label")).toBe("Key, Deck A: 8A · Am");
  expect(said("A")[4]).toBe("8A");
});

test("a quarter of a second in the same second renders no number", async () => {
  on("A", track(1)); on("B", track(2));
  await show();
  const before = said("A");
  const box = at.get('[aria-label="Υπόλοιπο χρόνου, Deck A"]'), old = box.childNodes[0];
  await act(async () => publishDeckFace("A", face(1, { time: 149.7 })));
  expect([said("A"), box.childNodes[0] === old]).toEqual([before, true]);
  await act(async () => publishDeckFace("A", face(1, { time: 150.1 })));
  expect(said("A").slice(0, 2)).toEqual(["-4:11", "2:30 από 6:41"]);
});

test("a deck that loads, one whose file is broken, and one its engine cannot stretch say so", async () => {
  // The face is still the last track's.
  on("A", track(1)); publishDeckFace("A", face(9, { time: 0, duration: 0 }));
  on("B", track(2), { onEngine: false });
  await show();
  expect(said("A").slice(0, 2)).toEqual(["-6:41", "φορτώνει"]);
  expect(said("B")[3]).toBe("χωρίς pitch");
  await act(async () => publishDeckFace("A", face(1, { error: "Δεν φορτώθηκε audio", onEngine: false })));
  expect([at.get('[role="alert"]').textContent, at.get('[role="alert"]').getAttribute("title")]).toEqual(["μη διαθέσιμο", "Δεν φορτώθηκε audio"]);
  // It is the file that is wrong, not its tempo.
  expect(said("A")).not.toContain("χωρίς pitch");
});

test("a deck A that goes on alone has its BPM and key from the track, as text with the reason, and B its preview", async () => {
  spy(spyOn(player, "useTwoDeck").mockReturnValue(false));
  slots.A = { track: track(1), token: 1, autoPlay: true };
  publishDeckFace("A", face(1, { onEngine: false }));
  row(track(7, { bpm_analyzed: 142, key_text: "9A" } as Partial<Track>));
  await show();
  expect(said("A").slice(0, 4)).toEqual(["-4:11", "2:29 από 6:41", "140.0", "8A"]);
  for (const name of ["BPM και pitch, Deck A: 140.0", "Key, Deck A: 8A"]) {
    expect([at.get(`[aria-label="${name}"]`).localName, at.get(`[aria-label="${name}"]`).getAttribute("data-tip")]).toEqual(["div", expect.stringMatching(/^Το Deck A παίζει όπως ξεκίνησε στον κλασικό\./)]);
  }
  expect(said("B").slice(0, 4)).toEqual(["6:41", "142.0", "δεν έχει φορτωθεί", "9A"]);
  expect(at.get('[data-one-cell="seam"]').textContent).toBe("— στα 100Δ 2.0 BPMταιριάζουν");
});

test("the preview: numbers at once, its score when it comes, waves nobody can press or tab into, and one button that loads it", async () => {
  on("A", track(1)); row(track(7));
  const fit = spyOn(scores, "usePairFit").mockReturnValue(null), load = spyOn(loads, "loadOnDeck").mockReturnValue(null);
  spy(fit); spy(load);
  await show();
  expect(strip("B").textContent).toContain("Φόρτωση στο B⌘2Η τρέχουσα γραμμή. Δεν έχει φορτωθεί.");
  fit.mockReturnValue({ match: 87, reasons: ["BPM κοντά: 140 → 140", "ίδιο key 8A"] });
  await show();
  expect(strip("B").textContent).toContain("Η τρέχουσα γραμμή, αν μπει τώρα: 87 στα 100. BPM κοντά: 140 → 140, ίδιο key 8A");
  expect(at.get('[data-one-cell="seam"]').textContent).toBe("87 στα 100Δ 0.0 BPMταιριάζουν");
  // It was asked about the loaded track and the row, in that order.
  expect(fit.mock.calls.at(-1)!.map(one => one?.id)).toEqual([1, 7]);
  const reach = strip("B").querySelectorAll("button, input, [tabindex]").filter(one => !one.closest("[inert]"));
  expect(reach.map(one => one.textContent)).toEqual(["Φόρτωση στο B⌘2"]);
  await at.press(reach[0]);
  expect(load.mock.calls.map(([deck, one]) => [deck, one.id])).toEqual([["B", 7]]);
  // With a controller there is no row of hands: the button stands beside the title. Its key is the system's own.
  mac.mockReturnValue(false);
  await show("hands");
  expect(at.get('[data-one-deck="B"] [data-one-cell="title"]').textContent).toBe("BΔοκιμή 7Καλλιτέχνης 7Φόρτωση στο BCtrl 2");
});

test("an empty deck without a row says so, and with nothing loaded each half says how a track gets there", async () => {
  on("B", track(2));
  await show();
  expect(strip("A").textContent).toBe("AΆδειο");
  slots.B = player.emptySlots().B;
  await show("slim");
  expect([strip("A"), strip("B")].map(half => half.textContent)).toEqual(["A", "B"].map((deck, i) => `${deck}Σύρε εδώ ένα track ή φόρτωσε την τρέχουσα γραμμή⌘${i + 1}`));
});

test("a track dropped on a deck loads there, stopped; a refusal is said and loads nothing", async () => {
  on("A", track(1)); on("B", track(2));
  const load = spyOn(loads, "loadOnDeck").mockReturnValue(null);
  spy(load);
  noteDeckPlaying("A", true);
  await show();
  const dragged = track(5), data = new Map<string, string>();
  const dataTransfer = { setData: (type: string, value: string) => data.set(type, value), getData: (type: string) => data.get(type) ?? "", types: [TRACK_DRAG_TYPE], setDragImage() {}, effectAllowed: "", dropEffect: "" };
  const drag = () => startTrackDrag({ dataTransfer, preventDefault() {} } as never, dragged);
  drag();
  await at.send(strip("B"), "dragenter", { dataTransfer });
  expect(strip("B").textContent).toEndWith("Άφησε για φόρτωση στο Deck B");
  await at.send(strip("B"), "drop", { dataTransfer });
  expect(strip("B").textContent).not.toContain("Άφησε");
  drag();
  await at.send(strip("A"), "dragenter", { dataTransfer });
  expect(strip("A").textContent).toEndWith("Το Deck A παίζει — δεν θα φορτωθεί");
  load.mockReturnValue("Το Deck A παίζει — δεν φορτώθηκε");
  await at.send(strip("A"), "drop", { dataTransfer });
  expect(load.mock.calls.map(([deck, one]) => [deck, one.id])).toEqual([["B", 5], ["A", 5]]);
  expect(told).toEqual(["Το Deck A παίζει — δεν φορτώθηκε"]);
});

test("«Αφαίρεση» waits until the deck stops; Space and the pads belong to the decks from every word here", async () => {
  on("A", track(1)); on("B", track(2));
  const eject = spyOn(loads, "ejectDeck").mockReturnValue(null);
  spy(eject);
  noteDeckPlaying("A", true);
  await show();
  const word = () => strip("A").querySelectorAll("button").find(one => one.textContent === "Αφαίρεση")!;
  expect([word().hasAttribute("disabled"), word().getAttribute("title")]).toEqual([true, "Το Deck A παίζει"]);
  await act(async () => noteDeckPlaying("A", false));
  await at.press(word());
  expect(eject.mock.calls).toEqual([["A"]]);
  // Those that are held keep Space while a key brought him to them (oneDeckKeys.test.tsx).
  for (const button of strip("A").querySelectorAll("button:not([data-hold-key])")) for (const code of ["Space", "Digit3"])
    expect(suppressPlaybackShortcut(button as unknown as EventTarget, code), `${button.getAttribute("aria-label") ?? button.textContent} ${code}`).toBe(false);
});

test("a mixer that breaks leaves both decks standing", async () => {
  on("A", track(1)); on("B", track(2));
  const quiet = spyOn(console, "error").mockImplementation(() => {});
  spy(quiet); spy(spyOn(mixer, "OneMixer").mockImplementation(() => { throw new Error("δοκιμή"); }));
  await show();
  expect(at.get('[data-one-cell="mixer"]').textContent).toContain("Αυτό το μέρος σταμάτησε από σφάλμα");
  expect(said("A")[0]).toBe("-4:11");
});

// ---- The phrase ----------------------------------------------------------------------------------------------------------

const BAR = 2, grid: BeatGrid = { kind: "straight", anchor: 0, period: BAR / 4, estimated: false, overridden: false };
const part = (bar: number, bars: number, kind: string, bass: boolean) => ({ start_s: bar * BAR, beats: bars * 4, bass, level: bass ? .8 : .3, kind });
const structure = { track_id: 1, version: 4, quality: .9, anchors: [32 * BAR], phrases: [0, 16, 32, 48].map(bar => bar * BAR),
  sections: [part(0, 16, "intro", false), part(16, 16, "break", false), part(32, 32, "main", true)] } as unknown as TrackStructure;

test("the phrase line: the bar of the phrase and what comes, the bars alone without phrases, else what is missing", () => {
  const blocks = phraseBlocks(structure, grid, 64 * BAR), line = (bar: number) => phraseLine(blocks, structure, grid, bar * BAR + .1, 64 * BAR);
  expect(line(13)).toMatchObject({ count: "14/16", soon: true, bar: 14, bars: 16, next: { when: "σε 3 bars" } });
  expect(line(15)).toMatchObject({ next: { when: "σε 1 bar" } });
  expect(line(3)).toMatchObject({ count: "4/16", soon: false });
  expect(line(62)?.next).toMatchObject({ name: "Τέλος", when: "σε 2 bars" });
  expect(phraseLine(null, { ...structure, sections: [] }, grid, 0, 64 * BAR)).toMatchObject({ part: "bars ως Φράση" });
  expect([phraseLine(null, null, null, 0, 100), phraseLine(null, structure, null, 0, 100)]).toEqual([{ count: "", part: "χωρίς μετρημένη δομή" }, { count: "", part: "χρειάζεται beatgrid" }]);
  // Still on its way, or not yet known how long: nothing, rather than a wrong reason.
  expect([phraseLine(null, undefined, null, 0, 100), phraseLine(null, structure, null, 0, 0)]).toEqual([null, null]);
});
