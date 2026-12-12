import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ErrorBoundary } from "../components/ErrorBoundary";
import { applyRemotePrefs, getPref, hasPrefWriter, setPrefWriter, subscribePrefs } from "../lib/prefs";
import { announceMilkdropFolder, milkdropView, onMilkdropView, pickMilkdropHere, setMilkdropFavourites, stepMilkdrop } from "../lib/projectm";
import { createBusListener, createWaveListener, setVisualsInput, setVisualsWave } from "../lib/visualsAudio";
import {
  FRAME_MAX_AGE_MS, HELLO_MS, LINK_TIMEOUT_MS, STARTUP_MS, isVisualsPref, openVisualsChannel,
  parseVisualsMessage, visualsMessage, visualsNow, type VisualsChannel, type VisualsDemand, type VisualsFrame,
} from "../lib/visualsLink";
import { DEFAULT_VISUALS_SCENE, isVisualsScene } from "../lib/visuals";
import { VisualsWindowScreen } from "./VisualsWindowScreen";

type WindowStatus = {
  noSound: boolean;
  playing: string | null;
  announcement: { text: string; id: number; at: number } | null;
};

export type WindowLink = Parameters<WindowDeps["render"]>[0];
type WindowDeps = {
  channel: VisualsChannel | null;
  generation: string;
  now(): number;
  demand(): VisualsDemand;
  schedule(fn: () => void, delay: number): () => void;
  repeat(fn: () => void, delay: number): () => void;
  onDemandChange(fn: () => void): () => void;
  render(link: {
    readDrive: ReturnType<typeof createBusListener>["read"];
    readWave: ReturnType<typeof createWaveListener>["read"];
    beat(): VisualsFrame["beat"];
    status(): WindowStatus;
    subscribe(listener: () => void): () => void;
    settings(): void;
    favourites(names: string[]): void;
    now(): number;
  }): void;
};

export function startVisualsWindow(deps: WindowDeps): () => void {
  const { channel, generation, now } = deps;
  const post = (payload: Parameters<typeof visualsMessage>[1]) => channel?.postMessage(visualsMessage(generation, payload));
  const listeners = new Set<() => void>();
  let status: WindowStatus = { noSound: false, playing: null, announcement: null };
  let shown = false;
  let live = true;
  let latest: VisualsFrame | null = null;
  let kick = 0;
  let lastReply = -Infinity;
  let framesSince = now();
  let lastFrame = -Infinity;
  let demand = readDemand();

  function readDemand() {
    const next = deps.demand();
    if (next.scene !== "milkdrop") return { ...next, preset: null };
    const view = milkdropView();
    // The failed renderer leaves only its fallback, so main has no MilkDrop target in this window.
    if (view.state === "failed") return { scene: DEFAULT_VISUALS_SCENE, wave: false, drive: false, preset: null };
    return { ...next, preset: view.preset };
  }

  function update(patch: Partial<WindowStatus>) {
    if (Object.entries(patch).every(([key, value]) => status[key as keyof WindowStatus] === value)) return;
    status = { ...status, ...patch };
    listeners.forEach(listener => listener());
  }

  function fresh() {
    return latest && now() - latest.at <= FRAME_MAX_AGE_MS ? latest : null;
  }

  setVisualsInput(() => {
    const frame = fresh();
    const onset = frame ? kick : 0;
    kick = 0;
    if (frame?.drive) return { ...frame.drive, kick: onset };
    return onset > 0 ? { bass: 0, mid: 0, high: 0, kick: onset } : null;
  });
  setVisualsWave((_at, into) => {
    const mono = fresh()?.wave;
    if (mono) into.timeByteArray.set(mono);
    else into.timeByteArray.fill(128);
  });
  const drive = createBusListener(() => null);
  const wave = createWaveListener(() => null);
  setPrefWriter((key, value) => {
    if (isVisualsPref(key) && (value === null || typeof value === "boolean" || typeof value === "number" || typeof value === "string")) {
      post({ t: "pref", key, value });
    }
  });

  function show() {
    if (shown) return;
    if (!hasPrefWriter()) throw new Error("Το παράθυρο δεν συνδέθηκε με τις προτιμήσεις.");
    shown = true;
    deps.render({
      readDrive: drive.read, readWave: wave.read, beat: () => fresh()?.beat ?? null, status: () => status,
      subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
      settings: () => post({ t: "settings" }),
      favourites: names => post({ t: "favourites", names }),
      now,
    });
  }

  function receive(event: MessageEvent) {
    if (!live) return;
    const message = parseVisualsMessage(event.data);
    if (!message || message.g !== generation) return;
    const at = now();
    switch (message.t) {
      case "state": {
        const firstReply = lastReply === -Infinity;
        lastReply = at;
        applyRemotePrefs(message.prefs);
        if (message.names !== null) setMilkdropFavourites(message.names, "remote");
        update({ playing: message.playing, ...(firstReply || !(demand.drive || demand.wave) ? { noSound: false } : {}) });
        if (firstReply) framesSince = at;
        offStartup();
        show();
        break;
      }
      case "frame":
        if (!(demand.drive || demand.wave) || message.at < framesSince || at - message.at > FRAME_MAX_AGE_MS
          || (latest && message.at <= latest.at)) return;
        if (!fresh()) kick = 0;
        latest = message;
        if (demand.drive) kick = Math.max(kick, message.drive?.kick ?? 0);
        lastReply = lastFrame = at;
        update({ noSound: false });
        break;
      case "track":
        update({
          playing: message.playing,
          ...(message.started && message.playing ? {
            announcement: { text: message.playing, id: (status.announcement?.id ?? 0) + 1, at },
          } : {}),
        });
        break;
      case "favourites": setMilkdropFavourites(message.names, "remote"); break;
      case "pick": if (demand.scene === "milkdrop") pickMilkdropHere(message.name); break;
      case "step": if (demand.scene === "milkdrop") stepMilkdrop(message.dir); break;
      case "folder": announceMilkdropFolder(); break;
      // A late bye may overlap a restart. The timeout covers a main page closed without pagehide too.
    }
  }

  function hello() {
    post({ t: "hello", ...demand });
  }

  function refreshDemand() {
    const next = readDemand();
    const audioChanged = next.scene !== demand.scene || next.drive !== demand.drive || next.wave !== demand.wave;
    if (!audioChanged && next.preset === demand.preset) return;
    if (audioChanged) {
      latest = null;
      kick = 0;
      framesSince = now();
    }
    demand = next;
    hello();
  }

  function checkHealth() {
    const at = now();
    const disconnected = at - lastReply >= LINK_TIMEOUT_MS;
    const noFrames = (demand.wave || demand.drive) && at - Math.max(framesSince, lastFrame) >= LINK_TIMEOUT_MS;
    update({ noSound: disconnected || noFrames, ...(disconnected ? { playing: null, announcement: null } : {}) });
    const checkAgain = (since: number) => since + LINK_TIMEOUT_MS > at ? since + LINK_TIMEOUT_MS - at : HELLO_MS;
    const next = demand.wave || demand.drive ? checkAgain(Math.max(framesSince, lastFrame)) : HELLO_MS;
    offHealth = deps.schedule(checkHealth, Math.min(next, checkAgain(lastReply)));
  }

  const offStartup = deps.schedule(() => { update({ noSound: lastReply === -Infinity }); show(); }, STARTUP_MS);
  let offHealth = deps.schedule(checkHealth, LINK_TIMEOUT_MS);
  const offDemand = deps.onDemandChange(refreshDemand);
  const offHello = deps.repeat(hello, HELLO_MS);
  channel?.addEventListener("message", receive);
  hello();

  return () => {
    if (!live) return;
    live = false;
    post({ t: "bye" });
    channel?.removeEventListener("message", receive);
    channel?.close();
    offStartup();
    offHello();
    offHealth();
    offDemand();
    listeners.clear();
    drive.close();
    wave.close();
    setVisualsInput(null);
    setVisualsWave(null);
    // The document stays read-only even when a pending callback completes after pagehide.
    setPrefWriter(() => {});
  };
}

