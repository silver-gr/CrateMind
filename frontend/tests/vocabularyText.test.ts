import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { api } from "../src/lib/api";
import { errorStatus } from "../src/lib/labels";
import { needsForce, presetLoadedText, rewrittenSearchesText, unusedFacetText } from "../src/components/VocabularySettings";

describe("vocabulary toasts", () => {
  test("preset load agrees in number and says when nothing was added", () => {
    expect(presetLoadedText(8, 47)).toBe("Προστέθηκαν 8 λεξιλόγια και 47 τιμές.");
    expect(presetLoadedText(1, 1)).toBe("Προστέθηκαν 1 λεξιλόγιο και 1 τιμή.");
    expect(presetLoadedText(0, 1)).toBe("Προστέθηκε 1 τιμή.");
    expect(presetLoadedText(0, 3)).toBe("Προστέθηκαν 3 τιμές.");
    expect(presetLoadedText(1, 0)).toBe("Προστέθηκε 1 λεξιλόγιο.");
    expect(presetLoadedText(0, 0)).toBe("Το προτεινόμενο λεξιλόγιο υπάρχει ήδη.");
  });

  test("renamed searches agree in number", () => {
    expect(rewrittenSearchesText(1)).toBe("Ενημερώθηκε 1 αποθηκευμένη αναζήτηση.");
    expect(rewrittenSearchesText(3)).toBe("Ενημερώθηκαν 3 αποθηκευμένες αναζητήσεις.");
  });
});

describe("force-delete confirmation", () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => { globalThis.fetch = originalFetch; });
  const failWith = (body: unknown) => {
    globalThis.fetch = (async () => new Response(JSON.stringify(body), { status: 409 })) as unknown as typeof fetch;
    return api.deleteFacet(1).then(() => null, (error: unknown) => error);
  };

  test("a used vocabulary asks for confirmation", async () => {
    expect(needsForce(await failWith({ detail: "Το λεξιλόγιο έχει 3 τιμές σε 5 κομμάτια." }))).toBe(true);
  });

  test("a busy dataset never opens the force-delete dialog", async () => {
    const error = await failWith({ detail: "Η βιβλιοθήκη ετοιμάζεται για μεταφορά. Δοκίμασε ξανά σε λίγο.", code: "dataset_busy" });
    expect(needsForce(error)).toBe(false);
    // The person reads the Greek text alone; the status rides on the error (labels.ts apiError).
    expect((error as Error).message).toBe("Η βιβλιοθήκη ετοιμάζεται για μεταφορά. Δοκίμασε ξανά σε λίγο.");
    expect(errorStatus(error)).toBe(409);
  });
});

describe("the vocabulary presets' buttons", () => {
  const source = readFileSync(new URL("../src/components/VocabularySettings.tsx", import.meta.url), "utf8");

  test("therapy's button is as it was, and the DJ vocabulary is offered only in the DJ profile", () => {
    expect(source).toContain(`<Button variant="outline" size="sm" disabled={busy} onClick={() => void loadPreset("therapy")}>
          Φόρτωση προτεινόμενου λεξιλογίου (μουσικοθεραπεία)
        </Button>`);
    expect(source).toMatch(/\{profile === "dj" && \(\s+<Button variant="outline" size="sm" disabled=\{busy\} onClick=\{\(\) => void loadPreset\("dj"\)\}>\s+Φόρτωση λεξιλογίου DJ \(«Χαρακτήρας»\)\s+<\/Button>\s+\)\}/);
    expect(source.match(/loadPreset\("dj"\)/g)).toHaveLength(1);
    expect(source).toContain("const result = await api.loadFacetPreset(name);");
    expect(source).toContain('const [profile] = usePref("libraryProfile");');
  });

  test("both presets end in the same toast and tell the filters to reload", () => {
    const body = source.slice(source.indexOf("async function loadPreset"), source.indexOf("return (", source.indexOf("async function loadPreset")));
    expect(body).toContain("notifyFacetsChanged();");
    expect(body).toContain("toast.success(presetLoadedText(result.created_facets, result.created_values));");
  });
});

describe("deleting from «Λεξιλόγια» (2026-12-01: icon buttons, every delete held)", () => {
  const source = readFileSync(new URL("../src/components/VocabularySettings.tsx", import.meta.url), "utf8");

  test("an unused vocabulary still asks first, in Greek, with its number of values", () => {
    expect(unusedFacetText("Χαρακτήρας", 8)).toBe("Διαγραφή του λεξιλογίου «Χαρακτήρας»; Έχει 8 τιμές και δεν το χρησιμοποιεί κανένα κομμάτι.");
    expect(unusedFacetText("Α", 1)).toContain("Έχει 1 τιμή και");
    expect(unusedFacetText("Α", 0)).toContain("Δεν έχει τιμές και");
  });
  test("a value's delete and the dialog's delete are held buttons; no delete acts on one click", () => {
    expect(source.match(/<HoldButton/g)).toHaveLength(2);
    // The vocabulary's own trash button only opens the dialog or asks the server, which answers 409 when tracks hold it.
    expect(source).toContain("else ask(unusedFacetText(facet.label, facet.values.length), () => api.deleteFacet(facet.id, true));");
    expect(source).not.toMatch(/<Button[^>]*onClick=\{\(\) => void write\(\(\) => api\.deleteFacet/);
  });
});
