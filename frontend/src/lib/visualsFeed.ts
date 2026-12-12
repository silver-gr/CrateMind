import { useEffect, useRef } from "react";
import { playingBeat, type BeatReading } from "../components/backgrounds/beatPulses";
import { lastPlayingDeck } from "./lastPlayingDeck";
import { deckIsPlaying, usePlayer } from "./player";
import { getPrefs, setPref, subscribePrefs } from "./prefs";
import {
  confirmedMilkdropFavourites, onMilkdropFolder, setMilkdropFavourites, setMilkdropRemote, subscribeConfirmedFavourites,
} from "./projectm";
import { openSettings } from "./settingsWindow";
import { TRACK_POLL_MS } from "./visuals";
import { createMasterDrive, createMasterWave, type VisualsListener, type WaveListener } from "./visualsAudio";
import {
  LINK_TIMEOUT_MS, MIN_SAMPLE_MS, openVisualsChannel, parseVisualsMessage, readVisualsPref, visualsMessage, visualsNow,
  visualsPrefs, type VisualsChannel, type VisualsTrack, type VisualsMessage,
} from "./visualsLink";
import { createTrackWatcher } from "./visualsTrack";
import tickWorkerUrl from "./visualsTick.worker.ts?worker&url";

const helloListeners = new Set<() => void>();
export function onVisualsHello(listener: () => void): () => void {
  helloListeners.add(listener);
  return () => { helloListeners.delete(listener); };
}

type FeedDeps = {
  channel: VisualsChannel;
  now(): number;
  startTick(tick: () => void): () => void;
  drive(): VisualsListener;
  wave(): WaveListener;
  beat(): BeatReading | null;
  watchTrack(): ReturnType<typeof createTrackWatcher>;
  settings(): void;
  schedule(fn: () => void, delay: number): () => void;
  pagehide(fn: () => void): () => void;
};