export function mount(container: HTMLElement): () => void {
  document.title = "CrateMind · Οπτικά";
  const media = window.matchMedia("(prefers-reduced-motion: reduce)");
  const root = createRoot(container);
  const preventMenu = (event: Event) => event.preventDefault();
  document.addEventListener("contextmenu", preventMenu, true);
  let mounted = true;
  const off = startVisualsWindow({
    channel: openVisualsChannel(),
    generation: [...crypto.getRandomValues(new Uint32Array(4))].map(n => n.toString(16).padStart(8, "0")).join(""),
    now: visualsNow,
    demand() {
      const stored = getPref("visualsScene");
      const scene = isVisualsScene(stored) ? stored : DEFAULT_VISUALS_SCENE;
      const moving = !document.hidden && !media.matches && !getPref("reduceMotion");
      return { scene, wave: moving && scene === "milkdrop", drive: moving && scene !== "milkdrop" };
    },
    schedule(fn, delay) {
      const timer = setTimeout(fn, delay);
      return () => clearTimeout(timer);
    },
    repeat(fn, delay) {
      const timer = setInterval(fn, delay);
      return () => clearInterval(timer);
    },
    onDemandChange(fn) {
      const offPrefs = subscribePrefs(prefs => {
        document.documentElement.toggleAttribute("data-reduce-motion", prefs.reduceMotion);
        fn();
      });
      const offView = onMilkdropView(fn);
      document.addEventListener("visibilitychange", fn);
      media.addEventListener("change", fn);
      return () => {
        offPrefs();
        offView();
        document.removeEventListener("visibilitychange", fn);
        media.removeEventListener("change", fn);
      };
    },
    render(link) {
      root.render(<StrictMode><ErrorBoundary scope="root"><VisualsWindowScreen link={link} /></ErrorBoundary></StrictMode>);
    },
  });
  function dispose() {
    if (!mounted) return;
    mounted = false;
    window.removeEventListener("pagehide", dispose);
    document.removeEventListener("contextmenu", preventMenu, true);
    off();
    root.unmount();
  }
  window.addEventListener("pagehide", dispose);
  return dispose;
}
