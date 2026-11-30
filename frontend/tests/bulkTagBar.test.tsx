import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { BulkTagBar, bulkAxisOptions, bulkAxisText } from "../src/components/BulkTagBar";
import { preferenceStorage } from "../src/lib/preferenceStorage";
import { bulkFacets, changeSummary, keepOnePerSingleFacet, switchMode } from "../src/lib/selection";
import type { Facet } from "../src/lib/types";

describe("bulk bar accessibility", () => {
  let storageSpy: ReturnType<typeof spyOn> | undefined;
  afterEach(() => storageSpy?.mockRestore());

  test("the bar is a named group and its scope and mode chips expose aria-pressed", () => {
    storageSpy = spyOn(preferenceStorage, "getItem").mockImplementation(() => null);
    const html = renderToString(<BulkTagBar selectedIds={new Set([1, 2])} query="" onApplied={() => {}} />);
    expect(html).toMatch(/role="group"[^>]*aria-label="Μαζική αλλαγή"|aria-label="Μαζική αλλαγή"[^>]*role="group"/);
    const chip = (label: string) => html.match(new RegExp(`<button[^>]*>(?:(?!</button>).)*${label}`))?.[0] ?? "";
    expect(chip("Επιλεγμένα")).toContain('aria-pressed="true"');
    expect(chip("Όλα τα αποτελέσματα")).toContain('aria-pressed="false"');
    expect(chip("Προσθήκη τιμών")).toContain('aria-pressed="true"');
    expect(chip("Αφαίρεση τιμών")).toContain('aria-pressed="false"');
  });

  test("the confirmation names the mode, the values and the axes", () => {
    expect(changeSummary("add", ["χαλάρωση", "ύπνος"], [])).toBe("Προσθήκη: χαλάρωση, ύπνος.");
    expect(changeSummary("remove", ["χαλάρωση"], [["Διέγερση", 3]])).toBe("Αφαίρεση: χαλάρωση. Διέγερση: 3.");
    expect(changeSummary("remove", [], [["Διέγερση", 3], ["Συναισθηματικό σθένος", 7]])).toBe("Διέγερση: 3. Συναισθηματικό σθένος: 7.");
    expect(changeSummary("add", [], [["Ενέργεια", "ροή"], ["Σκοτεινότητα", "βαθύ σκοτάδι"]])).toBe("Ενέργεια: ροή. Σκοτεινότητα: βαθύ σκοτάδι.");
  });

  test("the DJ profile offers the five bands, each storing its band's value; therapy keeps 1–10", () => {
    expect(bulkAxisOptions("energy", true)).toEqual([
      { value: "2", label: "ηρεμία" }, { value: "4", label: "ζέσταμα" }, { value: "6", label: "ροή" },
      { value: "8", label: "ώθηση" }, { value: "10", label: "αιχμή" },
    ]);
    expect(bulkAxisOptions("darkness", true).map(option => option.value)).toEqual(["2", "4", "6", "8", "10"]);
    expect(bulkAxisOptions("darkness", true)[4].label).toBe("βαθύ σκοτάδι");
    const ten = Array.from({ length: 10 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }));
    expect(bulkAxisOptions("energy", false)).toEqual(ten);
    expect(bulkAxisOptions("valence", false)).toEqual(ten);
    expect(bulkAxisText("energy", 6, true)).toBe("ροή");
    expect(bulkAxisText("energy", 6, false)).toBe(6);
    expect(bulkAxisText("valence", 3, false)).toBe(3);
  });
});

describe("bulk remove mode and single-value vocabularies", () => {
  const voice: Facet = {
    id: 2, key: "voice", label: "Φωνή", multi: false, sort_order: 0,
    values: [{ id: 21, value: "οργανικό", count: 1 }, { id: 22, value: "με στίχους", count: 1 }],
  };
  const purpose: Facet = { id: 1, key: "purpose", label: "Σκοπός", multi: true, sort_order: 1, values: [{ id: 11, value: "χαλάρωση", count: 1 }, { id: 12, value: "ύπνος", count: 1 }] };

  test("remove mode edits every vocabulary as multi-select, so no radio group holds two checked radios", () => {
    expect(bulkFacets([voice, purpose], "remove").every(f => f.multi)).toBe(true);
    expect(bulkFacets([voice, purpose], "add").map(f => f.multi)).toEqual([false, true]);
  });

  test("switching to add keeps one value per single-value vocabulary", () => {
    expect([...keepOnePerSingleFacet(new Set([22, 21, 11, 12]), [voice, purpose])].sort()).toEqual([11, 12, 21]);
    expect([...keepOnePerSingleFacet(new Set([22]), [voice, purpose])]).toEqual([22]);
  });

  test("the switch to add prunes single-value vocabularies; the switch to remove keeps every value", () => {
    const pending = new Set([22, 21, 11, 12]);
    expect([...switchMode(pending, [voice, purpose], "add")].sort()).toEqual([11, 12, 21]);
    expect([...switchMode(pending, [voice, purpose], "remove")].sort()).toEqual([11, 12, 21, 22]);
  });

  test("the bar edits with bulkFacets and switches mode through switchMode", () => {
    const source = readFileSync(new URL("../src/components/BulkTagBar.tsx", import.meta.url), "utf8");
    expect(source.includes("facets={bulkFacets(facets, mode)}")).toBe(true);
    expect(source.includes("setPending(current => switchMode(current, facets, next));")).toBe(true);
    expect(source.includes('setMode("add")')).toBe(false);
  });
});
