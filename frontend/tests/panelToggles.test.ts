import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { CLICK_SLOP_PX, pressIsClick } from "../src/lib/useResizable";
import { claimPagePanel, pagePanelsSnapshot, panelToggleLabel, reportPagePanel, togglePagePanel } from "../src/lib/pagePanels";
import { HANDLE_CLICK_TIP, HANDLE_DRAG_TIP, HANDLE_RESET_TIP } from "../src/components/ui/ResizeHandle";
import { isLeftPanelShortcut, isRightPanelShortcut, leftPanelShortcutText, rightPanelShortcutText } from "../src/lib/pagePanels";
import { shortcutSections } from "../src/lib/shortcuts";

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
const key = (over: Partial<Parameters<typeof isLeftPanelShortcut>[0]>) =>
  ({ key: "b", code: "KeyB", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, repeat: false, ...over });
const shortcutRows = (mac: boolean) => shortcutSections({
  pathname: "/library", search: "", profile: "dj", mac, option: mac ? "Option" : "Alt",
  hasDeckTrack: false, shownSplit: null, cratesShown: false,
  panels: {
    left: { title: "Φίλτρα", name: "φίλτρων", shown: true },
    right: { title: "Track και Set", name: "στοιχείων track", shown: true },
    split: { title: "Ενεργό set δίπλα στα Αρχεία", name: "του ενεργού set", shown: false },
  },
}).flatMap(section => section.groups.flatMap(group => group.rows));

