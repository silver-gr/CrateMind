import { describe, expect, test } from "bun:test";
import type { BeatGrid } from "../src/lib/beatGrid";
import { suppressPlaybackShortcut } from "../src/lib/keyboardGuard";
import { getMixSession, nextStep, type MixSession, type PlannedWindow } from "../src/lib/mix/mixSession";
import { MIX_STRIP_HEIGHT, mixStripAxis, mixStripShown, mixViewModel, type DeckSnap } from "../src/lib/mix/mixView";
import type { TrackStructure } from "../src/lib/trackStructure";
import type { Track } from "../src/lib/types";

const track = (id: number): Track => ({
  id, title: `Track ${id}`, duration: 480, file_name: `track-${id}.wav`, absolute_path: `/fixture/track-${id}.wav`, extension: "wav",
});
// 120 BPM: a bar is 2 s, so a 32-bar mix is 64 s.
const grid: BeatGrid = { kind: "straight", anchor: 0, period: 0.5, estimated: false, overridden: false };
const mix: PlannedWindow = {
  kind: "mix", outStartS: 400, outEndS: 464, inStartS: 26, inEndS: 90, bars: 32, windowAudioS: 64, rateIn: 1, provisional: false,
};
const structure: TrackStructure = {
  track_id: 1, version: 1, quality: 0.9, anchors: [], phrases: [],
  sections: [{ start_s: 0, beats: 512, bass: true, level: 0.8 }, { start_s: 256, beats: 448, bass: true, level: 0.8 }],
};

function session(overrides: Partial<MixSession> = {}): MixSession {
  const started = nextStep({ ...getMixSession(), status: "idle" }, {
    type: "start", id: 3, mode: "set", setId: 7, setTitle: "Fixture", tracks: [track(1), track(2), track(3)], transitions: [],
    startIndex: 0, deck: "A", restore: null,
  });
  return { ...started, status: "playing", ready: { A: true, B: true }, transitionAt: 60, window: mix, ...overrides };
}

describe("mixStripAxis: one time line in the outgoing track's seconds", () => {
  test("a 32-bar mix: two spans before the window, one after; `[` stands on the window's start", () => {
    const axis = mixStripAxis(mix, 480, 420)!;
    expect(MIX_STRIP_HEIGHT).toBe(52);
    expect([axis.startS, axis.endS]).toEqual([400 - 128, 464 + 64]);
    expect(axis.x(272)).toBe(0);
    expect(axis.x(528)).toBe(1);
    expect(axis.out).toEqual({ left: -272 / 256, width: 480 / 256 });
    expect(axis.overlap).toEqual({ left: 0.5, width: 0.25 });
    expect([axis.entry, axis.exit]).toEqual([0.5, 0.75]);
    expect([axis.entryS, axis.exitS]).toEqual([26, 464]);
    // The incoming box puts its 0:26 on the window's start, at the same share as the window start's.
    expect(axis.in!.left + (26 / 420) * axis.in!.width).toBeCloseTo(axis.x(mix.outStartS), 12);
    expect(axis.in!.width).toBe(420 / 256);
  });

  test("a short window keeps a 30 s span; a cut has no shared bars", () => {
    const cut: PlannedWindow = { ...mix, kind: "cut", outStartS: 480, outEndS: 480, inStartS: 0, inEndS: 0, bars: 0, windowAudioS: 0 };
    const axis = mixStripAxis(cut, 480, 300)!;
    expect([axis.startS, axis.endS]).toEqual([420, 510]);
    expect(axis.overlap).toBeNull();
    expect(axis.entry).toBe(axis.exit);
    expect(axis.in).toEqual({ left: axis.x(480), width: 300 / 90 });
  });

  test("unequal lengths scale the incoming track by the window's two lengths", () => {
    // The incoming track's 0:26-1:30 (64 s) is played over the outgoing 6:40-7:44 at another tempo: 80 s of it.
    const axis = mixStripAxis({ ...mix, inEndS: 106 }, 480, 400)!;
    const scale = 64 / 80;
    expect(axis.in!.width).toBeCloseTo((400 * scale) / 256, 12);
    expect(axis.in!.left).toBeCloseTo(axis.x(400 - 26 * scale), 12);
    expect(axis.in!.left + (26 / 400) * axis.in!.width).toBeCloseTo(axis.entry, 12);
    expect(axis.in!.left + (106 / 400) * axis.in!.width).toBeCloseTo(axis.exit, 12);
  });

  test("provisional: no incoming box and no shared bars; the outgoing box and `]` stay", () => {
    const axis = mixStripAxis({ ...mix, provisional: true }, 480, 420)!;
    expect(axis.in).toBeNull();
    expect(axis.overlap).toBeNull();
    expect(axis.out.width).toBe(480 / 256);
    expect(axis.exit).toBe(0.75);
  });

  test("no window or no outgoing duration gives no axis; no incoming duration gives no incoming box", () => {
    expect(mixStripAxis(null, 480, 420)).toBeNull();
    expect(mixStripAxis(undefined, 480, 420)).toBeNull();
    expect(mixStripAxis(mix, 0, 420)).toBeNull();
    expect(mixStripAxis(mix, Number.NaN, 420)).toBeNull();
    expect(mixStripAxis(mix, 480, 0)?.in).toBeNull();
  });
});

