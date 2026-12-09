import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { toast } from "sonner";
import { FLX4, MIXTRACK, getControllerDevice, setControllerDevice } from "../src/lib/controllers";
import { resetFxButtons } from "../src/lib/fxButtons";
import { fxPickerPeek, setFxPickerPeek } from "../src/lib/fxPickerPeek";
import { getFxRack, resetFxRack } from "../src/lib/fxRack";
import { KNOB_ID, knobMove, onKnobMove } from "../src/lib/knobFlash";
import { noteDeckPlaying, resetLastPlayingDeck } from "../src/lib/lastPlayingDeck";
import { FLX4_BEAT_FX_TOAST, installMidiBridge, type DeckCommand, type MidiAction } from "../src/lib/midi";
import { UNHANDLED_PUBLISH_MS, clearRawMidi, clearUnhandledMidi, getRawMidiLog, setRawMidiLog } from "../src/lib/midiDiagnostics";
import { createFlx4Decoder, FLX4_JOG_SECONDS_PER_TICK, FLX4_MIDI_EVENT } from "../src/lib/midiFlx4";
import { registerDeckTransport, type DeckTransport } from "../src/lib/mix/deckTransport";
import { getMixer, resetMixer } from "../src/lib/mixer";
import { getPadBank, getPadShift, resetPadBanks, setPadBank } from "../src/lib/padBank";
import { resetPrefs, setPref } from "../src/lib/prefs";

const savedWindow = globalThis.window;
const savedDocument = globalThis.document;
let uninstall: () => void = () => {};
const sent: DeckCommand[] = [];
const actions: MidiAction[] = [];
const flx4 = (...msgs: number[][]) => window.dispatchEvent(new CustomEvent(FLX4_MIDI_EVENT, { detail: msgs }));
const mixtrack = (...msgs: number[][]) => window.dispatchEvent(new CustomEvent("cratemind:midi", { detail: msgs }));
const status = (detail: object) => window.dispatchEvent(new CustomEvent("cratemind:midi-status", { detail }));
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
const toasts = (id: string) => toast.getToasts().filter(t => t.id === id);
const openSurface = (open: boolean) => { globalThis.document = { querySelector: () => (open ? {} : null) } as unknown as Document; };

function setup(withFlx4 = true) {
  globalThis.window = Object.assign(new EventTarget(), { location: { pathname: "/" } }) as unknown as Window & typeof globalThis;
  window.addEventListener("cratemind:deck", e => sent.push((e as CustomEvent<DeckCommand>).detail));
  window.addEventListener("cratemind:midi-action", e => actions.push((e as CustomEvent<MidiAction>).detail));
  uninstall = installMidiBridge(withFlx4 ? createFlx4Decoder() : undefined);
}

beforeEach(() => {
  resetPrefs(); resetMixer(); resetFxRack(); resetFxButtons(); resetPadBanks(); resetLastPlayingDeck();
  sent.length = 0; actions.length = 0;
  toast.dismiss();
  openSurface(false);
});
afterEach(() => {
  uninstall();
  uninstall = () => {};
  globalThis.window = savedWindow;
  globalThis.document = savedDocument;
  setControllerDevice(null);
  resetMixer(); resetFxRack(); resetFxButtons(); resetPadBanks(); resetLastPlayingDeck(); resetPrefs();
  setFxPickerPeek(null);
  setRawMidiLog(false); clearRawMidi(); clearUnhandledMidi();
  toast.dismiss();
});

