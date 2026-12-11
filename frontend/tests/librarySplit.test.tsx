import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { LIBRARY_SPLIT_MIN, SET_SPLIT_DEFAULT, SET_SPLIT_MAX, SET_SPLIT_MIN, splitRoom, splitWidth } from "../src/lib/librarySplit";
import { LIBRARY_COLUMNS, SPLIT_DEFAULT_COLUMNS } from "../src/lib/tablePreferences";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("«Ενεργό set δίπλα στα Αρχεία»: widths and room", () => {
  test("the room rule: the Library part keeps 560, the set needs 480 and takes at most 1,600", () => {
    expect([LIBRARY_SPLIT_MIN, SET_SPLIT_MIN, SET_SPLIT_DEFAULT, SET_SPLIT_MAX]).toEqual([560, 480, 980, 1600]);
    expect(splitRoom(0)).toBeNull();
    expect(splitRoom(-5)).toBeNull();
    expect(splitRoom(1039)).toBeNull();
    expect(splitRoom(1040)).toBe(480);
    expect(splitRoom(1020)).toBeNull();
    expect(splitRoom(1200)).toBe(640);
    expect(splitRoom(1360)).toBe(800);
    expect(splitRoom(1510)).toBe(950);
    expect(splitRoom(1840)).toBe(1280);
    expect(splitRoom(2480)).toBe(1600);
  });

  test("the set's width: the stored one, given way to the room, never under 480 (the plan's table)", () => {
    expect(splitWidth(980, 1600)).toBe(980);
    expect(splitWidth(980, 1280)).toBe(980);
    expect(splitWidth(980, 950)).toBe(950);
    expect(splitWidth(980, 800)).toBe(800);
    expect(splitWidth(980, 640)).toBe(640);
    expect(splitWidth(980, 480)).toBe(480);
    expect(splitWidth(400, 900)).toBe(480);
  });

  test("the head shares the four stats with the inspector and leaves room for the select and menu", () => {
    const column = read("../src/components/library/SetSplitColumn.tsx");
    const head = column.slice(column.indexOf("data-split-head"), column.indexOf("</ActionContextMenu>"));
    expect(head).toContain("grid-cols-[minmax(0,1fr)_auto]");
    expect(head).toContain("@min-[30rem]/set-rows:grid-cols-[minmax(8rem,1fr)_minmax(0,auto)_auto]");
    expect(head).toContain("w-full min-w-0");
    expect(head).toContain("[&>span]:truncate");
    expect(head).toMatch(/<SetSelect[\s\S]*\{loaded && editor\.analysis && \(\s*<SetStatsLine analysis=\{editor\.analysis\} rows=\{editor\.rows\}[\s\S]*<SetActions/);
    expect(head).toContain('className="col-span-full @min-[30rem]/set-rows:col-span-1');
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
    expect(library).toContain('usePagePanel("split", SPLIT_TITLE, SPLIT_NAME, splitPref, toggleSplit, SplitView);');
    expect(library).toContain('if (part === "set") toggleSplit();');
    expect(library).toContain("const [pageWidth, setPageWidth] = useState(0);");
    expect(library).toContain("setPageWidth(splitPref ? Math.round(el.getBoundingClientRect().width) : 0);");
    expect(library).toContain("}, [rightPanelWidth, railAvailable, leftRailShown, splitPref]);");
    const part = library.indexOf("data-library-part"), column = library.indexOf("{splitPref && <SetSplitColumn room={splitShown ? room : null}");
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
    expect(library).toContain('columnSet={columnSet}');
    expect(library).toContain('const columnSet = splitShown ? "split" : "main";');
  });
  test("every prop the memo'd column takes is stable", () => {
    expect(library).toContain("addToSet={stableAddToSet}");
    expect(library).toContain("const stableAddToSet = useCallback(");
    expect(library).toContain("const newSetForCrate = useCallback(");
    expect(library).toContain("const dropOnSet = useCallback(");
    expect(library).toContain("}, [activeSetId, setsState, stableAddToSet]);");
  });
  test("the bulk bar centres on the part, the tools wrap in a narrow part, the knob follows the view", () => {
    expect(library).toContain('"--cm-bulk-max": `${partBox.width - 24}px`');
    expect(library).toContain("max-w-[min(calc(100vw-2rem),var(--cm-bulk-max,64rem))]");
    expect(library).toContain("observer?.observe(pageRef.current!);");
    expect(library).toContain("}, [bulkShown, partBox]);");
    expect(library).toContain("splitShown && TOOLS_BAR_SPLIT)}");
    expect(library).toContain('useEffect(() => { if (splitPref) focusBrowseList(splitShown && inView ? "library-set" : "library"); }, [splitPref, splitShown, inView]);');
  });
  test("only the «Ετικέτες» drawer moves to the part's edge", () => {
    expect(library).toContain("right={tagsRight}");
    expect(library.match(/right=\{/g)?.length).toBe(1);
    expect(read("../src/components/library/LibraryDrawer.tsx")).toContain("style={right === undefined ? { width } : { width, right }}");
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
  test("its own browse list without a Load hold, a drop that ignores its own rows, a clickable handle", () => {
    const browse = column.slice(column.indexOf('useBrowseList("library-set"'), column.indexOf("}, selectedTrackId);"));
    expect(browse).toContain("room !== null && loaded");
    expect(browse).not.toContain("addToSet");
    expect(column).toContain('useTrackDrop(track => void onDropTrack(track), { ignoreSource: "set" })');
    expect(column).toContain("isDragging={isDragging}");
    expect(column).toContain('onClick: () => setPref("librarySplit", false)');
    expect(column).toContain('collapse={{ side: "left", shortcut: SPLIT_KEY }}');
    expect(column).toContain("hidden={room === null}");
    expect(column).toContain("data-[size=default]:h-8");
    expect(column).not.toContain("border-l");
    expect(column).toMatch(/\{room !== null && \(\s*<ActionContextMenu[^\n]+\n\s*<div data-split-head/);
    expect(column).not.toContain("Άνοιγμα στο Χτίσιμο set");
  });
});
