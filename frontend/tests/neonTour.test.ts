// The page mark's own hover: every 20 s a pointer circles the logo for 7 s and moves away (the owner, 2026-12-09).
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { MARK_TOUR_EVERY_S, MARK_TOUR_S } from "../src/components/layout/PageMark";
import { tourPoint } from "../src/components/ui/NeonLogo";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const box: [number, number, number, number] = [200, 220, 300, 320];
const from = (p: { x: number; y: number }) => Math.hypot((p.x - box[0]) / box[2], (p.y - box[1]) / box[3]);

test("every 20 seconds, for 7 seconds", () => {
  expect(MARK_TOUR_EVERY_S).toBe(20);
  expect(MARK_TOUR_S).toBe(7);
  expect(read("../src/components/layout/PageMark.tsx")).toContain("tourEvery={MARK_TOUR_EVERY_S} tourSeconds={MARK_TOUR_S}");
});

test("the tour comes in, circles the logo lit, then moves away while its light fades", () => {
  const steps = Array.from({ length: 141 }, (_, i) => tourPoint(i / 140, box));
  // In from outside the middle, round it, then out further than it came in.
  expect(from(steps[0])).toBeGreaterThan(from(steps[30]) * 1.6);
  expect(from(steps[140])).toBeGreaterThan(from(steps[0]));
  // Round it: the angle about the centre sweeps more than a full turn while it is lit.
  let sweep = 0;
  for (let i = 1; i < steps.length; i++) {
    const a0 = Math.atan2(steps[i - 1].y - box[1], steps[i - 1].x - box[0]);
    const a1 = Math.atan2(steps[i].y - box[1], steps[i].x - box[0]);
    sweep += Math.atan2(Math.sin(a1 - a0), Math.cos(a1 - a0));
  }
  expect(Math.abs(sweep)).toBeGreaterThan(2 * Math.PI);
  // Lit in full while it circles, dimming as it leaves, dark at the end; past the end it stays dark.
  expect(steps[70].want).toBe(1);
  expect(steps[130].want).toBeLessThan(0.6);
  expect(steps[140].want).toBe(0);
  expect(tourPoint(1.5, box)).toEqual(tourPoint(1, box));
  // Each step moves only a little: the light travels, it never jumps.
  for (let i = 1; i < steps.length; i++) expect(Math.hypot(steps[i].x - steps[i - 1].x, steps[i].y - steps[i - 1].y)).toBeLessThan(40);
});

test("a timer waits between tours, never a frame loop, and nothing starts hidden, reduced or under the real pointer", () => {
  const neon = read("../src/components/ui/NeonLogo.tsx");
  expect(neon).toContain("window.setInterval(startTour, tourEvery * 1000)");
  expect(neon).toContain("window.clearInterval(tourTimer);");
  expect(neon).toContain("if (reduced() || !visible || document.hidden || lost || state.pointer.inside || !state.shape || state.tour || state.growing) return;");
  // The real pointer takes over from a tour under way.
  const hovering = neon.slice(neon.indexOf("if (hovering) {"), neon.indexOf("} else if (state.tour) {"));
  expect(hovering).toContain("state.tour = null;");
});
