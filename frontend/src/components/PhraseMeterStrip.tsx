// «Μετρητής φράσεων»: the panel under the decks' facts row (DeckViewSlot mounts it while `Prefs.phraseMeter` is on and the
// window has room). One row per deck, A over B: the deck's letter, the ±1 bar arrows round «ΦΡΑΣΗ» and the move a press
// would make; a ruler of 32 bars with the deck's phrase blocks in their parts' colours (lib/phraseRuler.ts); the part and its
// bar. One playhead line crosses both rulers at the lanes' playhead share, and the last column says whether the two decks
// change part together.
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import { Tip } from "./ui/tooltip";
import { useColorPalette } from "../lib/colorPalette";
import { cn } from "../lib/cn";
import { ChevronLeft, ChevronRight } from "../lib/icons";
import { getDeckPlayState, subscribeDeckPlayState } from "../lib/lastPlayingDeck";
import { playheadShare } from "../lib/deckScroll";
import { phraseBlocks } from "../lib/phraseBlocks";
import {
  METER_READ_MS, PHRASE_UNSURE_TIP, buildMeter, keptStructureIo, meterKey, rulerClock, type MeterSide, type MeterView,
} from "../lib/phraseMeter";
import { rulerPaint, type RulerPaint } from "../lib/phraseRuler";
import { phraseNudgePress, phraseSyncPress, type PhraseIo } from "../lib/phraseSyncActions";
import type { DeckId } from "../lib/player";
import { usePref } from "../lib/prefs";
import { quantizeGrid } from "../lib/quantize";
import { partColour } from "../lib/sectionSpans";
import { useTheme, type Theme } from "../lib/theme";

/** Coloured numbers on the glass: the deck colour, darkened until it reads as ink (as the facts row's). */
const deckInk = "text-[var(--deck)] light:brightness-[0.62]";
const ARROW = "flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-[4px] text-cm-faint transition-colors hover:bg-cm-contrast/8 hover:text-cm-text focus-visible:outline-2 focus-visible:outline-cm-cyan";
const CHIP = "shrink-0 cursor-pointer rounded-[4px] border px-1.5 font-mono text-2xs font-bold leading-[18px] transition-colors focus-visible:outline-2 focus-visible:outline-cm-cyan";
const CHIP_LIT = cn("border-[color-mix(in_oklch,var(--deck)_60%,transparent)] bg-[color-mix(in_oklch,var(--deck)_18%,transparent)]", deckInk);
const CHIP_OFF = "border-cm-line/20 text-cm-faint hover:border-cm-line/40 hover:text-cm-text dark:border-white/10 dark:hover:border-white/25";
const BACK_TIP = "1 bar πίσω: η αλλαγή μέρους έρχεται 1 bar αργότερα";
const FORWARD_TIP = "1 bar μπροστά: η αλλαγή μέρους έρχεται 1 bar νωρίτερα";
const ROW: Record<DeckId, string> = { A: "row-start-1", B: "row-start-2" };
const DECK_VAR: Record<DeckId, string> = { A: "var(--cm-deck-a)", B: "var(--cm-deck-b)" };

/** The facts row's deck letter (a copy: DeckFacts.tsx would bring the audio modules into this file's tests). */
function MeterLetter({ deck }: { deck: DeckId }) {
  return (
    <span aria-hidden className="flex size-5 shrink-0 items-center justify-center rounded-[5px] bg-[color-mix(in_oklch,var(--deck)_22%,transparent)] font-mono text-xs font-bold leading-none text-[var(--deck)] ring-1 ring-inset ring-[color-mix(in_oklch,var(--deck)_55%,transparent)] light:text-black/80">{deck}</span>
  );
}

type Handlers = { onSync(deck: DeckId, e: MouseEvent): void; onNudge(deck: DeckId, bars: 1 | -1, e: MouseEvent): void };

