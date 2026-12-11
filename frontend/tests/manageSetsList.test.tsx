import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { ManageSetRow, ManageSetsList } from "../src/components/ManageSetsList";
import type { SetSummary } from "../src/lib/types";

const read = (file: string) => readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");
const noop = () => {};
const set: SetSummary = {
  id: 8, title: "Ένα set για δοκιμή με μεγάλο όνομα", created_at: "2026-12-11T12:00:00", date: null,
  track_count: 7, duration_seconds: 900,
};

test("the panel renders the shared filter, sort choices and bulk actions", () => {
  const panel = renderToStaticMarkup(<ManageSetsList active openSetId={8} onSelectSet={noop} onChanged={noop} />);
  expect(panel).toContain('data-manage-sets="panel"');
  expect(panel).toContain('aria-label="Φίλτρο sets"');
  expect(panel).toContain('data-slot="choice-switch"');
  for (const label of ["Όνομα", "Ημερομηνία", "Μέγεθος", "Επιλογή όλων των κενών", "Διαγραφή επιλεγμένων…"]) {
    expect(panel).toContain(label);
  }
  expect(read("components/ManageSetsDialog.tsx")).toContain("<ManageSetsList dialog={{ open, onOpenChange }}");
  expect(read("components/library/LibraryCratesSets.tsx")).toContain("<ManageSetsList active={active} openSetId={activeSetId} onSelectSet={onSelectSet}");
});

test("both row layouts render count, duration, date and current mark with independent panel actions", () => {
  for (const onSelect of [noop, undefined]) {
    const html = renderToStaticMarkup(<ManageSetRow set={set} current checked={false} onToggle={noop} onRename={noop} onSelect={onSelect} />);
    expect(html).toContain(`aria-label="Επιλογή «${set.title}»"`);
    expect(html).toContain(`aria-label="Μετονομασία «${set.title}»"`);
    expect(html).toContain("ανοιχτό");
    expect(html).toContain("7 κομμάτια · 15&#x27;");
    expect(html).toContain("2026");
    if (onSelect) {
      expect(html).toMatch(/<input[^>]+type="checkbox"[^>]+\/><button[^>]+aria-current="true"/);
      expect(html).not.toContain("<label");
    } else {
      const id = html.match(/<input id="([^"]+)"/)?.[1];
      expect(id).toBeDefined();
      expect(html).toContain(`<label for="${id}"`);
      expect(html).not.toContain("aria-current");
    }
  }
});

test("set summaries follow row writes, catalog writes and track removal independently of the filter", () => {
  const list = read("components/ManageSetsList.tsx");
  expect(list).toContain("const events = [SET_CHANGED, SET_CATALOG_CHANGED, TRACKS_REMOVED];");
  expect(list).toContain("window.addEventListener(event, load)");
  expect(list).toContain("}, [shownNow, deleting]);");
  expect(list).toContain("const empties = emptySetIds(shown)");
  expect(list).toContain("const chosen = (sets ?? []).filter(set => selected.has(set.id));");
  expect(list).toContain("deleteSetsOneByOne(chosen.map");
  expect(list).toContain("<RenameSetDialog target={renaming}");
});

test("the Library's successful crate save and active set selection are wired to the left panel", () => {
  const page = read("pages/Library.tsx");
  expect(page).toMatch(/await api.createSearch[\s\S]+setCrateRevision[\s\S]+setPref\("libraryFacetPanel", \{ \.\.\.getPref\("libraryFacetPanel"\), open: true, tab: "crates" \}\)/);
  expect(page).toContain("onSelectSet: chooseActiveSet");
  expect(page).toContain('const chooseActiveSet = useCallback((id: number) => setPref("setsLastId", id), []);');
});
