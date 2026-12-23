/** «Μία οθόνη»: what the size function is asked with, and its answer for every part of the screen. */
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { ONE_MIN } from "../lib/design";
import { getDeckPlayState, subscribeDeckPlayState } from "../lib/lastPlayingDeck";
import { useMixStatus } from "../lib/mix/mixSession";
import { useMidiConnected } from "../lib/mixer";
import { useOne } from "../lib/onePrefs";
import { usePlayer } from "../lib/player";
import { useSeeThroughOn } from "../lib/seeThrough";
import { nextDecksMode, type DecksMode, type Geometry } from "./layout";

/** `OneScreen` asks `geometry()` once per render and gives the answer to every part here. */
export const OneLayoutContext = createContext<Geometry | null>(null);

export function useOneLayout(): Geometry {
  const g = useContext(OneLayoutContext);
  if (!g) throw new Error("useOneLayout must be used within OneScreen");
  return g;
}

// ---- The window ----------------------------------------------------------------------------------------------------------

const windowSize = () => ({ W: Math.max(ONE_MIN.W, window.innerWidth), H: Math.max(ONE_MIN.H, window.innerHeight) });

/** Never under 1280 × 720: in a smaller window the screen scrolls. */
export function useWindowSize(): { W: number; H: number } {
  const [size, setSize] = useState(windowSize);
  useEffect(() => {
    let frame = 0;
    const read = () => {
      frame = 0;
      setSize(now => { const next = windowSize(); return next.W === now.W && next.H === now.H ? now : next; });
    };
    const ask = () => { frame ||= requestAnimationFrame(read); };
    window.addEventListener("resize", ask);
    return () => { window.removeEventListener("resize", ask); cancelAnimationFrame(frame); };
  }, []);
  return size;
}

// ---- The decks' size -----------------------------------------------------------------------------------------------------

/** The mode in force, one for the screen and the title bar. Null while no part of «Μία οθόνη» is there, so that it opens in the
 *  right one also while something plays. */
let decks: DecksMode | null = null;
let readers = 0;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
function setDecks(next: DecksMode): void {
  if (next === decks) return;
  decks = next;
  listeners.forEach(listener => listener());
}

/** `waits`: the mode that comes when the music stops, or at once with `apply()`. */
export function useDecksMode(): { mode: DecksMode; waits: "mouse" | "hands" | null; apply(): void } {
  const { slots } = usePlayer();
  const { playing } = useSyncExternalStore(subscribeDeckPlayState, getDeckPlayState, getDeckPlayState);
  const now = useSyncExternalStore(subscribe, () => decks, () => decks);
  const { controls } = useOne(), before = useRef(controls);
  const facts = {
    loaded: slots.A.track !== null || slots.B.track !== null, controller: useMidiConnected() && controls === "auto",
    playing: playing.A || playing.B, mixing: useMixStatus() !== "idle",
  };
  const wish = nextDecksMode(null, facts);
  // «Όλα τα κουμπιά» is a press of his own: at once, also while music plays.
  const mode = before.current === controls ? nextDecksMode(now, facts) : wish;
  useLayoutEffect(() => {
    readers += 1;
    return () => { readers -= 1; if (readers === 0) decks = null; };
  }, []);
  useLayoutEffect(() => { before.current = controls; setDecks(mode); }, [mode, controls]);
  return { mode, waits: wish === mode || wish === "slim" ? null : wish, apply: () => setDecks(wish) };
}

// ---- Today's see-through -------------------------------------------------------------------------------------------------

/** Everything see-through of today's design hangs on `data-see-through` of <html>, and would thin the colours here too. It steps
 *  aside while this screen stands; the Mac's material stays on, since each change of it is a flash. */
export function useSeeThroughAside(): void {
  const on = useSeeThroughOn();
  const still = useRef(on);
  still.current = on;
  useLayoutEffect(() => {
    if (!on) return;
    const { dataset } = document.documentElement;
    delete dataset.seeThrough;
    return () => { if (still.current) dataset.seeThrough = ""; };
  }, [on]);
}
