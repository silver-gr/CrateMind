import { useEffect, useState } from "react";
import { isDesktopRuntime, nativeAction } from "./desktopRuntime";
import { isMacPlatform } from "./settingsWindow";

/** Only the Mac app has a window material to show; everywhere else the bar and the title bar keep their look. */
export const seeThroughSupported = (): boolean => isDesktopRuntime() && isMacPlatform();

/**
 * With the nav bar pinned on a side, everything around the page (the title bar, the bar's strip, the side panels, the
 * dock) is one surface that lets the desktop show through, blurred, while the app's background still shows on it (the
 * owner, 2026-12-03). The shell puts the system's sidebar material behind the whole page (`set_window_material`,
 * native/src-tauri/src/lib.rs) and the page thins its own background there: `data-see-through` on <html> (the bar's
 * side) makes the body paint nothing, masks the app's background layer down to part strength around the page and
 * clears the panels' and the dock's fills (index.css). It is set only after the shell
 * said yes, so a refusal leaves the page exactly as it was; leaving the placement removes it and drops the material.
 * Returns whether the surface is see-through now.
 */
export function useSeeThroughChrome(side: "left" | "right" | null): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!side || !seeThroughSupported()) return;
    let live = true;
    const root = document.documentElement;
    nativeAction("set_window_material", { sidebar: true }).then(() => {
      if (!live) return;
      root.dataset.seeThrough = side;
      setOn(true);
    }).catch(() => {});
    return () => {
      live = false;
      delete root.dataset.seeThrough;
      setOn(false);
      nativeAction("set_window_material", { sidebar: false }).catch(() => {});
    };
  }, [side]);
  return on;
}
