// The switch to «Μία οθόνη» inside today's app: «two decks» never changes under a deck that plays alone, a deck A that waits moves
// to the engine once, what stays mounted behind the new screen draws nothing over it, and the shell's own order. That the real
// players live through it is shown in a browser (.claude/rules/one-screen.md).
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { toast } from "sonner";
import { DesignRow } from "../src/components/DesignRow";
import * as effectList from "../src/components/FxRackPicker";
import * as navBar from "../src/components/layout/NavBar";
import { OneBroken } from "../src/components/layout/OneMount";
import Sidebar from "../src/components/layout/Sidebar";
import * as settingRow from "../src/components/settings/SettingRow";
import * as popover from "../src/components/ui/popover";
import * as tooltip from "../src/components/ui/tooltip";
import * as capabilities from "../src/lib/capabilities";
import { resetDesignForTests, useDecksFollow, useDesign } from "../src/lib/design";
import { resetFirstRunForTests } from "../src/lib/firstRun";
import { setFxPickerPeek } from "../src/lib/fxPickerPeek";
import { resetLastPlayingDeck } from "../src/lib/lastPlayingDeck";
import { viewMenu, type ViewMenuContext } from "../src/lib/menus/appMenus";
import type { MenuEntry } from "../src/lib/menus/entries";
import { registerDeckTransport, type DeckTransport } from "../src/lib/mix/deckTransport";
import * as mixSession from "../src/lib/mix/mixSession";
import { alwaysTwoDecks, resetMixer, setMidiConnected } from "../src/lib/mixer";
import { currentMenuScreens, publishMenuScreens } from "../src/lib/nativeMenu";
import * as playbackAudio from "../src/lib/playbackAudio";
import { PlayerProvider, releaseAudio, reportPlayback, usePlayer, useTwoDeck } from "../src/lib/player";
import { getPref, resetPrefs, setPref } from "../src/lib/prefs";
import { registerLoadInfo } from "../src/lib/transitionNote";
import type { MediaLike } from "../src/lib/media";
import type { Track } from "../src/lib/types";

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");

// A small in-memory host for React's commits (as tests/decksOnTop.test.ts): no layout, CSS, playback or network.
class ElementHost extends EventTarget {
  readonly nodeType = 1;
  readonly namespaceURI = "http://www.w3.org/1999/xhtml";
  readonly tagName: string;
  readonly attributes = new Map<string, string>();
  readonly children: object[] = [];
  readonly style = { setProperty() {} };
  parent: ElementHost | null = null;
  textContent = "";
  constructor(readonly ownerDocument: EventTarget, name = "div") { super(); this.tagName = name.toUpperCase(); }
  setAttribute(name: string, value: string) { this.attributes.set(name, value); }
  removeAttribute(name: string) { this.attributes.delete(name); }
  appendChild(node: object) { this.children.push(node); if (node instanceof ElementHost) node.parent = this; }
  insertBefore(node: object, before: object) { this.children.splice(this.children.indexOf(before), 0, node); if (node instanceof ElementHost) node.parent = this; }
  removeChild(node: object) { this.children.splice(this.children.indexOf(node), 1); }
  /** Only for «[hidden]». */
  closest(selector: string): ElementHost | null { return selector === "[hidden]" && this.attributes.has("hidden") ? this : this.parent?.closest(selector) ?? null; }
}

const rootStyle = new Map<string, string>();
let page: EventTarget & { createElement(name: string): ElementHost };
let saved: (readonly [string, PropertyDescriptor | undefined])[] = [];
let undo: (() => void)[] = [];
let root: Root;

beforeEach(() => {
  page = Object.assign(new EventTarget(), {
    nodeType: 9, activeElement: null, querySelectorAll: () => [], querySelector: () => null,
    documentElement: { dataset: {}, style: { setProperty: (k: string, v: string) => rootStyle.set(k, v), removeProperty: (k: string) => rootStyle.delete(k) } },
    createElement: (name: string) => new ElementHost(page, name), createElementNS: (_: string, name: string) => new ElementHost(page, name),
    createTextNode: (value: string) => ({ nodeType: 3, nodeValue: value }),
  });
  const window = Object.assign(new EventTarget(), { document: page, HTMLIFrameElement: class {}, innerWidth: 2300, innerHeight: 1300, setTimeout, clearTimeout, setInterval, clearInterval });
  const globals = { document: page, window, IS_REACT_ACT_ENVIRONMENT: true };
  saved = Object.keys(globals).map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
  for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  resetPrefs(); resetFirstRunForTests(); resetDesignForTests(); resetLastPlayingDeck(); resetMixer();
  setPref("profileChosen", true);
});
afterEach(async () => {
  await act(async () => root?.unmount());
  for (const run of undo.splice(0).reverse()) run();
  resetPrefs(); resetFirstRunForTests(); resetDesignForTests(); resetLastPlayingDeck(); resetMixer();
  setFxPickerPeek(null); publishMenuScreens([]); rootStyle.clear();
  for (const [name, descriptor] of saved) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else Reflect.deleteProperty(globalThis, name); }
});
async function mount(node: ReactNode) {
  const host = new ElementHost(page);
  root = createRoot(host as unknown as Element);
  await act(async () => root.render(node));
  return host;
}
const spy = (made: { mockRestore(): void }) => { undo.push(() => made.mockRestore()); };
const track = (id: number) => ({ id, title: `Δοκιμή ${id}`, file_name: `${id}.wav`, absolute_path: `/synthetic/${id}.wav`, missing: false }) as Track;
const pick = (design: "classic" | "one") => act(async () => setPref("design", design));

