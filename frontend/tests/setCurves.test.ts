import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { secondCurve, setCurveCopy } from "../src/lib/setCurves";
import type { SetAnalysis } from "../src/lib/types";

const analysis = {
  energy_curve: [4, 6], darkness_curve: [3, null], valence_curve: [7, null],
} as unknown as SetAnalysis;

test("the DJ's curves card is energy with darkness under it, as before", () => {
  expect(setCurveCopy("dj")).toEqual({ heading: "Καμπύλη ενέργειας", second: { label: "Σκοτεινότητα", field: "darkness_curve" } });
  expect(secondCurve(analysis, "dj")).toEqual([3, null]);
});

test("therapy's card is arousal with valence under it: it never rates darkness", () => {
  expect(setCurveCopy("therapy")).toEqual({ heading: "Καμπύλη διέγερσης", second: { label: "Σθένος", field: "valence_curve" } });
  expect(secondCurve(analysis, "therapy")).toEqual([7, null]);
  // An older backend sends no valence line: the card says «Χωρίς δεδομένα», it does not fail.
  expect(secondCurve({ ...analysis, valence_curve: undefined }, "therapy")).toEqual([]);
});

test("Set Builder takes the card's words and its second line from here", () => {
  const page = readFileSync(new URL("../src/components/SetInfoCards.tsx", import.meta.url), "utf8");
  expect(page).toContain("<SectionHeader>{setCurveCopy(libraryProfile).heading}</SectionHeader>");
  expect(page).toContain("<Curve label={setCurveCopy(libraryProfile).second.label} values={secondCurve(analysis, libraryProfile)} min={0} max={10}");
  expect(page).not.toContain('<Curve label="Σκοτεινότητα" values={analysis.darkness_curve} min={0}');
});

test("the transition editor carries no preview label", () => {
  const editor = readFileSync(new URL("../src/components/transitions/TransitionEditorDialog.tsx", import.meta.url), "utf8");
  expect(editor).not.toMatch(/\bBeta\b/i);
});

test("the VST3 slots still say they are experimental", () => {
  const section = readFileSync(new URL("../src/components/MasterHostSection.tsx", import.meta.url), "utf8");
  expect(section).toContain("(πειραματικό)");
});
