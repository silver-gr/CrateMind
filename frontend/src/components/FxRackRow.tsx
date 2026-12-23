import { useEffect, useRef, useSyncExternalStore } from "react";
import { ChevronLeft, ChevronRight } from "../lib/icons";
import { Knob } from "./ui/Knob";
import { FxRackPicker } from "./FxRackPicker";
import { FxParamSlider } from "./FxParamSlider";
import { cn } from "@/lib/cn";
import { deckBeatsIndex, deckSlider, engage, getFxRack, latchHeld, release, saveFxRackNow, setAmount, setBeats, stepBeats, subscribe, useFxRackDeck } from "../lib/fxRack";
import { KNOB_ID } from "../lib/knobFlash";
import { beatsLabel, beatsNote, beatsValue, needsBpm, presetById } from "../lib/fxRack/presets";
import { effectiveBpm } from "../lib/tempo";
import type { DeckId } from "../lib/player";
import type { Track } from "../lib/types";
import { Tip } from "./ui/tooltip";

/** A press shorter than this latches the effect; a longer one was a hold and releases on let-go. */
const LATCH_MS = 250;
export const FX_TITLE = "Κλικ: μένει ανοιχτό · Κράτημα: μόνο όσο το κρατάς";
export const UNAVAILABLE = "Τα εφέ δεν είναι διαθέσιμα.";
export const NEEDS_BPM = "Χρειάζεται BPM";
const shell = "rounded-lg border border-cm-line/30 bg-cm-contrast/8";
const stepClass = "flex h-full w-5 items-center justify-center text-cm-muted outline-none select-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-cm-cyan disabled:opacity-35 enabled:hover:text-cm-text enabled:active:bg-cm-contrast/12 motion-safe:transition-colors motion-safe:duration-150";

/**
 * FX button: a press holds the effect; let go within 250 ms and it stays on (latch), later and it ends. A press while
 * latched turns it off (its let-go does nothing). Space/Enter do the same; blur, cancel or unmount end only a hold this
 * button started. A click with no pointer or key behind it (assistive tech) toggles a latch.
 */
export function FxButton({ deck, on, held, releasing, disabled, title, className }: { deck: DeckId; on: boolean; held: boolean; releasing: boolean; disabled: boolean; title: string; className?: string }) {
  const press = useRef<number | "release" | null>(null);
  const down = () => {
    if (press.current !== null) return;
    const d = getFxRack().decks[deck];
    if (d.on && !d.held) { press.current = "release"; release(deck); }
    else { press.current = performance.now(); engage(deck, "hold"); }
  };
  const up = () => {
    const started = press.current;
    press.current = null;
    if (typeof started !== "number") return;
    if (performance.now() - started < LATCH_MS) latchHeld(deck);
    else release(deck);
  };
  const cancel = () => {
    const started = press.current;
    press.current = null;
    if (typeof started === "number" && getFxRack().decks[deck].held) release(deck);
  };
  const cancelRef = useRef(cancel);
  cancelRef.current = cancel;
  useEffect(() => {
    const onBlur = () => cancelRef.current();
    window.addEventListener("blur", onBlur);
    return () => { window.removeEventListener("blur", onBlur); cancelRef.current(); };
  }, []);
  useEffect(() => { if (disabled) cancelRef.current(); }, [disabled]);
  const hold = (code: string) => code === "Space" || code === "Enter";
  return (
    // Off, the reason stays a native title: a disabled button gets no pointer events for the bubble.
    <Tip text={title}>
    <button type="button" data-hold-key disabled={disabled} aria-pressed={on} aria-label={`Εφέ, Deck ${deck}`} title={disabled ? title : undefined}
      onPointerDown={e => { if (e.button !== 0) return; e.currentTarget.setPointerCapture(e.pointerId); down(); }}
      onPointerUp={up} onPointerCancel={cancel} onLostPointerCapture={cancel} onBlur={cancel}
      onKeyDown={e => { if (hold(e.code)) { e.preventDefault(); if (!e.repeat) down(); } }}
      onKeyUp={e => { if (hold(e.code)) { e.preventDefault(); up(); } }}
      onClick={e => { if (e.detail === 0 && press.current === null) { if (getFxRack().decks[deck].on) release(deck); else engage(deck, "latch"); } }}
      className={cn("flex h-8 shrink-0 touch-none items-center rounded-lg border px-2.5 font-mono text-2xs font-semibold tracking-[0.06em] outline-none select-none @max-[215px]/deckinfo:px-2 focus-visible:ring-2 focus-visible:ring-cm-cyan disabled:opacity-40 ease-out motion-safe:transition-[color,background-color,border-color,box-shadow,scale] motion-safe:duration-150 motion-safe:enabled:active:scale-[0.96]",
        on ? "border-[color-mix(in_oklch,var(--deck)_60%,transparent)] bg-[color-mix(in_oklch,var(--deck)_24%,transparent)] text-[var(--deck)]"
          : "border-cm-line/30 bg-cm-contrast/8 text-cm-text/85 enabled:hover:border-cm-line/50 enabled:hover:text-cm-text",
        on && held && "ring-1 ring-[var(--deck)]",
        on && releasing && "border-dashed", className)}>
      FX
    </button>
    </Tip>
  );
}

