import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import type { ReactElement } from "react";
import { renderToString } from "react-dom/server";
import { HOLD_ARM_MS, HOLD_DRIFT_PX, HOLD_IDLE, HOLD_TAP_MS, HoldButton, driftedOff, holdStep, isAssistClick, startsHold, type HoldEvent, type HoldState } from "../src/components/ui/HoldButton";
import { TooltipProvider } from "../src/components/ui/tooltip";
import { suppressPlaybackShortcut } from "../src/lib/keyboardGuard";
import { Trash2 } from "../src/lib/icons";

const SOURCE = readFileSync(new URL("../src/components/ui/HoldButton.tsx", import.meta.url), "utf8");
const html = (node: ReactElement) => renderToString(<TooltipProvider>{node}</TooltipProvider>);
const button = (props: Partial<Parameters<typeof HoldButton>[0]> = {}) =>
  html(<HoldButton onConfirm={() => {}} hint="Κράτα πατημένο για διαγραφή" armedText="Πάτησε ξανά για διαγραφή" {...props}>Διαγραφή</HoldButton>);

/** Runs events at given times through the machine; returns the last state and every effect in order. */
function run(steps: [number, HoldEvent][], holdMs = 1000, start: HoldState = HOLD_IDLE) {
  let state = start;
  const effects: string[] = [];
  for (const [now, event] of steps) {
    const out = holdStep(state, event, now, holdMs);
    state = out.state;
    if (out.effect) effects.push(out.effect);
  }
  return { state, effects };
}
const press = (input: "pointer" | "key" = "pointer"): HoldEvent => ({ type: "press", input });

describe("holding", () => {
  test("a full hold confirms once, from the timer; the later release and extra timers do nothing", () => {
    const { state, effects } = run([[0, press()], [1000, { type: "timer" }], [1000, { type: "timer" }], [1300, { type: "release" }]]);
    expect(effects).toEqual(["confirm"]);
    expect(state.phase).toBe("done");
  });
  test("a timer that fires up to 50 ms early still counts; an earlier one does not", () => {
    expect(run([[0, press()], [955, { type: "timer" }]]).effects).toEqual(["confirm"]);
    expect(run([[0, press()], [900, { type: "timer" }]])).toEqual({ state: { phase: "holding", since: 0, input: "pointer" }, effects: [] });
  });
  test("if the timer never fired, a release after the full time confirms", () => {
    expect(run([[0, press()], [1200, { type: "release" }]]).effects).toEqual(["confirm"]);
  });
  test("the hold time is the caller's", () => {
    expect(run([[0, press()], [1000, { type: "timer" }]], 2000).effects).toEqual([]);
    expect(run([[0, press()], [2000, { type: "timer" }]], 2000).effects).toEqual(["confirm"]);
  });
  test("a quick tap confirms nothing and asks for the hint", () => {
    const { state, effects } = run([[0, press()], [HOLD_TAP_MS - 1, { type: "release" }]]);
    expect(effects).toEqual(["tap"]);
    expect(state.phase).toBe("idle");
  });
  test("letting go between a tap and the full time does nothing at all", () => {
    expect(run([[0, press()], [HOLD_TAP_MS, { type: "release" }]]).effects).toEqual([]);
    expect(run([[0, press()], [700, { type: "release" }]])).toEqual({ state: { phase: "idle", since: 700, input: null }, effects: [] });
  });
  test("drifting off, Escape, and losing focus or the window drop the hold with no tap and no confirm", () => {
    for (const type of ["drift", "escape", "blur"] as const) {
      const { state, effects } = run([[0, press()], [100, { type }], [1000, { type: "timer" }], [1100, { type: "release" }]]);
      expect(effects).toEqual([]);
      expect(state.phase).toBe("idle");
    }
  });
  test("a second press while holding or done is ignored; after the reset the button works again", () => {
    expect(run([[0, press()], [500, press("key")]]).state).toEqual({ phase: "holding", since: 0, input: "pointer" });
    const done = run([[0, press()], [1000, { type: "timer" }], [1100, press()]]);
    expect(done.state.phase).toBe("done");
    const again = run([[1600, { type: "reset" }], [2000, press("key")], [3000, { type: "timer" }]], 1000, done.state);
    expect(again.effects).toEqual(["confirm"]);
  });
  test("reset, timer and release mean nothing to an idle button", () => {
    for (const type of ["reset", "timer", "release", "drift", "blur", "escape", "armTimeout"] as const) {
      expect(holdStep(HOLD_IDLE, { type }, 5)).toEqual({ state: HOLD_IDLE, effect: null });
    }
  });
});

