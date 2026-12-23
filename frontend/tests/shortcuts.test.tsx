import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { ShortcutsDialogContent } from "../src/components/ShortcutsDialog";
import { Dialog } from "../src/components/ui/dialog";
import { isTypingTarget } from "../src/lib/keyboardGuard";
import { stepVisible } from "../src/lib/libraryGrouping";
import { libraryViews } from "../src/lib/libraryViews";
import { PREP_KEYS, prepKeyAction, type PrepAction } from "../src/lib/prepQueue";
import { shortcutSections, type ShortcutsContext } from "../src/lib/shortcuts";
import { letterFromEvent, queueShortcuts } from "../src/lib/tagKeys";

const source = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
const panels = {
  left: { title: "Φίλτρα", name: "φίλτρων", shown: true },
  right: { title: "Track", name: "στοιχείων track", shown: true },
  split: { title: "Ενεργό set δίπλα στα Αρχεία", name: "του ενεργού set", shown: false },
};
const sectionsFor = (over: Partial<ShortcutsContext> = {}) => shortcutSections({
  pathname: "/library", search: "", profile: "dj", mac: true, option: "Option",
  hasDeckTrack: false, shownSplit: null, panels: { left: null, right: null, split: null }, ...over,
});
const rows = (section: ReturnType<typeof sectionsFor>[number]) => section.groups.flatMap(group => group.rows);
const keys = (section: ReturnType<typeof sectionsFor>[number]) => rows(section).map(row => row.keys);
const render = (over: Partial<ShortcutsContext>) => renderToStaticMarkup(
  <Dialog open><ShortcutsDialogContent sections={sectionsFor(over)} /></Dialog>,
);

test("the Library table lists navigation and the toggles for its registered panels", () => {
  const [here, global] = sectionsFor({ panels });
  expect(here.title).toBe("Εδώ: Αρχεία");
  expect(keys(here)).toEqual([["J"], ["K"], ["⌘", "B"], ["⌘", "."], ["⌘", "\\"]]);
  expect(rows(here).at(-1)?.label).toBe(panels.split.title);
  expect(global.title).toBe("Παντού");
  expect(keys(global)).not.toContainEqual(["⌘", "."]);
  expect(keys(global)).not.toContainEqual(["⌘", "\\"]);
});

test("each available Library view keeps its own name and drops the table's J/K", () => {
  for (const profile of ["dj", "therapy"] as const) {
    for (const view of libraryViews(profile)) {
      const [here] = sectionsFor({ search: `?view=${view.id}`, profile, panels });
      expect(here.title).toBe(`Εδώ: ${view.label}`);
      const panelKeys = [["⌘", "B"], ["⌘", "."], ["⌘", "\\"]];
      expect(keys(here)).toEqual(view.id === "key"
        ? [["←", "→"], ["↑", "↓"], ["Home", "End"], ["Enter", "Space"], ...panelKeys]
        : panelKeys);
    }
  }
  expect(keys(sectionsFor({ search: "?view=key", profile: "therapy" })[0])).toEqual([["J"], ["K"]]);
});

