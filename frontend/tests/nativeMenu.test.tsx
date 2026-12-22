// The Mac menu bar: what the page puts in it, and how a pick comes back (lib/nativeMenu.ts, lib/menus/appMenus.ts).
import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { Play, X } from "../src/lib/icons";
import { libraryViews } from "../src/lib/libraryViews";
import { menuSymbol } from "../src/lib/menuSymbols";
import { deckBarMenu, fileMenu, helpMenu, screensMenu, viewMenu, type DeckBarContext, type FileMenuContext, type ViewMenuContext } from "../src/lib/menus/appMenus";
import { deckMenuEntries, type DeckControls } from "../src/lib/menus/deckMenu";
import { SEPARATOR, type MenuEntry } from "../src/lib/menus/entries";
import type { TrackMenuContext } from "../src/lib/menus/trackMenu";
import { MARK_KINDS } from "../src/lib/midi";
import { installNativeMenu, menuScreens, PAGE_MENUS, shellMenus, type PageMenus } from "../src/lib/nativeMenu";
import { shortcutSections } from "../src/lib/shortcuts";
import type { Track } from "../src/lib/types";

const source = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
const nothing = () => {};
const none = (): PageMenus => ({ file: [], view: [], screens: [], "deck-a": [], "deck-b": [], help: [] });
const flat = (entries: readonly MenuEntry[]): MenuEntry[] => entries.flatMap(entry => (entry.type === "sub" ? [entry, ...flat(entry.entries)] : [entry]));
const named = (entries: readonly MenuEntry[], label: string) => flat(entries).find(entry => "label" in entry && entry.label === label) as Extract<MenuEntry, { type: "item" | "check" }>;
const keysOf = (entries: readonly MenuEntry[]) => flat(entries).flatMap(entry => ("shortcut" in entry && entry.shortcut ? [entry.shortcut] : []));

const track = { id: 7, title: "Τίτλος", artist: "Καλλιτέχνης", file_name: "a.mp3", absolute_path: "/x/a.mp3", personal_status: "approved", bpm: 140 } as unknown as Track;
const trackContext = {
  profile: "dj", deckPlaying: { A: false, B: false }, mixRunning: false, sets: [], ownSetId: null, load: nothing, addToSet: nothing, newSet: nothing,
  edit: nothing, setStatus: nothing, bpm: nothing, openArtist: nothing, showInLibrary: nothing, reveal: nothing, copy: nothing,
} as unknown as TrackMenuContext;
const controls: DeckControls = {
  looping: false, keylock: true, loopReason: null, keylockReason: null, loop: nothing, toggleKeylock: nothing, sectionLoop: "Break · 16 bars",
  keyShift: { shift: 0, key: "8A", reason: null, set: nothing }, phrase: { reason: null, nudgeReason: null, lit: false, sync: nothing, nudge: nothing },
  sectionEnd: { reason: null, pending: 0, rows: (["pause", "drop", "break", "bass", "loop"] as const).map(id => ({ id, label: id, checked: false, reason: null })), run: nothing, cancel: nothing },
  dropVerdict: { target: { start_s: 60, verdict: null, called: "Drop" } as never, reason: null, answer: nothing },
};
const deck = (over: Partial<DeckBarContext> = {}): DeckBarContext => ({
  reason: null, playing: false, keys: true, sync: { on: false, reason: null, quantize: true, toggle: nothing, toggleQuantize: nothing },
  cues: [{ seconds: 61.5, label: "1:01 · Entry" }], toggle: nothing, seek: nothing, mark: nothing, jump: nothing,
  own: deckMenuEntries("A", track, trackContext, nothing, controls), ...over,
});
const file = (over: Partial<FileMenuContext> = {}): FileMenuContext => ({
  recording: "off", outsideMaster: false, analysis: true, record: nothing, stop: nothing, setVideo: nothing, exports: nothing, scan: nothing, analyse: nothing, prep: nothing, ...over,
});
const view = (over: Partial<ViewMenuContext> = {}): ViewMenuContext => ({
  back: true, forward: false, step: nothing, palette: nothing, panels: {
    left: { title: "Φίλτρα", name: "φίλτρων", shown: true }, split: { title: "Set", name: "set", shown: false }, right: { title: "Track", name: "track", shown: false },
  }, togglePanel: nothing, twoDeck: true, decksOnTop: false, decksShown: true, deckRating: false, set: nothing, theme: "dark", setTheme: nothing,
  background: nothing, visuals: nothing, visualsWindow: nothing, ...over,
});
const help = { firstSteps: nothing, shortcuts: nothing, glossary: nothing, whatsNew: nothing, releases: nothing, logs: nothing };