/** One deck's row: three cells of the panel's grid (the controls, the ruler, the part and its bar). */
function DeckRow({ deck, side, ruler, onSync, onNudge }: { deck: DeckId; side: MeterSide | null; ruler?: (el: HTMLCanvasElement | null) => void } & Handlers) {
  const arrow = (bars: 1 | -1) => {
    const tip = bars < 0 ? BACK_TIP : FORWARD_TIP;
    const Icon = bars < 0 ? ChevronLeft : ChevronRight;
    return (
      <Tip side="bottom" text={tip}>
        <button type="button" data-phrase-nudge={String(bars)} aria-label={tip} aria-disabled={side?.nudgeOff || undefined}
          onClick={e => onNudge(deck, bars, e)} className={cn(ARROW, side?.nudgeOff && "opacity-50")}>
          <Icon aria-hidden className="size-3.5" />
        </button>
      </Tip>
    );
  };
  const move = side?.press.ok && side.press.bars !== 0 ? side.press.bars : null;
  return (
    <div data-phrase-half={deck} className="contents" style={{ "--deck": DECK_VAR[deck] } as CSSProperties}>
      <div data-phrase-controls className={cn("col-start-1 flex min-w-0 items-center gap-1.5", ROW[deck])}>
        <MeterLetter deck={deck} />
        {side && (
          <span role="group" aria-label={`Sync φράσης, Deck ${deck}`} className="flex shrink-0 items-center gap-0.5">
            {arrow(-1)}
            <Tip side="bottom" text={side.press.title}>
              <button type="button" data-phrase-sync aria-pressed={side.lit} aria-disabled={!side.press.ok || undefined} onClick={e => onSync(deck, e)}
                className={cn(CHIP, side.lit ? CHIP_LIT : CHIP_OFF, !side.press.ok && "opacity-50")}>
                ΦΡΑΣΗ
              </button>
            </Tip>
            {arrow(1)}
          </span>
        )}
        <span data-phrase-move={move !== null ? "" : undefined} className="min-w-8 shrink-0 font-mono text-2xs font-semibold tabular-nums text-cm-muted">
          {move === null ? "" : move > 0 ? `+${move}` : `−${-move}`}
        </span>
      </div>
      <div className={cn("relative col-start-2 min-w-0 overflow-hidden rounded-[4px] bg-cm-contrast/5", ROW[deck])}>
        <canvas ref={ruler} data-phrase-ruler={deck} aria-hidden className="absolute inset-0 size-full" />
      </div>
      <div data-phrase-position className={cn("col-start-3 flex min-w-[128px] items-center gap-1.5 text-xs text-cm-muted", ROW[deck])}>
        {side && (side.spot ? (
          <>
            {side.spot.level === "phrases" && <Tip side="bottom" text={PHRASE_UNSURE_TIP}><span>≈</span></Tip>}
            <Tip side="bottom" text={`Bar ${side.spot.bar} από ${side.spot.bars} · μετά: ${side.spot.nextName}`}>
              <span className="flex min-w-0 items-baseline gap-1.5">
                <span className="truncate">{side.spot.name}</span>
                <span aria-hidden>·</span>
                <span className={cn("shrink-0 font-mono font-bold tabular-nums", deckInk)}>{side.spot.bar}/{side.spot.bars}</span>
              </span>
            </Tip>
          </>
        ) : (
          <span className="text-cm-faint">—</span>
        ))}
      </div>
    </div>
  );
}

