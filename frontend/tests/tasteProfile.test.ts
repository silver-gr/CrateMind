import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import * as taste from "../src/lib/tasteProfile";
import { valueLabel, fieldLabel } from "../src/lib/labels";
import {
  BANDS, FLOOR_RISK_MEANING, GROUP_LABEL, OLD_ROLE_LABEL, ROLE_LABEL, ROLE_MEANING, SCALE_MEANING, STATUS_MEANING,
  VOICE_LABEL, VOICE_MEANING, bandCaption, bandName, floorRiskInheritedText, roleParts, voiceChip,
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

describe("the taste profile's words", () => {
  test("every band has a name and a meaning: five, five and three", () => {
    expect(BAND_SCALES.map(scale => BANDS[scale].length)).toEqual([5, 5, 3]);
    for (const scale of BAND_SCALES) {
      expect(BANDS[scale].length).toBe(bandCount(scale));
      expect(SCALE_MEANING[scale].trim()).not.toBe("");
      const names = BANDS[scale].map(band => band.name);
      expect(new Set(names).size).toBe(names.length);
      for (const band of BANDS[scale]) {
        expect(band.name.trim()).not.toBe("");
        expect(band.meaning.trim().length).toBeGreaterThan(10);
      }
    }
    expect(BANDS.energy.map(b => b.name)).toEqual(["ηρεμία", "ζέσταμα", "ροή", "ώθηση", "αιχμή"]);
    expect(BANDS.darkness.map(b => b.name)).toEqual(["καθόλου", "λίγο", "αρκετό", "πολύ", "βαθύ σκοτάδι"]);
    expect(BANDS.melody.map(b => b.name)).toEqual(["υφή", "μοτίβα", "μελωδικό"]);
  });

  test("every status, role and voice value has its words", () => {
    for (const status of STATUS_VALUES) expect(STATUS_MEANING[status].trim()).not.toBe("");
    expect(Object.keys(STATUS_MEANING).sort()).toEqual([...STATUS_VALUES].sort());
    expect(Object.keys(ROLE_LABEL)).toEqual([...ROLE_VALUES]);
    expect(Object.keys(ROLE_MEANING)).toEqual([...ROLE_VALUES]);
    expect(Object.keys(OLD_ROLE_LABEL)).toEqual([...OLD_ROLE_VALUES]);
    expect(Object.keys(VOICE_LABEL)).toEqual([...VOICE_VALUES]);
    expect(Object.keys(VOICE_MEANING)).toEqual([...VOICE_VALUES]);
    expect(ROLE_LABEL).toEqual({ opener: "άνοιγμα", bridge: "γέφυρα", reset: "ανάσα", closer: "κλείσιμο" });
    expect(Object.values(GROUP_LABEL)).toEqual(["Γρήγορη βαθμολογία", "Ρόλος και υποείδος", "Προαιρετικά", "Μετρημένα"]);
  });

  test("no line of copy shows an internal key", () => {
    const texts: string[] = [];
    const collect = (value: unknown) => {
      if (typeof value === "string") texts.push(value);
      else if (Array.isArray(value)) value.forEach(collect);
      else if (value && typeof value === "object") Object.values(value).forEach(collect);
    };
    for (const [name, value] of Object.entries(taste)) {
      if (/(_VALUES|^BAND_SCALES)$/.test(name) || typeof value === "function") continue; // the stored words themselves
      collect(value);
    }
    texts.push(floorRiskInheritedText(8), bandCaption("energy", 7), bandCaption("melody", null), FLOOR_RISK_MEANING);
    expect(texts.length).toBeGreaterThan(50);
    for (const text of texts) {
      expect(text).not.toMatch(/\b(opener|weapon|closer|bridge|reset|set_role|crowd_risk|vocal_density|risky|undefined|null)\b/);
    }
  });

  test("a value reads as its band's name; an older value that is not the band's own is shown beside it", () => {
    expect(bandName("energy", 7)).toBe("ώθηση");
    expect(bandName("energy", 0)).toBe("ηρεμία");
    expect(bandName("melody", 5)).toBe("μοτίβα");
    expect(bandName("darkness", null)).toBeNull();
    expect(bandName("darkness", undefined)).toBeNull();
    expect(bandCaption("energy", null)).toBe("—");
    expect(bandCaption("energy", undefined)).toBe("—");
    expect(bandCaption("energy", 8)).toBe("ώθηση");
    expect(bandCaption("energy", 7)).toBe("ώθηση · αποθηκευμένη τιμή 7");
    expect(bandCaption("darkness", 0)).toBe("καθόλου · αποθηκευμένη τιμή 0");
    expect(bandCaption("melody", 8)).toBe("μελωδικό");
    expect(bandCaption("melody", 10)).toBe("μελωδικό · αποθηκευμένη τιμή 10");
  });

  test("a stored role list splits as the backend splits it; the voice chip shows only a voice", () => {
    expect(roleParts(null)).toEqual([]);
    expect(roleParts("")).toEqual([]);
    expect(roleParts(" bridge , opener,")).toEqual(["bridge", "opener"]);
    expect(voiceChip("vocal")).toBe("φωνητικό");
    expect(voiceChip("samples")).toBe("ομιλία");
    for (const voice of ["none", "", null, undefined, "dense"]) expect(voiceChip(voice)).toBeNull();
    expect(floorRiskInheritedText(8)).toBe("Μετρά ως ρίσκο από την παλιά «Ιδιορρυθμία» (8), μέχρι να διαλέξεις.");
  });

  test("labels.ts reads the role words from here: «reset» is «ανάσα»", () => {
    expect(valueLabel("reset")).toBe("ανάσα");
    expect(valueLabel("opener")).toBe("άνοιγμα");
    expect(["bridge", "closer", "peak", "builder", "afterhours"].map(v => valueLabel(v))).toEqual(["γέφυρα", "κλείσιμο", "κορύφωση", "χτίσιμο", "afterhours"]);
    expect(valueLabel("safe_blend")).toBe("ασφαλές blend");
    expect(valueLabel("dramatic_cut")).toBe("δραματικό cut");
    expect(["vocal", "crowd", "transition", "substyle"].map(f => fieldLabel(f, "dj"))).toEqual(["φωνή", "ρίσκο για το floor", "ρόλος μετάβασης", "υποείδος"]);
  });
});
