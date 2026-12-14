import { describe, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolveActiveSet, type SetsState } from "../src/lib/activeSet";
import { LIBRARY_SPLIT_MIN, SET_SPLIT_DEFAULT, SET_SPLIT_MAX, SET_SPLIT_MIN, SPLIT_EMPTY_HINT, panelToFold, splitRoom, splitWidth } from "../src/lib/librarySplit";
import { LIBRARY_COLUMNS, SPLIT_DEFAULT_COLUMNS } from "../src/lib/tablePreferences";
import type { DJSet } from "../src/lib/types";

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

  test("the picker fills the first row and readings, captioned tools and overflow share the second", () => {
    const column = read("../src/components/library/SetSplitColumn.tsx");
    const actions = read("../src/components/library/SetSplitActions.tsx");
    const picker = read("../src/components/library/SetPicker.tsx");
    const head = column.slice(column.indexOf("data-split-head"), column.indexOf("</ActionContextMenu>"));
    expect(column).toContain("@container/set-rows");
    expect(actions).toContain("flex flex-col gap-y-1");
    expect(actions).toContain("min-w-40 flex-1");
    expect(actions).toMatch(/\{selector\}[\s\S]*?\{toggles\}[\s\S]*?\{stats\}[\s\S]*?tools\.map[\s\S]*?aria-label=\{MENU_LABEL\}/);
    // More room round the head (the owner, 2026-12-12: "make the header more comfortable"), as the rating part's.
    for (const style of ["cm-page-header", "panel-head-edge", "bg-cm-bg", "px-4 pt-3.5 pb-4"]) expect(head).toContain(style);
    expect(column).toContain("[&_.scroll-fade-y]:[scrollbar-width:none] [&_.scroll-fade-y::-webkit-scrollbar]:hidden");
    expect(picker).toContain("w-full min-w-40 flex-1");
    expect(picker).toContain('className="min-w-0 truncate"');
    expect(head).toMatch(/<SetPicker[\s\S]*?stats=\{loaded && editor\.analysis && <SetStatsLine analysis=\{editor\.analysis\} rows=\{editor\.rows\} className="min-w-0 h-5 overflow-hidden"/);
    expect(head).toContain('{editor.savingOrder && <span role="status" className="text-2xs text-cm-faint">Αποθήκευση…</span>}');
    expect(head).not.toContain("splitSummary");
  });

  test("the split's columns default to the owner's twelve, each a Library column", () => {
    expect([...SPLIT_DEFAULT_COLUMNS]).toEqual(["track", "status", "role", "energy", "darkness", "melody", "bpm", "key", "duration", "wave", "substyle", "last"]);
    const ids = LIBRARY_COLUMNS.map(column => column.id as string);
    for (const id of SPLIT_DEFAULT_COLUMNS) expect(ids).toContain(id);
  });
});

describe("panelToFold", () => {
  const narrow = { available: 1440 - 80, left: 270, right: 330, keep: null };
  const widePanels = { ...narrow, left: 440, right: 500 };

  test("folds the left panel first and gives the requested side priority", () => {
    expect(panelToFold(narrow)).toBe("left");
    expect(panelToFold({ ...narrow, keep: "left" })).toBe("right");
    expect(panelToFold({ ...narrow, keep: "right" })).toBe("left");
  });

  test("folds both panels only when necessary and neither is requested", () => {
    expect(panelToFold(widePanels)).toBe("both");
    expect(panelToFold({ ...widePanels, keep: "left" })).toBeNull();
    expect(panelToFold({ ...widePanels, keep: "right" })).toBeNull();
  });

  test("leaves both panels visible when there is room and respects manually hidden panels", () => {
    expect(panelToFold({ ...narrow, available: 1920 - 80 })).toBeNull();
    expect(panelToFold({ ...narrow, available: 2300 - 80 })).toBeNull();
    expect(panelToFold({ ...narrow, right: null })).toBeNull();
    expect(panelToFold({ ...narrow, left: null })).toBeNull();
    expect(panelToFold({ ...widePanels, left: null })).toBe("right");
    expect(panelToFold({ ...widePanels, right: null })).toBe("left");
  });

  test("accepts exactly the split minimum and keeps the no-room path below it", () => {
    const min = LIBRARY_SPLIT_MIN + SET_SPLIT_MIN;
    expect(panelToFold({ ...widePanels, available: min })).toBe("both");
    expect(panelToFold({ ...widePanels, available: min - 1 })).toBeNull();
    expect(panelToFold({ ...narrow, available: min + narrow.left + narrow.right })).toBeNull();
  });
});

