import { expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { LibraryViewSwitch } from "../src/components/library/LibraryViewSwitch";
import { ViewHead } from "../src/components/library/ViewHead";
import { energyMapTitle } from "../src/lib/energyMapAxes";
import { AudioWaveform, ChartLine, Clusters, Copy, ClipboardCheck, Heart, ListMusic, Piano, Puzzle, Replace, Tags, TextSpellcheck, Zap } from "../src/lib/icons";
import { isLibraryDrawerPart, LIBRARY_PARTS } from "../src/lib/libraryParts";
import { isPaneDrawerId } from "../src/lib/librarySplit";
import { TABLE_VIEW_LABEL, libraryView, libraryViews, narrowQuery, queryHasLimit, viewFromLibraryHref, viewHref } from "../src/lib/libraryViews";
import { isLibraryPanelTab } from "../src/lib/prefs";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

function expectBarButtonLook(button: string) {
  const classes = /class="([^"]+)"/.exec(button)?.[1] ?? "";
  // A 6 px inset on each side of the 40 px wide slot leaves the same 28 px highlight as the title bar.
  // 28 px tall slots: the lit boxes touch, with no gap between the icons (the owner, 2026-12-12).
  for (const style of ["h-7", "w-10", "before:inset-x-1.5", "before:inset-y-0", "before:rounded-md", "text-cm-muted", "hover:text-cm-text",
    "hover:before:bg-cm-contrast/10", "aria-pressed:text-cm-cyan", "aria-pressed:before:bg-cm-cyan/15",
    "aria-pressed:hover:before:bg-cm-cyan/25", "focus-visible:before:outline-2", "focus-visible:before:outline-cm-cyan"]) {
    expect(classes.split(" ")).toContain(style);
  }
  expect(classes).not.toMatch(/border|shadow|ring-/);
  expect(button).toMatch(/><svg [^>]+class="relative mx-auto size-\[18px\]"[^>]*>.*<\/svg><\/button>$/);
}

test("each profile has its own views, in the switcher's order", () => {
  // In the DJ profile the tags stay the Library's «Ετικέτες» drawer; therapy has no key or phrase screen.
  expect(libraryViews("dj").map(view => view.id)).toEqual(["lists", "energy", "key", "gaps", "phrases", "families", "stats", "names", "duplicates", "replace"]);
  expect(libraryViews("therapy").map(view => view.id)).toEqual(["lists", "energy", "tags", "families", "names", "duplicates", "replace"]);
  expect(libraryViews("dj").map(view => view.label)).toEqual(["Λίστες και Likes", "Χάρτες ενέργειας", "Αρμονία", "Κενά συλλογής", "Δομή και φράσεις", "Οικογένειες ήχου", "Στατιστικά DJ", "Καθαρισμός ονομάτων", "Διπλότυπα", "Λίστα αντικατάστασης"]);
  expect(libraryViews("dj").map(view => view.short)).toEqual(["Λίστες", "Ενέργεια", "Αρμονία", "Κενά", "Δομή", "Ήχος", "Στατιστικά", "Ονόματα", "Διπλότυπα", "Ποιότητα"]);
  expect(libraryViews("therapy").map(view => view.short)).toEqual(["Λίστες", "Συναίσθημα", "Ετικέτες", "Ήχος", "Ονόματα", "Διπλότυπα", "Ποιότητα"]);
  // The energy view is named as the page was, per profile.
  for (const profile of ["dj", "therapy"] as const) expect(libraryViews(profile).find(view => view.id === "energy")?.label).toBe(energyMapTitle(profile));
  expect(TABLE_VIEW_LABEL).toBe("Tracks");
});

test("the views and parts use the Library's icon vocabulary", () => {
  expect(libraryViews("dj").map(view => view.icon)).toEqual([Heart, Zap, Piano, Puzzle, AudioWaveform, Clusters, ChartLine, TextSpellcheck, Copy, Replace]);
  expect(libraryViews("therapy").map(view => view.icon)).toEqual([Heart, Zap, Tags, Clusters, TextSpellcheck, Copy, Replace]);
  expect(LIBRARY_PARTS.find(part => part.id === "tag")?.icon).toBe(ClipboardCheck);
  expect(LIBRARY_PARTS.find(part => part.id === "set")?.icon).toBe(ListMusic);
});