/** BEATS: ‹ value › on a roomy deck, one button that cycles through the choices on a narrow one. */
function BeatsStepper({ deck, presetId, index }: { deck: DeckId; presetId: string; index: number }) {
  const p = presetById(presetId);
  const value = p ? beatsValue(p, index) : null;
  const count = p?.beats?.options.length ?? 0;
  const label = value === null ? "—" : beatsLabel(value);
  const name = value === null ? "Αυτό το εφέ δεν έχει beats" : `Beats εφέ: ${label} (${beatsNote(value)})`;
  return (
    <>
      <Tip text={name}>
      <div role="group" aria-label={name} className={cn("flex h-8 shrink-0 items-stretch overflow-hidden @max-[230px]/deckinfo:hidden", shell)}>
        <button type="button" aria-label="Λιγότερα beats" disabled={value === null || index <= 0} onClick={() => stepBeats(deck, -1)} className={stepClass}>
          <ChevronLeft aria-hidden className="size-3.5" />
        </button>
        <span aria-hidden className={cn("flex min-w-8 items-center justify-center px-0.5 font-mono text-2xs font-semibold tabular-nums", value === null ? "text-cm-faint" : "text-cm-text")}>{label}</span>
        <button type="button" aria-label="Περισσότερα beats" disabled={value === null || index >= count - 1} onClick={() => stepBeats(deck, 1)} className={stepClass}>
          <ChevronRight aria-hidden className="size-3.5" />
        </button>
      </div>
      </Tip>
      <Tip text={name}>
      <button type="button" aria-label={name} title={value === null ? name : undefined} disabled={value === null} onClick={() => setBeats(deck, (index + 1) % count)}
        className={cn("hidden h-8 min-w-8 shrink-0 items-center justify-center px-1 font-mono text-2xs font-semibold tabular-nums text-cm-text outline-none select-none @max-[230px]/deckinfo:flex focus-visible:ring-2 focus-visible:ring-cm-cyan disabled:text-cm-faint enabled:active:bg-cm-contrast/12 motion-safe:transition-colors motion-safe:duration-150", shell)}>
        {label}
      </button>
      </Tip>
    </>
  );
}

/**
 * One deck's FX line in the deck's stack over the pads (under the time row, on a deck narrow enough to have one). While the stack is at least 300 px wide
 * (`ONE_LINE`; it is 380 px on every deck that has its full width) it is ONE 48 px line: the preset picker takes the free
 * width at the deck's outer side, then the FX button, BEATS and the WET knob stand together at the cover's side (the second
 * row's box is `display: contents` there, so its parts are the line's own items). Narrower, it is the two lines it was in the
 * info column: the picker on a line of its own, then the controls. An effect without a length shows its slider in BEATS'
 * place (up to 132 px, shrinking with the line; Reverse has none and keeps «—»); an effect that has both keeps BEATS and
 * shows its slider between BEATS and WET (78 px), so such an effect takes one line only from a 372 px stack (`ONE_LINE_WIDE`;
 * the picker keeps 124 px there) and two lines under it, where the slider shows from 184 px (it has no controller knob, so it
 * is never hidden for the sake of one line); under 184 px the row says nothing in its place. The line is 48 px high: the 36 px WET knob
 * with its name under it, and the slider's 36 px track with its name on the same line. A hairline over it, fading at both
 * ends, sets the effect controls apart from the transport above, while the time row stands there (`NO_RULE`). Reads and
 * writes only the fxRack store. States are static
 * colour changes, so the rows never move or resize.
 */
/** The stack's width from which the FX controls share the picker's line. */
const ONE_LINE = {
  group: "@min-[300px]/deckinfo:h-12 @min-[300px]/deckinfo:flex-row @min-[300px]/deckinfo:items-center @min-[300px]/deckinfo:gap-1.5",
  mirrored: "@min-[300px]/deckinfo:flex-row-reverse",
  picker: "@min-[300px]/deckinfo:min-w-[96px] @min-[300px]/deckinfo:flex-1",
  controls: "@min-[300px]/deckinfo:contents",
  spare: "@min-[300px]/deckinfo:hidden",
};
/** The same for an effect with a slider beside BEATS: one line only where that slider fits on it too. */
const ONE_LINE_WIDE: typeof ONE_LINE = {
  group: "@min-[372px]/deckinfo:h-12 @min-[372px]/deckinfo:flex-row @min-[372px]/deckinfo:items-center @min-[372px]/deckinfo:gap-1.5",
  mirrored: "@min-[372px]/deckinfo:flex-row-reverse",
  picker: "@min-[372px]/deckinfo:min-w-[96px] @min-[372px]/deckinfo:flex-1",
  controls: "@min-[372px]/deckinfo:contents",
  spare: "@min-[372px]/deckinfo:hidden",
};
/** On a deck wide enough for the transport to ride on the cover (DeckHeader's `RIDES`, a 580 px deck) no time row stands
 *  over the line, so the hairline that set the two apart goes. */
