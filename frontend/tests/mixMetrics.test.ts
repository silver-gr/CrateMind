import { expect, test } from "bun:test";
import examples from "../../backend/tests/fixtures/twins/mix_debrief.json";
import { phaseOffset } from "../src/lib/deckSync";
import { shiftedCode } from "../src/lib/keyShift";

test("positive means a late B beat, including a double-counted grid, with the deck's shifted keys", () => {
  for (const x of examples) {
    const deck = (position: number, bpm: number) => ({
      grid: { kind: "straight" as const, period: 60 / bpm, anchor: 0, estimated: false, overridden: false }, position,
    });
    const phase = phaseOffset(deck(x.a, 120), deck(x.b, x.bpmB), x.foldA);
    expect(phase).not.toBeNull();
    expect(phase! * 500).toBeCloseTo(x.lateMs, 6);
    expect(shiftedCode(x.key, x.shift)).toBe(x.played);
  }
});
