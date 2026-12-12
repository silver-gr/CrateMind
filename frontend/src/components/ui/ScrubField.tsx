/** React Bits / David Haz. Adapted from 8252a56864a29d98e990b88e7c45bb0ddb81a124 (retrieved 2026-11-30).
 * https://github.com/DavidHDev/react-bits/blob/8252a56864a29d98e990b88e7c45bb0ddb81a124/src/ts-tailwind/Micro/ScrubField/ScrubField.tsx
 * License: MIT + Commons Clause; see src/components/backgrounds/REACT_BITS_LICENSE.txt (public/licenses/react-bits.txt).
 * CrateMind: controlled only, no motion import (values clamp at the ends: no rubber-band, lean or spring), our Input's
 * box and tokens, open-ended ranges, caller format/parse (cue times), «,» accepted as the decimal mark, Greek hint; text that is no value stays in the
 * field and is reported (upstream puts the old value back).
 * The drag rules (pointer capture, 3 px slop, click to type, Shift/Option rebasing, Escape restores) are upstream's.
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { OwnTooltips, Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";

export type ScrubFieldSize = "xs" | "sm" | "md" | "lg";
export interface ScrubModifiers { shiftKey: boolean; altKey: boolean }
export interface ScrubSteps {
  step: number;
  /** Shift multiplies the step by this. */
  coarse: number;
  /** Option multiplies the step by this; null = Option does nothing (whole-number fields). */
  fine: number | null;
  min?: number;
  max?: number;
}

/** How far the pointer travels before a press becomes a drag (a touch needs more). */
export const SCRUB_SLOP_PX = 3;
export const SCRUB_TOUCH_SLOP_PX = 8;
const MAX_DECIMALS = 6;

export function decimalsOf(n: number): number {
  const s = String(Math.abs(n));
  if (s.includes("e-")) return Math.min(MAX_DECIMALS, Number(s.split("e-")[1]));
  const i = s.indexOf(".");
  return i < 0 ? 0 : Math.min(MAX_DECIMALS, s.length - i - 1);
}

const tidy = (v: number, decimals: number) => Number(v.toFixed(Math.min(MAX_DECIMALS, decimals)));

export function clampRange(v: number, min?: number, max?: number): number {
  if (typeof min === "number" && v < min) return min;
  if (typeof max === "number" && v > max) return max;
  return v;
}

/** The step multiplier a key or drag takes from its modifiers: Shift is coarse and wins, Option is fine. */
export function scrubMultiplier(mods: ScrubModifiers, opts: Pick<ScrubSteps, "coarse" | "fine">): number {
  if (mods.shiftKey) return opts.coarse;
  if (mods.altKey && opts.fine !== null) return opts.fine;
  return 1;
}

/** The value a drag of `dxPx` gives from `start`: one step (times `mult`) per `pxPerStep` pixels, clamped. */
export function dragValue(start: number, dxPx: number, opts: { step: number; pxPerStep: number; mult?: number; min?: number; max?: number }): number {
  const mult = opts.mult ?? 1;
  const steps = Math.round(dxPx / Math.max(opts.pxPerStep, 0.01));
  const raw = tidy(start + steps * opts.step * mult, decimalsOf(opts.step) + decimalsOf(mult) + decimalsOf(start));
  return clampRange(raw, opts.min, opts.max);
}

/** The value a key gives, or null when the key is not ours (or Home/End has no end to go to). */
export function keyStep(value: number, key: string, mods: ScrubModifiers, opts: ScrubSteps): number | null {
  const by = (delta: number, mult: number) => clampRange(tidy(value + delta, decimalsOf(opts.step) + decimalsOf(mult) + decimalsOf(value)), opts.min, opts.max);
  const mult = scrubMultiplier(mods, opts);
  switch (key) {
    case "ArrowUp": return by(opts.step * mult, mult);
    case "ArrowDown": return by(-opts.step * mult, mult);
    case "PageUp": return by(opts.step * opts.coarse, opts.coarse);
    case "PageDown": return by(-opts.step * opts.coarse, opts.coarse);
    case "Home": return typeof opts.min === "number" ? opts.min : null;
    case "End": return typeof opts.max === "number" ? opts.max : null;
    default: return null;
  }
}

