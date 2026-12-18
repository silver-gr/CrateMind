// Until when a save in «Επεξεργασία μετάβασης» still reaches a running mix (the owner, 2026-12-18).
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import type { LiveDeck } from "../src/lib/mix/liveBrackets";
import { liveLock, SAVE_MARGIN_S, savedInTime } from "../src/lib/mix/liveLock";
import { armDeadline, dispatchMix, getMixSession, nextStep, stopMixSession, type MixSession, type PlannedWindow, type StartInput } from "../src/lib/mix/mixSession";
import type { SetTransition } from "../src/lib/transitions/types";
import type { Track } from "../src/lib/types";

const pair = { setId: 7, from: 1, to: 2 };
const tracks = [1, 2, 3].map(id => ({ id, title: `Track ${id}`, file_name: `track-${id}.wav` }) as Track);
const mix: PlannedWindow = { kind: "mix", outStartS: 264, outEndS: 280, inStartS: 0, inEndS: 16, bars: 8, windowAudioS: 16, rateIn: 1, provisional: false };
const T0 = 100;   // the window starts at this audio time
function session(options: Partial<StartInput> = {}, w: PlannedWindow = mix): MixSession {
  let s = nextStep({ ...getMixSession(), status: "idle" }, { type: "start", id: 11, mode: "set", setId: 7, setTitle: "Set", tracks, transitions: [], startIndex: 0, restore: null, ...options });
  s = nextStep(nextStep(s, { type: "ready", deck: "A" }), { type: "ready", deck: "B" });
  return nextStep(s, { type: "tick", now: 0, t0: T0, outEnd: T0 + (w.kind === "mix" ? w.windowAudioS : 0), window: w });
}
const deck = (positionS: number, rate = 1): LiveDeck => ({ trackId: 1, grid: null, duration: 400, ready: true, playing: true, positionS, rate });

describe("liveLock", () => {
  test("counts down to the moment the conductor really arms, and the countdown ends a second earlier", () => {
    const s = session();
    expect(armDeadline(T0, T0 + 16)).toBe(96);
    expect(liveLock(s, pair, 60, deck(224), null)).toEqual({ state: "open", leftS: 96 - SAVE_MARGIN_S - 60, atS: 264 - 4 });
    // The same deadline the reducer arms at: open until then, locked from then on.
    const tick = (now: number) => nextStep(s, { type: "tick", now, t0: T0, outEnd: T0 + 16, window: mix });
    expect(tick(95.9).status).toBe("playing");
    expect(tick(96).status).toBe("armed");
    expect(liveLock(tick(96), pair, 96, deck(260), null)?.state).toBe("locked");
    // In the last second the count stands at 0 and nothing is called locked yet: a save can still get through.
    expect(liveLock(s, pair, 95.5, deck(259.5), null)).toEqual({ state: "open", leftS: 0, atS: 260 });
    expect(liveLock(s, pair, 96, deck(260), null)?.state).toBe("locked");
  });
  test("a cut arms 8 s before the end, and the mark follows the deck's tempo", () => {
    const cut: PlannedWindow = { ...mix, kind: "cut", outStartS: 300, outEndS: 300, bars: 0, windowAudioS: 0 };
    expect(liveLock(session({}, cut), pair, 50, deck(250), null)).toEqual({ state: "open", leftS: 92 - SAVE_MARGIN_S - 50, atS: 300 - 8 });
    expect(liveLock(session(), pair, 50, deck(200, 1.1), null)?.atS).toBeCloseTo(264 - 4 * 1.1, 9);
  });
  test("a draft moved earlier locks earlier; one behind the playhead has passed, while the mix is still open", () => {
    const s = session();
    expect(liveLock(s, pair, 60, deck(224), 244)?.leftS).toBe(15);
    expect(liveLock(s, pair, 60, deck(224), 280)?.leftS).toBe(35);   // a later draft never outlives the plan that runs
    expect(liveLock(s, pair, 60, deck(224), 228)).toMatchObject({ state: "passed", leftS: 0 });
    expect(liveLock(s, pair, 60, deck(224), 100)?.state).toBe("passed");
  });
  test("«Μίξη τώρα» and a forced cut lock at once", () => {
    const s = session();
    expect(liveLock(nextStep(s, { type: "skip", now: 10, outPlaying: true }), pair, 10, deck(174), null)?.state).toBe("locked");
    expect(liveLock({ ...s, forceCut: true }, pair, 10, deck(174), null)?.state).toBe("locked");
  });
  test("silent for another set, another pair, a list mix, a preview, a paused deck and no mix", () => {
    const s = session();
    for (const other of [{ ...pair, setId: 8 }, { ...pair, from: 2, to: 3 }, { ...pair, to: 3 }]) expect(liveLock(s, other, 60, deck(224), null)).toBeNull();
    expect(liveLock(session({ setId: null }), pair, 60, deck(224), null)).toBeNull();
    expect(liveLock({ ...s, mode: "preview" }, pair, 60, deck(224), null)).toBeNull();
    expect(liveLock({ ...s, transitionAt: null }, pair, 60, deck(224), null)).toBeNull();
    expect(liveLock({ ...s, status: "idle" }, pair, 60, deck(224), null)).toBeNull();
  });
});

