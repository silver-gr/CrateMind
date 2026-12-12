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

test("the selected track uses the measured strip in section colours with one keyboard stop and silent columns intact", () => {
  const html = renderToStaticMarkup(<StructureMap sections={sections} duration={360} tips
    levels={new Uint8Array([75, 0, 150, 100, 50, 100, 100, 50])}
    phrases={[27, 55]} anchors={[27]} selection={{ index: 1, onSelect: () => {} }} />);
  expect(html).toContain('role="radiogroup"');
  expect(html.match(/role="radio"/g)).toHaveLength(3);
  expect(html.match(/tabindex="0"/g)).toHaveLength(1);
  expect(html.match(/aria-checked="true"/g)).toHaveLength(1);
  expect(html).toMatch(/aria-label="Κύριο μέρος · 0:27 · 128 bars" aria-checked="true" tabindex="0"/);
  const columns = html.match(/<rect [^>]+>/g)!;
  expect(columns).toHaveLength(8);
  expect(columns[0]).toContain('height="50" fill="var(--cm-part-edge)"');
  expect(columns[1]).toContain('height="0"');
  expect(columns[2]).toContain('height="100" fill="var(--cm-part-groove)"');
  expect(columns[7]).toContain("var(--cm-part-edge)");
});

test("no waveform and silent strips keep the measured level map and the same part times", () => {
  for (const levels of [undefined, new Uint8Array(), new Uint8Array(120)]) {
    const html = renderToStaticMarkup(<StructureMap sections={sections} duration={360} tips levels={levels} />);
    expect(html).not.toContain("data-part-wave");
    expect(html).not.toContain("NaN");
    expect(html).toContain("Κλείσιμο · 5:36 · 8 bars");
    expect(html).not.toContain("<button");
  }
});
