// What «Μία οθόνη» reads from a deck and does to it (src/one/decks/playback.ts), its one frame loop (frames.ts) and the row an empty
// deck shows before it is loaded (useGhost.ts).
import { afterEach, beforeEach, expect, jest, spyOn, test } from "bun:test";
import { act } from "react";
import { publishDeckFace, type DeckFace } from "../src/lib/deckFace";
import { noteDeckPlaying, resetLastPlayingDeck } from "../src/lib/lastPlayingDeck";
import { registerDeckTransport, setTransportOwner, type DeckTransport } from "../src/lib/mix/deckTransport";
import * as mix from "../src/lib/mix/mixSession";
import { getMixer, resetMixer, setAlwaysTwoDecks } from "../src/lib/mixer";
import * as player from "../src/lib/player";
import type { Track } from "../src/lib/types";
import { onDeckFrame } from "../src/one/decks/frames";
import { LONE_WHY, NO_PITCH, onePlayback, pitchDeck, seekDeck, sendDeck, usePitchOff } from "../src/one/decks/playback";
import { useGhost } from "../src/one/decks/useGhost";
import { LIST, paneChanged, registerPane } from "../src/one/keys";
import { onePage } from "./onePage";

const at = onePage();
const track = (id: number, bpm = 140) => ({ id, title: `Δοκιμή ${id}`, file_name: `${id}.wav`, bpm_analyzed: bpm, bpm_status: "ok" }) as unknown as Track;
const face = (over: Partial<DeckFace> = {}): DeckFace => ({
  trackId: 1, time: 0, duration: 300, loading: false, error: null, canSeek: true, canCapture: true, onEngine: true, syncFold: 1,
  loopBeats: 4, looping: false, grid: null, slots: [], ghosts: [], ...over,
});
let undo: (() => void)[] = [];
/** A deck as `MiniPlayer` registers it; `seeks` is where it was sent. */
function deck(id: "A" | "B", over: Partial<DeckTransport> = {}) {
  const seeks: number[] = [];
  const now = { trackId: 1, ready: true, playing: false, onEngine: true, scrubbing: false, rate: 1, engine: null, position: () => 12, seekTo: (s: number) => { seeks.push(s); }, ...over };
  undo.push(registerDeckTransport(id, () => now as unknown as DeckTransport));
  return { now, seeks };
}
beforeEach(() => { resetMixer(); resetLastPlayingDeck(); setAlwaysTwoDecks(true); });
afterEach(() => {
  undo.splice(0).forEach(run => run());
  jest.useRealTimers();
  for (const id of ["A", "B"] as const) { publishDeckFace(id, null); setTransportOwner(id, null); }
  resetMixer(); resetLastPlayingDeck();
});

test("the place comes from the deck's clock, and from the hand while a paused deck is scrubbed", () => {
  expect(onePlayback("A", 1)).toBeNull();
  const { now } = deck("A", { playing: true, rate: 1.02, engine: { loop: { start: 4, end: 8 } } as never });
  expect(onePlayback("A", 1)).toEqual({ position: 12, rate: 1.02, playing: true, cueing: false, loop: { start: 4, end: 8 } });
  // Another track than the one asked for, or one that still loads, has no place.
  expect(onePlayback("A", 2)).toBeNull();
  Object.assign(now, { playing: false, scrubbing: true, onEngine: false });
  publishDeckFace("A", face({ time: 15.5 }));
  expect(onePlayback("A", 1)).toMatchObject({ position: 15.5, cueing: true, loop: null });
  now.ready = false;
  expect(onePlayback("A", 1)).toBeNull();
});

test("while a transition owns a deck the mouse does not move it, and the transition still does", () => {
  const { now, seeks } = deck("A");
  setTransportOwner("A", "transition");
  seekDeck("A", 30); pitchDeck("A", 0.5);
  expect([seeks, getMixer().fx.A.pitch]).toEqual([[], 0]);
  now.seekTo(44);
  setTransportOwner("A", null);
  seekDeck("A", 30); pitchDeck("A", 0.5);
  expect([seeks, getMixer().fx.A.pitch]).toEqual([[44, 30], 0.5]);
});

test("a command goes out as the controller sends it", () => {
  const heard: unknown[] = [];
  const hear = (event: Event) => heard.push((event as CustomEvent).detail);
  window.addEventListener("cratemind:deck", hear);
  sendDeck("B", "toggle"); sendDeck("A", "seek", -0.25);
  expect(heard).toEqual([{ deck: "B", cmd: "toggle", value: 0 }, { deck: "A", cmd: "seek", value: -0.25 }]);
});

