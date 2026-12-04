import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { LibraryToolbarTabHeadings, LibraryToolbarTabPanels } from "../src/components/library/LibraryToolbarTabs";
import { LIBRARY_TOOLBAR_TABS, normalizeToolbarTab, toggleToolbarTab } from "../src/lib/libraryToolbar";
import { DEFAULT_PREFS } from "../src/lib/prefs";

const noop = () => {};

test("one section open at a time: a heading opens its own, closes the open one, and closes itself", () => {
  expect(toggleToolbarTab(null, "presets")).toBe("presets");
  expect(toggleToolbarTab("presets", "bulk")).toBe("bulk");
  expect(toggleToolbarTab("bulk", "presets")).toBe("presets");
  expect(toggleToolbarTab("bulk", "bulk")).toBeNull();
  // Two sections since 2026-12-01: the library tools moved under the bulk editor, and a stored «tools» reads as all closed.
  expect(LIBRARY_TOOLBAR_TABS).toEqual(["presets", "bulk"]);
  for (const tab of LIBRARY_TOOLBAR_TABS) expect(toggleToolbarTab(tab, tab)).toBeNull();
});

test("the open section is remembered as a pref; anything unknown reads as all closed", () => {
  expect(DEFAULT_PREFS.libraryToolbarTab).toBeNull();
  expect(normalizeToolbarTab("bulk")).toBe("bulk");
  for (const stored of [undefined, null, "", "filters", 3, {}]) expect(normalizeToolbarTab(stored)).toBeNull();
});

test("the headings are disclosure buttons; only the open one points at its body", () => {
  const html = renderToStaticMarkup(<LibraryToolbarTabHeadings open="bulk" onToggle={noop} selectedCount={0} />);
  expect(html.match(/aria-expanded="true"/g)).toHaveLength(1);
  expect(html.match(/aria-expanded="false"/g)).toHaveLength(1);
  expect(html).toMatch(/aria-expanded="true" aria-controls="library-toolbar-bulk"/);
  expect(html.match(/aria-controls=/g)).toHaveLength(1);
  for (const label of ["Έτοιμα φίλτρα", "Μαζική επεξεργασία"]) expect(html).toContain(label);
  expect(html).not.toContain("Εργαλεία συλλογής");
  // No checked rows, no count.
  expect(html).not.toContain("επιλεγμένα");
});

test("checked rows show their count on «Μαζική επεξεργασία», open or closed", () => {
  for (const open of [null, "bulk"] as const) {
    const html = renderToStaticMarkup(<LibraryToolbarTabHeadings open={open} onToggle={noop} selectedCount={1234} />);
    const bulk = html.match(/<button[^>]*data-toolbar-tab="bulk"[^>]*>(?:(?!<\/button>).)*<\/button>/)?.[0] ?? "";
    expect(bulk).toContain('title="1234 επιλεγμένα"');
    expect(bulk).toContain(">1.234</span>");
    expect(bulk).toContain('<span class="sr-only"> επιλεγμένα</span>');
  }
});

test("the bodies share one place: the open one shows, the bulk editor stays mounted while closed, the rest unmount", () => {
  const panels = { presets: <p>προεπιλογές</p>, bulk: <p>μαζική</p> };
  const closed = renderToStaticMarkup(<LibraryToolbarTabPanels open={null} panels={panels} keepMounted={["bulk"]} />);
  expect(closed).toContain("μαζική");
  expect(closed).toMatch(/<section id="library-toolbar-bulk"[^>]*hidden=""/);
  expect(closed).not.toContain("προεπιλογές");

  const presets = renderToStaticMarkup(<LibraryToolbarTabPanels open="presets" panels={panels} keepMounted={["bulk"]} />);
  expect(presets).toMatch(/<section id="library-toolbar-presets" aria-label="Έτοιμα φίλτρα" class="[^"]*">/);
  expect(presets).not.toMatch(/<section id="library-toolbar-presets"[^>]*hidden/);
  expect(presets).toMatch(/<section id="library-toolbar-bulk"[^>]*hidden=""/);
  expect(presets).toContain("προεπιλογές");
});

test("the Library keeps one toolbar state and opens «Μαζική επεξεργασία» from the track menu", () => {
  const library = readFileSync(new URL("../src/pages/Library.tsx", import.meta.url), "utf8");
  expect(library).toContain('const [toolbarTab, setToolbarTab] = usePref("libraryToolbarTab");');
  expect(library).toContain("onToggle={next => setToolbarTab(toggleToolbarTab(toolbarTab, next))}");
  expect(library).toContain('setPref("libraryToolbarTab", "bulk");');
  expect(library).not.toContain("library-bulk-actions");
  // The bulk editor floats over the table, centred above the floating row (the owner, 2026-12-04): the heading and the
  // track menu still open it, it stays mounted while closed, and its own X closes it.
  expect(library).toContain('<section id={toolbarPanelId("bulk")} aria-label="Μαζική επεξεργασία" hidden={toolbarTab !== "bulk"} data-bulk-bar');
  expect(library).toContain("onClick={() => setToolbarTab(null)}");
  expect(library).toContain("keepMounted={[]}");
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
  expect(library).toContain('<div data-library-float className="pointer-events-none absolute inset-x-3 bottom-[calc(0.75rem+var(--cm-dock-clearance,0px))] z-30 flex flex-col items-center gap-2">');
  expect(library.indexOf("{floatLayer}")).toBeGreaterThan(library.indexOf("headTools={groupingTool}"));
});