const navGroups = [
  { items: [{ to: "/dashboard", label: "Πίνακας" }] },
  { items: [{ to: "/library", label: "Αρχεία" }, { to: "/collections", label: "Πηγές", subItems: [{ to: "/provenance", label: "Προέλευση λιστών" }] }] },
  { items: [{ to: "/settings", label: "Ρυθμίσεις" }] },
];
const routes = (groups: ReturnType<typeof menuScreens>) => groups.map(group => group.map(screen => screen.route));

describe("«Οθόνες»", () => {
  test("the sidebar's groups in its order, sub-items after their parent, then the pages outside it, settings last", () => {
    expect(routes(menuScreens(navGroups))).toEqual([["dashboard"], ["library", "collections", "provenance"], ["artists", "history", "glossary"], ["settings"]]);
    // A page the install lacks or the profile hides is simply not there, and an empty group leaves no line.
    expect(routes(menuScreens([]))).toEqual([["artists", "history", "glossary"]]);
  });
  test("the profile's views follow «Αρχεία» by their old addresses, and every route is one the page may navigate to", () => {
    for (const profile of ["dj", "therapy"] as const) {
      const views = libraryViews(profile);
      const groups = menuScreens(navGroups, views);
      expect(groups[1].slice(0, views.length + 1).map(screen => screen.label)).toEqual(["Αρχεία", ...views.map(item => item.label)]);
      for (const route of routes(groups).flat()) expect(route).toMatch(/^[a-z0-9-]{1,32}$/);
    }
  });
  test("the sidebar publishes its own filtered list", () => {
    expect(source("components/layout/Sidebar.tsx")).toContain("publishMenuScreens(menuScreens(groups, libraryViews(profile)))");
  });
});

describe("a deck's menu", () => {
  test("the transport and the cues come before the right-click menu's entries; loading and eject close it", () => {
    const labels = deckBarMenu("A", deck()).map(entry => (entry.type === "separator" ? "-" : "label" in entry ? entry.label : ""));
    expect(labels.slice(0, 2)).toEqual(["Αναπαραγωγή", "Στην αρχή του track"]);
    expect(labels.slice(-2)).toEqual(["Αφαίρεση από το Deck", "Φόρτωση και στο Deck B"]);
    for (const label of ["Loop", "Key lock", "Τονικότητα", "Κατάσταση", "BPM"]) expect(labels).toContain(label);
    expect(labels).not.toContain("Deck A");
    expect(named(deckBarMenu("A", deck({ playing: true })), "Παύση")).toBeDefined();
  });
  test("only the deck that owns the playback keys shows them, and they are the keys the shortcuts window lists", () => {
    expect(keysOf(deckBarMenu("B", deck({ keys: false })))).toEqual([]);
    const listed = shortcutSections({ pathname: "/library", search: "", profile: "dj", mac: true, option: "⌥", hasDeckTrack: true, shownSplit: null, panels: { left: null, right: null, split: null } })
      .find(section => section.kind === "decks")!.groups.flatMap(group => group.rows).filter(row => row.keys[0] !== "1–8").map(row => row.keys.join(""));
    expect(keysOf(deckBarMenu("A", deck())).sort()).toEqual(listed.sort());
  });
  test("an empty deck keeps its entries, disabled with the reason; a single deck has no Sync", () => {
    const entries = deckBarMenu("B", deck({ reason: "το Deck B είναι άδειο", keys: false, own: [], cues: [], sync: null }));
    for (const entry of entries) if (entry.type !== "separator") expect(entry).toMatchObject({ disabled: true, reason: "το Deck B είναι άδειο" });
    expect(entries[entries.length - 1].type).not.toBe("separator");
  });
  test("a cue entry marks the kind its key writes", () => {
    const marked: number[] = [];
    const entries = deckBarMenu("A", deck({ mark: kind => marked.push(kind) }));
    for (const name of ["Entry", "Exit", "Cue"]) named(entries, `Νέο ${name} στη θέση αναπαραγωγής`).onSelect();
    expect(marked.map(kind => MARK_KINDS[kind])).toEqual(["entry", "exit", "cue"]);
  });
});

test("«Αρχείο»: one entry starts and stops the recording, and says why it cannot start", () => {
  expect(named(fileMenu(file({ recording: "on" })), "Διακοπή εγγραφής").disabled).toBe(false);
  expect(named(fileMenu(file({ outsideMaster: true })), "Εγγραφή set")).toMatchObject({ disabled: true, reason: "το κομμάτι παίζει εκτός master" });
  expect(named(fileMenu(file({ analysis: false })), "Ανάλυση…")).toBeUndefined();
});