test("a view keeps its old address, and only five of them read the Library's search", () => {
  const all = [...libraryViews("dj"), ...libraryViews("therapy")];
  const routes = Object.fromEntries(all.map(view => [view.id, view.route]));
  expect(routes).toEqual({
    lists: "/lists", energy: "/energy-maps", key: "/key-harmony", gaps: "/collection-gaps", tags: "/tag-cloud", phrases: "/phrase-finder", families: "/sound-families", stats: "/dj-stats", names: "/names", duplicates: "/duplicates",
    replace: "/replace-list",
  });
  expect([...new Set(all.filter(view => view.usesQuery).map(view => view.id))].sort()).toEqual(["energy", "families", "gaps", "key", "phrases", "tags"]);
  // One word of at most 10 letters, as the nav bar's captions were.
  for (const view of all) expect(view.short).toMatch(/^\S{1,10}$/);
});

test("?view= names a view only when the profile has it; anything else is the table", () => {
  expect(libraryView("energy", "dj")).toBe("energy");
  expect(libraryView("phrases", "dj")).toBe("phrases");
  expect(libraryView("stats", "dj")).toBe("stats");
  expect(libraryView("tags", "therapy")).toBe("tags");
  for (const none of [null, undefined, "", "table", "Energy", "flow", "energy ", "constructor"]) {
    expect(libraryView(none, "dj")).toBe("table");
    expect(libraryView(none, "therapy")).toBe("table");
  }
  // An id the profile hides.
  expect(libraryView("tags", "dj")).toBe("table");
  expect(libraryView("key", "therapy")).toBe("table");
  expect(libraryView("phrases", "therapy")).toBe("table");
  expect(libraryView("stats", "therapy")).toBe("table");
});

test("a view's address and a narrowed search", () => {
  expect(viewHref("energy")).toBe("/library?view=energy");
  expect(viewHref("names", "  ")).toBe("/library?view=names");
  expect(new URLSearchParams(viewHref("key", "energy:7-8 artist:\"A & B\"").split("?")[1]).get("q")).toBe("energy:7-8 artist:\"A & B\"");
  expect(new URLSearchParams(viewHref("key", "bpm:140-150").split("?")[1]).get("view")).toBe("key");
  expect(narrowQuery("", "key:8A")).toBe("key:8A");
  expect(narrowQuery("   ", "key:8A")).toBe("key:8A");
  expect(narrowQuery("status:approved", "key:8A")).toBe("status:approved key:8A");
  expect(narrowQuery(" energy:7-8  ", "tag:acid")).toBe("energy:7-8 tag:acid");
  // A dangling OR is dropped, so the term is never joined to the search's last term.
  expect(narrowQuery("role:peak OR", "key:8A")).toBe("role:peak key:8A");
  expect(narrowQuery("OR", "key:8A")).toBe("key:8A");
  expect(narrowQuery("role:peak OR energy:9+", "key:8A")).toBe("role:peak OR energy:9+ key:8A");
  expect(narrowQuery("COLOR", "key:8A")).toBe("COLOR key:8A");
});

test("from the Library, the palette opens a view on the Library's search; elsewhere it keeps the old address", () => {
  expect(viewFromLibraryHref("/energy-maps", "/library", "?q=status%3Aapproved&tab=crates&section=answers"))
    .toBe("/library?q=status%3Aapproved&tab=crates&view=energy");
  expect(viewFromLibraryHref("/key-harmony", "/library", "?view=energy&q=a")).toBe("/library?view=key&q=a");
  expect(viewFromLibraryHref("/names", "/library", "")).toBe("/library?view=names");
  expect(viewFromLibraryHref("/energy-maps", "/dashboard", "?q=x")).toBe("/energy-maps");
  expect(viewFromLibraryHref("/sets", "/library", "?q=x")).toBe("/sets");
  expect(read("../src/components/CommandPalette.tsx")).toContain("navigate(viewFromLibraryHref(to, here.pathname, here.search))");
});

