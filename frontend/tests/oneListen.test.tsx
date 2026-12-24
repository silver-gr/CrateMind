// Listening on a row of «Μία οθόνη» (src/one/list/listen.ts): from a place or the best part, never a deck, and never after its time.
import { afterEach, beforeEach, expect, jest, spyOn, test } from "bun:test";
import { act } from "react";
import { toast } from "sonner";
import { api } from "../src/lib/api";
import { noteDeckPlaying, resetLastPlayingDeck } from "../src/lib/lastPlayingDeck";
import { setTransportOwner } from "../src/lib/mix/deckTransport";
import * as recorder from "../src/lib/recorder";
import type { Track } from "../src/lib/types";
import { useListen, type Listen } from "../src/one/list/listen";
import { onePage } from "./onePage";

const at = onePage();
let next = 100;
/** Another id every time: what is known about a track is kept for the app's life. */
const track = (duration = 180) => ({ id: ++next, title: "Δοκιμή", duration, bpm: 160, missing: false }) as Track;

/** What the browser's own audio element does here: it is ready at once and stands where it was put. */
class FakeAudio extends EventTarget {
  static all: FakeAudio[] = [];
  src = ""; preload = ""; paused = true; ended = false; seeking = false; readyState = 4; duration = 180; currentTime = 0;
  constructor() { super(); FakeAudio.all.push(this); }
  async play() { this.paused = false; }
  pause() { this.paused = true; }
  removeAttribute() { this.src = ""; }
  load() {}
}
class FakeContext {
  currentTime = 0; destination = {};
  createMediaElementSource() { return { connect: (to: unknown) => to, disconnect() {} }; }
  createGain() { return { connect: (to: unknown) => to, disconnect() {}, gain: { value: 0, cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime() {}, setTargetAtTime() {} } }; }
  async resume() {} async close() {}
}
const globals = globalThis as Record<string, unknown>;
const before = { Audio: globals.Audio, AudioContext: globals.AudioContext };

let listen: Listen, renders: number;
let spies: { mockRestore(): void }[];
let info: ReturnType<typeof spyOn<typeof toast, "info">>;
function Hook() { listen = useListen(); renders++; return null; }
const wait = (ms: number) => act(async () => { jest.advanceTimersByTime(ms); });
/** One frame: bun's fake clock turns the frames from 1.5 on; an older bun leaves them with the page, which turns them here. */
const frame = async () => { await wait(16); await at.frame(); };
const run = async (what: () => void) => { await act(async () => what()); await frame(); };
/** The rows that were opened, in order, and where each one stands. */
const heard = () => FakeAudio.all.map(one => [Number(/\d+/.exec(one.src)?.[0] ?? 0), one.currentTime]);
const words = () => info.mock.calls.map(([text]) => text);

beforeEach(async () => {
  jest.useFakeTimers();
  Object.assign(globals, { Audio: FakeAudio, AudioContext: FakeContext });
  FakeAudio.all = []; renders = 0;
  resetLastPlayingDeck();
  info = spyOn(toast, "info").mockReturnValue("");
  spies = [info, spyOn(api, "getBeatGrid").mockResolvedValue(null), spyOn(api, "getTrackDownbeat").mockResolvedValue({ downbeat_s: null }), spyOn(api, "getTrackStructure").mockRejectedValue(new Error("none"))];
  await at.render(<Hook />);
});
afterEach(async () => {
  await at.unmount();
  jest.useRealTimers();
  spies.forEach(made => made.mockRestore());
  Object.assign(globals, before);
  resetLastPlayingDeck(); setTransportOwner("A", null);
});

test("a press on a row's wave plays from there, outside the decks; the same row again ends it", async () => {
  const one = track(), two = track();
  expect([listen.id, listen.position()]).toEqual([null, null]);
  await run(() => listen.at(one, 42));
  expect([listen.id, heard(), listen.position()]).toEqual([one.id, [[one.id, 42]], 42]);
  FakeAudio.all[0].currentTime = 50;
  expect(listen.position()).toBe(50);
  const { at: play, stop } = listen;
  await run(() => play(two, 500));
  expect([listen.id, FakeAudio.all[0].paused, FakeAudio.all[1].currentTime]).toEqual([two.id, true, 179]);
  expect([listen.at === play, listen.stop === stop]).toEqual([true, true]);
  await run(() => listen.toggle(two));
  expect([listen.id, listen.position(), FakeAudio.all.map(audio => audio.paused)]).toEqual([null, null, [true, true]]);
  // It ran to its end by itself.
  await run(() => listen.at(one, 42));
  FakeAudio.all[2].currentTime = 180;
  await frame();
  expect(listen.id).toBeNull();
});

