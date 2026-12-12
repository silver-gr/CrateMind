/** React Bits / David Haz. Adapted from 8252a56864a29d98e990b88e7c45bb0ddb81a124 (retrieved 2026-11-30).
 * https://github.com/DavidHDev/react-bits/blob/8252a56864a29d98e990b88e7c45bb0ddb81a124/src/ts-tailwind/Micro/HoldButton/HoldButton.tsx
 * License: MIT + Commons Clause; see src/components/backgrounds/REACT_BITS_LICENSE.txt (public/licenses/react-bits.txt).
 * CrateMind: built on our buttonVariants; the fill is one CSS transition and one timer (no frame loop, wave, glow or
 * done label); Greek hint in our tooltip; a screen reader's click arms it and a second one confirms; a right-click
 * never starts a hold; `data-hold-key` keeps the deck's Space and Enter shortcuts off it. The gesture rules (tap, 10 px drift, cancel on blur or a hidden tab, key hold) are upstream's.
 *
 * Never use it for an action that must run inside the user's gesture (a deck load, the audio unlock): it confirms
 * from a timer, outside the press. It renders two sr-only spans after the button, so the button is not the last
 * child of its row: check a row that styles its last child (or uses space-x) before putting one in it.
 */
import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode, type Ref } from "react";
import { cn } from "@/lib/cn";
import { Loader2 } from "@/lib/icons";
import { buttonVariants } from "./button";
import { TipWithKey } from "./KeyboardHint";
import { OwnTooltips, Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";

/** A press shorter than this is a tap: nothing is confirmed and the hint shows. */
export const HOLD_TAP_MS = 250;
/** How far outside the button the pointer may drift before the hold is dropped. */
export const HOLD_DRIFT_PX = 10;
/** How long a screen reader's first click stays armed (the mix start's second press uses the same 5 s). */
export const HOLD_ARM_MS = 5000;
/** A timer may fire a little early; a hold this close to its full length counts. */
const TIMER_SLACK_MS = 50;
/** A click this soon after a press or key hold we handled is that gesture's own click, not a screen reader's. */
const OWN_CLICK_MS = 100;
const HINT_SHOWN_MS = 1500;
const DONE_SHOWN_MS = 600;

export type HoldPhase = "idle" | "holding" | "done" | "armed";
export type HoldInput = "pointer" | "key";
export interface HoldState {
  phase: HoldPhase;
  /** When the phase began (ms, the clock `now` is read from). */
  since: number;
  input: HoldInput | null;
}
export type HoldEvent =
  | { type: "press"; input: HoldInput }
  | { type: "release" }
  | { type: "drift" }
  | { type: "escape" }
  | { type: "blur" }
  | { type: "timer" }
  | { type: "assistClick" }
  | { type: "armTimeout" }
  | { type: "reset" };
/** What the component must do after a step: run the action, show the hint, or read the armed text. */
export type HoldEffect = "confirm" | "tap" | "announce" | null;

export const HOLD_IDLE: HoldState = { phase: "idle", since: 0, input: null };
const idle = (now: number): HoldState => ({ phase: "idle", since: now, input: null });
const keep = (state: HoldState) => ({ state, effect: null as HoldEffect });

/** The button's whole behaviour as one pure step: idle → holding → done, or idle → armed → done for a plain click. */
export function holdStep(state: HoldState, event: HoldEvent, now: number, holdMs = 1000): { state: HoldState; effect: HoldEffect } {
  const held = now - state.since;
  switch (event.type) {
    case "press":
      if (state.phase !== "idle" && state.phase !== "armed") return keep(state);
      return { state: { phase: "holding", since: now, input: event.input }, effect: null };
    case "release":
      if (state.phase !== "holding") return keep(state);
      if (held >= holdMs) return { state: { phase: "done", since: now, input: state.input }, effect: "confirm" };
      return { state: idle(now), effect: held < HOLD_TAP_MS ? "tap" : null };
    case "drift":
    case "blur":
      return state.phase === "holding" ? keep(idle(now)) : keep(state);
    case "escape":
      return state.phase === "holding" || state.phase === "armed" ? keep(idle(now)) : keep(state);
    case "timer":
      if (state.phase !== "holding" || held < holdMs - TIMER_SLACK_MS) return keep(state);
      return { state: { phase: "done", since: now, input: state.input }, effect: "confirm" };
    case "assistClick":
      if (state.phase === "armed" && held <= HOLD_ARM_MS) return { state: { phase: "done", since: now, input: null }, effect: "confirm" };
      if (state.phase === "idle" || state.phase === "armed") return { state: { phase: "armed", since: now, input: null }, effect: "announce" };
      return keep(state);
    case "armTimeout":
      return state.phase === "armed" && held >= HOLD_ARM_MS ? keep(idle(now)) : keep(state);
    case "reset":
      return state.phase === "done" ? keep(idle(now)) : keep(state);
  }
}

/** Whether a pointer press may start a hold: a plain primary press only, so a right-click or Control-click (the
 *  Mac's right-click) opens the context menu around the button instead. */
export function startsHold(e: { button: number; ctrlKey: boolean; isPrimary?: boolean }): boolean {
  return e.button === 0 && !e.ctrlKey && e.isPrimary !== false;
}

/** Whether the pointer has left the button by more than the allowed drift. */
export function driftedOff(x: number, y: number, rect: { left: number; right: number; top: number; bottom: number }): boolean {
  return x < rect.left - HOLD_DRIFT_PX || x > rect.right + HOLD_DRIFT_PX || y < rect.top - HOLD_DRIFT_PX || y > rect.bottom + HOLD_DRIFT_PX;
}

/** A click that no press or key hold of ours just ended came from assistive technology (VoiceOver's VO+Space). */
export function isAssistClick(now: number, lastGestureEnd: number | null): boolean {
  return lastGestureEnd === null || now - lastGestureEnd > OWN_CLICK_MS;
}

type ButtonVariant = "ghost" | "outline" | "destructive";
type ButtonSize = "xs" | "sm" | "default" | "icon-xs" | "icon-sm";
export type HoldButtonTone = "rose" | "cyan";

export interface HoldButtonProps {
  /** The Greek label (an icon inside if wanted). */
  children: ReactNode;
  /** Runs once the hold completes. It is called from a timer, not from the press. */
  onConfirm: () => void;
  /** Greek, «Κράτα πατημένο για διαγραφή»: the tooltip, the description, and what a quick tap shows. */
  hint: string;
  /** Greek, «Πάτησε ξανά για διαγραφή»: read when a screen reader's click arms the button. */
  armedText: string;
  holdMs?: number;
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** The fill's colour. */
  tone?: HoldButtonTone;
  /** The action is running: a spinner, the fill stays full, presses are ignored. */
  busy?: boolean;
  disabled?: boolean;
  "aria-label"?: string;
  className?: string;
  /** The button itself, for a caller that leads the user to it (a menu entry that cannot be held focuses it). */
  ref?: Ref<HTMLButtonElement>;
}

const FILL: Record<HoldButtonTone, string> = { rose: "bg-cm-rose/25", cyan: "bg-cm-cyan/15" };
const INK: Record<HoldButtonTone, string> = { rose: "data-[fill]:text-cm-rose", cyan: "data-[fill]:text-cm-cyan" };
const ARMED: Record<HoldButtonTone, string> = { rose: "data-[phase=armed]:ring-2 data-[phase=armed]:ring-cm-rose/60", cyan: "data-[phase=armed]:ring-2 data-[phase=armed]:ring-cm-cyan/60" };

/**
 * A button that acts only after it has been held down (1 s by default), in place of a confirmation step. A quick
 * tap shows the hint. Space or Enter held does the same and Escape lets go. A click that comes with no press
 * (a screen reader's) arms it, and a second one within 5 s confirms.
 */
export function HoldButton({
  children,
  onConfirm,
  hint,
  armedText,
  holdMs = 1000,
  variant = "ghost",
  size = "sm",
  tone = "rose",
  busy = false,
  disabled = false,
  "aria-label": ariaLabel,
  className,
  ref,
}: HoldButtonProps) {
  const [state, setState] = useState<HoldState>(HOLD_IDLE);
  const [hovered, setHovered] = useState(false);
  const [tapped, setTapped] = useState(false);
  const stateRef = useRef(state);
  const timers = useRef<{ hold?: number; arm?: number; hint?: number; done?: number }>({});
  const pointer = useRef<{ id: number; rect: DOMRect } | null>(null);
  const gestureEnd = useRef<number | null>(null);
  const confirmRef = useRef(onConfirm);
  confirmRef.current = onConfirm;
  const hintId = useId();
  const off = disabled || busy;

  const dispatchRef = useRef<(event: HoldEvent) => void>(() => {});
  const dispatch = (event: HoldEvent) => {
    const now = performance.now();
    const { state: next, effect } = holdStep(stateRef.current, event, now, holdMs);
    if (next === stateRef.current) return;
    stateRef.current = next;
    setState(next);
    const t = timers.current;
    window.clearTimeout(t.hold);
    window.clearTimeout(t.arm);
    if (next.phase === "holding") t.hold = window.setTimeout(() => dispatchRef.current({ type: "timer" }), holdMs);
    if (next.phase === "armed") t.arm = window.setTimeout(() => dispatchRef.current({ type: "armTimeout" }), HOLD_ARM_MS);
    if (effect === "tap") {
      setTapped(true);
      window.clearTimeout(t.hint);
      t.hint = window.setTimeout(() => setTapped(false), HINT_SHOWN_MS);
    }
    if (effect === "confirm") confirmRef.current();
  };
  dispatchRef.current = dispatch;

  // Disabled or busy from outside while it is held: the hold is dropped, so its timer never confirms.
  useEffect(() => {
    if (off) dispatchRef.current({ type: "blur" });
  }, [off]);

  // Upstream's cancels: the window loses focus or the tab is hidden while the button is held.
  useEffect(() => {
    if (state.phase !== "holding") return undefined;
    const cancel = () => dispatchRef.current({ type: "blur" });
    const hidden = () => { if (document.hidden) cancel(); };
    window.addEventListener("blur", cancel);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("blur", cancel);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [state.phase]);

  // A finished hold lets its fill go once the action is no longer running.
  useEffect(() => {
    if (state.phase !== "done" || busy) return undefined;
    const id = window.setTimeout(() => dispatchRef.current({ type: "reset" }), DONE_SHOWN_MS);
    return () => window.clearTimeout(id);
  }, [state.phase, busy]);

  useEffect(() => {
    const t = timers.current;
    return () => { for (const id of Object.values(t)) window.clearTimeout(id); };
  }, []);

  const endPointer = (e: PointerEvent<HTMLButtonElement>, event: HoldEvent) => {
    if (pointer.current?.id !== e.pointerId) return;
    pointer.current = null;
    gestureEnd.current = performance.now();
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    } catch { /* the capture is already gone */ }
    dispatch(event);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === "Escape") { dispatch({ type: "escape" }); return; }
    if (e.key !== " " && e.key !== "Enter") return;
    e.preventDefault(); // no native click from the key: the hold is the only way through
    if (!e.repeat && !off) dispatch({ type: "press", input: "key" });
  };
  const onKeyUp = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== " " && e.key !== "Enter") return;
    e.preventDefault();
    gestureEnd.current = performance.now();
    if (stateRef.current.input === "key") dispatch({ type: "release" });
  };

  const fill = state.phase === "holding" || state.phase === "done" || busy;
  const icon = size === "icon-xs" || size === "icon-sm";
  const hintShown = hovered || tapped;
  return (
    <OwnTooltips>
      <Tooltip open={hintShown} onOpenChange={setHovered}>
        <TooltipTrigger asChild>
          <button
            ref={ref}
            type="button"
            data-slot="hold-button"
            data-hold-key=""
            data-phase={state.phase}
            data-fill={fill ? "" : undefined}
            aria-label={ariaLabel}
            // While the tooltip is open Radix adds its own description id, so ours would read the hint twice.
            aria-describedby={hintShown ? undefined : hintId}
            aria-busy={busy || undefined}
            aria-disabled={busy || undefined}
            disabled={disabled}
            className={cn(
              buttonVariants({ variant, size }),
              "relative isolate touch-manipulation select-none",
              variant !== "destructive" && INK[tone],
              ARMED[tone],
              className,
            )}
            onPointerDown={e => {
              if (off || pointer.current || !startsHold(e)) return;
              pointer.current = { id: e.pointerId, rect: e.currentTarget.getBoundingClientRect() };
              try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* no capture: pointerleave still cancels */ }
              dispatch({ type: "press", input: "pointer" });
            }}
            onPointerMove={e => {
              const p = pointer.current;
              if (p && p.id === e.pointerId && driftedOff(e.clientX, e.clientY, p.rect)) endPointer(e, { type: "drift" });
            }}
            onPointerUp={e => endPointer(e, { type: "release" })}
            onPointerCancel={e => endPointer(e, { type: "drift" })}
            onLostPointerCapture={e => endPointer(e, { type: "drift" })}
            onPointerLeave={e => { if (e.pointerType !== "touch") endPointer(e, { type: "drift" }); }}
            onKeyDown={onKeyDown}
            onKeyUp={onKeyUp}
            onBlur={() => dispatch({ type: "blur" })}
            onClick={e => {
              e.preventDefault();
              if (!off && isAssistClick(performance.now(), gestureEnd.current)) dispatch({ type: "assistClick" });
            }}
          >
            {/* The fill: one span scaled from the left for as long as the hold lasts, eased back on release.
                Under reduced motion it fades in over the same time instead of sweeping. Its own box clips it to
                the button's corners, so the button itself clips nothing (a caller's larger hit area stays whole). */}
            <span aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 overflow-hidden rounded-[inherit]">
            <span
              data-fill={fill ? "" : undefined}
              style={{ "--cm-hold": `${holdMs}ms` } as CSSProperties}
              className={cn(
                "absolute inset-0 origin-left scale-x-0 [transition:scale_200ms_var(--ease-out)] data-[fill]:scale-x-100 data-[fill]:[transition:scale_var(--cm-hold)_linear]",
                "motion-reduce:scale-x-100 motion-reduce:opacity-0 motion-reduce:[transition:opacity_200ms_ease] motion-reduce:data-[fill]:opacity-100 motion-reduce:data-[fill]:[transition:opacity_var(--cm-hold)_linear]",
                variant === "destructive" ? "bg-white/25" : FILL[tone],
              )}
            />
            </span>
            {/* Busy: the spinner lies over the label, which keeps its room, so the button's width never changes. */}
            {busy && <Loader2 className={cn("motion-safe:animate-spin", !icon && "absolute")} aria-hidden="true" />}
            {busy ? !icon && <span className="invisible contents">{children}</span> : children}
          </button>
        </TooltipTrigger>
        <TooltipContent><TipWithKey shortcut="Διάστημα / Enter">{hint}</TipWithKey></TooltipContent>
      </Tooltip>
      {/* Outside the button, so neither becomes part of its name. */}
      <span id={hintId} className="sr-only">{hint}</span>
      <span className="sr-only" aria-live="polite">{state.phase === "armed" ? armedText : ""}</span>
    </OwnTooltips>
  );
}
