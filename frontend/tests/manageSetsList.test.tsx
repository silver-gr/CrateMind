import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { ManageSetRow, ManageSetsList, SetRenameField, SetSelectionBar } from "../src/components/ManageSetsList";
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
  const heading = panel.split('class="relative flex flex-1 flex-col')[0];
  expect(heading).toMatch(/panel-head-edge[^>]*flex-wrap[\s\S]*<h2[^>]*><svg[^>]*tabler-icon-playlist[^>]*size-4[^>]*text-cm-muted[^>]*aria-hidden="true"[\s\S]*Sets<\/h2>/);
  expect(heading).toMatch(/tabler-icon-arrows-up-down[^>]*aria-hidden="true"[\s\S]*aria-label="Ταξινόμηση"/);
  // No «Άνοιγμα σε παράθυρο» (the owner, 2026-12-12), and the list starts under a rounded cap.
  expect(panel).not.toContain("παράθυρο");
  expect(heading).toMatch(/data-list-top="true" class="pointer-events-none absolute inset-x-0 top-full h-4 rounded-t-2xl border-x border-t border-cm-border"/);
  // The two floating buttons are 32 px and their glyphs move.
  expect(panel).not.toMatch(/class="[^"]*\bh-10\b/);
  expect(panel.match(/class="[^"]*\bh-8\b/g) ?? []).toHaveLength(2);
  expect(panel).toContain('d="M12 5l0 14"'); // the animated plus (BarIcons' PLUS), drawn path for path
  expect(panel.match(/data-slot="choice-switch"/g)).toHaveLength(1);
});

