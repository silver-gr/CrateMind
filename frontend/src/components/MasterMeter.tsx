import { useEffect, useRef, type RefObject } from "react";
import { openMasterMeter, type MasterMeter as BusMeter } from "@/lib/audio/masterBus";
import { DB_FLOOR } from "@/lib/deckTelemetry";
import { SILENT_CHANNEL, limUntil, stepChannel } from "@/lib/masterMeter";
import { existingPlaybackContext } from "@/lib/playbackAudio";
import { cn } from "@/lib/cn";
import { meterClock } from "./ui/VuMeter";

/* What the meter and «LIM» mean, written out in the «Ένταση ακρόασης» panel (the owner, 2026-12-11: a native tooltip over
   the top bar's button was too much for a hover; the button's own tooltip says what a click opens and what is on). */
export const METER_NOTE = "Η στάθμη του master, αριστερά (πάνω) και δεξιά (κάτω): πόσο δυνατά βγαίνει το σύνολο των decks στα ηχεία και στην εγγραφή. Όσο ο ήχος περνά από plugins VST3 δεν δείχνει τίποτα.";
export const LIM_NOTE = "ανάβει όταν ο ήχος περνά το όριο και ο limiter ασφαλείας του master τον χαμηλώνει, για να μη βγει παραμόρφωση. Είναι πάντα ενεργός και ξεχωριστός από τον Audio Limiter.";
/* The lamps are filled (the owner, 2026-12-04: the Library's status pill, "text color becomes the filling color, text
   becomes hollow"): «LIM» grey while dark, amber with its glow while the limiter works. */
export const LAMP = "flex h-[16px] shrink-0 items-center justify-center rounded-[4px] px-1 font-mono text-[11px] font-bold leading-none text-black/85 light:text-white";
const LIM_LAMP = `${LAMP} w-[36px] bg-cm-faint data-[on]:bg-cm-amber data-[on]:shadow-[0_0_8px_-1px_var(--color-cm-amber)]`;

interface MeterRefs {
  root: RefObject<HTMLDivElement | null>;
  fills: RefObject<(HTMLDivElement | null)[]>;
  holds: RefObject<(HTMLDivElement | null)[]>;
  lim: RefObject<HTMLSpanElement | null>;
  /** One LED's step in px (the LED and its gap), read by the loop to snap the level to whole LEDs. */
  period: RefObject<number>;
  /** The held peak in dB, as text («κορυφή −2.4 dB»). */
  peak?: RefObject<HTMLSpanElement | null>;
  /** Read each frame: the single deck plays outside the master bus, so the meter is dim. */
  outside?: RefObject<boolean>;
}

/**
 * The meter's loop: left and right sample peaks with a held peak, and «LIM» while the safety limiter is turning the
 * sound down. The LEDs show what reaches that limiter, so they pass −1 dBFS into the red while it works (the output
 * itself never passes its ceiling); the peak in words is the output's. One loop writes straight to the elements (no
 * React state) and rests while all is dark (`meterClock`). It only reads the bus: it never builds one. `live` false
 * closes the meter, so its analysers leave the bus.
 *
 * The level is shown in whole LEDs: the lit run and the held peak are clip-paths on the colour layer, cut on LED
 * boundaries, so no LED is ever half lit and a write happens only when the count changes.
 */