describe("a resize handle's press: a click folds the panel, a drag resizes it", () => {
  test("a press that travels at most 4 px is a click; farther, either way, it is a drag", () => {
    expect(CLICK_SLOP_PX).toBe(4);
    for (const travel of [0, 1, 4, -4]) expect(pressIsClick(travel)).toBe(true);
    for (const travel of [5, -5, 40]) expect(pressIsClick(travel)).toBe(false);
  });
  test("inside the slop nothing resizes, the release runs the click and stores no size; the farthest point counts, not the last", () => {
    const hook = read("../src/lib/useResizable.ts");
    expect(hook).toContain("travel = Math.max(travel, Math.abs(currentCoord - startCoord));");
    expect(hook).toContain("if (clickAction && pressIsClick(travel)) return;");
    expect(hook).toContain("if (clickAction && pressIsClick(travel)) { clickAction(); return; }");
    // A right-click or a Control-press (the Mac's right-click) starts no drag and never hides the panel: it resets the size.
    expect(hook).toContain("if (e.button !== 0 || e.ctrlKey) return;");
    expect(hook).toMatch(/const onContextMenu = useCallback\(\s*\(e: ReactMouseEvent\) => \{\s*e\.preventDefault\(\);\s*e\.stopPropagation\(\);\s*reset\(\);/);
    expect(hook).toMatch(/onDoubleClick: clickable \? NO_RESET : reset,\s*onContextMenu,/);
    // A handle without a click behaves as before: every move resizes and a double-click resets.
    expect(hook).toContain("onDoubleClick: clickable ? NO_RESET : reset,");
    // Enter on the focused handle still resets a clickable one.
    expect(hook).toContain('else if (e.key === "Enter") next = initial;');
  });
  test("the tooltip's lines, with Cmd+. on the right panels' handles", () => {
    expect(HANDLE_CLICK_TIP).toBe("Κλικ για σύμπτυξη");
    expect(HANDLE_DRAG_TIP).toBe("Σύρε για αλλαγή πλάτους");
    expect(HANDLE_RESET_TIP).toBe("Δεξί κλικ για αρχικό πλάτος");
    const handle = read("../src/components/ui/ResizeHandle.tsx");
    // The app's own tooltip, never a second system; a plain handle keeps its native title.
    expect(handle).toContain('import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";');
    expect(handle).toContain('title={collapse ? undefined : "Σύρετε για αλλαγή μεγέθους · διπλό ή δεξί κλικ για επαναφορά"}');
    expect(handle).toContain("<Tooltip open={isDragging ? false : undefined}>");
    // Cmd+B is the Library's left panel's since 2026-12-14, and its handle says so.
    expect(read("../src/components/library/LibrarySidePanel.tsx")).toContain('collapse={{ side: "right", shortcut: LEFT_PANEL_KEY }}');
    const users = ["../src/components/library/LibrarySidePanel.tsx", "../src/pages/Library.tsx", "../src/pages/SetBuilder.tsx", "../src/pages/TaggingQueue.tsx"];
    const withShortcut = users.filter(path => /collapse=\{\{ side: "(left|right)", shortcut \}\}/.test(read(path)));
    expect(withShortcut).toEqual([]);
    const withRightKey = users.filter(path => read(path).includes('collapse={{ side: "left", shortcut: RIGHT_PANEL_KEY }}'));
    expect(withRightKey).toEqual(["../src/pages/Library.tsx", "../src/pages/SetBuilder.tsx", "../src/pages/TaggingQueue.tsx"]);
    for (const path of users) expect(read(path), path).toMatch(/collapse=\{\{ side: "(left|right)"/);
    // The dock's and the lanes' horizontal handles, and the player's own, do not fold anything.
    for (const path of ["../src/components/DeckDock.tsx", "../src/components/DeckViewSlot.tsx", "../src/components/MiniPlayer.tsx", "../src/components/layout/AppShell.tsx"]) {
      expect(read(path), path).not.toContain("collapse={{");
      expect(read(path), path).not.toMatch(/useResizable\(\{[^}]*onClick/);
    }
  });
  test("every side panel's handle hides its own panel", () => {
    expect(read("../src/pages/SetBuilder.tsx")).toContain('onClick: () => setPref("setsAnalysisFolded", true),');
    expect(read("../src/pages/SetBuilder.tsx")).not.toContain("setsCandidatesFolded");   // the candidates panel left on 2026-12-10
    expect(read("../src/pages/Library.tsx")).toContain('onClick: () => setPref("libraryInspectorHidden", true),');
    expect(read("../src/pages/TaggingQueue.tsx")).toContain('onClick: () => setPref("tagPanelHidden", true),');
    expect(read("../src/components/library/LibrarySidePanel.tsx")).toContain('onClick: () => setPref("libraryFacetPanel", { ...getPref("libraryFacetPanel"), open: false }),');
  });
});

describe("Cmd+B shows and hides the page's left panel (the nav bar's key until 2026-12-14)", () => {
  test("Cmd+B on a Mac, Ctrl+B elsewhere, on the B key whatever the layout types", () => {
    expect(isLeftPanelShortcut(key({ metaKey: true }), true)).toBe(true);
    expect(isLeftPanelShortcut(key({ ctrlKey: true }), false)).toBe(true);
    expect(isLeftPanelShortcut(key({ metaKey: true, key: "β" }), true)).toBe(true); // Greek layout
    expect(isLeftPanelShortcut({ key: "B", metaKey: true, ctrlKey: false, altKey: false, shiftKey: false }, true)).toBe(true);
    // The other platform's modifier, both, or none.
    expect(isLeftPanelShortcut(key({ ctrlKey: true }), true)).toBe(false);
    expect(isLeftPanelShortcut(key({ metaKey: true }), false)).toBe(false);
    expect(isLeftPanelShortcut(key({ metaKey: true, ctrlKey: true }), true)).toBe(false);
    expect(isLeftPanelShortcut(key({}), true)).toBe(false);
    // Shift, Alt, a held key, another key.
    expect(isLeftPanelShortcut(key({ metaKey: true, shiftKey: true }), true)).toBe(false);
    expect(isLeftPanelShortcut(key({ metaKey: true, altKey: true }), true)).toBe(false);
    expect(isLeftPanelShortcut(key({ metaKey: true, repeat: true }), true)).toBe(false);
    expect(isLeftPanelShortcut(key({ metaKey: true, key: "v", code: "KeyV" }), true)).toBe(false);
  });
  test("it does nothing on a page without a left panel, nor while a dialog, a menu or «Οπτικά» is open", () => {
    const topBar = read("../src/components/layout/TopBar.tsx");
    expect(topBar).toContain("if (event.defaultPrevented || !isLeftPanelShortcut(event, mac) || hasOpenSurface() || visualsOpen() || !pagePanelsSnapshot().left) return;");
    expect(topBar).toMatch(/isLeftPanelShortcut\(event, mac\)[^\n]*\n\s*event\.preventDefault\(\);\n\s*togglePagePanel\("left"\);/);
    expect(topBar).toContain("  useLeftPanelShortcut();\n");
  });
  test("the nav bar keeps no key and no top-bar button, and nothing stores it as hidden", () => {
    const state = read("../src/lib/navBarState.ts");
    const code = state.slice(state.indexOf("import "));
    expect(code).not.toMatch(/Shortcut|toggleNavBar|preferenceStorage|cm:nav-bar-hidden/);
    expect(read("../src/components/layout/Sidebar.tsx")).not.toMatch(/keydown|toggleNavBar/);
    expect(read("../src/components/layout/TopBar.tsx")).not.toMatch(/NavBarToggle|navBarState|navBarPosition/);
    // Set Builder's «Εστίαση στο set» is the one thing that hides the bar, and the page's close shows it again.
    const sets = read("../src/pages/SetBuilder.tsx");
    expect(sets).toContain("setNavBarHidden(on);");
    expect(sets).toContain("useEffect(() => () => setNavBarHidden(false), []);");
  });
  test("the tooltips and the shortcuts sheet show it", () => {
    expect(leftPanelShortcutText(true)).toBe("⌘B");
    expect(leftPanelShortcutText(false)).toBe("Ctrl+B");
    for (const mac of [true, false]) {
      expect(shortcutRows(mac)).toContainEqual({ keys: [mac ? "⌘" : "Ctrl", "B"], label: "Εμφάνιση / απόκρυψη φίλτρων" });
      expect(shortcutRows(mac).map(row => row.label)).not.toContain("Εμφάνιση / απόκρυψη μπάρας πλοήγησης");
    }
  });
});

describe("a page tells the top bar which side panels it has", () => {
  test("a claimed side shows its state, toggles through the page, and empties when the page leaves", () => {
    expect(pagePanelsSnapshot()).toEqual({ left: null, right: null, split: null });
    let shown = true;
    const release = claimPagePanel("left", () => { shown = !shown; reportPagePanel("left", { title: "Υποψήφια tracks", name: "υποψηφίων tracks", shown }); });
    reportPagePanel("left", { title: "Υποψήφια tracks", name: "υποψηφίων tracks", shown });
    expect(pagePanelsSnapshot().left).toEqual({ title: "Υποψήφια tracks", name: "υποψηφίων tracks", shown: true });
    expect(pagePanelsSnapshot().right).toBeNull();
    togglePagePanel("left");
    expect(pagePanelsSnapshot().left?.shown).toBe(false);
    togglePagePanel("right"); // a page without that panel: nothing
    // An equal report keeps the same object, so the bar does not render again.
    const before = pagePanelsSnapshot();
    reportPagePanel("left", { title: "Υποψήφια tracks", name: "υποψηφίων tracks", shown: false });
    expect(pagePanelsSnapshot()).toBe(before);
    release();
    expect(pagePanelsSnapshot()).toEqual({ left: null, right: null, split: null });
  });
  test("the next page's claim is not undone by the last page's release", () => {
    const releaseOld = claimPagePanel("right", () => {});
    claimPagePanel("right", () => {});
    reportPagePanel("right", { title: "Επιλεγμένο set", name: "επιλεγμένου set", shown: true });
    releaseOld();
    expect(pagePanelsSnapshot().right?.title).toBe("Επιλεγμένο set");
  });
  test("the tooltips name the panel", () => {
    expect(panelToggleLabel("φίλτρων", true)).toBe("Απόκρυψη φίλτρων");
    expect(panelToggleLabel("υποψηφίων tracks", false)).toBe("Εμφάνιση υποψηφίων tracks");
  });
  test("each page's panels: the Library and Set Builder both sides, the tagging page its right panel, and no other page", () => {
    const sides = (path: string) => [...read(path).matchAll(/usePagePanel\("(left|right)"/g)].map(match => match[1]);
    expect(sides("../src/pages/Library.tsx")).toEqual(["left", "right"]);
    expect(sides("../src/pages/SetBuilder.tsx")).toEqual(["right"]);   // its candidates panel left on 2026-12-10
    expect(sides("../src/pages/TaggingQueue.tsx")).toEqual(["right"]);
    for (const page of ["../src/pages/Glossary.tsx", "../src/pages/Settings.tsx"]) expect(sides(page)).toEqual([]);
  });
  test("a hidden panel takes no room: no folded strip is left, and its content stays mounted", () => {
    const sets = read("../src/pages/SetBuilder.tsx");
    expect(sets).not.toContain("w-6 bg-cm-bg-2/40");
    expect(sets).toContain('${analysisFolded ? "hidden" : "flex"}');
    expect(sets).not.toContain("{!analysisFolded && (");
    expect(read("../src/pages/TaggingQueue.tsx")).toContain('${panelHidden ? "hidden" : "flex"}');
    const library = read("../src/pages/Library.tsx");
    expect(library).toContain(': "gap-0 border-t", !trackShown && "hidden")}');
    expect(library).toMatch(/<PageRail inline=\{!wide\}>\s*<Tabs\s+data-library-track-column[\s\S]*?<TabsContent value="track" forceMount[\s\S]*?<ProfileEditor/);
    expect(library).not.toMatch(/\{(?:trackShown|!trackFolded) &&/);
    const prefs = read("../src/lib/prefs.ts");
    expect(prefs).toContain("libraryInspectorHidden: false,");
    expect(prefs).toContain("tagPanelHidden: false,");
  });
  test("set links and the narrow «Κομμάτι» button show the inspector, and crate links open the left panel", () => {
    const library = read("../src/pages/Library.tsx");
    expect(library).toContain('if (tabParam === "sets") { setKeep("right"); setTab("sets"); setPref("libraryInspectorHidden", false); }');
    expect(library).toContain('const panelTab = isLibraryPanelTab(panelParam) ? panelParam : tabParam === "crates" ? "crates" : null;');
    expect(library).toMatch(/if \(panelTab\) \{\s*setKeep\("left"\);\s*setPref\("libraryFacetPanel", \{ \.\.\.getPref\("libraryFacetPanel"\), open: true, tab: panelTab \}\);\s*\}/);
    expect(library).toContain("if (inspectorHidden) flushSync(() => setInspectorHidden(false));");
  });
  test("no panel has a hide button in its own header (the owner, 2026-11-29): the top bar's buttons show and hide them", () => {
    for (const path of ["../src/pages/SetBuilder.tsx", "../src/components/library/LibrarySidePanel.tsx", "../src/pages/Library.tsx", "../src/pages/TaggingQueue.tsx"]) {
      expect(read(path)).not.toContain("<PanelToggle");
    }
    // One button for the top bar and the rail: the app's tooltip, a 24 px target, the side's panel glyph or the panel's own.
    const button = read("../src/components/ui/PanelToggle.tsx");
    expect(button).toMatch(/export const panelToggleButton = "flex size-\[28px\] shrink-0 /);
    expect(button).toContain("const Icon = icon ?? (side === \"left\" ? PanelLeft : PanelRight);");
    expect(button).toContain("aria-label={title ?? label} aria-pressed={pressed}");
    // A shown panel's glyph is cyan on a cyan tint; a hidden one's is muted on no fill.
    expect(button).toContain('className={cn(panelToggleButton, pressed && "bg-cm-cyan/15 text-cm-cyan hover:bg-cm-cyan/25 hover:text-cm-cyan", className)}');
    expect(button).not.toContain("bg-cm-contrast/8 text-cm-text");
  });
  test("a left panel wears its own glyph beside the sidebar's: the Library's open tab", () => {
    const library = read("../src/pages/Library.tsx");
    expect(library).toContain("const openTab = LIBRARY_PANEL_TAB_LABELS.find(item => item.value === facetPanel.tab);");
    expect(library).toContain('const leftName = openTab?.panelName ?? "φίλτρων";');
    expect(library).toContain('usePagePanel("left", LIBRARY_SIDE_PANEL_TITLE, leftFolded ? foldedName(leftName) : leftName, leftShown,');
    expect(library).toContain("}, openTab?.icon);");
    expect(read("../src/components/layout/TopBar.tsx")).toContain("<PanelToggle side={side} icon={panel.icon} title={panel.title}");
    // The store republishes when only the glyph changes (a tab change in the Library's left panel).
    expect(read("../src/lib/pagePanels.ts")).toContain("now.shown === panel.shown && now.icon === panel.icon)");
  });
  test("a folded panel's top-bar button shows it hidden and explains which column needs room", () => {
    const library = read("../src/pages/Library.tsx");
    expect(library).toContain('`${name} · κρύφτηκε για να χωρέσει η στήλη ${splitLabels.name}`');
    expect(library).toContain('usePagePanel("left", LIBRARY_SIDE_PANEL_TITLE, leftFolded ? foldedName(leftName) : leftName, leftShown,');
    expect(library).toContain('usePagePanel("right", "Track και Set", trackFolded ? foldedName(trackName) : trackName, trackShown,');
    expect(read("../src/components/layout/TopBar.tsx")).toContain("label={panelToggleLabel(panel.name, panel.shown)} pressed={panel.shown}");
  });
});

describe("the right panel's shortcut", () => {
  const dot = (over: Partial<{ key: string; code: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; repeat: boolean }>) =>
    ({ key: ".", code: "Period", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, repeat: false, ...over });
  test("Cmd+. on a Mac, Ctrl+. elsewhere, on the full-stop key, once per press", () => {
    expect(isRightPanelShortcut(dot({ metaKey: true }), true)).toBe(true);
    expect(isRightPanelShortcut(dot({ ctrlKey: true }), false)).toBe(true);
    expect(isRightPanelShortcut({ key: ".", metaKey: true, ctrlKey: false, altKey: false, shiftKey: false }, true)).toBe(true);
    expect(isRightPanelShortcut(dot({ ctrlKey: true }), true)).toBe(false);
    expect(isRightPanelShortcut(dot({ metaKey: true }), false)).toBe(false);
    expect(isRightPanelShortcut(dot({ metaKey: true, shiftKey: true }), true)).toBe(false);
    expect(isRightPanelShortcut(dot({ metaKey: true, repeat: true }), true)).toBe(false);
    expect(isRightPanelShortcut(dot({ metaKey: true, key: ",", code: "Comma" }), true)).toBe(false);
    expect(rightPanelShortcutText(true)).toBe("⌘.");
    expect(rightPanelShortcutText(false)).toBe("Ctrl+.");
  });
  test("the top bar handles it: only on a page with a right panel, never behind a dialog", () => {
    const bar = read("../src/components/layout/TopBar.tsx");
    expect(bar).toContain("if (event.defaultPrevented || !isRightPanelShortcut(event, mac) || hasOpenSurface() || visualsOpen() || !pagePanelsSnapshot().right) return;");
    expect(bar).toMatch(/event\.preventDefault\(\);\s*togglePagePanel\("right"\);/);
    expect(bar).toMatch(/export default function TopBar\(\) \{\s*useLeftPanelShortcut\(\);\s*useRightPanelShortcut\(\);/);
    // No native menu item owns the key, so the page sees it in every host.
    expect(read("../../native/src-tauri/src/lib.rs")).not.toMatch(/CmdOrCtrl\+\./);
    for (const mac of [true, false]) expect(shortcutRows(mac)).toContainEqual({
      keys: [mac ? "⌘" : "Ctrl", "."], label: "Εμφάνιση / απόκρυψη στοιχείων track",
    });
  });
});


describe("the split's shortcut and button («Ενεργό set δίπλα στα Αρχεία»)", () => {
  const slash = (over: Partial<{ key: string; code: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; repeat: boolean }>) =>
    ({ key: "\\", code: "Backslash", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, repeat: false, ...over });
  test("Cmd+\\ on a Mac, Ctrl+\\ elsewhere, on the backslash key, once per press", async () => {
    const { isSplitShortcut, splitShortcutText } = await import("../src/lib/pagePanels");
    expect(isSplitShortcut(slash({ metaKey: true }), true)).toBe(true);
    expect(isSplitShortcut(slash({ ctrlKey: true }), false)).toBe(true);
    expect(isSplitShortcut({ key: "\\", metaKey: true, ctrlKey: false, altKey: false, shiftKey: false }, true)).toBe(true);
    expect(isSplitShortcut(slash({ ctrlKey: true }), true)).toBe(false);
    expect(isSplitShortcut(slash({ metaKey: true }), false)).toBe(false);
    expect(isSplitShortcut(slash({ metaKey: true, shiftKey: true }), true)).toBe(false);
    expect(isSplitShortcut(slash({ metaKey: true, altKey: true }), true)).toBe(false);
    expect(isSplitShortcut(slash({ metaKey: true, repeat: true }), true)).toBe(false);
    expect(isSplitShortcut(slash({ metaKey: true, key: ".", code: "Period" }), true)).toBe(false);
    expect(splitShortcutText(true)).toBe("⌘\\");
    expect(splitShortcutText(false)).toBe("Ctrl+\\");
  });
  test("the top bar handles it only on a page that registered the split, never behind a dialog; the sheet lists it", () => {
    const bar = read("../src/components/layout/TopBar.tsx");
    expect(bar).toContain("if (event.defaultPrevented || !isSplitShortcut(event, mac) || hasOpenSurface() || visualsOpen() || !pagePanelsSnapshot().split) return;");
    expect(bar).toMatch(/event\.preventDefault\(\);\s*togglePagePanel\("split"\);/);
    expect(read("../../native/src-tauri/src/lib.rs")).not.toMatch(/CmdOrCtrl\+\\\\/);
    for (const mac of [true, false]) expect(shortcutRows(mac)).toContainEqual({
      keys: [mac ? "⌘" : "Ctrl", "\\"], label: "Ενεργό set δίπλα στα Αρχεία",
    });
  });
});
