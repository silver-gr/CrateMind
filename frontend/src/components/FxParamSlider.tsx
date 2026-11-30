import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { KNOB_LABEL, KNOB_PILL, WHEEL_GAP_MS, WHEEL_PX, knobWheelPx } from "./ui/Knob";
import { Tip } from "./ui/tooltip";
import { setSlider } from "../lib/fxRack";
import { SLIDER_CAP_PX, SLIDER_FINE, SLIDER_STEP, sliderAt, sliderDragX, sliderKeyOffset, sliderLabel, sliderPressX, sliderRestX, sliderStep, sliderText, sliderX } from "../lib/fxRack/slider";
import { watchKnobFlash } from "../lib/knobFlash";
import type { FxSlider } from "../lib/fxRack/types";
import type { DeckId } from "../lib/player";

const BACK = "Διπλό κλικ: πίσω στο σημάδι.";
/** A track position (0..1) as a CSS left: the cap's centre runs from half a cap in to half a cap in. */
const at = (x: number) => `calc(${SLIDER_CAP_PX / 2}px + ${x} * (100% - ${SLIDER_CAP_PX}px))`;

/**
 * An effect's slider in the deck's FX row: continuous, left to right on both decks, with one mark where the effect sounds as
 * it always did (offset 0). The fill runs from the mark to the cap, so there is none at the mark. It writes only the fxRack
 * store (`setSlider`); the look is the deck faders' (`.cm-fader`), the name and the value pill are the Knob's. The pill shows
 * while hovered, dragged or focused, and with a `controlId` for a second after each BEATS click of the controller. A
 * right-click or Control-click does nothing here, so it opens the deck menu. Nothing animates or runs per frame.
 */
export function FxParamSlider({ deck, slider, s, controlId }: { deck: DeckId; slider: FxSlider; s: number; controlId?: string }) {
  const root = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x0: number; px0: number; width: number } | null>(null);
  const [hover, setHover] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [focused, setFocused] = useState(false);
  const [moved, setMoved] = useState(false);
  useEffect(() => (controlId ? watchKnobFlash(controlId, setMoved) : undefined), [controlId]);
  const latest = useRef({ s, slider });
  latest.current = { s, slider };
  // A native listener, as the Knob's: React's wheel listener is passive, and the page must not scroll under the slider.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const gesture = { at: -Infinity, travel: 0 };
    const onWheel = (e: WheelEvent) => {
      const px = knobWheelPx(e);
      if (!px) return; // a sideways swipe is the page's
      e.preventDefault();
      const fresh = e.timeStamp - gesture.at > WHEEL_GAP_MS;
      gesture.at = e.timeStamp;
      if (!fresh) {
        gesture.travel += px;
        if (Math.abs(gesture.travel) < WHEEL_PX) return;
        gesture.travel -= Math.sign(gesture.travel) * WHEEL_PX;
      } else gesture.travel = 0;
      const { s: now, slider: sp } = latest.current;
      setSlider(deck, sliderStep(sp, now, px < 0 ? 1 : -1, e.shiftKey ? SLIDER_FINE : SLIDER_STEP));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [deck]);
  const x = sliderX(slider, s), rx = sliderRestX(slider);
  const text = sliderText(slider, s);
  const pill = hover || dragging || focused || moved;
  const end = () => { drag.current = null; setDragging(false); };
  return (
    <Tip off={dragging} text={`${slider.line} ${BACK}`}>
      {/* The hover covers the track and its name together. */}
      <div ref={root} className="flex w-full min-w-0 flex-col items-center" onPointerEnter={() => setHover(true)} onPointerLeave={() => setHover(false)}>
        <div role="slider" tabIndex={0} data-orientation="horizontal" aria-label={`${slider.name}, Deck ${deck}`} aria-valuemin={0} aria-valuemax={100}
          aria-valuenow={Math.round(x * 100)} aria-valuetext={text.full} aria-orientation="horizontal"
          // The parts take no pointer: the fill comes and goes under it, and a pointer over a removed element never reports its leave.
          className="cm-fader relative h-9 w-full cursor-pointer touch-none rounded-md outline-none select-none focus-visible:ring-2 focus-visible:ring-cm-cyan [&>span]:pointer-events-none"
          onFocus={e => setFocused(e.currentTarget.matches(":focus-visible"))} onBlur={() => setFocused(false)}
          onPointerDown={e => {
            if (e.button !== 0 || e.ctrlKey) return; // a right-click or Control-click is the deck menu's
            const rect = e.currentTarget.getBoundingClientRect();
            const x0 = sliderPressX(e.clientX, rect.left, rect.width, x);
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = { x0, px0: e.clientX, width: rect.width };
            setDragging(true);
            if (x0 !== x) setSlider(deck, sliderAt(slider, x0));
          }}
          onPointerMove={e => { const d = drag.current; if (d) setSlider(deck, sliderAt(slider, sliderDragX(d.x0, e.clientX - d.px0, d.width))); }}
          onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
          onDoubleClick={() => setSlider(deck, 0)}
          onKeyDown={e => { const next = sliderKeyOffset(slider, s, e.key); if (next !== null) { e.preventDefault(); setSlider(deck, next); } }}>
          <span data-slot="slider-track" className="absolute inset-x-1.5 top-1/2 -translate-y-1/2 rounded-full" />
          {s !== 0 && <span data-slot="slider-range" className="absolute top-1/2 h-1 -translate-y-1/2 rounded-full"
            style={{ left: at(Math.min(x, rx)), width: `calc(${Math.abs(x - rx)} * (100% - ${SLIDER_CAP_PX}px))` }} />}
          {/* The mark: where the effect sounds as it always did. */}
          <span data-slider-mark className="absolute top-1/2 h-3 w-px -translate-x-1/2 -translate-y-1/2 bg-cm-faint" style={{ left: at(rx) }} />
          <span data-slot="slider-thumb" className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2" style={{ left: at(x) }} />
        </div>
        <span aria-hidden className={cn(KNOB_LABEL, "whitespace-nowrap")}>
          <span className={pill ? "invisible" : undefined}>{sliderLabel(slider.name)}</span>
          {pill && <span className={KNOB_PILL}>{text.short}</span>}
        </span>
      </div>
    </Tip>
  );
}
