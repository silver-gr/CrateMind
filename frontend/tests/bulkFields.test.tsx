import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { BulkTagBar } from "../src/components/BulkTagBar";
import { bulkFieldEntries, bulkPatchParts, djBulkFields } from "../src/lib/bulkFields";
import type { MenuEntry } from "../src/lib/menus/entries";
import { preferenceStorage } from "../src/lib/preferenceStorage";
import { resetPrefs, setPref } from "../src/lib/prefs";
import { STATUS_LOOK, ROLE_LOOK } from "../src/lib/roleLook";
import { bandValue, FLOOR_RISK_VALUES, ROLE_VALUES, VOICE_VALUES } from "../src/lib/tasteProfile";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
// ProfileEditor.tsx does not load under bun test: its SUBSTYLES list is read as text.
const SUBSTYLES = /export const SUBSTYLES = \[([^\]]+)\]/.exec(read("../src/components/ProfileEditor.tsx"))![1].match(/"([^"]+)"/g)!.map(s => s.slice(1, -1));
const fields = djBulkFields(SUBSTYLES);
const field = (key: string) => fields.find(f => f.key === key)!;

describe("the DJ profile's bulk fields", () => {
  test("eight fields in the inspector's order, each value one the profile routes take", () => {
    expect(fields.map(f => f.label)).toEqual(["Κατάσταση", "Υποείδος", "Ρόλος στο set", "Ενέργεια", "Σκοτεινότητα", "Μελωδία", "Φωνή", "Ρίσκο για το floor"]);
    expect(field("personal_status").options.map(o => o.value)).toEqual(["testing", "approved", "weapon", "avoid"]);
    expect(field("set_role").options.map(o => o.value)).toEqual([...ROLE_VALUES]);
    expect(field("vocal_density").options.map(o => o.value)).toEqual([...VOICE_VALUES]);
    expect(field("crowd_risk").options.map(o => o.value)).toEqual([...FLOOR_RISK_VALUES]);
    expect(field("psy_substyle").options.map(o => o.value)).toEqual(SUBSTYLES);
    expect(field("energy").options.map(o => o.value)).toEqual([1, 2, 3, 4, 5].map(b => bandValue("energy", b)));
    expect(field("melody").options.map(o => o.value)).toEqual([1, 2, 3].map(b => bandValue("melody", b)));
    expect(field("darkness").options.map(o => o.label)).toEqual(["Καθόλου", "Λίγο", "Αρκετό", "Πολύ", "Βαθύ σκοτάδι"]);
  });

  test("the app's icons where they exist, and Greek words, never a stored key", () => {
    expect(field("personal_status").options.map(o => o.icon)).toEqual([STATUS_LOOK.testing, STATUS_LOOK.approved, STATUS_LOOK.weapon, STATUS_LOOK.avoid].map(look => look.icon));
    expect(field("set_role").options.map(o => o.icon)).toEqual(ROLE_VALUES.map(r => ROLE_LOOK[r].icon) as never);
    expect(field("psy_substyle").options.every(o => o.icon)).toBe(true);
    expect(field("personal_status").options.map(o => o.label)).toEqual(["Δοκιμή", "Εγκεκριμένο", "Banger", "Απόφυγε"]);
    for (const f of fields) for (const o of f.options) {
      expect(o.label).not.toContain("_");
      if (f.key !== "psy_substyle") expect(o.label).not.toBe(String(o.value));
    }
  });

  test("a submenu per field: plain items in the right-click menu, radios with the drafted one checked in the bar", () => {
    const picks: string[] = [];
    const plain = bulkFieldEntries(fields, (f, o) => picks.push(`${f.key}=${o.value}`));
    expect(plain.map(e => e.type)).toEqual(Array(8).fill("sub"));
    const status = plain[0] as Extract<MenuEntry, { type: "sub" }>;
    expect(status.entries.every(e => e.type === "item")).toBe(true);
    expect(status.entries.map(e => e.type !== "separator" && e.label)).toEqual(["Δοκιμή", "Εγκεκριμένο", "Banger", "Απόφυγε"]);
    (status.entries[2] as { onSelect(): void }).onSelect();
    expect(picks).toEqual(["personal_status=weapon"]);
    const drafted = bulkFieldEntries(fields, () => {}, { energy: 8 })[3] as Extract<MenuEntry, { type: "sub" }>;
    expect(drafted.entries.map(e => (e.type === "radio" ? e.checked : null))).toEqual([false, false, false, true, false]);
  });

  test("a draft in words, in the fields' order (the confirmation and the chips)", () => {
    expect(bulkPatchParts(fields, { energy: 8, personal_status: "approved", crowd_risk: "ok" }))
      .toEqual([["Κατάσταση", "Εγκεκριμένο"], ["Ενέργεια", "Ώθηση"], ["Ρίσκο για το floor", "Όχι"]]);
    expect(bulkPatchParts(fields, { energy: 7 })).toEqual([]); // a value the field does not offer is never shown
  });
});