test("the dialog places the same sort switch first inside the scrolling list", () => {
  const dialog = read("components/ManageSetsDialog.tsx");
  expect(dialog).toContain("<ManageSetsList dialog={{ open, onOpenChange }}");
  expect(dialog).not.toContain("onCreateSet");
  const list = read("components/ManageSetsList.tsx");
  expect(list).toMatch(/<ArrowUpDown aria-hidden="true"[^>]*\/>\s*<ChoiceSwitch[\s\S]*ariaLabel="Ταξινόμηση"/);
  expect(list).toMatch(/\{mode === "panel" && \(\s*<div className="panel-head-edge[\s\S]*\{sortSwitch\}\s*<\/div>/);
  expect(list).not.toContain("panelHeadingAction");
  expect(list).toMatch(/overflow-y-auto[^>]*>\s*\{dialogLayout && <div[^>]*>\{sortSwitch\}<\/div>\}/);
  expect(list).toContain('<span aria-hidden="true">{sort.desc ? " ↓" : " ↑"}</span>');

  const panes = read("components/library/LibraryCratesSets.tsx");
  expect(panes).toContain('<section aria-label="Sets"');
  expect(panes).toContain("<ManageSetsList active={active} openSetId={activeSetId} onSelectSet={onSelectSet} onCreateSet={onCreateSet}");
  expect(panes).not.toMatch(/panelHeadingAction|ManageSetsDialog|παράθυρο/);
  expect(panes).toContain('className="min-h-0 flex-1 cm-no-scrollbar overflow-y-auto overscroll-y-contain"');
});

test("the popover renders fixed search, descending date and creation above the loading list", () => {
  const html = renderToStaticMarkup(
    <ManageSetsList mode="popover" openSetId={8} onPickSet={noop} onCreated={noop} onChanged={noop} />,
  );
  expect(html).toContain('data-manage-sets="popover"');
  expect(html).toMatch(/<input[^>]*type="search"[^>]*aria-label="Φίλτρο sets"[^>]*placeholder="Αναζήτηση set…"[\s\S]*data-slot="choice-switch"/);
  expect(html).toMatch(/aria-pressed="true"[^>]*>Ημερομηνία<span aria-hidden="true"> ↓<\/span>[\s\S]*aria-pressed="false"[^>]*>Διάρκεια/);
  expect(html).toMatch(/data-set-picker-new[\s\S]*Νέο set[\s\S]*overflow-y-auto[^>]*min-h-40[\s\S]*Φόρτωση sets…/);
  expect(html).not.toMatch(/data-set-fabs|data-set-selection-bar|data-list-top/);
});

const row = (sortKey?: "date" | "duration", data = set) => renderToStaticMarkup(
  <ManageSetRow set={data} current selected sortKey={sortKey} onRenamed={noop} onSelect={noop} />,
);

test("the unsorted row has a truncated title and one inline detail revealed by hover or keyboard focus", () => {
  const html = row();
  // The open set has its bar and its name in cyan, a selected row its fill: two looks (the owner, 2026-12-12).
  expect(html).toMatch(/role="row" aria-selected="true" data-current="true"[^>]*shadow-\[inset_2px_0_0_var\(--color-cm-cyan\)\][^>]*aria-selected:bg-cm-cyan/);
  expect(html).not.toContain("row-current");
  expect(html).toMatch(/font-semibold text-cm-cyan[^>]*>Ένα set για δοκιμή/);
  const plain = renderToStaticMarkup(<ManageSetRow set={set} current={false} selected onRenamed={noop} onSelect={noop} />);
  expect(plain).not.toMatch(/data-current|inset_2px|text-cm-cyan/);
  expect(plain).toContain("aria-selected:bg-cm-cyan/[0.14]");
  expect(html).toMatch(/<button[^>]+aria-current="true"[^>]+aria-labelledby=/);
  expect(html).toMatch(/truncate[^>]*>Ένα set για δοκιμή με μεγάλο όνομα<\/span><span[^>]*hidden[^>]*group-hover\/set-row:block[^>]*focus-visible[^>]*>13 κομμάτια · 1ω 36&#x27; · 11 Δεκ 2026<\/span><\/span>/);
  expect(html).toMatch(/<button[^>]*pointer-events-none size-7 opacity-0[^>]*group-hover\/set-row:pointer-events-auto[^>]*focus-visible[^>]*aria-label="Μετονομασία/);
  expect(html).toContain(`aria-label="Μετονομασία «${set.title}»"`);
  expect(html).toContain('data-tip="Μετονομασία"');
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
  expect(selected).toMatch(/Επιλεγμένα: <strong class="font-bold tabular-nums text-cm-text">3<\/strong>[\s\S]*aria-label="Καθαρισμός επιλογής"[^>]*hover:bg-cm-cyan\/15 hover:text-cm-cyan[\s\S]*tabler-icon-trash[\s\S]*Διαγραφή…/);
  expect(selected).toContain('data-variant="destructive"');
  const both = bar(3, 2, true);
  expect(both).toMatch(/flex-wrap[\s\S]*Επιλογή κενών \(2\)[\s\S]*justify-between[\s\S]*Επιλεγμένα: <strong[^>]*>3</);
  expect(both).toMatch(/<button[^>]*disabled=""[^>]*>Επιλογή κενών \(2\)/);
  expect(both).toMatch(/<button[^>]*disabled=""[^>]*>(?:<svg[\s\S]*?<\/svg>)?Διαγραφή…/);
});

test("Crates uses the crates icon and the save FAB appears only with a usable search", () => {
  const crates = read("components/library/LibraryCrates.tsx");
  expect(crates).toMatch(/<h2[^>]*>\s*<Boxes aria-hidden="true" className="size-4 shrink-0 text-cm-muted" \/>\s*Crates\s*<\/h2>/);
  // «Crates» is the owner's word for them (2026-12-14: a day as «Αναζητήσεις» after the design audit's F08, then back).
  expect(crates).not.toMatch(/Αναζητήσεις|αποθηκευμένες αναζητήσεις|η αναζήτηση «|Επεξεργασία αναζήτησης/);
  expect(crates).toMatch(/\{canSave && \(\s*<Tip text="Αποθήκευση αναζήτησης ως crate" side="top">\s*<button type="button" \{\.\.\.saveGlyph\.hover\} onClick=\{\(\) => \{ saveGlyph\.play\(\); onSave\(\); \}\}/);
  expect(crates).toContain("data-list-top");
  expect(crates).not.toContain("disabled={!canSave}");
  expect(read("pages/Library.tsx")).toContain("canSave: Boolean(query.trim())");
  expect(crates).toContain('cn(FAB, FAB_PLAIN, FAB_TONE.magenta, FAB_SMALL, "absolute right-3 bottom-2 z-10 w-8")');
});

test("the sets grid has only row dividers and neither list reserves room under the rows", () => {
  const list = read("components/ManageSetsList.tsx");
  const scrolling = list.split('data-set-fabs')[0].split('scroll-fade-y')[1];
  expect(scrolling).toContain('className="divide-y divide-cm-contrast/8"');
  expect(scrolling).not.toMatch(/\bborder\b|\brounded-|\b(?:scroll-)?pb-16\b/);
  expect(read("components/library/LibraryCrates.tsx")).not.toMatch(/\b(?:scroll-)?pb-16\b/);
});

test("inline rename isolates the input from row activation and leaves Escape in the dialog", () => {
  const html = renderToStaticMarkup(<SetRenameField set={set} onClose={noop} onRenamed={noop} />);
  expect(html).toMatch(/data-set-rename-field[\s\S]*<input[^>]*aria-label="Νέο όνομα set"[^>]*value="Ένα set για δοκιμή με μεγάλο όνομα"/);
  const list = read("components/ManageSetsList.tsx");
  expect(list).not.toContain("RenameSetDialog");
  expect(list).toMatch(/input.current\?\.focus\(\);\s*input.current\?\.select\(\);/);
  expect(list).toMatch(/event.key === "F2"[\s\S]*?setEditing\(true\)/);
  expect(list).toMatch(/\{editing \? \([\s\S]*?<SetRenameField[\s\S]*?\) : \([\s\S]*?<button ref=\{rowButton\}/);
  expect(list).toContain('event.target.closest("[data-set-rename-field]")) event.preventDefault()');
  expect(list).toMatch(/onClick=\{event => event.stopPropagation\(\)\}[\s\S]*onKeyDown=\{event => \{\s*event.stopPropagation\(\)/);
});

test("the editor submits on Enter and blur, cancels on Escape and stays open on failure", () => {
  const editor = read("components/ManageSetsList.tsx").split("export function ManageSetRow")[0];
  expect(editor).toMatch(/event.key === "Enter"[^\n]*\n\s*event.preventDefault\(\);\s*void finish\(input.current.value, true\)/);
  expect(editor).toMatch(/event.key === "Escape"[^\n]*\n\s*event.preventDefault\(\);\s*void finish\(null, true\)/);
  expect(editor).toContain("if (!event.currentTarget.contains(event.relatedTarget) && input.current) void finish(input.current.value, false);");
  expect(editor).toMatch(/if \(submission.current\) return submission.current;\s*setSaving\(true\);\s*submission.current = submitSetRename/);
  expect(editor).toMatch(/if \(result.status === "failed"\) \{\s*toast.error\("Δεν ήταν δυνατή η μετονομασία του set", \{ description: result.message \}\);\s*setSaving\(false\);\s*submission.current = null;\s*return null;\s*\}\s*onClose\(/);
  expect(editor).toContain("return result.set.title;");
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
  expect(list).toMatch(/function renameComplete\(renamed: DJSet\)[\s\S]*?onChanged\(\[\]\)/);
  expect(read("lib/api.ts")).toMatch(/renameSet: \(id: number, title: string\) =>\s*req<DJSet>[^\n]*\.then\(announceSetCatalogChanged\)/);
});

test("the Library's successful crate save and active set selection are wired to the left panel", () => {
  const page = read("pages/Library.tsx");
  expect(page).toMatch(/await api.createSearch[\s\S]+setCrateRevision[\s\S]+setPref\("libraryFacetPanel", \{ \.\.\.getPref\("libraryFacetPanel"\), open: true, tab: "crates" \}\)/);
  expect(page).toContain("onSelectSet: chooseActiveSet");
  expect(page).toContain('const chooseActiveSet = useCallback((id: number) => setPref("setsLastId", id), []);');
});
