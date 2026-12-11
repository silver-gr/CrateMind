import { toast } from "sonner";
import { isDesktopRuntime, nativeAction } from "./desktopRuntime";
import { onVisualsHello } from "./visualsFeed";

export const VISUALS_WINDOW_FAILED = "Το παράθυρο δεν άνοιξε.";

type OpenDeps = {
  open(): boolean | Promise<boolean>;
  onHello(fn: () => void): () => void;
  schedule(fn: () => void, delay: number): () => void;
};

const browserWindow: OpenDeps = {
  open() {
    if (isDesktopRuntime()) return nativeAction("visuals_window", { open: true }, 5000).then(result => !result.canceled);
    return window.open("/?visuals-window=1", "cratemind-visuals", "popup=yes,width=1280,height=720") !== null;
  },
  onHello: onVisualsHello,
  schedule(fn, delay) {
    const timer = setTimeout(fn, delay);
    return () => clearTimeout(timer);
  },
};

export function openVisualsWindow(signal?: AbortSignal, deps = browserWindow): Promise<boolean> {
  if (signal?.aborted) return Promise.resolve(false);
  return new Promise(resolve => {
    let opened = false;
    let heard = false;
    let done = false;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      offHello();
      offTimer();
      signal?.removeEventListener("abort", cancel);
      resolve(ok);
    };
    const cancel = () => finish(false);
    const offHello = deps.onHello(() => { heard = true; if (opened) finish(true); });
    const offTimer = deps.schedule(cancel, 5000);
    signal?.addEventListener("abort", cancel);
    try {
      // Invoke window.open within the user's click or key event, before awaiting the handshake.
      Promise.resolve(deps.open()).then(ok => {
        opened = ok;
        if (!ok || heard) finish(ok);
      }, cancel);
    } catch { cancel(); }
  });
}

export function openVisualsWindowOrNotify(): void {
  void openVisualsWindow().then(opened => { if (!opened) toast.error(VISUALS_WINDOW_FAILED); });
}
