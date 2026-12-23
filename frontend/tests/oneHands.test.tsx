// What the mouse does on the decks of «Μία οθόνη» (src/one/decks/): transport, pads, loop, effect and both mixers. Every button sends
// what the controller sends, and what is off says why in one sentence.
import { afterEach, beforeEach, expect, jest, spyOn, test } from "bun:test";
import { act } from "react";
import * as knobs from "../src/components/ui/Knob";
import type { MenuEntry, MenuSource } from "../src/lib/menus/entries";
import * as menus from "../src/components/ui/context-menu";
import { publishDeckFace, type DeckFace } from "../src/lib/deckFace";
import { registerDeck } from "../src/lib/deckTelemetry";
import { getFxRack, resetFxRack, selectPreset, setAmount } from "../src/lib/fxRack";
import * as jumps from "../src/lib/jumpPadActions";
import { resetLastPlayingDeck, noteDeckPlaying } from "../src/lib/lastPlayingDeck";
import type { DeckCommand } from "../src/lib/midi";
import { registerDeckTransport, setTransportOwner, type DeckTransport } from "../src/lib/mix/deckTransport";
import { getMixer, resetMixer, setAlwaysTwoDecks, setDeckEq, setDeckFilter, setDeckPitch, setDeckTrim, setMixerVolume, setSyncLock } from "../src/lib/mixer";
import { resetPadBanks, setPadBank } from "../src/lib/padBank";
import * as pads from "../src/lib/cuePads";
import * as player from "../src/lib/player";
import { getPref, resetPrefs, setPref } from "../src/lib/prefs";
import * as sectionEnd from "../src/lib/preTriggerStore";
import * as cues from "../src/lib/trackCues";
import type { Track, TrackCue } from "../src/lib/types";
import { OneHands } from "../src/one/decks/OneHands";
import { OneMixer } from "../src/one/decks/OneMixer";
import { OneTransport } from "../src/one/decks/OneTransport";
import { LONE_WHY, NO_PITCH } from "../src/one/decks/playback";
import { geometry, type DecksMode } from "../src/one/layout";
import { OneLayoutContext } from "../src/one/useLayout";
import { Box, onePage } from "./onePage";

const at = onePage();
const track = { id: 1, title: "Δοκιμή", file_name: "1.wav", duration: 401, bpm_analyzed: 140, bpm_status: "ok", energy: 5 } as unknown as Track;
const cue = (id: number, position_ms: number, label: string | null, kind: TrackCue["kind"] = "cue") => ({ id, track_id: 1, position_ms, kind, label }) as TrackCue;
const NONE = Array<null>(8).fill(null);
const face = (over: Partial<DeckFace> = {}): DeckFace => ({
  trackId: 1, time: 60, duration: 401, loading: false, error: null, canSeek: true, canCapture: true, onEngine: true, syncFold: 1,
  loopBeats: 4, looping: false, grid: null, slots: [11, 12, ...NONE.slice(2)],
  ghosts: [null, null, null, null, { slot: 4, label: "Πρώτο μπάσο", time_s: 39, source_s: 39, beat_s: .4 }, null, null, null], ...over,
});
let undo: (() => void)[] = [], heard: string[] = [], slots: player.DeckSlots, padMenu: MenuSource<number>;
let state: ReturnType<typeof cues.useTrackCues>;
const spy = <T extends { mockRestore(): void }>(made: T): T => { undo.push(() => made.mockRestore()); return made; };
const hear = (event: Event) => { const { deck, cmd, value } = (event as CustomEvent<DeckCommand>).detail; heard.push(`${deck} ${cmd} ${value}`); };

