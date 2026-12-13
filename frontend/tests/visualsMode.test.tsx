import { suppressPlaybackShortcut } from "../src/lib/keyboardGuard";
import { secondsChoices, secondsLabel } from "../src/lib/projectm";
import { CONTROLS_IDLE_MS, SHORTCUTS_FADE_MS, SHORTCUTS_SHOW_MS, normalizeTrackNameMode, takeVisualsArrows } from "../src/lib/visuals";
import { visualsKeyAction } from "../src/lib/visualsKeys";
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { VisualsLayer, type MilkdropPanel, type VisualsLayerProps } from "../src/components/visuals/VisualsLayer";
import {
  DEFAULT_VISUALS_SCENE, TRACK_NAME_MS, VISUALS_SCENES, closeVisuals, isVisualsScene, isVisualsShortcut, nextShownTrack, openVisuals,
  startedDeck, toggleVisuals, trackLine, visualsOpen, visualsShortcutText,
} from "../src/lib/visuals";
import { DEFAULT_PREFS } from "../src/lib/prefs";

const src = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
const css = src("index.css");

const noop = () => {};
const props = (over: Partial<VisualsLayerProps> = {}): VisualsLayerProps => ({
  scene: "line-spiral", awake: true, reduce: false, name: null, fullscreen: null,
  onScene: noop, onTrackNameMode: noop, onFullscreen: noop, onExit: noop, onShortcuts: noop, ...over,
});
const render = (over: Partial<VisualsLayerProps> = {}) => renderToString(<VisualsLayer {...props(over)} />);

describe("the layer", () => {
  test("covers the window, names itself, and offers the scenes and the exit, in Greek", () => {
    const html = render();
    expect(html).toContain('role="region"');
    expect(html).toContain('tabindex="-1"');
    expect(html).toContain('aria-label="Οπτικά"');
    expect(html).toContain("fixed inset-0 z-[60]");
    for (const scene of VISUALS_SCENES) expect(html).toContain(scene.label);
    // «Όνομα track» has no switch in the controls (the owner, 2026-12-11): S and the name's X set it.
    expect(html).not.toContain('aria-label="Όνομα track"');
    expect(html).toContain('aria-label="Έξοδος από τα Οπτικά"');
    expect(html).toContain("Esc");
    expect(html).not.toContain("Μειωμένη κίνηση");
  });

  test("the controls show only while awake, and the pointer hides with them", () => {
    const awake = render();
    expect(awake).toContain("data-awake");
    expect(awake).not.toContain("cursor-none");
    const asleep = render({ awake: false });
    expect(asleep).toContain("pointer-events-none opacity-0");
    expect(asleep).toContain("cursor-none");
  });

  test("full screen has no button: the key and the double-click are its ways", () => {
    for (const fullscreen of [null, false, true]) {
      const html = render({ fullscreen });
      expect(html).not.toContain("data-visuals-fullscreen");
      expect(html).not.toContain("Πλήρης οθόνη");
    }
  });

  test("a new track's line shows over the picture, with one live region that stays", () => {
    const html = render({ name: { text: "Artist – Title", id: 3, fades: true } });
    expect(html).toContain("data-visuals-track");
    expect(html).toContain("cm-visuals-name");
    expect(html.match(/role="status"/g)?.length).toBe(1);
    expect(html.split("Artist – Title").length - 1).toBe(2); // the live region and the line
    expect(render()).toContain('role="status"');
    expect(render()).not.toContain("data-visuals-track");
    const always = render({ trackNameMode: "always", name: { text: "Artist – Title", id: 3, fades: false } });
    expect(always).toContain("data-visuals-track");
    expect(always).not.toContain("cm-visuals-name");
  });

  test("reduced motion says the picture stays still", () => {
    expect(render({ reduce: true })).toContain("Μειωμένη κίνηση: η εικόνα μένει ακίνητη.");
  });

  test("the scene is the child it is given, under the controls", () => {
    const html = render({ children: <canvas data-test-scene /> });
    expect(html.indexOf("data-test-scene")).toBeLessThan(html.indexOf("data-visuals-controls"));
  });

  test("the shortcuts overlay stays visible independently of the controls", () => {
    const html = render({ awake: false, fullscreen: false, shortcuts: { mac: true, closing: false, onClose: noop } });
    expect(html).toContain('role="note"');
    expect(html).toContain("Κλείσιμο συντομεύσεων");
    expect(html).toContain("Decks");
    expect(html).toContain("⌥");
    expect(html).toContain("↩");
    expect(html.indexOf('role="note"')).toBeGreaterThan(html.indexOf("data-visuals-controls"));
    expect(html).not.toContain('role="dialog"');
    expect(html).not.toContain('data-state="open"');
  });

  test("only the picture takes right-click and double-click", () => {
    const steps: number[] = [];
    let prevented = 0;
    let fullscreen = 0;
    const picture = (over: Partial<VisualsLayerProps>) => VisualsLayer(props({
      onMilkdropStep: dir => steps.push(dir), onFullscreen: () => { fullscreen++; }, ...over,
    })).props.children[0].props;
    const context = { preventDefault: () => { prevented++; } };
    const plain = picture({ fullscreen: null });
    plain.onContextMenu(context);
    expect(prevented).toBe(1);
    expect(steps).toEqual([]);
    expect(plain.onDoubleClick).toBeUndefined();
    const milkdrop = picture({ scene: "milkdrop", fullscreen: false });
    milkdrop.onContextMenu(context);
    expect(prevented).toBe(2);
    expect(steps).toEqual([1]);
    milkdrop.onDoubleClick();
    expect(fullscreen).toBe(1);
  });
});

