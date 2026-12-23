// The line between the two decks of «Μία οθόνη» (src/one/decks/OneSeam.tsx): what it says while he mixes and while the app does, and its
// two words. «Διακοπή» stands from the first moment of a mix to the last.
import { afterEach, beforeEach, expect, jest, spyOn, test } from "bun:test";
import { act } from "react";
import type { BeatGrid } from "../src/lib/beatGrid";
import { publishDeckKey, publishDeckTempo } from "../src/lib/deckFacts";
import * as live from "../src/lib/mix/liveBrackets";
import * as mix from "../src/lib/mix/mixSession";
import { resetMixer, setSyncLock } from "../src/lib/mixer";
import * as meter from "../src/lib/phraseMeter";
import { emptySlots, type DeckId } from "../src/lib/player";
import type { Track } from "../src/lib/types";
import { OneSeam, type PairFit } from "../src/one/decks/OneSeam";
import type { Ghost } from "../src/one/decks/useGhost";
import { geometry } from "../src/one/layout";
import { OneLayoutContext } from "../src/one/useLayout";
import { onePage } from "./onePage";

const at = onePage();
const track = (id: number, over: object = {}) => ({ id, title: `Δοκιμή ${id}`, file_name: `${id}.wav`, duration: 100, bpm_analyzed: 140, bpm_status: "ok", key_text: "8A", ...over }) as unknown as Track;
const grid: BeatGrid = { kind: "straight", anchor: 0, period: 0.5, estimated: false, overridden: false };
const plan = { kind: "mix", outStartS: 64, outEndS: 80, inStartS: 4, inEndS: 20, bars: 8, windowAudioS: 16, rateIn: 1, provisional: false } as const;

let session: mix.MixSession, sample: ReturnType<typeof live.useLiveSample>, now: number, view: meter.MeterView, undo: (() => void)[] = [];
const deck = (trackId: number, positionS: number) => ({ trackId, grid, duration: 100, ready: true, playing: true, positionS, rate: 1 });
/** A set of so many tracks, deck A playing the first at 24 s: 20 bars before the change. */
function running(tracks: number, over: Partial<mix.MixSession> = {}) {
  const begun = mix.nextStep(mix.getMixSession(), { type: "start", id: 1, mode: "set", setId: 7, setTitle: "Δοκιμή", tracks: [1, 2, 3].slice(0, tracks).map(id => track(id)), transitions: [], startIndex: 0, deck: "A", restore: null });
  session = { ...begun, status: "playing", ready: { A: true, B: true }, transitionAt: 40, window: tracks > 1 ? plan : null, ...over };
  sample = { decks: { A: deck(1, 24), B: { ...deck(2, 4), playing: false } }, now, outPlaying: true };
}
beforeEach(() => {
  resetMixer();
  session = mix.getMixSession(); now = 0; sample = { decks: { A: null, B: null }, now, outPlaying: false };
  view = { A: null, B: null, centre: null };
  for (const [made] of [
    [spyOn(mix, "useMixSession").mockImplementation(() => session)], [spyOn(mix, "useMixStatus").mockImplementation(() => session.status)], [spyOn(mix, "getMixSession").mockImplementation(() => session)],
    [spyOn(mix, "mixClock").mockImplementation(() => now)], [spyOn(mix, "mixOutPlaying").mockReturnValue(true)],
    [spyOn(live, "useLiveSample").mockImplementation(() => sample)], [spyOn(meter, "buildMeter").mockImplementation(() => view)],
  ] as const) undo.push(() => made.mockRestore());
});
afterEach(() => {
  jest.useRealTimers();
  undo.splice(0).forEach(run => run());
  for (const id of ["A", "B"] as const) { publishDeckTempo(id, null); publishDeckKey(id, null); }
  resetMixer();
});
const show = (more: { ghost?: Ghost; fit?: PairFit; W?: number; on?: DeckId[] } = {}) => {
  const slots = emptySlots();
  for (const id of more.on ?? ["A", "B"] as DeckId[]) slots[id].track = track(id === "A" ? 1 : 2);
  return at.render(<OneLayoutContext value={geometry(more.W ?? 2300, 1300, { decks: "mouse", setOpen: true, fit: true, wide: false, gap: 0, playhead: 1 / 3, hide: [] })}>
    <OneSeam slots={slots} ghost={more.ghost ?? null} fit={more.fit ?? null} /></OneLayoutContext>);
};
const parts = () => at.all("[data-one-number]").map(one => one.textContent);
const word = (text: string) => at.all("button").find(one => one.textContent === text)!;

