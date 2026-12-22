import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { SaveSearchFab, SoundCloudReviewFab } from "../src/components/library/LibraryActionFabs";
import { LIBRARY_PANEL_TAB_LABELS } from "../src/components/library/LibrarySidePanel";
import { PanelTabs } from "../src/components/library/PanelTabs";
import { Tabs } from "../src/components/ui/tabs";
import { Plus } from "../src/lib/icons";

const noop = () => {};
test("the search-save FAB is absent when the search is blank", () => {
  expect(renderToStaticMarkup(<SaveSearchFab canSave={false} onSave={noop} />)).toBe("");
  const enabled = renderToStaticMarkup(<SaveSearchFab canSave onSave={noop} />);
  expect(enabled).toContain('data-tip="Αποθήκευση αναζήτησης ως crate"');
  expect(enabled).not.toMatch(/ (disabled|title)=/);
  const library = readFileSync(new URL("../src/pages/Library.tsx", import.meta.url), "utf8");
  expect(library).toContain('<SaveSearchFab canSave={Boolean(query.trim())} onSave={saveCrate} />');
  expect(library).not.toContain("library-active-set");
  expect(library).not.toContain("<SetSelect");
});

test("the SoundCloud review FAB shows a badge only when the provider has pending candidates", () => {
  expect(renderToStaticMarkup(<SoundCloudReviewFab pending={0} onReview={noop} />)).toBe("");
  expect(renderToStaticMarkup(<SoundCloudReviewFab pending={7} />)).toBe("");
  const html = renderToStaticMarkup(<SoundCloudReviewFab pending={7} onReview={noop} />);
  expect(html).toContain('aria-label="Έλεγχος SoundCloud"');
  expect(html).toContain("absolute -right-1 -top-1 rounded-full");
  expect(html).toContain(">7</span>");
});