/** Deck A as MiniPlayer registers it: a source, its place, and when its load first played. */
function deckA() {
  const deck = { onEngine: false, playing: false, at: 0, startedAt: null as number | null, trackId: 1 as number | null, loops: 0, seeks: [] as number[] };
  const media = Object.assign(new EventTarget(), { pause() {} }) as unknown as MediaLike;
  const transport = () => ({
    trackId: deck.trackId, onEngine: deck.onEngine, media, ready: true, position: () => deck.at, seekTo: (s: number) => { deck.seeks.push(s); }, engine: { clearLoop: () => { deck.loops += 1; } },
  }) as unknown as DeckTransport;
  undo.push(registerDeckTransport("A", transport), registerLoadInfo("A", () => (deck.trackId === null ? null : { trackId: deck.trackId, startedAt: deck.startedAt })), () => releaseAudio(media));
  const report = (playing: boolean) => act(async () => { deck.playing = playing; if (playing) deck.startedAt ??= 1; reportPlayback(media, { trackId: 1, playing, status: "", primary: true, deck: "A" }); });
  return { deck, media, report };
}

let player: ReturnType<typeof usePlayer>;
let two: boolean;
/** The shell's own three lines (their place in AppShell is pinned below). */
function Shell() { player = usePlayer(); const one = useDesign() === "one"; useDecksFollow(one); two = useTwoDeck(); return null; }
const app = () => mount(<PlayerProvider><Shell /></PlayerProvider>);
const load = (deck: "A" | "B", id: number, play = false) => act(async () => { player.load(deck, track(id), { play }); });

describe("«two decks» follows the design, but never under a deck that plays alone", () => {
  test("with nothing playing it follows at once, both ways", async () => {
    await app();
    expect([alwaysTwoDecks(), two]).toEqual([false, false]);
    await pick("one");
    expect([alwaysTwoDecks(), two]).toEqual([true, true]);
    await pick("classic");
    expect([alwaysTwoDecks(), two]).toEqual([false, false]);
  });

  test("deck A plays alone: held to «Μία οθόνη» until it stops, held back to today's design until it stops", async () => {
    const { deck, report } = deckA();
    await app();
    await load("A", 1);
    await report(true);
    await pick("one");
    expect([alwaysTwoDecks(), two]).toEqual([false, false]);
    await report(false);
    expect([alwaysTwoDecks(), two]).toEqual([true, true]);
    await report(true);
    await pick("classic");
    expect([alwaysTwoDecks(), two, deck.loops]).toEqual([true, true, 0]);
    await report(false);
    // One deck again, which has no button for a loop: it is let go as the state falls, once.
    expect([alwaysTwoDecks(), two, deck.loops]).toEqual([false, false, 1]);
    await report(true); await report(false);
    expect(deck.loops).toBe(1);
  });

  test("a track on deck B or a controller ends the wait, and no loop is touched for that", async () => {
    const { deck, report } = deckA();
    await app();
    await load("A", 1);
    await report(true);
    await pick("one");
    await load("B", 2);
    expect([alwaysTwoDecks(), two]).toEqual([true, true]);
    await pick("classic");
    expect([alwaysTwoDecks(), two]).toEqual([false, true]); // two loaded decks are two decks in today's design too
    await act(async () => player.eject("B"));
    expect([alwaysTwoDecks(), two]).toEqual([false, false]);
    await pick("one");
    expect(two).toBe(false);
    await act(async () => setMidiConnected(true));
    expect([alwaysTwoDecks(), two]).toEqual([true, true]);
    await pick("classic");
    expect([alwaysTwoDecks(), two, deck.loops]).toEqual([false, true, 0]);
  });

  test("in today's design alone nothing is ever asked of it", async () => {
    const { deck, report } = deckA();
    await app();
    await load("A", 1);
    await report(true);
    await load("B", 2);
    await act(async () => player.eject("B"));
    await report(false);
    expect([alwaysTwoDecks(), two, deck.loops, player.token]).toEqual([false, false, 0, 1]);
  });
});

