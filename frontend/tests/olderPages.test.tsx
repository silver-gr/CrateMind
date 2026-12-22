import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { MetricCard } from "../src/components/ui/MetricCard";
import { relationshipLabels } from "../src/lib/collectionLabels";

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
const BOX = "divide-y divide-cm-border overflow-hidden rounded-lg border border-cm-border bg-cm-contrast/[0.03]";

test("Duplicates: one bordered box with hairlines per group, and the app's two button sizes", () => {
  const page = read("pages/Duplicates.tsx");
  expect(page.split(`<div className="${BOX}">`).length - 1).toBe(2);
  expect(page.split('className="grid grid-cols-[1fr_auto] items-center gap-x-4 px-3 py-2"').length - 1).toBe(2);
  expect(page).not.toContain("rounded-xl");
  expect(page).not.toContain("h-auto gap-1.5");
  expect(page).not.toContain("px-2.5 py-1");
  // The rows keep the attributes the context menus and the list motion key on.
  for (const attr of ["data-pair-key={pairKey(pair)}", "data-track-id={t.track_id}", "data-group-id={g.id}"]) expect(page).toContain(attr);
});

test("a box nested in a glass panel is rounded-lg, on Names too", () => {
  expect(read("components/ui/GlassPanel.tsx")).toContain("a box nested in it is rounded-lg");
  for (const file of ["components/names/QuestionCard.tsx", "components/names/AnswersList.tsx", "components/names/ReviewList.tsx"]) {
    const text = read(file);
    expect(text).toContain("rounded-lg border border-cm-contrast/8");
    expect(text).not.toContain("rounded-xl border border-cm-contrast/8");
  }
});

test("the «Πηγές» pages speak in the informal singular", () => {
  const formal = /Επιλέξτε|επιλέξετε|Ελέγξτε|Ανοίξτε|αποδεχτείτε|πατήστε|Συγκρίνετε|καταγράψτε|επαληθεύσατε|Αναζητήστε|προσθέσετε|Δική σας/;
  for (const file of ["pages/Collections.tsx", "pages/WherePlaces.tsx", "lib/wherePlaces.ts", "pages/LiveLists.tsx", "lib/liveLists.ts", "components/collections/ConnectDialog.tsx", "components/collections/LiveServiceRow.tsx", "pages/UnifiedLibrary.tsx", "pages/CollectionProvenance.tsx", "pages/Recovery.tsx", "pages/CanonicalMetadata.tsx",
    "components/CollectionConsolidation.tsx", "components/IdentityLinker.tsx", "components/collections/AutomaticLinks.tsx", "lib/collectionLabels.ts"]) {
    expect(read(file)).not.toMatch(formal);
  }
  expect(relationshipLabels(["owned"])).toBe("Δική σου");
});

test("an empty detail panel is an EmptyState with the page's icon, not a lone grey sentence", () => {
  for (const [file, title] of [["pages/Collections.tsx", "Διάλεξε λίστα"], ["pages/UnifiedLibrary.tsx", "Διάλεξε κομμάτι"],
    ["pages/CollectionProvenance.tsx", "Διάλεξε σχέση"], ["pages/CanonicalMetadata.tsx", "Διάλεξε εγγραφή"]] as const) {
    expect(read(file)).toMatch(new RegExp(`<EmptyState icon=\\{\\w+\\} title="${title}" className="border-none bg-none py-16">`));
  }
});

test("Recovery's stat tiles are MetricCards; a card's longer explanation is its native tooltip", () => {
  const page = read("pages/Recovery.tsx");
  expect(page).toContain("<MetricCard");
  expect(page).not.toContain("hover:-translate-y-0.5");
  const html = renderToString(<MetricCard value="1.234" label="Ανεπίλυτες αναφορές" title="Εξήγηση" onClick={() => {}} />);
  expect(html).toMatch(/^<button[^>]*title="Εξήγηση"/);
  expect(html).toContain("1.234");
  expect(renderToString(<MetricCard value={3} label="χωρίς" animate={false} />)).not.toContain("title=");
});

test("the /canonical page has one name: the nav bar's label is its page title, and no screen calls it otherwise", () => {
  const label = read("components/layout/Sidebar.tsx").match(/to: "\/canonical", label: "([^"]+)", short: "([^"]+)"/);
  expect(label?.slice(1)).toEqual(["Μεταδεδομένα & καλλιτέχνες", "Metadata"]);
  expect(read("pages/CanonicalMetadata.tsx")).toContain(`title="${label?.[1]}"`);
  expect(read("components/names/AnswersList.tsx")).toContain(`Αναίρεση στη σελίδα ${label?.[1]}`);
  const older = ["Κανονικά μεταδεδομένα", "σελίδα " + "ταυτότητας"];
  for (const file of ["pages/CanonicalMetadata.tsx", "components/names/AnswersList.tsx", "lib/names.ts", "lib/nameWhy.ts"])
    for (const words of older) expect(read(file)).not.toContain(words);
});
