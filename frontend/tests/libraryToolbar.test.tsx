import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { LIBRARY_TOOLBAR_TABS, normalizeToolbarTab, toggleToolbarTab } from "../src/lib/libraryToolbar";
import { DEFAULT_PREFS } from "../src/lib/prefs";


test("one section is left: its heading opens it and closes it", () => {
  expect(toggleToolbarTab(null, "presets")).toBe("presets");
  // «Μαζική επεξεργασία» left the toolbar on 2026-12-04 (a floating bar that follows the selection); the library tools on 2026-12-01.
  expect(LIBRARY_TOOLBAR_TABS).toEqual(["presets"]);
  for (const tab of LIBRARY_TOOLBAR_TABS) expect(toggleToolbarTab(tab, tab)).toBeNull();
});

test("the open section is remembered as a pref; anything unknown reads as all closed", () => {
  expect(DEFAULT_PREFS.libraryToolbarTab).toBeNull();
  expect(normalizeToolbarTab("presets")).toBe("presets");
  // A stored «bulk» or «tools» is a section that no longer exists.
  for (const stored of [undefined, null, "", "bulk", "tools", "filters", 3, {}]) expect(normalizeToolbarTab(stored)).toBeNull();
});

test("the Library's floating row and the bulk bar that follows the selection", () => {
  const library = readFileSync(new URL("../src/pages/Library.tsx", import.meta.url), "utf8");
  expect(library).toContain('const [toolbarTab, setToolbarTab] = usePref("libraryToolbarTab");');
  // «Έτοιμα φίλτρα» is a floating button that opens its bar over the row (the toolbar's heading before).
  expect(library).toMatch(/\{\.\.\.presetsGlyph\.hover\} onClick=\{\(\) => \{ presetsGlyph\.play\(\); setToolbarTab\(toggleToolbarTab\(toolbarTab, "presets"\)\); \}\}\s+className=\{cn\(FAB, FAB_PLAIN, "w-10"\)\}/);
  expect(library).toContain('<section id="library-presets-bar" aria-label="Έτοιμα φίλτρα" data-presets-bar style={{ marginBottom: bulkShown ? searchLift + 40 : 0 }}');
  // Nothing stands over the table but a notice that has something to say.
  expect(library).toContain('<div data-library-notices className="bg-cm-bg-2/40 px-3 py-2 empty:hidden [&>*:first-child]:mt-0">');
  for (const gone of ["LibraryToolbarTabHeadings", "@container/toolbar", "toolbarRef"]) expect(library).not.toContain(gone);
  expect(library).not.toContain('setPref("libraryToolbarTab", "bulk");');
  expect(library).not.toContain("library-bulk-actions");
  // The bulk editor is a floating bar that shows while rows are selected and goes with the selection (the owner,
  // 2026-12-04: no heading opens it any more); it stays mounted while hidden, and its X cancels the selection.
  // Never over a view drawn in the table's place: the selection waits for the return to the table.
  expect(library).toContain("const bulkShown = selectedIds.size > 0 && !inView;");
  expect(library).toContain('<section ref={bulkBox} id="library-bulk-bar" aria-label="Μαζική επεξεργασία" hidden={!bulkShown} data-bulk-bar');
  expect(library).toContain('<button type="button" aria-label="Ακύρωση επιλογής" onClick={() => setSelectedIds(new Set())}');
  // A new selection always starts on «Επιλεγμένα», never on «Όλα τα αποτελέσματα».
  expect(library).toContain("useEffect(() => { if (bulkShown) setBulkRequest(n => n + 1); }, [bulkShown]);");
  // Where the nav bar stands at the bottom: 5 px over the dock, centred on the mixer (the page column without one) by a
  // flex zone, never a transform; in the page's root.
  // The zone's style (the mixer's centre) is `MIXER_ZONE`; while the active set stands beside the table it centres on the part.
  expect(library).toContain('const MIXER_ZONE = { width: "calc((var(--cm-mixer-left, var(--cm-solid-left, 0px)) + var(--cm-mixer-w, var(--cm-solid-width, 100vw)) / 2) * 2)", bottom: `calc(var(--cm-player-height, 64px) + 5px + ${NAV_RISE})` };');
  // Over a nav bar pinned at the bottom both stand over the bar's top (55 px over the dock) as they stand over the dock.
  expect(library).toContain('const NAV_RISE = "max(0px, calc(var(--cm-dock-clearance, 0px) - 17px))";');
  expect(library).toContain("style={{ bottom: `calc(12px + ${NAV_RISE})` }}>");
  expect(library).toContain('<div data-bulk-zone className="pointer-events-none fixed left-0 z-40 flex justify-center"');
  const zone = library.slice(library.indexOf("data-bulk-zone"), library.indexOf("document.body,"));
  expect(zone).not.toContain("translate");
  // A mixer with no size leaves no measurements, so the bar falls back to the page column.
  expect(readFileSync(new URL("../src/lib/seeThrough.ts", import.meta.url), "utf8")).toContain("if (box.width <= 0) { for (const name of MIXER_SHAPE) root.removeProperty(name); return; }");
  // The floating row at the table's bottom right: the search, «Ετικέτες» (an icon, its name in a tooltip) and the deck buttons.
  const row = library.slice(library.indexOf("data-library-fabs className"));
  const order = ["data-library-search", 'aria-label="Έτοιμα φίλτρα"', 'aria-label="Ετικέτες"', "<DeckMatchFabs", "data-library-tools"].map(part => row.indexOf(part));
  expect(order.every((at, i) => at > -1 && (i === 0 || at > order[i - 1]))).toBe(true);
  expect(library).toContain('<Tip side="top" text="Ετικέτες">');
  // The search is a round button until its field has the focus; the field is always in the page, so any focus opens it.
  expect(library).toContain("onFocus={() => setSearchOpen(true)}");
  expect(library).toContain("onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setSearchOpen(false); }}");
  expect(library).toContain('wrapperClassName={searchOpen ? "min-w-0 flex-1" : "w-0 flex-none overflow-hidden opacity-0"}');
  // The closed button has no native tooltip, and with a value an X that clears the search in place: it never takes
  // the focus (which would open the field) and its click does not reach the button's own (the owner, 2026-12-11).
  expect(library).not.toContain('title={searchOpen ? undefined');
  expect(library).toContain('{!searchOpen && query.trim() !== "" && (');
  expect(library).toMatch(/data-search-clear aria-label="Καθαρισμός αναζήτησης"\s+onMouseDown=\{event => event\.preventDefault\(\)\}\s+onClick=\{event => \{ event\.stopPropagation\(\); runQuery\(""\); \}\}/);
  // What the query filters by shows on the closed button too.
  expect(library).toContain('searchOpen ? "hidden max-w-[45%] @min-[28rem]/search:flex" : "ml-2 flex min-w-0"');
  // The layer stands outside the list's J/K area and takes no pointer itself.
  expect(library).toContain('<div ref={floatBox} data-library-float className="pointer-events-none absolute inset-x-3 z-30 flex flex-col items-end gap-2"');
  // While the bulk bar shows only the search stands a row higher, over that bar; the other buttons keep their place.
  expect(library).toContain('bulkShown && "absolute right-0 bottom-full", bulkShown && searchOpen && "left-0")}');
  expect(library).toContain("const searchLift = Math.max(8, bulkHeight - 39);");
  // The bulk bar and the row share the row: the bar moves left by what the row's leftmost button needs (the open tools
  // bar pushes the others left), measured from its zone and never past the table's left edge; still no transform.
  expect(library).toContain("setBulkShift(Math.max(0, Math.min(need, room)));");
  expect(library).toContain("style={bulkShift ? { marginRight: bulkShift * 2 } : undefined}");
  // The filters bar keeps its chips against the right edge, over the buttons; the tools bar has the bars' corner.
  expect(library).toContain("pointer-events-auto flex max-w-full flex-wrap items-center justify-end gap-1.5 rounded-2xl");
  expect(library).toContain('<div data-tools-bar className={cn("invisible flex h-10 max-w-0 items-center gap-2 overflow-hidden rounded-2xl border');
  expect(library).toContain("endRoom={24 + Math.max(40, floatHeight) + (bulkShown ? 40 + searchLift : 0)}");
  // The tools: four controls in a bar that opens beside its button under the pointer, while one of its lists is open,
  // or after a press; closed, they are out of reach.
  const tools = library.slice(library.indexOf("data-library-tools"), library.indexOf("  const countNote"));
  expect(tools).toContain("<LibraryTools");
  expect(tools).toMatch(/aria-expanded=\{toolsPinned\}\s+\{\.\.\.toolsGlyph\.hover\} onClick=\{\(\) => \{ toolsGlyph\.play\(\); setToolsPinned\(on => !on\); \}\}/);
  for (const part of ["invisible", "max-w-0", "group-hover/tools:visible", "group-has-[[aria-expanded=true]]/tools:visible"]) expect(tools).toContain(part);
  // The count stands in the table's first column head, the list's keys at the table's top right under the head row.
  expect(library).toContain("trackHeadNote={countNote}");
  expect(library).toContain('<span aria-hidden data-list-keys className="pointer-events-none absolute top-11 right-5 z-20 hidden');
  expect(readFileSync(new URL("../src/components/TrackTable.tsx", import.meta.url), "utf8")).toContain('{c.id === "track" && trackHeadNote}');
  expect(library.indexOf("{floatLayer}")).toBeGreaterThan(library.indexOf("headTools={groupingTool}"));
});
