import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { SmartChip } from "../src/components/ui/SmartChip";
import { mayOpen, Tip } from "../src/components/ui/tooltip";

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
  // The meter, the background, and since 2026-12-11 the search and the settings.
  expect(controls.match(/<Tip side="bottom"/g)).toHaveLength(4);
  expect(controls).toMatch(/export const barIcon = "[^"]*motion-safe:active:scale-\[0\.94\][^"]*\[&_svg\]:size-\[18px\]"/);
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
    // The crate's trash button is a HoldButton, whose own bubble carries its hint (tests/holdSites.test.tsx).
    ["components/library/LibraryCrates.tsx", ['"Επεξεργασία"', '"Ανάλυση"']],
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
  const column = read("components/library/SetSplitColumn.tsx");
  const actions = read("components/SetActions.tsx");
  expect(column).toMatch(/<SetActions [^\n]+ entries=\{entries\} tooltip \/>/);
  expect(actions).toContain('const label = "Ενέργειες set";');
  expect(actions).toContain("<Tip text={label}>{trigger}</Tip>");
  expect(actions).toContain("title={tooltip ? undefined : label}");
});

test("Tip with `off` keeps the child mounted in the same place and shows no text", () => {
  const on = renderToStaticMarkup(<Tip text="Ανενεργός" off={false}><div>x</div></Tip>);
  const off = renderToStaticMarkup(<Tip text="Ανενεργός" off><div>x</div></Tip>);
  expect(on).toContain('data-tip="Ανενεργός"');
  expect(off).toContain('data-slot="tooltip-trigger"');
  expect(off).not.toContain("data-tip");
});

test("the deck and mixer controls use the app's tooltip; a disabled one keeps its reason as a native title", () => {
  expect(read("components/DeckDock.tsx")).toContain('<Tip text={label}>');
  expect(read("components/DeckDock.tsx")).toContain('<Tip off={!xfOff} text="Ο crossfader είναι ανενεργός (Ρυθμίσεις › Decks)">');
  const fx = read("components/FxRackRow.tsx");
  expect(fx).toContain("<Tip text={title}>");
  expect(fx).toContain("title={disabled ? title : undefined}");
  expect(fx.match(/<Tip text=\{name\}>/g)).toHaveLength(2);
  expect(read("components/FxRackPicker.tsx")).toContain("<Tip text={name} off={open || peek}>");
  const pitch = read("components/PitchStrip.tsx");
  expect(pitch).toContain("<Tip text={`Bend ${sign}`}>");
  expect(pitch).toContain("title={disabled ? REPLAY_HINT : undefined}");
  expect(read("components/BankPads.tsx")).toContain("<Tip key={item} text={`${PAD_BANK_LABEL[item]} · κουμπί ${PAD_BANK_BUTTON[item]} στον controller`} side={mirrored ? \"left\" : \"right\"}>");
  // The pads themselves are hit at speed: they keep the native title.
  expect(read("components/BankPads.tsx")).toContain("title={face.title}");
  expect(read("components/DeckRatingStrip.tsx")).toContain('<Tip text="Κατάσταση">');
});

test("the player's Sync, eject and volume buttons use the app's tooltip; Sync off the engine keeps its native reason", () => {
  const player = read("components/MiniPlayer.tsx");
  expect(player).toContain('<Tip text={syncNote ? syncNote.title : "Sync: κλειδώνει tempo και beats στο άλλο deck. Ξαναπάτα για να το αφήσεις."}>');
  expect(player).toContain('title={!onEngine ? "Φόρτωσε ξανά το κομμάτι για Sync" : undefined}');
  expect(player).toContain('<Tip text="Αφαίρεση track">');
  expect(player).toContain("<Tip text={`Ένταση ${Math.round(volume * 100)}%`}>");
});

test("a bubble opens only under the pointer or on a focus Tab brought, never on the focus a closing menu hands back", () => {
  const trigger = (...on: string[]) => ({ matches: (selector: string) => on.includes(selector) });
  expect(mayOpen(trigger(), false)).toBe(false);
  // Chromium matches :focus-visible on the focus a menu returns after a mouse pick, so it opens nothing.
  expect(mayOpen(trigger(":focus-visible"), false)).toBe(false);
  expect(mayOpen(trigger(":hover"), false)).toBe(true);
  expect(mayOpen(trigger(), true)).toBe(true);
  expect(mayOpen(null, false)).toBe(true);
  const tip = read("components/ui/tooltip.tsx");
  expect(tip).toContain("onOpenChange={next => setOpen(next && mayOpen(trigger.current))}");
  expect(tip).toContain("<TooltipTrigger ref={trigger} asChild");
});

test("inside Tip a popover trigger shows its open look through aria-expanded: its data-state is the tooltip's", () => {
  const controls = read("components/layout/AppearanceControls.tsx");
  expect(controls).toMatch(/export const barIcon = "[^"]*aria-expanded:bg-cm-cyan\/12 aria-expanded:text-cm-cyan[^"]*"/);
  expect(controls).toContain("aria-expanded:border-cm-cyan/60");
  const picker = read("components/FxRackPicker.tsx");
  expect(picker).toContain("aria-expanded:border-[color-mix(in_oklch,var(--deck)_60%,transparent)] aria-expanded:text-cm-text");
  expect(picker).toContain("group-aria-expanded/fxp:text-[var(--deck)]");
  // Every trigger that nests in a Tip: none may key a class on data-state.
  for (const file of ["components/layout/AppearanceControls.tsx", "components/FxRackPicker.tsx", "components/DeckRatingStrip.tsx"]) {
    expect(read(file)).not.toContain("data-[state=open]");
  }
});
