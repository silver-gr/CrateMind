/**
 * A deck's level in today's LEDs (components/ui/VuMeter.tsx), drawn on a canvas: there every step cuts a clip anew, which for two
 * columns of this height was a third of the page's work while both decks play. Here a step costs next to nothing. The canvas has a
 * layer of its own: WebKit paints one this small into the page, and with it every number of the decks, at each step.
 */
import { useEffect, useRef } from "react";
import { meterClock, VU_STEP, vuLit } from "../../components/ui/VuMeter";
import { deckLevelNow } from "../../lib/deckTelemetry";
import type { DeckId } from "../../lib/player";
import { useTheme } from "../../lib/theme";
import type { Box } from "../layout";
import { place } from "./cells";

/** The highest LED reached stays this long, then falls by one every so often (ms). */
const HOLD_MS = 1000, FALL_MS = 60;
const COLOURS = ["--color-emerald-500", "--color-cm-amber", "--color-rose-500"];

export function OneMeter({ deck, box }: { deck: DeckId; box: Box }) {
  const canvas = useRef<HTMLCanvasElement>(null), [theme] = useTheme();
  const { w } = box, count = Math.floor(box.h / VU_STEP), h = count * VU_STEP;
  useEffect(() => {
    const own = canvas.current!, ctx = own.getContext("2d"), all = document.createElement("canvas"), lamps = all.getContext("2d");
    if (!ctx || !lamps) return;
    const px = window.devicePixelRatio || 1, style = getComputedStyle(own), dim = theme === "light" ? 0.26 : 0.17;
    own.width = all.width = w * px; own.height = all.height = h * px;
    // Every LED once, lit, in its own colour.
    const colours = lamps.createLinearGradient(0, h * px, 0, 0);
    COLOURS.forEach((name, i) => colours.addColorStop(i / 2, style.getPropertyValue(name).trim()));
    lamps.fillStyle = colours;
    lamps.beginPath();
    for (let i = 0; i < count; i++) lamps.roundRect(0, (i * VU_STEP + 1) * px, w * px, (VU_STEP - 1) * px, 1.5 * px);
    lamps.fill();
    const show = (from: number, leds: number) => { const y = (count - from - leds) * VU_STEP * px, tall = leds * VU_STEP * px; if (leds > 0) ctx.drawImage(all, 0, y, own.width, tall, 0, y, own.width, tall); };
    const draw = (lit: number, held: number) => {
      ctx.clearRect(0, 0, own.width, own.height);
      ctx.globalAlpha = dim; show(0, count);
      ctx.globalAlpha = 1; show(0, lit);
      if (held > lit) show(held - 1, 1);
    };
    // At once: a window behind another gets no frame.
    draw(0, 0);
    let held = 0, until = 0, shown = "0 0", skip = false;
    const { stop } = meterClock(now => {
      // Every other frame: nobody sees lamps change faster.
      if ((skip = !skip)) return true;
      const lit = vuLit(deckLevelNow(deck), count);
      if (lit >= held) { held = lit; until = now + HOLD_MS; }
      else if (now >= until) { held = Math.max(lit, held - 1); until = now + FALL_MS; }
      if (`${lit} ${held}` !== shown) { shown = `${lit} ${held}`; draw(lit, held); }
      return held > 0;
    });
    return stop;
  }, [deck, w, h, count, theme]);
  return <canvas ref={canvas} role="img" aria-label={`VU Deck ${deck}`} className="absolute will-change-transform" style={place({ ...box, y: box.y + box.h - h, h })} />;
}