describe("mixStripShown: a set mix or Automix with a next transition", () => {
  test("idle, preview and stopping fold it", () => {
    for (const s of [session({ status: "idle" }), session({ mode: "preview" }), session({ status: "stopping" })]) {
      expect(mixStripShown(s)).toBe(false);
    }
  });

  test("a set with a next track shows it; its last track folds it", () => {
    expect(mixStripShown(session())).toBe(true);
    expect(mixStripShown(session({ status: "loading" }))).toBe(true);
    expect(mixStripShown(session({ index: 2 }))).toBe(false);
  });

  test("Automix's first track shows it while it seeks; a failed search (endless off) folds it", () => {
    const first = session({ setId: null, endless: true, queue: session().queue.slice(0, 1), window: null });
    expect(mixStripShown(first)).toBe(true);
    expect(mixStripShown({ ...first, endless: false })).toBe(false);
  });
});

describe("the strip's caption", () => {
  const snap = (overrides: Partial<DeckSnap> = {}): DeckSnap => ({
    trackId: 1, grid, duration: 480, ready: true, playing: true, positionS: 312, rate: 1, ...overrides,
  });
  const caption = (s: MixSession, A: DeckSnap | null = snap(), now = 0) => {
    const m = mixViewModel({ s, now, outPlaying: true, decks: { A, B: { ...snap(), trackId: 2, playing: false, positionS: 0 } },
      structures: { playing: structure, next: structure } });
    if (m.state === "empty") throw new Error("Expected a live model");
    return m.caption;
  };

  test("a mix: the decks, the bars to the window on the playing deck's grid and the shared bars", () => {
    expect(caption(session())).toEqual({ title: "Μίξη A → B", detail: "σε 44 bars · 32 μαζί" });
    expect(caption(session(), snap({ positionS: 398 })).detail).toBe("σε 1 bar · 32 μαζί");
    expect(caption(session(), snap({ positionS: 400 })).detail).toBe("τώρα · 32 μαζί");
    expect(caption(session(), snap({ positionS: 420 })).detail).toBe("τώρα · 32 μαζί");
  });

  test("the position comes from the playing deck's ready sample, not from a row that needs its structure", () => {
    const m = mixViewModel({ s: session(), now: 0, outPlaying: true, decks: { A: snap(), B: null }, structures: { playing: null, next: null } });
    if (m.state === "empty") throw new Error("Expected a live model");
    expect(m.playing.positionS).toBeNull();
    expect(m.outPositionS).toBe(312);
    expect(m.caption.detail).toBe("σε 44 bars · 32 μαζί");
    expect(caption(session(), snap({ ready: false })).detail).toBe("Φόρτωση μίξης…");
  });

  test("a cut and a forced cut", () => {
    const cut: PlannedWindow = { ...mix, kind: "cut", outStartS: 480, outEndS: 480, inStartS: 0, inEndS: 0, bars: 0, windowAudioS: 0 };
    expect(caption(session({ window: cut }))).toEqual({ title: "Cut A → B", detail: "σε 84 bars" });
    expect(caption(session({ forceCut: true }))).toEqual({ title: "Cut A → B", detail: "σε 44 bars" });
  });

  test("an estimated grid without the user's downbeat says ≈; with it, not", () => {
    const estimated = { ...grid, estimated: true };
    expect(caption(session(), snap({ grid: estimated })).detail).toBe("≈ σε 44 bars · 32 μαζί");
    expect(caption(session(), snap({ grid: { ...estimated, overridden: true } })).detail).toBe("σε 44 bars · 32 μαζί");
  });

  test("no grid: the time to the window at the deck's rate", () => {
    expect(caption(session(), snap({ grid: null })).detail).toBe("σε 1:28 · 32 μαζί");
    expect(caption(session(), snap({ grid: null, rate: 1.1 })).detail).toBe("σε 1:20 · 32 μαζί");
  });

  test("mixing, provisional, and no window", () => {
    expect(caption(session({ status: "armed" }), snap(), 60).title).toBe("Μίξη σε εξέλιξη");
    expect(caption(session({ window: { ...mix, provisional: true } }))).toEqual({ title: "Μίξη A → B", detail: "Φορτώνει το επόμενο track…" });
    expect(caption(session({ window: null })).detail).toBe("Φόρτωση μίξης…");
    expect(caption(session({ setId: null, endless: true, queue: session().queue.slice(0, 1), window: null })).detail)
      .toBe("Ψάχνω το επόμενο track…");
  });
});

test("a focus left in the strip never plays, pauses or seeks a deck", () => {
  const inStrip = { tagName: "DIV", closest: (selector: string) => selector === "[data-mix-strip]" ? {} : null } as unknown as EventTarget;
  for (const code of ["Space", "ArrowLeft", "ArrowRight"]) expect(suppressPlaybackShortcut(inStrip, code)).toBe(true);
});