describe("the store and its rules", () => {
  test("open, close and toggle", () => {
    closeVisuals();
    expect(visualsOpen()).toBe(false);
    openVisuals();
    expect(visualsOpen()).toBe(true);
    toggleVisuals();
    expect(visualsOpen()).toBe(false);
    toggleVisuals();
    closeVisuals();
    expect(visualsOpen()).toBe(false);
  });

  test("Cmd+Shift+O on a Mac, Ctrl+Shift+O elsewhere, by the key's place (a Greek layout types «ο»)", () => {
    const key = (over: Partial<Parameters<typeof isVisualsShortcut>[0]>) =>
      ({ key: "o", code: "KeyO", metaKey: false, ctrlKey: false, altKey: false, shiftKey: true, ...over });
    expect(isVisualsShortcut(key({ metaKey: true }), true)).toBe(true);
    expect(isVisualsShortcut(key({ metaKey: true, key: "ο" }), true)).toBe(true);
    expect(isVisualsShortcut(key({ ctrlKey: true }), false)).toBe(true);
    expect(isVisualsShortcut(key({ ctrlKey: true }), true)).toBe(false);
    expect(isVisualsShortcut(key({ metaKey: true, shiftKey: false }), true)).toBe(false);
    expect(isVisualsShortcut(key({ metaKey: true, altKey: true }), true)).toBe(false);
    expect(isVisualsShortcut(key({ metaKey: true, repeat: true }), true)).toBe(false);
    expect(isVisualsShortcut(key({ metaKey: true, code: "KeyP", key: "p" }), true)).toBe(false);
    expect(visualsShortcutText(true)).toBe("⌘⇧O");
    expect(visualsShortcutText(false)).toBe("Ctrl+Shift+O");
  });

  test("a track's line as the lists show it", () => {
    expect(trackLine({ artist: "A", title: "T", file_name: "f.wav" })).toBe("A – T");
    expect(trackLine({ artist: "", title: "T", file_name: "f.wav" })).toBe("T");
    expect(trackLine({ artist: null, title: " T ", file_name: "f.wav" })).toBe("T");
    expect(trackLine({ artist: "A", title: "", file_name: "" })).toBe("A");
    expect(trackLine({ artist: "", title: "", file_name: "" })).toBeNull();
    // A file without tags is named by its file, as on the decks.
    expect(trackLine({ artist: "", title: "", file_name: "untagged.wav" })).toBe("untagged.wav");
    expect(trackLine({ artist: "A", title: null, file_name: "untagged.aif" })).toBe("A – untagged.aif");
    expect(trackLine(null)).toBeNull();
  });

  test("the name shows for a new playing track only: a pause and a play of the same track never show it again", () => {
    let last: number | null = null;
    const look = (id: number | null) => { const next = nextShownTrack(last, id); last = next.lastId; return next.show; };
    expect(look(null)).toBe(false);
    expect(look(7)).toBe(true); // on open, the track that plays
    expect(look(7)).toBe(false);
    expect(look(null)).toBe(false); // paused
    expect(look(7)).toBe(false); // the same track again
    expect(look(9)).toBe(true);
  });

  test("only a deck that starts names its track: a deck that stops never hands the name back to the other deck's track", () => {
    // Review pass 2: A plays X, B starts Y, B pauses to restart on the phrase, B plays again.
    const was = { A: false, B: false };
    let last: number | null = null;
    const track = { A: 1, B: 2 } as const;
    const look = (now: { A: boolean; B: boolean }, lastDeck: "A" | "B" | null) => {
      const deck = startedDeck(was, now, lastDeck);
      was.A = now.A; was.B = now.B;
      const next = nextShownTrack(last, deck ? track[deck] : null);
      last = next.lastId;
      return next.show ? deck : null;
    };
    expect(look({ A: true, B: false }, "A")).toBe("A"); // X, on open
    expect(look({ A: true, B: true }, "B")).toBe("B"); // Y starts
    expect(look({ A: true, B: false }, "A")).toBe(null); // B paused: X is not new
    expect(look({ A: true, B: true }, "B")).toBe(null); // Y again: not new
    // Both start in one look: the one that started last.
    expect(startedDeck({ A: false, B: false }, { A: true, B: true }, "B")).toBe("B");
    expect(startedDeck({ A: true, B: true }, { A: true, B: true }, "B")).toBe(null);
  });

  test("the preferences: Line Spiral and the names on by default; a stored unknown scene reads as the default", () => {
    expect(DEFAULT_PREFS.visualsScene).toBe(DEFAULT_VISUALS_SCENE);
    expect(DEFAULT_VISUALS_SCENE).toBe("line-spiral");
    expect(DEFAULT_PREFS.visualsTrackNameMode).toBe("change");
    expect(isVisualsScene("prismatic-burst")).toBe(true);
    expect(isVisualsScene("heatwave")).toBe(false);
  });

  test("the legacy off switch migrates only where the new mode is absent", () => {
    expect(normalizeTrackNameMode(undefined, false)).toBe("off");
    expect(normalizeTrackNameMode(undefined, true)).toBe("change");
    expect(normalizeTrackNameMode(undefined, undefined)).toBe("change");
    for (const mode of ["change", "always", "off"]) expect(normalizeTrackNameMode(mode, false)).toBe(mode);
    expect(normalizeTrackNameMode("unknown", false)).toBe("change");
    expect(src("lib/prefs.ts")).toContain("visualsTrackNameMode: normalizeTrackNameMode(stored?.visualsTrackNameMode, stored?.visualsTrackNames)");
  });
});

