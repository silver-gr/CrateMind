// «Οπτικά»: a full-window visual driven by the music, for a gig, a projector or a stream (the owner, 2026-12-09). Mounted
// once in AppShell; closed, it is one keydown listener (the shortcut) and nothing else: no canvas, no analyser, no timer.
// Open, it portals one layer over the whole window (the app's chrome, toasts included, is hidden under it), listens to
// the master bus through a read-only spectrum tap (lib/visualsAudio.ts) and feeds a background renderer the playing
// deck's beat and the sound (MilkDrop: the master's waveform, through a second read-only tap). The audio path never
// changes, and the taps go when the mode closes or the page hides.
import { Component, Suspense, lazy, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { playingBeat } from "../backgrounds/beatPulses";
import type { AudioDrive } from "../backgrounds/audioDrive";
import { VisualsLayer } from "./VisualsLayer";
import { hasOpenSurface } from "../../lib/keyboardGuard";
import { lastPlayingDeck } from "../../lib/lastPlayingDeck";
import { deckIsPlaying, usePlayer, type DeckId } from "../../lib/player";
import { usePref } from "../../lib/prefs";
import { isMacPlatform, onNavigateRequest, onSettingsRequest, openSettings } from "../../lib/settingsWindow";
import { onAboutRequest } from "../../lib/appInfo";
import { onFirstStepsRequest } from "../../lib/firstSteps";
import { useAnyWindowOpen } from "../../lib/openWindows";
import {
  CONTROLS_IDLE_MS, DEFAULT_VISUALS_SCENE, FAVOURITE_FLASH_MS, TRACK_NAME_MS, TRACK_POLL_MS,
  closeVisuals, isFavouriteKey, isVisualsScene, isVisualsShortcut, nextShownTrack, openVisuals, presetArrow, startedDeck, takeVisualsArrows, toggleVisuals, trackLine,
  useVisualsOpen, type VisualsScene,
} from "../../lib/visuals";
import { createBusListener, createWaveListener, setVisualsInput, setVisualsWave, silentWave, type VisualsListener, type WaveFrame, type WaveListener } from "../../lib/visualsAudio";
import { openMasterSpectrum, openMasterWave } from "../../lib/audio/masterBus";
import {
  eligibleFavourites, milkdropFavourites, publishMilkdropView, secondsOf, setMilkdropFavourites, stepMilkdrop, useMilkdropFavourites,
  useMilkdropListed, useMilkdropView,
} from "../../lib/projectm";
import { api } from "../../lib/api";
import { existingPlaybackContext } from "../../lib/playbackAudio";

const LineSpiral = lazy(() => import("../backgrounds/LineSpiral"));
const PrismaticBurst = lazy(() => import("../backgrounds/PrismaticBurst"));
// The only way to projectM: its chunk (and its workers) load when MilkDrop is the scene shown, never before.
const MilkDrop = lazy(() => import("./MilkDropScene"));

/** The shortcut toggles the mode anywhere, text fields included, but never under a dialog or menu. */
function useVisualsShortcut() {
  useEffect(() => {
    const mac = isMacPlatform();
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !isVisualsShortcut(event, mac) || hasOpenSurface()) return;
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
  return createPortal(<VisualsScreen />, document.body);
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
    const made = createBusListener(() => {
      const ctx = existingPlaybackContext();
      return ctx ? openMasterSpectrum(ctx) : null;
    });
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
    const made = createWaveListener(() => {
      const ctx = existingPlaybackContext();
      return ctx ? openMasterWave(ctx) : null;
    });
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

/** A new track on the playing deck, as a line that shows for TRACK_NAME_MS; null while nothing new plays. */
function useTrackName(on: boolean): { text: string; id: number } | null {
  const { slots } = usePlayer();
  const slotsRef = useRef(slots);
  slotsRef.current = slots;
  const [shown, setShown] = useState<{ text: string; id: number } | null>(null);
  // Kept across a hidden window: showing it again never announces the same track as new.
  const lastId = useRef<number | null>(null);
  useEffect(() => {
    if (!on) { setShown(null); return; }
    let hide: ReturnType<typeof setTimeout> | undefined;
    let count = 0;
    // Only a deck that starts names its track: a deck that stops hands lastPlayingDeck() to the other one, whose track is
    // not new. Starts over with the effect, so a deck playing when the mode opens counts as started (lastId keeps it quiet
    // after a hidden window).
    const wasPlaying: Record<DeckId, boolean> = { A: false, B: false };
    const look = () => {
      if (document.hidden) return;
      const now = { A: deckIsPlaying("A"), B: deckIsPlaying("B") };
      const deck = startedDeck(wasPlaying, now, lastPlayingDeck());
      wasPlaying.A = now.A;
      wasPlaying.B = now.B;
      const track = deck ? slotsRef.current[deck].track : null;
      const next = nextShownTrack(lastId.current, track?.id ?? null);
      lastId.current = next.lastId;
      const text = next.show ? trackLine(track) : null;
      if (!text) return;
      clearTimeout(hide);
      setShown({ text, id: ++count });
      hide = setTimeout(() => setShown(null), TRACK_NAME_MS);
    };
    look();
    const timer = setInterval(look, TRACK_POLL_MS);
    if (import.meta.env?.DEV) showTestName = text => { clearTimeout(hide); setShown({ text, id: ++count }); hide = setTimeout(() => setShown(null), TRACK_NAME_MS); };
    return () => { clearInterval(timer); clearTimeout(hide); showTestName = null; };
  }, [on]);
  return shown;
}

class SceneBoundary extends Component<{ children: ReactNode; onFail?: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() { this.props.onFail?.(); }
  render() { return this.state.failed ? <div className="absolute inset-0" data-visuals-fallback="renderer-error" /> : this.props.children; }
}

function Scene({ scene, paused, drive, wave, milkdropOptions }: {
  scene: VisualsScene; paused: boolean; drive: () => AudioDrive | null; wave: () => WaveFrame;
  milkdropOptions: () => { auto: boolean; favouritesOnly: boolean; seconds: number };
}) {
  if (scene === "milkdrop") return <MilkDrop paused={paused} wave={wave} options={milkdropOptions} />;
  // The background's own profiles (SoftAuroraBackground.tsx), always on the dark ground, with the deck's beat and the sound.
  if (scene === "prismatic-burst") {
    return <PrismaticBurst colors={["#22d3ee", "#3b82f6", "#a5f3fc"]} animationType="rotate3d" intensity={2} speed={0.4} zoom={1} rayWidth={1} rayCount={0} distort={0} twist={1.6} flow={0.6} centerFade={1} glow={0} grain={0.8} mouseInteraction={false} clickBurst={false} intro={!paused} paused={paused} dpr={1} beat={playingBeat} drive={drive} />;
  }
  return <LineSpiral colors={["#eafff7", "#4ff0c0", "#2f7bff"]} colorSpread={1.6} lines={6} streaks={0.8} mouseInteraction={false} paused={paused} dpr={1} beat={playingBeat} drive={drive} />;
}

/** A MilkDrop failure the scene could not report itself (its chunk did not load): the controls say so. */
const milkdropFailed = () => publishMilkdropView({ preset: null, state: "failed", note: null });

/** The MilkDrop panel's star: the backend's list, read when the scene opens; a press writes it, and a refused write puts the
 *  star back and says so in the panel. */
function useMilkdropStar(on: boolean, preset: string | null) {
  const favourites = useMilkdropFavourites();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!on) return;
    let active = true;
    api.milkdrop().then(overview => { if (active) setMilkdropFavourites(overview.favourites); }, () => {});
    return () => { active = false; };
  }, [on]);
  useEffect(() => { setFailed(false); }, [preset]);
  const toggle = useCallback((favourite: boolean) => {
    if (!preset) return;
    const before = [...milkdropFavourites()];
    setMilkdropFavourites(favourite ? [...before.filter(name => name !== preset), preset] : before.filter(name => name !== preset));
    setFailed(false);
    api.setMilkdropFavourite(preset, favourite).then(setMilkdropFavourites, () => {
      setMilkdropFavourites(before);
      setFailed(true);
    });
  }, [preset]);
  return { favourites, failed, toggle };
}

