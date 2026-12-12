import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { ChoiceSwitch, THUMB_TRAIL_MS, THUMB_TRAVEL_MS, thumbInset, thumbTransition, wraps } from "../src/components/ui/ChoiceSwitch";
import { ChoiceGroup } from "../src/components/settings/SettingRow";

const SOURCE = readFileSync(new URL("../src/components/ui/ChoiceSwitch.tsx", import.meta.url), "utf8");
const OPTIONS = [{ value: "smooth", label: "Ομαλό" }, { value: "cut", label: "Απότομο" }, { value: "off", label: "Ανενεργό" }] as const;
type Curve = (typeof OPTIONS)[number]["value"];
const group = (props: Partial<Parameters<typeof ChoiceSwitch<Curve>>[0]> = {}) =>
  renderToString(<ChoiceSwitch<Curve> value="cut" options={OPTIONS} onChange={() => {}} ariaLabel="Crossfader" {...props} />);
const bare = (html: string) => html.replace(/ (class|data-slot)="[^"]*"/g, "");
const box = (left: number, width: number) => ({ left, width });

describe("which edge leads", () => {
  test("moving right, the right edge starts at once and the left edge follows 40 ms later", () => {
    expect(thumbTransition(box(2, 60), box(64, 80))).toEqual({ leftDelayMs: THUMB_TRAIL_MS, rightDelayMs: 0 });
  });
  test("moving left, the left edge leads", () => {
    expect(thumbTransition(box(146, 90), box(2, 60))).toEqual({ leftDelayMs: 0, rightDelayMs: THUMB_TRAIL_MS });
  });
  test("vertical travel uses the same edge delays along top and bottom", () => {
    expect(thumbTransition(box(0, 40), box(80, 40))).toEqual({ leftDelayMs: THUMB_TRAIL_MS, rightDelayMs: 0 });
    expect(thumbTransition(box(80, 40), box(0, 40))).toEqual({ leftDelayMs: 0, rightDelayMs: THUMB_TRAIL_MS });
    expect(SOURCE).toContain("vertical ? { left: bounds.top, width: bounds.height } : bounds");
    expect(SOURCE).toContain(`top_${THUMB_TRAVEL_MS}ms_var(--ease-out)_var(--cs-l),bottom_${THUMB_TRAVEL_MS}ms_var(--ease-out)_var(--cs-r)`);
  });
  test("the first placement and a box that stays put have no delay", () => {
    expect(thumbTransition(null, box(64, 80))).toEqual({ leftDelayMs: 0, rightDelayMs: 0 });
    expect(thumbTransition(box(64, 80), box(64, 80))).toEqual({ leftDelayMs: 0, rightDelayMs: 0 });
  });
  test("direction is the centre's travel, so options of unequal width are judged by where the box goes", () => {
    expect(thumbTransition(box(0, 100), box(10, 120)).rightDelayMs).toBe(0); // centre 50 → 70: right
    expect(thumbTransition(box(10, 120), box(0, 100)).leftDelayMs).toBe(0); // centre 70 → 50: left
  });
  test("calm numbers: under 0.25 s in all, and the trail is shorter than the travel", () => {
    expect(THUMB_TRAVEL_MS).toBe(180);
    expect(THUMB_TRAIL_MS).toBe(40);
    expect(THUMB_TRAVEL_MS + THUMB_TRAIL_MS).toBeLessThan(250);
    expect(SOURCE).toContain(`left_${THUMB_TRAVEL_MS}ms_var(--ease-out)_var(--cs-l),right_${THUMB_TRAVEL_MS}ms_var(--ease-out)_var(--cs-r)`);
  });
});

describe("where the lit box sits", () => {
  test("its inset comes from the pressed button's place in the group", () => {
    expect(thumbInset({ left: 64, top: 2, width: 80, height: 28 }, 240)).toEqual({ left: 64, right: 96, top: 2, height: 28 });
    expect(thumbInset({ left: 200, top: 2, width: 60, height: 28 }, 240)!.right).toBe(0); // never negative
  });
  test("a button that is not laid out (a closed section) has no box", () => {
    expect(thumbInset(null, 240)).toBeNull();
    expect(thumbInset({ left: 0, top: 0, width: 0, height: 0 }, 0)).toBeNull();
  });
  test("buttons on two lines: no sliding box", () => {
    expect(wraps([2, 2, 2])).toBe(false);
    expect(wraps([2, 2, 32])).toBe(true);
    expect(wraps([])).toBe(false);
    expect(SOURCE).toContain("const wrapped = vertical ? wraps(buttons.map(b => b.offsetLeft)) : wraps(buttons.map(b => b.offsetTop));");
    expect(SOURCE).toContain("const inset = wrapped ? null : thumbInset(box, group.clientWidth);");
  });
});

