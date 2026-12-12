// The Library «Φίλτρα» tab's DJ sections: every press rewrites the text query, and the panel reads its state back from it.
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { FacetFilterView } from "../src/components/FacetFilterPanel";
import { OwnTooltips } from "../src/components/ui/tooltip";
import {
  bandsFromQuery, clearTasteTokens, cycleKey, fieldValues, hasTasteTokens, keyMarks, keysMatchingAll, riskyActive, setBands,
  toggleBand, toggleRisky, toggleValue,
} from "../src/lib/tasteFilters";

const STATUS = ["approved", "weapon", "testing", "needs_review", "avoid", "retired"];

describe("values of one field", () => {
  test("a press adds a value, a second takes it away; several make an OR run at the query's end", () => {
    let q = toggleValue("psy bpm:140-150", "role", "opener", ["opener", "bridge", "reset", "closer"]);
    expect(q).toBe("psy bpm:140-150 role:opener");
    q = toggleValue(q, "role", "closer", ["opener", "bridge", "reset", "closer"]);
    expect(q).toBe("psy bpm:140-150 role:opener OR role:closer");
    expect(fieldValues(q, "role")).toEqual(["opener", "closer"]);
    q = toggleValue(q, "role", "opener", ["opener", "bridge", "reset", "closer"]);
    expect(q).toBe("psy bpm:140-150 role:closer");
    expect(toggleValue(q, "role", "closer", [])).toBe("psy bpm:140-150");
  });

  test("the status is one token with a list, and a typed list is read value by value", () => {
    let q = toggleValue("", "status", "weapon", STATUS, true);
    q = toggleValue(q, "status", "approved", STATUS, true);
    expect(q).toBe("status:approved,weapon");
    expect(fieldValues(q, "status", true)).toEqual(["approved", "weapon"]);
    expect(toggleValue(q, "status", "weapon", STATUS, true)).toBe("status:approved");
  });

  test("every other token stays as typed, negated ones included", () => {
    const q = toggleValue('artist:"Dark Whisper" -role:opener  "two words"', "role", "bridge", ["opener", "bridge"]);
    expect(q).toBe('artist:"Dark Whisper" -role:opener "two words" role:bridge');
  });

  test("a token an OR joins to another field is someone else's: never read, never rewritten", () => {
    const deck = "bpm:140-150 key:8A,9A OR melody:0-3";
    expect(bandsFromQuery(deck, "melody")).toEqual([]);
    expect(keyMarks(deck)).toEqual({});
    expect(toggleBand(deck, "melody", 3)).toBe("bpm:140-150 key:8A,9A OR melody:0-3 melody:7-10");
    expect(cycleKey(deck, "1A")).toBe("bpm:140-150 key:8A,9A OR melody:0-3 key:1A");
    expect(hasTasteTokens(deck)).toBe(false);
  });
});

describe("bands", () => {
  test("neighbouring bands are one range, a gap makes an OR run, and the lowest band starts at 0", () => {
    expect(setBands("", "energy", [1])).toBe("energy:0-2");
    expect(setBands("", "energy", [3, 4])).toBe("energy:5-8");
    expect(setBands("", "energy", [5, 1, 2])).toBe("energy:0-4 OR energy:9-10");
    expect(setBands("x", "melody", [1, 3])).toBe("x melody:0-3 OR melody:7-10");
    expect(setBands("energy:0-4 OR energy:9-10 x", "energy", [])).toBe("x");
  });

  test("the query lights the bands it covers whole, however it is written", () => {
    expect(bandsFromQuery("energy:5-8", "energy")).toEqual([3, 4]);
    expect(bandsFromQuery("energy:0-4 OR energy:9-10", "energy")).toEqual([1, 2, 5]);
    expect(bandsFromQuery("energy:9+", "energy")).toEqual([5]);
    expect(bandsFromQuery("darkness:6-", "darkness")).toEqual([1, 2, 3]);
    expect(bandsFromQuery("energy:7", "energy")).toEqual([]); // a cut band is not lit
    expect(bandsFromQuery("energy:high", "energy")).toEqual([]);
  });

  test("a press toggles its band and rewrites whatever the field held", () => {
    expect(toggleBand("energy:5-8", "energy", 4)).toBe("energy:5-6");
    expect(toggleBand("energy:5-6", "energy", 5)).toBe("energy:5-6 OR energy:9-10");
    expect(toggleBand("energy:7", "energy", 2)).toBe("energy:3-4");
  });
});