test("the tagging table supplies the rows for both profiles and placements", () => {
  for (const profile of ["dj", "therapy"] as const) {
    const [listening, ...rating] = queueShortcuts(profile, "Alt");
    const [page, , decks] = sectionsFor({ pathname: "/tag", profile, mac: false, option: "Alt", hasDeckTrack: true });
    expect(page.title).toBe("Εδώ: Αξιολόγηση");
    expect(page.groups.map(group => group.section)).toEqual(rating.map(group => group.section));
    expect(keys(page)).toEqual(rating.flatMap(group => group.rows.map(row => row.keys)));
    for (const row of listening.rows) expect(rows(decks)).toContainEqual(row);

    const [unloaded] = sectionsFor({ pathname: "/tag", profile, option: "Alt" });
    expect(unloaded.groups).toEqual(rating);
    const [embedded] = sectionsFor({ search: "?view=energy", shownSplit: "tag", profile, option: "Alt" });
    expect(embedded.title).toEndWith(" · Αξιολόγηση");
    expect(embedded.groups.slice(1)).toEqual(rating);
    expect(rows(embedded).filter(row => row.keys[0] === "J")).toEqual([{ keys: ["J"], label: "επόμενο" }]);
  }
  const configuredButHidden = { ...panels, split: { title: "Χαρακτηρισμός tracks δίπλα στα Αρχεία", name: "της Αξιολόγησης", shown: true } };
  const [hidden] = sectionsFor({ panels: configuredButHidden });
  expect(keys(hidden)).toEqual([["J"], ["K"], ["⌘", "B"], ["⌘", "."], ["⌘", "\\"]]);
  expect(hidden.title).toBe("Εδώ: Αρχεία");
});

test("the split's focused handle and set controls appear only for the relevant context", () => {
  const [setSplit] = sectionsFor({ shownSplit: "set", panels });
  expect(keys(setSplit)).toEqual([
    ["J"], ["K"], ["←", "→"], ["Home", "End"], ["Enter"], ["↑", "↓"], ["F2"],
    ["F2"], ["Enter"], ["⌘-κλικ", "Space"], ["↑", "↓"], ["⌘", "B"], ["⌘", "."], ["⌘", "\\"],
  ]);
  const [sets] = sectionsFor({ pathname: "/sets", panels: { right: { ...panels.right, name: "επιλεγμένου set" }, split: null } });
  expect(sets.title).toBe("Εδώ: Χτίσιμο set");
  expect(keys(sets)).toEqual([["↑", "↓"], ["F2"], ["⌘", "."]]);
  expect(rows(sets).at(-1)?.label).toBe("Εμφάνιση / απόκρυψη επιλεγμένου set");
  const section = "Λίστα sets (επιλογή set)";
  const expectedRows = (click: string) => [
    { keys: ["F2"], label: "Μετονομασία set" },
    { keys: ["Enter"], label: "Άνοιγμα set" },
    { keys: [click, "Space"], alternatives: true, label: "Προσθήκη / αφαίρεση από την επιλογή" },
    { keys: ["↑", "↓"], alternatives: true, label: "Μετακίνηση στη λίστα" },
  ];
  expect(setSplit.groups.find(group => group.section === section)?.rows).toEqual(expectedRows("⌘-κλικ"));
  const [other] = sectionsFor({ shownSplit: "set", mac: false, hasDeckTrack: true });
  expect(other.groups.find(group => group.section === section)?.rows).toEqual(expectedRows("Ctrl-κλικ"));
  for (const shownSplit of [null, "tag"] as const) {
    expect(sectionsFor({ shownSplit })[0].groups.some(group => group.section === section)).toBe(false);
  }
  expect(sets.groups.some(group => group.section === section)).toBe(false);
});

test("Γρήγορη προετοιμασία shows exactly PREP_KEYS and those caps reach the prep actions", () => {
  const [prep] = sectionsFor({ pathname: "/prep" });
  expect(prep.title).toBe("Εδώ: Γρήγορη προετοιμασία");
  expect(keys(prep).flat().sort()).toEqual(Object.values(PREP_KEYS).sort());
  const codes: Record<PrepAction, string> = {
    accept: "KeyD", earlier: "BracketLeft", later: "BracketRight", bass: "KeyM", keep: "KeyK", next: "Enter", skip: "KeyP", deckA: "KeyA", deckB: "KeyB",
  };
  for (const [action, code] of Object.entries(codes)) expect(prepKeyAction({ code })).toBe(action as PrepAction);
  expect(source("pages/Prep.tsx")).toContain("const action = prepKeyAction({ code: e.code");
});