function followLink(search: string) {
  const library = read("../src/pages/Library.tsx");
  const transpile = new Bun.Transpiler({ loader: "ts" });
  const closePane = library.indexOf("const closePane =");
  const openers = transpile.transformSync([
    library.slice(library.indexOf("const focusPaneToggle ="), library.indexOf("const showSets =", closePane)),
    library.slice(library.indexOf("const showSets ="), library.indexOf("const openPageDrawer =")),
    library.slice(library.indexOf("const openPageDrawer ="), library.indexOf("  useEffect(() => {\n    if (!splitPref")),
  ].join("\n"));
  const oneTimeLink = transpile.transformSync(library.slice(library.indexOf("const tabParam ="), library.indexOf("// The open track,")));
  let params = new URLSearchParams(search);
  const prefs: Record<string, unknown> = {
    librarySplit: false, librarySplitPart: "tag", libraryInspectorHidden: true,
    libraryFacetPanel: { open: false, collapsed: ["genre"], tab: "filters" },
  };
  const actions: unknown[][] = [];
  const record = (name: string) => (value: unknown) => actions.push([name, value]);
  const run = new Function("scope", `
    const { document, params, getPref, setPref, setParams, select, setKeep, setDrawer, setPaneDrawer,
      setCratesMounted, setPickerPending, setRevealing, isLibraryDrawerPart, isLibraryPanelTab, isPaneDrawerId } = scope;
    const paneDrawerRef = { current: null };
    const useCallback = callback => callback;
    const useEffect = callback => callback();
    ${openers}
    ${oneTimeLink}
  `);
  const setParams = mock((update: (current: URLSearchParams) => URLSearchParams, _options: { replace: boolean }) => {
    params = update(params);
  });
  run({
    document: { activeElement: null }, params, getPref: (key: string) => prefs[key],
    setPref: (key: string, value: unknown) => { prefs[key] = value; }, setParams,
    select: record("track"), setKeep: record("keep"), setDrawer: record("page drawer"),
    setPaneDrawer: record("pane drawer"), setCratesMounted: record("crates mounted"),
    setPickerPending: record("picker pending"), setRevealing: record("reveal"),
    isLibraryDrawerPart, isLibraryPanelTab, isPaneDrawerId,
  });
  expect(setParams).toHaveBeenCalledTimes(1);
  expect(setParams).toHaveBeenCalledWith(expect.any(Function), { replace: true });
  return { actions, prefs, search: params.toString() };
}

test("legacy crate links open Crates in Sets and keep the query", () => {
  for (const link of ["tab=crates&q=x", "panel=crates&q=x"]) {
    const outcome = followLink(link);
    expect(outcome.search).toBe("q=x");
    expect(outcome.prefs.librarySplit).toBe(true);
    expect(outcome.prefs.librarySplitPart).toBe("set");
    expect(outcome.prefs.libraryFacetPanel).toEqual({ open: false, collapsed: ["genre"], tab: "filters" });
    expect(outcome.actions).toContainEqual(["pane drawer", "crates"]);
  }
});

test("one-time links select Track, apply pane and picker requests, then give the page drawer and left panel their turn", () => {
  const outcome = followLink("track=21&show=1&pane=analysis&tab=sets&drawer=status&panel=history&q=x&view=key");
  expect(outcome.prefs.libraryInspectorHidden).toBe(false);
  expect(outcome.prefs.librarySplit).toBe(true);
  expect(outcome.prefs.librarySplitPart).toBe("set");
  expect(outcome.prefs.libraryFacetPanel).toEqual({ open: true, collapsed: ["genre"], tab: "history" });
  expect(outcome.search).toBe("q=x");
  expect(outcome.actions).toEqual([
    ["keep", "right"], ["track", 21], ["reveal", { id: 21, stale: null }],
    ["keep", "right"], ["page drawer", null], ["pane drawer", "analysis"],
    ["keep", "right"], ["picker pending", true], ["pane drawer", null], ["page drawer", "status"], ["keep", "left"],
  ]);
});

