import { useEffect, useRef } from "react";
import { deckLevelNow } from "@/lib/deckTelemetry";
import { getDeckPlayState, subscribeDeckPlayState } from "@/lib/lastPlayingDeck";

/** One LED's step in px: a 3 px lamp and a 1 px gap. */
export const VU_STEP = 4;
const HOLD_MS = 1000;
const HOLD_FALL_MS = 60;
/* One LED as a mask tile: a lamp as wide as the meter with round ends, then the gap. */
const MASK = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='8' height='${VU_STEP}'%3E%3Crect y='1' width='8' height='${VU_STEP - 1}' rx='1.5'/%3E%3C/svg%3E")`;
const COLOURS = "bg-gradient-to-t from-emerald-500 via-cm-amber to-rose-500";

/** How many of `count` LEDs a level 0..1 lights: whole LEDs, and any sound at all lights the first. */
export const vuLit = (level: number, count: number): number => (level <= 0 || count <= 0 ? 0 : Math.max(1, Math.min(count, Math.round(level * count))));
/** The clip that shows the lowest `lit` LEDs of a column of `count`. */
export const vuRun = (lit: number, count: number): string => `inset(${Math.max(0, count - lit) * VU_STEP}px 0 0 0)`;
/** The clip that shows LED number `lit` alone, counted from the bottom (the held peak); nothing for 0. */
export const vuAt = (lit: number, count: number): string =>
  (lit <= 0 ? "inset(100% 0 0 0)" : `inset(${Math.max(0, count - lit) * VU_STEP}px 0 ${(lit - 1) * VU_STEP}px 0)`);

/** A resting meter looks again this often (ms). */
const REST_MS = 250;

/**
 * The clock of the deck VUs and the master meter (MasterMeter.tsx): `tick` runs every frame while a deck plays or it says
 * something is still lit, else every REST_MS from a timer, so a page at rest asks for no frame (one meter left running
 * keeps the whole page's clock on). A deck that starts wakes it at once, and so does a timer's look that finds a sound no
 * deck reports (a preview). A hidden page runs no timer. `dtMs` is the time since the last tick, counted anew on waking.
 */
export function meterClock(tick: (now: number, dtMs: number) => boolean): { wake(): void; stop(): void } {
  let raf = 0;
  let timer: ReturnType<typeof setInterval> | undefined;
  let last = 0;
  const look = (now: number) => {
    const dt = now - last;
    last = now;
    const lit = tick(now, dt);
    const { playing } = getDeckPlayState();
    return lit || playing.A || playing.B;
  };
  const frame = (now: number) => {
    raf = 0;
    if (look(now)) raf = requestAnimationFrame(frame);
    else if (!document.hidden) timer = setInterval(() => { if (look(performance.now())) wake(); }, REST_MS);
  };
  const wake = () => {
    if (raf) return;
    clearInterval(timer);
    last = performance.now();
    raf = requestAnimationFrame(frame);
  };
  const seen = () => { if (document.hidden) clearInterval(timer); else wake(); };
  const unsubscribe = subscribeDeckPlayState(wake);
  document.addEventListener("visibilitychange", seen);
  wake();
  return {
    wake,
    stop() {
      cancelAnimationFrame(raf);
      clearInterval(timer);
      unsubscribe();
      document.removeEventListener("visibilitychange", seen);
    },
  };
}

/**
 * A deck's level as a column of LEDs, green through amber to red (the owner, 2026-12-04: refined after the master
 * meter's LEDs): every LED shows unlit in its own colour, is lit whole or not at all, and the highest one reached stays
 * lit for a second, then falls. Painted by rAF straight onto refs (no React state, no transitions): the level and the
 * held peak are clip-paths cut on LED boundaries, written only when the count changes. The LEDs are a mask over the
 * colours, so no cover is drawn over a gradient (that let red and green specks through at rest). The lit and the held run
 * are layers of their own (`will-change`), so a new clip repaints no part of the page under them.
 */
export function VuMeter({ deck, className = "" }: { deck: "A" | "B"; className?: string }) {
  const column = useRef<HTMLDivElement>(null);
  const fill = useRef<HTMLDivElement>(null);
  const hold = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let count = 0;
    const measure = () => { count = column.current ? Math.floor(column.current.clientHeight / VU_STEP) : 0; };
    measure();
    const shown = { fill: "", hold: "" };
    let held = 0;
    let heldUntil = 0;
    const clock = meterClock(now => {
      const lit = vuLit(deckLevelNow(deck), count);
      if (lit >= held) { held = lit; heldUntil = now + HOLD_MS; }
      else if (now >= heldUntil) { held = Math.max(lit, held - 1); heldUntil = now + HOLD_FALL_MS; }
      const run = vuRun(lit, count);
      if (fill.current && run !== shown.fill) fill.current.style.clipPath = shown.fill = run;
      const peak = vuAt(held > lit ? held : 0, count);
      if (hold.current && peak !== shown.hold) hold.current.style.clipPath = shown.hold = peak;
      return held > 0;
    });
    // The clips are cut in px, so a new height cuts them again in the next frame, also at rest.
    const resized = column.current && typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => { measure(); clock.wake(); }) : null;
    if (column.current) resized?.observe(column.current);
    return () => { clock.stop(); resized?.disconnect(); };
  }, [deck]);
  return (
    <div role="img" aria-label={`VU Deck ${deck}`} className={`relative w-2 ${className}`}>
      {/* A whole number of LEDs, standing on the meter's bottom: the top one is never cut. */}
      <div ref={column} data-vu-leds className="absolute inset-x-0 bottom-0"
        style={{ height: `round(down, 100%, ${VU_STEP}px)`, WebkitMaskImage: MASK, maskImage: MASK, WebkitMaskSize: `100% ${VU_STEP}px`, maskSize: `100% ${VU_STEP}px`, WebkitMaskRepeat: "repeat-y", maskRepeat: "repeat-y" }}>
        <div aria-hidden className={`absolute inset-0 opacity-[0.17] light:opacity-[0.26] ${COLOURS}`} />
        <div ref={fill} className={`absolute inset-0 will-change-transform ${COLOURS}`} style={{ clipPath: "inset(100% 0 0 0)" }} />
        <div ref={hold} aria-hidden className={`absolute inset-0 will-change-transform ${COLOURS}`} style={{ clipPath: "inset(100% 0 0 0)" }} />
      </div>
    </div>
  );
}
