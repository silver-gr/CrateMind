import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { fallbackKey, keySourceText, resolveKey, uncertainKey, type KeySources } from "../src/lib/camelot";

// The same file backend/tests/test_key_twin.py feeds services/musical_key.py (resolve_key) and the SQL key.
const VECTORS_PATH = fileURLToPath(new URL("../../backend/tests/fixtures/twins/key_vectors.json", import.meta.url));
if (!existsSync(VECTORS_PATH)) {
  throw new Error(`UNKNOWN: the shared vectors file is missing (${VECTORS_PATH}); the twin cannot be compared`);
}
type Vector = { track: KeySources; key: string | null; uncertain: boolean; key_weight: number };
const VECTORS: Vector[] = JSON.parse(readFileSync(VECTORS_PATH, "utf8")).vectors;

describe("the shown key, against the backend's vectors", () => {
  test("there are vectors", () => expect(VECTORS.length).toBeGreaterThanOrEqual(500));
  for (const vector of VECTORS) {
    test(JSON.stringify(vector.track), () => {
      const t = vector.track;
      expect(resolveKey(t).key).toBe(vector.key);
      // What every caller does: the tag, else fallbackKey.
      expect(t.key_text?.trim() || fallbackKey(t)).toBe(vector.key);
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
});
