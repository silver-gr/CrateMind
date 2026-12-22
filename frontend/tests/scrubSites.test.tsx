import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToString, renderToStaticMarkup } from "react-dom/server";
import { CUE_TIME_FIELD, CueEditor, formatCueTime, parseCueTime, type CueState } from "../src/components/PlayerCues";
import { BARS_FIELD, DurationPicker, parseBars } from "../src/components/transitions/TransitionLength";
import { dragValue, draftOutcome, keyStep } from "../src/components/ui/ScrubField";
import { CONTROL_COPY } from "../src/lib/transitions/copy";
import { BAR_STEPS } from "../src/lib/transitions/dualWaveform";
import type { TrackCue } from "../src/lib/types";

/** Stage 2 of the React Bits micro controls: the two fields that are dragged, typed in or stepped. */
const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
const NONE = { shiftKey: false, altKey: false };
const SHIFT = { shiftKey: true, altKey: false };
const ALT = { shiftKey: false, altKey: true };
const input = (html: string) => html.match(/<input[^>]*role="spinbutton"[^>]*>/)?.[0] ?? "";
const noop = () => {};

describe("the transition editor's length", () => {
  const render = (bars: number) => renderToStaticMarkup(
    <DurationPicker bars={bars} onBars={noop} />,
  );

  test("one field from 1 to 64 bars, read as «5 bars», in place of the list", () => {
    const html = render(5);
    expect(input(html)).toContain(`aria-label="${CONTROL_COPY.bars}"`);
    expect(input(html)).toContain('aria-valuemin="1"');
    expect(input(html)).toContain('aria-valuemax="64"');
    expect(input(html)).toContain('aria-valuenow="5"');
    expect(input(html)).toContain('aria-valuetext="5 bars"');
    expect(input(html)).toContain('value="5"');
    expect(html).toContain(">bars</span>");
    expect(html).toMatch(/data-slot="scrub-field"[^>]*\bh-7\b[^>]*\bw-\[92px\]/);
    expect(html).not.toContain('role="combobox"');
    const controls = read("components/transitions/TransitionLength.tsx");
    const introStart = controls.indexOf("export function IntroLead(");
    const introEnd = controls.indexOf("\n}\n", introStart);
    expect(introStart).toBeGreaterThan(0);
    expect(introEnd).toBeGreaterThan(introStart);
    expect(controls.slice(0, introStart) + controls.slice(introEnd)).not.toContain("<Select");
    expect(input(render(1))).toContain('aria-valuetext="1 bar"');
    expect(render(1)).toContain(">bar</span>");
  });

  test("its hint says how, in Greek", () => {
    expect(render(8)).toContain(`>${CONTROL_COPY.barsHint}</span>`);
    expect(CONTROL_COPY.barsHint).toBe("Σύρε ή γράψε bars · βέλη ±1 · Shift ±4");
  });

  test("a stored length shows as it is, whatever the list offered (a cut's 0 included)", () => {
    for (const bars of [0, 3, 5, 12, 27]) expect(input(render(bars))).toContain(`value="${bars}"`);
  });

  test("the arrows move a bar and reach every length; Shift moves four; Option does nothing more", () => {
    const up: number[] = [];
    for (let bars = 1; bars < 64; bars = keyStep(bars, "ArrowUp", NONE, BARS_FIELD)!) up.push(bars);
    expect(up).toEqual(Array.from({ length: 63 }, (_, i) => i + 1));
    expect(keyStep(64, "ArrowUp", NONE, BARS_FIELD)).toBe(64);
    expect(keyStep(1, "ArrowDown", NONE, BARS_FIELD)).toBe(1);
    expect(keyStep(8, "ArrowUp", SHIFT, BARS_FIELD)).toBe(12);
    expect(keyStep(8, "ArrowDown", SHIFT, BARS_FIELD)).toBe(4);
    expect(keyStep(62, "ArrowUp", SHIFT, BARS_FIELD)).toBe(64);
    expect(keyStep(8, "ArrowUp", ALT, BARS_FIELD)).toBe(9);
    expect(keyStep(8, "Home", NONE, BARS_FIELD)).toBe(1);
    expect(keyStep(8, "End", NONE, BARS_FIELD)).toBe(64);
  });

  test("every length the list offered can be typed, with or without the word; other text is no length", () => {
    for (const bars of BAR_STEPS) {
      expect(draftOutcome(String(bars), parseBars, BARS_FIELD.min, BARS_FIELD.max)).toEqual({ kind: "value", value: bars });
      expect(parseBars(`${bars} bars`)).toBe(bars);
    }
    expect(parseBars("1 bar")).toBe(1);
    expect(parseBars("7,6")).toBe(8);
    expect(parseBars("οκτώ")).toBeNull();
    expect(draftOutcome("100", parseBars, BARS_FIELD.min, BARS_FIELD.max)).toEqual({ kind: "value", value: 64 });
    expect(draftOutcome("0", parseBars, BARS_FIELD.min, BARS_FIELD.max)).toEqual({ kind: "value", value: 1 });
  });

  test("a drag moves whole bars, a bar every 8 px, and stops at the ends", () => {
    const opts = { step: BARS_FIELD.step, pxPerStep: BARS_FIELD.pxPerStep, min: BARS_FIELD.min, max: BARS_FIELD.max };
    expect(dragValue(8, 8, opts)).toBe(9);
    expect(dragValue(8, -24, opts)).toBe(5);
    expect(dragValue(8, 3, opts)).toBe(8);
    expect(dragValue(8, 4000, opts)).toBe(64);
    expect(dragValue(8, -4000, opts)).toBe(1);
  });

  test("the ±1 bar buttons stay beside it (a way without a drag or the keyboard)", () => {
    const html = render(8);
    expect(html).toContain(">−1 bar</button>");
    expect(html).toContain(">+1 bar</button>");
  });

  test("inside the cut's disabled fieldset the field cannot be dragged either", () => {
    expect(read("components/ui/ScrubField.tsx")).toContain('disabled || inputRef.current?.matches(":disabled") === true');
  });
});