test("saving a crate only opens its drawer when Sets is still visible at completion", async () => {
  const library = read("../src/pages/Library.tsx");
  const code = new Bun.Transpiler({ loader: "ts" }).transformSync(
    library.slice(library.indexOf("async function saveNamedAction("), library.indexOf("  // J/K navigation")),
  );
  const makeSave = new Function("scope", `
    const { api, bumpMembership, openPane, setCrateQuery, setCrateRevision, setPaneShown, setPref, setSavingName, toast } = scope;
    const crateQuery = "bpm:140", nameInput = " Warmup ", savingName = false;
    ${code}
    return saveNamedAction;
  `);
  for (const [before, after] of [[false, false], [true, false], [true, true]]) {
    const pending = Promise.withResolvers<void>();
    const api = { createSearch: mock(() => pending.promise) };
    const toast = { success: mock(), error: mock() };
    const openPane = mock();
    const setPref = mock();
    const setCrateRevision = mock();
    const bumpMembership = mock();
    const setPaneShown = { current: before };
    const save = makeSave({
      api, toast, openPane, setPref, setCrateRevision, bumpMembership, setPaneShown, setCrateQuery: mock(), setSavingName: mock(),
    });
    const saving = save({ preventDefault: mock() });
    expect(api.createSearch).toHaveBeenCalledWith("Warmup", "bpm:140");
    expect(openPane).not.toHaveBeenCalled();
    setPaneShown.current = after;
    pending.resolve();
    await saving;
    expect(toast.success).toHaveBeenCalledTimes(1);
    expect(setCrateRevision).toHaveBeenCalledTimes(1);
    expect(bumpMembership).toHaveBeenCalledTimes(1);
    expect(setPref).not.toHaveBeenCalled();
    expect(openPane.mock.calls).toEqual(after ? [["crates"]] : []);
  }
});

test("a search with limit: is named, so the views can say a click may show more than they counted", () => {
  for (const yes of ["limit:50", "sort:-added limit:50", "LIMIT:5 energy:7-8", "-limit:3"]) expect(queryHasLimit(yes)).toBe(true);
  for (const no of ["", "energy:7-8", "limit:0", "limit:abc", "nolimit:5", "\"limit:5x\""]) expect(queryHasLimit(no)).toBe(false);
  for (const file of ["EnergyMaps", "KeyHarmony"]) expect(read(`../src/pages/${file}.tsx`)).toContain("queryHasLimit(query)");
});

test("the switcher is one bare vertical ChoiceSwitch: «Tracks», then the profile's views, each named in full", () => {
  const noPartsOpen = { drawer: null, split: null, onPartToggle: () => {} };
  const html = renderToStaticMarkup(<LibraryViewSwitch value="key" profile="dj" onChange={() => {}} {...noPartsOpen} />);
  const views = html.split('<div role="group" aria-label="Πάνελ συλλογής"')[0];
  expect(html).toContain('data-slot="choice-switch"');
  expect(html).toContain('aria-label="Προβολή συλλογής"');
  expect(views.match(/<button/g)).toHaveLength(11);
  expect(views.match(/aria-pressed="true"/g)).toHaveLength(1);
  const checkButton = (button: string, label: string) => {
    expect(button).toContain(`aria-label="${label}"`);
    expect(button).toContain(`data-tip="${label}"`);
    expectBarButtonLook(button);
  };
  for (const [i, button] of [...views.matchAll(/<button[^>]*>.*?<\/button>/g)].entries()) {
    checkButton(button[0], [TABLE_VIEW_LABEL, ...libraryViews("dj").map(view => view.label)][i]);
  }
  expect(views).not.toContain("flex-wrap");
  // Only the views scroll in a short column. The panel toggles stay under the scroller.
  expect(views).toContain('<div class="flex h-full min-h-0 w-10 shrink-0 flex-col justify-end pb-2">');
  expect(views).toContain('<div data-library-view-scroll="true" class="flex min-h-0 shrink flex-col overflow-x-hidden overflow-y-auto [scrollbar-width:none] [&amp;::-webkit-scrollbar]:hidden">');
  const therapy = renderToStaticMarkup(<LibraryViewSwitch value="table" profile="therapy" onChange={() => {}} {...noPartsOpen} />);
  const therapyButtons = [...therapy.split('<div role="group" aria-label="Πάνελ συλλογής"')[0].matchAll(/<button[^>]*>.*?<\/button>/g)];
  expect(therapyButtons).toHaveLength(8);
  for (const [i, button] of therapyButtons.entries()) {
    checkButton(button[0], [TABLE_VIEW_LABEL, ...libraryViews("therapy").map(view => view.label)][i]);
  }
  expect(therapy).not.toContain("Δομή και φράσεις");
  const source = read("../src/components/library/LibraryViewSwitch.tsx");
  expect(source).toContain("<ChoiceSwitch ");
  expect(source).toContain('size="icon" orientation="vertical" bare');
  expect(source).toContain('<Tip text={label} side="right">');
  expect(read("../src/components/ui/ChoiceSwitch.tsx")).toContain("if (!group || bareVerticalIcon) return undefined;");
});

