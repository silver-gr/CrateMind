import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { translateRecommendationReason } from "../src/lib/labels";

// Every reason the recommender gives in backend/tests/fixtures/recommender_stage3_golden.json, which
// backend/tests/test_recommender_stage3_golden.py pins to the scorer's real output. A reason the Greek
// does not know passes through in English, so a new or reworded reason in that output fails here.
// It covers the reasons those three libraries produce, not every reason the scorer can write.
const GOLDEN_PATH = fileURLToPath(new URL("../../backend/tests/fixtures/recommender_stage3_golden.json", import.meta.url));
if (!existsSync(GOLDEN_PATH)) {
  throw new Error(`UNKNOWN: the recommender's golden file is missing (${GOLDEN_PATH}); its reasons cannot be checked`);
}
type Row = [number, number, number, string[]];
const golden: Record<string, Record<string, Row[]>> = JSON.parse(readFileSync(GOLDEN_PATH, "utf8"));
const reasons = [...new Set(Object.values(golden).flatMap(lib => Object.values(lib).flatMap(rows => rows.flatMap(row => row[3]))))].sort();
const ENGLISH = /\b(between|close|near|reachable|far|off|path|adjacent|match|relative|clash|uncertain|noted|worked|into|style|half|double|texture|both|one|darkness|step|breather|role|bridge|candidate|played|recently|weirdness|energy|band|target|max)\b/i;

describe("every reason in the recommender's golden output reads in Greek", () => {
  test("the golden output has reasons", () => expect(reasons.length).toBeGreaterThanOrEqual(30));
  for (const reason of reasons) {
    test(reason, () => {
      const greek = translateRecommendationReason(reason);
      expect(greek).toMatch(/[Ͱ-Ͽ]/);
      expect(greek).not.toMatch(ENGLISH);
    });
  }
});
