import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import type { ReactElement } from "react";
import { renderToString } from "react-dom/server";
import { SCRUB_SLOP_PX, SCRUB_TOUCH_SLOP_PX, ScrubField, clampRange, decimalsOf, dragValue, draftOutcome, fillShare, formatDecimal, keyStep, parseDecimal, scrubMultiplier, startsScrub, type ScrubSteps } from "../src/components/ui/ScrubField";
import { TooltipProvider } from "../src/components/ui/tooltip";
import { formatCueTime } from "../src/components/PlayerCues";

const SOURCE = readFileSync(new URL("../src/components/ui/ScrubField.tsx", import.meta.url), "utf8");
const html = (node: ReactElement) => renderToString(<TooltipProvider>{node}</TooltipProvider>);
const field = (props: Partial<Parameters<typeof ScrubField>[0]> = {}) => html(<ScrubField value={16} onChange={() => {}} aria-label="Μήκος" {...props} />);
const attr = (out: string, name: string) => out.match(new RegExp(`<input[^>]* ${name}="([^"]*)"`))?.[1];
/** A strict m:ss.SSS parser, standing in for the cue form's own (PlayerCues does not export it). */
const parseCueTime = (text: string): number | null => {
  const m = /^(\d+):([0-5]\d)\.(\d{3})$/.exec(text.trim());
  return m ? Number(m[1]) * 60_000 + Number(m[2]) * 1000 + Number(m[3]) : null;
};
const NONE = { shiftKey: false, altKey: false };
const SHIFT = { shiftKey: true, altKey: false };
const ALT = { shiftKey: false, altKey: true };
const BARS: ScrubSteps = { step: 1, coarse: 4, fine: null, min: 1, max: 32 };
const CUE: ScrubSteps = { step: 100, coarse: 10, fine: 0.1, min: 0 };

describe("steps and rounding", () => {
  test("decimals of a step", () => {
    expect([1, 0.5, 0.01, 100, 1e-7].map(decimalsOf)).toEqual([0, 1, 2, 0, 6]);
  });
  test("clamping, with either end open", () => {
    expect(clampRange(5, 0, 10)).toBe(5);
    expect(clampRange(-1, 0, 10)).toBe(0);
    expect(clampRange(11, 0, 10)).toBe(10);
    expect(clampRange(-1e9, undefined, 10)).toBe(-1e9);
    expect(clampRange(1e9, 0)).toBe(1e9);
  });
  test("Shift is coarse and wins over Option; Option is fine unless it is turned off", () => {
    expect(scrubMultiplier(NONE, CUE)).toBe(1);
    expect(scrubMultiplier(SHIFT, CUE)).toBe(10);
    expect(scrubMultiplier(ALT, CUE)).toBe(0.1);
    expect(scrubMultiplier({ shiftKey: true, altKey: true }, CUE)).toBe(10);
    expect(scrubMultiplier(ALT, BARS)).toBe(1);
  });
});