describe("the cue editor's time", () => {
  const cue = (position_ms: number): TrackCue => ({ id: 7, track_id: 42, position_ms, kind: "cue", label: null, created_at: "", updated_at: "" });
  const state = (pending: number[] = []): CueState => ({ cues: [cue(62_350)], loading: false, loaded: true, error: null, pendingKinds: new Set(), pendingCueIds: new Set(pending),
    createCue: async () => cue(0), updateCue: async () => cue(0), deleteCue: async () => {}, refresh: async () => {} });
  const form = (pending: number[] = []) => renderToString(<CueEditor cue={cue(62_350)} ordinal={3} state={state(pending)} onClose={noop} />);

  test("a field in milliseconds shown as m:ss.SSS, from 0 with no upper end, under its own label", () => {
    const html = form();
    expect(input(html)).toContain('value="1:02.350"');
    expect(input(html)).toContain('aria-valuenow="62350"');
    expect(input(html)).toContain('aria-valuemin="0"');
    expect(input(html)).not.toContain("aria-valuemax");
    expect(input(html)).toContain('aria-valuetext="1:02.350"');
    const id = input(html).match(/ id="([^"]+)"/)?.[1];
    expect(html).toMatch(new RegExp(`<label[^>]*for="${id}"[^>]*>Χρόνος m:ss.SSS</label>`));
    expect(html).toContain(`>${CUE_TIME_FIELD.hint}</span>`);
  });

  test("the ±0,1 s buttons are gone: the arrows do that, Shift a second, Option 10 ms, never under 0", () => {
    const html = form();
    expect(html).not.toContain("0.1s");
    expect(html).not.toContain("Μετακίνηση cue 0,1 δευτερόλεπτο");
    expect(keyStep(62_350, "ArrowUp", NONE, CUE_TIME_FIELD)).toBe(62_450);
    expect(keyStep(62_350, "ArrowDown", NONE, CUE_TIME_FIELD)).toBe(62_250);
    expect(keyStep(62_350, "ArrowUp", SHIFT, CUE_TIME_FIELD)).toBe(63_350);
    expect(keyStep(62_350, "ArrowDown", ALT, CUE_TIME_FIELD)).toBe(62_340);
    expect(keyStep(50, "ArrowDown", NONE, CUE_TIME_FIELD)).toBe(0);
    expect(dragValue(62_350, 8, { step: CUE_TIME_FIELD.step, pxPerStep: CUE_TIME_FIELD.pxPerStep, min: 0 })).toBe(62_550);
    expect(CUE_TIME_FIELD.hint).toBe("Σύρε ή γράψε χρόνο · βέλη ±0,1 s · Shift ±1 s · Option ±10 ms");
  });

  test("a typed time is the form's own m:ss.SSS; text that is no time is refused, not rounded", () => {
    expect(parseCueTime("1:02.350")).toBe(62_350);
    expect(parseCueTime("1:02.1")).toBe(62_100);
    for (const ms of [0, 10, 62_350, 3_599_999]) expect(parseCueTime(formatCueTime(ms))).toBe(ms);
    expect(draftOutcome("1:02", CUE_TIME_FIELD.parse, 0)).toEqual({ kind: "invalid", text: "1:02" });
    expect(draftOutcome("62,35", CUE_TIME_FIELD.parse, 0)).toEqual({ kind: "invalid", text: "62,35" });
  });

  test("nothing is saved from the field: only «Αποθήκευση» writes, and it refuses text that is no time", () => {
    const source = read("components/PlayerCues.tsx");
    const body = source.slice(source.indexOf("function CueEditForm"), source.indexOf("function CueDeleteConfirm"));
    expect(body.match(/state\.updateCue\(/g)?.length).toBe(1);
    expect(body).toMatch(/if \(badTime\) \{\s*setError\(CUE_TIME_FORMAT\);\s*return;/);
    expect(body).not.toContain("onCommit");
    expect(form()).toContain(">Αποθήκευση</button>");
  });

  test("it waits with the rest of the form while the cue is being saved", () => {
    expect(input(form())).not.toContain('disabled=""');
    expect(input(form([7]))).toContain('disabled=""');
  });
});
