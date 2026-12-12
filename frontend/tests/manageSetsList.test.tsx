import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { ManageSetRow, ManageSetsList, SetSelectionBar } from "../src/components/ManageSetsList";
import type { SetSummary } from "../src/lib/types";

const read = (file: string) => readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");
const noop = () => {};
const set: SetSummary = {
  id: 8, title: "Ένα set για δοκιμή με μεγάλο όνομα", created_at: "2026-12-11T12:00:00", date: null,
  track_count: 13, duration_seconds: 5760,
};

test("the panel renders the closed search and create FABs, two unlit sorts and no empty bulk bar", () => {
  const panel = renderToStaticMarkup(<ManageSetsList active openSetId={8} onSelectSet={noop} onCreateSet={noop} onChanged={noop} />);
  expect(panel).toContain('data-manage-sets="panel"');
  expect(panel).toContain('data-set-search="closed"');
  expect(panel).toMatch(/<input[^>]*tabindex="-1"[^>]*aria-label="Φίλτρο sets"[^>]*opacity-0/);
  expect(panel).toContain('data-tip="Αναζήτηση sets"');
  expect(panel).toContain('data-tip="Νέο set"');
  expect(panel).toContain('data-slot="choice-switch"');
  expect(panel).toMatch(/aria-pressed="false"[^>]*>Ημερομηνία<.*aria-pressed="false"[^>]*>Διάρκεια</);
  expect(panel).not.toMatch(/>Όνομα<|>Μέγεθος<|data-set-selection-bar/);
  expect(panel).toMatch(/relative flex flex-1 flex-col min-h-30[\s\S]*data-set-fabs/);

  const dialog = read("components/ManageSetsDialog.tsx");
  expect(dialog).toContain("<ManageSetsList dialog={{ open, onOpenChange }}");
  expect(dialog).not.toContain("onCreateSet");
  const panes = read("components/library/LibraryCratesSets.tsx");
  expect(panes).toContain('<section aria-label="Sets"');
  expect(panes).toContain(">Sets</h2>");
  expect(panes).toContain("<ManageSetsList active={active} openSetId={activeSetId} onSelectSet={onSelectSet} onCreateSet={onCreateSet}");
  expect(panes).toContain('<Tip text="Άνοιγμα σε παράθυρο">');
  expect(panes).toContain('className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain"');
});

const row = (sortKey?: "date" | "duration", data = set) => renderToStaticMarkup(
  <ManageSetRow set={data} current selected sortKey={sortKey} onRename={noop} onSelect={noop} />,
);

test("the unsorted row has a truncated title and one inline detail revealed by hover or keyboard focus", () => {
  const html = row();
  expect(html).toMatch(/role="row" aria-selected="true"[^>]*row-current[^>]*aria-selected:bg-cm-cyan/);
  expect(html).toMatch(/<button[^>]+aria-current="true"[^>]+aria-labelledby=/);
  expect(html).toMatch(/truncate[^>]*>Ένα set για δοκιμή με μεγάλο όνομα<\/span><span[^>]*hidden[^>]*group-hover\/set-row:block[^>]*focus-visible[^>]*>13 κομμάτια · 1ω 36&#x27; · 11 Δεκ 2026<\/span><\/span>/);
  expect(html).toMatch(/<button[^>]*pointer-events-none size-7 opacity-0[^>]*group-hover\/set-row:pointer-events-auto[^>]*focus-visible[^>]*aria-label="Μετονομασία/);
  expect(html).toContain(`aria-label="Μετονομασία «${set.title}»"`);
  expect(html).not.toMatch(/checkbox|ανοιχτό/);
});

test("date and duration sorts render only their own detail on a second line, including an empty set", () => {
  expect(row("date")).toMatch(/<\/span><\/span><span[^>]*block[^>]*>11 Δεκ 2026<\/span>/);
  expect(row("date")).not.toContain("κομμάτια");
  expect(row("duration")).toMatch(/<\/span><\/span><span[^>]*block[^>]*>13 κομμάτια · 1ω 36&#x27;<\/span>/);
  expect(row("duration")).not.toContain("Δεκ");
  const empty = { ...set, track_count: 0, duration_seconds: 0 };
  expect(row("duration", empty)).toContain(">κενό</span>");
  expect(row(undefined, empty)).toContain(">κενό · 11 Δεκ 2026</span>");
  expect(row("date", empty)).not.toContain("κενό");
});

test("the bottom bar shows applicable actions only and keeps selected controls together when it wraps", () => {
  const bar = (count: number, emptyCount: number, pending = false) => renderToStaticMarkup(
    <SetSelectionBar count={count} emptyCount={emptyCount} pending={pending} onSelectEmpty={noop} onClear={noop} onDelete={noop} />,
  );
  expect(bar(0, 0)).toBe("");
  expect(bar(0, 2)).toContain("Επιλογή κενών (2)");
  expect(bar(0, 2)).not.toMatch(/Επιλεγμένα|Καθαρισμός επιλογής|Διαγραφή/);
  const selected = bar(3, 0);
  expect(selected).not.toContain("Επιλογή κενών");
  expect(selected).toMatch(/Επιλεγμένα: 3[\s\S]*aria-label="Καθαρισμός επιλογής"[\s\S]*>Διαγραφή…/);
  expect(selected).toContain('data-variant="destructive"');
  const both = bar(3, 2, true);
  expect(both).toMatch(/flex-wrap[\s\S]*Επιλογή κενών \(2\)[\s\S]*justify-between[\s\S]*Επιλεγμένα: 3/);
  expect(both).toMatch(/<button[^>]*disabled=""[^>]*>Επιλογή κενών \(2\)/);
  expect(both).toMatch(/<button[^>]*disabled=""[^>]*>Διαγραφή…/);
});

test("the crate save FAB leaves the crates heading and has trailing scroll space", () => {
  const crates = read("components/library/LibraryCrates.tsx");
  expect(crates).toMatch(/>Crates<\/h2>\s*<\/div>\s*<div className="scroll-fade-y[^\"]*pb-16/);
  expect(crates).toMatch(/<Tip text="Αποθήκευση αναζήτησης ως crate" side="top" off=\{!canSave\}>\s*<button[^>]*disabled=\{!canSave\} onClick=\{onSave\}/);
  expect(crates).toContain('cn(FAB, FAB_PLAIN, "absolute right-3 bottom-2');
});

test("set summaries follow row writes, catalog writes and track removal independently of the filter", () => {
  const list = read("components/ManageSetsList.tsx");
  expect(list).toContain("const events = [SET_CHANGED, SET_CATALOG_CHANGED, TRACKS_REMOVED];");
  expect(list).toContain("window.addEventListener(event, load)");
  expect(list).toContain("}, [shownNow, deleting]);");
  expect(list).toContain("const empties = emptySetIds(shown)");
  expect(list).toContain("const unselectedEmpties = empties.filter(id => !selected.has(id))");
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