describe("the Library's wiring", () => {
  const library = read("../src/pages/Library.tsx");
  test("the toggle, the measured available width and the column's place", () => {
    expect(library).toMatch(/const toggleSplit = useCallback\(\(\) => \{\s*const opening = !getPref\("librarySplit"\);\s*if \(opening\) setKeep\(null\);\s*setPref\("librarySplit", opening\);\s*\}, \[\]\);/);
    expect(library).toContain('const splitLabels = SPLIT_PARTS[splitPart];');
    expect(library).toContain('usePagePanel("split", splitLabels.title, splitLabels.name, splitPref, toggleSplit, SplitView);');
    expect(library).toContain('else if (getPref("librarySplit") && part === getPref("librarySplitPart")) toggleSplit();');
    expect(library).toMatch(/if \(part !== getPref\("librarySplitPart"\)\) setPref\("librarySplitPart", part\);\s*if \(!getPref\("librarySplit"\)\) toggleSplit\(\);/);
    expect(library).toContain("const [available, setAvailable] = useState(0);");
    expect(library).toMatch(/const update = \(\) => \{\s*const leftOut = leftRail\?\.getBoundingClientRect\(\)\.width \?\? 0;\s*const track = rightRail\?\.querySelector\("\[data-library-track-column\]"\);\s*const rightOut = track\?\.getBoundingClientRect\(\)\.width \?\? 0;\s*const pageAndLeft = el\.getBoundingClientRect\(\)\.width \+ leftOut;[^}]+setAvailable\(splitPref \? Math\.round\(pageAndLeft \+ rightOut\) : 0\);/);
    expect(library).toContain("}, [leftRailed, rightRail, splitPref]);");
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
    expect(library).toContain('{splitPref && !splitShown && available > 0 && <p role="note" data-split-no-room');
    expect(library).toContain("{splitLabels.noRoom}</p>");
    // The rating part carries the running mix's bar too (2026-12-12), so it is a fragment beside the queue.
    expect(library).toMatch(/\{splitPart === "tag" \? <>\s*<TaggingQueue embedded shown=\{tagShown\} \/>[\s\S]*?<SplitMixControls shown=\{tagShown\} \/>\s*<\/> : \(\s*<SetSplitColumn room=\{splitShown \? room : null\}/);
    expect(library).toContain('<SplitMixControls shown={!splitShown || paneLayout.covered} layout="row"');
    expect(library).toContain('columnSet={columnSet}');
    expect(library).toContain('const columnSet = splitShown ? "split" : "main";');
  });
  test("the fold is derived in render and its restore branches write no preferences", () => {
    const measurementEnd = library.indexOf("}, [leftRailed, rightRail, splitPref]);");
    const renderFold = library.slice(measurementEnd, library.indexOf("const listRequest"));
    expect(library.match(/\bpanelToFold\(/g)).toHaveLength(1);
    expect(renderFold).toContain("const prefLeft = facetPanel.open && leftRailed ? leftWidth + leftRailBorder : null;");
    expect(renderFold).toContain("const prefRight = !inspectorHidden && wide ? rightPanelWidth : null;");
    expect(renderFold).toContain("const folded = splitPref && available > 0 ? panelToFold({ available, left: prefLeft, right: prefRight, keep }) : null;");
    expect(renderFold).toContain("const leftShown = facetPanel.open && !leftFolded;");
    expect(renderFold).toContain("const trackShown = !inspectorHidden && !trackFolded;");
    expect(renderFold).toContain("const pageWidth = available - (leftShown ? prefLeft ?? 0 : 0) - (trackShown ? prefRight ?? 0 : 0);");
    expect(renderFold).toMatch(/const room = splitRoom\(pageWidth\);\s*const splitShown = splitPref && wide && room !== null;/);
    expect(renderFold.split("// The left button")[0]).not.toMatch(/setPref|setInspectorHidden|useRef|useEffect|useLayoutEffect/);
    expect(renderFold).toMatch(/leftShown, \(\) => \{\s*if \(leftFolded\) \{ setKeep\("left"\); return; \}/);
    expect(renderFold).toMatch(/trackShown, \(\) => \{\s*if \(trackFolded\) \{ setKeep\("right"\); return; \}/);
  });
  test("every prop the memo'd column takes is stable", () => {
    expect(library).toContain("addToSet={stableAddToSet}");
    expect(library).toContain("const stableAddToSet = useCallback(");
    expect(library).not.toContain("newSetForCrate");
    expect(library).not.toContain("onCreateSet=");
    expect(library).toContain("const onPickerAck = useCallback(");
    expect(library).toContain("onPickerAck={onPickerAck}");
    expect(library).toContain("const dropOnSet = useCallback(");
    expect(library).toContain("}, [activeSetId, setsState, stableAddToSet]);");
  });
  test("the bulk bar centres on the part, the FABs wrap within the table, and the knob follows the view", () => {
    expect(library).toContain('"--cm-bulk-max": `${partBox.width - 24}px`');
    expect(library).toContain("max-w-[min(calc(100vw-2rem),var(--cm-bulk-max,64rem))]");
    expect(library).toContain("observer?.observe(pageRef.current!);");
    expect(library).toContain("for (const box of [bar, actions, table, zone]) observer.observe(box);");
    expect(library).toContain('<div ref={actionBox} className="flex max-w-full shrink-0 flex-wrap items-center justify-end gap-2">');
    expect(library).toMatch(/useEffect\(\(\) => \{\s*if \(splitPref && !tagShown\) focusBrowseList\(splitShown && inView && !paneLayout.covered \? "library-set" : "library"\);\s*\}, \[splitPref, splitShown, inView, tagShown, paneLayout.covered\]\);/);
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
    const browse = column.slice(column.indexOf('useBrowseList("library-set"'), column.indexOf("// A set row dragged"));
    expect(browse).toMatch(/room !== null && loaded && !covered \? editor.rows.map\(r => r.track\) : \[\][\s\S]*?\}, selectedTrackId, !covered\);/);
    expect(browse).not.toContain("addToSet");
    expect(column).toContain('useTrackDrop(track => void onDropTrack(track), { ignoreSource: "set" })');
    expect(read("../src/components/library/SetPicker.tsx")).toMatch(/<Button[^>]*size="sm"/);
    expect(column).not.toContain("border-l");
    expect(column).not.toContain("<ResizeHandle");
    expect(column).toMatch(/\{room !== null && \(\s*<ActionContextMenu[\s\S]*?<div ref=\{splitHead\} data-split-head/);
    expect(column).not.toContain("Άνοιγμα στο Χτίσιμο set");
  });
  test("rename swaps in the inline field, Escape restores focus to the head controls, and a save refreshes sets", () => {
    const buttons = read("../src/components/library/SetSplitActions.tsx");
    const field = read("../src/components/ManageSetsList.tsx").split("export function ManageSetRow")[0];
    expect(buttons).toContain("pendingRename.current = entry.onSelect");
    expect(buttons).toContain("buttonRef={toolRefs?.[entry.label]}");
    expect(buttons).toMatch(/ref=\{buttonRef\}[\s\S]*?onClick=\{\(\) => \{ glyph\.play\(\); entry\.onSelect\(\); \}\}/);
    expect(column).toContain("rename: () => { if (activeSet) setRenaming(current => current ?? activeSet); }");
    expect(column).toMatch(/selector=\{renaming && renaming\.id === activeSetId \? \(\s*<SetRenameField ref=\{renameField\} set=\{renaming\}[\s\S]*?\) : \(\s*<SetPicker/);
    expect(field).toMatch(/event.key === "Escape"[^\n]*\n\s*event.preventDefault\(\);\s*void finish\(null, true\)/);
    expect(column).toMatch(/onClose=\{restoreFocus => \{\s*restoreRenameFocus\.current = restoreFocus;\s*setRenaming\(current => current === renaming \? null : current\);/);
    expect(column).toMatch(/if \(renaming \|\| !restoreRenameFocus\.current\) return;\s*restoreRenameFocus\.current = false;\s*restoreActionFocus\(\);/);
    expect(column).toMatch(/onRenamed=\{set => \{\s*const listed = currentListedSet.current;\s*if \(listed\?\.id === set.id\) setRenameOverride\(\{ set, previousTitle: listed.title \}\);\s*onSetsChanged\(\);/);
    expect(column).not.toContain("RenameSetDialog");
  });
  test("the split opens both DJ dialogs and activates either new set after requesting the list refresh", () => {
    expect(column).toMatch(/autoSet: libraryProfile === "dj" \?/);
    expect(column).toMatch(/improveOrder: libraryProfile === "dj" \? \{\s*disabled: !loaded \|\| editor\.savingOrder \|\| editor\.rows\.length < 4/);
    expect(column).toMatch(/offer\("selection"[\s\S]*?offer\("deck-a"[\s\S]*?offer\("deck-b"[\s\S]*?offer\("last"/);
    expect(column).toMatch(/<AutoSetDialog[\s\S]*?starts=\{autoSet\?\.starts \?\? \[\]\}[\s\S]*?onCreated=\{activateCreatedSet\}/);
    expect(column).toContain("onSaved={created => { closeReorder(); activateCreatedSet(created); }}");
    expect(column).toMatch(/function activateCreatedSet\(created: DJSet\) \{\s*onSetsChanged\(\);\s*onActiveSetChange\(created\.id\);/);
  });
  test("the context menu uses the buttons' actions and releases focus before opening inline rename", () => {
    expect(column).toContain('const headTarget = loaded ? activeSetId : "empty";');
    expect(column).toMatch(/<ActionContextMenu menu=\{\{ entries: target => target === headTarget \? splitSetMenuEntries\(\{\s*\.\.\.actions, rename: \(\) => \{ renameAfterMenu\.current = activeSet \?\? null; \},\s*\}\) : \[\] \}\} pick=\{\(\) => headTarget\}/);
    expect(column).toMatch(/onCloseAutoFocus=\{event => \{[\s\S]*?event\.preventDefault\(\);\s*setRenaming\(current => current \?\? target\);/);
    expect(column).toContain("<SetSplitActions tools={splitSetTools(actions)} menu={splitSetMenuEntries(actions)} toggles={<>");
    expect(column).toContain("[GIG_MENU]: gigPrepButton");
    expect(column).toContain("menuTriggerRef={menuTrigger}");
  });
  test("copy and delete wait for the same inline rename and use its saved title", () => {
    expect(column).toMatch(/const savedTitle = renameField.current \? await renameField.current.save\(\) : title;\s*if \(savedTitle !== null [^\n]+ await action\(activeSetId, savedTitle\);/);
    expect(column).toContain("duplicate: () => void withSavedTitle(duplicate)");
    expect(column).toContain("remove: () => void withSavedTitle(requestDelete)");
    expect(column).toContain("await duplicateSetById(id, savedTitle)");
    expect(column).toContain("setDeleting({ id, title: savedTitle, trackCount: editor.rows.length })");
  });
  test("dialog dismissal tries the tool, overflow, picker and head in order", () => {
    expect(column).toContain("triggerRef={setSelector}");
    expect(column).toMatch(/await deleteSetAndCleanUp\(id\);\s*setDeleting\(null\);\s*onSetsChanged\(\[id\]\);/);
    expect(column).toMatch(/<DeleteSetDialog[\s\S]*?onCloseAutoFocus=\{event => \{\s*event.preventDefault\(\);\s*restoreActionFocus\(\);/);
    expect(column).toMatch(/<GigPrepDialog[\s\S]*?onCloseAutoFocus=\{event => \{\s*event.preventDefault\(\);\s*restoreActionFocus\(gigPrepButton.current\);/);
    expect(column).toContain("for (const target of [button, menuTrigger.current, setSelector.current, splitHead.current])");
    expect(column).toMatch(/target\.focus\(\{ preventScroll: true \}\);\s*if \(document\.activeElement === target\) return;/);
    expect(column).toContain("const opener = splitHead.current");
    expect(column).toContain("withDialogOpener(splitHead.current");
    expect(column).toMatch(/event\.target !== event\.currentTarget \|\| !returnFocusTool\.current[\s\S]*?restoreActionFocus\(button\);/);
    expect(column).toMatch(/returnFocusTool\.current = autoSetButton;\s*setAutoSet\(null\);/);
    expect(column).toMatch(/returnFocusTool\.current = reorderButton;\s*setReordering\(null\);/);
    for (const dialog of ["GigPrepDialog", "DeleteSetDialog"]) {
      expect(read(`../src/components/${dialog}.tsx`)).toMatch(/<DialogContent[^>]*onCloseAutoFocus=\{onCloseAutoFocus\}/);
    }
  });

  test("a pick upserts then activates, and inline creation only upserts", () => {
    expect(column).toContain("onPick={set => { onSetUpsert(set); onActiveSetChange(set.id); }} onCreated={onSetUpsert}");
    const library = read("../src/pages/Library.tsx");
    expect(library).toContain("onActiveSetChange={chooseActiveSet} onSetUpsert={upsertSet}");
    expect(library).not.toMatch(/<SetSplitColumn[^>]*onCreateSet=/);
  });
});

describe("the Library's set catalog", () => {
  const active = { id: 2, title: "Ενεργό" };
  const created = { id: 3, title: "Νέο" };
  const library = read("../src/pages/Library.tsx");
  // Execute the page's actual callbacks with fixture state and reads, without mounting the Library and its deck.
  const catalogCode = new Bun.Transpiler({ loader: "ts" }).transformSync(
    library.slice(library.indexOf("const applySets = useCallback"), library.indexOf("// Deleted sets leave")),
  );
  const tick = () => new Promise(resolve => setImmediate(resolve));

  function catalog(listSets: () => Promise<DJSet[]>) {
    let rows = [active];
    let lastId: number | null = active.id;
    let state: SetsState = "ready";
    const setPref = mock((_key: string, value: number | null) => { lastId = value; });
    const error = mock();
    const factory = new Function(
      "api", "toast", "useCallback", "useRef", "setSets", "setSetsState", "resolveActiveSet", "getPref", "setPref",
      catalogCode + "\nreturn { refreshSets, upsertSet };",
    );
    const callbacks: { refreshSets(): void; upsertSet(set: DJSet): void } = factory(
      { listSets }, { error }, (callback: unknown) => callback, (current: unknown) => ({ current }),
      (update: DJSet[] | ((rows: DJSet[]) => DJSet[])) => { rows = typeof update === "function" ? update(rows) : update; },
      (update: SetsState | ((state: SetsState) => SetsState)) => { state = typeof update === "function" ? update(state) : update; },
      resolveActiveSet, () => lastId, setPref,
    );
    return { ...callbacks, rows: () => rows, state: () => state, activeId: () => resolveActiveSet(rows, lastId)?.id, setPref, error };
  }

  test("a delayed older catalog read cannot overwrite a picker upsert or change the active set", async () => {
    let finishOldRead!: (rows: DJSet[]) => void;
    const older = new Promise<DJSet[]>(resolve => { finishOldRead = resolve; });
    const listSets = mock(() => Promise.resolve([active, created])).mockImplementationOnce(() => older);
    const fixture = catalog(listSets);
    fixture.refreshSets();
    fixture.upsertSet(created);
    expect(fixture.rows()).toEqual([created, active]);
    expect(listSets).toHaveBeenCalledTimes(2);
    await tick();
    finishOldRead([{ id: 1, title: "Παλιό" }]);
    await tick();
    expect(fixture.rows()).toEqual([active, created]);
    expect(fixture.activeId()).toBe(active.id);
    expect(fixture.setPref).not.toHaveBeenCalled();
  });

  test("an upsert between read resolution and application drops the older catalog", async () => {
    let finishOldRead!: (rows: DJSet[]) => void;
    const older = new Promise<DJSet[]>(resolve => { finishOldRead = resolve; });
    const listSets = mock(async (): Promise<DJSet[]> => { throw new Error("offline"); }).mockImplementationOnce(() => older);
    const fixture = catalog(listSets);
    fixture.refreshSets();
    finishOldRead([{ id: 1, title: "Παλιό" }]);
    await older;
    fixture.upsertSet(created);
    await tick();
    expect(fixture.rows()).toEqual([created, active]);
    expect(fixture.activeId()).toBe(active.id);
    expect(fixture.setPref).not.toHaveBeenCalled();
  });

  test("a failed refresh keeps inserted and replaced rows and preserves the active id", async () => {
    const fixture = catalog(() => Promise.reject(new Error("offline")));
    const renamed = { ...active, title: "Μετονομασία" };
    fixture.upsertSet(created);
    await tick();
    expect(fixture.rows()).toEqual([created, active]);
    fixture.upsertSet(renamed);
    await tick();
    expect(fixture.rows()).toEqual([created, renamed]);
    expect(fixture.activeId()).toBe(active.id);
    expect(fixture.state()).toBe("ready");
    expect(fixture.error).toHaveBeenCalledTimes(2);
    expect(fixture.setPref).not.toHaveBeenCalled();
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