const NO_RULE = "@min-[580px]/player:before:hidden";
/** The slider beside BEATS, on two lines: hidden under a 184 px stack. */
const BESIDE = "@max-[184px]/deckinfo:hidden";

export function FxRackRow({ deck, mirrored, track, display = false }: { deck: DeckId; mirrored: boolean; track: Track; display?: boolean }) {
  const d = useFxRackDeck(deck);
  const available = useSyncExternalStore(subscribe, () => getFxRack().available, () => getFxRack().available);
  const preset = presetById(d.preset);
  const noBpm = effectiveBpm(track) == null;
  const blocked = !!preset && noBpm && needsBpm(preset);
  const slider = preset?.slider;
  const line = slider?.place === "beside" ? ONE_LINE_WIDE : ONE_LINE;
  // `key`: another effect is another slider, so a drag never carries over. Saved at once on let-go, as WET.
  const sliderBox = slider && (
    <div inert={!available} onPointerUp={saveFxRackNow} onKeyUp={saveFxRackNow}
      className={cn("min-w-0", slider.place === "stepper" ? "flex-[0_1_132px]" : cn("flex-[0_1_78px]", BESIDE), !available && "opacity-40")}>
      <FxParamSlider key={d.preset} deck={deck} slider={slider} s={deckSlider(d)} controlId={slider.place === "stepper" ? KNOB_ID.fxSlider(deck) : undefined} />
    </div>
  );
  const title = !available ? UNAVAILABLE : blocked && !d.on ? NEEDS_BPM : d.releasing ? "Σβήνει στην επόμενη φράση" : FX_TITLE;
  return (
    <div role="group" aria-label={`Εφέ Deck ${deck}`}
      className={cn("relative flex min-w-0 shrink-0 flex-col gap-2", display ? mirrored && "pr-3" : cn("before:pointer-events-none before:absolute before:inset-x-3 before:-top-1 before:h-px before:bg-linear-to-r before:from-transparent before:via-cm-contrast/16 before:to-transparent", NO_RULE), line.group, mirrored && line.mirrored)}>
      <div className={cn("flex h-8 min-w-0 items-center", line.picker)}>
        <FxRackPicker deck={deck} mirrored={mirrored} presetId={d.preset} noBpm={noBpm} disabled={!available} />
      </div>
      <div className={cn("flex h-12 min-w-0 items-center gap-1.5", mirrored && "flex-row-reverse", line.controls)}>
        {/* On two lines the spare width sits at the deck's outer side, so FX, BEATS (or the slider) and WET stand together beside the cover. */}
        <span aria-hidden className={cn("min-w-0 flex-1", line.spare)} />
        <span className="relative shrink-0">
          {/* Pressable while on even without a BPM, so a running effect can always be turned off. */}
          <FxButton deck={deck} on={d.on} held={d.held} releasing={d.releasing} disabled={!available || (blocked && !d.on)} title={title} />
          {d.tail && <span role="img" aria-label="Ακούγεται ακόμα η ουρά του εφέ" title="Ακούγεται ακόμα η ουρά του εφέ"
            className={cn("pointer-events-none absolute -top-[3px] size-1.5 rounded-full bg-[var(--deck)]", mirrored ? "-left-[3px]" : "-right-[3px]")} />}
        </span>
        {slider?.place === "stepper" ? sliderBox : <BeatsStepper deck={deck} presetId={d.preset} index={deckBeatsIndex(d)} />}
        {slider?.place === "beside" && sliderBox}
        {/* Saved at once when the knob is let go (pointer or key); otherwise the store saves after 500 ms idle. */}
        <div inert={!available} onPointerUp={saveFxRackNow} onKeyUp={saveFxRackNow} className={cn("shrink-0 [--cm-knob:36px]", !available && "opacity-40")}>
          <Knob unipolar label="WET" controlId={KNOB_ID.fxWet(deck)} ariaLabel={`Ποσότητα εφέ, Deck ${deck}`} value={d.amount * 2 - 1}
            valueText={v => `${Math.round((v + 1) * 50)}%`} onChange={v => setAmount(deck, (v + 1) / 2)} />
        </div>
      </div>
    </div>
  );
}
