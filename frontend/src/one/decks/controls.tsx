/**
 * What the hands of both decks and the mixer are made of: a hardware button, a fader whose cap stands on a whole pixel, today's list
 * of effects as a word, and where the focus goes after the mouse.
 */
import { useRef, useSyncExternalStore, type ComponentProps, type CSSProperties, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import { FxRackPicker } from "../../components/FxRackPicker";
import { UNAVAILABLE } from "../../components/FxRackRow";
import { Slider } from "../../components/ui/slider";
import { Tip } from "../../components/ui/tooltip";
import { cn } from "../../lib/cn";
import { deckBeatsIndex, deckSlider, getFxRack, subscribe, type FxRackDeck } from "../../lib/fxRack";
import { beatsLabel, beatsValue, presetById } from "../../lib/fxRack/presets";
import { sliderText } from "../../lib/fxRack/slider";
import { getMixer, subscribeMixer, type MixerState } from "../../lib/mixer";
import type { DeckId } from "../../lib/player";
import { effectiveBpm } from "../../lib/tempo";
import type { Track } from "../../lib/types";
import { Fit } from "../blocks/word";
import { activePane } from "../keys";
import type { Box } from "../layout";
import { place } from "./cells";
import { LONE_WHY, useLone } from "./playback";
import "./hands.css";

/** One value of the mixer, or of a deck's effect: whoever reads it renders for nothing else. `pick` returns a primitive. */
export function useMix<T>(pick: (mixer: MixerState) => T): T {
  const read = () => pick(getMixer());
  return useSyncExternalStore(subscribeMixer, read, read);
}
export function useFx<T>(deck: DeckId, pick: (fx: FxRackDeck) => T): T {
  const read = () => pick(getFxRack().decks[deck]);
  return useSyncExternalStore(subscribe, read, read);
}

/** `text` stands in the middle, on a whole pixel. `why`: the button is off, and this is the reason. */
export function Hard({ box, text, tip, why, className, children, ...button }: {
  box: Box; text?: string; tip: ReactNode; why?: string | null;
} & Omit<ComponentProps<"button">, "disabled" | "title">) {
  return (
    <Tip text={tip} off={!!why}>
      <button type="button" {...button} disabled={!!why} title={why ?? undefined} className={cn("one-hard absolute", className)} style={{ ...place(box), lineHeight: `${box.h - 2}px` }}>
        {text ? <Fit text={text} /> : children}
      </button>
    </Tip>
  );
}

/**
 * Today's slider, `way` pixels long. Its cap or its fill stands `--at` pixels along it: a share of the width would be a fraction. A cap
 * goes with the pointer from where it was grabbed. Today's puts its middle under the pointer at the first move, and on a way as short
 * as the pitch's that is up to 2 % of the tempo.
 */
export function Fader({ way, cap = 0, own, value, min = 0, max = 1, step = 0.01, orientation, why, title, onChange, className, ...slider }: {
  way: number; cap?: number; value: number; why?: string | null; onChange(value: number): void;
  /** Its arrows are finer than the mouse: it keeps the focus. */
  own?: boolean;
} & Omit<ComponentProps<typeof Slider>, "value" | "onChange" | "disabled">) {
  const room = way - cap, share = (value - min) / (max - min);
  /** How far from the cap's middle the pointer holds it, as a share of `room`; null: a key moves it. */
  const grab = useRef<number | null>(null);
  /** From the pointer's share of the whole way to that of the cap's middle. */
  const middle = (at: number) => (at * way - cap / 2) / room;
  const down = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const at = orientation === "vertical" ? (box.bottom - event.clientY) / box.height : (event.clientX - box.left) / box.width;
    grab.current = (event.target as Element).closest('[role="slider"]') ? middle(at) - share : 0;
  };
  const change = (next: number) => {
    if (grab.current === null) return onChange(next);
    const at = Math.max(0, Math.min(1, middle((next - min) / (max - min)) - grab.current));
    onChange(Number((min + Math.round(at * (max - min) / step) * step).toFixed(4)));
  };
  return (
    <Slider {...slider} orientation={orientation} min={min} max={max} step={step} value={[value]} disabled={!!why} title={why ?? title} onValueChange={([next]) => change(next)}
      onPointerDownCapture={down} onPointerUp={own ? undefined : letGo} onKeyDownCapture={() => { grab.current = null; }}
      className={cn("size-full min-h-0! cursor-pointer data-[disabled]:cursor-default data-[disabled]:opacity-40", className)}
      style={{ "--at": `${Math.round(share * room)}px` } as CSSProperties} />
  );
}

