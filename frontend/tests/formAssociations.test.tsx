import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { SettingRow, SettingToggle } from "../src/components/settings/SettingRow";
import { SetClockPanel } from "../src/components/SetClockPanel";

const source = (file: string) => readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");

test("the crate editor labels both fields and the card opens from a standalone button", () => {
  const crates = source("components/library/LibraryCrates.tsx");
  expect(crates).toMatch(/<label htmlFor=\{`\$\{editId\}-name`\}[^>]*>Όνομα<\/label>\s*<Input\s+id=\{`\$\{editId\}-name`\}/);
  expect(crates).toMatch(/<label htmlFor=\{`\$\{editId\}-query`\}[^>]*>Αναζήτηση<\/label>\s*<Input\s+id=\{`\$\{editId\}-query`\}\s+placeholder="Αναζήτηση…"/);
  const card = crates.slice(crates.indexOf("function CrateCard("));
  expect(card.match(/<GlassCard[\s\S]*?>/)?.[0]).not.toMatch(/onClick|tabIndex|onKeyDown/);
  expect(card).toMatch(/<button\s+type="button"\s+onClick=\{onOpen\}[\s\S]*?<\/button>[\s\S]*?onClick=\{onEdit\}/);
});

test("tagging notes and the Flow Finder destination have programmatically associated labels", () => {
  const tagging = source("pages/TaggingQueue.tsx");
  expect(tagging).toMatch(/<label htmlFor="tagging-notes"[^>]*>Σημειώσεις<\/label>\s*<Textarea\s+id="tagging-notes"\s+aria-describedby="tagging-notes-help"/);
  expect(tagging).toContain('<p id="tagging-notes-help"');
  const flow = source("components/FlowFinderPanel.tsx");
  expect(flow).toMatch(/<label htmlFor=\{destinationId\}[^>]*>Πρόσθεσε σε:<\/label>[\s\S]*?<SelectTrigger id=\{destinationId\}/);
});

test("settings help describes its switch or named control group", () => {
  const toggle = renderToStaticMarkup(<SettingToggle label="Ρύθμιση" help="Περιγραφή" checked={false} onCheckedChange={() => {}} />);
  const switchId = toggle.match(/<button[^>]* id="([^"]+)"/)?.[1];
  const switchHelp = toggle.match(/aria-describedby="([^"]+)"/)?.[1];
  expect(switchId).toBeDefined();
  expect(switchHelp).toBeDefined();
  expect(toggle).toContain(`for="${switchId}"`);
  expect(toggle).toMatch(new RegExp(`id="${switchHelp}"[^>]*>Περιγραφή`));
  expect(renderToStaticMarkup(<SettingToggle label="Ρύθμιση" checked={false} onCheckedChange={() => {}} />)).not.toContain("aria-describedby");

  for (const mark of [undefined, <span key="status" />]) {
    const row = renderToStaticMarkup(<SettingRow label="Όνομα" help="Βοήθεια" mark={mark}><input /></SettingRow>);
    const name = row.match(/role="group"[^>]*aria-labelledby="([^"]+)"/)?.[1];
    const help = row.match(/aria-describedby="([^"]+)"/)?.[1];
    expect(name).toBeDefined();
    expect(help).toBeDefined();
    expect(row).toMatch(new RegExp(`id="${name}"[^>]*>Όνομα`));
    expect(row).toMatch(new RegExp(`id="${help}"[^>]*>Βοήθεια`));
  }
});

test("the clock names its populated fields without putting the clear buttons inside labels", () => {
  const html = renderToStaticMarkup(<SetClockPanel plan={{ setId: 1, start: "02:00", end: "04:00", overlap: 0 }} clock={null} onChange={() => {}} />);
  const fields = [...html.matchAll(/<label[^>]*for="([^"]+)"[^>]*>[\s\S]*?<\/label>/g)];
  expect(fields).toHaveLength(2);
  for (const [label, id] of fields) {
    expect(label).not.toContain("<button");
    expect(html).toMatch(new RegExp(`<input[^>]*id="${id}"`));
  }
  expect(html.match(/aria-label="Καθαρισμός πεδίου"/g)).toHaveLength(2);
});

test("a text field's clear button stays outside labels at the other call sites", () => {
  for (const file of ["pages/SetBuilder.tsx", "pages/Library.tsx", "pages/Settings.tsx", "lib/menus/useTrackMenu.tsx",
    "components/RenameSetDialog.tsx", "components/SetVideoDialog.tsx", "components/names/NameCorrection.tsx", "components/PlaylistImportDialog.tsx"]) {
    expect(source(file), file).not.toMatch(/<label\b(?:(?!<\/label>)[\s\S])*?<(?:Input|Textarea)\b/);
  }
});