beforeEach(() => {
  resetPrefs(); resetMixer(); resetLastPlayingDeck(); resetFxRack(); resetPadBanks(); setAlwaysTwoDecks(true);
  heard = [];
  slots = player.emptySlots();
  slots.A = { track, token: 1, autoPlay: false };
  state = {
    cues: [cue(11, 0, "Είσοδος"), cue(12, 211_500, null, "exit")], loaded: true, loading: false, error: null, pendingKinds: new Set(), pendingCueIds: new Set(),
    createCue: jest.fn(async input => ({ ...cue(77, input.position_ms, input.label ?? null) })), updateCue: jest.fn(), deleteCue: jest.fn(), refresh: jest.fn(),
  } as unknown as typeof state;
  spy(spyOn(player, "usePlayer").mockImplementation(() => ({ slots }) as unknown as ReturnType<typeof player.usePlayer>));
  spy(spyOn(cues, "useTrackCues").mockImplementation(() => state));
  spy(spyOn(menus, "ActionContextMenu").mockImplementation((({ menu, children }: { menu: MenuSource<number>; children: React.ReactNode }) => { padMenu = menu; return children; }) as never));
  window.addEventListener("cratemind:deck", hear);
  publishDeckFace("A", face());
});
afterEach(() => {
  undo.splice(0).forEach(run => run());
  jest.useRealTimers();
  for (const deck of ["A", "B"] as const) { publishDeckFace(deck, null); setTransportOwner(deck, null); }
  resetPrefs(); resetMixer(); resetLastPlayingDeck(); resetFxRack(); resetPadBanks();
});

const size = (W: number, H: number, decks: DecksMode) => geometry(W, H, { decks, setOpen: true, fit: true, wide: false, gap: 0, playhead: 1 / 3, hide: [] });
const hands = (W = 2300, H = 1300) => at.render(<OneLayoutContext value={size(W, H, "mouse")}><OneTransport deck="A" track={track} /><OneHands deck="A" track={track} /></OneLayoutContext>);
const mixer = (decks: DecksMode = "mouse", W = 2300, H = 1300) => at.render(<OneLayoutContext value={size(W, H, decks)}><OneMixer /></OneLayoutContext>);
const named = (name: string) => at.get(`[aria-label="${name}"]`);
const pad = (n: number) => at.get(`[data-pad="${n - 1}"]`);
const off = (box: Box) => box.hasAttribute("disabled") || !!box.closest("[inert]") || box.getAttribute("aria-disabled") === "true";
/** The reason a control that is off gives under the pointer. */
const why = (box: Box) => box.closest("[title]")?.getAttribute("title") ?? null;

// ---- Transport -----------------------------------------------------------------------------------------------------------

test("play, SYNC and the loop send what the controller sends", async () => {
  await hands();
  for (const name of ["Αναπαραγωγή, Deck A", "Sync Deck A", "Μισό μήκος loop, Deck A", "LOOP 4, Deck A", "Διπλό μήκος loop, Deck A"]) await at.press(named(name));
  expect(heard).toEqual(["A toggle 0", "A sync 0", "A loop-half 0", "A loop-toggle 0", "A loop-double 0"]);
  await act(async () => { noteDeckPlaying("A", true); publishDeckFace("A", face({ loopBeats: 1 / 8, looping: true })); });
  named("Παύση, Deck A");
  expect(named("LOOP 1/8, Deck A").getAttribute("aria-pressed")).toBe("true");
});

test("SYNC is lit on the deck that follows, and says when it counts double", async () => {
  await hands();
  expect(named("Sync Deck A").getAttribute("aria-pressed")).toBe("false");
  await act(async () => { setSyncLock("A"); publishDeckFace("A", face({ syncFold: 2 })); });
  const sync = named("Sync Deck A ×2");
  expect([sync.textContent, sync.getAttribute("aria-pressed")]).toEqual(["SYNC ×2", "true"]);
  await hands(1440, 900);
  expect(named("Sync Deck A ×2").textContent).toBe("×2");
});

test("the pitch: a press on the fader, a double press back to 0, the cap on a whole pixel; while a transition owns the deck, nothing", async () => {
  await hands();
  const fader = named("Pitch Deck A").closest('[data-slot="slider"]')!;
  fader.rect = { x: 0, y: 0, width: 111, height: 28 };
  await at.press(fader, { clientX: 111 });
  expect([getMixer().fx.A.pitch, fader.style["--at"]]).toEqual([1, "99px"]);
  await at.press(fader, { clientX: 20, detail: 2 });
  expect([getMixer().fx.A.pitch, fader.style["--at"]]).toEqual([0, "50px"]);
  await act(async () => setTransportOwner("A", "transition"));
  await at.press(fader, { clientX: 111 });
  expect(getMixer().fx.A.pitch).toBe(0);
});