function VisualsScreen() {
  const [storedScene, setScene] = usePref("visualsScene");
  const [trackNames, setTrackNames] = usePref("visualsTrackNames");
  const scene = isVisualsScene(storedScene) ? storedScene : DEFAULT_VISUALS_SCENE;
  const reduce = useReducedMotion();
  const visible = usePageVisible();
  const drive = useDrive(visible && !reduce);
  const milkdropView = useMilkdropView();
  // A failed scene shows its fallback until the scene changes: no tap while nothing reads it.
  const wave = useWave(visible && !reduce && scene === "milkdrop" && milkdropView.state !== "failed");
  const [milkdropAuto, setMilkdropAuto] = usePref("visualsMilkdropAuto");
  const [favouritesOnly, setFavouritesOnly] = usePref("visualsMilkdropFavouritesOnly");
  const [storedSeconds, setSeconds] = usePref("visualsMilkdropSeconds");
  const seconds = secondsOf(storedSeconds);
  const switches = useRef({ auto: milkdropAuto, favouritesOnly, seconds });
  switches.current = { auto: milkdropAuto, favouritesOnly, seconds };
  const milkdropOptions = useCallback(() => switches.current, []);
  const star = useMilkdropStar(scene === "milkdrop", milkdropView.preset);
  const listed = useMilkdropListed();
  const name = useTrackName(trackNames && visible);
  const root = useRef<HTMLDivElement>(null);
  const [awake, setAwake] = useState(true);
  const [fullscreen, setFullscreen] = useState(false);
  const canFullscreen = typeof document !== "undefined" && document.fullscreenEnabled === true;

  // Escape leaves (a dialog or menu over the mode closes first: the window's capture phase runs before Radix's).
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || hasOpenSurface()) return;
      event.preventDefault();
      closeVisuals();
    };
    // The page under the mode never hears a key: its shortcuts (/tag's ratings, the Library's J/K, Cmd+K, ?) would act on a
    // page nobody sees. The decks' keys and the shortcuts above ran earlier in this capture phase; a key aimed inside the
    // layer reaches its controls and stops at the layer (`onKeyDown` below), and any other key stops here.
    const hold = (event: KeyboardEvent) => {
      if (!(event.target instanceof Node && root.current?.contains(event.target))) event.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keydown", hold, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("keydown", hold, true);
    };
  }, []);

  // MilkDrop: the arrows step the presets, from anywhere in the mode, and never reach a deck (takeVisualsArrows). A held key
  // steps once.
  useEffect(() => {
    if (scene !== "milkdrop") return;
    takeVisualsArrows(true);
    const onKey = (event: KeyboardEvent) => {
      const dir = presetArrow(event);
      if (dir === null || event.defaultPrevented || hasOpenSurface()) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) stepMilkdrop(dir);
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      takeVisualsArrows(false);
      window.removeEventListener("keydown", onKey, true);
    };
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
  // still hear every key), and leaves full screen on close.
  useEffect(() => {
    document.documentElement.setAttribute("data-visuals", "");
    const app = document.getElementById("root");
    app?.setAttribute("inert", "");
    // The layer itself: React detaches the ref before this effect's cleanup runs.
    const layer = root.current;
    // Focus would stay on an element under the layer: put it on the layer itself.
    layer?.focus({ preventScroll: true });
    const onFullscreen = () => setFullscreen(layer !== null && document.fullscreenElement === layer);
    document.addEventListener("fullscreenchange", onFullscreen);
    return () => {
      document.documentElement.removeAttribute("data-visuals");
      app?.removeAttribute("inert");
      document.removeEventListener("fullscreenchange", onFullscreen);
      if (layer && document.fullscreenElement === layer) void document.exitFullscreen?.().catch(() => {});
    };
  }, []);

  // The controls and the pointer show while the pointer moves, and go CONTROLS_IDLE_MS after it rests (never while the
  // keyboard's focus is inside them; a mouse click leaves its focus there too, and that one does not hold them).
  const idle = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const wake = useCallback(() => {
    setAwake(true);
    clearTimeout(idle.current);
    const rest = () => {
      const focus = document.activeElement;
      const held = focus instanceof HTMLElement && focus.matches(":focus-visible")
        && root.current?.querySelector("[data-visuals-controls]")?.contains(focus)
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
  useEffect(() => { wake(); return () => clearTimeout(idle.current); }, [wake]);

  // F: the star, from anywhere in the mode. With the controls hidden a short line says what it did; a refused write brings
  // them back, since the reason stands there.
  const favourite = milkdropView.preset !== null && star.favourites.has(milkdropView.preset);
  const [flash, setFlash] = useState<{ on: boolean; id: number } | null>(null);
  const toggleStar = useRef(() => {});
  toggleStar.current = () => {
    if (milkdropView.preset === null || milkdropView.state === "failed") return;
    star.toggle(!favourite);
    setFlash(last => ({ on: !favourite, id: (last?.id ?? 0) + 1 }));
  };
  useEffect(() => {
    if (scene !== "milkdrop") return;
    const onKey = (event: KeyboardEvent) => {
      if (!isFavouriteKey(event) || event.defaultPrevented || hasOpenSurface()) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) toggleStar.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => { window.removeEventListener("keydown", onKey, true); setFlash(null); };
  }, [scene]);
  useEffect(() => {
    if (!flash) return;
    const timer = setTimeout(() => setFlash(null), FAVOURITE_FLASH_MS);
    return () => clearTimeout(timer);
  }, [flash]);
  useEffect(() => { if (star.failed) wake(); }, [star.failed, wake]);

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    else void root.current?.requestFullscreen().catch(() => {});
  };

  return (
    <VisualsLayer rootRef={root} scene={scene} awake={awake} reduce={reduce} name={name} trackNames={trackNames}
      fullscreen={canFullscreen ? fullscreen : null} onWake={wake} onScene={setScene} onTrackNames={setTrackNames}
      onFullscreen={toggleFullscreen} onExit={closeVisuals}
      milkdrop={scene === "milkdrop" ? {
        ...milkdropView, auto: milkdropAuto, favouritesOnly, seconds, favourite,
        eligibleFavourites: listed ? eligibleFavourites(listed, star.favourites).length : 0,
        favouriteFailed: star.failed, available: listed ? listed.length : null,
      } : null}
      onMilkdropStep={stepMilkdrop} onMilkdropAuto={setMilkdropAuto} onMilkdropSeconds={setSeconds} favouriteFlash={flash} onMilkdropFavourite={star.toggle}
      onMilkdropFavouritesOnly={setFavouritesOnly} onMilkdropSettings={() => openSettings("milkdrop")}>
      {/* Keyed by the reduced motion too: the renderers read the system's setting once, when they start. */}
      <SceneBoundary key={`${scene}:${reduce}`} onFail={scene === "milkdrop" ? milkdropFailed : undefined}>
        <Suspense fallback={null}>
          <Scene scene={scene} paused={reduce} drive={drive} wave={wave} milkdropOptions={milkdropOptions} />
        </Suspense>
      </SceneBoundary>
    </VisualsLayer>
  );
}