/** A typed number with «,» or «.» as its decimal mark («0,5» is a half, never 5); null for anything else. */
export function parseDecimal(text: string): number | null {
  const s = text.trim().replace(/\s+/g, "").replace(/^[−–]/, "-").replace(",", ".");
  if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** The default text: the step's decimals, or more when Option moved the value between steps. */
export function formatDecimal(v: number, step: number, fine: number | null = null): string {
  const base = decimalsOf(step);
  const scaled = v * 10 ** base;
  if (Math.abs(scaled - Math.round(scaled)) < 1e-6) return v.toFixed(base);
  return v.toFixed(Math.min(MAX_DECIMALS, base + (fine === null ? 0 : decimalsOf(fine))) || Math.min(MAX_DECIMALS, decimalsOf(v)));
}

export type DraftOutcome = { kind: "none" } | { kind: "invalid"; text: string } | { kind: "value"; value: number };

/** What blur or Enter does with the text in the field: nothing typed (or the field emptied) is no change, text
 *  that parses is the value (clamped), and anything else is invalid: it stays in the field and the caller is told. */
export function draftOutcome(draft: string | null, parse: (text: string) => number | null, min?: number, max?: number): DraftOutcome {
  if (draft === null || draft.trim() === "") return { kind: "none" };
  const typed = parse(draft);
  return typed === null ? { kind: "invalid", text: draft } : { kind: "value", value: clampRange(typed, min, max) };
}

/** Whether a press on the field may start a drag: a plain primary press on a field that is not being typed in.
 *  A right-click or Control-click is the context menu's; a press while typing places the caret. */
export function startsScrub(e: { button: number; ctrlKey: boolean }, field: { disabled: boolean; focused: boolean; dragging: boolean }): boolean {
  return !field.disabled && !field.dragging && !field.focused && e.button === 0 && !e.ctrlKey;
}

/** Where the value sits in its range (0..1), or null when either end is open: then no fill is drawn. */
export function fillShare(value: number, min?: number, max?: number): number | null {
  if (typeof min !== "number" || typeof max !== "number" || !Number.isFinite(min) || !Number.isFinite(max) || max <= min) return null;
  return Math.min(1, Math.max(0, (value - min) / (max - min)));
}

export interface ScrubFieldProps {
  value: number;
  /** Live: every change while dragging, each arrow key, a typed value on Enter or blur. */
  onChange: (value: number) => void;
  /** The value settled: drag end, an arrow key, Enter or blur after typing. */
  onCommit?: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  coarse?: number;
  fine?: number | null;
  /** Pixels of drag per step. */
  pxPerStep?: number;
  format?: (value: number) => string;
  /** null = not a value: the text stays in the field, marked invalid, and `onInvalid` is told on blur or Enter. */
  parse?: (text: string) => number | null;
  /** Blur or Enter found text that is not a value (the text), or that text is gone again (null). The value has not
   *  changed while the text is there, so a save beside the field must refuse with its own message. */
  onInvalid?: (text: string | null) => void;
  /** The Greek aria-valuetext («16 bars»); the default is the formatted value and the suffix. */
  valueText?: (value: number) => string;
  /** Shown inside the field at its left, and the input's label. Without it pass `aria-label`. */
  label?: ReactNode;
  "aria-label"?: string;
  "aria-describedby"?: string;
  suffix?: string;
  /** A Greek tooltip, «Σύρε ή γράψε τιμή · Shift ×10 · Option ×0,1»; also the input's description. It closes
   *  for the length of a press, so it never covers the drag's delta pill. */
  hint?: string;
  /** Visual content for the same hint when it includes key pills. */
  tip?: ReactNode;
  size?: ScrubFieldSize;
  disabled?: boolean;
  invalid?: boolean;
  id?: string;
  className?: string;
}

const SIZE: Record<ScrubFieldSize, string> = { xs: "h-6 px-1.5 text-xs", sm: "h-7 px-2 text-xs", md: "h-8 px-2 text-sm", lg: "h-9 px-3 text-sm" };

interface Drag { id: number; x: number; start: number; mult: number; moved: boolean; before: number; slop: number; left: number }

/**
 * A number field you can drag sideways, type in, or step with the arrow keys (Shift coarse, Option fine,
 * PageUp/PageDown coarse, Home/End to the ends). A plain click puts the caret in it. Escape during a drag puts
 * the old value back. Enter takes a typed value and is then left to the form around it, so one Enter saves; text
 * that is no value keeps Enter and stays in the field, marked invalid, until it is fixed or Escape drops it.
 */
export function ScrubField({
  value,
  onChange,
  onCommit,
  min,
  max,
  step = 1,
  coarse = 10,
  fine = 0.1,
  pxPerStep = 4,
  format,
  parse = parseDecimal,
  onInvalid,
  valueText,
  label,
  "aria-label": ariaLabel,
  "aria-describedby": describedBy,
  suffix,
  hint,
  tip,
  size = "md",
  disabled = false,
  invalid = false,
  id: idProp,
  className,
}: ScrubFieldProps) {
  const ownId = useId();
  const id = idProp ?? ownId;
  const hintId = useId();
  const [hintOpen, setHintOpen] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const pillRef = useRef<HTMLSpanElement>(null);
  const drag = useRef<Drag | null>(null);
  const live = useRef(value);
  const movedRef = useRef(false);
  const endRef = useRef<(cancel?: boolean) => void>(() => {});
  const escRef = useRef<((e: globalThis.KeyboardEvent) => void) | null>(null);
  if (!drag.current) live.current = value;
  const invalidRef = useRef(onInvalid);
  invalidRef.current = onInvalid;
  const reported = useRef(false);
  const badDraft = draftOutcome(draft, parse).kind === "invalid";

  // The caller hears once that the text it was told about is gone (fixed, dropped, or replaced by a new value).
  useEffect(() => {
    if (!reported.current || badDraft) return;
    reported.current = false;
    invalidRef.current?.(null);
  }, [badDraft]);

  // Text left in a field nobody is typing in belongs to the old value: a new value from outside replaces it.
  useEffect(() => {
    if (!focused) setDraft(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const show = format ?? ((v: number) => formatDecimal(v, step, fine));
  const steps: ScrubSteps = { step, coarse, fine, min, max };
  const emit = (next: number) => {
    if (next === live.current) return false;
    live.current = next;
    onChange(next);
    return true;
  };

  const end = (cancel = false) => {
    const g = drag.current;
    if (!g) return;
    drag.current = null;
    setDragging(false);
    document.documentElement.style.cursor = "";
    if (escRef.current) {
      window.removeEventListener("keydown", escRef.current, true);
      escRef.current = null;
    }
    if (cancel) { emit(g.before); return; }
    if (!g.moved) { inputRef.current?.focus(); return; }
    if (live.current !== g.before) onCommit?.(live.current);
  };
  endRef.current = end;

  useEffect(() => () => {
    document.documentElement.style.cursor = "";
    if (escRef.current) window.removeEventListener("keydown", escRef.current, true);
  }, []);

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    // A disabled <fieldset> around the field disables the input but not this box: ask the input itself.
    const off = disabled || inputRef.current?.matches(":disabled") === true;
    if (!startsScrub(e, { disabled: off, focused, dragging: drag.current !== null })) return;
    // preventDefault keeps Radix's own pointerdown (which would close the hint) from running: close it here.
    if (e.pointerType !== "touch") e.preventDefault();
    setHintOpen(false);
    movedRef.current = false;
    drag.current = {
      id: e.pointerId,
      x: e.clientX,
      start: value,
      mult: scrubMultiplier(e, steps),
      moved: false,
      before: value,
      slop: e.pointerType === "touch" ? SCRUB_TOUCH_SLOP_PX : SCRUB_SLOP_PX,
      left: e.currentTarget.getBoundingClientRect().left,
    };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* the drag still works inside the field */ }
    // On the window in the capture phase, so Escape restores the value before a popover around the field sees it.
    escRef.current = ev => {
      if (ev.key !== "Escape") return;
      const wasDragging = drag.current?.moved;
      endRef.current(true);
      if (wasDragging) { ev.stopPropagation(); ev.preventDefault(); }
    };
    window.addEventListener("keydown", escRef.current, true);
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const g = drag.current;
    if (!g || e.pointerId !== g.id) return;
    if (!g.moved) {
      if (Math.abs(e.clientX - g.x) < g.slop) return;
      g.moved = true;
      movedRef.current = true;
      g.x = e.clientX;
      setDragging(true);
      document.documentElement.style.cursor = "ew-resize";
    }
    const mult = scrubMultiplier(e, steps);
    if (mult !== g.mult) { // the modifier changed mid-drag: carry on from here at the new rate
      g.mult = mult;
      g.start = live.current;
      g.x = e.clientX;
    }
    const next = dragValue(g.start, e.clientX - g.x, { step, pxPerStep, mult, min, max });
    emit(next);
    const pill = pillRef.current;
    if (pill) {
      const delta = next - g.before;
      pill.style.translate = `calc(${e.clientX - g.left}px - 50%) -100%`;
      pill.textContent = (delta < 0 ? "−" : "+") + show(Math.abs(delta));
    }
  };

  const takeDraft = (): DraftOutcome["kind"] => {
    const out = draftOutcome(draft, parse, min, max);
    if (out.kind === "invalid") {
      reported.current = true;
      onInvalid?.(out.text);
      return out.kind;
    }
    setDraft(null);
    if (out.kind === "value") {
      emit(out.value);
      onCommit?.(out.value);
    }
    return out.kind;
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    const typed = draft === null ? null : parse(draft);
    const next = keyStep(typed ?? live.current, e.key, e, steps);
    if (next !== null) {
      e.preventDefault();
      setDraft(null);
      emit(next);
      onCommit?.(next);
    } else if (e.key === "Enter") {
      // A typed value is taken and the same Enter goes on to the form; text that is no value keeps it here.
      if (takeDraft() === "invalid") e.preventDefault();
    } else if (e.key === "Escape") {
      setDraft(null);
    }
  };

  const share = fillShare(value, min, max);
  const atLimit = dragging && ((typeof min === "number" && value <= min) || (typeof max === "number" && value >= max));
  const field = (
    <div
      data-slot="scrub-field"
      data-dragging={dragging ? "" : undefined}
      data-disabled={disabled ? "" : undefined}
      className={cn(
        "group relative isolate inline-flex w-28 min-w-0 touch-pan-y items-center gap-1.5 rounded-md border border-cm-border surface-field text-cm-text shadow-xs transition-[color,box-shadow] select-none",
        "focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50 has-aria-invalid:border-destructive has-aria-invalid:ring-destructive/20",
        "cursor-ew-resize focus-within:cursor-text data-[disabled]:pointer-events-none data-[disabled]:cursor-default data-[disabled]:opacity-50",
        SIZE[size],
        className,
      )}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={() => end()}
      onPointerCancel={() => end(true)}
      onLostPointerCapture={() => end()}
    >
      {share !== null && (
        <span aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 overflow-hidden rounded-[inherit]">
          <span data-fill className="absolute inset-0 origin-left bg-cm-cyan/10" style={{ transform: `scaleX(${share})` }} />
        </span>
      )}
      {label !== undefined && label !== null && (
        <label
          htmlFor={id}
          className="shrink-0 cursor-[inherit] whitespace-nowrap text-cm-muted transition-colors duration-(--cm-dur-fast) group-data-[dragging]:text-cm-text"
          onClick={e => { if (movedRef.current) e.preventDefault(); }}
        >
          {label}
        </label>
      )}
      <input
        ref={inputRef}
        id={id}
        type="text"
        inputMode="decimal"
        role="spinbutton"
        autoComplete="off"
        spellCheck={false}
        aria-label={ariaLabel}
        aria-describedby={[describedBy, hint ? hintId : null].filter(Boolean).join(" ") || undefined}
        aria-valuenow={value}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuetext={valueText ? valueText(value) : `${show(value)}${suffix ? ` ${suffix}` : ""}`}
        aria-invalid={invalid || badDraft || undefined}
        disabled={disabled}
        value={draft ?? show(value)}
        data-limit={atLimit ? "" : undefined}
        className="m-0 w-full min-w-0 flex-1 cursor-[inherit] border-0 bg-transparent p-0 text-right font-mono tabular-nums outline-none transition-colors duration-(--cm-dur-fast) selection:bg-primary selection:text-primary-foreground data-[limit]:text-cm-muted"
        onFocus={e => { setFocused(true); e.target.select(); }}
        onBlur={() => { setFocused(false); takeDraft(); }}
        onChange={e => setDraft(e.target.value)}
        onKeyDown={onKeyDown}
      />
      {suffix && <span aria-hidden="true" className="shrink-0 text-cm-muted">{suffix}</span>}
      {/* How far this drag has moved the value, over the pointer. Written on pointer moves only. */}
      <span
        ref={pillRef}
        aria-hidden="true"
        className="pointer-events-none absolute -top-1.5 left-0 z-10 rounded-full border border-cm-cyan/30 bg-cm-panel-2 px-1.5 py-0.5 font-mono text-2xs leading-[1.4] whitespace-nowrap text-cm-cyan tabular-nums opacity-0 [translate:0_-100%] [transition:opacity_125ms_var(--ease-out)] group-data-[dragging]:opacity-100"
      />
      {hint && <span id={hintId} className="sr-only">{hint}</span>}
    </div>
  );
  if (!hint) return field;
  return (
    <OwnTooltips>
      <Tooltip delayDuration={80} open={hintOpen && !dragging} onOpenChange={setHintOpen}>
        <TooltipTrigger asChild>{field}</TooltipTrigger>
        <TooltipContent>{tip ?? hint}</TooltipContent>
      </Tooltip>
    </OwnTooltips>
  );
}
