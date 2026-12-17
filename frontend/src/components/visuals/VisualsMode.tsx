// «Οπτικά»: a full-window visual driven by the music, for a gig, a projector or a stream (the owner, 2026-12-09). Mounted
// once in AppShell; closed, it is one keydown listener (the shortcut) and nothing else: no canvas, no analyser, no timer.
// Open, it portals one layer over the whole window (the app's chrome, toasts included, is hidden under it), listens to
// the master bus through a read-only spectrum tap (lib/visualsAudio.ts) and feeds a background renderer the playing
// deck's beat and the sound (MilkDrop: the master's waveform, through a second read-only tap). The audio path never
// changes, and the taps go when the mode closes or the page hides.
import { Component, Suspense, lazy, useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { playingBeat, type BeatReading } from "../backgrounds/beatPulses";
import type { AudioDrive } from "../backgrounds/audioDrive";
import { VisualsLayer, type VisualsFlash } from "./VisualsLayer";
import { MilkdropPresetList } from "./MilkdropPresetList";
import { hasOpenSurface, isMilkdropListTarget } from "../../lib/keyboardGuard";
import { lastPlayingDeck } from "../../lib/lastPlayingDeck";
import { deckIsPlaying, usePlayer } from "../../lib/player";
import { usePref } from "../../lib/prefs";
import { isMacPlatform, onNavigateRequest, onSettingsRequest, openSettings } from "../../lib/settingsWindow";
import { onAboutRequest } from "../../lib/appInfo";
import { onFirstStepsRequest } from "../../lib/firstSteps";
import { useAnyWindowOpen } from "../../lib/openWindows";
import {
  CONTROLS_IDLE_MS, DEFAULT_VISUALS_SCENE, FAVOURITE_FLASH_MS, MILKDROP_ORDER_LABEL, SHORTCUTS_FADE_MS, SHORTCUTS_SHOW_MS,
  TRACK_NAME_MODES, TRACK_NAME_MS, TRACK_POLL_MS,
  closeVisuals, isVisualsScene, isVisualsShortcut, openVisuals, takeVisualsArrows, toggleVisuals,
  useVisualsOpen, type VisualsScene, type VisualsTrackName, type VisualsTrackNameMode,
} from "../../lib/visuals";
import { visualsKeyAction, type VisualsKeyAction } from "../../lib/visualsKeys";
import { createMasterDrive, createMasterWave, setVisualsInput, setVisualsWave, silentWave, type VisualsListener, type WaveFrame, type WaveListener } from "../../lib/visualsAudio";
import { createTrackWatcher } from "../../lib/visualsTrack";
import { openVisualsWindow, VISUALS_WINDOW_FAILED } from "../../lib/visualsWindow";
import {
  eligibleFavourites, milkdropFavourites, pickMilkdropHere, publishMilkdropView, secondsOf, setMilkdropFavourites, stepMilkdrop,
  useMilkdropFavourites, useMilkdropListed, useMilkdropView, writeMilkdropFavourite, type MilkdropOrder,
} from "../../lib/projectm";
import { api } from "../../lib/api";

const LineSpiral = lazy(() => import("../backgrounds/LineSpiral"));
const PrismaticBurst = lazy(() => import("../backgrounds/PrismaticBurst"));
// The only way to projectM: its chunk (and its workers) load when MilkDrop is the scene shown, never before.
const MilkDrop = lazy(() => import("./MilkDropScene"));

/** The shortcut toggles the mode anywhere, text fields included, but never under a dialog or menu. */
function useVisualsShortcut() {
  useEffect(() => {
    const mac = isMacPlatform();
    const onKey = (event: KeyboardEvent) => {
      if (!event.isTrusted || event.defaultPrevented || !isVisualsShortcut(event, mac) || hasOpenSurface()
        || isMilkdropListTarget(event.target)) return;
      event.preventDefault();
      toggleVisuals();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
}

export default function VisualsMode() {
  useVisualsShortcut();
  const open = useVisualsOpen();
  if (!open || typeof document === "undefined") return null;
  return createPortal(<LayerScreen />, document.body);
}

function useReducedMotion(): boolean {
  const [prefReduce] = usePref("reduceMotion");
  const [osReduce, setOsReduce] = useState(() => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false);
  useEffect(() => {
    const media = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (!media) return;
    const update = () => setOsReduce(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  return Boolean(prefReduce || osReduce);
}

function usePageVisible(): boolean {
  const [visible, setVisible] = useState(() => !document.hidden);
  useEffect(() => {
    const update = () => setVisible(!document.hidden);
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);
  return visible;
}

/**
 * The bus listener, only while the visuals move: none under reduced motion (a still frame reads no sound) or on a hidden
 * page. The renderer calls `drive` once a moving frame; the tap opens on the first read that finds a bus.
 */
function useDrive(active: boolean): () => AudioDrive | null {
  const listener = useRef<VisualsListener | null>(null);
  useEffect(() => {
    if (!active) return;
    const made = createMasterDrive();
    listener.current = made;
    return () => {
      made.close();
      if (listener.current === made) listener.current = null;
    };
  }, [active]);
  return useCallback(() => listener.current?.read(performance.now()) ?? null, []);
}

const SILENT = silentWave();

/**
 * The MilkDrop scene's waveform listener, only while that scene moves on a visible page (none under reduced motion: its
 * still frame draws silence). The tap opens on the first read that finds a bus; with none, the frame is silence.
 */
function useWave(active: boolean): () => WaveFrame {
  const listener = useRef<WaveListener | null>(null);
  useEffect(() => {
    if (!active) return;
    const made = createMasterWave();
    listener.current = made;
    return () => {
      made.close();
      if (listener.current === made) listener.current = null;
    };
  }, [active]);
  return useCallback(() => listener.current?.read(performance.now()) ?? SILENT, []);
}

/** A development build's hooks for the screenshot harness: a stand-in for the bus, and a track name to show. */
let showTestName: ((text: string) => void) | null = null;
if (import.meta.env?.DEV && typeof window !== "undefined") {
  (window as unknown as { __cratemindVisuals: unknown }).__cratemindVisuals = {
    open: openVisuals,
    setInput: setVisualsInput,
    setWave: setVisualsWave,
    name: (text: string) => showTestName?.(text),
  };
}

/** Follow the playing deck, either announcing new tracks or keeping its current name on the picture. */
function useTrackName(mode: VisualsTrackNameMode, visible: boolean): VisualsTrackName | null {
  const { slots } = usePlayer();
  const slotsRef = useRef(slots);
  slotsRef.current = slots;
  const [shown, setShown] = useState<VisualsTrackName | null>(null);
  // Kept across a hidden window: showing it again never announces the same track as new.
  const lastId = useRef<number | null>(null);
  useEffect(() => {
    setShown(null);
    if (mode === "off" || !visible) return;
    let hide: ReturnType<typeof setTimeout> | undefined;
    let count = 0;
    const show = (text: string) => {
      clearTimeout(hide);
      setShown({ text, id: ++count, fades: mode === "change" });
      if (mode === "change") hide = setTimeout(() => setShown(null), TRACK_NAME_MS);
    };
    const watch = createTrackWatcher(deckIsPlaying, lastPlayingDeck, deck => slotsRef.current[deck].track, lastId.current);
    const look = () => {
      if (document.hidden) return;
      const { current, playing, announcement, lastId: nextId } = watch();
      if (mode === "always") {
        setShown(prior => {
          if (!current || !playing) return null;
          if (prior?.id === current.id && prior.text === playing && !prior.fades) return prior;
          return { text: playing, id: current.id, fades: false };
        });
        return;
      }
      lastId.current = nextId;
      if (announcement) show(announcement);
    };
    look();
    const timer = setInterval(look, TRACK_POLL_MS);
    if (import.meta.env?.DEV) showTestName = show;
    return () => { clearInterval(timer); clearTimeout(hide); showTestName = null; };
  }, [mode, visible]);
  return shown;
}

class SceneBoundary extends Component<{ children: ReactNode; onFail?: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() { this.props.onFail?.(); }
  render() { return this.state.failed ? <div className="absolute inset-0" data-visuals-fallback="renderer-error" /> : this.props.children; }
}

function Scene({ scene, paused, drive, wave, beat, milkdropOptions }: {
  scene: VisualsScene; paused: boolean; drive: () => AudioDrive | null; wave: () => WaveFrame;
  beat: () => BeatReading | null;
  milkdropOptions: () => { auto: boolean; favouritesOnly: boolean; seconds: number; order: MilkdropOrder };
}) {
  if (scene === "milkdrop") return <MilkDrop paused={paused} wave={wave} options={milkdropOptions} beat={() => beat()?.beat ?? null} />;
  // The background's own profiles (SoftAuroraBackground.tsx), always on the dark ground, with the deck's beat and the sound.
  if (scene === "prismatic-burst") {
    return <PrismaticBurst colors={["#22d3ee", "#3b82f6", "#a5f3fc"]} animationType="rotate3d" intensity={2} speed={0.4} zoom={1} rayWidth={1} rayCount={0} distort={0} twist={1.6} flow={0.6} centerFade={1} glow={0} grain={0.8} mouseInteraction={false} clickBurst={false} intro={!paused} paused={paused} dpr={1} beat={beat} drive={drive} />;
  }
  return <LineSpiral colors={["#eafff7", "#4ff0c0", "#2f7bff"]} colorSpread={1.6} lines={6} streaks={0.8} mouseInteraction={false} paused={paused} dpr={1} beat={beat} drive={drive} />;
}

/** A MilkDrop failure the scene could not report itself (its chunk did not load): the controls say so. */
const milkdropFailed = () => publishMilkdropView({ preset: null, state: "failed", note: null });

/** The MilkDrop panel's star: the backend's list, read when the scene opens; a press writes it, and a refused write puts the
 *  star back and says so in the panel. */
function useMilkdropStar(on: boolean, preset: string | null, onSaved?: (names: string[]) => void) {
  const favourites = useMilkdropFavourites();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!on) return;
    let active = true;
    const before = milkdropFavourites();
    api.milkdrop().then(overview => {
      if (active && milkdropFavourites() === before) setMilkdropFavourites(overview.favourites);
    }, () => {});
    return () => { active = false; };
  }, [on]);
  useEffect(() => { setFailed(false); }, [preset]);
  const toggle = useCallback((favourite: boolean) => {
    if (!preset) return;
    setFailed(false);
    void writeMilkdropFavourite(preset, favourite, api.setMilkdropFavourite, onSaved).then(saved => {
      if (!saved) setFailed(true);
    });
  }, [preset, onSaved]);
  return { favourites, failed, toggle };
}

type ScreenKeyAction = Exclude<VisualsKeyAction, "escape">;
type VisualsKeyState = {
  scene: VisualsScene;
  fullscreenKnown: boolean;
  host?: "layer" | "window";
  clearPresetSearch: () => boolean;
  closePresetList: () => boolean;
  closeShortcuts: () => boolean;
  exitFullscreen: () => boolean;
  onExit: () => void;
  onAction: (action: ScreenKeyAction) => void;
};

/** Mount the layer's capture listener ahead of its propagation guard. */
export function listenForVisualsKeys(target: Pick<Window, "addEventListener" | "removeEventListener">, read: () => VisualsKeyState) {
  const onKey = (event: KeyboardEvent) => {
    if (!event.isTrusted || event.defaultPrevented || hasOpenSurface()) return;
    const state = read();
    const action = visualsKeyAction(event, state);
    if (action === null || (action !== "escape" && isMilkdropListTarget(event.target))) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;
    if (action === "escape") {
      if (!state.clearPresetSearch() && !state.closePresetList() && !state.closeShortcuts() && !state.exitFullscreen()) state.onExit();
    } else state.onAction(action);
  };
  target.addEventListener("keydown", onKey, true);
  return () => target.removeEventListener("keydown", onKey, true);
}

type ShortcutsState = "open" | "closing" | null;

export interface VisualsHost {
  kind: "layer" | "window";
  useDrive(active: boolean): () => AudioDrive | null;
  useWave(active: boolean): () => WaveFrame;
  beat(): BeatReading | null;
  useTrackName(mode: VisualsTrackNameMode, visible: boolean): VisualsTrackName | null;
  exit(): void;
  settings(): void;
  fullscreen: { state: boolean | null; toggle(): void; leave(): boolean };
  moveOut?: () => void;
  favouritesSaved?: (names: string[]) => void;
}

/** Element full screen for the in-app layer and web popup. */
export function useElementFullscreen(root: RefObject<HTMLDivElement | null>, enabled = true): VisualsHost["fullscreen"] {
  const [fullscreen, setFullscreen] = useState(false);
  const canFullscreen = enabled && typeof document !== "undefined" && document.fullscreenEnabled === true;
  useEffect(() => {
    if (!enabled) return;
    // Keep the layer itself: React detaches the ref before this effect's cleanup runs.
    const layer = root.current;
    const onFullscreen = () => setFullscreen(layer !== null && document.fullscreenElement === layer);
    document.addEventListener("fullscreenchange", onFullscreen);
    return () => {
      document.removeEventListener("fullscreenchange", onFullscreen);
      if (layer && document.fullscreenElement === layer) void document.exitFullscreen?.().catch(() => {});
    };
  }, [root, enabled]);
  return {
    state: canFullscreen ? fullscreen : null,
    toggle() {
      if (!canFullscreen) return;
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
      else void root.current?.requestFullscreen().catch(() => {});
    },
    leave() {
      if (!root.current || document.fullscreenElement !== root.current) return false;
      void document.exitFullscreen().catch(() => {});
      return true;
    },
  };
}

function LayerScreen() {
  const root = useRef<HTMLDivElement>(null);
  const [storedScene] = usePref("visualsScene");
  const scene = isVisualsScene(storedScene) ? storedScene : DEFAULT_VISUALS_SCENE;
  const fullscreen = useElementFullscreen(root);
  const opening = useRef<AbortController | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  function moveOut() {
    if (opening.current) return;
    const attempt = new AbortController();
    opening.current = attempt;
    setNotice(null);
    void openVisualsWindow(attempt.signal).then(opened => {
      if (attempt.signal.aborted) return;
      opening.current = null;
      if (opened) closeVisuals();
      else setNotice(VISUALS_WINDOW_FAILED);
    });
  }
  useEffect(() => () => { opening.current?.abort(); opening.current = null; }, []);

  // The deck listeners may have been installed first, so they also check who owns MilkDrop's arrows.
  useEffect(() => {
    if (scene !== "milkdrop") return;
    takeVisualsArrows(true);
    return () => { takeVisualsArrows(false); };
  }, [scene]);

  // A window of the app (Settings, the palette, «Πρώτα βήματα», «Σχετικά») or a menu item's page would open behind the mode,
  // under its full screen too: the mode steps aside for it. Only a window that opens while the mode is open: the palette
  // opens the mode and closes itself in one handler, but reports its close in an effect, so at the mode's first render it
  // still reads as open.
  const windowOpen = useAnyWindowOpen();
  const sawWindow = useRef(windowOpen);
  useEffect(() => {
    const opened = windowOpen && !sawWindow.current;
    sawWindow.current = windowOpen;
    if (opened) closeVisuals();
  }, [windowOpen]);
  useEffect(() => {
    const offs = [onAboutRequest(closeVisuals), onFirstStepsRequest(closeVisuals), onSettingsRequest(closeVisuals), onNavigateRequest(closeVisuals)];
    return () => { for (const off of offs) off(); };
  }, []);

  // Marks the page (index.css hides the toasts and SoftAuroraBackground stills itself), makes the app under it inert (Tab
  // stays in the controls and a screen reader reads the mode alone; window key listeners, the decks' keys among them,
  // still hear every key).
  useEffect(() => {
    document.documentElement.setAttribute("data-visuals", "");
    const app = document.getElementById("root");
    app?.setAttribute("inert", "");
    return () => {
      document.documentElement.removeAttribute("data-visuals");
      app?.removeAttribute("inert");
    };
  }, []);

  const host: VisualsHost = {
    kind: "layer", useDrive, useWave, useTrackName, beat: playingBeat, fullscreen, moveOut,
    exit: closeVisuals, settings: () => openSettings("milkdrop"),
  };
  return <VisualsScreen host={host} root={root} controlNotice={notice} />;
}

export function VisualsScreen({ host, root, controlNotice, status }: {
  host: VisualsHost;
  root: RefObject<HTMLDivElement | null>;
  controlNotice?: string | null;
  status?: string;
}) {
  const [storedScene, setScene] = usePref("visualsScene");
  const [trackNameMode, setTrackNameMode] = usePref("visualsTrackNameMode");
  const scene = isVisualsScene(storedScene) ? storedScene : DEFAULT_VISUALS_SCENE;
  const reduce = useReducedMotion();
  const visible = usePageVisible();
  const drive = host.useDrive(visible && !reduce);
  const milkdropView = useMilkdropView();
  // A failed scene shows its fallback until the scene changes: no tap while nothing reads it.
  const wave = host.useWave(visible && !reduce && scene === "milkdrop" && milkdropView.state !== "failed");
  const [milkdropAuto, setMilkdropAuto] = usePref("visualsMilkdropAuto");
  const [favouritesOnly, setFavouritesOnly] = usePref("visualsMilkdropFavouritesOnly");
  const [storedSeconds, setSeconds] = usePref("visualsMilkdropSeconds");
  const [order, setOrder] = usePref("visualsMilkdropOrder");
  const [presetName, setPresetName] = usePref("visualsMilkdropName");
  const seconds = secondsOf(storedSeconds);
  const switches = useRef({ auto: milkdropAuto, favouritesOnly, seconds, order });
  switches.current = { auto: milkdropAuto, favouritesOnly, seconds, order };
  const milkdropOptions = useCallback(() => switches.current, []);
  const star = useMilkdropStar(scene === "milkdrop", milkdropView.preset, host.favouritesSaved);
  const listed = useMilkdropListed();
  const name = host.useTrackName(trackNameMode, visible);
  const [awake, setAwake] = useState(true);
  const [listOpenedBy, setListOpenedBy] = useState<"key" | "button" | null>(null);
  const listOpen = scene === "milkdrop" && listOpenedBy !== null;
  const listTrigger = useRef<HTMLButtonElement>(null);
  const clearPresetSearch = useRef<(() => boolean) | null>(null);
  useEffect(() => { if (scene !== "milkdrop") setListOpenedBy(null); }, [scene]);
  const [shortcuts, setShortcuts] = useState<ShortcutsState>(null);
  const shortcutsRef = useRef(shortcuts);
  const changeShortcuts = useCallback((state: ShortcutsState) => {
    shortcutsRef.current = state;
    setShortcuts(state);
  }, []);
  const reduceRef = useRef(reduce);
  reduceRef.current = reduce;

  // The controls and the pointer show while the pointer moves, and go CONTROLS_IDLE_MS after it rests (never while the
  // keyboard's focus is inside them or the list or shortcuts are open).
  const idle = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const wake = useCallback(() => {
    setAwake(true);
    clearTimeout(idle.current);
    const rest = () => {
      const focus = document.activeElement;
      const held = shortcutsRef.current === "open"
        || !!root.current?.querySelector("[data-milkdrop-list]")
        || (focus instanceof HTMLElement && focus.matches(":focus-visible")
          && root.current?.querySelector("[data-visuals-controls]")?.contains(focus))
        || !!root.current?.querySelector('[data-slot="select-content"]'); // the time list is open
      if (held) idle.current = setTimeout(rest, CONTROLS_IDLE_MS);
      else {
        // A clicked control keeps its focus: give it back to the layer, so Space and the deck keys are the decks' again
        // (first: the layer's focus wakes the controls, and the hide below must come after it).
        if (root.current && focus instanceof HTMLElement && focus !== root.current && root.current.contains(focus)) root.current.focus({ preventScroll: true });
        setAwake(false);
      }
    };
    idle.current = setTimeout(rest, CONTROLS_IDLE_MS);
  }, []);
  useEffect(() => { root.current?.focus({ preventScroll: true }); }, [root]);
  useEffect(() => { wake(); return () => clearTimeout(idle.current); }, [wake]);
  useEffect(() => { if (controlNotice) wake(); }, [controlNotice, wake]);

  function closePresetList() {
    if (!listOpen) return false;
    setListOpenedBy(null);
    listTrigger.current?.focus({ preventScroll: true });
    return true;
  }
  function togglePresetList(by: "key" | "button") {
    wake();
    if (!closePresetList()) setListOpenedBy(by);
  }

  const closeShortcuts = useCallback(() => {
    if (shortcutsRef.current !== "open") return false;
    const layer = root.current;
    if (layer?.querySelector("[data-visuals-shortcuts]")?.contains(document.activeElement)) {
      layer.focus({ preventScroll: true });
    }
    changeShortcuts(reduceRef.current ? null : "closing");
    return true;
  }, [changeShortcuts]);
  function openShortcuts() {
    wake();
    changeShortcuts("open");
  }
  useEffect(() => {
    if (shortcuts !== "open") return;
    root.current?.querySelector<HTMLButtonElement>("[data-visuals-shortcuts] button")?.focus({ preventScroll: true });
    const timer = setTimeout(closeShortcuts, SHORTCUTS_SHOW_MS);
    return () => clearTimeout(timer);
  }, [shortcuts, closeShortcuts]);
  useEffect(() => {
    if (shortcuts !== "closing") return;
    if (reduce) { changeShortcuts(null); return; }
    const timer = setTimeout(() => changeShortcuts(null), SHORTCUTS_FADE_MS);
    return () => clearTimeout(timer);
  }, [shortcuts, reduce, changeShortcuts]);

  // The controls show the current values. With them hidden, one short line confirms the key's effect.
  const favourite = milkdropView.preset !== null && star.favourites.has(milkdropView.preset);
  const [flash, setFlash] = useState<VisualsFlash | null>(null);
  function flashLine(text: string, icon?: VisualsFlash["icon"]) {
    setFlash(last => ({ text, icon, id: (last?.id ?? 0) + 1 }));
  }
  function toggleStar() {
    if (milkdropView.preset === null || milkdropView.state === "failed") return;
    star.toggle(!favourite);
    flashLine(favourite ? "Εκτός αγαπημένων" : "Στα αγαπημένα", favourite ? "star" : "star-filled");
  }
  useEffect(() => { setFlash(null); }, [scene]);
  useEffect(() => {
    if (!flash) return;
    const timer = setTimeout(() => setFlash(null), FAVOURITE_FLASH_MS);
    return () => clearTimeout(timer);
  }, [flash]);
  useEffect(() => { if (star.failed) wake(); }, [star.failed, wake]);

  function toggleOrder() {
    const next = order === "random" ? "folder" : "random";
    setOrder(next);
    flashLine(MILKDROP_ORDER_LABEL[next]);
  }
  function changePresetName(on: boolean) {
    setPresetName(on);
    flashLine(on ? "Όνομα preset: εμφανίζεται" : "Όνομα preset: κρυφό");
  }
  function onAction(action: ScreenKeyAction) {
    switch (action) {
      case "next": return stepMilkdrop(1);
      case "previous": return stepMilkdrop(-1);
      case "cut": return stepMilkdrop(1, "cut");
      case "auto":
        setMilkdropAuto(!milkdropAuto);
        flashLine(milkdropAuto ? "Το preset κρατιέται" : "Αυτόματη αλλαγή");
        return;
      case "order": return toggleOrder();
      case "favourite": return toggleStar();
      case "presetList": return togglePresetList("key");
      case "shortcuts": if (!closeShortcuts()) openShortcuts(); return;
      case "fullscreen": return host.fullscreen.toggle();
      case "moveOut": return host.moveOut?.();
      case "trackName": {
        const index = TRACK_NAME_MODES.findIndex(mode => mode.value === trackNameMode);
        const next = TRACK_NAME_MODES[(index + 1) % TRACK_NAME_MODES.length];
        setTrackNameMode(next.value);
        flashLine(`Όνομα track: ${next.hint}`);
        return;
      }
      case "presetName": return changePresetName(!presetName);
    }
  }
  const currentKeys: VisualsKeyState = {
    scene, host: host.kind, fullscreenKnown: host.fullscreen.state !== null,
    clearPresetSearch: () => clearPresetSearch.current?.() ?? false, closePresetList,
    closeShortcuts, exitFullscreen: host.fullscreen.leave, onExit: host.exit, onAction,
  };
  const keyState = useRef(currentKeys);
  keyState.current = currentKeys;
  useEffect(() => {
    const off = listenForVisualsKeys(window, () => keyState.current);
    if (host.kind === "window") return off;
    // The decks' capture listeners still act. Keys aimed inside the layer reach its controls and stop there.
    const hold = (event: KeyboardEvent) => {
      if (!(event.target instanceof Node && root.current?.contains(event.target))) event.stopPropagation();
    };
    window.addEventListener("keydown", hold, true);
    return () => {
      off();
      window.removeEventListener("keydown", hold, true);
    };
  }, [host.kind, root]);

  return (
    <VisualsLayer rootRef={root} scene={scene} awake={awake} reduce={reduce} name={name}
      host={host.kind} fullscreen={host.fullscreen.state} onWake={wake} onScene={setScene} onTrackNameMode={setTrackNameMode}
      onFullscreen={host.fullscreen.toggle} onExit={host.exit} onMoveOut={host.moveOut}
      controlNotice={controlNotice} status={status}
      shortcuts={shortcuts && { mac: isMacPlatform(), closing: shortcuts === "closing", onClose: closeShortcuts }}
      onShortcuts={openShortcuts}
      milkdrop={scene === "milkdrop" ? {
        ...milkdropView, auto: milkdropAuto, favouritesOnly, seconds, favourite, order, showName: presetName,
        eligibleFavourites: listed ? eligibleFavourites(listed, star.favourites).length : 0,
        favouriteFailed: star.failed, available: listed ? listed.length : null,
      } : null}
      onMilkdropStep={stepMilkdrop} onMilkdropAuto={setMilkdropAuto} onMilkdropSeconds={setSeconds} flash={flash} onMilkdropFavourite={star.toggle}
      onMilkdropOrder={toggleOrder} onMilkdropName={changePresetName}
      onMilkdropFavouritesOnly={setFavouritesOnly} onMilkdropSettings={host.settings}
      presetList={scene === "milkdrop" ? {
        toggle: () => togglePresetList("button"), triggerRef: listTrigger,
        panel: listOpen && <MilkdropPresetList className="pointer-events-auto max-h-full w-full min-w-0 max-w-[440px] overflow-y-auto rounded-xl border border-cm-border surface-menu cm-menu-panel p-3"
          current={milkdropView.preset} onPick={pickMilkdropHere} onSettings={host.settings} onFavouriteSaved={host.favouritesSaved}
          focusSearchOnOpen={listOpenedBy === "key"} clearSearchRef={clearPresetSearch} onClose={closePresetList} />,
      } : undefined}>
      {/* Keyed by the reduced motion too: the renderers read the system's setting once, when they start. */}
      <SceneBoundary key={`${scene}:${reduce}`} onFail={scene === "milkdrop" ? milkdropFailed : undefined}>
        <Suspense fallback={null}>
          <Scene scene={scene} paused={reduce} drive={drive} wave={wave} beat={host.beat} milkdropOptions={milkdropOptions} />
        </Suspense>
      </SceneBoundary>
    </VisualsLayer>
  );
}