test("«Πού το έχω» and «Ζωντανές λίστες» name their own shortcut window", () => {
  expect(sectionsFor({ pathname: "/where" })[0].title).toBe("Εδώ: Πού το έχω");
  expect(sectionsFor({ pathname: "/live" })[0].title).toBe("Εδώ: Ζωντανές λίστες");
});

test("the decks are omitted when empty, and their cue digits follow the profile", () => {
  const resting = sectionsFor({ pathname: "/history" });
  expect(resting.map(section => section.title)).toEqual(["Εδώ: Ιστορικό", "Παντού"]);
  expect(keys(resting[0])).toEqual([]);
  const [, , dj] = sectionsFor({ hasDeckTrack: true });
  expect(dj.title).toBe("Decks");
  expect(keys(dj)).toEqual([["Space"], ["←"], ["→"], ["⇧", "←"], ["⇧", "→"], ["1–8"], ["I"], ["O"], ["C"]]);
  const [, , therapy] = sectionsFor({ profile: "therapy", mac: false, hasDeckTrack: true });
  expect(keys(therapy)).toEqual([["Space"], ["←"], ["→"], ["Shift", "←"], ["Shift", "→"], ["I"], ["O"], ["C"]]);
});

test("the rendered window body follows each context and uses an individual cap for each key", () => {
  for (const context of [
    { pathname: "/tag", hasDeckTrack: true },
    { pathname: "/prep", mac: false, option: "Alt" },
  ]) {
    const html = render(context);
    const sections = sectionsFor(context);
    const caps = [...html.matchAll(/<kbd[^>]*>([^<]*)<\/kbd>/g)].map(match => match[1]);
    expect(caps).toEqual(sections.flatMap(section => keys(section).flat()));
    for (const cap of caps) expect(cap).not.toMatch(/[⌘⇧⌥⌃].|(?:Ctrl|Shift|Alt|Option)\s*\+/);
    expect(html).toContain("Συντομεύσεις πληκτρολογίου");
    // The window closes by its frame's ✕ (2026-12-12; a «Κλείσιμο» button in a footer before) and by Esc.
    expect(source("components/ShortcutsDialog.tsx")).not.toContain("showCloseButton={false}");
    expect(html.indexOf(sections[0].title)).toBeLessThan(html.indexOf("Παντού"));
    if (context.pathname === "/tag") {
      expect(html).toContain("Βαθμολογία");
      expect(html.indexOf("Παντού")).toBeLessThan(html.indexOf('aria-label="Decks"'));
      expect(html).not.toContain("Γρήγορη προετοιμασία");
    } else {
      expect(html).toContain("Κράτα τα cues");
      expect(html).not.toContain("Βαθμολογία");
      expect(html).not.toContain('aria-label="Decks"');
    }
  }
});

test("the shell keeps one instant dialog and the shortcuts window participates in surface and tour guards", () => {
  expect(source("components/layout/AppShell.tsx").match(/<ShortcutsDialog \/>/g)).toHaveLength(1);
  const dialog = source("components/ShortcutsDialog.tsx");
  expect(dialog).toContain("<DialogContent data-instant");
  expect(dialog).toContain('noteWindowOpen("shortcuts", open)');
  expect(dialog).toContain('noteWindowOpen("shortcuts", false)');
  expect(dialog).toContain("anyWindowOpen() || hasOpenSurface() || visualsOpen()");
  expect(dialog).toContain("if (open || (!fromPrep && anotherSurfaceIsOpen())) return false;");
  expect(dialog).toContain("show(prep !== null && !isTypingTarget(event.target, prep))");
  expect(dialog).toContain("pathname: prepOpen ? PREP_PATH : pathname");
  expect(dialog).toContain("typingInField(event.target)");
  expect(dialog).toContain("onShortcutsRequest(() =>");
  expect(source("lib/shortcutsWindow.ts")).toContain("window.dispatchEvent(new Event(SHORTCUTS_EVENT));");
  expect(source("components/TourCoach.tsx")).toMatch(/const OTHER_WINDOWS:.*"shortcuts"/);
});