/** A fader that is a filled box with its words on it. */
export function Fill({ box, on, text, ...fader }: { box: Box; on?: boolean; text: string } & Omit<ComponentProps<typeof Fader>, "way" | "cap">) {
  return (
    <div className="one-fill absolute" data-on={on || undefined} style={{ ...place(box), lineHeight: `${box.h - 2}px` }}>
      <Fader {...fader} className="one-fader" way={box.w - 2} />
      <span className={cn("pointer-events-none absolute top-0 left-0 truncate font-mono", fader.why && "opacity-40")}>{text}</span>
    </div>
  );
}

// ---- The focus -----------------------------------------------------------------------------------------------------------

/** A knob or a fader that the mouse moved gives the focus back: on it J, K, the ratings, I, O, C and the arrows would rest. */
export const letGo = (): void => activePane()?.focus({ preventScroll: true });

/**
 * A button that is held takes no focus from the mouse, or Space would be its own from then on. It hears both events of a press: the
 * pointer's on the way down, before the hold begins, because a button that has the focus from a key lets go as it loses it; and the
 * mouse's, which would bring the focus back.
 */
export function passFocus(event: MouseEvent): void {
  if (!(event.target as Element).closest("[data-hold-key]")) return;
  if (event.type === "mousedown") event.preventDefault();
  activePane()?.focus({ preventScroll: true });
}

/** As something that was opened with the mouse goes: the pane has the keys again, and not the `opener`. Whatever he pressed meanwhile
 *  keeps them. */
export function toPane(event: Event, opener: Element | null): void {
  event.preventDefault();
  const { activeElement } = document;
  if (!activeElement || activeElement.matches("body, [data-one-main]") || opener?.contains(activeElement)) activePane()?.focus({ preventScroll: true });
}

// ---- The effect ----------------------------------------------------------------------------------------------------------

/** Why a deck's whole effect is off; null: it works. */
export function useFxOff(deck: DeckId): string | null {
  const read = () => getFxRack().available;
  const available = useSyncExternalStore(subscribe, read, read);
  return useLone(deck) ? LONE_WHY : available ? null : UNAVAILABLE;
}

/** What stands in the place of beats: the length, an effect's own slider, or nothing. */
export function beatsText(fx: FxRackDeck): string {
  const preset = presetById(fx.preset), length = preset && beatsValue(preset, deckBeatsIndex(fx));
  return preset?.slider?.place === "stepper" ? sliderText(preset.slider, deckSlider(fx)).short : length == null ? "—" : beatsLabel(length);
}

/** Today's list, search and favourites included, behind the effect's name. */
export function EffectList({ deck, track, box, mirrored, className }: { deck: DeckId; track: Track; box: Box; mirrored: boolean; className?: string }) {
  const why = useFxOff(deck), preset = useFx(deck, fx => fx.preset);
  const word = useRef<HTMLDivElement>(null), byKey = useRef(false);
  // The list is no part of this box, but its events come by here too.
  const opened = (event: PointerEvent | KeyboardEvent) => { if (word.current?.contains(event.target as Node)) byKey.current = event.type === "keydown"; };
  return (
    <div ref={word} className={cn("one-fx absolute flex", className)} style={place(box)} title={why ?? undefined} onPointerDownCapture={opened} onKeyDownCapture={opened}>
      <FxRackPicker deck={deck} mirrored={mirrored} presetId={preset} noBpm={effectiveBpm(track) == null} disabled={!!why}
        onClosed={event => { if (!byKey.current) toPane(event, word.current); }} />
    </div>
  );
}
