// The keys and the focus on the decks of «Μία οθόνη»: CUE, FX and bend act while they are held and always let go; whatever the mouse
// pressed last, Space and 1 to 8 are the deck's; after a list the other keys go on; and what the menus of Key, BPM and phrase hold.
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { act, type ReactNode } from "react";
import { createPortal } from "react-dom";
import * as bpm from "../src/components/BpmOctaveButtons";
import * as popover from "../src/components/ui/popover";
import { publishDeckFace, type DeckFace } from "../src/lib/deckFace";
import { getFxRack, resetFxRack } from "../src/lib/fxRack";
import { setFxPickerPeek } from "../src/lib/fxPickerPeek";
import { suppressPlaybackShortcut } from "../src/lib/keyboardGuard";
import type { MenuEntry } from "../src/lib/menus/entries";
import type { DeckCommand } from "../src/lib/midi";
import { registerDeckTransport, setTransportOwner, type DeckTransport } from "../src/lib/mix/deckTransport";
import { getMixer, resetMixer, setAlwaysTwoDecks, setDeckPitch } from "../src/lib/mixer";
import * as player from "../src/lib/player";
import { resetPrefs, setPref } from "../src/lib/prefs";
import type { Track } from "../src/lib/types";
import { bpmEntries, keyEntries, phraseEntries } from "../src/one/decks/deckWords";
import { OneHands } from "../src/one/decks/OneHands";
import { OneMixer } from "../src/one/decks/OneMixer";
import { OneTransport } from "../src/one/decks/OneTransport";
import { NO_PITCH } from "../src/one/decks/playback";
import { LIST, registerPane, useOneKeys } from "../src/one/keys";
import { geometry, type DecksMode } from "../src/one/layout";
import { OneLayoutContext } from "../src/one/useLayout";
import { onePage, type Box } from "./onePage";

const at = onePage();
const track = { id: 1, title: "Δοκιμή", file_name: "1.wav", duration: 401, bpm_analyzed: 140, bpm_status: "ok", key_text: "8A" } as unknown as Track;
const face = (over: Partial<DeckFace> = {}): DeckFace => ({
  trackId: 1, time: 60, duration: 401, loading: false, error: null, canSeek: true, canCapture: true, onEngine: true, syncFold: 1,
  loopBeats: 4, looping: false, grid: null, slots: Array(8).fill(null), ghosts: [], ...over,
});
let undo: (() => void)[] = [], heard: string[] = [], pane: Box, closed: ((event: Event) => void) | undefined, open: boolean;
const realFetch = globalThis.fetch;
const spy = <T extends { mockRestore(): void }>(made: T): T => { undo.push(() => made.mockRestore()); return made; };
const hear = (event: Event) => { const { cmd } = (event as CustomEvent<DeckCommand>).detail; heard.push(cmd); };

beforeEach(() => {
  resetPrefs(); resetMixer(); resetFxRack(); setAlwaysTwoDecks(true);
  heard = []; open = false;
  globalThis.fetch = (() => new Promise(() => {})) as unknown as typeof fetch;
  const slots = player.emptySlots();
  slots.A = { track, token: 1, autoPlay: false };
  spy(spyOn(player, "usePlayer").mockImplementation(() => ({ slots }) as unknown as ReturnType<typeof player.usePlayer>));
  // The list's own box stands aside: what matters is when it is open, and what happens to the focus as it goes.
  spy(spyOn(popover, "Popover").mockImplementation(((props: { open: boolean; children: ReactNode }) => { open ||= props.open; return props.children; }) as never));
  spy(spyOn(popover, "PopoverTrigger").mockImplementation((({ children }: { children: ReactNode }) => children) as never));
  spy(spyOn(popover, "PopoverContent").mockImplementation(((props: { className: string; onCloseAutoFocus(event: Event): void }) => {
    if (!props.className.includes("cm-fx-picker")) return null;
    closed = props.onCloseAutoFocus;
    return createPortal(<i data-in-list tabIndex={0} />, at.document.body as never);
  }) as never));
  spy(spyOn(popover, "PopoverAnchor").mockImplementation((() => null) as never));
  window.addEventListener("cratemind:deck", hear);
  publishDeckFace("A", face());
  pane = at.document.body.appendChild(at.document.createElement("div"));
  undo.push(registerPane(LIST, { step() {}, current: () => null, element: () => pane as unknown as HTMLElement }));
});
afterEach(() => {
  undo.splice(0).forEach(run => run());
  globalThis.fetch = realFetch;
  setFxPickerPeek(null); publishDeckFace("A", null); setTransportOwner("A", null);
  resetPrefs(); resetMixer(); resetFxRack();
});
const show = (decks: DecksMode = "mouse") => at.render(
  <OneLayoutContext value={geometry(2300, 1300, { decks, setOpen: true, fit: true, wide: false, gap: 0, playhead: 1 / 3, hide: [] })}>
    <div data-one-decks data-playback-shortcuts>{decks === "mouse" && <><OneTransport deck="A" track={track} /><OneHands deck="A" track={track} /></>}<OneMixer /></div>
  </OneLayoutContext>);