test("the fixed parts sit below the views across a divider in both profiles, with one shared split", () => {
  for (const profile of ["dj", "therapy"] as const) {
    for (const split of [null, "tag", "set"] as const) {
      const html = renderToStaticMarkup(<LibraryViewSwitch value="energy" profile={profile} onChange={() => {}}
        drawer="continue" split={split} onPartToggle={() => {}} />);
      const parts = html.slice(html.indexOf("data-library-parts"));
      // Two dividers (the owner, 2026-12-12): a short line with sharp ends above the four, a fading one between the pairs.
      // 5 px between the icons (the owner, 2026-12-12).
      expect(parts).toContain('class="mt-2 flex shrink-0 flex-col items-center gap-[5px]"><span aria-hidden="true" data-library-parts-rule="true" class="mb-[3px] h-px w-6 shrink-0 bg-cm-contrast/25"></span>');
      expect([...parts.matchAll(/data-library-part-toggle="([^"]+)"/g)].map(([, id]) => id)).toEqual(["status", "continue", "tag", "set"]);
      expect(parts.match(/data-library-parts-divider=/g)).toHaveLength(1);
      expect(parts).toMatch(/data-library-part-toggle="continue".*?<\/button><span aria-hidden="true" data-library-parts-divider="true" class="h-px w-5 shrink-0 bg-linear-to-r from-transparent via-cm-contrast\/15 to-transparent"><\/span><button[^>]*data-library-part-toggle="tag"/);
      for (const [id, label, pressed] of [
        ["status", "Κατάσταση συλλογής", false],
        ["continue", "Συνέχεια: πρόσφατα φορτωμένα και παιγμένα", true],
        ["tag", "Χαρακτηρισμός tracks δίπλα στα Αρχεία", split === "tag"],
        ["set", "Ενεργό set δίπλα στα Αρχεία", split === "set"],
      ]) {
        const button = parts.match(new RegExp(`<button[^>]*data-library-part-toggle="${id}"[^>]*>.*?</button>`))?.[0] ?? "";
        expect(button).toContain(`aria-label="${label}"`);
        expect(button).toContain(`data-tip="${label}"`);
        expect(button).toContain(`aria-pressed="${pressed}"`);
        expectBarButtonLook(button);
      }
    }
  }
});

test("a view's head: title, count, subtitle and actions, inset as the views' bodies", () => {
  const html = renderToStaticMarkup(<ViewHead title="Διπλότυπα" count="12 ομάδες" subtitle="Υπότιτλος" actions={<button type="button">Έλεγχος</button>} />);
  expect(html).toContain("px-6");
  expect(html).toContain('<h1 class="min-w-0 truncate text-ui leading-5 font-semibold text-cm-text">Διπλότυπα</h1>');
  expect(html).toContain("12 ομάδες");
  expect(html).toContain("Υπότιτλος");
  expect(html).toContain("Έλεγχος");
  const bare = renderToStaticMarkup(<ViewHead title="Αρμονία" />);
  expect(bare).not.toContain("data-view-count");
  expect(bare).not.toContain("data-view-actions");
  expect(bare).not.toContain("<p");
});

test("the ten page files are the view bodies, loaded when first shown", () => {
  const body = read("../src/components/library/LibraryViewBody.tsx");
  for (const [id, file] of Object.entries({ energy: "EnergyMaps", key: "KeyHarmony", gaps: "CollectionGaps", tags: "TagCloud", phrases: "PhraseFinder", families: "SoundFamilies", stats: "DjStats", names: "Names", duplicates: "Duplicates", replace: "ReplaceList" })) {
    expect(body).toContain(`${id}: lazy(() => import("../../pages/${file}")),`);
  }
  expect(body).toContain('<ErrorBoundary scope="page" resetKey={view}>');
  expect(body).toContain("<Suspense fallback={<LoadingLine ");
});

test("the Library hosts the views: params kept, the table kept mounted and inert, its bar and keys gated", () => {
  const library = read("../src/pages/Library.tsx");
  expect(library).toContain('const libView = libraryView(params.get("view"), profile);');
  // No setParams call replaces the whole address: every one edits a copy of the present params.
  expect(library).not.toMatch(/setParams\(\s*\w+\s*\?\s*\{/);
  expect(library).not.toContain("setParams({");
  // The one-time links share one edit to the current address. Search, view and list changes edit it independently.
  expect(library.match(/const next = new URLSearchParams\(current\);/g)).toHaveLength(4);
  expect(library).toMatch(/if \(isLibraryDrawerPart\(drawerParam\)\) openPageDrawer\(drawerParam\);[\s\S]*?next\.delete\("tab"\);\s*next\.delete\("panel"\);\s*next\.delete\("track"\);\s*next\.delete\("drawer"\);\s*next\.delete\("pane"\);\s*next\.delete\("show"\);\s*if \(reveal\) \{ next\.delete\("view"\); next\.delete\("section"\); \}\s*return next;\s*\}, \{ replace: true \}\);/);
  // «Εμφάνιση στη συλλογή» (`?track=N&show=1`): the table comes back, scrolls to the row and lights it for a moment.
  expect(library).toContain("if (reveal) setRevealing({ id, stale: null });");
  expect(library).toContain("tableRef.current?.scrollToIndex(index);\n      setFlash({ id: revealing.id });");
  expect(library).toContain("flashId={flash?.id ?? null}");
  expect(read("../src/components/TrackTable.tsx")).toContain('flashId === t.id && "cm-row-flash"');
  // A search keeps a view that reads it; from one that ignores it, and from a view's own link, the table comes back.
  expect(library).toContain("const runQuery = useCallback((q: string) => startQuery(() => setParams(searchParams(q, viewUsesQuery))),");
  expect(library).toContain("const queryFromView = useCallback((q: string) => setParams(searchParams(q, false)), [setParams, searchParams]);");
  expect(library).toContain('if (!keepView) { next.delete("view"); next.delete("section"); }');
  expect(library).toContain('if (id === "table") next.delete("view"); else next.set("view", id);');
  // Leaving the names view drops its `section`; a press on the view already shown is no new history entry.
  expect(library).toContain('if (id !== "names") next.delete("section");');
  expect(library).toContain("if (id === libView) return;");
  // The controller's browse knob steps the table only while the table shows.
  expect(library).toContain("rows: () => (inView ? [] : view),");
  // The bar follows the left side panel. The table, alternate views and overlays sit in the sibling table box.
  const column = library.indexOf("data-library-column");
  expect(column).toBeGreaterThan(library.indexOf("</PageLeftRail>"));
  expect(library.indexOf("<LibraryViewSwitch value={libView} profile={profile} onChange={showView}")).toBeGreaterThan(column);
  expect(library).toContain('<div data-library-column className="flex min-h-0 min-w-0 flex-1">');
  expect(library).toContain('<div ref={viewsBar} data-library-views className="flex min-h-0 w-11 shrink-0 justify-center pb-1">');
  expect(library).toContain('wide ? "min-h-0 flex-1" : "h-[round(min(55dvh,28rem),1px)] min-h-56"');
  expect(library).toMatch(/onPartToggle=\{togglePart\} \/>\s*<\/div>\s*<div ref=\{tableBox\} className="relative flex min-h-0 min-w-0 flex-1">/);
  expect(library).toMatch(/<LibraryViewSwitch value=\{libView\} profile=\{profile\} onChange=\{showView\}\s+drawer=\{isLibraryDrawerPart\(drawer\) \? drawer : null\} split=\{splitPref \? splitPart : null\} onPartToggle=\{togglePart\} \/>/);
  // The table stays mounted while a view shows: invisible, inert, out of the flow.
  expect(library).toContain('<div className={cn("min-h-0 min-w-0 flex-1", inView && "invisible absolute inset-0", splitShown && !inView && BROWSE_FOCUS_CLASS)} inert={inView} aria-hidden={inView || undefined} data-library-table {...browse.bind}>');
  expect(library).not.toMatch(/\{!inView && \(?\s*<div[^>]*data-library-table/);
  const frame = 'className="pointer-events-none absolute inset-0 z-30 rounded-t-2xl border border-b-0 border-cm-border"';
  expect(read("../src/components/TrackTable.tsx")).toContain(`data-table-frame ${frame}`);
  // The views stand in the table's frame, each kept mounted out of sight once shown (LibraryViewHost).
  const host = read("../src/components/library/LibraryViewHost.tsx");
  expect(library).toContain('<LibraryViewHost view={libView === "table" ? null : libView} query={appliedQuery} rows={sorted} rowsLoading={loading} onQuery={queryFromView} onOpenTrack={select}\n          list={listParam} when={whenParam} onList={openList} onShowLists={leftShown && facetPanel.tab === "lists" ? undefined : showListsTab}\n          selectedId={selected?.track.id} trackMenu={listMenu} onAddToSet={activeSetId === null ? undefined : dropOnSet} />');
  expect(library).toMatch(/<LibraryViewHost [^>]+\/>[\s\S]*?\{floatLayer\}/);
  expect(library).not.toContain("LibraryViewBody");
  expect(host).toContain('className={cn("@container/view relative min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-t-2xl", shown ? "flex" : "hidden")}');
  expect(host).toContain(`<span aria-hidden data-library-view-frame ${frame} />`);
  // Only the view on screen answers to `data-library-view`; a kept one is named apart and never re-renders.
  expect(host).toContain('{...(shown ? { "data-library-view": kept.id } : { "data-library-view-kept": kept.id })}');
  expect(host).toContain("}, (_previous, next) => !next.shown);");
  expect(host).toContain("key={`${kept.id}:${kept.key}`}");
  // The bulk bar never shows over a view, and nothing clears the selection for it; J/K and their hint belong to the table.
  expect(library).toContain("const bulkShown = selectedIds.size > 0 && !inView;");
  expect(library).toContain("{!inView && !tagShown && <span aria-hidden data-list-keys");
  expect(library).toContain("if (inView || tagShown) return;");
  // The search, the ready filters, the tags and the deck buttons stand only where the search decides what shows.
  expect(library).toContain("{viewUsesQuery && <form");
  expect(library).toContain('{viewUsesQuery && <Tip side="top" text="Έτοιμα φίλτρα">');
  expect(library).not.toContain('text="Ετικέτες"');
  expect(library).toContain("{viewUsesQuery && <DeckMatchFabs query={appliedQuery} onApply={runQuery} />}");
  expect(library).toContain("{presetsOpen && viewUsesQuery && (");
  // The search-save FAB follows the search controls. The scan is available in every view, on a line of its own with
  // the deck matches (the owner, 2026-12-12).
  expect(library).toMatch(/\{viewUsesQuery && <SaveSearchFab [^>]*\/>\}\s*<\/div>/);
  expect(library).toMatch(/data-library-fab-lines[^>]*>\s*\{viewUsesQuery && <DeckMatchFabs [^>]*\/>\}\s*<ScanMusicFab \/>\s*<\/div>/);
});