describe("dragging", () => {
  test("one step per pxPerStep pixels, either way", () => {
    const o = { step: 1, pxPerStep: 4 };
    expect(dragValue(16, 0, o)).toBe(16);
    expect(dragValue(16, 1, o)).toBe(16);
    expect(dragValue(16, 2, o)).toBe(17); // rounds to the nearer step
    expect(dragValue(16, 8, o)).toBe(18);
    expect(dragValue(16, -12, o)).toBe(13);
  });
  test("the value stops at the ends: no overshoot to spring back from", () => {
    const o = { step: 1, pxPerStep: 4, min: 1, max: 32 };
    expect(dragValue(30, 400, o)).toBe(32);
    expect(dragValue(3, -400, o)).toBe(1);
    expect(dragValue(3, -400, { step: 1, pxPerStep: 4 })).toBe(-97);
  });
  test("the cue time: 4 px is 0,1 s, with Shift 1 s, with Option 10 ms, never under 0", () => {
    const o = { step: 100, pxPerStep: 4, min: 0 };
    expect(dragValue(62_350, 4, o)).toBe(62_450);
    expect(dragValue(62_350, 4, { ...o, mult: 10 })).toBe(63_350);
    expect(dragValue(62_350, -8, { ...o, mult: 0.1 })).toBe(62_330);
    expect(dragValue(250, -400, o)).toBe(0);
  });
  test("fractional steps stay clean", () => {
    expect(dragValue(0.1, 8, { step: 0.1, pxPerStep: 4 })).toBe(0.3);
    expect(dragValue(1, 12, { step: 0.1, pxPerStep: 4, mult: 0.1 })).toBe(1.03);
    expect(dragValue(0.25, 4, { step: 1, pxPerStep: 4 })).toBe(1.25); // an off-step start keeps its offset
  });
  test("the slop is 3 px (8 for a touch)", () => {
    expect(SCRUB_SLOP_PX).toBe(3);
    expect(SCRUB_TOUCH_SLOP_PX).toBe(8);
  });
  test("only a plain primary press on a resting field starts a drag", () => {
    const rest = { disabled: false, focused: false, dragging: false };
    expect(startsScrub({ button: 0, ctrlKey: false }, rest)).toBe(true);
    expect(startsScrub({ button: 2, ctrlKey: false }, rest)).toBe(false); // right-click: the context menu's
    expect(startsScrub({ button: 0, ctrlKey: true }, rest)).toBe(false); // the Mac's right-click
    expect(startsScrub({ button: 0, ctrlKey: false }, { ...rest, focused: true })).toBe(false); // typing: the press places the caret
    expect(startsScrub({ button: 0, ctrlKey: false }, { ...rest, disabled: true })).toBe(false);
    expect(startsScrub({ button: 0, ctrlKey: false }, { ...rest, dragging: true })).toBe(false);
  });
});

describe("keyboard", () => {
  test("arrows step by one, Shift by the coarse step, Option by the fine one", () => {
    expect(keyStep(16, "ArrowUp", NONE, BARS)).toBe(17);
    expect(keyStep(16, "ArrowDown", NONE, BARS)).toBe(15);
    expect(keyStep(16, "ArrowUp", SHIFT, BARS)).toBe(20);
    expect(keyStep(16, "ArrowDown", ALT, BARS)).toBe(15); // fine is off for whole numbers
    expect(keyStep(62_350, "ArrowUp", NONE, CUE)).toBe(62_450);
    expect(keyStep(62_350, "ArrowDown", SHIFT, CUE)).toBe(61_350);
    expect(keyStep(62_350, "ArrowUp", ALT, CUE)).toBe(62_360);
  });
  test("PageUp and PageDown are the coarse step; Home and End go to the ends", () => {
    expect(keyStep(16, "PageUp", NONE, BARS)).toBe(20);
    expect(keyStep(16, "PageDown", NONE, BARS)).toBe(12);
    expect(keyStep(16, "Home", NONE, BARS)).toBe(1);
    expect(keyStep(16, "End", NONE, BARS)).toBe(32);
  });
  test("steps stop at the ends; Home or End with an open end is not handled", () => {
    expect(keyStep(31, "ArrowUp", SHIFT, BARS)).toBe(32);
    expect(keyStep(1, "ArrowDown", NONE, BARS)).toBe(1);
    expect(keyStep(50, "ArrowDown", NONE, CUE)).toBe(0);
    expect(keyStep(500, "End", NONE, CUE)).toBeNull();
    expect(keyStep(500, "Home", NONE, CUE)).toBe(0);
  });
  test("other keys are left alone, so typing, Tab and the deck guards work as in any input", () => {
    for (const key of ["a", "5", "Tab", "Enter", "Escape", "ArrowLeft", "ArrowRight", " "]) expect(keyStep(16, key, NONE, BARS)).toBeNull();
  });
  test("fractional key steps stay clean", () => {
    expect(keyStep(0.2, "ArrowUp", NONE, { step: 0.1, coarse: 10, fine: 0.1 })).toBe(0.3);
    expect(keyStep(0.3, "ArrowUp", ALT, { step: 0.1, coarse: 10, fine: 0.1 })).toBe(0.31);
  });
});