describe("keyboard", () => {
  test("Space or Enter held for the full time confirms; let go early it is a tap or nothing", () => {
    expect(run([[0, press("key")], [1000, { type: "timer" }], [1050, { type: "release" }]]).effects).toEqual(["confirm"]);
    expect(run([[0, press("key")], [100, { type: "release" }]]).effects).toEqual(["tap"]);
    expect(run([[0, press("key")], [600, { type: "release" }]]).effects).toEqual([]);
  });
  test("the component ignores key repeats, swallows the keys' native click and cancels on Escape", () => {
    expect(SOURCE).toMatch(/!e\.repeat/);
    expect(SOURCE).toMatch(/e\.key === "Escape"\) \{ dispatch\(\{ type: "escape" \}\)/);
    expect(SOURCE.match(/e\.preventDefault\(\)/g)!.length).toBeGreaterThanOrEqual(3); // keydown, keyup, click
  });
});

describe("a click with no press (a screen reader)", () => {
  test("the first click arms and is announced, the second within 5 s confirms", () => {
    const first = run([[0, { type: "assistClick" }]]);
    expect(first).toEqual({ state: { phase: "armed", since: 0, input: null }, effects: ["announce"] });
    expect(run([[0, { type: "assistClick" }], [HOLD_ARM_MS, { type: "assistClick" }]]).effects).toEqual(["announce", "confirm"]);
  });
  test("after 5 s the arming lapses: the next click only arms again", () => {
    expect(run([[0, { type: "assistClick" }], [HOLD_ARM_MS, { type: "armTimeout" }]]).state.phase).toBe("idle");
    expect(run([[0, { type: "assistClick" }], [HOLD_ARM_MS - 1, { type: "armTimeout" }]]).state.phase).toBe("armed");
    const late = run([[0, { type: "assistClick" }], [HOLD_ARM_MS + 1, { type: "assistClick" }]]);
    expect(late.effects).toEqual(["announce", "announce"]);
    expect(late.state).toEqual({ phase: "armed", since: HOLD_ARM_MS + 1, input: null });
  });
  test("Escape disarms; a real press from armed starts an ordinary hold; a click while holding or done is ignored", () => {
    expect(run([[0, { type: "assistClick" }], [10, { type: "escape" }]]).state.phase).toBe("idle");
    expect(run([[0, { type: "assistClick" }], [10, press()]]).state).toEqual({ phase: "holding", since: 10, input: "pointer" });
    expect(run([[0, press()], [10, { type: "assistClick" }]]).effects).toEqual([]);
    expect(run([[0, press()], [1000, { type: "timer" }], [1010, { type: "assistClick" }]]).effects).toEqual(["confirm"]);
  });
  test("the click that ends our own press or key hold is not taken for a screen reader's", () => {
    expect(isAssistClick(1000, null)).toBe(true);
    expect(isAssistClick(1000, 995)).toBe(false);
    expect(isAssistClick(1000, 900)).toBe(false);
    expect(isAssistClick(1000, 899)).toBe(true);
  });
});

describe("pointer rules", () => {
  test("only a plain primary press starts a hold: a right-click or Control-click never does", () => {
    expect(startsHold({ button: 0, ctrlKey: false, isPrimary: true })).toBe(true);
    expect(startsHold({ button: 0, ctrlKey: false })).toBe(true);
    expect(startsHold({ button: 2, ctrlKey: false, isPrimary: true })).toBe(false);
    expect(startsHold({ button: 0, ctrlKey: true, isPrimary: true })).toBe(false);
    expect(startsHold({ button: 1, ctrlKey: false, isPrimary: true })).toBe(false);
    expect(startsHold({ button: 0, ctrlKey: false, isPrimary: false })).toBe(false);
    expect(SOURCE).not.toContain("onContextMenu");
  });
  test("the pointer may drift 10 px outside the button, no further", () => {
    const rect = { left: 100, right: 140, top: 50, bottom: 82 };
    expect(driftedOff(120, 60, rect)).toBe(false);
    expect(driftedOff(100 - HOLD_DRIFT_PX, 50 - HOLD_DRIFT_PX, rect)).toBe(false);
    expect(driftedOff(140 + HOLD_DRIFT_PX, 82 + HOLD_DRIFT_PX, rect)).toBe(false);
    expect(driftedOff(89, 60, rect)).toBe(true);
    expect(driftedOff(151, 60, rect)).toBe(true);
    expect(driftedOff(120, 39, rect)).toBe(true);
    expect(driftedOff(120, 93, rect)).toBe(true);
  });
});

