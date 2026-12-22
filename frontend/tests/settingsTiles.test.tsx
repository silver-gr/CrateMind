// Settings › «Συλλογή»: the small cards that open at a press, where a link or the search lands in them, and what the
// section no longer says (components/settings/SettingsTile.tsx, pages/Settings.tsx; the owner, 2026-12-22).
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { FoldsContext, SettingsFold, SettingsTile } from "../src/components/settings/SettingsTile";
import { SettingsCard, SettingToggle } from "../src/components/settings/SettingRow";
import { Download } from "../src/lib/icons";
import { SETTINGS_ANCHORS, SETTINGS_SECTIONS, resolveSettingsTarget } from "../src/lib/settingsSections";

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
const page = read("pages/Settings.tsx");
const section = (from: string, to: string) => page.slice(page.indexOf(`case "${from}":`), page.indexOf(`case "${to}":`));

const fold = (open: string[]) => renderToStaticMarkup(
  <FoldsContext value={{ open: new Set(open), toggle: () => {} }}>
    <SettingsFold id="djay" icon={Download} title="Εισαγωγή από djay Pro" text="Τι κάνει." state="Δεν έχει γίνει ακόμη εισαγωγή."><p>Οι ρυθμίσεις</p></SettingsFold>
  </FoldsContext>);

describe("a card that opens", () => {
  test("closed it says what it does and its last state; the body stays in the page for the search, hidden", () => {
    const html = fold([]);
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('aria-controls="settings-djay-body"');
    expect(html).toContain("Δεν έχει γίνει ακόμη εισαγωγή.");
    expect(html).toMatch(/<div id="settings-djay-body" data-settings-fold="djay" hidden="" [^>]*><p>Οι ρυθμίσεις/);
  });
  test("open it shows them", () => {
    const html = fold(["djay"]);
    expect(html).toContain('aria-expanded="true"');
    expect(html).not.toContain('hidden=""');
  });
  test("its heading is one the search finds, and the whole card is the button", () => {
    expect(fold([])).toMatch(/<h2 data-settings-heading="true"[^>]*><button[^>]*after:inset-0/);
    expect(renderToStaticMarkup(<SettingsTile id="removal" icon={Download} title="Αφαίρεση" text="Τι κάνει." />)).not.toContain("<button");
  });
});

test("a link to a card opens it, and the search opens the one it lands in", () => {
  const folds = SETTINGS_ANCHORS.filter(anchor => anchor.fold).map(anchor => anchor.id);
  expect(folds.sort()).toEqual(["djay", "llm", "mirror", "traktor"]);
  const written = ["components/DjayBeatgridCard.tsx", "components/TraktorKeyCard.tsx", "components/LlmSettings.tsx", "components/MusicMirrorView.tsx"]
    .flatMap(file => [...read(file).matchAll(/<SettingsFold id="(\w+)"/g)].map(match => match[1]));
  expect(written.sort()).toEqual(folds);
  for (const id of folds) expect(resolveSettingsTarget(id)).toEqual({ section: "library", anchor: id });
  expect(page).toContain("item.id === anchor && item.fold)) openFold(anchor);");
  expect(page).toContain("if (fold) flushSync(() => openFold(fold));");
});

describe("what stands where", () => {
  const library = section("library", "metadata");
  const order = (text: string, parts: string[]) => parts.map(part => { const at = text.indexOf(part); expect(at, part).toBeGreaterThan(-1); return at; });
  test("«Συλλογή»: folders, the scan beside the analysis, the optional cards, the special tools", () => {
    expect(SETTINGS_SECTIONS.map(item => item.label)).toEqual(["Γενικά", "Εμφάνιση", "Decks", "Ήχος", "Συλλογή", "Metadata", "Σύστημα"]);
    const at = order(library, ['anchorDomId("folders")', 'anchorDomId("scan")', 'anchorDomId("bpm-key")', "Προαιρετικά", "<DjayBeatgridCard", "<TraktorKeyCard",
      "<LlmFold", "<MusicMirrorSettings", "Ειδικά εργαλεία", "<LibraryRemovalSettings", "<LibraryExchangeSettings"]);
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });
  test("«Γενικά»: the last job, the updates and the version; the status ring is gone", () => {
    const general = section("general", "appearance");
    order(general, ['anchorDomId("status")} title="Τελευταία εργασία"', "<UpdateSettings />", 'title="Σχετικά"', "Άνοιγμα φακέλου logs"]);
    expect(page).not.toMatch(/<Gauge|<IntelRow/);
  });
  test("a tool is named only while it is missing, and the text lists what the analysis measures", () => {
    expect(library).not.toContain("βρέθηκε`");
    expect(page).toContain("settings !== null && !(health?.[name] ?? settings[name])");
    for (const word of ["Tempo", "key", "beatgrid", "δομή", "LUFS", "ποιότητα αρχείου", "παρόμοιος ήχος", "οικογένειες ήχου", "κυματομορφές λίστας", "fingerprints"]) {
      expect(/title="Ανάλυση αρχείων ήχου"\s+description="([^"]+)"/.exec(library)![1]).toContain(word);
    }
  });
});

test("two groups side by side stand on whole pixels, and two cards share their rows", () => {
  const css = read("styles/pages.css");
  expect(css).toContain("grid-template-columns: round(down, calc((100% - var(--pair-gap)) / 2), 1px) minmax(0, 1fr);");
  expect(css).toContain(".cm-settings-pair > [data-settings-card] { display: grid; grid-row: span 3; grid-template-rows: subgrid; }");
  expect(renderToStaticMarkup(<SettingsCard title="Α" description="Β"><p>Γ</p></SettingsCard>)).toMatch(/^<section data-settings-card="true"/);
});

test("a switch can carry a control at the row's end", () => {
  expect(renderToStaticMarkup(<SettingToggle label="Α" checked onCheckedChange={() => {}}><i>τέλος</i></SettingToggle>)).toMatch(/ml-auto[^>]*><i>τέλος/);
});