const named = (name: string) => at.get(`[aria-label="${name}"]`);
const DOWN = { button: 0, pointerId: 1 };

test("CUE is held: down is the cue, and up, cancel, lost capture, a window that loses the focus and leaving each let go once", async () => {
  await show();
  const cue = named("Cue, Deck A");
  const ends: [string, () => Promise<unknown>][] = [
    ["up", () => at.send(cue, "pointerup", DOWN)], ["cancel", () => at.send(cue, "pointercancel", DOWN)],
    ["capture", () => at.send(cue, "lostpointercapture", DOWN)], ["window", () => at.send(at.window, "blur")],
    ["broken", () => act(async () => publishDeckFace("A", face({ error: "χάλασε" })))],
  ];
  for (const [name, end] of ends) {
    heard = [];
    await at.send(cue, "pointerdown", DOWN); await at.send(cue, "pointerdown", DOWN);
    expect(heard, name).toEqual(["cue"]);
    await end();
    expect(heard, name).toEqual(["cue", "cue-release"]);
    await at.send(cue, "pointerup", DOWN);
    expect(heard, name).toHaveLength(2);
  }
  await act(async () => publishDeckFace("A", face()));
  heard = [];
  // The right button and the Mac's right-click are no press.
  await at.send(cue, "pointerdown", { ...DOWN, button: 2 }); await at.send(cue, "pointerdown", { ...DOWN, ctrlKey: true });
  await at.send(cue, "pointerdown", DOWN); await at.unmount();
  expect(heard).toEqual(["cue", "cue-release"]);
});

test("CUE with Space or Enter: held as long as the key, once however often it repeats, and let go when the focus leaves", async () => {
  await show();
  const cue = named("Cue, Deck A");
  await act(async () => cue.focus());
  for (const code of ["Space", "Enter"]) {
    heard = [];
    expect((await at.key(code)).defaultPrevented).toBe(true);
    await at.key(code, code, { repeat: true });
    await at.send(cue, "keyup", { code });
    expect(heard).toEqual(["cue", "cue-release"]);
  }
  heard = [];
  await at.key("Space"); await act(async () => cue.blur());
  expect(heard).toEqual(["cue", "cue-release"]);
});

test("a held button that had the focus from Tab is held by the mouse too: the focus goes to the pane before the hold, not in the middle of it", async () => {
  await show();
  const holds = () => [heard.join(), getFxRack().decks.A.held, getMixer().fx.A.bend.dir];
  for (const [name, on] of [["Cue, Deck A", ["cue", false, 0]], ["Εφέ, Deck A", ["", true, 0]], ["Bend + Deck A", ["", false, 1]]] as const) {
    heard = [];
    const button = named(name);
    await act(async () => button.focus());
    await at.send(button, "pointerdown", DOWN);
    // What the browser sends next, in the same press.
    expect((await at.send(button, "mousedown", DOWN)).defaultPrevented, name).toBe(true);
    expect(holds(), name).toEqual([...on]);
    expect(at.document.activeElement === pane, name).toBe(true);
    await at.send(button, "pointerup", DOWN); await at.send(at.window, "blur");
    if (name.startsWith("Cue")) expect(heard).toEqual(["cue", "cue-release"]);
    await act(async () => resetFxRack());
  }
  // Held with a key, the mouse takes over: one hold ends, the next begins.
  heard = [];
  const cue = named("Cue, Deck A");
  await act(async () => cue.focus());
  await at.key("Space"); await at.send(cue, "pointerdown", DOWN); await at.send(cue, "mousedown", DOWN);
  expect(heard).toEqual(["cue", "cue-release", "cue"]);
});