test("why pitch, Sync and loop are off: a lone deck, a transition, a broken file, no engine; else nothing", async () => {
  const two = spyOn(player, "useTwoDeck").mockReturnValue(false);
  undo.push(() => two.mockRestore());
  function Why() { return <p>{usePitchOff("A") ?? "ανοιχτά"}|{usePitchOff("B") ?? "ανοιχτά"}</p>; }
  publishDeckFace("A", face({ onEngine: false, error: "χάλασε" }));
  setTransportOwner("A", "transition");
  await at.render(<Why />);
  expect(at.text()).toBe(`${LONE_WHY}|ανοιχτά`);
  two.mockReturnValue(true);
  await at.render(<Why key="two" />);
  expect(at.text()).toBe("σε μετάβαση|ανοιχτά");
  await act(async () => setTransportOwner("A", null));
  expect(at.text()).toBe("χάλασε|ανοιχτά");
  await act(async () => publishDeckFace("A", face({ onEngine: false })));
  expect(at.text()).toBe(`${NO_PITCH}|ανοιχτά`);
  await act(async () => publishDeckFace("A", face({ onEngine: false, loading: true })));
  expect(at.text()).toBe("ανοιχτά|ανοιχτά");
});

test("one frame loop for both decks, only while one of them plays", async () => {
  const drawn: string[] = [];
  const off = [onDeckFrame("A", () => drawn.push("A")), onDeckFrame("B", () => drawn.push("B"))];
  expect(await at.frame()).toBe(0);
  noteDeckPlaying("A", true);
  expect(await at.frame()).toBe(1);
  noteDeckPlaying("B", true);
  expect(await at.frame()).toBe(1);
  expect(drawn).toEqual(["A", "A", "B"]);
  noteDeckPlaying("A", false); noteDeckPlaying("B", false);
  await at.frame();
  expect([await at.frame(), drawn.length]).toEqual([0, 3]);
  // Whoever left is not drawn, and with nobody there the loop does not wake.
  off.forEach(run => run());
  noteDeckPlaying("A", true);
  expect([await at.frame(), drawn.length]).toEqual([0, 3]);
});

test("a drawing that breaks once does not stand the waves still", async () => {
  let runs = 0;
  const off = onDeckFrame("A", () => { runs += 1; if (runs === 1) throw new Error("δοκιμή"); });
  noteDeckPlaying("A", true);
  await expect(at.frame()).rejects.toThrow("δοκιμή");
  await at.frame();
  off();
  expect(runs).toBe(2);
});

test("beside a loaded deck the empty one shows the current row, and asks for its waves after 300 ms on it", async () => {
  jest.useFakeTimers();
  let row: Track | null = track(7);
  undo.push(registerPane(LIST, { step() {}, current: () => row, element: () => null }));
  const slots = { A: { track: track(1) as Track | null, token: 1, autoPlay: false }, B: { track: null as Track | null, token: 0, autoPlay: false } };
  const use = spyOn(player, "usePlayer").mockImplementation(() => ({ slots }) as unknown as ReturnType<typeof player.usePlayer>);
  const status = spyOn(mix, "useMixStatus").mockReturnValue("idle");
  undo.push(() => { use.mockRestore(); status.mockRestore(); });
  function Show() { const ghost = useGhost(); return <p>{ghost ? `${ghost.deck} ${ghost.track.id} ${ghost.settled}` : "—"}</p>; }
  const wait = (ms: number) => act(async () => { jest.advanceTimersByTime(ms); });
  await at.render(<Show />);
  expect(at.text()).toBe("B 7 false");
  await wait(200);
  row = track(8);
  await act(async () => paneChanged());
  await wait(200);
  expect(at.text()).toBe("B 8 false");
  await wait(100);
  expect(at.text()).toBe("B 8 true");
  const again = async () => { await at.render(<Show key={Math.random()} />); return at.text(); };
  // The loaded deck's own track, a running mix, two loaded decks or none: no preview.
  row = track(1);
  expect(await again()).toBe("—");
  row = track(8); status.mockReturnValue("playing");
  expect(await again()).toBe("—");
  status.mockReturnValue("idle"); slots.B.track = track(2);
  expect(await again()).toBe("—");
  slots.A.track = null;
  expect(await again()).toBe("A 8 false");
  slots.B.track = null;
  expect(await again()).toBe("—");
});
