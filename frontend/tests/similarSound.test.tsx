import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import SimilarSoundPanel from "../src/components/SimilarSoundPanel";
import {
  ALIKE_PERCENTILE, closenessText, emptySimilarText, similarReasons, type SimilarSoundResult,
} from "../src/lib/similarSound";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("a row names the parts of the sound the two tracks share, from the backend's share", () => {
  const python = read("../../backend/app/services/sound_similarity.py");
  expect(Number(/^ALIKE_PERCENTILE = ([\d.]+)/m.exec(python)?.[1])).toBe(ALIKE_PERCENTILE);
  expect(similarReasons({ timbre: 95, groove: 92 })).toEqual(["παρόμοιο ηχόχρωμα", "παρόμοιο groove"]);
  expect(similarReasons({ timbre: 89.9, groove: 90 })).toEqual(["παρόμοιο groove"]);
  expect(similarReasons({ timbre: 99, groove: null })).toEqual(["παρόμοιο ηχόχρωμα"]);
});

test("the closeness never rounds up and never claims the whole library", () => {
  expect(closenessText(97.96)).toBe("Πιο κοντά από το 97% της συλλογής");
  expect(closenessText(100)).toBe("Πιο κοντά από το 99% της συλλογής");
  expect(closenessText(-1)).toBe("Πιο κοντά από το 0% της συλλογής");
});

test("an empty answer says why, in Greek", () => {
  const base: SimilarSoundResult = { track_id: 1, measured: false, library_measured: 0, items: [] };
  expect(emptySimilarText(base)?.title).toBe("Δεν έχει μετρηθεί ακόμη ο ήχος");
  expect(emptySimilarText({ ...base, library_measured: 40 })?.title).toBe("Ο ήχος αυτού του track δεν έχει μετρηθεί");
  expect(emptySimilarText({ ...base, measured: true, library_measured: 40 })?.title).toBe("Κανένα άλλο track");
  expect(emptySimilarText({ ...base, measured: true, library_measured: 40, items: [{
    track_id: 2, similarity: 0.9, percentile: 99, timbre: 99, groove: 80 }] })).toBeNull();
  for (const text of [emptySimilarText(base), emptySimilarText({ ...base, library_measured: 40 })]) {
    expect(text?.body).toContain("«BPM + Key · μόνο νέα»");
  }
});

test("the panel asks for a track before it has one", () => {
  const html = renderToStaticMarkup(<SimilarSoundPanel seed={null} onOpen={() => {}} onDeck={() => {}} onPlay={() => {}} />);
  expect(html).toContain("Διάλεξε track");
});

test("the track card and the Library carry the «Παρόμοιος ήχος» drawer in both profiles", () => {
  const editor = read("../src/components/ProfileEditor.tsx");
  const block = editor.slice(editor.indexOf("<div data-track-actions"), editor.indexOf('<div className="mt-3 space-y-2.5 border-t border-cm-border pt-3">'));
  const order = ["{playButton}", 'aria-label="Προτάσεις για το επόμενο track"', "{soundButton || <span />}", '{deckButton("A")}'].map(part => block.indexOf(part));
  expect(order.every(at => at >= 0)).toBe(true);
  expect([...order].sort((x, y) => x - y)).toEqual(order);
  expect(editor).toContain('{playButton}{soundButton}{deckButton("A")}{deckButton("B")}');  // therapy's row
  expect(editor).toContain("aria-expanded={similarSound.open} aria-controls={similarSound.controls} onClick={similarSound.onToggle}");
  const library = read("../src/pages/Library.tsx");
  expect(library).toContain('similarSound={{ open: drawer === "sound", controls: "library-sound-drawer"');
  // The drawer stands outside the DJ-only block: therapy has it too.
  const djBlock = library.slice(library.indexOf("{isDj && (\n        <>\n          <LibraryDrawer"));
  expect(djBlock.indexOf('id="library-sound-drawer"')).toBeGreaterThan(djBlock.indexOf("</>\n      )}"));
});

test("the recommender's sound reasons read in Greek", async () => {
  const { translateRecommendationReason } = await import("../src/lib/labels");
  const python = read("../../backend/app/services/recommender.py");
  const reasons = [...python.matchAll(/reasons\.append\("([+-] (?:similar|different) sound)"\)/g)].map(m => m[1]);
  expect(reasons).toEqual(["+ similar sound", "- different sound"]);
  expect(reasons.map(translateRecommendationReason)).toEqual(["+ παρόμοιος ήχος", "- διαφορετικός ήχος"]);
});
