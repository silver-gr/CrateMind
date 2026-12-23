import { useEffect, useRef } from "react";
import { Slider } from "./ui/slider";
import { cn } from "@/lib/cn";
import { faderRate, formatPitchPercent, setDeckBend, setDeckPitch, toggleKeylock, type DeckFx } from "../lib/mixer";
import type { DeckId } from "../lib/player";
import { TipWithKey } from "./ui/KeyboardHint";
import { Tip } from "./ui/tooltip";

const REPLAY_HINT = "Φόρτωσε ξανά το κομμάτι για pitch/key lock";
const btnClass = "flex h-6 w-full items-center justify-center rounded-md border border-cm-line/20 bg-cm-contrast/5 font-mono text-xs leading-none text-cm-muted select-none touch-none hover:bg-cm-cyan/10 hover:text-cm-cyan focus-visible:outline-2 focus-visible:outline-cm-cyan cursor-pointer active:bg-cm-cyan/20 disabled:cursor-not-allowed disabled:opacity-40 dark:border-white/10";

/** Momentary bend: held by pointer or Space/Enter, always released on leave, cancel, blur or unmount. */
export function BendButton({ deck, dir, disabled, over }: { deck: DeckId; dir: -1 | 1; disabled: boolean; over?: { className?: string; title?: string } }) {
  const held = useRef(false);
  const press = () => { if (!held.current) { held.current = true; setDeckBend(deck, dir, performance.now()); } };
  const release = () => { if (held.current) { held.current = false; setDeckBend(deck, 0, 0); } };
  const releaseRef = useRef(release);
  releaseRef.current = release;
  useEffect(() => {
    const onBlur = () => releaseRef.current();
    window.addEventListener("blur", onBlur);
    return () => { window.removeEventListener("blur", onBlur); releaseRef.current(); };
  }, []);
  useEffect(() => { if (disabled) releaseRef.current(); }, [disabled]);
  const sign = dir < 0 ? "−" : "+";
  return (
    <Tip text={<TipWithKey shortcut="Διάστημα / Enter">{`Bend ${sign} · Κράτα πατημένο όταν το κουμπί έχει εστίαση`}</TipWithKey>}>
    <button type="button" data-hold-key disabled={disabled} title={disabled ? REPLAY_HINT : undefined}
      aria-label={`Bend ${sign} Deck ${deck}`} className={btnClass} {...over}
      onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); press(); }}
      onPointerUp={release} onBlur={release} onPointerCancel={release} onPointerLeave={release} onLostPointerCapture={release}
      onKeyDown={e => { if (e.code === "Space" || e.code === "Enter") { e.preventDefault(); if (!e.repeat) press(); } }}
      onKeyUp={e => { if (e.code === "Space" || e.code === "Enter") { e.preventDefault(); release(); } }}>
      {sign}
    </button>
    </Tip>
  );
}

/** KEY badge, ± range label, pitch fader, signed readout and bend buttons for one deck, top to bottom. The fader takes
 *  all the height the others leave: the strip has no vertical padding of its own (the dock's 8 px is its inset, so KEY
 *  starts on the deck letter's line) and 4 px between its parts, which leaves the fader 165 px in the 262 px dock
 *  (88 px with the strip's own 8 px padding and 6 px gaps; the owner, 2026-12-04: "not full height"). */
export function PitchStrip({ deck, fx, active, className }: { deck: DeckId; fx: DeckFx; active: boolean; className?: string }) {
  const pitchText = formatPitchPercent(faderRate(fx));
  return (
    <div className={cn("flex h-full w-12 shrink-0 flex-col items-center gap-1", className)} title={active ? undefined : REPLAY_HINT}>
      {/* Key lock, the controller's Shift + Sync: lit while on, at the strip's top beside the deck's letter (the owner,
          2026-12-04; the bend buttons end the strip). A Control-click is the deck menu's, never a press. */}
      <Tip side="top" text={fx.keylock ? "Key lock: το pitch αλλάζει μόνο το tempo, το key μένει" : "Key lock: κράτα το key όταν αλλάζεις tempo"}>
        <button type="button" aria-pressed={fx.keylock} aria-label={`Key lock, Deck ${deck}`} disabled={!active}
          onClick={e => { if (!e.ctrlKey) toggleKeylock(deck); }}
          className={cn("h-4 cursor-pointer rounded border px-2 font-mono text-[9px] font-semibold leading-[14px] transition-colors focus-visible:outline-2 focus-visible:outline-cm-cyan disabled:cursor-not-allowed disabled:opacity-40",
            fx.keylock
              ? "border-[color-mix(in_oklch,var(--deck,var(--cm-cyan))_60%,transparent)] bg-[color-mix(in_oklch,var(--deck,var(--cm-cyan))_15%,transparent)] text-[var(--deck,var(--cm-cyan))]"
              : "border-cm-line/20 text-cm-faint hover:border-cm-line/40 hover:text-cm-text dark:border-white/10 dark:hover:border-white/25")}>
          KEY
        </button>
      </Tip>
      <span className="font-mono text-xs leading-none text-cm-muted">±{Math.round(fx.range * 100)}%</span>
      <Slider orientation="vertical" min={-1} max={1} step={0.005} value={[fx.pitch]} disabled={!active}
        onValueChange={([v]) => setDeckPitch(deck, v)} onDoubleClick={() => setDeckPitch(deck, 0)}
        className="cm-fader cm-fader-bipolar min-h-0 flex-1 cursor-pointer data-[orientation=vertical]:min-h-0"
        aria-label={`Pitch Deck ${deck}`} aria-valuetext={pitchText} />
      {/* The readout lights up once the deck runs off its original tempo. */}
      <span className={cn("font-mono text-xs leading-none tabular-nums", pitchText === "0.0%" ? "text-cm-text" : "text-[var(--deck,var(--cm-cyan))]")}>{pitchText}</span>
      <div className="flex w-full gap-0.5">
        <BendButton deck={deck} dir={-1} disabled={!active} />
        <BendButton deck={deck} dir={1} disabled={!active} />
      </div>
    </div>
  );
}