describe("typing", () => {
  test("a comma or a point is the decimal mark: «0,5» is a half, never 5", () => {
    expect(parseDecimal("0,5")).toBe(0.5);
    expect(parseDecimal("0.5")).toBe(0.5);
    expect(parseDecimal(" 12 ")).toBe(12);
    expect(parseDecimal("-3,25")).toBe(-3.25);
    expect(parseDecimal("−3")).toBe(-3); // the typographic minus the field itself may show
    expect(parseDecimal(",5")).toBe(0.5);
    expect(parseDecimal("7.")).toBe(7);
    expect(parseDecimal("+4")).toBe(4);
  });
  test("anything that is not one number is refused, not guessed", () => {
    for (const text of ["", " ", "abc", "1,2,3", "1.2.3", "1.234,5", "12px", "1e3", "--2", ",", "-", "Infinity", "NaN"]) expect(parseDecimal(text)).toBeNull();
  });
  test("the default text has the step's decimals, and more only for a value between steps", () => {
    expect(formatDecimal(16, 1)).toBe("16");
    expect(formatDecimal(0.5, 0.1)).toBe("0.5");
    expect(formatDecimal(2, 0.5)).toBe("2.0");
    expect(formatDecimal(16.3, 1, 0.1)).toBe("16.3");
    expect(formatDecimal(0.31, 0.1, 0.1)).toBe("0.31");
    expect(formatDecimal(2.5, 1)).toBe("2.5"); // a typed half in a whole-number field is shown as typed
  });
  test("blur or Enter: nothing typed is no change, a typed value is taken and clamped", () => {
    expect(draftOutcome(null, parseDecimal)).toEqual({ kind: "none" });
    expect(draftOutcome("  ", parseDecimal)).toEqual({ kind: "none" }); // an emptied field goes back to its value
    expect(draftOutcome("0,5", parseDecimal)).toEqual({ kind: "value", value: 0.5 });
    expect(draftOutcome("40", parseDecimal, 1, 32)).toEqual({ kind: "value", value: 32 });
    expect(draftOutcome("1:02.350", parseCueTime, 0)).toEqual({ kind: "value", value: 62_350 });
  });
  test("text that is no value is never dropped silently: it is invalid, with the text for the caller", () => {
    expect(draftOutcome("abc", parseDecimal, 1, 32)).toEqual({ kind: "invalid", text: "abc" });
    expect(parseCueTime("1:5.2")).toBeNull();
    expect(draftOutcome("1:5.2", parseCueTime, 0)).toEqual({ kind: "invalid", text: "1:5.2" });
  });
});

describe("the fill", () => {
  test("it shows the place in the range only when both ends are set", () => {
    expect(fillShare(16, 0, 32)).toBe(0.5);
    expect(fillShare(1, 1, 32)).toBe(0);
    expect(fillShare(40, 1, 32)).toBe(1);
    expect(fillShare(-5, 1, 32)).toBe(0);
    expect(fillShare(5, 0)).toBeNull();
    expect(fillShare(5, undefined, 10)).toBeNull();
    expect(fillShare(5, 3, 3)).toBeNull();
    expect(fillShare(5, -Infinity, 10)).toBeNull();
  });
  test("markup: a scaled span with both ends, nothing without", () => {
    expect(field({ min: 0, max: 32 })).toContain("transform:scaleX(0.5)");
    expect(field({ min: 0 })).not.toContain("data-fill");
  });
});