function useMeterLoop(live: boolean, refs: MeterRefs) {
  useEffect(() => {
    if (!live) return;
    const { root, fills, holds, lim, peak, outside, period } = refs;
    // How many LEDs the row holds: its width over the LED's step, kept by a ResizeObserver (the panel's row is as wide as its panel).
    let count = 0;
    const row = fills.current[0]?.parentElement ?? null;
    const measure = () => { count = row ? Math.round(row.clientWidth / Math.max(1, period.current)) : 0; };
    measure();
    let meter: BusMeter | null = null;
    let limOff = 0;
    let channels = [SILENT_CHANNEL, SILENT_CHANNEL];
    // The output's own peaks, for the number: the LEDs show what reaches the limiter (`drive`), the text what leaves it.
    let outs = [SILENT_CHANNEL, SILENT_CHANNEL];
    const shown = { fill: ["", ""], hold: ["", ""], lim: false, dim: false, outside: false, peak: "" };
    const clock = meterClock((now, dt) => {
      if (!meter) {
        const ctx = existingPlaybackContext();
        meter = ctx ? openMasterMeter(ctx) : null;
      }
      const levels = meter?.read() ?? { left: 0, right: 0, limiting: false, sunk: false, drive: [0, 0] as [number, number] };
      channels = levels.drive.map((amp, i) => stepChannel(channels[i], amp, now, dt));
      outs = [levels.left, levels.right].map((amp, i) => stepChannel(outs[i], amp, now, dt));
      limOff = limUntil(limOff, levels.limiting, now);
      channels.forEach((channel, i) => {
        const step = period.current;
        const fill = ledRun(litLeds(ledShare(channel.db), count), count, step);
        const fillEl = fills.current[i];
        if (fillEl && fill !== shown.fill[i]) fillEl.style.clipPath = shown.fill[i] = fill;
        // The held peak is one LED, in its own colour; none at rest.
        const hold = ledAt(litLeds(ledShare(channel.holdDb), count) - 1, count, step);
        const holdEl = holds.current[i];
        if (holdEl && hold !== shown.hold[i]) holdEl.style.clipPath = shown.hold[i] = hold;
      });
      const limOn = now < limOff;
      if (lim.current && limOn !== shown.lim) lim.current.toggleAttribute("data-on", (shown.lim = limOn));
      const away = outside?.current ?? false;
      const dim = levels.sunk || away;
      if (root.current && dim !== shown.dim) root.current.style.opacity = (shown.dim = dim) ? "0.4" : "";
      if (root.current && away !== shown.outside) root.current.toggleAttribute("data-outside", (shown.outside = away));
      if (peak?.current) {
        const held = Math.max(outs[0].holdDb, outs[1].holdDb);
        const text = held <= DB_FLOOR ? "κορυφή —" : `κορυφή ${held < -0.05 ? "−" : ""}${Math.abs(held).toFixed(1)} dB`;
        if (text !== shown.peak) peak.current.textContent = shown.peak = text;
      }
      return limOn || [...channels, ...outs].some(channel => channel.holdDb > DB_FLOOR);
    });
    // The clips are cut in px, so a new width cuts them again in the next frame, also at rest.
    const resized = row && typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => { measure(); clock.wake(); }) : null;
    if (row) resized?.observe(row);
    return () => {
      clock.stop();
      resized?.disconnect();
      meter?.close();
    };
  }, [live, refs]);
}

function useMeterRefs(outside?: boolean): MeterRefs {
  const refs = useRef<MeterRefs | null>(null);
  refs.current ??= { root: { current: null }, fills: { current: [] }, holds: { current: [] }, lim: { current: null }, peak: { current: null }, outside: { current: false }, period: { current: 4 } };
  refs.current.outside!.current = outside ?? false;
  return refs.current;
}

/** How many of `count` LEDs a share of the scale lights: whole LEDs, and any sound at all lights the first. */
export const litLeds = (share: number, count: number): number => (share <= 0 || count <= 0 ? 0 : Math.max(1, Math.min(count, Math.round(share * count))));
/** The clip that shows the first `lit` LEDs of a row of `count`, each `step` px wide with its gap. */
export const ledRun = (lit: number, count: number, step: number): string => `inset(0 ${Math.max(0, count - lit) * step}px 0 0)`;
/** The clip that shows LED `index` alone (the held peak); nothing for an index under 0. */
export const ledAt = (index: number, count: number, step: number): string =>
  (index < 0 ? "inset(0 100% 0 0)" : `inset(0 ${Math.max(0, count - index - 1) * step}px 0 ${index * step}px)`);

/* The LEDs' scale runs 3 dB past full scale (the owner, 2026-12-04: "the red never shows"): the output stops at the
   limiter's −1 dBFS ceiling, so the red is for what reaches the limiter above it, and how far into the red says how hard
   the limiter is driven. */
export const LED_TOP_DB = 3;
/** A dBFS value as the lit share of the LED row, 0..1 (LED_TOP_DB is full). */
export const ledShare = (db: number): number => Math.max(0, Math.min(1, (db - DB_FLOOR) / (LED_TOP_DB - DB_FLOOR)));
/* The LEDs' colours on that scale: green up to −6 dBFS, amber up to −1, red above. Brighter than the interface's own
   green and amber on purpose: these are lamps, lit against their own unlit selves. */
const LED_GREEN = "oklch(0.80 0.20 152)";
const LED_AMBER = "oklch(0.84 0.17 82)";
const LED_RED = "oklch(0.66 0.24 22)";
const LED_COLOURS = `linear-gradient(to right, ${LED_GREEN} 0 ${ledShare(-6) * 100}%, ${LED_AMBER} ${ledShare(-6) * 100}% ${ledShare(-1) * 100}%, ${LED_RED} ${ledShare(-1) * 100}% 100%)`;
/* A lit LED's sheen: lighter along its top edge, as a lamp behind a lens. */
const LED_SHEEN = "linear-gradient(to bottom, rgb(255 255 255 / 0.3), rgb(255 255 255 / 0) 60%)";
/** One LED as a mask tile: a lamp `step` − 1 px wide and the row's height tall with round ends (the owner, 2026-12-04:
 *  the deck meters' rounded corners), then a 1 px gap. Whole pixels. */
