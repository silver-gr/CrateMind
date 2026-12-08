import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { CountText } from "../src/components/ui/CountText";
import { translateJobMessage } from "../src/lib/labels";

const html = (text: string) => renderToStaticMarkup(<CountText text={text} />);
const marked = (text: string, colour: string) =>
  [...html(text).matchAll(new RegExp(`<b class="[^"]*text-cm-${colour}">([^<]*)</b>`, "g"))].map(m => m[1]);

test("a scan's end line: every count cyan, a failure or missing count amber unless it is 0", () => {
  const text = translateJobMessage(
    "added 12, updated 0, unchanged 3, missing 2, analyzed 12, analysis failed 1, beatgrids 12, structures 12, loudness 12, fingerprints 12");
  expect(marked(text, "cyan")).toEqual(["12", "0", "3", "12", "12", "12", "12", "12"]);
  expect(marked(text, "amber")).toEqual(["2", "1"]);
  expect(marked(translateJobMessage("analyzed 4, failed 0"), "amber")).toEqual([]);
});

test("a number inside a word and a warning after the counts stay plain", () => {
  expect(marked("Εξαγωγή M3U8: 5", "cyan")).toEqual(["5"]);
  const warned = translateJobMessage("added 1, updated 0, unchanged 0, missing 0; Music 2024: missing-file detection skipped (disconnected)");
  expect(html(warned)).toContain("; Music 2024: δεν ελέγχθηκε");
  expect(marked(warned, "cyan")).toEqual(["1", "0", "0", "0"]);
});

test("every job's end toast colours its counts, not only the djay import's", () => {
  const run = readFileSync(new URL("../src/lib/jobRun.ts", import.meta.url), "utf8");
  expect(run).toContain("job.message ? createElement(CountText, { text }) : text");
});