describe("deck A on the way to «Μία οθόνη»", () => {
  test("loaded paused and never played: it loads again on the engine, at its place, and is no new load in the history", async () => {
    const { deck, media } = deckA();
    await app();
    await load("A", 1);
    const recent = getPref("recentDeckLoads");
    deck.at = 42;
    await pick("one");
    expect([player.token, player.slots.A.autoPlay, player.current?.id]).toEqual([2, false, 1]);
    deck.at = 0;
    await act(async () => { media.dispatchEvent(new Event("loadedmetadata")); });
    expect(deck.seeks).toEqual([42]);
    expect(getPref("recentDeckLoads")).toEqual(recent);
    await pick("classic"); // the way back loads nothing
    expect(player.token).toBe(2);
  });

  test("a deck that has played, was started by its load, stands on the engine or holds no track stays as it is", async () => {
    spy(spyOn(playbackAudio, "unlockPlaybackAudio").mockResolvedValue(undefined as never));
    const { deck, report } = deckA();
    await app();
    await pick("one");
    expect(player.token).toBe(0);
    await pick("classic");
    await load("A", 1);
    await report(true);
    await pick("one");
    await report(false); // stopped: the state follows now, the load does not move
    expect([two, player.token]).toEqual([true, 1]);
    await pick("classic");
    await load("A", 1, true); // pressed a moment ago, still loading
    deck.startedAt = null;
    await pick("one");
    expect(player.token).toBe(2);
    await pick("classic");
    await load("A", 1);
    deck.onEngine = true;
    await pick("one");
    expect(player.token).toBe(3);
  });

  test("a running mix keeps the decks it placed", async () => {
    deckA();
    await app();
    await load("A", 1);
    spy(spyOn(mixSession, "getMixSession").mockReturnValue({ ...mixSession.getMixSession(), status: "loading" }));
    await pick("one");
    expect([two, player.token]).toEqual([true, 1]);
  });
});

describe("what stays mounted behind «Μία οθόνη» draws nothing over it", () => {
  test("the sidebar: no bar and no clearance for one, but its pages stay in the Mac menu", async () => {
    let bars = 0;
    spy(spyOn(navBar, "default").mockImplementation((() => { bars += 1; return null; }) as never));
    spy(spyOn(capabilities, "useCapabilities").mockReturnValue({ identity: true, analysis: true, artist_enrichment: true, backup_import: true, complete_backup: true }));
    setPref("navBarPosition", "bottom");
    await mount(<MemoryRouter initialEntries={["/library"]}><Sidebar /></MemoryRouter>);
    expect([bars > 0, rootStyle.get("--cm-dock-clearance")]).toEqual([true, "4.5rem"]);
    const screens = currentMenuScreens().flat().map(screen => screen.route);
    expect(screens).toContain("library");
    publishMenuScreens([]);
    bars = 0;
    await pick("one");
    expect([bars, rootStyle.has("--cm-dock-clearance"), currentMenuScreens().flat().map(screen => screen.route)]).toEqual([0, false, screens]);
    await pick("classic");
    expect([bars > 0, rootStyle.get("--cm-dock-clearance")]).toEqual([true, "4.5rem"]);
  });

  test("Shift + BEATS: no effect list from a button inside a `hidden` box; it opens as today in a folded dock", async () => {
    let open = false;
    const through = ({ children }: { children?: ReactNode }) => children;
    spy(spyOn(popover, "Popover").mockImplementation(((props: { open: boolean; children: ReactNode }) => { open = props.open; return props.children; }) as never));
    spy(spyOn(popover, "PopoverTrigger").mockImplementation(through as never));
    spy(spyOn(popover, "PopoverContent").mockImplementation((() => null) as never));
    spy(spyOn(tooltip, "Tip").mockImplementation(through as never));
    const picker = <effectList.FxRackPicker deck="A" mirrored={false} presetId="echo" noBpm={false} disabled={false} />;
    const draw = (hidden: boolean) => act(async () => root.render(<div className={hidden ? "grid" : "hidden"} hidden={hidden}>{picker}</div>));
    const step = async () => { await act(async () => setFxPickerPeek("A")); const was = open; await act(async () => setFxPickerPeek(null)); return was; };
    await mount(<div className="hidden" hidden={false}>{picker}</div>);
    expect(await step()).toBe(true);
    await draw(true);
    expect(await step()).toBe(false);
    await draw(false);
    expect(await step()).toBe(true);
  });
});

