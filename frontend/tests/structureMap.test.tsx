// The structure map names each part: in the app's tooltip on the detail's large map, in a native title on the list's small ones.
import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { StructureMap } from "../src/components/StructureMap";
import type { StructureSection } from "../src/lib/trackStructure";

const sections: StructureSection[] = [
  { start_s: 0, beats: 64, bass: false, level: 0.4 },
  { start_s: 27, beats: 512, bass: true, level: 1 },
  { start_s: 336, beats: 32, bass: false, level: 0.5 },
];

test("with `tips` every part carries the app tooltip's text and no native title", () => {
  const html = renderToStaticMarkup(<StructureMap sections={sections} duration={360} tips />);
  expect(html.match(/data-tip="/g)).toHaveLength(3);
  expect(html).not.toContain("title=");
  expect(html).toMatch(/data-tip="[^"]+ · 0:27 · 128 bars"/);
});

test("without it the parts keep the native title, as in the list's rows", () => {
  const html = renderToStaticMarkup(<StructureMap sections={sections} duration={360} />);
  expect(html.match(/title="/g)).toHaveLength(3);
  expect(html).not.toContain("data-tip");
  expect(html).toMatch(/title="[^"]+ · 5:36 · 8 bars"/);
});