test("FX and bend held as the window loses the focus let go too", async () => {
  await show();
  await at.send(named("Εφέ, Deck A"), "pointerdown", DOWN); await at.send(named("Bend + Deck A"), "pointerdown", DOWN);
  expect([getFxRack().decks.A.held, getMixer().fx.A.bend.dir]).toEqual([true, 1]);
  await at.send(at.window, "blur");
  expect([getFxRack().decks.A.on, getMixer().fx.A.bend.dir]).toEqual([false, 0]);
});

test("Space and 1 to 8 are the deck's from every button here; a held button keeps Space only when a key brought him there", async () => {
  await show();
  for (const button of at.all("[data-one-decks] button")) {
    const holds = button.hasAttribute("data-hold-key");
    expect([suppressPlaybackShortcut(button as never, "Space"), suppressPlaybackShortcut(button as never, "Digit3")], button.getAttribute("aria-label")!).toEqual([holds, false]);
    if (!holds) continue;
    await at.press(button);
    expect(at.document.activeElement === pane, button.getAttribute("aria-label")!).toBe(true);
  }
  expect(at.all("[data-hold-key]")).toHaveLength(4);
});

test("a knob or a fader the mouse let go gives the focus to the pane; the pitch keeps it, for its arrows are finer", async () => {
  await show();
  for (const name of ["Crossfader", "Ένταση Deck A", "Ποσότητα εφέ, Deck A", "HIGH", "Pitch Deck A"]) {
    const cap = named(name);
    await act(async () => cap.focus());
    await at.send(cap, "pointerdown", DOWN); await at.send(cap, "pointerup", DOWN);
    expect(at.document.activeElement === (name.startsWith("Pitch") ? cap : pane), name).toBe(true);
  }
});

test("after the mouse on the pitch Home and End are still the list's and no key throws the tempo; the arrows step it as ever", async () => {
  const slots = player.emptySlots(), edges: string[] = [];
  slots.A = { track, token: 1, autoPlay: true };
  spy(spyOn(player, "usePlayer").mockImplementation(() => ({ slots, getSlots: () => slots }) as unknown as ReturnType<typeof player.usePlayer>));
  undo.push(registerPane(LIST, { step() {}, current: () => null, element: () => pane as unknown as HTMLElement, edge: to => { edges.push(to); } }));
  function Keys() { useOneKeys(); return null; }
  await at.render(<OneLayoutContext value={geometry(2300, 1300, { decks: "mouse", setOpen: true, fit: true, wide: false, gap: 0, playhead: 1 / 3, hide: [] })}>
    <Keys /><div data-one-decks data-playback-shortcuts><OneTransport deck="A" track={track} /><OneMixer /></div></OneLayoutContext>);
  const cap = named("Pitch Deck A");
  await act(async () => { setDeckPitch("A", .1); cap.focus(); });
  await at.send(cap, "pointerdown", DOWN); await at.send(cap, "pointerup", DOWN);
  for (const [key, init] of [["Home", {}], ["End", {}], ["PageUp", {}], ["PageDown", {}], ["End", { shiftKey: true }], ["End", { repeat: true }]] as const) {
    expect((await at.key(key, key, init)).defaultPrevented, key).toBe(true);
    expect(getMixer().fx.A.pitch, key).toBe(.1);
  }
  expect(edges).toEqual(["first", "last"]);
  await at.key("ArrowRight");
  expect(getMixer().fx.A.pitch).toBe(.105);
  // A fader he went to with Tab keeps the keys of a fader.
  await act(async () => named("Ένταση Deck A").focus());
  await at.key("Home");
  expect([getMixer().volume.A, edges.length]).toEqual([0, 2]);
});

