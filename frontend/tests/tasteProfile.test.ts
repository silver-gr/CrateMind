import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  BAND_SCALES, BAND_VALUES, FLOOR_RISK_VALUES, OLD_ROLE_VALUES, ROLE_VALUES, VOICE_VALUES,
  RISK_WEIRDNESS_MIN, bandCount, bandOf, bandQuery, bandRange, bandValue, floorRisk, floorRiskFromWeirdness, type BandScale,
} from "../src/lib/tasteProfile";
import { STATUS_VALUES } from "../src/lib/types";
import { parseQueryChips } from "../src/lib/queryChips";

// The same file backend/tests/test_taste_profile.py feeds its side.
const VECTORS_PATH = fileURLToPath(new URL("../../backend/tests/taste_profile_vectors.json", import.meta.url));
if (!existsSync(VECTORS_PATH)) {
  throw new Error(`UNKNOWN: the shared vectors file is missing (${VECTORS_PATH}); the twin cannot be compared`);
}
const VECTORS = JSON.parse(readFileSync(VECTORS_PATH, "utf8"));

describe("taste bands, against the backend's vectors", () => {
  test("the vectors cover every scale", () => {
    expect(Object.keys(VECTORS.bands).sort()).toEqual([...BAND_SCALES].sort());
  });

  for (const scale of BAND_SCALES) {
    const { values, read } = VECTORS.bands[scale] as { values: number[]; read: Record<string, number | null> };

    test(`${scale}: a stored value reads in its band`, () => {
      expect(Object.keys(read).length).toBe(12);
      for (const [key, band] of Object.entries(read)) {
        expect([key, bandOf(scale, key === "null" ? null : Number(key))]).toEqual([key, band]);
      }
      expect(bandOf(scale, undefined)).toBeNull();
      expect(bandOf(scale, Number.NaN)).toBeNull();
    });

    test(`${scale}: a press stores the band's value`, () => {
      expect([...BAND_VALUES[scale]]).toEqual(values);
      expect(bandCount(scale)).toBe(values.length);
      values.forEach((value, i) => {
        expect(bandValue(scale, i + 1)).toBe(value);
        expect(bandOf(scale, value)).toBe(i + 1);
      });
      expect(() => bandValue(scale, 0)).toThrow();
      expect(() => bandValue(scale, values.length + 1)).toThrow();
    });

    test(`${scale}: every stored value from 0 to 10 lies in exactly one band's range`, () => {
      const seen: number[] = [];
      for (let band = 1; band <= bandCount(scale); band++) {
        const [lo, hi] = bandRange(scale, band);
        for (let value = lo; value <= hi; value++) {
          expect(bandOf(scale, value)).toBe(band);
          seen.push(value);
        }
      }
      expect(seen).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    });
  }

  test("values outside the scale read in the end bands", () => {
    expect(bandOf("energy", -3)).toBe(1);
    expect(bandOf("energy", 14)).toBe(5);
    expect(bandOf("melody", 14)).toBe(3);
  });

  test("a band's search term starts at 0 for the lowest band", () => {
    expect(bandQuery("energy", 1)).toBe("energy:0-2");
    expect(bandQuery("darkness", 5)).toBe("darkness:9-10");
    expect(bandQuery("melody" as BandScale, 2)).toBe("melody:4-6");
  });
});

describe("the profile's word lists, against the backend's", () => {
  test("status, roles, old roles, voice and floor risk are the server's lists", () => {
    expect([...STATUS_VALUES]).toEqual(VECTORS.statuses);
    expect([...ROLE_VALUES]).toEqual(VECTORS.roles);
    expect([...OLD_ROLE_VALUES]).toEqual(VECTORS.old_roles);
    expect([...VOICE_VALUES]).toEqual(VECTORS.voices);
    expect([...FLOOR_RISK_VALUES]).toEqual(VECTORS.floor_risk_values);
  });
});

describe("«Ρίσκο για το floor», against the backend's vectors", () => {
  test("the switch wins once set; before that an old weirdness counts", () => {
    expect(RISK_WEIRDNESS_MIN).toBe(VECTORS.risk_weirdness_min);
    expect(VECTORS.floor_risk.length).toBeGreaterThanOrEqual(7);
    for (const row of VECTORS.floor_risk) expect([row, floorRisk(row)]).toEqual([row, row.risky]);
    expect(floorRisk(null)).toBe(false);
    expect(floorRisk({})).toBe(false);
  });

  test("the inherited mark shows only while the switch was never set", () => {
    expect(floorRiskFromWeirdness({ crowd_risk: null, weirdness: 7 })).toBe(true);
    expect(floorRiskFromWeirdness({ crowd_risk: "high", weirdness: 8 })).toBe(true);
    expect(floorRiskFromWeirdness({ crowd_risk: "risky", weirdness: 9 })).toBe(false);
    expect(floorRiskFromWeirdness({ crowd_risk: "ok", weirdness: 9 })).toBe(false);
    expect(floorRiskFromWeirdness({ crowd_risk: null, weirdness: 6 })).toBe(false);
    expect(floorRiskFromWeirdness(undefined)).toBe(false);
  });

  test("the search token has a Greek chip, negated too", () => {
    expect(parseQueryChips("risky").map(c => c.label)).toEqual(["ρίσκο για το floor"]);
    expect(parseQueryChips("-risky").map(c => c.label)).toEqual(["όχι ρίσκο για το floor"]);
  });
});
