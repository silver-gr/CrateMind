import { useEffect, useSyncExternalStore } from "react";
import { isDesktopRuntime, nativeAction } from "./desktopRuntime";
import { isMacPlatform } from "./settingsWindow";

/** Only the Mac app has a window material to show; everywhere else the page keeps its look. */
export const seeThroughSupported = (): boolean => isDesktopRuntime() && isMacPlatform();

let on = false;
const listeners = new Set<() => void>();
function setOn(next: boolean): void {
  if (on === next) return;
  on = next;
  for (const listener of listeners) listener();
}
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

/** Whether the window is see-through now (the nav bar's strips drop their own fill then). */
export function useSeeThroughOn(): boolean {
  return useSyncExternalStore(subscribe, () => on, () => false);
}

/**
 * In the Mac app everything around the page (the title bar, a nav strip, the side panels, the dock) is one surface that
 * lets the desktop show through, blurred, while the app's background still shows on it, wherever the nav bar stands
 * (the owner, 2026-12-03). The shell puts a system material behind the whole page (`set_window_material`,
 * native/src-tauri/src/lib.rs) and the page thins its own background around the page: `data-see-through` on <html>
 * makes the body paint nothing, masks the app's background layer and thins the fills (index.css). It is set only after
 * the shell said yes, so a refusal (Windows, the web runner, an error) leaves the page exactly as it was. Mounted once,
 * in AppShell.
 */
export function useSeeThroughChrome(): void {
  useEffect(() => {
    if (!seeThroughSupported()) return;
    let live = true;
    const root = document.documentElement;
    nativeAction("set_window_material", { sidebar: true }).then(() => {
      if (!live) return;
      root.dataset.seeThrough = "";
      setOn(true);
    }).catch(() => {});
    return () => {
      live = false;
      delete root.dataset.seeThrough;
      setOn(false);
      nativeAction("set_window_material", { sidebar: false }).catch(() => {});
    };
  }, []);
}