describe("the bridge with the DDJ-FLX4", () => {
  test("FLX4 bytes reach the mixer, the pitch and the FX rack", () => {
    setup();
    status({ connected: true, device: FLX4 });
    flx4([0xb0, 0x13, 0x00], [0xb0, 0x33, 0x00], [0xb1, 0x0f, 0x7f], [0xb1, 0x2f, 0x7f], [0xb6, 0x1f, 0x00], [0xb6, 0x3f, 0x00]);
    expect(getMixer().volume.A).toBe(0);
    expect(getMixer().fx.B.eq.lo).toBe(1);
    expect(getMixer().crossfader).toBe(-1);
    flx4([0xb1, 0x00, 0x7f], [0xb1, 0x20, 0x7f]);
    expect(getMixer().fx.B.pitch).not.toBe(getMixer().fx.A.pitch);
    flx4([0x94, 0x10, 0x00], [0x95, 0x11, 0x7f], [0xb4, 0x02, 0x00], [0xb4, 0x22, 0x00]); // CH2, LEVEL/DEPTH at 0
    expect(getFxRack().decks.B.amount).toBe(0);
  });

  test("status { connected: true, device: \"ddj-flx4\" } names the device, { connected: true } is the Mixtrack, false clears it", () => {
    setup();
    status({ connected: true, device: FLX4 });
    expect(getControllerDevice()).toBe(FLX4);
    status({ connected: false });
    expect(getControllerDevice()).toBeNull();
    status({ connected: true });
    expect(getControllerDevice()).toBe(MIXTRACK);
    expect(getMixer().midiConnected).toBe(true);
    status({ connected: false });
    expect(getMixer().midiConnected).toBe(false);
  });

  test("a bare installMidiBridge() ignores cratemind:midi-flx4", () => {
    setup(false);
    status({ connected: true });
    flx4([0x90, 0x0b, 0x7f], [0xb0, 0x13, 0x00], [0xb0, 0x33, 0x00]);
    expect(sent).toEqual([]);
    expect(getMixer().volume.A).toBe(1);
  });

  test("the uninstall removes the FLX4 listener too", () => {
    setup();
    uninstall();
    flx4([0x90, 0x0b, 0x7f]);
    expect(sent).toEqual([]);
  });

  test("FLX4 state set before the first status survives it (bytes come before the first status)", () => {
    setup();
    flx4([0x90, 0x3f, 0x7f], [0xb0, 0x07, 0x00]); // SHIFT held, EQ HI's MSB
    expect(getPadShift()).toBe(true);
    status({ connected: true, device: FLX4 });
    flx4([0xb0, 0x27, 0x00]);
    expect(getMixer().fx.A.eq.hi).toBe(-1);
    expect(getPadShift()).toBe(true);
  });

  test("a device change without a false status lets go of a held bend, sends cue-release to both decks and resets the banks", () => {
    setup();
    status({ connected: true });
    mixtrack([0x90, 0x0b, 0x7f]); // the Mixtrack's Bend + held
    expect(getMixer().fx.A.bend.dir).toBe(1);
    setPadBank("B", "tag");
    status({ connected: true, device: FLX4 });
    expect(getMixer().fx.A.bend.dir).toBe(0);
    expect(sent).toEqual([{ deck: "A", cmd: "cue-release", value: 0 }, { deck: "B", cmd: "cue-release", value: 0 }]);
    expect(getPadBank("B")).toBe("cue");
    expect(getMixer().midiConnected).toBe(true); // the dock keeps its two decks
    expect(getControllerDevice()).toBe(FLX4);
    // The FLX4 decoder starts over too: an MSB from before the change is forgotten.
    flx4([0xb0, 0x07, 0x00]);
    status({ connected: true });
    status({ connected: true, device: FLX4 });
    flx4([0xb0, 0x27, 0x00]);
    expect(getMixer().fx.A.eq.hi).toBe(0);
  });

  test("a dark-pad press shows the toast and its raw-log name, and runs nothing", async () => {
    setup();
    setRawMidiLog(true);
    flx4([0x97, 0x50, 0x7f]);
    expect(toasts("flx4-pad-mode")).toHaveLength(1);
    expect(sent).toEqual([]);
    await wait(UNHANDLED_PUBLISH_MS + 50);
    expect(getRawMidiLog().entries[0].what).toBe("Pad σε λειτουργία που δεν χρησιμοποιεί το CrateMind");
  });

  test("the raw log names FLX4 SHIFT and Beat FX in the FLX4's own words", async () => {
    setup();
    setRawMidiLog(true);
    flx4([0x90, 0x3f, 0x7f], [0x95, 0x11, 0x7f], [0x94, 0x10, 0x00], [0x94, 0x4b, 0x7f], [0x90, 0x20, 0x7f]);
    await wait(UNHANDLED_PUBLISH_MS + 50);
    expect(getRawMidiLog().entries.map(e => e.what)).toEqual(["Deck A · Ομάδα pads: Άλματα", "Deck B · Beat FX BEAT ▷", "χωρίς ενέργεια", "χωρίς ενέργεια", "Shift πατημένο"]);
  });

  test("an open dialog holds back tag, status, cue, pad-delete, LOAD and eject, while cue-release passes", () => {
    setup();
    status({ connected: true, device: FLX4 });
    openSurface(true);
    setPadBank("A", "tag");
    flx4([0x97, 0x00, 0x7f]);
    setPadBank("A", "status");
    flx4([0x97, 0x00, 0x7f]);
    setPadBank("A", "cue");
    flx4([0x98, 0x00, 0x7f], [0x90, 0x0c, 0x7f], [0x96, 0x46, 0x7f], [0x96, 0x46, 0x00], [0x96, 0x68, 0x7f]);
    expect(actions).toEqual([]);
    expect(sent).toEqual([]);
    expect(toasts("midi-held-back")).toHaveLength(1);
    flx4([0x90, 0x0c, 0x00], [0x90, 0x48, 0x00], [0x80, 0x0c, 0x00]);
    expect(sent).toEqual([0, 1, 2].map(() => ({ kind: "deck", deck: "A", cmd: "cue-release", value: 0 } as DeckCommand)));
  });

  test("an unhandled FLX4 97 08 7F raises no Deck 3/4 warning (the Mixtrack's does)", () => {
    setup();
    const warned = () => toast.getToasts().some(t => String((t as { title?: unknown }).title).includes("Deck 3/4"));
    flx4([0x97, 0x08, 0x7f]);
    expect(warned()).toBe(false);
    mixtrack([0x97, 0x08, 0x7f]);
    expect(warned()).toBe(true);
  });

  test("94 63 opens no picker peek", () => {
    setup();
    noteDeckPlaying("A", true);
    flx4([0x94, 0x63, 0x7f], [0x94, 0x63, 0x00]);
    expect(fxPickerPeek()).toBeNull();
    expect(getFxRack().decks.A.preset).toBeTruthy();
  });

  test("ON/OFF and FX SELECT with no deck to act on show the FLX4's toast, never the Mixtrack's", () => {
    setup();
    flx4([0x94, 0x47, 0x7f], [0x94, 0x47, 0x00]);
    expect(toasts("flx4-beat-fx").map(t => (t as { title?: unknown }).title)).toEqual([FLX4_BEAT_FX_TOAST]);
    toast.dismiss();
    flx4([0x94, 0x64, 0x7f]);
    expect(toasts("flx4-beat-fx")).toHaveLength(1);
    expect(toasts("cm-fx-buttons")).toHaveLength(0);
    expect(getFxRack().decks.A.on || getFxRack().decks.B.on).toBe(false);
  });

  test("ON/OFF toggles the routed deck's effect, CH1&CH2 the last playing deck's", () => {
    setup();
    flx4([0x94, 0x10, 0x7f], [0x95, 0x11, 0x00], [0x94, 0x47, 0x7f], [0x94, 0x47, 0x00]);
    expect(getFxRack().decks.A).toMatchObject({ on: true, held: false });
    flx4([0x94, 0x47, 0x7f]);
    expect(getFxRack().decks.A.on).toBe(false);
    flx4([0x95, 0x11, 0x7f]); // CH1&CH2
    noteDeckPlaying("B", true);
    flx4([0x94, 0x47, 0x7f]);
    expect([getFxRack().decks.A.on, getFxRack().decks.B.on]).toEqual([false, true]);
    flx4([0x95, 0x47, 0x7f]);
    expect(getFxRack().decks.B.on).toBe(false);
  });

  test("LEVEL/DEPTH flashes the WET pill of the deck it acts on", () => {
    setup();
    const flashed: string[] = [];
    const offA = onKnobMove(KNOB_ID.fxWet("A"), () => flashed.push("A"));
    const offB = onKnobMove(KNOB_ID.fxWet("B"), () => flashed.push("B"));
    try {
      flx4([0x95, 0x11, 0x7f], [0x94, 0x10, 0x00], [0xb4, 0x02, 0x20], [0xb4, 0x22, 0x00], [0xb4, 0x22, 0x01]);
      expect(flashed).toEqual(["B"]);
    } finally { offA(); offB(); }
  });

  test("knobMove takes an output's own deck before the shared knob's one deck", () => {
    expect(knobMove({ kind: "fxrack", control: "amount", value: 0.5, deck: "B" }, null)).toEqual({ id: KNOB_ID.fxWet("B"), value: 0.5, key: "fxWet" });
    expect(knobMove({ kind: "fxrack", control: "amount", value: 0.5 }, null)).toBeNull();
    expect(knobMove({ kind: "fxrack", control: "beats", value: 1, deck: "A" }, "B")).toEqual({ id: KNOB_ID.fxSlider("A"), value: 1, relative: true });
    expect(knobMove({ kind: "fxrack", control: "toggle", deck: "A" }, "A")).toBeNull();
  });

  test("a playing deck is never scrubbed by the platter; a paused one seeks", async () => {
    setup();
    setPref("jogNudge", false);
    let playing = true;
    const unregister = registerDeckTransport("A", () => ({ playing, onEngine: true }) as DeckTransport);
    try {
      flx4([0xb0, 0x22, 0x42], [0xb0, 0x21, 0x3e], [0x90, 0x3f, 0x7f], [0xb0, 0x21, 0x41], [0xb0, 0x29, 0x41]);
      await wait(60);
      expect(sent).toEqual([]);
      playing = false;
      flx4([0x80, 0x3f, 0x00], [0xb0, 0x23, 0x42]);
      await wait(60);
      expect(sent).toEqual([{ deck: "A", cmd: "seek", value: 2 * FLX4_JOG_SECONDS_PER_TICK }]);
    } finally { unregister(); }
  });
});
