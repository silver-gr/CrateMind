import { useEffect, useState } from "react";
import { isDesktopRuntime, nativeAction } from "./desktopRuntime";
import { NAV_BAR_WIDTH } from "./navBar";
import { isMacPlatform } from "./settingsWindow";

/** Only the Mac app has a window material to show; everywhere else the strip keeps its own fill. */
export const seeThroughSupported = (): boolean => isDesktopRuntime() && isMacPlatform();

/**
 * The nav bar pinned on the left lets the desktop show through, blurred, as a macOS sidebar does (the owner, 2026-12-03:
 * only this placement). The shell puts the system's sidebar material behind the whole page (`set_window_material`,
 * native/src-tauri/src/lib.rs) and the page opens a column for it: `data-see-through` on <html> makes the body paint
 * nothing and moves the app's background layer in by the strip's width (index.css). The column is opened only after the
 * shell said yes, so a refusal leaves the page exactly as it was; leaving the placement closes it and drops the material.
 * Returns whether the strip is see-through now.
 */
export function useSeeThroughStrip(active: boolean): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!active || !seeThroughSupported()) return;
    let live = true;
    const root = document.documentElement;
    nativeAction("set_window_material", { sidebar: true }).then(() => {
      if (!live) return;
      root.style.setProperty("--cm-see-through-width", `${NAV_BAR_WIDTH}px`);
      root.dataset.seeThrough = "left";
      setOn(true);
    }).catch(() => {});
    return () => {
      live = false;
      delete root.dataset.seeThrough;
      root.style.removeProperty("--cm-see-through-width");
      setOn(false);
      nativeAction("set_window_material", { sidebar: false }).catch(() => {});
    };
  }, [active]);
  return on;
}