describe("savedInTime: what the mix did with a saved row", () => {
  const row = (updated_at: string) => ({ set_id: 7, from_track_id: 1, to_track_id: 2, preset: "wave", bars: 8, updated_at }) as SetTransition;
  const saved = row("2026-12-18T12:00:00");
  const run = (armed: boolean) => {
    dispatchMix({ type: "start", id: 900, mode: "set", setId: 7, setTitle: "Set", tracks, transitions: [row("2026-12-18T11:00:00")], startIndex: 0, restore: null });
    for (const d of ["A", "B"] as const) dispatchMix({ type: "ready", deck: d });
    dispatchMix({ type: "tick", now: armed ? 97 : 10, t0: T0, outEnd: T0 + 16, window: mix });
    expect(getMixSession().status).toBe(armed ? "armed" : "playing");
  };
  const reload = () => dispatchMix({ type: "setChanged", tracks, transitions: [saved] });
  const end = () => { stopMixSession("test"); dispatchMix({ type: "stopped" }); };
  test("in time while the pair is not armed, late once it is, and true with no mix", async () => {
    expect(await savedInTime(pair, saved)).toBe(true);
    for (const armed of [false, true]) {
      run(armed);
      const answer = savedInTime(pair, saved);
      reload();
      expect(await answer).toBe(!armed);
      end();
    }
  });
  test("armed between the save and the reload is late, and so is a hand-over or a stop before it", async () => {
    run(false);
    const answer = savedInTime(pair, saved);
    dispatchMix({ type: "tick", now: 97, t0: T0, outEnd: T0 + 16, window: mix });
    reload();
    expect(await answer).toBe(false);
    end();
    run(false);
    const stopped = savedInTime(pair, saved);
    end();
    expect(await stopped).toBe(false);
  });
});

test("the editor shows the lock and never calls a late save a success", () => {
  const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
  const dialog = read("../src/components/transitions/TransitionEditorDialog.tsx");
  expect(dialog).toContain("<LiveLockChip pair={livePair} draftStartS={dirty && grids && !cut ? outStartS : null} />");
  expect(dialog).toContain("live={livePair}");
  // Asked after the reload is under way, for a save and a reset alike; no other toast calls a save done.
  const announce = dialog.slice(dialog.indexOf("const announceSaved"), dialog.indexOf("const save = async"));
  expect(announce.indexOf("savedInTime(livePair, row)")).toBeGreaterThan(announce.indexOf('new Event("cratemind:set-transition")'));
  expect(dialog).toContain("announceSaved(row, MIX_COPY.saved);");
  expect(dialog).toContain("announceSaved(row, EDITOR_COPY.resetDone);");
  expect(dialog).not.toContain("toast.success(MIX_COPY.saved)");
  expect(read("../src/lib/mix/mixSession.ts")).toContain('s.mode === "preview" ? -Infinity : armDeadline(e.t0, e.outEnd);');
});