test("a cap goes with the pointer from where it was grabbed, reaches both ends, and a key steps it as ever", async () => {
  await hands();
  const cap = named("Pitch Deck A"), fader = cap.closest('[data-slot="slider"]')!;
  fader.rect = { x: 0, y: 0, width: 111, height: 28 };
  const pull = async (from: number, to: number) => {
    await at.send(cap, "pointerdown", { clientX: from, clientY: 14, button: 0, pointerId: 1 });
    await at.send(cap, "pointermove", { clientX: to, clientY: 14, button: 0, pointerId: 1 });
    await at.send(cap, "pointerup", { clientX: to, clientY: 14, button: 0, pointerId: 1 });
    return getMixer().fx.A.pitch;
  };
  // Held 5 px right of its middle: what a pixel moves is a pixel, not six.
  expect(await pull(60.5, 61.5)).toBeCloseTo(2 / 99, 2);
  expect(await pull(56.5, 300)).toBe(1);
  expect(await pull(105, -50)).toBe(-1);
  await act(async () => setDeckPitch("A", .5));
  await act(async () => cap.focus());
  await at.key("ArrowRight");
  expect(getMixer().fx.A.pitch).toBe(.505);
});

test("what a deck cannot do is off with one reason: a transition, a file without pitch, a deck that goes on alone, a broken file", async () => {
  const PITCH = ["Sync Deck A", "Pitch Deck A", "Bend − Deck A", "Bend + Deck A", "LOOP 4, Deck A", "Μισό μήκος loop, Deck A", "Διπλό μήκος loop, Deck A"];
  const EFFECT = ["Εφέ, Deck A", "Επιλογή εφέ, Deck A: Polyrhythmic Delay", "Ποσότητα εφέ, Deck A"];
  const reasons = (names: string[]) => [...new Set(names.map(name => off(named(name)) ? why(named(name)) : "ανοιχτό"))];
  await hands();
  expect(reasons([...PITCH, ...EFFECT])).toEqual(["ανοιχτό"]);
  await act(async () => setTransportOwner("A", "transition"));
  expect([reasons(PITCH), reasons(EFFECT)]).toEqual([["σε μετάβαση"], ["ανοιχτό"]]);
  await act(async () => { setTransportOwner("A", null); publishDeckFace("A", face({ onEngine: false })); });
  expect([reasons(PITCH), reasons(["Αναπαραγωγή, Deck A", "Cue, Deck A", ...EFFECT])]).toEqual([[NO_PITCH], ["ανοιχτό"]]);
  await act(async () => publishDeckFace("A", face({ error: "Δεν φορτώθηκε audio", onEngine: false, canSeek: false, canCapture: false })));
  expect(reasons([...PITCH, "Αναπαραγωγή, Deck A", "Cue, Deck A"])).toEqual(["Δεν φορτώθηκε audio"]);
  expect([1, 3, 5].map(n => off(pad(n)))).toEqual([true, true, true]);
  await at.unmount();
  spy(spyOn(player, "useTwoDeck").mockReturnValue(false));
  publishDeckFace("A", face({ onEngine: false }));
  await hands();
  expect(reasons([...PITCH, ...EFFECT])).toEqual([LONE_WHY]);
  expect([off(named("Αναπαραγωγή, Deck A")), off(named("Cue, Deck A")), off(pad(1))]).toEqual([false, false, false]);
  await mixer();
  const of = (deck: string) => at.get(`[aria-label="Mixer Deck ${deck}"]`).querySelectorAll('[role="slider"]').map(one => off(one) ? why(one) : "ανοιχτό");
  expect([new Set(of("A")), of("A").length, new Set(of("B")), why(named("Crossfader"))]).toEqual([new Set([LONE_WHY]), 6, new Set(["ανοιχτό"]), LONE_WHY]);
});

