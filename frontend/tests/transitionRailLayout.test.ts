import { describe, expect, test } from "bun:test";
import { formatSeconds, railLayout } from "../src/lib/transitions/railLayout";

const controls = { lengthWidth: 250, playWidth: 32, warningsNaturalWidth: 118, introWidth: 166 };
const place = (x0: number, x1: number, width = 1556) => railLayout({ width, x0, x1, ...controls });

describe("transition rail", () => {
  test("the mock-up's 16 bars in a 28-bar view leave both groups inside", () => {
    const width = 1556, x0 = width * 6 / 28, x1 = width * 22 / 28;
    const row = place(x0, x1, width);
    expect(row.playX).toBeCloseTo((x0 + x1) / 2);
    expect(row.lengthX).toBeCloseTo(x0 + 12);
    expect(row.introX + controls.introWidth).toBeCloseTo(x1 - 12);
    expect(row.warningsX).toBeCloseTo(row.playX + 16 + 8);
    expect(row.warningsWidth).toBeCloseTo(row.introX - row.warningsX - 8);
    expect(row.warningsWidth).toBeGreaterThan(controls.warningsNaturalWidth);
    expect(row.startGrip && row.endGrip).toBeTrue();
  });

  test("natural warning width decides whether the intro fits inside", () => {
    const width = 1556, x0 = 400, x1 = 900;
    const small = railLayout({ width, x0, x1, ...controls, warningsNaturalWidth: 32 });
    const large = railLayout({ width, x0, x1, ...controls, warningsNaturalWidth: 190 });
    expect(small.introX + controls.introWidth).toBe(x1 - 12);
    expect(small.warningsWidth).toBeGreaterThan(32);
    expect(large.introX).toBe(x1 + 12);
    // The warning wrapper ends at the earlier obstacle, even with room left before the intro.
    expect(large.warningsX + large.warningsWidth).toBe(x1 - 8);
  });

  test("a 300 px window sends length and intro outside", () => {
    const row = place(400, 700);
    expect(row.lengthX + controls.lengthWidth).toBe(400 - 12);
    expect(row.playX).toBe(550);
    expect(row.introX).toBe(700 + 12);
  });

  test.each([60, 120])("a %i px window keeps both grips outside the centred play button", span => {
    const x0 = 550, x1 = x0 + span;
    const row = place(x0, x1);
    expect(row.playX).toBe((x0 + x1) / 2);
    expect(row.startGrip).toBeTrue();
    expect(row.endGrip).toBeTrue();
    expect(row.lengthX + controls.lengthWidth).toBeLessThanOrEqual(x0 - 8);
    expect(row.warningsX).toBeGreaterThanOrEqual(x1 + 8);
    expect(row.introX).toBeGreaterThanOrEqual(row.warningsX + row.warningsWidth + 8);
  });

  test.each([39, 40, 46, 52])("no grip is painted under centred play at %i px", span => {
    const row = place(550, 550 + span);
    expect(row.playX).toBe(550 + span / 2);
    expect(row.startGrip).toBeFalse();
    expect(row.endGrip).toBeFalse();
  });

  test.each([[-300, -240], [900, 960], [-40, 20], [690, 750]])("panning the window to %i–%i keeps every group reachable", (x0, x1) => {
    const width = 728;
    const row = place(x0, x1, width);
    const playLeft = row.playX - controls.playWidth / 2;
    expect(row.lengthX).toBeGreaterThanOrEqual(8);
    expect(row.lengthX + controls.lengthWidth + 8).toBeLessThanOrEqual(playLeft);
    expect(row.warningsX).toBeGreaterThanOrEqual(playLeft + controls.playWidth + 8);
    expect(row.warningsWidth).toBeGreaterThanOrEqual(controls.warningsNaturalWidth);
    expect(row.warningsX + row.warningsWidth + 8).toBeLessThanOrEqual(row.introX);
    expect(row.introX + controls.introWidth).toBeLessThanOrEqual(width - 8);
  });

  test("the warnings can shrink while the fixed controls keep their space", () => {
    const row = railLayout({ width: 728, x0: -120, x1: -60, ...controls, warningsNaturalWidth: 600 });
    expect(row.warningsWidth).toBe(728 - 2 * 8 - 3 * 8 - controls.lengthWidth - controls.playWidth - controls.introWidth);
    expect(row.warningsX + row.warningsWidth + 8).toBe(row.introX);
  });

  test("a crowded left edge keeps the controls reachable when both grip zones cannot fit", () => {
    const row = place(240, 300, 728);
    expect(row.lengthX).toBe(8);
    expect(row.lengthX + controls.lengthWidth + 8).toBeLessThanOrEqual(row.playX - 16);
    expect(row.warningsX).toBeGreaterThanOrEqual(300 + 8);
    expect(row.warningsWidth).toBeGreaterThanOrEqual(controls.warningsNaturalWidth);
    expect(row.warningsX + row.warningsWidth + 8).toBeLessThanOrEqual(row.introX);
    expect(row.introX + controls.introWidth).toBeLessThanOrEqual(728 - 8);
    expect(row.endGrip).toBeFalse(); // The placed play button, rather than the window centre, decides.
  });

  test("seconds use the shown duration to one decimal in Greek", () => {
    expect(formatSeconds(16 * 240 / 180)).toBe("21,3 s");
    expect(formatSeconds(4)).toBe("4,0 s");
    expect(formatSeconds(0)).toBe("0,0 s");
  });
});
