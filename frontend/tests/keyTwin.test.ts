import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { fallbackKey, formatKey, keyColor, keyFromAnalysis, keySourceText, resolveKey, shownKey, toCamelot, uncertainKey, writtenKey, type KeySource, type KeySources } from "../src/lib/camelot";
import { canonicalCamelot } from "../src/lib/keyWheelSource";

// The same file backend/tests/test_key_twin.py feeds services/musical_key.py (resolve_key) and the SQL key.
const VECTORS_PATH = fileURLToPath(new URL("../../backend/tests/fixtures/twins/key_vectors.json", import.meta.url));
if (!existsSync(VECTORS_PATH)) {
  throw new Error(`UNKNOWN: the shared vectors file is missing (${VECTORS_PATH}); the twin cannot be compared`);
}
type Vector = { track: KeySources; key: string | null; uncertain: boolean; key_weight: number; agree: KeySource[] };
const VECTORS: Vector[] = JSON.parse(readFileSync(VECTORS_PATH, "utf8")).vectors;

describe("the shown key, against the backend's vectors", () => {
  test("there are vectors", () => expect(VECTORS.length).toBeGreaterThanOrEqual(500));
  for (const vector of VECTORS) {
    test(JSON.stringify(vector.track), () => {
      const t = vector.track;
      expect(resolveKey(t).key).toBe(vector.key);
      // The sources whose key is shown, and the source (the CSV's «Πηγή key» writes the backend's).
      expect(resolveKey(t).agree).toEqual(vector.agree);
      expect(resolveKey(t).source).toBe(vector.agree[0] ?? null);
      // What every caller does: shownKey (or resolveKey itself).
      expect(shownKey(t)).toBe(vector.key);
      // Without a hand key, that is what every caller did before 2026-12-06 ("the tag, else fallbackKey"), text and colour.
      if (!t.key_manual?.trim()) {
        expect(t.key_text?.trim() || fallbackKey(t)).toBe(vector.key);
        expect(formatKey(shownKey(t))).toBe(formatKey(t.key_text, fallbackKey(t)));
        expect(keyColor(shownKey(t))).toBe(keyColor(t.key_text, fallbackKey(t)));
        expect(keyFromAnalysis(t)).toBe(!t.key_text?.trim() && !!fallbackKey(t));
        expect(writtenKey(t)).toBe(t.key_text?.trim() || null);
        const old = toCamelot(t.key_text?.trim().replace(/^~/, "")) ?? toCamelot(fallbackKey(t)?.trim().replace(/^~/, ""));
        expect(canonicalCamelot(t)).toBe(old ? `${old.n}${old.side}` : null);
      } else {
        expect(resolveKey(t).source).toBe("manual");
        expect(writtenKey(t)).toBe(vector.key);
        expect(keyFromAnalysis(t)).toBe(false);
        expect(canonicalCamelot(t)).toBe(vector.key);
      }
      expect(uncertainKey(t)).toBe(vector.uncertain);
      expect(keySourceText(t) === undefined).toBe(vector.key === null);
    });
  }
});

describe("where the key comes from, in Greek", () => {
  const sure = { key_analyzed_confidence: 0.82, key_analyzed_method: "cqt-octave-trained-v2" };
  test("agreement names the analyses that agree", () => {
    expect(keySourceText({ key_analyzed: "A minor", key_djay: "Am", key_traktor: "8A", ...sure })).toBe("Συμφωνούν CrateMind, djay και Traktor");
    expect(keySourceText({ key_analyzed: "C major", key_djay: "E minor", key_traktor: "Em", ...sure })).toBe("Συμφωνούν djay και Traktor");
  });
  test("disagreement says whose key is shown", () => {
    expect(keySourceText({ key_analyzed: "C major", key_djay: "E minor", key_traktor: "A minor" }))
      .toBe("Δεν συμφωνούν CrateMind, djay και Traktor· δείχνει το key του Traktor");
    expect(keySourceText({ key_analyzed: "C major", key_djay: "E minor", ...sure }))
      .toBe("Δεν συμφωνούν CrateMind και djay· δείχνει το key του CrateMind (82% εμπιστοσύνη)");
  });
  test("one source alone", () => {
    expect(keySourceText({ key_traktor: "E minor" })).toBe("Key από την ανάλυση του Traktor");
    expect(keySourceText({ key_djay: "E minor" })).toBe("Key από την ανάλυση του djay");
    expect(keySourceText({ key_analyzed: "E minor", ...sure })).toBe("Ανάλυση ήχου · 82% εμπιστοσύνη");
    expect(keySourceText({ key_text: "Am", key_traktor: "E minor" })).toBe("Key από tag αρχείου");
  });
  test("KeyNet is named like the apps, and only next to CrateMind's own key", () => {
    expect(keySourceText({ key_analyzed: "A minor", key_keynet: "Am" })).toBe("Συμφωνούν CrateMind και KeyNet");
    expect(keySourceText({ key_analyzed: "A minor", key_keynet: "E minor" }))
      .toBe("Δεν συμφωνούν CrateMind και KeyNet· δείχνει το key του KeyNet");
    expect(keySourceText({ key_analyzed: "C major", key_djay: "Gb major", key_traktor: "A minor", key_keynet: "E minor" }))
      .toBe("Δεν συμφωνούν CrateMind, djay, Traktor και KeyNet· δείχνει το key του Traktor");
    expect(keySourceText({ key_analyzed: "A minor", key_djay: "E minor", key_traktor: "Em", key_keynet: "8A" }))
      .toBe("Συμφωνούν CrateMind και KeyNet");
    expect(keySourceText({ key_djay: "E minor", key_keynet: "A minor" })).toBe("Key από την ανάλυση του djay");
    expect(resolveKey({ key_keynet: "A minor" })).toEqual({ key: null, source: null, uncertain: false, agree: [] });
  });
  test("a key picked by hand says so, whatever else the track holds", () => {
    expect(keySourceText({ key_manual: "5A" })).toBe("Key με το χέρι");
    expect(keySourceText({ key_manual: "5A", key_text: "Am", key_analyzed: "A minor", key_djay: "Am", key_traktor: "8A", ...sure })).toBe("Key με το χέρι");
    expect(resolveKey({ key_manual: " 5A ", key_text: "Am" })).toEqual({ key: "5A", source: "manual", uncertain: false, agree: ["manual"] });
  });
});

describe("one place reads a track's key", () => {
  const SRC = fileURLToPath(new URL("../src", import.meta.url));
  const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? files(join(dir, entry.name)) : /\.tsx?$/.test(entry.name) ? [join(dir, entry.name)] : []);
  test("no view reads the file's key tag itself: a key picked by hand would be missed", () => {
    const all = files(SRC);
    expect(all.length).toBeGreaterThan(300);
    const readers = all.filter(file => /\.key_text\b/.test(readFileSync(file, "utf8"))).map(file => file.slice(SRC.length + 1));
    expect(readers).toEqual(["lib/camelot.ts"]);
  });
});