// ---- Pads ----------------------------------------------------------------------------------------------------------------

test("a cue pad: its number, name and time; a suggested cue in a dashed border; an empty one its number alone", async () => {
  await hands();
  expect([1, 2, 3, 5].map(n => pad(n).childNodes.map(one => one.textContent))).toEqual([["1", "Είσοδος", "0:00"], ["2", "Exit", "3:31"], ["3"], ["5", "Πρώτο μπάσο", "0:39"]]);
  expect([1, 5].map(n => pad(n).hasAttribute("data-ghost"))).toEqual([false, true]);
  for (const n of [1, 3, 5]) await at.press(pad(n));
  expect(heard).toEqual(["A pad 0", "A pad 2", "A pad 4"]);
  // The Mac's right-click; and a press with ⇧ waits for the end of the part when he has that on.
  await at.press(pad(1), { ctrlKey: true });
  const queue = spy(spyOn(sectionEnd, "queuePad").mockReturnValue(true));
  setPref("preTrigger", true);
  await at.press(pad(1), { shiftKey: true });
  expect([heard.length, queue.mock.calls]).toEqual([3, [["A", 0]]]);
  await hands(1440, 900);
  expect([1, 5].map(n => pad(n).childNodes.map(one => one.textContent))).toEqual([["1", "0:00"], ["5", "0:39"]]);
  // The face is still the last track's: nothing of it stands on this one.
  await act(async () => publishDeckFace("A", face({ trackId: 9 })));
  expect(pad(5).childNodes.map(one => one.textContent)).toEqual(["5"]);
});

test("a pad's right-click: jump, clear, delete; a cue here also where a suggestion stands; an empty pad has no settings", async () => {
  const put = spy(spyOn(pads, "assignPad").mockImplementation(() => NONE));
  undo.push(registerDeckTransport("A", () => ({ trackId: 1, ready: true, playing: false, onEngine: true, position: () => 61.25, grid: null, bpm: 140, duration: 401 }) as unknown as DeckTransport));
  await hands();
  const entries = (n: number) => padMenu.entries(n - 1), labels = (n: number) => entries(n).flatMap(one => ("label" in one ? [one.label] : []));
  const choose = (n: number, label: string) => act(async () => { (entries(n).find(one => "label" in one && one.label === label) as Extract<MenuEntry, { type: "item" }>).onSelect(); });
  expect(labels(1)).toEqual(["Μετάβαση", "Ρυθμίσεις pad…", "Άδειασμα pad (το cue διατηρείται)", "Διαγραφή cue…"]);
  expect(labels(3)).toEqual(["Cue στο τρέχον σημείο", "Ανάθεση αποθηκευμένου cue"]);
  expect(labels(5)).toEqual(["Μετάβαση", "Κράτα ως cue", "Cue στο τρέχον σημείο", "Ανάθεση αποθηκευμένου cue"]);
  await choose(2, "Μετάβαση"); await choose(5, "Μετάβαση");
  expect(heard).toEqual(["A jump 211.5", "A jump 39"]);
  await choose(5, "Κράτα ως cue"); await choose(5, "Cue στο τρέχον σημείο"); await choose(1, "Άδειασμα pad (το cue διατηρείται)");
  expect((state.createCue as unknown as jest.Mock).mock.calls).toEqual([[{ position_ms: 39_000, kind: "cue", label: "Πρώτο μπάσο" }], [{ position_ms: 61_250, kind: "cue", label: null }]]);
  expect(put.mock.calls).toEqual([[1, 4, 77], [1, 4, 77], [1, 0, null]]);
});

