// «Οπτικά»: a full-window visual driven by the music, for a gig, a projector or a stream (the owner, 2026-12-09). Mounted
// once in AppShell; closed, it is one keydown listener (the shortcut) and nothing else: no canvas, no analyser, no timer.
// Open, it portals one layer over the whole window (the app's chrome, toasts included, is hidden under it), listens to
// the master bus through a read-only spectrum tap (lib/visualsAudio.ts) and feeds a background renderer the playing
// deck's beat and the sound. The audio path never changes, and the tap goes when the mode closes or the page hides.
import { Component, Suspense, lazy, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { playingBeat } from "../backgrounds/beatPulses";
import type { AudioDrive } from "../backgrounds/audioDrive";
import { VisualsLayer } from "./VisualsLayer";
import { hasOpenSurface } from "../../lib/keyboardGuard";
import { lastPlayingDeck } from "../../lib/lastPlayingDeck";
import { deckIsPlaying, usePlayer } from "../../lib/player";
import { usePref } from "../../lib/prefs";
import { isMacPlatform } from "../../lib/settingsWindow";
import {
  CONTROLS_IDLE_MS, DEFAULT_VISUALS_SCENE, TRACK_NAME_MS, TRACK_POLL_MS,
  closeVisuals, isVisualsScene, isVisualsShortcut, nextShownTrack, openVisuals, toggleVisuals, trackLine, useVisualsOpen, type VisualsScene,
} from "../../lib/visuals";
import { createBusListener, setVisualsInput, type VisualsListener } from "../../lib/visualsAudio";
import { openMasterSpectrum } from "../../lib/audio/masterBus";
import { existingPlaybackContext } from "../../lib/playbackAudio";

const LineSpiral = lazy(() => import("../backgrounds/LineSpiral"));
const PrismaticBurst = lazy(() => import("../backgrounds/PrismaticBurst"));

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

/** A development build's hooks for the screenshot harness: a stand-in for the bus, and a track name to show. */
let showTestName: ((text: string) => void) | null = null;
if (import.meta.env?.DEV && typeof window !== "undefined") {
  (window as unknown as { __cratemindVisuals: unknown }).__cratemindVisuals = {
    open: openVisuals,
    setInput: setVisualsInput,
    name: (text: string) => showTestName?.(text),
  };
}

/** A new track on the playing deck, as a line that shows for TRACK_NAME_MS; null while nothing new plays. */
function useTrackName(on: boolean): { text: string; id: number } | null {
  const { slots } = usePlayer();
  const slotsRef = useRef(slots);
  slotsRef.current = slots;
  const [shown, setShown] = useState<{ text: string; id: number } | null>(null);
  useEffect(() => {
    if (!on) { setShown(null); return; }
    let lastId: number | null = null;
    let hide: ReturnType<typeof setTimeout> | undefined;
    let count = 0;
    const look = () => {
      if (document.hidden) return;
      const deck = lastPlayingDeck();
      const track = deck && deckIsPlaying(deck) ? slotsRef.current[deck].track : null;
      const next = nextShownTrack(lastId, track?.id ?? null);
      lastId = next.lastId;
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

class SceneBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? <div className="absolute inset-0" data-visuals-fallback="renderer-error" /> : this.props.children; }
}

function Scene({ scene, paused, drive }: { scene: VisualsScene; paused: boolean; drive: () => AudioDrive | null }) {
  // The background's own profiles (SoftAuroraBackground.tsx), always on the dark ground, with the deck's beat and the sound.
  if (scene === "prismatic-burst") {
    return <PrismaticBurst colors={["#22d3ee", "#3b82f6", "#a5f3fc"]} animationType="rotate3d" intensity={2} speed={0.4} zoom={1} rayWidth={1} rayCount={0} distort={0} twist={1.6} flow={0.6} centerFade={1} glow={0} grain={0.8} mouseInteraction={false} clickBurst={false} intro paused={paused} dpr={1} beat={playingBeat} drive={drive} />;
  }
  return <LineSpiral colors={["#eafff7", "#4ff0c0", "#2f7bff"]} colorSpread={1.6} lines={6} streaks={0.8} mouseInteraction={false} paused={paused} dpr={1} beat={playingBeat} drive={drive} />;
}

function VisualsScreen() {
  const [storedScene, setScene] = usePref("visualsScene");
  const [trackNames, setTrackNames] = usePref("visualsTrackNames");
  const scene = isVisualsScene(storedScene) ? storedScene : DEFAULT_VISUALS_SCENE;
  const reduce = useReducedMotion();
  const visible = usePageVisible();
  const drive = useDrive(visible && !reduce);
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
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  // Marks the page (index.css hides the toasts and SoftAuroraBackground stills itself), makes the app under it inert (Tab
  // stays in the controls and a screen reader reads the mode alone; window key listeners, the decks' keys among them,
  // still hear every key), and leaves full screen on close.
  useEffect(() => {
    document.documentElement.setAttribute("data-visuals", "");
    const app = document.getElementById("root");
    app?.setAttribute("inert", "");
    // Focus would stay on an element under the layer: put it on the layer itself.
    root.current?.focus({ preventScroll: true });
    const onFullscreen = () => setFullscreen(document.fullscreenElement === root.current && root.current !== null);
    document.addEventListener("fullscreenchange", onFullscreen);
    return () => {
      document.documentElement.removeAttribute("data-visuals");
      app?.removeAttribute("inert");
      document.removeEventListener("fullscreenchange", onFullscreen);
      if (document.fullscreenElement && document.fullscreenElement === root.current) void document.exitFullscreen?.().catch(() => {});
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
        && root.current?.querySelector("[data-visuals-controls]")?.contains(focus);
      if (held) idle.current = setTimeout(rest, CONTROLS_IDLE_MS);
      else setAwake(false);
    };
    idle.current = setTimeout(rest, CONTROLS_IDLE_MS);
  }, []);
  useEffect(() => { wake(); return () => clearTimeout(idle.current); }, [wake]);

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    else void root.current?.requestFullscreen().catch(() => {});
  };

  return (
    <VisualsLayer rootRef={root} scene={scene} awake={awake} reduce={reduce} name={name} trackNames={trackNames}
      fullscreen={canFullscreen ? fullscreen : null} onWake={wake} onScene={setScene} onTrackNames={setTrackNames}
      onFullscreen={toggleFullscreen} onExit={closeVisuals}>
      <SceneBoundary key={scene}>
        <Suspense fallback={null}>
          <Scene scene={scene} paused={reduce} drive={drive} />
        </Suspense>
      </SceneBoundary>
    </VisualsLayer>
  );
}
