// «Μετατόπιση τονικότητας»: the wheel maths, the suggestion rule, the mixer's rules and the load reset (lib/keyShift.ts,
// lib/mixer.ts, lib/loadSettings.ts). The engine's own part and the sound are in tests/keyShiftRender.test.ts.
import { describe, expect, test } from "bun:test";
import { ALL_CAMELOT, camelotCode, camelotRoot, isCompatible, toCamelot } from "../src/lib/camelot";
import {
  KEY_SHIFT_ORDER, appliedKeyShift, clampKeyShift, keyShiftLabel, keyShiftMark, keyShiftText, shiftCamelot, shiftedCode, suggestKeyShift,
} from "../src/lib/keyShift";
import { getMixer, resetMixer, setDeckKeyShift, setDeckKeylock, toggleKeylock } from "../src/lib/mixer";
import { afterLoad } from "../src/lib/loadSettings";
import { setTransportOwner } from "../src/lib/mix/deckTransport";
import { dispatchMix, getMixSession } from "../src/lib/mix/mixSession";
import { getDeckKeys, publishDeckKey, soundingKey } from "../src/lib/deckFacts";
import type { Track } from "../src/lib/types";

const cam = (code: string) => toCamelot(code)!;
const shift = (code: string, n: number) => camelotCode(shiftCamelot(cam(code), n));

describe("Camelot and semitones", () => {
  test("one semitone is seven steps round the wheel, the letter kept", () => {
    expect(shift("8B", 1)).toBe("3B"); // C → C#
    expect(shift("8A", 1)).toBe("3A"); // A minor → A# minor
    expect(shift("8A", -1)).toBe("1A"); // A minor → G# minor
    expect(shift("8B", 2)).toBe("10B"); // C → D
    expect(shift("8B", -2)).toBe("6B"); // C → A#
    expect(shift("12A", 1)).toBe("7A"); // wrap past 12: C# minor → D minor
    expect(shift("1B", -1)).toBe("6B"); // wrap below 1: B → A#
    expect(shift("5A", 0)).toBe("5A");
  });

  test("all 24 keys: the root moves by exactly the shift (checked against the pitch classes), the mode stays", () => {
    expect(ALL_CAMELOT).toHaveLength(24);
    for (const code of ALL_CAMELOT) {
      const root = camelotRoot(code)!;
      for (let n = -12; n <= 12; n++) {
        const moved = camelotRoot(shift(code, n))!;
        expect(moved.minor, `${code} ${n}`).toBe(root.minor);
        expect(moved.pc, `${code} ${n}`).toBe((((root.pc + n) % 12) + 12) % 12);
      }
      expect(shift(code, 12)).toBe(code);
      expect(shift(code, -12)).toBe(code);
      for (const n of KEY_SHIFT_ORDER) expect(shift(shift(code, n), -n)).toBe(code);
    }
  });

  test("a relative major and minor move together and stay relative", () => {
    for (let n = 1; n <= 12; n++) {
      for (const s of [-2, -1, 1, 2]) {
        const a = shiftCamelot({ n, side: "A" }, s), b = shiftCamelot({ n, side: "B" }, s);
        expect(a.n).toBe(b.n);
        expect([a.side, b.side]).toEqual(["A", "B"]);
      }
    }
  });

  test("shiftedCode reads any key notation and an uncertain mark; an unknown key is null", () => {
    expect(shiftedCode("Am", 1)).toBe("3A");
    expect(shiftedCode("~8A", 1)).toBe("3A");
    expect(shiftedCode("C major", 2)).toBe("10B");
    expect(shiftedCode("8A", 0)).toBe("8A");
    expect(shiftedCode("nonsense", 1)).toBeNull();
    expect(shiftedCode(null, 1)).toBeNull();
  });

  test("the shift is a whole number in -2..+2, written with a real minus sign and an arrow mark", () => {
    expect([clampKeyShift(3), clampKeyShift(-7), clampKeyShift(0.6), clampKeyShift(-0.2), clampKeyShift(NaN)]).toEqual([2, -2, 1, 0, 0]);
    expect(Object.is(clampKeyShift(-0.2), -0)).toBe(false);
    expect([keyShiftMark(1), keyShiftMark(-2), keyShiftMark(0)]).toEqual(["↑1", "↓2", ""]);
    expect([keyShiftText(1), keyShiftText(-2), keyShiftText(0)]).toEqual(["+1", "−2", "0"]);
    expect([keyShiftLabel(1), keyShiftLabel(-1), keyShiftLabel(2)]).toEqual(["+1 ημιτόνιο", "−1 ημιτόνιο", "+2 ημιτόνια"]);
  });
});

