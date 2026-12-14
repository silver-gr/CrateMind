import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { LIBRARY_SPLIT_MIN, SET_SPLIT_DEFAULT, SET_SPLIT_MAX, SET_SPLIT_MIN, SPLIT_EMPTY_HINT, splitRoom, splitWidth } from "../src/lib/librarySplit";
import { LIBRARY_COLUMNS, SPLIT_DEFAULT_COLUMNS } from "../src/lib/tablePreferences";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("«Ενεργό set δίπλα στα Αρχεία»: widths and room", () => {
  test("at launch with the navigation and inspector open, the split fits with room above the minimum", () => {
    const launchRoom = splitRoom(1440 - 80 - 330);
    expect(launchRoom).not.toBeNull();
    expect(launchRoom!).toBeGreaterThan(SET_SPLIT_MIN);
    expect(splitRoom(1366 - 80 - 330)).toBeNull();
  });

  test("the room rule holds at its lower and upper limits", () => {
    const min = LIBRARY_SPLIT_MIN + SET_SPLIT_MIN;
    expect(splitRoom(0)).toBeNull();
    expect(splitRoom(-5)).toBeNull();
    expect(splitRoom(min - 1)).toBeNull();
    expect(splitRoom(min)).toBe(SET_SPLIT_MIN);
    expect(splitRoom(1200)).toBe(1200 - LIBRARY_SPLIT_MIN);
    expect(splitRoom(2480)).toBe(SET_SPLIT_MAX);
  });

  test("the set's stored width is bounded by the room and the set minimum", () => {
    expect(SET_SPLIT_DEFAULT).toBe(980);
    expect(SET_SPLIT_MAX).toBe(1600);
    expect(splitWidth(SET_SPLIT_DEFAULT, SET_SPLIT_MAX)).toBe(SET_SPLIT_DEFAULT);
    expect(splitWidth(SET_SPLIT_DEFAULT, 800)).toBe(800);
    expect(splitWidth(SET_SPLIT_DEFAULT, SET_SPLIT_MIN)).toBe(SET_SPLIT_MIN);
    expect(splitWidth(400, 900)).toBe(SET_SPLIT_MIN);
  });

  test("the empty state points to dragging and the active set's row menu action", () => {
    expect(SPLIT_EMPTY_HINT).toContain("Σύρε εδώ κομμάτια από τον πίνακα");
    expect(SPLIT_EMPTY_HINT).toContain("δεξί κλικ");
    expect(SPLIT_EMPTY_HINT).toContain("«Προσθήκη στο…» με το όνομα του ενεργού set");
  });

  test("the head fills available selector width and moves readings and prep below the name actions on a narrow split", () => {
    const column = read("../src/components/library/SetSplitColumn.tsx");
    const actions = read("../src/components/library/SetSplitActions.tsx");
    const head = column.slice(column.indexOf("data-split-head"), column.indexOf("</ActionContextMenu>"));
    expect(column).toContain("@container/set-rows");
    expect(actions).toContain("flex flex-col gap-y-1 @min-[44rem]/set-rows:flex-row");
    expect(actions).toContain("min-w-40 flex-1");
    expect(actions).toMatch(/\{selector\}[\s\S]*?entries\.slice\(0, beforeStats\)[\s\S]*?\{stats\}[\s\S]*?entries\.slice\(beforeStats \+ 2\)/);
    // More room round the head (the owner, 2026-12-12: "make the header more comfortable"), as the rating part's.
    for (const style of ["cm-page-header", "panel-head-edge", "bg-cm-bg", "px-4 pt-3.5 pb-4"]) expect(head).toContain(style);
    expect(column).toContain("[&_.scroll-fade-y]:[scrollbar-width:none] [&_.scroll-fade-y::-webkit-scrollbar]:hidden");
    expect(head).toContain("w-full min-w-0");
    expect(head).toContain("[&>span]:truncate");
    expect(head).toMatch(/<SetSelect[\s\S]*?stats=\{loaded && editor\.analysis && <SetStatsLine analysis=\{editor\.analysis\} rows=\{editor\.rows\}/);
    expect(head).toContain('{editor.savingOrder && <span role="status" className="text-2xs text-cm-faint">Αποθήκευση…</span>}');
    expect(head).not.toContain("splitSummary");
  });

  test("the split's columns default to the owner's twelve, each a Library column", () => {
    expect([...SPLIT_DEFAULT_COLUMNS]).toEqual(["track", "status", "role", "energy", "darkness", "melody", "bpm", "key", "duration", "wave", "substyle", "last"]);
    const ids = LIBRARY_COLUMNS.map(column => column.id as string);
    for (const id of SPLIT_DEFAULT_COLUMNS) expect(ids).toContain(id);
  });
});

describe("the Library's wiring", () => {
  const library = read("../src/pages/Library.tsx");
  test("the toggle, the measured page width and the column's place", () => {
    expect(library).toContain('const toggleSplit = useCallback(() => setPref("librarySplit", !getPref("librarySplit")), []);');
    expect(library).toContain('const splitLabels = SPLIT_PARTS[splitPart];');
    expect(library).toContain('usePagePanel("split", splitLabels.title, splitLabels.name, splitPref, toggleSplit, SplitView);');
    expect(library).toContain('else if (getPref("librarySplit") && part === getPref("librarySplitPart")) toggleSplit();');
    expect(library).toMatch(/if \(part !== getPref\("librarySplitPart"\)\) setPref\("librarySplitPart", part\);\s*if \(!getPref\("librarySplit"\)\) toggleSplit\(\);/);
    expect(library).toContain("const [pageWidth, setPageWidth] = useState(0);");
    expect(library).toContain("setPageWidth(splitPref ? Math.round(el.getBoundingClientRect().width) : 0);");
    expect(library).toContain("}, [rightPanelWidth, railAvailable, leftRailShown, splitPref]);");
    const part = library.indexOf("data-library-part"), column = library.indexOf("{splitPref && <LibrarySplitColumn room={splitShown ? room : null} part={splitPart}>");
    const rail = library.indexOf("<PageRail inline={!wide}>");
    expect(part).toBeGreaterThan(0);
    expect(column).toBeGreaterThan(part);
    expect(rail).toBeGreaterThan(column);
    // The floating layer, the J/K hint and the bulk bar stand inside the part.
    for (const marker of ["{floatLayer}", "data-list-keys", "{bulkBar}"]) {
      expect(library.indexOf(marker, part)).toBeGreaterThan(part);
      expect(library.indexOf(marker, part)).toBeLessThan(column);
    }
    expect(library).toContain('splitShown && "@container/library")}');
    expect(library).toContain('{splitPref && !splitShown && pageWidth > 0 && <p role="note" data-split-no-room');
    expect(library).toContain("{splitLabels.noRoom}</p>");
    // The rating part carries the running mix's bar too (2026-12-12), so it is a fragment beside the queue.
    expect(library).toMatch(/\{splitPart === "tag" \? <>\s*<TaggingQueue embedded shown=\{tagShown\} \/>[\s\S]*?<SplitMixControls shown=\{tagShown\} \/>\s*<\/> : \(\s*<SetSplitColumn room=\{splitShown \? room : null\}/);
    expect(library).toContain('<SplitMixControls shown={!splitShown} layout="row"');
    expect(library).toContain('columnSet={columnSet}');
    expect(library).toContain('const columnSet = splitShown ? "split" : "main";');
  });
  test("every prop the memo'd column takes is stable", () => {
    expect(library).toContain("addToSet={stableAddToSet}");
    expect(library).toContain("const stableAddToSet = useCallback(");
    expect(library).toContain("const newSetForCrate = useCallback(");
    expect(library).toContain("onCreateSet={newSetForCrate}");
    expect(library).toContain("const dropOnSet = useCallback(");
    expect(library).toContain("}, [activeSetId, setsState, stableAddToSet]);");
  });
  test("the bulk bar centres on the part, the FABs wrap within the table, and the knob follows the view", () => {
    expect(library).toContain('"--cm-bulk-max": `${partBox.width - 24}px`');
    expect(library).toContain("max-w-[min(calc(100vw-2rem),var(--cm-bulk-max,64rem))]");
    expect(library).toContain("observer?.observe(pageRef.current!);");
    expect(library).toContain("for (const box of [bar, actions, table, zone]) observer.observe(box);");
    expect(library).toContain('<div ref={actionBox} className="flex max-w-full shrink-0 flex-wrap items-center justify-end gap-2">');
    expect(library).toMatch(/useEffect\(\(\) => \{\s*if \(splitPref && !tagShown\) focusBrowseList\(splitShown && inView \? "library-set" : "library"\);\s*\}, \[splitPref, splitShown, inView, tagShown\]\);/);
  });
  test("every drawer slides out of the views bar's edge and blurs the table and the pane beside it (the owner, 2026-12-14)", () => {
    // «Προτάσεις», «Παρόμοιος ήχος» and the two part drawers (one mapped element). Until 2026-12-14 a drawer opened at
    // the Library part's right edge and never lay over the pane beside it.
    expect(library.match(/left=\{drawerLeft\}/g)?.length).toBe(3);
    expect(library).not.toMatch(/drawerRight|right=\{/);
    expect(library).toContain("const note = () => setDrawerLeft(Math.max(0, Math.round(bar.getBoundingClientRect().right - page.getBoundingClientRect().left)));");
    expect(library).toContain("const drawerWidth = (px: number, room = 48) => `min(${px}px, calc(100% - ${room}px))`;");
    expect(library).toContain('width={drawerWidth(id === "continue" ? CONTINUE_DRAWER_WIDTH : 420, 24)}');
    expect(library).toContain("const FLOW_DRAWER_WIDTH = 950;");
    expect(library).toContain("width={drawerWidth(FLOW_DRAWER_WIDTH)}");
    expect(read("../src/components/FlowFinderPanel.tsx").match(/@min-\[54rem\]:grid-cols-3/g)?.length).toBe(2);
    // The bulk bar is a body portal above the page: it steps aside while a drawer's scrim covers the table.
    expect(library).toContain("hidden={!bulkShown || drawerOpen} data-bulk-bar");
    const drawer = read("../src/components/library/LibraryDrawer.tsx");
    // One clipping box from the bar's edge to the page's right holds the scrim and the panel, so the panel never
    // passes over the views bar on its way in.
    expect(drawer).toContain('<div data-library-drawer-layer className="pointer-events-none absolute inset-y-0 right-0 z-40 overflow-hidden" style={{ left }}>');
    expect(drawer).toContain('export const DRAWER_SCRIM = "bg-cm-bg/55 backdrop-blur-[3px]";');
    expect(read("../src/components/ui/dialog.tsx")).toContain("bg-cm-bg/55 backdrop-blur-[3px]");
    expect(drawer).toMatch(/data-library-drawer-scrim[\s\S]*?onMouseDown=\{event => event\.preventDefault\(\)\}\s*onClick=\{close\}/);
    expect(drawer).toContain('initial={{ x: "-100%", opacity: 0 }}');
    expect(drawer).toContain('exit={{ x: "-100%", opacity: 0, transition');
    expect(drawer).toContain("absolute inset-y-0 left-0 flex flex-col rounded-r-2xl");
    // No `data-state`: the decks' keys and the controller must not take an open drawer for a dialog (lib/keyboardGuard.ts).
    expect(drawer).not.toMatch(/data-state=/);
  });
});

describe("the set column", () => {
  const column = read("../src/components/library/SetSplitColumn.tsx");
  test("shares Set Builder's rows, fits its own width, follows outside writes", () => {
    expect(column).toContain("export default memo(SetSplitColumn);");
    expect(column).toContain("useSetEditor(activeSetId, { followOutsideWrites: true })");
    expect(column).toContain('fit="container"');
    expect(column).not.toContain("onBridge");
  });
  test("its own browse list without a Load hold, and a drop that ignores its own rows", () => {
    const browse = column.slice(column.indexOf('useBrowseList("library-set"'), column.indexOf("}, selectedTrackId);"));
    expect(browse).toContain("room !== null && loaded");
    expect(browse).not.toContain("addToSet");
    expect(column).toContain('useTrackDrop(track => void onDropTrack(track), { ignoreSource: "set" })');
    expect(column).toContain("data-[size=default]:h-8");
    expect(column).not.toContain("border-l");
    expect(column).not.toContain("<ResizeHandle");
    expect(column).toMatch(/\{room !== null && \(\s*<ActionContextMenu[\s\S]*?<div ref=\{splitHead\} data-split-head/);
    expect(column).not.toContain("Άνοιγμα στο Χτίσιμο set");
  });
  test("the pencil swaps in the inline field, Escape returns focus to the pencil, and a save refreshes sets", () => {
    const buttons = read("../src/components/library/SetSplitActions.tsx");
    const field = read("../src/components/ManageSetsList.tsx").split("export function ManageSetRow")[0];
    expect(column).toContain("Μετονομασία: renameButton");
    expect(buttons).toContain("buttonRef={buttonRefs?.[entry.label]}");
    expect(buttons).toMatch(/ref=\{buttonRef\}[\s\S]*?onClick=\{\(\) => \{ glyph\.play\(\); entry\.onSelect\(\); \}\}/);
    expect(column).toContain("rename: () => { if (activeSet) setRenaming(current => current ?? activeSet); }");
    expect(column).toMatch(/selector=\{renaming && renaming\.id === activeSetId \? \(\s*<SetRenameField ref=\{renameField\} set=\{renaming\}[\s\S]*?\) : \(\s*<SetSelect/);
    expect(field).toMatch(/event.key === "Escape"[^\n]*\n\s*event.preventDefault\(\);\s*void finish\(null, true\)/);
    expect(column).toMatch(/onClose=\{restoreFocus => \{\s*if \(restoreFocus\) renameButton.current\?\.focus\(\{ preventScroll: true \}\);\s*setRenaming\(current => current === renaming \? null : current\);/);
    expect(column).toMatch(/onRenamed=\{set => \{\s*const listed = currentListedSet.current;\s*if \(listed\?\.id === set.id\) setRenameOverride\(\{ set, previousTitle: listed.title \}\);\s*onSetsChanged\(\);/);
    expect(column).not.toContain("RenameSetDialog");
  });
  test("the split opens both DJ dialogs and activates either new set after requesting the list refresh", () => {
    expect(column).toMatch(/autoSet: libraryProfile === "dj" \?/);
    expect(column).toMatch(/improveOrder: libraryProfile === "dj" \? \{\s*disabled: !loaded \|\| editor\.savingOrder \|\| editor\.rows\.length < 4/);
    expect(column).toMatch(/offer\("selection"[\s\S]*?offer\("deck-a"[\s\S]*?offer\("deck-b"[\s\S]*?offer\("last"/);
    expect(column).toMatch(/<AutoSetDialog[\s\S]*?starts=\{autoSet\?\.starts \?\? \[\]\}[\s\S]*?onCreated=\{activateCreatedSet\}/);
    expect(column).toContain("onSaved={created => { setReordering(null); activateCreatedSet(created); }}");
    expect(column).toMatch(/function activateCreatedSet\(created: DJSet\) \{\s*onSetsChanged\(\);\s*onActiveSetChange\(created\.id\);/);
  });
  test("the context menu uses the buttons' actions and releases focus before opening inline rename", () => {
    expect(column).toContain('const headTarget = loaded ? activeSetId : "empty";');
    expect(column).toMatch(/<ActionContextMenu menu=\{\{ entries: target => target === headTarget \? tidy\(splitSetMenuEntries\(\{\s*\.\.\.actions, rename: \(\) => \{ renameAfterMenu\.current = activeSet \?\? null; \},\s*\}\)\) : \[\] \}\} pick=\{\(\) => headTarget\}/);
    expect(column).toMatch(/onCloseAutoFocus=\{event => \{[\s\S]*?event\.preventDefault\(\);\s*setRenaming\(current => current \?\? target\);/);
    expect(column).toContain("<SetSplitActions entries={splitSetMenuEntries(actions)} buttonRefs={{");
    expect(column).toContain("[GIG_MENU]: gigPrepButton");
    expect(column).toContain('"Διαγραφή set…": deleteButton');
  });
  test("copy and delete wait for the same inline rename and use its saved title", () => {
    expect(column).toMatch(/const savedTitle = renameField.current \? await renameField.current.save\(\) : title;\s*if \(savedTitle !== null [^\n]+ await action\(activeSetId, savedTitle\);/);
    expect(column).toContain("duplicate: () => void withSavedTitle(duplicate)");
    expect(column).toContain("remove: () => void withSavedTitle(requestDelete)");
    expect(column).toContain("await duplicateSetById(id, savedTitle)");
    expect(column).toContain("setDeleting({ id, title: savedTitle, trackCount: editor.rows.length })");
  });
  test("dialog dismissal restores its action and successful deletion focuses the remaining selector", () => {
    expect(column).toContain("triggerRef={setSelector}");
    expect(column).toMatch(/await deleteSetAndCleanUp\(id\);\s*deleted.current = true;\s*setDeleting\(null\);\s*onSetsChanged\(\[id\]\);/);
    expect(column).toMatch(/<DeleteSetDialog[\s\S]*?onCloseAutoFocus=\{event => \{\s*event.preventDefault\(\);\s*restoreActionFocus\(deleted.current \? null : deleteButton.current\);/);
    expect(column).toMatch(/<GigPrepDialog[\s\S]*?onCloseAutoFocus=\{event => \{\s*event.preventDefault\(\);\s*restoreActionFocus\(gigPrepButton.current\);/);
    expect(column).toContain("selector && !selector.disabled ? selector : splitHead.current");
    for (const dialog of ["GigPrepDialog", "DeleteSetDialog"]) {
      expect(read(`../src/components/${dialog}.tsx`)).toMatch(/<DialogContent[^>]*onCloseAutoFocus=\{onCloseAutoFocus\}/);
    }
  });
});

test("the shared host sizes and hides the column, keeps its child mounted, and has the clickable handle", () => {
  const host = read("../src/components/library/LibrarySplitColumn.tsx");
  expect(host).toContain("isDragging={isDragging}");
  expect(host).toContain('onClick: () => setPref("librarySplit", false)');
  expect(host).toContain('collapse={{ side: "left", shortcut: SPLIT_KEY }}');
  expect(host).toContain("hidden={room === null} inert={room === null}");
  expect(host).toContain("width: room === null ? undefined : splitWidth(size, room)");
  expect(host).toMatch(/<ResizeHandle[\s\S]*?\/>\s*\{children\}\s*<\/section>/);
  for (const piece of ["useSetEditor", "useBrowseList", "useTrackDrop", "data-split-head", "SetSplitActions", "useSetMixButton"]) {
    expect(host).not.toContain(piece);
  }
});
