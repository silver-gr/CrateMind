import { describe, expect, test } from "bun:test";
import { beatPosition, type BeatGrid } from "../src/lib/beatGrid";
import { bassReturnCues, cueForDrop, mixPlan, planTitle, type MixDeck } from "../src/lib/mixPoint";
import { getDropGapBeats, setDropGapBeats, type StructureSection } from "../src/lib/trackStructure";

const grid: BeatGrid = { kind: "straight", anchor: 0, period: 0.5, estimated: false, overridden: false };
const sec = (bar: number) => 2 * bar;
const section = (start: number, bars: number, bass: boolean, kind?: string): StructureSection =>
  ({ start_s: sec(start), beats: 4 * bars, bass, level: bass ? 0.8 : 0.2, kind });
const playing = {
  quality: 0.9, anchors: [], phrases: [56, 88, 104].map(sec),
  sections: [section(0, 16, false), section(16, 24, true), section(40, 8, false), section(48, 48, true), section(96, 16, false)],
};
const incoming = {
  quality: 0.9, anchors: [10, 18, 26, 44, 56, 88].map(sec), phrases: [26, 36, 44, 50, 56, 88].map(sec),
  sections: [
    section(0, 10, false), section(10, 8, true, "buildup"),
    { ...section(18, 14, true), changes: [{ start_s: sec(23), offset_beats: 20, kind: "pattern", role: "drop" } as const] },
    section(32, 8, true), section(40, 4, false), section(44, 4, true), section(48, 8, true, "buildup"),
    section(56, 24, true), section(80, 8, false), section(88, 10, true), section(98, 12, false),
  ],
};
const out = (bar = 20, over: Partial<MixDeck> = {}): MixDeck => ({ grid, bpm: 120, position: sec(bar), duration: sec(112), structure: playing, ...over });
const inc = (bar = 0, over: Partial<MixDeck> = {}): MixDeck => ({ grid, bpm: 120, position: sec(bar), duration: sec(110), structure: incoming, ...over });
const placements = (result: ReturnType<typeof bassReturnCues>) => {
  if (typeof result === "string") throw new Error(result);
  return result;
};