describe("the suggestion", () => {
  test("none while the keys mix or one is unknown", () => {
    expect(suggestKeyShift("8A", 0, "9A")).toBeNull();
    expect(suggestKeyShift("8A", 0, "8B")).toBeNull();
    expect(suggestKeyShift(null, 0, "3A")).toBeNull();
    expect(suggestKeyShift("8A", 0, "nonsense")).toBeNull();
  });

  test("the smallest shift that mixes; between +1 and −1 the +1", () => {
    expect(suggestKeyShift("8A", 0, "3A")).toEqual({ shift: 1, code: "3A" });
    expect(suggestKeyShift("8A", 0, "1A")).toEqual({ shift: -1, code: "1A" });
    expect(suggestKeyShift("8A", 0, "10A")).toEqual({ shift: 2, code: "10A" });
    // 2A: +1 gives 3A and −1 gives 1A, both next to it: the tie goes to +1.
    expect(suggestKeyShift("8A", 0, "2A")).toEqual({ shift: 1, code: "3A" });
  });

  test("a shifted deck that clashes is offered its own key back first, and never the shift it already has", () => {
    // Played +1 (3A) against 8A: back to 8A mixes.
    expect(suggestKeyShift("8A", 1, "8A")).toEqual({ shift: 0, code: "8A" });
    // Played +2 (10A) against 2A: back to 8A does not mix, +1 (3A) does.
    expect(suggestKeyShift("8A", 2, "2A")).toEqual({ shift: 1, code: "3A" });
  });

  test("every pair of keys: what is offered mixes, nothing smaller would, and a clash nothing can fix offers nothing", () => {
    let offered = 0, unfixable = 0;
    for (const own of ALL_CAMELOT) for (const other of ALL_CAMELOT) for (const now of [-2, -1, 0, 1, 2]) {
      const s = suggestKeyShift(own, now, other);
      const mixes = (n: number) => isCompatible(shiftCamelot(cam(own), n), cam(other));
      if (mixes(now)) { expect(s).toBeNull(); continue; }
      const order = [0, 1, -1, 2, -2].filter(n => n !== now);
      const first = order.find(mixes);
      if (first === undefined) { expect(s).toBeNull(); unfixable++; continue; }
      expect(s, `${own} ${now} ${other}`).toEqual({ shift: first, code: shift(own, first) });
      offered++;
    }
    expect(offered).toBeGreaterThan(0);
    // A key on the other side of the wheel is fixed only by the relative number, which no shift of ±2 reaches for 7 of 12.
    expect(unfixable).toBeGreaterThan(0);
  });
});

describe("the deck's shift in the mixer", () => {
  test("a shift turns key lock on; key lock off ends the shift; 0 leaves key lock as it is", () => {
    resetMixer();
    expect(getMixer().fx.A.keyShift).toBe(0);
    setDeckKeyShift("A", 1);
    expect(getMixer().fx.A).toMatchObject({ keyShift: 1, keylock: true });
    expect(getMixer().fx.B.keyShift).toBe(0);
    setDeckKeyShift("A", 5);
    expect(getMixer().fx.A.keyShift).toBe(2);
    setDeckKeyShift("A", 0);
    expect(getMixer().fx.A).toMatchObject({ keyShift: 0, keylock: true });
    setDeckKeyShift("A", -1);
    toggleKeylock("A");
    expect(getMixer().fx.A).toMatchObject({ keyShift: 0, keylock: false });
    setDeckKeyShift("A", -2);
    setDeckKeylock("A", false);
    expect(getMixer().fx.A).toMatchObject({ keyShift: 0, keylock: false });
    setDeckKeylock("A", true);
    expect(getMixer().fx.A.keyShift).toBe(0);
    resetMixer();
  });

  test("setting the shift it already has changes nothing (the store keeps its identity)", () => {
    resetMixer();
    const before = getMixer();
    setDeckKeyShift("A", 0);
    expect(getMixer()).toBe(before);
    resetMixer();
  });

  test("the shift sounds only on the engine and with key lock", () => {
    expect(appliedKeyShift({ keylock: true, keyShift: 1 }, true)).toBe(1);
    expect(appliedKeyShift({ keylock: true, keyShift: 1 }, false)).toBe(0);
    expect(appliedKeyShift({ keylock: false, keyShift: 1 }, true)).toBe(0);
  });

  test("every load ends the deck's shift, a placed or owned one and one during a set mix too", () => {
    for (const [placed, owner, mixing] of [[undefined, false, false], ["deck", false, false], ["seek", false, false], [undefined, true, false], [undefined, false, true]] as const) {
      resetMixer();
      setTransportOwner("A", null);
      if (getMixSession().status !== "idle") { dispatchMix({ type: "stop", reason: "test" }); dispatchMix({ type: "stopped" }); }
      if (mixing) dispatchMix({ type: "start", id: 998, mode: "set", setId: 1, setTitle: "", tracks: [{ id: 1, extension: "mp3" }, { id: 2, extension: "mp3" }] as Track[], transitions: [], startIndex: 0, restore: null });
      setDeckKeyShift("A", 2);
      setDeckKeyShift("B", -1);
      if (owner) setTransportOwner("A", "transition");
      afterLoad("A", { id: 5 } as Track, placed);
      expect(getMixer().fx.A.keyShift, `${placed} ${owner} ${mixing}`).toBe(0);
      expect(getMixer().fx.A.keylock).toBe(true); // key lock is the deck's own setting and stays
      expect(getMixer().fx.B.keyShift).toBe(-1); // the other deck keeps its own
      setTransportOwner("A", null);
      if (getMixSession().status !== "idle") { dispatchMix({ type: "stop", reason: "test" }); dispatchMix({ type: "stopped" }); }
    }
    resetMixer();
  });
});

describe("the facts row's key store", () => {
  test("each half publishes its key and the shift that sounds; the same value keeps the snapshot", () => {
    publishDeckKey("A", { key: "8A", shift: 1 });
    const first = getDeckKeys();
    publishDeckKey("A", { key: "8A", shift: 1 });
    expect(getDeckKeys()).toBe(first);
    expect(getDeckKeys().B).toEqual({ key: null, shift: 0 });
    publishDeckKey("A", null);
    expect(getDeckKeys().A).toEqual({ key: null, shift: 0 });
  });
  test("the sounding key is the shifted Camelot code; a key the wheel does not know stays as it is", () => {
    expect(soundingKey("Am", 1)).toBe("3A");
    expect(soundingKey("Am", 0)).toBe("Am");
    expect(soundingKey("weird", 1)).toBe("weird");
    expect(soundingKey(null, 1)).toBeNull();
  });
});
