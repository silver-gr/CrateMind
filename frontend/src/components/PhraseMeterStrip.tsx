// «Μετρητής φράσεων»: the row under the decks' facts row (DeckViewSlot mounts it while `Prefs.phraseMeter` is on and the
// window has room). Each half: the ±1 bar arrows round «ΦΡΑΣΗ», the move a press would make, the part and its bar, and the
// part's progress growing toward the centre; the centre says whether the two decks change part together.
import { useCallback, useEffect, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import { Tip } from "./ui/tooltip";
import { cn } from "../lib/cn";
import { ChevronLeft, ChevronRight } from "../lib/icons";
import { PHRASE_UNSURE_TIP, buildMeter, meterKey, type MeterSide, type MeterView } from "../lib/phraseMeter";
import { phraseNudgePress, phraseSyncPress } from "../lib/phraseSyncActions";
import type { DeckId } from "../lib/player";

/** Coloured numbers on the glass: the deck colour, darkened until it reads as ink (as the facts row's). */
const deckInk = "text-[var(--deck)] light:brightness-[0.62]";
const ARROW = "flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-[4px] text-cm-faint transition-colors hover:bg-cm-contrast/8 hover:text-cm-text focus-visible:outline-2 focus-visible:outline-cm-cyan";
const CHIP = "shrink-0 cursor-pointer rounded-[4px] border px-1.5 font-mono text-2xs font-bold leading-5 transition-colors focus-visible:outline-2 focus-visible:outline-cm-cyan";
const CHIP_LIT = cn("border-[color-mix(in_oklch,var(--deck)_60%,transparent)] bg-[color-mix(in_oklch,var(--deck)_18%,transparent)]", deckInk);
const CHIP_OFF = "border-cm-line/20 text-cm-faint hover:border-cm-line/40 hover:text-cm-text dark:border-white/10 dark:hover:border-white/25";
const BACK_TIP = "1 bar πίσω: η αλλαγή μέρους έρχεται 1 bar αργότερα";
const FORWARD_TIP = "1 bar μπροστά: η αλλαγή μέρους έρχεται 1 bar νωρίτερα";

type Handlers = { onSync(deck: DeckId, e: MouseEvent): void; onNudge(deck: DeckId, bars: 1 | -1, e: MouseEvent): void };

function Half({ deck, side, onSync, onNudge }: { deck: DeckId; side: MeterSide | null } & Handlers) {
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
  return (
    <div data-phrase-half={deck} style={{ "--deck": deck === "A" ? "var(--cm-deck-a)" : "var(--cm-deck-b)" } as CSSProperties}
      className={cn("@container/meter flex min-w-0 flex-1 items-center gap-2", deck === "B" && "flex-row-reverse")}>
      {side && (
        <>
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
          {side.press.ok && side.press.bars !== 0 && (
            <span data-phrase-move className="shrink-0 font-mono text-2xs font-semibold tabular-nums text-cm-muted">
              {side.press.bars > 0 ? `+${side.press.bars}` : `−${-side.press.bars}`}
            </span>
          )}
          {side.spot ? (
            <>
              <span className="flex shrink-0 items-baseline gap-1.5 text-xs text-cm-muted">
                {side.spot.level === "phrases" && <Tip side="bottom" text={PHRASE_UNSURE_TIP}><span>≈</span></Tip>}
                <span>{side.spot.name}</span>
                <span className={cn("font-mono font-bold tabular-nums", deckInk)}>{side.spot.bar}/{side.spot.bars}</span>
                <span className="@max-[520px]/meter:hidden"> → {side.spot.nextName}</span>
              </span>
              <span aria-hidden className="flex h-1.5 min-w-6 flex-1 overflow-hidden rounded-full bg-cm-contrast/10">
                <span data-phrase-fill className={cn("h-full rounded-full bg-[var(--deck)]", deck === "B" && "ml-auto")} style={{ width: `${Math.round(side.spot.progress * 100)}%` }} />
              </span>
            </>
          ) : (
            <span className="shrink-0 text-xs text-cm-faint">—</span>
          )}
        </>
      )}
    </div>
  );
}

/** The row as a view (pure: tests render it). A refused button keeps no `disabled`: its click shows the reason. */
export function PhraseMeterView({ view, onSync, onNudge }: { view: MeterView } & Handlers) {
  return (
    <div data-phrase-meter role="region" aria-label="Μετρητής φράσεων" className="h-[30px] shrink-0 pt-1">
      <div className="flex h-full items-center rounded-2xl border border-cm-border bg-cm-bg-2/35 px-[10px] backdrop-blur-xl dark:bg-cm-bg-2/50">
        <Half deck="A" side={view.A} onSync={onSync} onNudge={onNudge} />
        <div className="flex w-[132px] shrink-0 items-center justify-center font-mono text-2xs font-bold text-cm-text/85">
          {view.centre === "yes" && (
            <Tip side="bottom" text="Τα δύο decks αλλάζουν μέρος μαζί">
              <span>ΦΡΑΣΗ <span className="text-emerald-400 light:text-emerald-700">✓</span><span className="sr-only"> (αλλάζουν μέρος μαζί)</span></span>
            </Tip>
          )}
          {view.centre === "no" && (
            <Tip side="bottom" text="Τα δύο decks δεν αλλάζουν μέρος μαζί">
              <span>ΦΡΑΣΗ <span className="text-cm-rose">✕</span><span className="sr-only"> (δεν αλλάζουν μέρος μαζί)</span></span>
            </Tip>
          )}
        </div>
        <Half deck="B" side={view.B} onSync={onSync} onNudge={onNudge} />
      </div>
    </div>
  );
}

/** The live row: read every 250 ms (never while the page is hidden), drawn again only when what it shows changed. */
export default function PhraseMeterStrip() {
  const lastKey = useRef<string | null>(null);
  const [view, setView] = useState(() => { const v = buildMeter(); lastKey.current = meterKey(v); return v; });
  const tick = useCallback(() => {
    if (document.hidden) return;
    const next = buildMeter();
    const key = meterKey(next);
    if (key === lastKey.current) return;
    lastKey.current = key;
    setView(next);
  }, []);
  useEffect(() => {
    const timer = setInterval(tick, 250);
    return () => clearInterval(timer);
  }, [tick]);
  // A Control-click (the Mac's right-click) never presses.
  const onSync = (deck: DeckId, e: MouseEvent) => { if (e.ctrlKey) return; phraseSyncPress(deck, { quietSuccess: true }); tick(); };
  const onNudge = (deck: DeckId, bars: 1 | -1, e: MouseEvent) => { if (e.ctrlKey) return; phraseNudgePress(deck, bars); tick(); };
  return <PhraseMeterView view={view} onSync={onSync} onNudge={onNudge} />;
}