test("the Library keeps the Track editor mounted and Flow Finder is DJ-only", () => {
  const library = readFileSync(new URL("../src/pages/Library.tsx", import.meta.url), "utf8");
  // The hidden column keeps the editor's draft alive.
  expect(library).toMatch(/<div\s+data-library-track-column[\s\S]*?!trackShown && "hidden"[\s\S]*?<aside[\s\S]*?<div aria-busy=\{selectionLoading\}>\s*\{selected \? \(\s*<ProfileEditor/);
  expect(library).not.toContain("<TabsContent");
  // The save footer is therapy's: the DJ profile's rows save at once.
  expect(library).toContain("hidden={!selected || isDj}");
  // The list reloads on the query only, so stripping ?tab= never refetches or clears the selection.
  expect(library).toContain("}, [appliedQuery, load]);");
  expect(library).toContain('next.delete("tab");');
  expect(library.match(/\{isDj && \(/g)).toHaveLength(1);
  // «Flow Finder» is a button among the track card's own, so it exists only with a selected track, and only for a DJ.
  expect(library).toContain('flowFinder={isDj ? { open: drawer === "flow", controls: "library-flow-drawer"');
  expect(library).not.toContain("διάλεξε Track A");
  // The stacked inspector can be revealed and focused from the floating row.
  expect(library).toMatch(/\{!wide && <LibraryActionFab[^>]*controls="library-inspector"[\s\S]*?flushSync\(\(\) => setInspectorHidden\(false\)\)[\s\S]*?scrollIntoView[\s\S]*?focus\(\{ preventScroll: true \}\)/);
  expect(library.indexOf("<ScanMusicFab />")).toBeLessThan(library.indexOf("<PageRail inline={!wide}>"));
  const flow = readFileSync(new URL("../src/components/FlowFinderPanel.tsx", import.meta.url), "utf8");
  // Track A is local: picking or clearing it never loads or ejects a deck.
  expect(flow).not.toContain('load("A"');
  expect(flow).not.toContain("eject(");
});

test("the side panel keeps its four tabs mounted and the toolbar has no toggle for it", () => {
  const library = readFileSync(new URL("../src/pages/Library.tsx", import.meta.url), "utf8");
  const panel = readFileSync(new URL("../src/components/library/LibrarySidePanel.tsx", import.meta.url), "utf8");
  expect([...panel.matchAll(/<TabsContent value="([^"]+)" forceMount tabIndex=\{-1\} className="flex min-h-0 flex-1 flex-col data-\[state=inactive\]:hidden">/g)].map(([, tab]) => tab))
    .toEqual(["filters", "lists", "artists", "history"]);
  // A tab is active only while it shows; the handle shows only while the panel is static.
  for (const tab of ["filters", "lists", "artists", "history"]) expect(panel).toContain(`active={open && tab === "${tab}"}`);
  expect(panel).not.toMatch(/<TabsContent value="crates"|LibraryCratesSets/);
  expect(panel).toContain('className={cn("absolute inset-y-0 -right-1.5 z-30", railed ? "flex" : "hidden lg:flex")}');
  // The narrow overlay takes input over the table's floating controls.
  expect(panel).toContain('absolute inset-y-0 left-0 z-[35]');
  expect(library).toMatch(/data-library-float className="[^"]*z-30/);
  expect(panel).toContain('storageKey: "cm:library-panel-width"');
  // The toolbar's three toggle buttons are gone (the owner, 2026-12-04): the panel's own tabs choose the view and the
  // top bar's button shows and hides it. ?panel= still opens a tab, then leaves the URL.
  expect(library).not.toContain('aria-label="Πλαϊνή στήλη"');
  expect(library).not.toContain("function togglePanel");
  expect(library).not.toContain("aria-expanded={facetPanel.open}");
  // The deck-match chips left the toolbar too: one floating button per deck, both in the floating row at the table's bottom right.
  expect(library).toContain("<DeckMatchFabs query={appliedQuery} onApply={runQuery} />");
  const fabs = readFileSync(new URL("../src/components/library/DeckMatchFabs.tsx", import.meta.url), "utf8");
  expect(fabs).not.toContain("absolute");
  expect(fabs).toContain("aria-pressed={on}");
  // Every floating button has the set mix button's glass (the owner, 2026-12-14): a thin fill with blur at rest, a faint
  // tint under the pointer; a deck filter in the query and an open «Ετικέτες» or «Έτοιμα φίλτρα» button are filled.
  expect(fabs).toContain('rest: "surface-menu border-cm-deck-a/60 text-cm-deck-a hover:border-cm-deck-a hover:bg-cm-deck-a/15"');
  expect(fabs).toContain('on: "border-cm-deck-a bg-cm-deck-a text-black/85"');
  const actions = readFileSync(new URL("../src/components/library/LibraryActionFabs.tsx", import.meta.url), "utf8");
  expect(actions).toContain("aria-expanded:bg-cm-cyan aria-expanded:text-black/85");
  expect(actions).toContain('export const FAB_PLAIN = "surface-menu border-cm-border-hi text-cm-muted hover:border-cm-cyan/40 hover:bg-cm-cyan/12 hover:text-cm-cyan');
  expect(actions).not.toContain("bg-cm-bg-2/85");
  // Each action has its own colour under the pointer (the owner, 2026-12-14: "other colors for variety").
  for (const tone of ['tone="blue"', 'tone="magenta"', 'tone="amber"']) expect(actions).toContain(tone);
  expect(library).toContain('icon={Music2} tone="violet"');
  // «Πίσω στο set που παίζει», alone at the top corner, keeps a cyan outline at rest to stand out.
  const mix = readFileSync(new URL("../src/components/library/SplitMixControls.tsx", import.meta.url), "utf8");
  expect(mix).toContain('"w-10 border-cm-cyan/75 text-cm-cyan hover:border-cm-cyan hover:text-cm-cyan"');
  expect(mix).toContain("cn(FAB, FAB_PLAIN, FAB_TONE.violet");
  expect(mix).toContain("cn(FAB, FAB_PLAIN, FAB_TONE.amber");
  // «Ομαδοποίηση» stands in the table's header row, beside the column controls and apart from them.
  expect(library).toContain("headTools={groupingTool}");
  expect(library).toContain('<SelectTrigger data-head-tool data-grouping={groupValue === "none" ? undefined : ""} aria-label="Ομαδοποίηση"');
  // While a grouping is on, «all open» and «all folded» stand after it, against the table's edge (the owner, 2026-12-11):
  // the column controls come first in the row, the page's tools last.
  expect(library).toContain("{groups && groups.length > 0 && (");
  expect(library).toContain('["expand", "Ανάπτυξη όλων των ομάδων", ChevronsDown, expandAllGroups, foldedCount === 0]');
  expect(library).toContain('["collapse", "Σύμπτυξη όλων των ομάδων", ChevronsUp, collapseAllGroups, foldedCount === groups.length]');
  expect(library).toContain("const expandAllGroups = () => setCollapsedGroups({ key: groupBy, ids: NO_COLLAPSED, open: false });");
  expect(library).toContain("const collapseAllGroups = () => setCollapsedGroups({ key: groupBy, ids: NO_COLLAPSED, open: true });");
  expect(library).toContain("const folding = collapsedGroups.key === groupBy ? collapsedGroups : initialFolding(groupBy);");
  const table = readFileSync(new URL("../src/components/TrackTable.tsx", import.meta.url), "utf8");
  expect(table.indexOf("{headTools}")).toBeGreaterThan(table.indexOf("<ColumnsButton set={columnSet}"));
  expect(library).toContain('next.delete("panel");');
  // An artist's click, plain or with Cmd, starts the new list at its top (the owner, 2026-12-14).
  expect(library).toMatch(/\(name: string, add = false\) => \{\s*tableRef\.current\?\.restoreScroll\(0\);\s*setParams\(searchParams\(artistPickQuery\(appliedQuery, name, add\), viewUsesQuery\)\);/);
  expect(library).toContain('setParams(searchParams(setFieldValues(appliedQuery, "artist", []), viewUsesQuery));');
  const artistsPanel = readFileSync(new URL("../src/components/library/LibraryArtists.tsx", import.meta.url), "utf8");
  // Cmd-click (Ctrl off the Mac) adds; a Mac's Control-click is the menu's. The bar under the list clears.
  expect(artistsPanel).toMatch(/if \(mac && e\.ctrlKey\) return;\s*onOpenArtist\(name, mac \? e\.metaKey : e\.ctrlKey\);/);
  expect(artistsPanel).toContain("<div data-artist-selection-bar");
  expect(artistsPanel).toContain('<Kbd>{isMacPlatform() ? "⌘" : "Ctrl"}</Kbd> κλικ για πολλούς');
  expect(artistsPanel).toContain('aria-label="Καθαρισμός επιλογής" onClick={onClearArtists}');
});

test("PanelTabs sizes its columns and pill from the tab count", () => {
  const tabs = [{ value: "a", label: "Α" }, { value: "b", label: "Β" }, { value: "c", label: "Γ" }, { value: "d", label: "Δ" }];
  const html = renderToStaticMarkup(<Tabs value="c"><PanelTabs tabs={tabs} value="c" ariaLabel="Δοκιμή" /></Tabs>);
  expect(html).toContain('aria-label="Δοκιμή"');
  expect(html).toContain("grid-template-columns:repeat(4, minmax(0, 1fr))");
  expect(html).toContain("width:calc((100% - 6px) / 4);transform:translateX(200%)");
  // An unknown value parks the pill on the first tab.
  expect(renderToStaticMarkup(<Tabs value="x"><PanelTabs tabs={tabs} value="x" ariaLabel="Δοκιμή" /></Tabs>)).toContain("translateX(0%)");
  const library = readFileSync(new URL("../src/pages/Library.tsx", import.meta.url), "utf8");
  expect(library).not.toMatch(/PanelTabs|SIDEBAR_TABS|Καρτέλες εργαλείων/);
  // Only the active tab is a tab stop; the list itself never is (a stale roving stop could switch the tab).
  expect(html).toMatch(/role="tablist"[^>]*tabindex="-1"/);
  expect(html.match(/role="tab"[^>]*tabindex="0"/g)).toHaveLength(1);
  expect(html).toMatch(/role="tab"[^>]*aria-selected="true"[^>]*tabindex="0"/);
});

test("the Track column has no tab row, and the side panel's tabs have icons", () => {
  const library = readFileSync(new URL("../src/pages/Library.tsx", import.meta.url), "utf8");
  expect(library).toMatch(/<aside\s+ref=\{inspectorRef\}\s+id="library-inspector"\s+aria-label="Track"/);
  expect(library).not.toMatch(/data-rail-head|Sets\/Playlist/);
  const panel = readFileSync(new URL("../src/components/library/LibrarySidePanel.tsx", import.meta.url), "utf8");
  for (const icon of ["SlidersHorizontal", "UserRound", "HistoryIcon"]) expect(panel).toContain(`icon: ${icon}, panelName: "`);
  expect(panel).not.toContain('icon: Boxes, panelName: "');
  const tabs = [{ value: "a", label: "Α", icon: Plus }, { value: "b", label: "Β" }];
  const html = renderToStaticMarkup(<Tabs value="a"><PanelTabs tabs={tabs} value="a" ariaLabel="Δοκιμή" /></Tabs>);
  // The icon shows from a 17.5rem row (a 320 px side panel) with tighter, smaller triggers; from 20rem the triggers take their usual size.
  expect(html.match(/<svg/g)).toHaveLength(1);
  expect(html).toContain("hidden size-[11px] shrink-0 @min-[17.5rem]/panel-tabs:block @min-[20rem]/panel-tabs:size-3");
});

test("the Library's left panel has compact tabs: icons, the open tab's caption, and a width down to 270 px", () => {
  const html = renderToStaticMarkup(<Tabs value="artists"><PanelTabs compact tabs={LIBRARY_PANEL_TAB_LABELS} value="artists" ariaLabel="Δοκιμή" /></Tabs>);
  // Only the open tab shows its caption; every tab keeps its name for assistive tech, and a closed one in a tooltip.
  expect(html).toContain(">Καλλιτέχνες</span>");
  expect(html).not.toContain(">Φίλτρα</span>");
  expect(html).not.toContain(">Ιστορικό</span>");
  for (const name of ["Φίλτρα", "Λίστες", "Καλλιτέχνες", "Ιστορικό"]) expect(html).toContain(`aria-label="${name}"`);
  expect(html).not.toContain('aria-label="Crates &amp; sets"');
  expect(html).toContain('data-tip="Φίλτρα"');
  expect(html).not.toContain('data-tip="Καλλιτέχνες"');
  // The pill is as wide as the open tab (the row less three 36 px boxes and 6 px inset) and stands two boxes in.
  expect(html).toContain("width:calc(100% - 114px)");
  expect(html).toContain("translateX(72px)");
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
  const panel = read("../src/components/library/LibrarySidePanel.tsx");
  expect(panel).toContain('<PanelTabs compact tabs={LIBRARY_PANEL_TAB_LABELS} value={tab} ariaLabel="Καρτέλες πλαϊνής στήλης" />');
  expect(panel).toContain("min: LEFT_PANEL_WIDTH,");
  expect(read("../src/lib/pageRail.tsx")).toContain("export const LEFT_PANEL_WIDTH = 270;");
  // Track opens at 330 px, fitting the three «Φωνή» chips on one row.
  expect(read("../src/pages/Library.tsx")).toContain("initial: INSPECTOR_WIDTH,");
  expect(read("../src/lib/pageRail.tsx")).toContain("export const INSPECTOR_WIDTH = 330;");
});