test("the handwritten global and panel shortcuts still match their handlers", () => {
  const [hereMac, globalMac] = sectionsFor({ panels });
  const [hereOther, globalOther] = sectionsFor({ panels, mac: false });
  expect(keys(globalMac)).toEqual([["⌘", "K"], ["⌘", ","], ["⌘", "["], ["⌘", "]"], ["⌘", "⇧", "O"], ["?"], ["Esc"]]);
  expect(keys(globalOther)).toEqual([["Ctrl", "K"], ["Ctrl", ","], ["Alt", "←"], ["Alt", "→"], ["Ctrl", "Shift", "O"], ["?"], ["Esc"]]);
  expect(keys(hereMac).slice(-3)).toEqual([["⌘", "B"], ["⌘", "."], ["⌘", "\\"]]);
  expect(keys(hereOther).slice(-3)).toEqual([["Ctrl", "B"], ["Ctrl", "."], ["Ctrl", "\\"]]);
  expect(source("components/CommandPalette.tsx")).toContain('(e.metaKey || e.ctrlKey) && letterFromEvent(e) === "k"');
  const platformModifier = "if (mac ? !event.metaKey || event.ctrlKey : !event.ctrlKey || event.metaKey) return false;";
  for (const [component, functionName, handlerFile, keyCheck] of [
    ["components/SettingsDialog.tsx", "isSettingsShortcut", "lib/settingsWindow.ts", 'event.key === "," || event.code === "Comma"'],
    ["components/layout/TopBar.tsx", "isLeftPanelShortcut", "lib/pagePanels.ts", 'event.code === "KeyB"'],
    ["components/layout/TopBar.tsx", "isRightPanelShortcut", "lib/pagePanels.ts", 'event.code === "Period"'],
    ["components/layout/TopBar.tsx", "isSplitShortcut", "lib/pagePanels.ts", 'event.code === "Backslash"'],
    ["components/visuals/VisualsMode.tsx", "isVisualsShortcut", "lib/visuals.ts", 'event.code === "KeyO"'],
  ]) {
    expect(source(component)).toContain(`${functionName}(event, mac)`);
    const handler = source(handlerFile).split(`function ${functionName}(`)[1].split("\n}")[0];
    expect(handler).toContain(keyCheck);
    expect(handler).toContain(platformModifier);
    expect(handler).toContain(functionName === "isVisualsShortcut" ? "event.altKey || !event.shiftKey" : "event.altKey || event.shiftKey");
  }
  expect(source("components/ui/dialog.tsx")).toContain("onEscapeKeyDown=");
  expect(source("components/ShortcutsDialog.tsx")).toContain('event.key !== "?"');
});

test("the handwritten deck keys still match MiniPlayer's handler", () => {
  const mini = source("components/MiniPlayer.tsx").split("// Physical I/O/C")[1].split('window.addEventListener("keydown"')[0];
  for (const part of [
    'e.ctrlKey || e.metaKey || e.altKey || (e.code === "Space" && e.shiftKey)',
    "!current || !ownsPlaybackKeys(a, primary)",
    'else if (e.code === "Space")',
    'if (e.key === "ArrowRight")', 'a.currentTime + (e.shiftKey ? 30 : 5)',
    'if (e.key === "ArrowLeft")', 'a.currentTime - (e.shiftKey ? 30 : 5)',
    'const kind = ({ KeyI: "entry", KeyO: "exit", KeyC: "cue" }',
    'if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;',
    "const padIndex = cuePadIndex(e.code)", "padIndex !== null && !e.shiftKey && cuePadKeysEnabled()",
  ]) expect(mini).toContain(part);
  expect(source("lib/keyboardGuard.ts")).toContain("/^(?:Digit|Numpad)([1-8])$/");
});