/** One main page serves the window on desktop. In the web runner every open main tab can answer. */
export function startVisualsFeed(deps: FeedDeps): () => void {
  type Hello = Extract<VisualsMessage, { t: "hello" }>;
  const { channel, now } = deps;
  const retired = new Set<string>();
  let generation = "";
  let demand: Hello | null = null;
  let lastHello = -Infinity;
  let lastSample = -Infinity;
  let lastLook = -Infinity;
  let stopTick: (() => void) | null = null;
  let stopExpiry: (() => void) | null = null;
  let stopWatching: (() => void) | null = null;
  let drive: VisualsListener | null = null;
  let wave: WaveListener | null = null;
  let watchTrack: ReturnType<typeof createTrackWatcher> | null = null;
  let playing: string | null = null;
  let prefs = visualsPrefs(getPrefs());
  const post = (payload: Parameters<typeof visualsMessage>[1]) => channel.postMessage(visualsMessage(generation, payload));

  function state() {
    const names = confirmedMilkdropFavourites();
    post({ t: "state", prefs, names: names && [...names], playing });
  }

  function look(at: number): VisualsTrack | null {
    if (!watchTrack || at - lastLook < TRACK_POLL_MS) return null;
    lastLook = at;
    const next = watchTrack();
    const started = next.announcement !== null && next.announcement === next.playing;
    const changed = playing !== next.playing;
    playing = next.playing;
    return changed || started ? { playing, started } : null;
  }

  function stop() {
    const wasMilkdrop = demand?.scene === "milkdrop";
    demand = null;
    if (wasMilkdrop) setMilkdropRemote(null);
    stopExpiry?.();
    stopExpiry = null;
    stopTick?.();
    stopTick = null;
    stopWatching?.();
    stopWatching = null;
    drive?.close();
    drive = null;
    wave?.close();
    wave = null;
    watchTrack = null;
  }

  function alive(at: number) {
    if (demand && at - lastHello >= LINK_TIMEOUT_MS) stop();
    return demand !== null;
  }

  function tick() {
    const at = now();
    if (!alive(at)) return;
    const track = look(at);
    if (track) {
      post({ t: "track", ...track });
      state();
    }
    if ((!drive && !wave) || at - lastSample < MIN_SAMPLE_MS) return;
    lastSample = at;
    const sampleAt = performance.now();
    post({
      t: "frame", at, beat: deps.beat(), drive: drive?.read(sampleAt) ?? null,
      wave: wave?.read(sampleAt).timeByteArray ?? null,
    });
  }

  function hello(message: Hello, at: number) {
    if (retired.has(message.g)) return;
    if (message.g !== generation) {
      if (generation) retired.add(generation);
      stop();
      generation = message.g;
    }
    const previous = demand;
    demand = message;
    lastHello = at;
    stopExpiry?.();
    stopExpiry = deps.schedule(stop, LINK_TIMEOUT_MS);
    if (message.scene === "milkdrop") {
      if (previous?.scene !== "milkdrop" || previous.preset !== message.preset) {
        const active = () => message.g === generation && alive(now()) && demand?.scene === "milkdrop";
        setMilkdropRemote({
          preset: message.preset,
          pick(name) { if (active()) post({ t: "pick", name }); },
          step(dir) { if (active()) post({ t: "step", dir }); },
        });
      }
    } else if (previous?.scene === "milkdrop") setMilkdropRemote(null);
    if (!watchTrack) {
      watchTrack = deps.watchTrack();
      playing = null;
      lastLook = lastSample = -Infinity;
      prefs = visualsPrefs(getPrefs());
      const offPrefs = subscribePrefs(values => {
        const next = visualsPrefs(values);
        if (Object.entries(next).every(([key, value]) => value === prefs[key as keyof typeof prefs])) return;
        prefs = next;
        state();
      });
      const offFavourites = subscribeConfirmedFavourites(written => {
        if (written) post({ t: "favourites", names: [...(confirmedMilkdropFavourites() ?? [])] });
        state();
      });
      const offFolder = onMilkdropFolder(() => { if (alive(now())) post({ t: "folder" }); });
      const offHide = deps.pagehide(() => post({ t: "bye" }));
      stopWatching = () => { offPrefs(); offFavourites(); offFolder(); offHide(); };
      stopTick = deps.startTick(tick);
    }
    if (message.drive) drive ??= deps.drive();
    else { drive?.close(); drive = null; }
    if (message.wave) wave ??= deps.wave();
    else { wave?.close(); wave = null; }
    const track = look(at);
    state();
    if (track) post({ t: "track", ...track });
    helloListeners.forEach(listener => listener());
  }

  const receive = (event: MessageEvent) => {
    const message = parseVisualsMessage(event.data);
    if (!message) return;
    const at = now();
    if (message.t === "hello") {
      alive(at);
      hello(message, at);
      return;
    }
    if (message.g !== generation || !alive(at)) return;
    switch (message.t) {
      case "pref": {
        const { key, value } = message;
        const clean = readVisualsPref(key, value);
        const alreadyBroadcast = Object.is(prefs[key], clean);
        if (!Object.is(getPrefs()[key], clean)) setPref(key, clean);
        if (alreadyBroadcast && !Object.is(value, clean)) state();
        break;
      }
      case "settings": deps.settings(); break;
      case "favourites": setMilkdropFavourites(message.names, "remote"); break;
      // The window's bye is a courtesy. Only the age of its last hello ends the lease.
    }
  };

  channel.addEventListener("message", receive);
  return () => {
    stop();
    channel.removeEventListener("message", receive);
    channel.close();
  };
}

export function useVisualsFeed(): void {
  const { slots } = usePlayer();
  const slotsRef = useRef(slots);
  slotsRef.current = slots;
  useEffect(() => {
    const channel = openVisualsChannel();
    if (!channel) return;
    return startVisualsFeed({
      channel, now: visualsNow, drive: createMasterDrive, wave: createMasterWave, beat: playingBeat,
      watchTrack: () => createTrackWatcher(deckIsPlaying, lastPlayingDeck, deck => slotsRef.current[deck].track),
      settings: () => openSettings("milkdrop"),
      schedule(fn, delay) {
        const timer = setTimeout(fn, delay);
        return () => clearTimeout(timer);
      },
      pagehide(fn) {
        window.addEventListener("pagehide", fn);
        return () => window.removeEventListener("pagehide", fn);
      },
      startTick(tick) {
        let worker: Worker;
        try { worker = new Worker(tickWorkerUrl, { type: "module" }); }
        catch { return () => {}; }
        worker.onmessage = tick;
        return () => { worker.onmessage = null; worker.terminate(); };
      },
    });
  }, []);
}