test("two decks: together, so many bars off, or the reason why not; tempo and keys as they sound", async () => {
  jest.useFakeTimers();
  const press = (own: DeckId, bars: number | null) => {
    view = { A: null, B: null, centre: "no", [own]: { spot: null, nudgeOff: false, lit: false, press: bars === null ? { ok: false, title: "Το Deck B είναι σε παύση" } : { ok: true, bars, title: "Sync φράσης" } } };
  };
  const tick = () => act(async () => { jest.advanceTimersByTime(meter.METER_READ_MS); });
  for (const id of ["A", "B"] as const) { publishDeckTempo(id, 140); publishDeckKey(id, { key: "8A", shift: 0 }); }
  view = { A: null, B: null, centre: "yes" };
  await show();
  expect(parts()).toEqual(["Φράσεις μαζί ✓", "Δ 0.0 BPM", "ταιριάζουν"]);
  press("B", 4); await tick();
  expect(parts()[0]).toBe("Φράσεις +4 bars");
  press("B", -1); await tick();
  expect(parts()[0]).toBe("Φράσεις −1 bar");
  press("B", null); await tick();
  expect([parts()[0], at.get("button").getAttribute("title")]).toEqual(["", "Το Deck B είναι σε παύση"]);
  // The deck that follows is the one Sync holds.
  press("A", 8);
  await act(async () => { setSyncLock("A"); publishDeckTempo("B", 143); publishDeckKey("B", { key: "8A", shift: 1 }); });
  await tick();
  expect(parts()).toEqual(["Φράσεις +8 bars", "Δ 3.0 BPM", "όχι μαζί"]);
});

test("a preview: the score in the same box before and after it is known, tempo and keys at once", async () => {
  publishDeckTempo("A", 140); publishDeckKey("A", { key: "8A", shift: 0 });
  const ghost: Ghost = { deck: "B", track: track(9, { bpm_analyzed: 142.5, key_text: "3A" }), grid: null, settled: false };
  await show({ on: ["A"], ghost });
  expect(parts()).toEqual(["— στα 100", "Δ 2.5 BPM", "όχι μαζί"]);
  await show({ on: ["A"], ghost, fit: { match: 61, reasons: [] } });
  expect(parts()[0]).toBe("61 στα 100");
  await show({ on: ["A"] });
  expect(parts()).toEqual([]);
});

test("a set mix counts down, and names a cut, a search and a load", async () => {
  running(3);
  await show();
  expect(parts()).toEqual(["A → B σε 20 bars · 8 μαζί", "Τώρα", "Διακοπή"]);
  await show({ W: 1440 });
  expect([parts()[0], at.get("[data-one-number]").getAttribute("title")]).toEqual(["A → B σε 20 bars", "A → B σε 20 bars · 8 μαζί"]);
  const says = async () => { await show(); return parts()[0]; };
  running(3, { window: { ...plan, kind: "cut" } });
  expect(await says()).toBe("Cut A → B σε 20 bars");
  expect([word("Τώρα").hasAttribute("disabled"), word("Τώρα").getAttribute("title")]).toEqual([true, "Cut στο τέλος του track: η μίξη δεν ξεκινά νωρίτερα."]);
  running(3, { window: { ...plan, provisional: true } });
  expect(await says()).toBe("Φορτώνει το επόμενο track…");
  running(1, { endless: true });
  expect(await says()).toBe("Ψάχνω το επόμενο track…");
});

test("while it mixes: «τώρα» with its progress in whole pixels, and only the way out", async () => {
  now = 44;
  running(3, { status: "transitioning" });
  await show();
  expect([parts(), at.get("[data-one-progress]").style.width]).toEqual([["A → B τώρα", "Τώρα", "Διακοπή"], "96px"]);
  expect(word("Τώρα").hasAttribute("disabled")).toBe(true);
});

test("«Τώρα» brings the change forward, unless another pair stands there since", async () => {
  const skip = spyOn(mix, "skipToTransition").mockImplementation(() => {}), stop = spyOn(mix, "stopMixSession").mockImplementation(() => {});
  undo.push(() => { skip.mockRestore(); stop.mockRestore(); });
  running(3);
  await show();
  await at.press(word("Τώρα"));
  expect(skip).toHaveBeenCalledTimes(1);
  session = { ...session, index: 1, currentDeck: "B" };
  await at.press(word("Τώρα"));
  expect(skip).toHaveBeenCalledTimes(1);
  await at.press(word("Διακοπή"));
  expect(stop.mock.calls).toEqual([["user"]]);
});

test("on the last track and in a preview the way out stands where it stood", async () => {
  const stop = spyOn(mix, "stopMixSession").mockImplementation(() => {});
  undo.push(() => stop.mockRestore());
  running(1);
  await show({ on: ["A"] });
  expect(parts()).toEqual(["τελευταίο track", "Τώρα", "Διακοπή"]);
  expect([word("Τώρα").hasAttribute("disabled"), word("Τώρα").getAttribute("title")]).toEqual([true, "Δεν υπάρχει επόμενο track."]);
  await at.press(word("Διακοπή"));
  expect(stop).toHaveBeenCalledTimes(1);
  running(1, { status: "stopping" });
  await show();
  expect([parts()[0], word("Διακοπή").hasAttribute("disabled")]).toEqual(["διακοπή…", true]);
  running(2, { mode: "preview" });
  await show();
  expect([parts(), word("Διακοπή").getAttribute("title")]).toEqual([["Προεπισκόπηση", "Διακοπή"], "Διακοπή προεπισκόπησης"]);
});
