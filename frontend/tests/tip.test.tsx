import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { SmartChip } from "../src/components/ui/SmartChip";
import { Tip } from "../src/components/ui/tooltip";

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");

test("Tip: the app's bubble in place of a native title, safe without the shell's provider, nothing without a text", () => {
  const html = renderToStaticMarkup(<Tip text="Διαγραφή"><button type="button">x</button></Tip>);
  expect(html).toContain('data-slot="tooltip-trigger"');
  expect(html).toContain('data-tip="Διαγραφή"');
  expect(html).not.toContain("title=");
  expect(renderToStaticMarkup(<Tip text={undefined}><button type="button">x</button></Tip>)).toBe('<button type="button">x</button>');
});

test("a titled chip explains itself through the app's tooltip, as a button and as a plain label", () => {
  for (const html of [
    renderToStaticMarkup(<SmartChip title="Δύο μπάσα παίζουν μαζί" onClick={() => {}}>Δύο μπάσα μαζί</SmartChip>),
    renderToStaticMarkup(<SmartChip title="Δύο μπάσα παίζουν μαζί">Δύο μπάσα μαζί</SmartChip>),
  ]) {
    expect(html).toContain('data-tip="Δύο μπάσα παίζουν μαζί"');
    expect(html).not.toContain("title=");
  }
  expect(renderToStaticMarkup(<SmartChip>Χωρίς</SmartChip>)).not.toContain("tooltip-trigger");
});

test("the top bar's chips and icon buttons carry no native title, and its icons are the panel buttons' size", () => {
  const controls = read("components/layout/AppearanceControls.tsx");
  expect(controls).not.toMatch(/\btitle="/);
  expect(controls.match(/<Tip side="bottom"/g)).toHaveLength(2);
  expect(controls).toMatch(/export const barIcon = "[^"]*motion-safe:active:scale-\[0\.94\][^"]*\[&_svg\]:size-4"/);
  expect(read("components/RecordingControls.tsx")).not.toMatch(/\btitle=/);
  expect(read("components/RecordingControls.tsx").match(/<Tip side="bottom" text=\{label\}>/g)).toHaveLength(2);
  const bar = read("components/layout/TopBar.tsx");
  expect(bar).toContain('<Tip side="bottom" text={label}>');
  expect(bar).not.toMatch(/<button[^>]*\btitle=/);
});

test("a disabled button that explains why keeps its pointer events, so its title can show", () => {
  const crates = read("components/library/LibraryCrates.tsx");
  const save = crates.slice(crates.indexOf('title={canSave ? undefined : "Γράψε πρώτα μια αναζήτηση"}'));
  expect(save.slice(0, 400)).toContain("disabled:pointer-events-auto disabled:cursor-not-allowed");
  expect(read("pages/PhraseFinder.tsx")).toMatch(/title=\{saved \? "Υπάρχει ήδη cue εδώ" : [^}]+\} className="disabled:pointer-events-auto disabled:cursor-not-allowed"/);
});

test("the Library's side-panel icon buttons and the set rows' grip and play use the app's tooltip", () => {
  for (const [file, texts] of [
    ["components/library/LibraryCrates.tsx", ['"Επεξεργασία"', '"Ανάλυση BPM"', '"Διαγραφή"']],
    ["components/library/LibrarySets.tsx", ['"Άνοιγμα στο Set Builder"']],
    ["components/library/LibraryHistory.tsx", ['"Άνοιγμα της σελίδας «Ιστορικό»"']],
    ["components/library/LibraryArtists.tsx", ['"Άνοιγμα της σελίδας «Καλλιτέχνες»"']],
    ["components/SetTimeline.tsx", ['"Σύρε για αλλαγή θέσης ή χρησιμοποίησε τα βέλη"', '"Ακρόαση"']],
  ] as const) {
    const source = read(file);
    for (const text of texts) {
      expect(source).toContain(`<Tip text=${text}>`);
      expect(source).not.toContain(`title=${text}`);
    }
  }
});