/** The panel as a view (pure: tests render it). A refused button keeps no `disabled`: its click shows the reason. */
export function PhraseMeterView({ view, share = 0.5, ruler, onSync, onNudge, fill }: {
  view: MeterView; share?: number; ruler?: (deck: DeckId) => (el: HTMLCanvasElement | null) => void; fill?: boolean;
} & Handlers) {
  return (
    <div data-phrase-meter role="region" aria-label="Μετρητής φράσεων" className={fill ? "h-full shrink-0" : "h-[52px] shrink-0 pt-1"}>
      <div data-phrase-box className={cn("grid h-full grid-cols-[auto_minmax(0,1fr)_auto_64px] grid-rows-[21px_21px] gap-x-2.5 gap-y-1 rounded-2xl border border-cm-border bg-cm-bg-2/35 px-[10px] backdrop-blur-xl dark:bg-cm-bg-2/50", fill && "content-center")}>
        <DeckRow deck="A" side={view.A} ruler={ruler?.("A")} onSync={onSync} onNudge={onNudge} />
        <DeckRow deck="B" side={view.B} ruler={ruler?.("B")} onSync={onSync} onNudge={onNudge} />
        <span aria-hidden data-phrase-playhead className="pointer-events-none relative z-10 col-start-2 row-span-2 row-start-1">
          <span className="absolute inset-y-0 w-[2px] bg-[var(--cm-playhead)]" style={{ left: `calc(${share * 100}% - 1px)` }} />
        </span>
        <div data-phrase-status className="col-start-4 row-span-2 row-start-1 flex flex-col items-center justify-center font-mono text-2xs font-bold leading-none text-cm-text/85">
          {view.centre === "yes" && (
            <Tip side="bottom" text="Τα δύο decks αλλάζουν μέρος μαζί">
              <span className="flex flex-col items-center gap-1">ΦΡΑΣΗ <span className="text-sm text-emerald-400 light:text-emerald-700">✓</span><span className="sr-only"> (αλλάζουν μέρος μαζί)</span></span>
            </Tip>
          )}
          {view.centre === "no" && (
            <Tip side="bottom" text="Τα δύο decks δεν αλλάζουν μέρος μαζί">
              <span className="flex flex-col items-center gap-1">ΦΡΑΣΗ <span className="text-sm text-cm-rose">✕</span><span className="sr-only"> (δεν αλλάζουν μέρος μαζί)</span></span>
            </Tip>
          )}
        </div>
      </div>
    </div>
  );
}

// Canvas cannot read CSS variables: the bar ticks outside the blocks take the text colour, resolved once per theme.
const inks = new Map<Theme, string>();
function textInk(theme: Theme): string {
  let ink = inks.get(theme);
  if (!ink) {
    ink = getComputedStyle(document.documentElement).getPropertyValue("--cm-text").trim();
    if (ink) inks.set(theme, ink);
  }
  return ink;
}

/** Sets a canvas fill, and says false when the engine could not read it (no `oklch()`): the fill is then skipped. */
function setFill(ctx: CanvasRenderingContext2D, colour: string): boolean {
  if (!colour) return false;
  ctx.fillStyle = "#000";
  ctx.fillStyle = colour;
  return ctx.fillStyle !== "#000000";
}

/** Paints one ruler: the blocks' bands (22%, the playing block 40%), a 2 px line at each block's start, a short tick on every other bar. */
function paintRuler(canvas: HTMLCanvasElement, paint: RulerPaint | null, theme: Theme) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  const pw = Math.round(w * dpr), ph = Math.round(h * dpr);
  if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  if (!paint) return;
  const px = (x: number) => Math.round(x * dpr) / dpr;
  for (const b of paint.bands) {
    if (!setFill(ctx, partColour(b.kind, theme))) continue;
    ctx.globalAlpha = b.active ? 0.4 : 0.22;
    ctx.fillRect(px(b.x), 0, px(b.x + b.w) - px(b.x), h);
  }
  const tickH = Math.round(h * 0.45);
  for (const t of paint.ticks) {
    if (!setFill(ctx, t.kind ? partColour(t.kind, theme) : textInk(theme))) continue;
    ctx.globalAlpha = t.kind ? 1 : 0.3;
    if (t.strong) ctx.fillRect(px(t.x) - 1, 0, 2, h);
    else ctx.fillRect(px(t.x), h - tickH, 1, tickH);
  }
  ctx.globalAlpha = 1;
}