describe("the wiring (read from source)", () => {
  const mode = src("components/visuals/VisualsMode.tsx");

  test("closed, the mode renders nothing; open, the listener only while the picture moves on a visible page", () => {
    expect(mode).toContain("if (!open || typeof document === \"undefined\") return null;");
    expect(mode).toContain("useDrive(visible && !reduce)");
    expect(mode).toContain("made.close();");
    const taps = src("lib/visualsAudio.ts");
    expect(taps).toContain("existingPlaybackContext()"); // never builds a context
    expect(mode).not.toContain("playbackContext()\n");
    expect(taps).not.toMatch(/\bplaybackContext\(/);
  });

  test("Escape leaves unless a dialog or menu is open over it, and the shortcut never fires under one", () => {
    expect(mode).toContain("!event.isTrusted || event.defaultPrevented || hasOpenSurface()");
    expect(mode.indexOf("listenForVisualsKeys(window")).toBeLessThan(mode.indexOf('window.addEventListener("keydown", hold, true)'));
    expect(mode).toContain("!isVisualsShortcut(event, mac) || hasOpenSurface()");
  });

  test("the page is marked while it is open: the toasts hide, the app under it is inert, its background stays still", () => {
    expect(mode).toContain('document.documentElement.setAttribute("data-visuals", "")');
    expect(mode).toContain('app?.setAttribute("inert", "")');
    expect(mode).toContain('app?.removeAttribute("inert")');
    expect(mode).toContain('focus.matches(":focus-visible")'); // only a keyboard focus holds the controls
    expect(css).toContain(":root[data-visuals] [data-sonner-toast]:not(.cm-toast-visuals) { display: none !important; }");
    // Except a recording that stopped by itself (the owner, 2026-12-13): both of its toasts carry the class.
    const recorder = src("lib/recorder.ts");
    expect(recorder).toContain('export const SHOWN_OVER_VISUALS = "cm-toast-visuals";');
    expect(recorder.match(/Η εγγραφή σταμάτησε[^`]*`, \{\n\s+className: SHOWN_OVER_VISUALS,/g)?.length).toBe(2);
    expect(src("components/layout/SoftAuroraBackground.tsx")).toContain('covered ? "visuals"');
  });

  test("the page under it hears no key, its windows close the mode, and a hidden control gives its focus back", () => {
    // Keys: the decks' (earlier in the window's capture phase) still act; the page's shortcuts never do.
    expect(mode).toContain("root.current?.contains(event.target))) event.stopPropagation()");
    expect(src("components/visuals/VisualsLayer.tsx")).toContain("onKeyDown={event => event.stopPropagation()}");
    expect(src("components/layout/Sidebar.tsx")).toContain("hasOpenSurface() || visualsOpen()");
    expect(src("components/layout/TopBar.tsx")).toContain("hasOpenSurface() || visualsOpen()");
    // A window of the app or a menu item's page would open behind the mode (and its full screen).
    // Only a window that opens while the mode is open: the palette's close is still unreported at the mode's first render.
    expect(mode).toContain("const sawWindow = useRef(windowOpen);");
    expect(mode).toContain("const opened = windowOpen && !sawWindow.current;");
    expect(mode).not.toContain("if (windowOpen) closeVisuals();");
    // Above the app's z-50 surfaces (the controller's FX list peek is portalled after the layer).
    expect(src("components/visuals/VisualsLayer.tsx")).toContain("fixed inset-0 z-[60]");
    expect(mode).toContain("onAboutRequest(closeVisuals), onFirstStepsRequest(closeVisuals), onSettingsRequest(closeVisuals), onNavigateRequest(closeVisuals)");
    // The controls hide with a clicked control's focus: it goes back to the layer.
    expect(mode).toContain("root.current.contains(focus)) root.current.focus({ preventScroll: true })");
    // Full screen ends with the mode (the ref is gone by the cleanup), and Windows' caption buttons hide under it.
    expect(mode).toContain("const layer = root.current;");
    expect(mode).toContain("if (layer && document.fullscreenElement === layer)");
    expect(css).toContain(":root[data-visuals] [data-window-controls] { display: none !important; }");
    expect(src("components/layout/WindowControls.tsx")).toContain("data-window-controls");
    // Reduced motion: no intro, and a change of the system's setting starts the scene again.
    expect(mode).toContain("intro={!paused} paused={paused}");
    expect(mode).toContain("<SceneBoundary key={`${scene}:${reduce}`}"); // onFail follows the key (MilkDrop)
  });

  test("the name's animation lasts TRACK_NAME_MS and rests under reduced motion", () => {
    expect(css).toContain(`.cm-visuals-name { animation: cm-visuals-name ${TRACK_NAME_MS}ms`);
    expect(css).toContain(":root[data-reduce-motion] .cm-visuals-name { animation: none; }");
  });

  test("the overlay holds the idle timer, returns focus from its X, and closes with a reduced-motion-aware fade", () => {
    expect(SHORTCUTS_SHOW_MS).toBe(10_000);
    expect(SHORTCUTS_FADE_MS).toBe(400);
    expect(mode).toContain('const held = shortcutsRef.current === "open"');
    expect(mode).toContain('querySelector("[data-visuals-shortcuts]")?.contains(document.activeElement)');
    expect(mode).toContain("setTimeout(closeShortcuts, SHORTCUTS_SHOW_MS)");
    expect(mode).toContain('changeShortcuts(reduceRef.current ? null : "closing")');
    expect(css).toContain(`.cm-visuals-keys { transition: opacity ${SHORTCUTS_FADE_MS}ms`);
    expect(css).toContain("@media (prefers-reduced-motion: reduce) { .cm-visuals-keys { transition: none; } }");
    expect(css).toContain(":root[data-reduce-motion] .cm-visuals-keys { transition: none; }");
  });

  test("the ways in: the command palette, the background popover in the top bar, and the shortcuts sheet", () => {
    expect(src("components/CommandPalette.tsx")).toContain("openVisuals()");
    expect(src("components/layout/AppearanceControls.tsx")).toContain("openVisuals()");
    expect(src("lib/shortcuts.ts")).toContain('combo(visualsShortcutText(mac), "Οπτικά σε όλο το παράθυρο")');
    expect(src("components/ShortcutsDialog.tsx")).toContain("sections={shortcutSections({");
    expect(src("components/layout/AppShell.tsx")).toContain("<VisualsMode />");
  });
});

describe("the MilkDrop scene", () => {
  const mode = src("components/visuals/VisualsMode.tsx");
  const md = (part: Partial<MilkdropPanel>): MilkdropPanel => ({
    preset: "x", state: "ready", note: null, auto: true, seconds: 30, favouritesOnly: false, favourite: false, order: "random", showName: false,
    eligibleFavourites: 1, favouriteFailed: false, available: 42, ...part,
  });

  test("its panel shows only on that scene: the preset, «Φόρτωση…» while it loads, the buttons always enabled", () => {
    expect(render()).not.toContain("data-visuals-milkdrop");
    const ready = render({ scene: "milkdrop", milkdrop: md({ preset: "Geiss - Cauldron" }) });
    expect(ready).toContain("data-visuals-milkdrop=");
    expect(ready).toContain("Geiss - Cauldron");
    expect(ready).toContain('title="Geiss - Cauldron"');
    expect(ready).toContain('aria-label="Προηγούμενο preset"');
    expect(ready).toContain('aria-label="Επόμενο preset"');
    expect(ready).toContain("Αυτόματη αλλαγή");
    expect(ready).toContain("Τα presets δεν έχουν ελεγχθεί για αναλαμπές.");
    const loading = render({ scene: "milkdrop", milkdrop: md({ preset: null, state: "loading" }) });
    expect(loading).toContain("Φόρτωση…");
    const panel = loading.slice(loading.indexOf("data-visuals-milkdrop="));
    expect(panel.match(/aria-label="(Επόμενο|Προηγούμενο) preset"/g)?.length).toBe(2);
    expect(panel.slice(0, panel.indexOf("Αυτόματη αλλαγή"))).not.toContain('disabled=""');
  });

  test("the star: one constant name, pressed for a favourite, its title says what a press does; a failed write says so", () => {
    const off = render({ scene: "milkdrop", milkdrop: md({ favourite: false }) });
    expect(off).toMatch(/aria-label="Αγαπημένο" aria-pressed="false" data-milkdrop-favourite="true" title="Προσθήκη στα αγαπημένα \(F\)"/);
    const on = render({ scene: "milkdrop", milkdrop: md({ favourite: true }) });
    expect(on).toMatch(/aria-label="Αγαπημένο" aria-pressed="true" data-milkdrop-favourite="true" title="Αφαίρεση από τα αγαπημένα \(F\)"/);
    // A toggle that is on takes its tone (the owner, 2026-12-11): the star in amber, filled.
    expect(on).toMatch(/data-milkdrop-favourite="true"[^>]*class="[^"]*border-cm-amber\/50[^"]*text-cm-amber/);
    expect(off).not.toMatch(/data-milkdrop-favourite="true"[^>]*class="[^"]*border-cm-amber/);
    expect(render({ scene: "milkdrop", milkdrop: md({ preset: null, state: "loading" }) })).not.toContain('aria-label="Αγαπημένο"');
    expect(render({ scene: "milkdrop", milkdrop: md({ favouriteFailed: true }) })).toContain("Δεν αποθηκεύτηκε το αγαπημένο.");
  });

  test("«Μόνο αγαπημένα» is a heart: on only with a favourite in the folder, always able to turn off, filled and toned while on", () => {
    const heart = (html: string) => html.match(/<button[^>]*aria-label="Μόνο αγαπημένα"[^>]*>/)![0];
    const none = render({ scene: "milkdrop", milkdrop: md({ eligibleFavourites: 0 }) });
    expect(heart(none)).toContain('disabled=""');
    expect(heart(none)).toContain('aria-pressed="false"');
    expect(none).toContain("Δεν υπάρχουν αγαπημένα presets ακόμη.");
    const turnedOn = render({ scene: "milkdrop", milkdrop: md({ eligibleFavourites: 0, favouritesOnly: true, note: "noFavourites" }) });
    expect(heart(turnedOn)).not.toContain('disabled=""');
    expect(heart(turnedOn)).toContain('aria-pressed="true"');
    expect(heart(turnedOn)).toContain("border-cm-rose/50");
    expect(turnedOn).toContain("Κανένα αγαπημένο preset δεν είναι διαθέσιμο.");
    expect(render({ scene: "milkdrop", milkdrop: md({ note: "host" }) })).toContain("Δεν ήταν δυνατή η φόρτωση των presets.");
  });

  test("one bar starts with the scene; the hints follow it, and the warning stands beside the count in the corner", () => {
    const html = render({ scene: "milkdrop", milkdrop: md({ available: 10183 }) });
    const at = (mark: string) => html.indexOf(mark);
    const bar = at("data-visuals-bar");
    expect(bar).toBeGreaterThan(-1);
    expect(html.match(/surface-menu p-2/g)).toHaveLength(1); // one box, not two
    const order = [bar, at('aria-label="Σκηνή"'), at("data-visuals-milkdrop="), at("data-visuals-exit"), at("data-visuals-notes"),
      at("data-visuals-corner"), at("data-visuals-count"), at("data-milkdrop-warning")];
    expect(order.every(index => index > -1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(html).toMatch(/<p data-milkdrop-warning="true" class="[^"]*px-3 py-1\.5 text-ui /);
    // The other scenes keep the same bar, without the MilkDrop part or the corner.
    const plain = render();
    expect(plain).toContain("data-visuals-bar");
    expect(plain).not.toContain("data-visuals-corner");
  });

  test("the panel is icons: previous, next, the automatic change, the order in two colours; the warning has a box of its own", () => {
    const html = render({ scene: "milkdrop", milkdrop: md({}) });
    const panelHtml = html.slice(html.indexOf("data-visuals-milkdrop="), html.indexOf("data-milkdrop-warning"));
    for (const name of ["Προηγούμενο preset", "Επόμενο preset", "Αυτόματη αλλαγή", "Μόνο αγαπημένα"]) expect(panelHtml).toContain(`aria-label="${name}"`);
    expect(panelHtml).not.toContain(">Προηγούμενο<");
    expect(panelHtml).not.toContain('role="switch"');
    expect(panelHtml).not.toContain("Όνομα preset");
    expect(panelHtml).not.toContain("αναλαμπές");
    expect(html).toMatch(/<p data-milkdrop-warning="true"[^>]*>[^<]*(<span[^>]*>[^<]*<\/span>)?[^<]*Τα presets δεν έχουν ελεγχθεί για αναλαμπές\.<\/p>/);
    const order = (value: "random" | "folder") => render({ scene: "milkdrop", milkdrop: md({ order: value }) }).match(/<button[^>]*data-milkdrop-order="[a-z]+"[^>]*>/)![0];
    expect(order("random")).toContain('aria-label="Σειρά presets: Τυχαία σειρά"');
    expect(order("random")).toContain("border-cm-violet/50");
    expect(order("folder")).toContain('aria-label="Σειρά presets: Σειρά φακέλου"');
    expect(order("folder")).toContain("border-cm-chartreuse/50");
    // No tooltip component inside the mode: native titles only.
    expect(src("components/visuals/VisualsLayer.tsx")).not.toContain("<Tip");
  });

  test("an empty folder: a line and «Ρυθμίσεις MilkDrop», no player buttons", () => {
    const empty = render({ scene: "milkdrop", milkdrop: md({ preset: null, state: "empty" }) });
    expect(empty).toContain("Δεν υπάρχουν presets ακόμη.");
    expect(empty).toContain("Ρυθμίσεις MilkDrop");
    expect(empty).not.toContain('aria-label="Επόμενο preset"');
    expect(mode).toContain('openSettings("milkdrop")');
  });

  test("no tooltip inside the mode: it would portal under the layer", () => {
    expect(src("components/visuals/VisualsLayer.tsx")).not.toMatch(/<Tip\b|from "..\/ui\/tooltip"/);
  });

  test("a failure hides the panel and says so in a live region outside the picture's hidden wrapper", () => {
    const failed = render({ scene: "milkdrop", milkdrop: md({ preset: null, state: "failed" }) });
    expect(failed).not.toContain("data-visuals-milkdrop=");
    expect(failed).toContain("Το MilkDrop δεν λειτουργεί εδώ. Διάλεξε άλλη σκηνή.");
    const line = failed.indexOf("data-visuals-milkdrop-failed");
    expect(failed.lastIndexOf('role="status"', line)).toBeGreaterThan(failed.indexOf("</div>")); // after the aria-hidden wrapper closes
    expect(line).toBeLessThan(failed.indexOf("data-visuals-controls"));
    // While it draws, the region is there and empty.
    const ready = render({ scene: "milkdrop", milkdrop: md({}) });
    expect(ready).toContain("data-visuals-milkdrop-failed");
    expect(ready).not.toContain("Το MilkDrop δεν λειτουργεί");
    expect(render()).not.toContain("data-visuals-milkdrop-failed");
  });

  test("«Αυτόματη αλλαγή» is an icon toggle, disabled under reduced motion, and the time shows only while it is on", () => {
    const auto = (html: string) => html.match(/<button[^>]*aria-label="Αυτόματη αλλαγή"[^>]*>/)![0];
    const still = render({ scene: "milkdrop", reduce: true, milkdrop: md({}) });
    expect(auto(still)).toContain('disabled=""');
    expect(still).not.toContain("data-milkdrop-seconds");
    const moving = render({ scene: "milkdrop", milkdrop: md({}) });
    expect(auto(moving)).not.toContain('disabled=""');
    expect(auto(moving)).toContain('aria-pressed="true"');
    expect(auto(moving)).toContain("border-cm-cyan/50");
    expect(moving).toContain("data-milkdrop-seconds");
    const kept = render({ scene: "milkdrop", milkdrop: md({ auto: false }) });
    expect(auto(kept)).toContain('aria-pressed="false"');
    expect(kept).not.toContain("data-milkdrop-seconds");
  });

  test("the scene, its preferences and its wiring", () => {
    expect(isVisualsScene("milkdrop")).toBe(true);
    expect(VISUALS_SCENES.at(-1)?.value).toBe("milkdrop");
    expect(DEFAULT_VISUALS_SCENE).toBe("line-spiral");
    expect(DEFAULT_PREFS.visualsMilkdropAuto).toBe(true);
    expect(DEFAULT_PREFS.visualsMilkdropPreset).toBe("");
    expect(DEFAULT_PREFS.visualsMilkdropSeconds).toBe(30);
    expect(DEFAULT_PREFS.visualsMilkdropFps).toBe(60);
    expect(DEFAULT_PREFS.visualsMilkdropResolution).toBe("full");
    expect(DEFAULT_PREFS.visualsMilkdropFavouritesOnly).toBe(false);
    expect(DEFAULT_PREFS.visualsMilkdropOrder).toBe("random");
    expect(DEFAULT_PREFS.visualsMilkdropName).toBe(false);
    expect(mode).toContain('lazy(() => import("./MilkDropScene"))');
    expect(mode).toContain('useWave(visible && !reduce && scene === "milkdrop" && milkdropView.state !== "failed")');
    expect(mode).toContain("componentDidCatch");
    expect(mode).toContain('data-visuals-fallback="renderer-error"');
    expect(mode).toContain("setWave:");
    expect(src("lib/visualsAudio.ts")).toContain("openMasterWave(ctx)");
  });
});

describe("MilkDrop's notes and arrow keys", () => {
  const panel: MilkdropPanel = {
    preset: "x", state: "ready", note: null, auto: true, seconds: 30, favouritesOnly: false, favourite: false, order: "random", showName: false,
    eligibleFavourites: 0, favouriteFailed: false, available: 10184,
  };

  test("dark caps and the shortcuts button are on every scene, with extra keys and the count on MilkDrop", () => {
    const html = render({ scene: "milkdrop", milkdrop: panel });
    expect(html).toContain("10.184 διαθέσιμα presets MilkDrop");
    const note = (markup: string) => markup.slice(markup.indexOf("data-visuals-notes"));
    expect(note(html)).toContain("border-white/25");
    for (const cap of ["←", "→", "F", "Esc", "?"]) expect(note(html)).toContain(`>${cap}</kbd>`);
    expect(render({ scene: "milkdrop", milkdrop: { ...panel, available: 1 } })).toContain("1 διαθέσιμο preset MilkDrop");
    expect(render({ scene: "milkdrop", milkdrop: { ...panel, available: null } })).not.toContain("διαθέσιμα");
    const plain = note(render());
    expect(plain).toContain("data-visuals-shortcuts-trigger");
    expect(plain).toContain("Συντομεύσεις");
    expect(plain).toContain(">Esc</kbd>");
    expect(plain).toContain(">?</kbd>");
    expect(plain).not.toContain(">←</kbd>");
    expect(plain).not.toContain(">F</kbd>");
  });

  test("the picture keeps its own stacking, so no canvas covers the controls", () => {
    expect(render({ scene: "milkdrop", milkdrop: panel })).toContain('class="absolute inset-0 isolate"');
  });

  test("the controls stand centred at the bottom", () => {
    const layer = src("components/visuals/VisualsLayer.tsx");
    expect(layer).toContain("absolute inset-x-6 top-6 bottom-4 grid grid-cols-1 grid-rows-[minmax(0,1fr)_auto]");
    expect(layer).toContain("flex flex-col items-center gap-2 transition-opacity");
  });

  test("an arrow steps the presets; with a modifier, or any other key, nothing", () => {
    const key = (name: string, over = {}) => ({ key: name, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...over });
    const match = (event: ReturnType<typeof key>) => visualsKeyAction(event, { scene: "milkdrop", fullscreenKnown: false });
    expect(["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp", "a"].map(name => match(key(name)))).toEqual(["next", "next", "previous", "previous", null]);
    expect(match(key("ArrowRight", { metaKey: true }))).toBeNull();
  });

  test("F stars the preset, on a Greek layout too; with a modifier nothing; with the controls hidden a line says what it did", () => {
    const key = (over = {}) => ({ key: "φ", code: "KeyF", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...over });
    const match = (event: ReturnType<typeof key>) => visualsKeyAction(event, { scene: "milkdrop", fullscreenKnown: false });
    expect(match(key())).toBe("favourite");
    expect(match(key({ code: "KeyG" }))).toBeNull();
    for (const modifier of ["metaKey", "ctrlKey", "altKey", "shiftKey"]) expect(match(key({ [modifier]: true }))).toBeNull();
    const flash = { text: "Στα αγαπημένα", icon: "star-filled", id: 1 } as const;
    expect(render({ scene: "milkdrop", milkdrop: panel, awake: false, flash })).toContain("Στα αγαπημένα");
    expect(render({ scene: "milkdrop", milkdrop: panel, awake: false, flash: { text: "Εκτός αγαπημένων", icon: "star", id: 2 } })).toContain("Εκτός αγαπημένων");
    expect(render({ scene: "milkdrop", milkdrop: panel, awake: true, flash })).not.toContain("data-visuals-flash");
    expect(render({ awake: false, flash: { text: "Όνομα track: πάντα", id: 3 } })).toContain("Όνομα track: πάντα");
  });

  test("the preset's name stands on the picture while enabled, on the corner notes' pill, with an X while the controls show", () => {
    const milkdrop = { ...panel, preset: "Demo.milk", showName: true, order: "folder" as const };
    const awake = render({ scene: "milkdrop", milkdrop });
    expect(awake).toMatch(/data-visuals-preset-name="true" class="[^"]*bg-black\/45[^"]*text-base[^"]*"><span[^>]*>Demo<\/span><button[^>]*aria-label="Απόκρυψη ονόματος preset"/);
    const resting = render({ scene: "milkdrop", milkdrop, awake: false });
    expect(resting).toMatch(/data-visuals-preset-name="true"[^>]*><span[^>]*>Demo<\/span><\/div>/);
    expect(render({ scene: "milkdrop", milkdrop: { ...milkdrop, showName: false }, awake: false })).not.toContain("data-visuals-preset-name");
    // The track's name has the same X, which turns the name off.
    const named = render({ name: { text: "A – B", id: 1, fades: false } });
    expect(named).toContain('aria-label="Απόκρυψη ονόματος track"');
    expect(render({ name: { text: "A – B", id: 1, fades: false }, awake: false })).not.toContain("Απόκρυψη ονόματος track");
    expect(src("components/visuals/VisualsLayer.tsx")).toContain(`onClick={() => onTrackNameMode("off")}`);
  });

  test("both hosts place the list toggle after order, hold controls awake and hide the preset pill while open", () => {
    const milkdrop = { ...panel, preset: "Demo.milk", showName: true };
    const toggle = { toggle: noop, triggerRef: { current: null } };
    for (const host of ["layer", "window"] as const) {
      const closed = render({ scene: "milkdrop", host, milkdrop, presetList: { ...toggle, panel: null } });
      expect(closed.indexOf('aria-label="Λίστα presets"')).toBeGreaterThan(closed.indexOf("data-milkdrop-order"));
      expect(closed).toMatch(/aria-label="Λίστα presets"[^>]+aria-expanded="false"/);
      expect(closed).toContain("data-visuals-preset-name");
      const open = render({ scene: "milkdrop", host, milkdrop, presetList: { ...toggle, panel: <div data-milkdrop-list /> } });
      expect(open).toMatch(/aria-label="Λίστα presets"[^>]+aria-expanded="true"[^>]+text-cm-cyan/);
      expect(open).toContain("data-milkdrop-list");
      expect(open).not.toContain("data-visuals-preset-name");
    }
    const mode = src("components/visuals/VisualsMode.tsx");
    expect(mode).toContain('|| !!root.current?.querySelector("[data-milkdrop-list]")');
    expect(mode).toContain("onPick={pickMilkdropHere}");
    expect(mode).toContain("onFavouriteSaved={host.favouritesSaved}");
  });

  test("the time per preset is a list in the panel, gone without the automatic change; a time from Settings joins it", () => {
    const button = (html: string) => { const at = html.indexOf("data-milkdrop-seconds"); return at < 0 ? "" : html.slice(html.lastIndexOf("<button", at)).split("</button>")[0]; };
    const on = button(render({ scene: "milkdrop", milkdrop: panel }));
    expect(on).toContain("data-milkdrop-seconds");
    expect(on).toContain("30 δευτ.");
    expect(on).not.toContain('disabled=""');
    expect(button(render({ scene: "milkdrop", milkdrop: { ...panel, auto: false } }))).toBe("");
    expect(secondsChoices(30)).toEqual([10, 15, 20, 30, 45, 60, 120, 300]);
    expect(secondsChoices(95)).toEqual([10, 15, 20, 30, 45, 60, 95, 120, 300]);
    expect([45, 60, 95, 120].map(secondsLabel)).toEqual(["45 δευτ.", "1 λεπτό", "95 δευτ.", "2 λεπτά"]);
    expect(src("components/visuals/VisualsLayer.tsx")).toContain("container={layer?.current}");
  });

  test("the controls stay six seconds after the pointer rests, and while the time list is open", () => {
    expect(CONTROLS_IDLE_MS).toBe(6000);
    expect(src("components/visuals/VisualsMode.tsx")).toContain(`querySelector('[data-slot="select-content"]')`);
  });

  test("while MilkDrop has the arrows no deck seeks on them, and every other deck key still acts", () => {
    expect(suppressPlaybackShortcut(null, "ArrowRight")).toBe(false);
    takeVisualsArrows(true);
    try {
      expect(suppressPlaybackShortcut(null, "ArrowRight")).toBe(true);
      expect(suppressPlaybackShortcut(null, "KeyC")).toBe(false);
    } finally { takeVisualsArrows(false); }
    expect(src("components/visuals/VisualsMode.tsx")).toContain("takeVisualsArrows(false);");
  });
});