test("a press on the cover plays the best part; without a map of the track, from a third of it", async () => {
  const plain = track();
  await run(() => listen.toggle(plain));
  expect([listen.id, heard()]).toEqual([plain.id, [[plain.id, 60]]]);
  spies.push(
    spyOn(api, "getBeatGrid").mockResolvedValue({ source: "djay", bpm: 160, straight: true, anchor_s: 0, beats: null, first_downbeat_index: null } as never),
    spyOn(api, "getTrackStructure").mockResolvedValue({ track_id: 1, version: 6, quality: .8, anchors: [], phrases: [], sections: [
      { start_s: 0, beats: 32, bass: false, level: .3 }, { start_s: 12, beats: 160, bass: true, level: 1 }, { start_s: 72, beats: 64, bass: false, level: .3 }, { start_s: 96, beats: 224, bass: true, level: 1 },
    ] } as never));
  const mapped = track();
  await run(() => listen.toggle(mapped));
  const [, [id, from]] = heard();
  expect(id).toBe(mapped.id);
  expect(from % 1.5).toBe(0);          // on a bar of 160 BPM
  expect(from).toBeGreaterThanOrEqual(96);   // in the longest stretch with bass
  // Its place is known now: no wait the second time.
  await run(() => listen.stop());
  await act(async () => { listen.at(mapped); });
  expect(FakeAudio.all.length).toBe(3);
});

test("while a deck plays, a mix or REC runs, there are only words, and behind another window nothing", async () => {
  noteDeckPlaying("A", true);
  await run(() => listen.at(track(), 10)); await run(() => listen.toggle(track()));
  noteDeckPlaying("A", false);
  setTransportOwner("A", "transition");
  await run(() => listen.at(track()));
  setTransportOwner("A", null);
  const rec = spyOn(recorder, "recordingActive").mockReturnValue(true);
  await run(() => listen.at(track()));
  rec.mockRestore();
  at.document.hidden = true;
  await run(() => listen.at(track()));
  expect(words()).toEqual([
    "Παίζει deck: η ακρόαση θα έβγαινε στην ίδια έξοδο", "Παίζει deck: η ακρόαση θα έβγαινε στην ίδια έξοδο",
    "Η ακρόαση αποσπασμάτων δεν είναι διαθέσιμη κατά τη μίξη.", "Η ακρόαση αποσπασμάτων δεν είναι διαθέσιμη κατά την εγγραφή.",
  ]);
  expect([listen.id, FakeAudio.all]).toEqual([null, []]);
});

test("J takes a running listen along 180 ms after the last key; a row that is only passed stays silent and costs nothing", async () => {
  const [one, two, three] = [track(), track(), track()];
  await run(() => listen.follow(one)); await wait(500);
  expect(FakeAudio.all).toEqual([]);
  await run(() => listen.at(one, 10));
  const known = renders;
  await run(() => listen.follow(two)); await wait(160); await run(() => listen.follow(three)); await wait(163);
  expect([listen.id, renders, heard()]).toEqual([one.id, known, [[one.id, 10]]]);
  await wait(1);
  expect([listen.id, heard().slice(1)]).toEqual([three.id, [[three.id, 60]]]);
});

test("after a stop, a deck that starts, a window left or the list gone, no row starts on its own", async () => {
  const ends: [string, () => unknown][] = [
    ["stop", () => listen.stop()], ["deck", () => noteDeckPlaying("A", true)], ["window", () => window.dispatchEvent(new Event("blur"))], ["gone", () => at.unmount()],
  ];
  for (const [name, end] of ends) {
    noteDeckPlaying("A", false);
    FakeAudio.all = [];
    await run(() => listen.at(track(), 10));
    await run(() => listen.follow(track()));
    await act(async () => { await end(); });
    expect([name, FakeAudio.all[0].paused]).toEqual([name, true]);
    noteDeckPlaying("A", false);
    await wait(1000); await frame();
    expect([name, FakeAudio.all.length, FakeAudio.all[0].paused]).toEqual([name, 1, true]);
  }
  expect([words(), at.window.listeners("blur")]).toEqual([[], 0]);
});

test("the list gone while the best part is still looked for: nothing starts", async () => {
  let give!: (value: null) => void;
  spies.push(spyOn(api, "getBeatGrid").mockImplementation(() => new Promise(resolve => { give = resolve; })));
  const one = track();
  await run(() => listen.at(one));
  expect([listen.id, FakeAudio.all.length]).toEqual([one.id, 0]);
  await run(() => listen.stop());
  await run(() => give(null));
  expect([listen.id, FakeAudio.all.length]).toEqual([null, 0]);
});

test("a file that cannot be played says so", async () => {
  const error = spyOn(toast, "error").mockReturnValue("");
  spies.push(error);
  await run(() => listen.at(track(), 10));
  await act(async () => { FakeAudio.all[0].dispatchEvent(new Event("error")); });
  expect([listen.id, error.mock.calls.map(([text]) => text)]).toEqual([null, ["Δεν ήταν δυνατή η αναπαραγωγή του αποσπάσματος."]]);
});