const ledMask = (step: number, height: number): string =>
  `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='${step}' height='${height}'%3E%3Crect width='${step - 1}' height='${height}' rx='${Math.min(2, (step - 1) / 2)}'/%3E%3C/svg%3E")`;
/** The marks under the panel's meter, in dBFS. */
const SCALE_MARKS = [-30, -20, -12, -6, 0];

/**
 * The master level lying down, as two rows of LEDs, L over R (the owner, 2026-12-04: "sleek, solid, reliable, handmade";
 * his reference a DJ app's LED meters). Each LED is a small rounded lamp, visible unlit in its own colour, lit whole or
 * not at all; the held peak is one LED that stays lit for 1 s. In the top bar: 188 × 14 px (200 until 2026-12-11), 4 px LEDs, then the «LIM»
 * lamp and «εκτός master» while the single deck plays outside the bus. In the «Ένταση ακρόασης» panel: larger LEDs and
 * a dB scale under them (`scale`). `peak` writes the held peak as text.
 */
export function MasterMeterBar({ live, row = 6, segment = 4, className, lamp = true, outside = false, peak, scale = false }: {
  live: boolean;
  /** Each row's height in px. */
  row?: number;
  /** One LED's step in px: the lamp is segment − 1 px wide, then a 1 px gap. */
  segment?: number;
  /** Sets the width; the rows take the largest whole number of LEDs that fits. */
  className?: string;
  /** The «LIM» lamp after the rows. */
  lamp?: boolean;
  outside?: boolean;
  /** Receives «κορυφή −2.4 dB». */
  peak?: RefObject<HTMLSpanElement | null>;
  /** The dB marks under the rows. */
  scale?: boolean;
}) {
  const refs = useMeterRefs(outside);
  refs.peak = peak;
  refs.period.current = segment;
  useMeterLoop(live, refs);
  const mask = ledMask(segment, row);
  // A whole number of LEDs: the last one is never cut by the box.
  const whole = `round(down, 100%, ${segment}px)`;
  return (
    <div ref={refs.root} className="group flex min-w-0 items-center gap-[8px]">
      <div role="img" aria-label="Στάθμη master" data-master-meter className={cn("flex shrink-0 flex-col gap-[2px]", className)}>
        {[0, 1].map(i => (
          <div key={i} data-meter-row className="relative"
            style={{ height: row, width: whole, WebkitMaskImage: mask, maskImage: mask, WebkitMaskSize: `${segment}px ${row}px`, maskSize: `${segment}px ${row}px`, WebkitMaskRepeat: "repeat-x", maskRepeat: "repeat-x" }}>
            {/* Unlit: every LED in its own colour, dim. */}
            <div aria-hidden className="absolute inset-0 opacity-[0.17] light:opacity-[0.26]" style={{ background: LED_COLOURS }} />
            <div ref={el => { refs.fills.current[i] = el; }} className="absolute inset-0 will-change-transform" style={{ background: `${LED_SHEEN}, ${LED_COLOURS}`, clipPath: "inset(0 100% 0 0)" }} />
            <div ref={el => { refs.holds.current[i] = el; }} aria-hidden className="absolute inset-0 will-change-transform" style={{ background: `${LED_SHEEN}, ${LED_COLOURS}`, clipPath: "inset(0 100% 0 0)" }} />
          </div>
        ))}
        {scale && (
          <div aria-hidden data-meter-scale className="relative mt-[3px] h-3 font-mono text-legend leading-3 text-cm-faint tabular-nums" style={{ width: whole }}>
            {SCALE_MARKS.map(db => (
              <span key={db} className="absolute top-0 whitespace-nowrap" style={{ left: `${ledShare(db) * 100}%`, transform: "translateX(-50%)" }}>
                {db === 0 ? "0 dB" : `−${-db}`}
              </span>
            ))}
          </div>
        )}
      </div>
      {lamp && (
        <span ref={refs.lim} aria-hidden className={LIM_LAMP}>
          LIM
        </span>
      )}
      {lamp && <span className="hidden whitespace-nowrap text-[12.5px] font-medium text-cm-faint group-data-[outside]:inline">εκτός master</span>}
    </div>
  );
}
