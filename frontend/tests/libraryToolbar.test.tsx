import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { LibraryToolbarTabHeadings, LibraryToolbarTabPanels } from "../src/components/library/LibraryToolbarTabs";
import { LIBRARY_TOOLBAR_TABS, normalizeToolbarTab, toggleToolbarTab } from "../src/lib/libraryToolbar";
import { DEFAULT_PREFS } from "../src/lib/prefs";

const noop = () => {};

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

test("the heading is a disclosure button that points at its body only while open", () => {
  const open = renderToStaticMarkup(<LibraryToolbarTabHeadings open="presets" onToggle={noop} />);
  expect(open).toMatch(/aria-expanded="true" aria-controls="library-toolbar-presets"/);
  const closed = renderToStaticMarkup(<LibraryToolbarTabHeadings open={null} onToggle={noop} />);
  expect(closed.match(/aria-expanded="false"/g)).toHaveLength(1);
  expect(closed).not.toContain("aria-controls=");
  expect(closed).toContain("Έτοιμα φίλτρα");
  for (const gone of ["Μαζική επεξεργασία", "Εργαλεία συλλογής", "επιλεγμένα"]) expect(closed).not.toContain(gone);
});

test("a body shows only while its section is open, and a section without a body here draws none", () => {
  const panels = { presets: <p>προεπιλογές</p> };
  expect(renderToStaticMarkup(<LibraryToolbarTabPanels open={null} panels={panels} keepMounted={[]} />)).toBe("");
  const presets = renderToStaticMarkup(<LibraryToolbarTabPanels open="presets" panels={panels} keepMounted={[]} />);
  expect(presets).toMatch(/<section id="library-toolbar-presets" aria-label="Έτοιμα φίλτρα" class="[^"]*">/);
  expect(presets).toContain("προεπιλογές");
  expect(renderToStaticMarkup(<LibraryToolbarTabPanels open="presets" panels={{}} keepMounted={[]} />)).toBe("");
});

test("the Library's floating row and the bulk bar that follows the selection", () => {
  const library = readFileSync(new URL("../src/pages/Library.tsx", import.meta.url), "utf8");
  expect(library).toContain('const [toolbarTab, setToolbarTab] = usePref("libraryToolbarTab");');
  expect(library).toContain("onToggle={next => setToolbarTab(toggleToolbarTab(toolbarTab, next))}");
  expect(library).not.toContain('setPref("libraryToolbarTab", "bulk");');
  expect(library).not.toContain("library-bulk-actions");
  // The bulk editor is a floating bar that shows while rows are selected and goes with the selection (the owner,
  // 2026-12-04: no heading opens it any more); it stays mounted while hidden, and its X cancels the selection.
  expect(library).toContain("const bulkShown = selectedIds.size > 0;");
  expect(library).toContain('<section ref={bulkBox} id="library-bulk-bar" aria-label="Μαζική επεξεργασία" hidden={!bulkShown} data-bulk-bar');
  expect(library).toContain('<button type="button" aria-label="Ακύρωση επιλογής" onClick={() => setSelectedIds(new Set())}');
  // A new selection always starts on «Επιλεγμένα», never on «Όλα τα αποτελέσματα».
  expect(library).toContain("useEffect(() => { if (bulkShown) setBulkRequest(n => n + 1); }, [bulkShown]);");
  // Where the nav bar stands at the bottom: 5 px over the dock, centred on the mixer (the page column without one) by a
  // flex zone, never a transform; in the page's root.
  expect(library).toContain('style={{ width: "calc((var(--cm-mixer-left, var(--cm-solid-left, 0px)) + var(--cm-mixer-w, var(--cm-solid-width, 100vw)) / 2) * 2)", bottom: "calc(var(--cm-player-height, 64px) + 5px + var(--cm-dock-clearance, 0px))" }}');
  expect(library).toContain('<div data-bulk-zone className="pointer-events-none fixed left-0 z-40 flex justify-center"');
  const zone = library.slice(library.indexOf("data-bulk-zone"), library.indexOf("document.body,"));
  expect(zone).not.toContain("translate");
  // A mixer with no size leaves no measurements, so the bar falls back to the page column.
  expect(readFileSync(new URL("../src/lib/seeThrough.ts", import.meta.url), "utf8")).toContain("if (box.width <= 0) { for (const name of MIXER_SHAPE) root.removeProperty(name); return; }");
  // The floating row at the table's bottom right: the search, «Ετικέτες» (an icon, its name in a tooltip) and the deck buttons.
  const row = library.slice(library.indexOf("<div data-library-fabs"));
  const order = ["data-library-search", 'aria-label="Ετικέτες"', "<DeckMatchFabs"].map(part => row.indexOf(part));
  expect(order.every((at, i) => at > -1 && (i === 0 || at > order[i - 1]))).toBe(true);
  expect(library).toContain('<Tip side="top" text="Ετικέτες">');
  // The search is a round button until its field has the focus; the field is always in the page, so any focus opens it.
  expect(library).toContain("onFocus={() => setSearchOpen(true)}");
  expect(library).toContain("onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setSearchOpen(false); }}");
  expect(library).toContain('wrapperClassName={searchOpen ? "min-w-0 flex-1" : "w-0 flex-none overflow-hidden opacity-0"}');
  // What the query filters by shows on the closed button too.
  expect(library).toContain('searchOpen ? "hidden max-w-[45%] @min-[28rem]/search:flex" : "ml-2 flex min-w-0"');
  // The layer stands outside the list's J/K area and takes no pointer itself.
  expect(library).toContain('<div data-library-float className="pointer-events-none absolute inset-x-3 z-30 flex flex-col items-center gap-2"');
  // It stands over the bulk bar while that shows, and the table leaves room for both after its last row.
  expect(library).toContain("style={{ bottom: `calc(${bulkShown && bulkHeight ? bulkHeight + 13 : 12}px + var(--cm-dock-clearance, 0px))` }}>");
  expect(library).toContain("endRoom={64 + (bulkShown ? bulkHeight + 1 : 0)}");
  expect(library.indexOf("{floatLayer}")).toBeGreaterThan(library.indexOf("headTools={groupingTool}"));
});