test("«Προβολή»: the open page's panels with their keys and ticks, none on a page without them", () => {
  expect(named(viewMenu(view()), "Φίλτρα")).toMatchObject({ type: "check", checked: true, shortcut: "⌘B" });
  const bare = viewMenu(view({ panels: { left: null, right: null, split: null } }));
  expect(keysOf(bare)).toEqual(["⌘K", "⌘[", "⌘]", "⌘⇧O"]);
  bare.forEach((entry, index) => { if (entry.type === "separator") expect(bare[index + 1]?.type).not.toBe("separator"); });
});

test("every icon a menu can carry has its symbol", () => {
  const screens = [...menuScreens(navGroups, libraryViews("dj")), ...menuScreens([], libraryViews("therapy"))];
  const all = [fileMenu(file()), fileMenu(file({ recording: "on" })), viewMenu(view()), helpMenu(help), screensMenu(screens, nothing), deckBarMenu("A", deck()), deckBarMenu("A", deck({ playing: true }))];
  const missing = all.flatMap(flat).filter(entry => "icon" in entry && entry.icon && !menuSymbol(entry.icon)).map(entry => ("label" in entry ? entry.label : ""));
  expect(missing).toEqual([]);
  // The sidebar's own icons, which the fixture above leaves out.
  const sidebar = source("components/layout/Sidebar.tsx");
  const symbols = source("lib/menuSymbols.ts");
  for (const [, icon] of sidebar.slice(sidebar.indexOf("const GROUPS"), sidebar.indexOf("const openPalette")).matchAll(/icon: (\w+)/g)) expect(symbols).toContain(`  [${icon}, "`);
});

describe("the bridge to the shell", () => {
  const listeners = new Map<string, (event: unknown) => void>();
  const before = (globalThis as { window?: unknown }).window;
  const page = { addEventListener: (type: string, run: (event: unknown) => void) => listeners.set(type, run), removeEventListener: (type: string) => listeners.delete(type) } as Record<string, unknown>;
  afterEach(() => { (globalThis as { window?: unknown }).window = before; });

  test("entries become the shell's: symbols, keys, ticks, reasons, one line of text", () => {
    const { menus } = shellMenus({
      ...none(),
      file: [
        { type: "item", icon: Play, label: "Α\nΒ", shortcut: "Space", onSelect: nothing }, SEPARATOR,
        { type: "check", label: "Γ", checked: true, disabled: true, reason: "γιατί", onSelect: nothing },
        { type: "label", label: "Δ" }, { type: "sub", icon: X, label: "Ε", entries: [{ type: "radio", label: "x".repeat(200), checked: false, onSelect: nothing }] },
      ],
    }, 3);
    expect(menus.map(menu => menu.id)).toEqual([...PAGE_MENUS]);
    expect(JSON.parse(JSON.stringify(menus[0].entries))).toEqual([
      { kind: "item", id: "3.file.0", label: "Α Β", symbol: "play", keys: "Space" }, { kind: "separator" },
      { kind: "item", id: "3.file.2", label: "Γ", checked: true, disabled: true, tip: "γιατί" },
      { kind: "item", id: "3.file.3", label: "Δ", disabled: true },
      { kind: "sub", label: "Ε", symbol: "xmark", entries: [{ kind: "item", id: "3.file.4.0", label: `${"x".repeat(89)}…`, checked: false }] },
    ]);
  });

  test("a pick runs what stood there in the answer it came from, a disabled one nothing", () => {
    (globalThis as { window?: unknown }).window = page;
    const ran: string[] = [];
    let label = "πρώτο";
    const stop = installNativeMenu(() => { const own = label; return { ...none(), help: [{ type: "item", label: own, onSelect: () => ran.push(own) }, { type: "item", label: "όχι", disabled: true, onSelect: () => ran.push("όχι") }] }; });
    const ask = page.__cratemindMenu as (opening: boolean) => string;
    const id = (answer: string, index = 0) => JSON.parse(answer).at(-1).entries[index].id as string;
    const pick = (detail: string) => listeners.get("cm:menu")!({ detail });
    const first = ask(true);
    label = "δεύτερο";
    const second = ask(false);
    pick(id(first)); pick(id(second)); pick(id(second, 1)); pick("unknown");
    expect(ran).toEqual(["πρώτο", "δεύτερο"]);
    stop();
    expect(page.__cratemindMenu).toBeUndefined();
    expect(listeners.size).toBe(0);
  });
});