describe("markup", () => {
  test("a real button, described by its Greek hint, with a quiet live region for the armed text", () => {
    const out = button();
    expect(out).toMatch(/<button[^>]*type="button"/);
    expect(out).toContain('data-phase="idle"');
    const id = out.match(/aria-describedby="([^"]+)"/)![1];
    expect(out).toContain(`<span id="${id}" class="sr-only">Κράτα πατημένο για διαγραφή</span>`);
    expect(out).toContain('<span class="sr-only" aria-live="polite"></span>');
    expect(out).not.toContain("Πάτησε ξανά"); // read only once armed
  });
  test("the deck's Space and Enter shortcuts leave it alone: it carries the hold marker the keyboard guard reads", () => {
    const tag = button().match(/<button[^>]*>/)![0];
    expect(tag).toContain('data-hold-key=""');
    // The focused button as the guard sees it: a selector matches only an attribute the rendered tag really has.
    const el = { tagName: "BUTTON", isContentEditable: false, closest: (selector: string) => (/^\[([\w-]+)\]$/.test(selector) && tag.includes(` ${selector.slice(1, -1)}=`) ? el : null) };
    expect(suppressPlaybackShortcut(el as unknown as EventTarget, "Space")).toBe(true);
    expect(suppressPlaybackShortcut(el as unknown as EventTarget, "Enter")).toBe(true);
    const plain = { ...el, closest: () => null };
    expect(suppressPlaybackShortcut(plain as unknown as EventTarget, "Space")).toBe(false); // an ordinary button: Space is the transport's
  });
  test("the button clips nothing: only the fill's own box does, so a caller's larger hit area stays whole", () => {
    const out = button({ className: "after:absolute after:-inset-1.5" });
    const tag = out.match(/<button[^>]*>/)![0];
    expect(tag).not.toContain("overflow-hidden");
    expect(out).toMatch(/<span aria-hidden="true" class="[^"]*overflow-hidden rounded-\[inherit\][^"]*"><span /);
  });
  test("the hint and the live region sit outside the button, so they are not part of its name", () => {
    const out = button();
    const inside = out.slice(out.indexOf("<button"), out.indexOf("</button>"));
    expect(inside).not.toContain("sr-only");
    expect(inside).toContain("Διαγραφή");
  });
  test("it looks like the Button it replaces: our variants and sizes", () => {
    expect(button()).toContain("h-8"); // sm
    expect(button({ size: "xs" })).toContain("h-6");
    expect(button({ size: "default" })).toContain("h-9");
    expect(button({ variant: "outline" })).toContain("surface-field");
    const icon = html(<HoldButton onConfirm={() => {}} hint="Κράτα πατημένο για διαγραφή του crate" armedText="Πάτησε ξανά για διαγραφή" size="icon-sm" aria-label="Διαγραφή: Peak time"><Trash2 /></HoldButton>);
    expect(icon).toContain('aria-label="Διαγραφή: Peak time"');
    expect(icon).toContain("size-8");
  });
  test("the fill rests empty and takes the tone's token; a destructive button fills in white", () => {
    const out = button();
    expect(out).toContain("scale-x-0");
    expect(out).toContain("bg-cm-rose/25");
    expect(out).not.toContain("data-fill");
    expect(button({ tone: "cyan" })).toContain("bg-cm-cyan/15");
    expect(button({ variant: "destructive" })).toContain("bg-white/25");
    expect(out).toContain("--cm-hold:1000ms");
    expect(button({ holdMs: 1500 })).toContain("--cm-hold:1500ms");
  });
  test("busy: a spinner, the fill full, marked busy and unavailable but still focusable", () => {
    const out = button({ busy: true });
    expect(out).toContain('aria-busy="true"');
    expect(out).toContain('aria-disabled="true"');
    expect(out).toContain('data-fill=""');
    expect(out).toContain("animate-spin");
    // A labelled button keeps its width: the spinner lies over the label, which stays in the layout unseen.
    expect(out).toMatch(/<svg[^>]*class="[^"]*absolute[^"]*"/);
    expect(out).toContain('<span class="invisible contents">');
    expect(button({ busy: true, size: "icon-sm" })).not.toContain("invisible");
    expect(out).not.toMatch(/<button[^>]* disabled=""/);
    expect(button({ disabled: true })).toMatch(/<button[^>]* disabled=""/);
  });
});

describe("motion", () => {
  test("the fill is one CSS transition over the hold time, eased back in 200 ms; reduced motion fades instead", () => {
    const out = button();
    expect(out).toContain("data-[fill]:[transition:scale_var(--cm-hold)_linear]");
    expect(out).toContain("[transition:scale_200ms_var(--ease-out)]");
    expect(out).toContain("motion-reduce:scale-x-100");
    expect(out).toContain("motion-reduce:data-[fill]:[transition:opacity_var(--cm-hold)_linear]");
  });
  test("no frame loop, no motion library, no injected style tag; nothing endless except the busy spinner", () => {
    expect(SOURCE).not.toMatch(/requestAnimationFrame|setInterval|from ["']motion|<style/);
    expect(button()).not.toContain("animate-");
  });
});

describe("the port", () => {
  test("the header names the licence where the licence script looks, and warns about gesture-bound actions", () => {
    expect(SOURCE.slice(0, 800)).toContain("Commons Clause");
    expect(SOURCE.slice(0, 800)).toContain("8252a56864a29d98e990b88e7c45bb0ddb81a124");
    expect(SOURCE.slice(0, 800)).toContain("retrieved 2026-11-30");
    expect(SOURCE.slice(0, 1200)).toContain("inside the user's gesture");
  });
  test("no English UI text and no literal colours come along from upstream", () => {
    const out = [button(), button({ busy: true }), button({ variant: "destructive" })].join("");
    expect(out).not.toMatch(/Hold to|Deleted|Press and hold|seconds to confirm/);
    expect(SOURCE.replace(/^\/\*\*[\s\S]*?\*\//, "")).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });
});