test("the Library, split and focused control shortcuts still match their handlers", () => {
  const library = source("pages/Library.tsx");
  expect(library).toContain('if (letter !== "j" && letter !== "k") return;');
  expect(library).toContain('const next = letter === "j" ? idx + 1 : idx - 1;');
  expect(library).toContain("if (inView || tagShown) return;");
  expect(library).toContain('const tagShown = splitShown && splitPart === "tag";');
  expect(library).toContain("<LibrarySplitColumn room={splitShown ? room : null} part={splitPart}>");
  expect(source("components/ShortcutsDialog.tsx")).not.toMatch(/libraryFacetPanel|cratesShown/);
  const column = source("components/library/LibrarySplitColumn.tsx");
  expect(column).toContain("const shownPart = room === null ? null : part;");
  expect(column).toContain("reportShownSplitPart(shownPart);");
  expect(column).toContain('direction: "horizontal"');
  expect(column).toContain("reverse: true");
  const resize = source("lib/useResizable.ts");
  for (const part of ['"horizontal" ? "ArrowRight"', '"horizontal" ? "ArrowLeft"', '(e.key === grow) !== reverse',
    'e.key === "Home") next = min', 'e.key === "End") next = cap', 'e.key === "Enter") next = initial']) expect(resize).toContain(part);
  const wheel = source("components/ui/KeyWheel.tsx");
  for (const part of ['event.key === "Enter" || event.key === " "', 'event.key === "ArrowRight") target = `${num % 12 + 1}${ring}`',
    'event.key === "ArrowLeft") target = `${(num + 10) % 12 + 1}${ring}`', 'event.key === "ArrowUp") target = `${num}B`',
    'event.key === "ArrowDown") target = `${num}A`', 'event.key === "Home") target = `12${ring}`',
    'event.key === "End") target = `11${ring}`']) expect(wheel).toContain(part);
  expect(source("components/SetTimeline.tsx")).toContain('event.key !== "ArrowUp" && event.key !== "ArrowDown"');
  expect(source("components/PairNoteField.tsx")).toContain('if (event.key === "F2") { event.preventDefault(); onEdit(); }');
  const sets = source("components/ManageSetsList.tsx");
  expect(sets).toContain('event.key === "F2"');
  expect(sets).toContain('event.key !== " " && event.key !== "Enter"');
  expect(sets).toContain('onSelect({ shift: false, toggle: event.key === " " })');
  expect(sets).toContain("toggle: mac ? event.metaKey : event.ctrlKey");
  expect(sets).toContain('if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;');
});

function libraryKeys(initialRows: number[], initialId: number) {
  const library = source("pages/Library.tsx");
  const keys = library.split("// J/K navigation")[1];
  const code = new Bun.Transpiler({ loader: "ts" }).transformSync([
    library.slice(library.indexOf("const select = useCallback(async (id:"), library.indexOf("  // Settings stays over")),
    keys.slice(keys.indexOf("function onKey("), keys.indexOf('window.addEventListener("keydown", onKey)')),
  ].join("\n"));
  const reads: { id: number; reply: () => void; fail: () => void }[] = [];
  const scroll: number[] = [];
  const errors: string[] = [];
  const handlers = new Function("scope", `
    const { isTypingTarget, letterFromEvent, stepVisible, initialRows, initialId, reads, scroll, errors } = scope;
    const inView = false, tagShown = false;
    const rows = ids => ids.map(id => ({ id }));
    let view = rows(initialRows), grouped = null, selected = { track: { id: initialId } }, loading = false;
    const selectionRequest = { current: 0 }, selectionStep = { current: initialId };
    const useCallback = fn => fn;
    const setSelected = next => { selected = typeof next === "function" ? next(selected) : next; };
    const setSelectionLoading = next => { loading = next; };
    const toast = { error: message => errors.push(message) };
    const api = { getTrack: id => new Promise((resolve, reject) => {
      reads.push({ id, reply: () => resolve({ track: { id } }), fail: () => reject(new Error("unavailable")) });
    }) };
    const scrollToIndex = index => scroll.push(index);
    const tableRef = { current: { scrollToIndex } };
    ${code}
    return { onKey, select, selected: () => selected?.track.id, loading: () => loading,
      show: (ids, order) => {
        grouped = order ? { order: rows(order) } : null;
        view = grouped ? grouped.order.filter(row => ids.includes(row.id)) : rows(ids);
      } };
  `)({ isTypingTarget, letterFromEvent, stepVisible, initialRows, initialId, reads, scroll, errors }) as {
    onKey: (e: Partial<KeyboardEvent>) => void;
    select: (id: number) => Promise<void>;
    selected: () => number | undefined;
    loading: () => boolean;
    show: (ids: number[], order?: number[]) => void;
  };
  return { ...handlers, reads, scroll, errors, press: (key: string) => handlers.onKey({ key, target: null, repeat: true }) };
}