test("the other banks show what the pads do, where a jump lands, and what the track already holds", async () => {
  jest.useFakeTimers();
  let from = 60;
  spy(spyOn(jumps, "jumpPadTargets").mockImplementation(() => [null, ...NONE.slice(1).map((_, i) => from + i)]));
  const jump = spy(spyOn(jumps, "pressJumpPad").mockReturnValue(true));
  await hands();
  named("Ομάδα pads του Deck A: Cue");
  await act(async () => setPadBank("A", "jump"));
  expect([1, 2, 8].map(n => pad(n).childNodes.map(one => one.textContent))).toEqual([["1", "−32 bars", "—"], ["2", "−16 bars", "→ 1:00"], ["8", "+32 bars", "→ 1:06"]]);
  from = 61;
  await act(async () => { jest.advanceTimersByTime(250); });
  expect(pad(2).textContent).toBe("2−16 bars→ 1:01");
  await at.press(pad(2)); await at.press(pad(8), { shiftKey: true });
  expect(jump.mock.calls).toEqual([["A", 1, false], ["A", 7, true]]);
  await act(async () => setPadBank("A", "tag"));
  const lit = () => at.all("[data-pad][data-current]").map(one => one.textContent);
  expect(lit()).toHaveLength(1);
  await at.press(pad(4));
  // A pad that writes does nothing behind an open menu.
  const menu = at.document.body.appendChild(at.document.createElement("div"));
  menu.setAttribute("role", "menu"); menu.setAttribute("data-state", "open");
  await at.press(pad(5));
  expect(heard).toEqual(["A tag 3"]);
  expect(padMenu.entries(0).map(one => "label" in one && one.label)).toEqual(["Cue", "Βαθμολόγηση", "Άλματα", "Κατάσταση"]);
});

// ---- Effect --------------------------------------------------------------------------------------------------------------

test("the effect: beats step to the next choice and round again, WET is saved as it is let go, a slider in the place of beats", async () => {
  selectPreset("A", "echo"); setAmount("A", .7);
  await hands();
  const wet = named("Ποσότητα εφέ, Deck A").closest('[data-slot="slider"]')!;
  expect([at.text().includes("WET 70"), wet.style["--at"]]).toEqual([true, "63px"]);
  wet.rect = { x: 0, y: 0, width: 92, height: 36 };
  await at.press(wet, { clientX: 46 });
  expect([getFxRack().decks.A.amount, getPref("fxRack")?.A.amount]).toEqual([.5, .5]);
  const beats = () => at.get('[aria-label^="Beats εφέ"]'), seen = new Set<string>(), first = beats().textContent;
  do { seen.add(beats().textContent); await at.press(beats()); } while (beats().textContent !== first && seen.size < 20);
  expect([seen.size > 2, beats().textContent]).toEqual([true, first]);
  await act(async () => selectPreset("A", "lowpass"));
  const box = at.get('[data-one-slider]');
  expect(box.textContent).toMatch(/dB$/);
  // «Reverse» has neither.
  await act(async () => selectPreset("A", "reverse"));
  expect(named("Αυτό το εφέ δεν έχει beats").textContent).toBe("—");
});

// ---- Mixer ---------------------------------------------------------------------------------------------------------------

const knob = (deck: string, name: string) => at.get(`[aria-label="Mixer Deck ${deck}"]`).querySelector(`[aria-label="${name}"]`)!;

test("each knob and fader turns its own, and draws nobody else", async () => {
  const drawn = spy(spyOn(knobs, "Knob"));
  await mixer();
  const turn = async (deck: string, name: string) => { await act(async () => knob(deck, name).focus()); drawn.mockClear(); await at.key("ArrowUp"); expect(drawn, name).toHaveBeenCalledTimes(1); };
  for (const [deck, name] of [["A", "TRIM"], ["A", "HIGH"], ["B", "MID"], ["B", "LOW"], ["B", "FILTER"]] as const) await turn(deck, name);
  const { A, B } = getMixer().fx;
  expect([A.trim, A.eq, A.filter, B.trim, B.eq, B.filter]).toEqual([.05, { hi: .05, mid: 0, lo: 0 }, 0, 0, { hi: 0, mid: .05, lo: .05 }, .05]);
  await act(async () => at.document.activeElement.blur());
  drawn.mockClear();
  const volume = named("Ένταση Deck B").closest('[data-slot="slider"]')!;
  volume.rect = { x: 0, y: 0, width: 28, height: 330 };
  await at.press(volume, { clientY: 165 });
  expect([getMixer().volume.B, volume.style["--at"], drawn.mock.calls.length]).toEqual([.5, "156px", 0]);
});