describe("markup", () => {
  test("a real text input read as a number field: role, value, range, Greek value text", () => {
    const out = field({ min: 1, max: 32, valueText: v => `${v} bars`, hint: "Σύρε ή γράψε τιμή · Shift ×10" });
    expect(attr(out, "type")).toBe("text");
    expect(attr(out, "role")).toBe("spinbutton");
    expect(attr(out, "inputMode") ?? attr(out, "inputmode")).toBe("decimal");
    expect(attr(out, "aria-label")).toBe("Μήκος");
    expect(attr(out, "aria-valuenow")).toBe("16");
    expect(attr(out, "aria-valuemin")).toBe("1");
    expect(attr(out, "aria-valuemax")).toBe("32");
    expect(attr(out, "aria-valuetext")).toBe("16 bars");
    expect(attr(out, "value")).toBe("16");
  });
  test("open ends leave the range attributes out; the default value text is the value and its suffix", () => {
    const out = field({ suffix: "ms", value: 250 });
    expect(out).not.toContain("aria-valuemin");
    expect(out).not.toContain("aria-valuemax");
    expect(attr(out, "aria-valuetext")).toBe("250 ms");
    expect(out).toMatch(/<span aria-hidden="true"[^>]*>ms<\/span>/);
  });
  test("a label inside the field is the input's own label", () => {
    const out = html(<ScrubField value={8} onChange={() => {}} label="Μήκος" id="len" />);
    expect(out).toMatch(/<label for="len"[^>]*>Μήκος<\/label>/);
    expect(attr(out, "id")).toBe("len");
  });
  test("the caller's format shows the value: the cue time as m:ss.SSS", () => {
    const out = field({ value: 62_350, min: 0, step: 100, format: formatCueTime });
    expect(attr(out, "value")).toBe("1:02.350");
    expect(attr(out, "aria-valuenow")).toBe("62350");
    expect(attr(out, "aria-valuetext")).toBe("1:02.350");
  });
  test("the hint is also the input's description, beside the caller's own", () => {
    const out = field({ hint: "Σύρε ή γράψε τιμή", "aria-describedby": "why" });
    const ids = attr(out, "aria-describedby")!.split(" ");
    expect(ids[0]).toBe("why");
    expect(out).toContain(`<span id="${ids[1]}" class="sr-only">Σύρε ή γράψε τιμή</span>`);
    expect(field()).not.toContain("aria-describedby");
    expect(field()).not.toContain("sr-only");
  });
  test("disabled and invalid reach the input", () => {
    expect(field({ disabled: true })).toMatch(/<input[^>]* disabled=""/);
    expect(attr(field({ invalid: true }), "aria-invalid")).toBe("true");
    expect(field()).not.toContain("aria-invalid=");
  });
  test("the delta pill is hidden from screen readers and from sight until a drag", () => {
    const out = field();
    expect(out).toMatch(/<span aria-hidden="true" class="[^"]*opacity-0[^"]*group-data-\[dragging\]:opacity-100[^"]*"><\/span>/);
    expect(out).not.toContain("data-dragging");
  });
  test("our Input's box and tokens; four sizes", () => {
    const out = field();
    for (const cls of ["surface-field", "border-cm-border", "rounded-md", "text-cm-text", "focus-within:ring-[3px]", "h-8"]) expect(out).toContain(cls);
    expect(field({ size: "xs" })).toContain("h-6");
    expect(field({ size: "sm" })).toContain("h-7");
    expect(field({ size: "lg" })).toContain("h-9");
  });
});

describe("motion", () => {
  test("nothing animates but colour and the pill's opacity: no motion library, frame loop, timer or wheel", () => {
    expect(SOURCE).not.toMatch(/from ["']motion|requestAnimationFrame|setInterval|setTimeout|onWheel|addEventListener\("wheel|<style/);
    expect(field({ min: 0, max: 32 })).not.toContain("animate-");
  });
});

describe("the port", () => {
  test("the header names the licence where the licence script looks", () => {
    expect(SOURCE.slice(0, 800)).toContain("Commons Clause");
    expect(SOURCE.slice(0, 800)).toContain("8252a56864a29d98e990b88e7c45bb0ddb81a124");
    expect(SOURCE.slice(0, 800)).toContain("retrieved 2026-11-30");
  });
  test("no upstream defaults or literal colours come along", () => {
    expect(field()).not.toMatch(/Radius|>px</);
    expect(SOURCE.replace(/^\/\*\*[\s\S]*?\*\//, "")).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });
});