describe("the switch's own places", () => {
  const view = (design?: ViewMenuContext["design"]) => viewMenu({
    back: true, forward: true, step() {}, palette() {}, panels: { left: null, right: null, split: null }, togglePanel() {}, twoDeck: true, decksOnTop: false, decksShown: true,
    deckRating: false, set() {}, theme: "dark", setTheme() {}, background() {}, visuals() {}, visualsWindow() {}, design,
  }).map(entry => (entry.type === "separator" ? "-" : "label" in entry ? entry.label : ""));
  const entry: MenuEntry = { type: "check", label: "Μία οθόνη", checked: true, onSelect() {} };

  test("«Προβολή»: the entry stands before the theme; with «Μία οθόνη» on, what writes today's look or walks its history is out", () => {
    const today = view();
    expect(today).toEqual(["Παλέτα εντολών", "Πίσω στην προηγούμενη οθόνη", "Μπροστά στην επόμενη οθόνη", "-", "Εμφάνιση decks", "Decks στην κορυφή", "Γρήγορη βαθμολογία στα decks", "-",
      "Θέμα εμφάνισης", "Επιλογή φόντου…", "Οπτικά σε όλο το παράθυρο", "Οπτικά σε ξεχωριστό παράθυρο"]);
    expect(view({ one: false, entry: false })).toEqual(today);
    expect(view({ one: false, entry })).toEqual([...today.slice(0, 8), "Μία οθόνη", ...today.slice(8)]);
    expect(view({ one: true, entry })).toEqual(["Παλέτα εντολών", "-", "Μία οθόνη", "Θέμα εμφάνισης", "Οπτικά σε όλο το παράθυρο", "Οπτικά σε ξεχωριστό παράθυρο"]);
  });

  test("the Mac menu asks the whole rule and counts the way back anew after a visit", () => {
    const menu = read("components/layout/NativeMenu.tsx");
    expect(menu).toContain('design: { one, entry: designSwitchEntry(design, false) },');
    expect(menu).toContain("usePagePlace(one)");
  });

  const row = () => renderToStaticMarkup(<DesignRow />);
  test("the row in Settings: nothing without the test tools; its help, and the reason while it waits", () => {
    expect(row()).toBe("");
    setPref("testTools", true);
    expect(row()).toContain("Σχεδιασμός");
    expect(row()).toMatch(/aria-pressed="true".*>Κλασικός<.*aria-pressed="false".*>Μία οθόνη</);
    expect(row()).toContain("Η «Μία οθόνη» δείχνει decks, λίστα και set μαζί. Ο κλασικός μένει όπως είναι.");
    expect(row()).not.toContain(' disabled=""');
    setPref("design", "one");
    setPref("testTools", false);
    expect(row()).toMatch(/aria-pressed="false".*>Κλασικός<.*aria-pressed="true".*>Μία οθόνη</);
    expect(row()).toContain("Φόντο, διαφάνεια, διάταξη και πίνακας από κάτω είναι του κλασικού. Η «Μία οθόνη» έχει τα δικά της στο «Φόντο» της επάνω μπάρας.");
    spy(spyOn(mixSession, "getMixSession").mockReturnValue({ ...mixSession.getMixSession(), status: "transitioning" }));
    expect(row()).toContain("Τώρα δεν αλλάζει: γίνεται μίξη.");
    expect(row().match(/ disabled=""/g)).toHaveLength(2);
  });

  test("a press on the row switches at once; one that comes too late says why", async () => {
    setPref("testTools", true);
    const told: string[] = [];
    spy(spyOn(toast, "info").mockImplementation(((text: string) => { told.push(text); return 1; }) as never));
    let press!: (next: "classic" | "one") => void;
    spy(spyOn(settingRow, "ChoiceGroup").mockImplementation(((props: { onChange: typeof press }) => { press = props.onChange; return null; }) as never));
    await mount(<DesignRow />);
    await act(async () => press("one"));
    expect([getPref("design"), told]).toEqual(["one", []]);
    spy(spyOn(mixSession, "getMixSession").mockReturnValue({ ...mixSession.getMixSession(), status: "armed" }));
    await act(async () => press("classic"));
    expect([getPref("design"), told]).toEqual(["one", ["Τώρα δεν αλλάζει: γίνεται μίξη."]]);
  });

  test("Settings and the palette offer it, and the profile asks before it changes the design", () => {
    const settings = read("pages/Settings.tsx");
    expect(settings).toMatch(/<SettingsCard title="Θέμα">\s*<DesignRow \/>\s*<SettingRow label="Θέμα εμφάνισης">/);
    expect(settings).toContain("onChange={next => { const why = profileBusy(next); if (why) sayDesignWaits(why); else setLibraryProfile(next); }}");
    const palette = read("components/CommandPalette.tsx");
    const at = palette.indexOf("{design.shown && ");
    expect(at).toBeGreaterThan(palette.indexOf('<CommandGroup heading="Εμφάνιση">'));
    expect(palette.slice(at, at + 500)).toContain("onSelect={() => { setOpen(false); design.toggle(); }}");
    expect(palette).toContain('design.design === "one" ? "Σχεδιασμός: Κλασικός" : "Σχεδιασμός: Μία οθόνη"');
  });

  test("a broken «Μία οθόνη» says that the music goes on, and the way back is forced", () => {
    const html = renderToStaticMarkup(<OneBroken report="TypeError: x" retry={() => {}} />);
    for (const text of ["Η «Μία οθόνη» σταμάτησε από σφάλμα", "Τα decks και ο mixer συνεχίζουν. Στον κλασικό σχεδιασμό τα βρίσκεις όπως ήταν.",
      "Πίσω στον κλασικό", "Δοκίμασε ξανά", "Αντιγραφή σφάλματος", "TypeError: x"]) expect(html).toContain(text);
    const source = read("components/layout/OneMount.tsx");
    expect(source).toContain('setDesign("classic", { force: true })');
    expect(source).toMatch(/<ErrorBoundary scope="page" resetKey=\{pathname \+ search\} fallback=\{[^]*<Suspense/); // a chunk that did not come lands there too
  });
});

describe("the shell", () => {
  const shell = read("components/layout/AppShell.tsx");

  test("the design first, then the decks' state, then the layout's own answer", () => {
    expect(shell).toMatch(/const one = useDesign\(\) === "one";\n(?:\s*\/\/[^\n]*\n)*\s*useDecksFollow\(one\);\n(?:\s*\/\/[^\n]*\n)*\s*const decks = useTwoDeck\(\);\n(?:\s*\/\/[^\n]*\n)*\s*const twoDeck = decks && !one;/);
    // The sound hears the real answer, everything the shell draws the layout's.
    expect(shell).toContain("useMasterHostWatcher(decks);\n  useFxRack(decks);");
    expect(shell.match(/\(decks\)/g)).toHaveLength(2);
  });

  test("the decks and the mix driver: once, side by side, under no condition and no key, in a box that is hidden and never taken out", () => {
    expect(shell.match(/<DeckDock\b/g)).toHaveLength(1);
    expect(shell.match(/<MixConductor\b/g)).toHaveLength(1);
    expect(shell).toMatch(/<DeckDock\s[^/]*bare=\{one\}\s*top=\{decksTop\}\s*\/>\s*<MixConductor \/>/);
    expect(shell.match(/ hidden=\{one\}/g)).toHaveLength(1);
    const grid = shell.indexOf(" hidden={one}");
    const opened = shell.lastIndexOf("<", grid);
    expect(shell.slice(opened, grid)).toStartWith("<div className={decksTop ? ");
    expect(shell.indexOf("<Sidebar key={profile}")).toBeGreaterThan(grid);
    // The new screen comes after the grid, which holds everything of today's from the sidebar to the dock.
    expect(shell).toMatch(/<\/div>\s*<\/div>\s*\{one && <OneMount \/>\}\s*<MixAnnouncer \/>/);
  });

  test("what is left out while it is on, and the room and the toasts it gets", () => {
    for (const part of ["SoftAuroraBackground", "TopBar", "TourCoach"]) expect(shell).toContain(`        {!one && <${part} />}\n`);
    expect(shell).toContain('setProperty("--cm-player-height", `${one ? 0 : totalHeight}px`);\n  }, [one, totalHeight]);');
    expect(shell).toContain("mobileOffset={one ? { bottom: 64, right: 16, left: 16 } : { bottom: toastBottom, right: toastRight, left: 16 }}");
  });

  test("only OneMount names the new screen's folder", () => {
    expect(read("components/layout/OneMount.tsx")).toContain('lazy(() => import("../../one/OneScreen"))');
    for (const file of ["components/layout/AppShell.tsx", "app/App.tsx", "components/layout/NativeMenu.tsx", "components/DesignRow.tsx"]) expect(read(file)).not.toMatch(/["'/]one\//);
  });
});