test("«FILTER με εφέ» names the knob; the crossfader centres, and is off when he turned it off; «Quantize» is the app's own", async () => {
  setPref("filterFxB", "echo");
  await mixer();
  knob("A", "FILTER"); expect(knob("B", "FILTER με Echo").closest("div")!.textContent).toBe("F+ECHO");
  const cross = () => named("Crossfader").closest('[data-slot="slider"]')!;
  cross().rect = { x: 0, y: 0, width: 168, height: 32 };
  await at.press(cross(), { clientX: 168 });
  expect(getMixer().crossfader).toBe(1);
  await at.press(cross(), { clientX: 0, detail: 2 });
  expect([getMixer().crossfader, cross().style["--at"]]).toEqual([0, "74px"]);
  await act(async () => setPref("crossfaderCurve", "off"));
  await at.press(cross(), { clientX: 168 });
  expect([getMixer().crossfader, why(cross())]).toEqual([0, "Ο crossfader είναι ανενεργός (Ρυθμίσεις › Decks)"]);
  const before = getPref("quantize"), word = at.all("button").find(one => one.textContent === "Quantize")!;
  expect(word.getAttribute("aria-pressed")).toBe(String(before));
  await at.press(word);
  expect(getPref("quantize")).toBe(!before);
});

test("a meter draws when its count of LEDs changes and not on every frame, holds the highest one, and rests in the dark", async () => {
  let level = 0;
  const drawn: number[][] = [], paint = { createLinearGradient: () => ({ addColorStop() {} }), beginPath() {}, roundRect() {}, fill() {}, clearRect() {}, drawImage: (_: unknown, ...at: number[]) => drawn.push([at[1], at[3]]) };
  spy(spyOn(Box.prototype, "getContext").mockReturnValue(paint as never));
  undo.push(registerDeck("A", () => ({ level }) as never));
  await mixer();
  noteDeckPlaying("A", true);
  /** It draws on every other frame. */
  const draw = async () => { await at.frame(); await at.frame(); };
  await draw();
  drawn.length = 0;
  // 82 LEDs of 4 px: all of them dim, then the lit half from the bottom.
  level = .5;
  await draw();
  expect(drawn).toEqual([[0, 328], [164, 164]]);
  await draw();
  expect(drawn).toHaveLength(2);
  level = .25;
  await draw();
  expect(drawn.slice(2)).toEqual([[0, 328], [244, 84], [164, 4]]);
});

test("with a controller the mixer only shows: bars of whole pixels, a cut bass in rose, and nothing to press but the effect", async () => {
  setMixerVolume("A", 1); setDeckTrim("A", -.5); setDeckEq("A", "lo", -1); setDeckFilter("A", .5);
  await mixer("hands");
  const bar = (name: string) => { const one = at.get(`[aria-label^="${name}, Deck A"]`).querySelector("[data-bar]")!; return [one.style.left, one.style.width]; };
  expect(["TRIM", "HIGH", "FILTER", "VOL"].map(bar)).toEqual([["15px", "15px"], ["29px", "2px"], ["30px", "15px"], ["0", "60px"]]);
  const low = named("LOW, Deck A: Κομμένο");
  expect(low.querySelector("[data-bar]")!.className).toContain("bg-cm-rose");
  // Deck B is empty, so it has no effect to name.
  expect(at.all("button, input, [tabindex]").map(one => one.getAttribute("aria-label"))).toEqual(["Επιλογή εφέ, Deck A: Polyrhythmic Delay"]);
  await act(async () => { selectPreset("A", "echo"); setAmount("A", .7); });
  expect(at.get("[data-one-amount]").textContent).toMatch(/^\S+ · 70%$/);
  await act(async () => setDeckTrim("A", 0));
  expect(bar("TRIM")).toEqual(["29px", "2px"]);
});