describe("markup", () => {
  test("a screen reader hears exactly what ChoiceGroup gives: a named group of toggle buttons", () => {
    const ours = group();
    const theirs = renderToString(<ChoiceGroup<Curve> value="cut" options={OPTIONS} onChange={() => {}} ariaLabel="Crossfader" />);
    expect(bare(ours)).toBe(bare(theirs));
    expect(ours).toContain('role="group"');
    expect(ours).toContain('aria-label="Crossfader"');
    expect(ours.match(/aria-pressed="true"/g)!.length).toBe(1);
    expect(ours.match(/aria-pressed="false"/g)!.length).toBe(2);
    expect(ours).not.toMatch(/role="radio/);
  });
  test("before it is measured there is no box: the pressed button is lit in place, as today", () => {
    const html = group();
    expect(html).not.toContain("data-thumb");
    expect(html).not.toContain("<span");
    expect(html).toContain("aria-pressed:bg-cm-cyan/14");
  });
  test("disabled reaches every button; one option can be disabled alone", () => {
    expect(group({ disabled: true }).match(/disabled=""/g)!.length).toBe(3);
    const one = group({ options: [OPTIONS[0], OPTIONS[1], { ...OPTIONS[2], disabled: true }] });
    expect(one.match(/disabled=""/g)!.length).toBe(1);
    expect(one).toMatch(/<button[^>]* disabled=""[^>]*>Ανενεργό/);
    expect(SOURCE).toContain("data-[disabled]:opacity-50"); // the lit box dims with its disabled button
  });
  test("two sizes: 28 px like ChoiceGroup (wrapping), 24 px like the bulk bar", () => {
    expect(group()).toContain("h-7");
    expect(group()).toContain("flex-wrap");
    expect(group({ size: "xs" })).toContain("h-6");
    expect(group({ size: "xs" })).not.toContain("flex-wrap");
  });
  test("the bare vertical icon switch has 40 px wide, 28 px tall buttons and no outer field, border or inset", () => {
    const html = group({ size: "icon", orientation: "vertical", bare: true });
    const outer = html.slice(0, html.indexOf(">") + 1);
    expect(outer).toContain('data-orientation="vertical"');
    expect(outer).toContain("flex-col flex-nowrap");
    expect(outer).not.toContain("surface-field");
    expect(outer).not.toContain("border");
    expect(outer).not.toContain("p-0.5");
    expect(html.match(/h-7 w-10/g)!.length).toBe(3);
    expect(html.match(/aria-pressed="true"/g)!.length).toBe(1);
  });
  test("an option's tone colours its own pressed state", () => {
    const html = renderToString(
      <ChoiceSwitch value="remove" onChange={() => {}} ariaLabel="Τύπος αλλαγής" size="xs"
        options={[{ value: "add", label: "Προσθήκη", tone: "violet" }, { value: "remove", label: "Αφαίρεση", tone: "rose" }]} />,
    );
    expect(html).toContain("aria-pressed:text-cm-violet");
    expect(html).toContain("aria-pressed:bg-cm-rose/14");
  });
});

describe("motion", () => {
  test("the box jumps under reduced motion, on its first placement and after a resize", () => {
    expect(SOURCE).toContain("motion-reduce:[transition:none]");
    expect(SOURCE).toContain("data-[instant]:[transition:none]");
    expect(SOURCE).toContain("const slide = last.current !== null && last.current.value !== value;");
  });
  test("two CSS transitions only: no motion library, frame loop, timer, drag or overshoot", () => {
    expect(SOURCE).not.toMatch(/from ["']motion|requestAnimationFrame|setInterval|setTimeout|onPointer|spring|<style/i);
    expect(group()).not.toContain("animate-");
  });
});

describe("the port", () => {
  test("the header says the motion is borrowed and names the licence where the licence script looks", () => {
    expect(SOURCE.slice(0, 800)).toContain("Commons Clause");
    expect(SOURCE.slice(0, 800)).toContain("Motion borrowed from 8252a56864a29d98e990b88e7c45bb0ddb81a124");
    expect(SOURCE.slice(0, 800)).toContain("retrieved 2026-11-30");
    expect(SOURCE.slice(0, 800)).toContain("RubberSegment");
  });
  test("no literal colours and no upstream default label come along", () => {
    expect(group()).not.toContain("Segmented control");
    expect(SOURCE.replace(/^\/\*\*[\s\S]*?\*\//, "")).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });
});