describe("the key wheel", () => {
  test("a press wants a key, a second keeps it out, a third lets it go", () => {
    let q = cycleKey("psy", "8A");
    expect(q).toBe("psy key:8A");
    q = cycleKey(q, "9A");
    expect(q).toBe("psy key:8A,9A");
    expect(keyMarks(q)).toEqual({ "8A": "in", "9A": "in" });
    q = cycleKey(q, "8A");
    expect(q).toBe("psy key:9A -key:8A");
    expect(keyMarks(q)).toEqual({ "9A": "in", "8A": "out" });
    q = cycleKey(q, "8A");
    expect(q).toBe("psy key:9A");
    expect(cycleKey(q, "9A")).toBe("psy -key:9A");
    expect(cycleKey("psy -key:9A", "9A")).toBe("psy");
  });

  test("typed keys are read in any spelling the search takes", () => {
    expect(keyMarks("key:Am -key:8b")).toEqual({ "8A": "in", "8B": "out" });
  });

  test("the toned keys mix with every wanted key and are never marked ones", () => {
    expect([...keysMatchingAll({ "8A": "in" })].sort()).toEqual(["7A", "8B", "9A"]);
    expect([...keysMatchingAll({ "8A": "in", "9A": "in" })]).toEqual([]);
    expect([...keysMatchingAll({ "8A": "in", "8B": "in" })]).toEqual([]);
    expect([...keysMatchingAll({ "8A": "in", "7A": "out" })].sort()).toEqual(["8B", "9A"]);
    expect(keysMatchingAll({ "5A": "out" }).size).toBe(0);
  });
});

describe("floor risk and clearing", () => {
  test("the bare token comes and goes", () => {
    expect(toggleRisky("psy")).toBe("psy risky");
    expect(riskyActive("psy risky")).toBe(true);
    expect(riskyActive("psy -risky")).toBe(false);
    expect(toggleRisky("risky psy")).toBe("psy");
  });

  test("«Καθαρισμός φίλτρων» takes every token these sections write and nothing else", () => {
    const q = 'psy artist:"X" status:approved,weapon energy:0-4 OR energy:9-10 melody:7-10 role:opener vocal:none risky key:8A,9A -key:5A bpm:140-150';
    expect(hasTasteTokens(q)).toBe(true);
    expect(clearTasteTokens(q)).toBe('psy artist:"X" bpm:140-150');
    expect(hasTasteTokens('psy artist:"X" bpm:140-150')).toBe(false);
  });
});

describe("the panel", () => {
  const view = (profile: "dj" | "therapy", draft = "") => renderToStaticMarkup(
    <OwnTooltips><FacetFilterView facets={[]} counts={null} draft={draft} profile={profile} collapsed={[]} onToggleSection={() => {}} onApply={() => {}} /></OwnTooltips>,
  );

  test("a DJ gets the taste sections and band buttons in place of the two 1-10 sliders", () => {
    const html = view("dj", "status:weapon energy:5-8 key:8A -key:5A risky");
    for (const title of ["Κατάσταση", "Ενέργεια", "Σκοτεινότητα", "Μελωδία", "Ρόλος στο set", "Φωνή · Ρίσκο για το floor", "Key"]) expect(html).toContain(`>${title}<`);
    expect(html.match(/role="slider"/g)).toHaveLength(2); // BPM's two thumbs only
    expect(html).toMatch(/aria-label="Ενέργεια: ροή" aria-pressed="true"/);
    expect(html).toMatch(/aria-label="Ενέργεια: ηρεμία" aria-pressed="false"/);
    expect(html).toContain('aria-label="8A, Am, μέσα στο φίλτρο"');
    expect(html).toContain('aria-label="5A, Cm, εκτός φίλτρου"');
    expect(html).not.toMatch(/\b(opener|weapon|needs_review)\b(?![^<]*>)/); // no internal word as text
  });

  test("status and role pills show the offered choices and reflect multiple values", () => {
    const html = view("dj", "status:retired,unknown,testing,weapon role:bridge OR role:closer");
    const row = (label: string) => html.match(new RegExp(`aria-label="${label}"[^>]*>(.*?)</div>`))?.[1] ?? "";
    const pills = (label: string) => [...row(label).matchAll(/aria-pressed="(true|false)"[^>]*>.*?<\/svg>([^<]+)<\/button>/g)]
      .map(([, pressed, text]) => [text, pressed === "true"]);
    expect(pills("Κατάσταση")).toEqual([["Δοκιμή", true], ["Εγκεκριμένο", false], ["BANGER", true], ["Απόφυγε", false]]);
    expect(pills("Ρόλος στο set")).toEqual([["Άνοιγμα", false], ["Γέφυρα", true], ["Ανάσα", false], ["Κλείσιμο", true]]);
  });

  test("therapy keeps its sliders and gets only the key wheel", () => {
    const html = view("therapy");
    expect(html.match(/role="slider"/g)).toHaveLength(6);
    expect(html).toContain(">Key<");
    expect(html).not.toContain(">Κατάσταση<");
    expect(html).not.toContain(">Ρόλος στο set<");
  });
});