describe("the bulk bar", () => {
  let storageSpy: ReturnType<typeof spyOn> | undefined;
  afterEach(() => { storageSpy?.mockRestore(); resetPrefs(); });
  const render = (profile: "dj" | "therapy", canAnalyze = true) => {
    storageSpy = spyOn(preferenceStorage, "getItem").mockImplementation(() => null);
    setPref("libraryProfile", profile);
    return renderToString(<BulkTagBar selectedIds={new Set([1, 2])} query="" onApplied={() => {}} fields={fields} canAnalyze={canAnalyze} />);
  };

  test("DJ: the scope | the values and «Εφαρμογή» with its icon | «Ανάλυση tracks», with no vocabulary mode or «Τιμές»", () => {
    const html = render("dj");
    for (const gone of ["Τύπος αλλαγής", "Προσθήκη τιμών", "Αφαίρεση τιμών", ">Τιμές"]) expect(html).not.toContain(gone);
    const at = (text: string) => html.indexOf(text);
    expect(at("Εύρος αλλαγής")).toBeGreaterThan(-1);
    const dividers = [...html.matchAll(/data-bulk-divider/g)].map(m => m.index!);
    expect(dividers).toHaveLength(2);
    expect(at("Όλα τα αποτελέσματα")).toBeLessThan(dividers[0]);
    expect(dividers[0]).toBeLessThan(at("Ορισμός τιμής"));
    expect(at("Ορισμός τιμής")).toBeLessThan(at("Εφαρμογή"));
    expect(at("Εφαρμογή")).toBeLessThan(dividers[1]);
    expect(dividers[1]).toBeLessThan(at("Ανάλυση tracks"));
    const apply = html.match(/<button[^>]*>(?:(?!<\/button>).)*Εφαρμογή/)![0];
    expect(apply).toContain('disabled=""');
    expect(apply).toContain("<svg");
    expect([...render("dj", false).matchAll(/data-bulk-divider/g)]).toHaveLength(1);
  });

  test("therapy keeps today's bar: the mode switch and «Τιμές», no field menu", () => {
    const html = render("therapy");
    expect(html).toContain('aria-label="Τύπος αλλαγής"');
    expect(html).toContain("Προσθήκη τιμών");
    expect(html).toContain("Τιμές");
    expect(html).not.toContain("Ορισμός τιμής");
    expect(html).not.toContain("data-bulk-divider");
  });

  test("the Library gives the fields and the menu's writer in the DJ profile only, and keeps the selection after a menu write", () => {
    const library = read("../src/pages/Library.tsx");
    expect(library).toContain("const bulkFields = useMemo(() => (isDj ? djBulkFields(SUBSTYLES) : undefined), [isDj]);");
    expect(library).toContain("bulkSet: isDj ? (list, patch, what) => {");
    expect(library).toContain("void applyBulkProfile(ids, patch, what, () => reloadKeeping.current(ids));");
    expect(library).toContain("if (rows) setSelectedIds(stillShown(ids, rows));");
    expect(library).toContain("fields={bulkFields}");
  });
});
