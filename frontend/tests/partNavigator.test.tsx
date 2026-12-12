import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { PartNavigator } from "../src/pages/PhraseFinder";
import { suppressPlaybackShortcut } from "../src/lib/keyboardGuard";
import { sectionParts, type TrackStructure } from "../src/lib/trackStructure";

const structure: TrackStructure = {
  track_id: 17, version: 5, quality: 0.95, phrases: [16, 32, 48, 64], anchors: [16, 64],
  sections: [
    { start_s: 0, bass: false, beats: 32, level: 0.2 },
    { start_s: 16, bass: true, beats: 64, level: 1, role: "groove" },
    { start_s: 48, bass: false, beats: 32, level: 0.3 },
    { start_s: 64, bass: true, beats: 64, level: 1, role: "drop" },
  ],
};

test("the map opens on a drop, otherwise the first bass, and merely displaying a selection never loads audio", () => {
  for (const count of [4, 2]) {
    const data = { ...structure, sections: structure.sections.slice(0, count) };
    const duration = count === 4 ? 96 : 48;
    const html = renderToStaticMarkup(<PartNavigator structure={data} parts={sectionParts(data.sections)} duration={duration}
      onLoad={() => { throw new Error("unexpected deck load"); }} />);
    expect(html).toContain("data-part-navigator");
    expect(html).toContain(count === 4 ? "1:04 – 1:36 · 16 bars" : "0:16 – 0:48 · 16 bars");
    for (const deck of ["A", "B"]) expect(html).toContain(`${count === 4 ? "Drop · 1:04" : "Groove · 0:16"} · φόρτωση στο Deck ${deck}`);
  }
});

test("a focused navigator keeps Space and arrows off the deck without taking the cue pad keys", () => {
  const button = { tagName: "BUTTON", closest: (s: string) => s === "[data-part-navigator]" ? {} : null } as unknown as EventTarget;
  for (const key of ["Space", "ArrowRight", "ArrowLeft"]) expect(suppressPlaybackShortcut(button, key)).toBe(true);
  expect(suppressPlaybackShortcut(button, "Digit1")).toBe(false);
});
