import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import type { ComponentProps } from "react";
import { renderToString } from "react-dom/server";
import { MilkdropPresetListView } from "../src/components/visuals/MilkdropPresetList";
import { getPref, setPref } from "../src/lib/prefs";

type Props = ComponentProps<typeof MilkdropPresetListView>;
const noop = () => {};
const flat = { names: ["Άνοιξη.milk", "Beat.milk"], categories: new Map<string, string>() };
const render = (over: Partial<Props> = {}) => renderToString(<MilkdropPresetListView
  read={{ state: "ready", catalog: flat }} favourites={new Set(["Άνοιξη.milk", "Gone.milk"])} current="Άνοιξη.milk"
  onPick={noop} onSettings={noop} onClose={noop} {...over} />);

test("a static render draws named star and play buttons, the lit row and its accessible tree position", () => {
  const html = render();
  expect(html).toContain('role="tree" aria-label="Presets MilkDrop"');
  expect(html).toMatch(/aria-level="1" aria-setsize="2" aria-posinset="1" aria-current="true"[^>]+bg-cm-chartreuse\/10/);
  expect(html).toMatch(/title="Άνοιξη.milk" aria-label="Αναπαραγωγή Άνοιξη"[^>]+text-cm-chartreuse[^>]*>.*?fill-current/);
  expect(html).toMatch(/aria-label="Αγαπημένο · Άνοιξη"[^>]+aria-pressed="true"[^>]+text-cm-amber/);
  expect(html).toMatch(/aria-label="Αγαπημένο · Beat"[^>]+aria-pressed="false"/);
  expect(html).toContain('aria-label="Κλείσιμο λίστας presets"');
  expect(html).toContain('aria-label="Αναζήτηση presets"');
  expect(html).toContain("2 · 1 αγαπημένο");
  expect(html).toMatch(/role="status"[^>]*>2 presets</);
  expect(html).not.toContain('role="dialog"');
  expect(html).not.toContain('data-state="open"');
});

test("the first viewport renders a fixed-height slice and closed groups have accessible counts and expansion state", () => {
  const names = Array.from({ length: 10_184 }, (_, i) => `Demo ${i}.milk`);
  const html = render({ read: { state: "ready", catalog: { names, categories: new Map() } } });
  expect(html).toContain("10.184 · 0 αγαπημένα");
  expect(html).toContain("height:28px");
  expect(html).toContain('aria-label="Αναπαραγωγή Demo 0"');
  expect(html).not.toContain('aria-label="Αναπαραγωγή Demo 10183"');
  const grouped = render({ read: { state: "ready", catalog: { ...flat, categories: new Map([["Άνοιξη.milk", "Dancer/Aurora"]]) } } });
  expect(grouped).toMatch(/aria-level="1" aria-setsize="2" aria-posinset="1" aria-expanded="false"/);
  expect(grouped).toContain(">Dancer<");
  expect(grouped).toContain(">Χωρίς κατηγορία<");
  expect(grouped).not.toContain("Οι κατηγορίες εμφανίζονται");
});

test("loading, backend failure, empty folder, the category hint and an empty favourites filter have Greek states", () => {
  expect(render({ read: { state: "loading" } })).toContain("Φόρτωση presets…");
  expect(render({ read: { state: "error", message: "Ο φάκελος των presets είναι σύνδεσμος." } })).toContain("Ο φάκελος των presets είναι σύνδεσμος.");
  const empty = render({ read: { state: "ready", catalog: { names: [], categories: new Map() } } });
  expect(empty).toContain("Δεν υπάρχουν presets ακόμη.");
  expect(empty).toContain("Ρυθμίσεις MilkDrop");
  expect(render()).toContain("Οι κατηγορίες εμφανίζονται αν κατεβάσεις ξανά τα πακέτα στις Ρυθμίσεις· τα αρχεία που έχεις μένουν ως έχουν.");
  const before = getPref("visualsMilkdropFavouritesOnly");
  try {
    setPref("visualsMilkdropFavouritesOnly", true);
    const filtered = render({ favourites: new Set(["Gone.milk"]) });
    expect(filtered).toContain("Κανένα αγαπημένο");
    expect(filtered).toMatch(/aria-label="Μόνο αγαπημένα" aria-pressed="true"/);
    expect(filtered).not.toMatch(/aria-label="Μόνο αγαπημένα"[^>]*disabled/);
  } finally { setPref("visualsMilkdropFavouritesOnly", before); }
});

test("the popup explains the destination, labels its starting preset and disables both steps with no target", () => {
  const html = render({
    current: null, starting: "Beat.milk", onClose: undefined,
    popup: { where: "Το MilkDrop δεν παίζει τώρα. Το preset που διαλέγεις θα ξεκινήσει πρώτο.", canStep: false, onStep: noop },
  });
  expect(html).toContain("Το MilkDrop δεν παίζει τώρα.");
  expect(html).toContain('aria-label="Επιλογή Beat · Ξεκινά από εδώ"');
  expect(html).not.toContain("aria-current");
  for (const step of ["Προηγούμενο preset", "Επόμενο preset"]) {
    expect(html).toMatch(new RegExp(`<button[^>]*disabled=""[^>]*aria-label="${step}"`));
  }
  expect(html).toContain('aria-label="Αυτόματη αλλαγή"');
});

test("the title-bar page follows the window button, remembers its page, and uses the popup target contract", () => {
  const source = readFileSync(new URL("../src/components/layout/AppearanceControls.tsx", import.meta.url), "utf8");
  expect(source.lastIndexOf("data-background-presets")).toBeGreaterThan(source.indexOf("openVisualsWindowOrNotify();"));
  for (const snippet of ["backgroundPage = next", "useMilkdropTarget()", 'pickMilkdrop(name) === "none"', "onStep: stepMilkdropTarget",
    "Στο ξεχωριστό παράθυρο", "Στο φόντο", "Πίσω στην επιλογή φόντου", "440px", "560px"]) expect(source).toContain(snippet);
});