/** Draws both rulers from the decks as they stand now. */
function drawRulers(canvases: Record<DeckId, HTMLCanvasElement | null>, io: PhraseIo, share: number, theme: Theme) {
  for (const deck of ["A", "B"] as const) {
    const canvas = canvases[deck];
    if (!canvas) continue;
    const t = io.transport(deck);
    if (!t || t.trackId === null) { paintRuler(canvas, null, theme); continue; }
    const pb = phraseBlocks(io.structure(t.trackId) ?? null, t.grid, t.duration);
    paintRuler(canvas, rulerPaint(pb, quantizeGrid(t.grid, t.bpm), t.position(), t.duration, canvas.clientWidth, share), theme);
  }
}

/** Where both decks stand: the rulers are drawn again at rest only when this changes. */
function standKey(io: PhraseIo): string {
  return (["A", "B"] as const).map(d => {
    const t = io.transport(d);
    return t && t.trackId !== null ? `${t.trackId}@${t.position().toFixed(3)}` : "-";
  }).join("|");
}

/**
 * The live panel. Its text is read every 250 ms (never while the page is hidden) and drawn again only when it changed; the
 * rulers are drawn then when a deck moved or the text changed, 30 times a second while a deck plays, and after a resize, a
 * palette or theme change, or a new playhead share.
 */
export default function PhraseMeterStrip({ fill }: { fill?: boolean }) {
  const io = useMemo(() => keptStructureIo(), []);
  const [theme] = useTheme();
  const accent = useColorPalette();
  const [playhead] = usePref("waveformPlayhead");
  const share = playheadShare(playhead);
  const canvases = useRef<Record<DeckId, HTMLCanvasElement | null>>({ A: null, B: null });
  const draw = useRef(() => {});
  draw.current = () => drawRulers(canvases.current, io, share, theme);
  const lastKey = useRef<string | null>(null);
  const lastStand = useRef<string | null>(null);
  const [view, setView] = useState(() => { const v = buildMeter(io); lastKey.current = meterKey(v); return v; });
  const tick = useCallback(() => {
    if (document.hidden) return;
    io.prune();
    const next = buildMeter(io);
    const key = meterKey(next);
    const stand = standKey(io);
    const changed = key !== lastKey.current;
    if (changed) { lastKey.current = key; setView(next); }
    if (changed || stand !== lastStand.current) { lastStand.current = stand; draw.current(); }
  }, [io]);
  useEffect(() => {
    const timer = setInterval(tick, METER_READ_MS);
    return () => clearInterval(timer);
  }, [tick]);
  useEffect(() => rulerClock({
    playing: () => { const { playing } = getDeckPlayState(); return playing.A || playing.B; },
    subscribe: subscribeDeckPlayState,
    hidden: () => document.hidden,
    draw: () => draw.current(),
    setInterval: (fn, ms) => window.setInterval(fn, ms),
    clearInterval: handle => window.clearInterval(handle as number),
  }), []);
  // Redraw at rest too, when the palette, appearance or playhead share changes.
  useEffect(() => { draw.current(); }, [share, theme, accent]);
  useEffect(() => {
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => draw.current());
    for (const canvas of Object.values(canvases.current)) if (canvas) observer.observe(canvas);
    return () => observer.disconnect();
  }, []);
  const rulers = useMemo(() => ({
    A: (el: HTMLCanvasElement | null) => { canvases.current.A = el; },
    B: (el: HTMLCanvasElement | null) => { canvases.current.B = el; },
  }), []);
  // A Control-click (the Mac's right-click) never presses.
  const onSync = (deck: DeckId, e: MouseEvent) => { if (e.ctrlKey) return; phraseSyncPress(deck, { quietSuccess: true }); tick(); };
  const onNudge = (deck: DeckId, bars: 1 | -1, e: MouseEvent) => { if (e.ctrlKey) return; phraseNudgePress(deck, bars); tick(); };
  return <PhraseMeterView view={view} share={share} ruler={deck => rulers[deck]} onSync={onSync} onNudge={onNudge} fill={fill} />;
}
