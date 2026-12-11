import { expect, test } from "bun:test";
import {
  cratesSetsPixels, cratesShareFromPixels, DEFAULT_CRATES_SHARE, MIN_CRATES_SETS_PART, readCratesShare,
} from "../src/lib/cratesSetsSplit";

test("the default, drag, saved share on reopen and reset follow each panel height", () => {
  for (const [height, reopened] of [[612, 812], [812, 612]]) {
    const start = cratesSetsPixels(height, readCratesShare(null));
    expect(start.top).toBe(start.available / 2);
    const dragged = start.top + start.available / 10;
    const saved = String(cratesShareFromPixels(dragged, start.available));
    expect(saved).toBe("0.6");
    const opened = cratesSetsPixels(reopened, readCratesShare(saved));
    expect(opened.top).toBe(opened.available * 0.6);
    const reset = cratesSetsPixels(reopened, DEFAULT_CRATES_SHARE);
    expect(cratesShareFromPixels(reset.top, reset.available)).toBe(0.5);
    expect(reset.top).toBe(reset.available / 2);
  }
  const odd = cratesSetsPixels(613, DEFAULT_CRATES_SHARE);
  expect(cratesShareFromPixels(odd.top, odd.available)).toBe(0.5);
});

test("short panes respect a minimum and invalid preferences reset to half", () => {
  for (const stored of [null, "", "0", "1", "NaN", "Infinity", "-0.2"]) expect(readCratesShare(stored)).toBe(0.5);
  const cramped = cratesSetsPixels(150, 0.85);
  expect(cramped.top).toBe(MIN_CRATES_SETS_PART);
  expect(cramped.available - cramped.top).toBe(MIN_CRATES_SETS_PART);
  expect(cratesSetsPixels(400, 0.01).top).toBe(MIN_CRATES_SETS_PART);
  expect(cratesSetsPixels(400, 0.99).top).toBe(400 - 12 - MIN_CRATES_SETS_PART);
});
