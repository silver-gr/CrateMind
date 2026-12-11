import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { VisualsScreen, useElementFullscreen, type VisualsHost } from "../components/visuals/VisualsMode";
import { isDesktopRuntime, nativeAction } from "../lib/desktopRuntime";
import { TRACK_NAME_MS, type VisualsTrackNameMode } from "../lib/visuals";
import type { WindowLink } from "./boot";

function useTrackName(link: WindowLink, mode: VisualsTrackNameMode, visible: boolean) {
  const { playing, announcement } = useSyncExternalStore(link.subscribe, link.status, link.status);
  const [expired, setExpired] = useState<typeof announcement>(null);
  useEffect(() => {
    if (mode !== "change" || !visible || !announcement) return;
    const left = TRACK_NAME_MS - (link.now() - announcement.at);
    if (left <= 0) return;
    const timer = setTimeout(() => setExpired(announcement), left);
    return () => clearTimeout(timer);
  }, [link, mode, visible, announcement]);

  if (!visible || mode === "off") return null;
  if (mode === "always") return playing ? { text: playing, id: 0, fades: false } : null;
  if (!announcement || expired === announcement || link.now() - announcement.at >= TRACK_NAME_MS) return null;
  return { text: announcement.text, id: announcement.id, fades: true };
}

const nativeFullscreen = () => document.documentElement.dataset.visualsFullscreen === "1";
function useNativeFullscreen(desktop: boolean): VisualsHost["fullscreen"] {
  const [state, setState] = useState(() => desktop && nativeFullscreen());
  useEffect(() => {
    if (!desktop) return;
    const observer = new MutationObserver(() => setState(nativeFullscreen()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-visuals-fullscreen"] });
    setState(nativeFullscreen());
    return () => observer.disconnect();
  }, [desktop]);

  return {
    state,
    toggle: () => { void nativeAction("visuals_window", { fullscreen: !nativeFullscreen() }).catch(() => {}); },
    leave() {
      if (!nativeFullscreen()) return false;
      void nativeAction("visuals_window", { fullscreen: false }).catch(() => {});
      return true;
    },
  };
}

function closeWindow() {
  if (isDesktopRuntime()) void nativeAction("visuals_window", { close: true }).catch(() => {});
  else window.close();
}

export function VisualsWindowScreen({ link }: { link: WindowLink }) {
  const root = useRef<HTMLDivElement>(null);
  const desktop = isDesktopRuntime();
  const element = useElementFullscreen(root, !desktop);
  const native = useNativeFullscreen(desktop);
  const { noSound } = useSyncExternalStore(link.subscribe, link.status, link.status);
  const host: VisualsHost = {
    kind: "window",
    useDrive: () => () => link.readDrive(performance.now()),
    useWave: () => () => link.readWave(performance.now()),
    beat: link.beat,
    useTrackName: (mode, visible) => useTrackName(link, mode, visible),
    exit: closeWindow,
    settings: link.settings,
    fullscreen: desktop ? native : element,
    favouritesSaved: link.favourites,
  };
  return <VisualsScreen host={host} root={root} status={noSound ? "Δεν φτάνει ήχος από το κύριο παράθυρο." : undefined} />;
}