test("the effect list: after the mouse the focus goes to the pane, so I, O, C, J and the ratings go on; after a key it stays; a press elsewhere keeps it", async () => {
  for (const mode of ["mouse", "hands"] as const) {
    await show(mode);
    const word = named("Επιλογή εφέ, Deck A: Polyrhythmic Delay");
    const close = async () => { const event = new Event("x", { cancelable: true }); await act(async () => closed!(event)); return event.defaultPrevented; };
    await at.press(word);
    // What he types in the list is no key that opened it.
    await act(async () => at.get("[data-in-list]").focus()); await at.key("Enter");
    await act(async () => word.focus());
    expect([await close(), at.document.activeElement === pane]).toEqual([true, true]);
    await act(async () => word.focus());
    await at.key("Enter");
    // Radix gives it back to the button.
    expect([await close(), at.document.activeElement === word]).toEqual([false, true]);
    await at.press(word);
    const field = at.document.body.appendChild(at.document.createElement("input"));
    await act(async () => field.focus());
    expect([await close(), at.document.activeElement === field]).toEqual([true, true]);
  }
});

test("Shift + BEATS opens the list from the mixer's place while a controller is there", async () => {
  await show("hands");
  expect(open).toBe(false);
  await act(async () => setFxPickerPeek("A"));
  expect(open).toBe(true);
});

// ---- The menus of the words ----------------------------------------------------------------------------------------------

const labels = (entries: MenuEntry[]) => entries.map(one => (one.type === "separator" ? "—" : "label" in one ? one.label : ""));
const entry = (entries: MenuEntry[], label: string) => entries.find(one => "label" in one && one.label.startsWith(label)) as Extract<MenuEntry, { type: "item" }>;
function deck(over: Partial<DeckTransport> = {}) {
  undo.push(registerDeckTransport("A", () => ({ trackId: 1, ready: true, playing: false, onEngine: true, engine: null, position: () => 12, duration: 401, grid: null, bpm: 140, ...over }) as unknown as DeckTransport));
}

test("Key: key lock and the semitones; without a shift one line that says why; and nothing once a transition took the deck", () => {
  deck();
  const menu = keyEntries("A", track);
  expect(labels(menu)).toEqual(["Key lock", "—", "+1 ημιτόνιο → 3A", "−1 ημιτόνιο → 1A", "+2 ημιτόνια → 10A", "−2 ημιτόνια → 6A", "—", "Επαναφορά (8A)"]);
  setTransportOwner("A", "transition");
  entry(menu, "Key lock").onSelect(); entry(menu, "+1").onSelect();
  expect([getMixer().fx.A.keylock, getMixer().fx.A.keyShift]).toEqual([false, 0]);
  expect(keyEntries("A", track).map(one => "label" in one && [one.label, "disabled" in one && one.disabled, "reason" in one && one.reason])).toEqual([["Key lock", true, "σε μετάβαση"], false, ["Τονικότητα", true, "σε μετάβαση"]]);
  setTransportOwner("A", null);
  entry(menu, "+1").onSelect();
  expect(getMixer().fx.A.keyShift).toBe(1);
  deck({ onEngine: false });
  expect(entry(keyEntries("A", track), "Τονικότητα").reason).toBe("φόρτωσε ξανά το track");
});

test("BPM: back to 0, the next range, half and double; the pitch is off for the reason of the fader", () => {
  const change = spy(spyOn(bpm, "changeBpm").mockImplementation(() => {}));
  setDeckPitch("A", .5);
  const menu = bpmEntries("A", track);
  expect(labels(menu)).toEqual(["Στο 0 %", "Επόμενο εύρος (τώρα ±8 %)", "—", "Μισό BPM (×½)", "Διπλό BPM (×2)"]);
  entry(menu, "Επόμενο").onSelect(); entry(menu, "Στο 0").onSelect(); entry(menu, "Διπλό").onSelect();
  expect([heard, getMixer().fx.A.pitch, change.mock.calls]).toEqual([["range"], 0, [[track, 2]]]);
  expect(labels(bpmEntries("A", { ...track, bpm_consensus_sources: "manual:x2" } as Track)).at(-1)).toBe("Επαναφορά αυτόματου BPM");
  publishDeckFace("A", face({ onEngine: false }));
  expect(bpmEntries("A", track).map(one => "reason" in one ? one.reason : undefined)).toEqual([NO_PITCH, NO_PITCH, undefined, undefined, undefined]);
});

test("Phrase: Sync, a bar back and forward, and the end of the part when he has that on", () => {
  deck();
  expect(labels(phraseEntries("A", track))).toEqual(["Sync φράσης", "1 bar πίσω", "1 bar μπροστά"]);
  setPref("preTrigger", true);
  expect(labels(phraseEntries("A", track)).slice(3)).toEqual(["—", "Στο τέλος του μέρους"]);
});