describe("selectable returns of the bass", () => {
  test("lists measured returns in order, even before the paused deck's current position", () => {
    // The fill at bar 26 has an anchor and a phrase line within its parent section.
    const entries = placements(bassReturnCues(out(), inc(100), 1));
    expect(entries.map(({ drop }) => drop)).toEqual([
      { time: sec(44), kind: "return" }, { time: sec(56), kind: "drop" }, { time: sec(88), kind: "drop" },
    ]);
    expect(entries.every(({ placed }) => placed)).toBe(true);
    const savedGap = getDropGapBeats();
    try {
      setDropGapBeats(16);
      expect(placements(bassReturnCues(out(), inc(100), 1)).map(({ drop }) => drop.kind)).toEqual(["drop", "drop", "drop"]);
    } finally {
      setDropGapBeats(savedGap);
    }
  });

  test("keeps exactly 0, 4, 8, or 16 bars of incoming lead, including across the previous bass", () => {
    for (const bars of [0, 4, 8, 16] as const) {
      const entries = placements(bassReturnCues(out(), inc(), 1, null, "outro", bars));
      expect(entries[0]).toEqual({
        cue: sec(44 - bars), drop: { time: sec(44), kind: "return" }, target: { time: sec(96), kind: "outro" },
        pressAt: sec(96 - bars), placed: true, leadBars: bars,
      });
    }
  });

  test("follows a beat list and the measured beat even when the bar line is a guess", () => {
    const times = Array.from({ length: 450 }, (_, beat) => 0.2 + 0.52 * Math.min(beat, 160) + 0.4 * Math.max(0, beat - 160));
    const list: BeatGrid = { kind: "list", times, downIndex: 1, estimated: false, overridden: false };
    const structure = { ...incoming, sections: incoming.sections.map(s => ({ ...s, start_s: times[s.start_s * 2] + 0.02 })) };
    for (const fold of [0.5, 1, 2] as const) {
      const [entry] = placements(bassReturnCues(out(), inc(0, { grid: list, structure }), fold));
      expect(entry.drop.time).toBeCloseTo(times[176]);
      expect(entry.cue).toBeCloseTo(times[144]);
      expect(beatPosition(list, entry.drop.time) - beatPosition(list, entry.cue)).toBeCloseTo(32);
      expect(entry.leadBars).toBe(8 * fold);
      expect(entry.pressAt).toBe(sec(96 - 8 * fold));
    }
  });

  test("rejects returns that cannot fit the chosen lead or land inside the track", () => {
    const structure = { ...incoming, sections: [section(0, 1, false), section(1, 2, true), section(3, 3, false), section(6, 8, true)] };
    const early = inc(0, { structure });
    expect(bassReturnCues(out(), early, 1)).toEqual([]);
    expect(placements(bassReturnCues(out(), early, 1, null, "outro", 4))[0].cue).toBe(sec(2));
    expect(bassReturnCues(out(), { ...early, duration: sec(6) }, 1, null, "outro", 0)).toEqual([]);
    expect(bassReturnCues(out(), { ...early, duration: NaN }, 1, null, "outro", 0)).toEqual([]);

    for (const start_s of [-1, NaN, Infinity, sec(7)]) {
      const invalid = { ...structure, sections: [...structure.sections.slice(0, 3), { ...structure.sections[3], start_s }] };
      expect(bassReturnCues(out(), inc(0, { duration: sec(7), structure: invalid }), 1, null, "outro", 0)).toEqual([]);
    }
    const nearEnd = { ...structure, sections: [...structure.sections.slice(0, 3), { ...structure.sections[3], start_s: sec(6) - 0.05 }] };
    expect(bassReturnCues(out(), inc(0, { duration: sec(6), structure: nearEnd }), 1, null, "outro", 0)).toEqual([]);
  });

  test("uses the existing grid and structure gates and requires a real exit with time to press", () => {
    expect(bassReturnCues(out(20, { grid: null }), inc(), 1)).toBe("grid-out");
    expect(bassReturnCues(out(), inc(0, { grid: { ...grid, estimated: true } }), 1)).toBe("grid-in");
    expect(bassReturnCues(out(), inc(0, { structure: undefined }), 1)).toBe("loading");
    expect(bassReturnCues(out(20, { structure: { ...playing, quality: 0.4 } }), inc(), 1)).toBe("structure-out");
    expect(bassReturnCues(out(), inc(0, { structure: null }), 1)).toBe("structure-in");
    expect(bassReturnCues(out(), inc(0, { structure: { ...incoming, sections: [] } }), 1)).toEqual([]);
    expect(placements(bassReturnCues(out(87), inc(), 1))[0].pressAt).toBe(sec(88));
    expect(bassReturnCues(out(87.01), inc(), 1)).toBe("no-target");
    expect(bassReturnCues(out(20, { duration: NaN }), inc(), 1)).toBe("no-target");
    const phraseOnly = out(97, { structure: { ...playing, phrases: [sec(120)] }, duration: sec(130) });
    expect(cueForDrop(phraseOnly, inc(), 1)).toMatchObject({ target: { kind: "phrase" } });
    expect(bassReturnCues(phraseOnly, inc(), 1)).toBe("no-target");
  });

  test("uses the exit preference, with a held exit first while it stays reachable", () => {
    const [initial] = placements(bassReturnCues(out(), inc(), 1, null, "break"));
    expect(initial.target).toEqual({ time: sec(40), kind: "break" });
    const cued = inc(initial.cue / 2);
    expect(placements(bassReturnCues(out(), cued, 1, initial, "outro"))[0].target).toEqual(initial.target);
    expect(placements(bassReturnCues(out(), inc(), 1, initial, "outro"))[0].target.kind).toBe("outro");
    expect(placements(bassReturnCues(out(32.01), cued, 1, initial, "drop16"))[0].target.kind).toBe("drop16");
  });

  test("keeps the selected return when its lead crosses an earlier anchor", () => {
    const structure = { ...incoming, sections: incoming.sections.slice(0, 6), anchors: [sec(39), sec(44)] };
    const [entry] = placements(bassReturnCues(out(), inc(0, { structure }), 1));
    const cued = inc(entry.cue / 2, { structure });
    expect(mixPlan(out(), cued, 1)).toMatchObject({ drop: { time: sec(39), kind: "bass" } });
    expect(mixPlan(out(), cued, 1, entry)).toMatchObject({ drop: entry.drop });
  });

  test("steps the target for a selected return and then advances to the next named drop", () => {
    const original = cueForDrop(out(), inc(), 1, null, "break");
    expect(original).toMatchObject({ drop: { time: sec(18), kind: "drop" } });
    const [entry] = placements(bassReturnCues(out(), inc(), 1, null, "break"));
    const cued = inc(entry.cue / 2);
    expect(cueForDrop(out(), cued, 1, null, "break")).toMatchObject({ drop: { time: sec(56), kind: "drop" } });
    const p = mixPlan(out(), cued, 1, entry, "outro");
    if (typeof p === "string") throw new Error(p);
    expect(p).toMatchObject({ drop: entry.drop, target: entry.target, leadBeats: 32, pressAt: entry.pressAt });
    expect(planTitle(p, "A", "B")).toContain("η Επιστροφή μπάσου του πέφτει");
    const stepped = mixPlan(out(), cued, 1, entry, "break", entry.target);
    expect(stepped).toMatchObject({ drop: entry.drop, target: { time: sec(64), kind: "drop16" } });
    expect(cueForDrop(out(), cued, 1, entry, "break")).toMatchObject({ drop: { time: sec(56), kind: "drop" } });
    const last = placements(bassReturnCues(out(), inc(), 1)).at(-1)!;
    expect(cueForDrop(out(), inc(last.cue / 2), 1, last)).toBe("past-drop");
  });
});
