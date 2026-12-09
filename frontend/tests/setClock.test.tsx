import { describe, expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import { SetClockPanel, SET_CLOCK_HELP } from "../src/components/SetClockPanel";
import SetTimeline from "../src/components/SetTimeline";
import { DEFAULT_PREFS } from "../src/lib/prefs";
import {
  clockText, drift, driftDeck, parseClock, planFor, playingRow, secondsOfDay, setClock, SET_CLOCKS_MAX, withPlan,
} from "../src/lib/setClock";
import type { SetTrackRow } from "../src/lib/types";

const at = (h: number, m: number, s = 0) => h * 3600 + m * 60 + s;

describe("parsing and writing times", () => {
  test("a time is read in the usual ways and refused otherwise", () => {
    expect(parseClock("02:00")).toBe(120);
    expect(parseClock("2:05")).toBe(125);
    expect(parseClock("23.30")).toBe(1410);
    expect(parseClock("0200")).toBe(120);
    expect(parseClock(" 200 ")).toBe(120);
    for (const bad of ["", "24:00", "12:60", "2", "ab:cd", "12:5", "1:2:3"]) expect(parseClock(bad)).toBeNull();
  });

  test("clock text rounds to the minute and wraps round midnight", () => {
    expect(clockText(at(2, 6, 29))).toBe("02:06");
    expect(clockText(at(2, 6, 30))).toBe("02:07");
    expect(clockText(at(23, 59, 40))).toBe("00:00");
    expect(clockText(at(25, 10))).toBe("01:10");
    expect(clockText(-60)).toBe("23:59");
  });
});

describe("the plan's times", () => {
  const minutes = (...m: number[]) => m.map(value => value * 60);

  test("each row starts where the one before ended, without overlap", () => {
    const clock = setClock(minutes(6, 7, 8), { start: "02:00", end: null, overlap: 0 })!;
    expect(clock.rows.map(row => row.time)).toEqual(["02:00", "02:06", "02:13"]);
    expect(clock.end).toBe("02:21");
    expect(clock.length).toBe(21 * 60);
    expect(clock.slot).toBeNull();
  });

  test("an overlap is taken off every transition, never after the last track", () => {
    const clock = setClock(minutes(6, 7, 8), { start: "02:00", end: null, overlap: 30 })!;
    expect(clock.rows.map(row => row.offset)).toEqual([0, 330, 720]);
    expect(clock.length).toBe(21 * 60 - 60);
    expect(clock.end).toBe("02:20");
  });

  test("an overlap is never longer than either track of the mix", () => {
    const clock = setClock([600, 20, 600], { start: "00:00", end: null, overlap: 60 })!;
    expect(clock.rows.map(row => row.offset)).toEqual([0, 580, 580]);
    expect(clock.length).toBe(580 + 0 + 600);
  });

  test("times run on past midnight", () => {
    const clock = setClock(minutes(20, 25, 30), { start: "23:30", end: null, overlap: 0 })!;
    expect(clock.rows.map(row => row.time)).toEqual(["23:30", "23:50", "00:15"]);
    expect(clock.end).toBe("00:45");
  });

  test("a track without a length counts as 0 and marks every later time", () => {
    const clock = setClock([360, null, 420], { start: "02:00", end: null, overlap: 0 })!;
    expect(clock.rows.map(row => [row.time, row.approx])).toEqual([["02:00", false], ["02:06", false], ["02:06", true]]);
    expect(clock.unknown).toBe(1);
    expect(clock.approx).toBe(true);
  });

  test("the mix into a track without a length counts as 0, so the set is never shorter than the tracks before it", () => {
    const clock = setClock([360, null], { start: "02:00", end: null, overlap: 60 })!;
    expect(clock.length).toBe(360);
    expect(clock.end).toBe("02:06");
    expect(clock.rows.map(row => [row.time, row.approx])).toEqual([["02:00", false], ["02:06", true]]);
    expect(setClock([60, null], { start: "02:00", end: null, overlap: 60 })!.length).toBe(60);
    const after = setClock([360, null, 420], { start: "02:00", end: null, overlap: 60 })!;
    expect(after.length).toBe(360 + 420);
  });

  test("the slot end says how far past or before it the set ends, across midnight too", () => {
    const over = setClock(minutes(60, 72), { start: "02:00", end: "04:00", overlap: 0 })!;
    expect(over.slot).toEqual({ kind: "over", minutes: 12, text: "+12 λεπτά μετά το τέλος του slot" });
    const under = setClock(minutes(60, 59), { start: "23:30", end: "01:30", overlap: 0 })!;
    expect(under.slot).toEqual({ kind: "under", minutes: 1, text: "1 λεπτό πριν από το τέλος του slot" });
    const on = setClock(minutes(60, 60), { start: "23:00", end: "01:00", overlap: 0 })!;
    expect(on.slot?.kind).toBe("on");
    expect(setClock(minutes(10), { start: "bad", end: null, overlap: 0 })).toBeNull();
  });
});

describe("drift", () => {
  test("behind, ahead and on time against the plan", () => {
    // Row planned at 02:10; 1:00 into it at 02:13:00 is 2 minutes late.
    expect(drift("02:00", 600, 60, at(2, 13))).toEqual({ seconds: 120, text: "πίσω 2:00", tone: "behind" });
    expect(drift("02:00", 600, 60, at(2, 9, 55))).toEqual({ seconds: -65, text: "μπροστά 1:05", tone: "ahead" });
    expect(drift("02:00", 600, 60, at(2, 11, 20))?.tone).toBe("on");
  });

  test("taken round midnight, and silent when far off the plan", () => {
    expect(drift("23:50", 0, 600, at(0, 1))).toEqual({ seconds: 60, text: "πίσω 1:00", tone: "behind" });
    expect(drift("00:05", 0, 0, at(23, 58))?.text).toBe("μπροστά 7:00");
    expect(drift("02:00", 0, 0, at(15, 0))).toBeNull();
  });

  test("a track in the set twice stands for the row nearest the plan", () => {
    const clock = setClock([600, 600, 600], { start: "02:00", end: null, overlap: 0 })!;
    expect(playingRow([7, 8, 7], 7, clock, "02:00", 30, at(2, 20, 40))?.index).toBe(2);
    expect(playingRow([7, 8, 7], 7, clock, "02:00", 30, at(2, 0, 40))?.index).toBe(0);
    expect(playingRow([7, 8, 7], 9, clock, "02:00", 30, at(2, 0, 40))).toBeNull();
  });

  test("the drift follows the deck heard on the master that plays a set track", () => {
    const d = (deck: "A" | "B", trackId: number | null, gain = 1, playing = true) => ({ deck, trackId, playing, currentTime: 10, gain });
    const set = [7, 8];
    // A track outside the set cued on the other deck, even at full gain, does not hide the chip.
    expect(driftDeck([d("A", 99), d("B", 8, 0.5)], set)?.deck).toBe("B");
    // The next set track started at fader 0 to beatmatch does not take the chip from the one heard.
    expect(driftDeck([d("A", 7), d("B", 8, 0)], set)?.deck).toBe("A");
    expect(driftDeck([d("A", 7, 0), d("B", 8)], set)?.deck).toBe("B");
    // The same track on both decks: the louder.
    expect(driftDeck([d("A", 7, 0.2), d("B", 7, 0.9)], set)?.deck).toBe("B");
    // Nothing heard: the first playing set deck; nothing playing: none.
    expect(driftDeck([d("A", 99), d("B", 8, 0)], set)?.deck).toBe("B");
    expect(driftDeck([d("A", 7, 1, false), d("B", 99)], set)).toBeNull();
  });

  test("seconds of the day follow the local clock", () => {
    const date = new Date(2026, 11, 9, 2, 3, 4, 500);
    expect(secondsOfDay(date.getTime())).toBe(at(2, 3, 4.5));
  });
});

describe("storing plans", () => {
  test("the preference starts empty and a plan is read only when it is whole", () => {
    expect(DEFAULT_PREFS.setClocks).toEqual([]);
    expect(planFor([{ setId: 3, start: "02:00", end: "04:00", overlap: 30 }], 3)).toEqual({ setId: 3, start: "02:00", end: "04:00", overlap: 30 });
    expect(planFor([{ setId: 3, start: "2am", end: null, overlap: 0 }], 3)).toBeNull();
    expect(planFor([{ setId: 3, start: "02:00", end: "x", overlap: -5 }], 3)).toEqual({ setId: 3, start: "02:00", end: null, overlap: 0 });
    expect(planFor("junk", 3)).toBeNull();
    expect(planFor([], null)).toBeNull();
  });

  test("a new plan goes first, replaces the set's old one, and the list is capped", () => {
    let plans = withPlan([], 1, { start: "01:00", end: null, overlap: 0 });
    plans = withPlan(plans, 2, { start: "02:00", end: null, overlap: 0 });
    plans = withPlan(plans, 1, { start: "03:00", end: null, overlap: 15 });
    expect(plans.map(plan => [plan.setId, plan.start])).toEqual([[1, "03:00"], [2, "02:00"]]);
    expect(withPlan(plans, 1, null).map(plan => plan.setId)).toEqual([2]);
    for (let id = 10; id < 100; id += 1) plans = withPlan(plans, id, { start: "02:00", end: null, overlap: 0 });
    expect(plans).toHaveLength(SET_CLOCKS_MAX);
    expect(plans[0].setId).toBe(99);
    expect(JSON.stringify(plans).length).toBeLessThan(4000);
    // The argument's set id wins over one carried inside the plan.
    expect(withPlan([], 5, { setId: 6, start: "02:00", end: null, overlap: 0 } as never)[0].setId).toBe(5);
  });
});

const rows: SetTrackRow[] = [0, 1, 2].map(position => ({
  position, note: null, profile: null,
  track: { id: 10 + position, file_name: `t${position}.mp3`, absolute_path: `/fixture/t${position}.mp3`, extension: ".mp3",
    title: `Track ${position}`, play_count: 0, missing: false, duration: 600 },
}));
const noop = () => {};

describe("rendering", () => {
  test("the timeline shows each row's time and the set's end against the slot", () => {
    const html = renderToString(<SetTimeline rows={rows} pairNotes={{}} onReorder={noop} onMove={noop} onRemove={noop}
      onPlay={noop} onBridge={noop} onAddPairNote={noop}
      clockPlan={{ setId: 1, start: "23:40", end: "00:20", overlap: 0 }}
      clockDrift={{ position: 1, drift: { seconds: 125, text: "πίσω 2:05", tone: "behind" } }} />);
    expect(html.match(/data-set-column="clock"/g)).toHaveLength(3);
    for (const time of ["23:40", "23:50", "00:00"]) expect(html).toContain(`Μπαίνει στις ${time}`);
    expect(html).toContain("data-set-clock-end");
    expect(html).toContain("00:10");
    expect(html).toContain("10 λεπτά πριν από το τέλος του slot");
    expect(html.match(/data-set-drift="behind"/g)).toHaveLength(1);
    expect(html).toContain("πίσω 2:05");
  });

  test("without a plan the timeline is as before", () => {
    const html = renderToString(<SetTimeline rows={rows} pairNotes={{}} onReorder={noop} onMove={noop} onRemove={noop}
      onPlay={noop} onBridge={noop} onAddPairNote={noop} />);
    expect(html).not.toContain("data-set-column=\"clock\"");
    expect(html).not.toContain("data-set-clock-end");
    expect(html).not.toContain("data-set-drift");
  });

  test("the panel asks for a start, then shows the end and the slot warning", () => {
    const empty = renderToString(<SetClockPanel plan={null} clock={null} onChange={noop} />);
    expect(empty).toContain("Ρολόι βραδιάς");
    expect(empty).toContain(SET_CLOCK_HELP);
    const plan = { setId: 1, start: "02:00", end: "02:20", overlap: 30 };
    const clock = setClock([600, 600, 600], plan)!;
    const html = renderToString(<SetClockPanel plan={plan} clock={clock} onChange={noop} />);
    expect(html).toContain("Τέλος set");
    expect(html).toContain("02:29");
    expect(html).toContain('data-slot-state="over"');
    expect(html).toContain("+9 λεπτά μετά το τέλος του slot");
    expect(html).toContain("Καθαρισμός ρολογιού");
  });
});
