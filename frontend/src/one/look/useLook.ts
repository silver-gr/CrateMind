/** The look in force, and the way it is changed (`setOne`, beside everything else this screen remembers). */
import { useLayoutEffect, useMemo, useSyncExternalStore, type CSSProperties } from "react";
import { setOne, useOne } from "../../lib/onePrefs";
import { usePref } from "../../lib/prefs";
import { useSeeThroughOn } from "../../lib/seeThrough";
import { useTheme } from "../../lib/theme";
import { firstLook, lookVars, readLook, type OneLook } from "./levels";

/** What he chose, or what today's design has until he does. */
export function useOneLook(): OneLook {
  const { look } = useOne();
  const [background] = usePref("background"), [{ solid: page }] = usePref("seeThrough");
  return useMemo(() => readLook(look, firstLook(background, page)), [look, background, page]);
}
/** The whole of it, so that today's design changes nothing here from the first choice on. */
export const setLook = (now: OneLook, patch: Partial<OneLook>): void => setOne({ look: { ...now, ...patch } as object });

const NONE: CSSProperties = {};

/** `glass`: chosen, and the theme is dark, which it was drawn for. `desktop`: the Mac's own material lies behind the page. */
export function useLook(W: number): { look: OneLook; glass: boolean; desktop: boolean; gap: 0 | 4 | 8; vars: CSSProperties } {
  const look = useOneLook(), [theme] = useTheme(), material = useSeeThroughOn();
  const glass = look.id === "glass" && theme === "dark", desktop = glass && material;
  // Before the first picture: the page's own ground goes, and the title strip's blur, which would lie over the scene.
  useLayoutEffect(() => {
    if (!glass) return;
    const { dataset } = document.documentElement;
    dataset.oneGlass = desktop ? "desktop" : "";
    return () => { delete dataset.oneGlass; };
  }, [glass, desktop]);
  const { lv } = look, gap = !glass ? 0 : W >= 1816 ? 8 : 4;
  const vars = useMemo(() => (glass ? { ...lookVars({ lv }), "--one-r": gap === 8 ? "14px" : "10px" } as CSSProperties : NONE), [glass, lv, gap]);
  return { look, glass, desktop, gap, vars };
}

// ---- Where the list ends ---------------------------------------------------------------------------------------------------

/** The height of the rows, told by the list: under the last one the scene begins. */
let used = 0;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export function tellListUsed(px: number): void {
  if (px === used) return;
  used = px;
  listeners.forEach(listener => listener());
}
export const useListUsed = (): number => useSyncExternalStore(subscribe, () => used, () => used);