test("the Library K handler leaves modified or cancelled key events and scroll position alone", () => {
  const { onKey, reads, scroll } = libraryKeys([21, 42], 42);
  for (const key of ["k", "κ"]) {
    for (const flag of ["metaKey", "ctrlKey", "altKey", "shiftKey", "isComposing", "defaultPrevented"]) {
      onKey({ key, code: "KeyK", target: null, [flag]: true });
      expect(reads).toEqual([]);
      expect(scroll).toEqual([]);
    }
  }
  onKey({ key: "k", code: "KeyK", target: null });
  expect(reads.map(read => read.id)).toEqual([21]);
  expect(scroll).toEqual([0]);
});

test("J and K step the Library with a Greek keyboard layout too", () => {
  const { onKey, reads } = libraryKeys([10, 20, 30], 20);
  onKey({ key: "ξ", code: "KeyJ", target: null });
  onKey({ key: "κ", code: "KeyK", target: null });
  onKey({ key: "κ", code: "KeyK", target: null });
  onKey({ key: "δ", code: "KeyD", target: null });
  expect(reads.map(read => read.id)).toEqual([30, 20, 10]);
});

test("held J and K use pending rows, stop at both ends, and only the latest read opens the editor", async () => {
  const keys = libraryKeys([10, 20, 30, 40, 50], 20);
  for (const key of "jjjjkkkkk") keys.press(key);
  expect(keys.reads.map(read => read.id)).toEqual([30, 40, 50, 40, 30, 20, 10]);
  expect(keys.scroll).toEqual([2, 3, 4, 3, 2, 1, 0]);
  expect(keys.selected()).toBeUndefined();
  keys.reads[0].reply();
  keys.reads[1].fail();
  await Promise.resolve();
  expect(keys.selected()).toBeUndefined();
  expect(keys.loading()).toBe(true);
  expect(keys.errors).toEqual([]);
  keys.reads.at(-1)!.reply();
  await Promise.resolve();
  expect(keys.selected()).toBe(10);
  expect(keys.loading()).toBe(false);
});

test("a failed track load leaves an empty editor and J continues from the failed row", async () => {
  const keys = libraryKeys([10, 20, 30, 40], 20);
  keys.press("j");
  keys.reads[0].fail();
  await Promise.resolve();
  expect(keys.selected()).toBeUndefined();
  expect(keys.loading()).toBe(false);
  expect(keys.errors).toHaveLength(1);
  keys.press("j");
  expect(keys.reads.map(read => read.id)).toEqual([30, 40]);
});

test("a click moves the cursor while loading, and J/K follow the new list order and folded rows", () => {
  const keys = libraryKeys([10, 20, 30, 40, 50], 20);
  keys.press("j");
  void keys.select(50);
  keys.show([50, 40, 30]);
  keys.press("j");
  keys.show([50, 30], [50, 40, 30]);
  keys.press("j");
  keys.show([70, 90]);
  keys.press("k");
  keys.press("j");
  expect(keys.reads.map(read => read.id)).toEqual([30, 50, 40, 30, 70]);
  expect(keys.scroll).toEqual([2, 1, 1, 0]);
});
