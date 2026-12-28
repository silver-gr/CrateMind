import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { cn } from "../../lib/cn";
import { barSeconds } from "../../lib/beatGrid";
import { useLiveSample, type LiveDeck } from "../../lib/mix/liveBrackets";
import { useLiveLock, type LockPair } from "../../lib/mix/liveLock";
import type { PartChip } from "../../lib/partStrip";
import { PAIR_COPY } from "../../lib/transitions/brackets";
import { CONTROL_COPY } from "../../lib/transitions/copy";
import { sourceToAudio, windowAudioS, type LaneSpec } from "../../lib/transitions/dualWaveform";
import { PartStrip, type PartStripProps, type StripBracket } from "../structure/PartStrip";
import { TrackWaveform } from "../ui/TrackWaveform";

export interface Span { left: number; width: number }
export interface OverviewLayout { t0: number; t1: number; out: Span; in: Span }

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/** Both full tracks on the editor's audio axis (0 = window start): the incoming one starts `inStartS / rateIn` before
 *  the window, so it reads as offset under the outgoing one. Spans are fractions of the strip width. */
export function overviewLayout(out: LaneSpec, inn: LaneSpec): OverviewLayout {
  const a = [sourceToAudio(out, 0), sourceToAudio(out, out.duration)];
  const b = [sourceToAudio(inn, 0), sourceToAudio(inn, inn.duration)];
  const t0 = Math.min(a[0], b[0]);
  const t1 = Math.max(a[1], b[1]);
  const span = Math.max(1e-6, t1 - t0);
  const frac = ([s, e]: number[]): Span => ({ left: (s - t0) / span, width: (e - s) / span });
  return { t0, t1, out: frac(a), in: frac(b) };
}

/** The zoomed view (`bars` outgoing bars around `centerAudioS`) as a fraction span of the strip. */
export function overviewViewport(l: OverviewLayout, view: { centerAudioS: number; bars: number }, barAudioS: number): Span {
  const span = Math.max(1e-6, l.t1 - l.t0);
  const width = Math.min(1, (view.bars * barAudioS) / span);
  return { left: (view.centerAudioS - (view.bars * barAudioS) / 2 - l.t0) / span, width };
}

export const clampViewCenter = (l: OverviewLayout, centerAudioS: number) => clamp(centerAudioS, l.t0, l.t1);

/** Use the lanes' framing rule when a bracket edit moves the window out of view. */
export function followWindow(center: number, halfAudioS: number, lenAudioS: number): number {
  if (center - halfAudioS > 0 || center + halfAudioS < lenAudioS) {
    return lenAudioS <= 2 * halfAudioS ? lenAudioS / 2 : halfAudioS * 0.9;
  }
  return center;
}

const barAudioOf = (out: LaneSpec) => barSeconds(out.grid, out.anchorS) / (out.rate > 0 ? out.rate : 1);

/** Where the view rectangle (`vp`, kept inside the strip) and the transition window's band (`win`) stand, as fractions. */
export function overviewSpans(out: LaneSpec, inn: LaneSpec, win: { outStartS: number; bars: number }, view: { centerAudioS: number; bars: number }): { vp: Span; win: Span } {
  const layout = overviewLayout(out, inn);
  const span = Math.max(1e-6, layout.t1 - layout.t0);
  const vp = overviewViewport(layout, view, barAudioOf(out));
  const winStart = sourceToAudio(out, win.outStartS);
  return {
    vp: { left: clamp(vp.left, 0, 1 - vp.width), width: vp.width },
    win: { left: (winStart - layout.t0) / span, width: windowAudioS(out.grid, win.outStartS, win.bars, out.rate) / span },
  };
}

/** A track's card, and as its cover alone (36 px and the card's padding). */
export const CARD_WIDTH = 240;
export const CARD_TILE_WIDTH = 48;
/** The room a card keeps from a bracket and from the other track's row, each side. */
const CLEAR = 6;
/** A row's tray stands this far outside the row, on all four sides; the brackets are as tall as the tray. */
const TRAY = 4;

/** How a card shows: whole, its cover alone, or not at all. */
export type CardMode = "full" | "tile" | "hidden";

/** Each card stands beside the other track's row, in the corner it leaves free, and gives way to that row, the view
 *  rectangle, the window band and the brackets (± 6 px): a card that would meet one shows only its cover, and a cover
 *  that still meets one is hidden. */
export function overviewCardModes(
  out: LaneSpec, inn: LaneSpec, win: { outStartS: number; bars: number }, view: { centerAudioS: number; bars: number },
  brackets: { out?: StripBracket; in?: StripBracket } | undefined, stripPx: number,
): { out: CardMode; in: CardMode } {
  const layout = overviewLayout(out, inn);
  const span = Math.max(1e-6, layout.t1 - layout.t0);
  const s = overviewSpans(out, inn, win, view);
  const keep: [number, number][] = [s.vp, s.win].map(x => [x.left * stripPx, (x.left + x.width) * stripPx]);
  for (const [lane, bracket] of [[out, brackets?.out], [inn, brackets?.in]] as const) {
    if (!bracket) continue;
    const x = ((sourceToAudio(lane, bracket.atS) - layout.t0) / span) * stripPx;
    keep.push([x - CLEAR, x + CLEAR]);
  }
  const mode = (box: (width: number) => [number, number], other: Span): CardMode => {
    const row: [number, number] = [other.left * stripPx - TRAY - CLEAR, (other.left + other.width) * stripPx + TRAY + CLEAR];
    const meets = ([lo, hi]: [number, number]) => [...keep, row].some(([a, b]) => a < hi && b > lo);
    return !meets(box(CARD_WIDTH)) ? "full" : !meets(box(CARD_TILE_WIDTH)) ? "tile" : "hidden";
  };
  return { out: mode(w => [-TRAY, w - TRAY], layout.in), in: mode(w => [stripPx + TRAY - w, stripPx + TRAY], layout.out) };
}

/** The dashed line from the end bracket down to the start bracket, its corners rounded, on the strip's own pixels: from the
 *  upper tray's foot (36) to the lower one's head (56), its crossbar halfway. Half pixels, so the 1 px line is sharp. */
export function linkPath(fromPx: number, toPx: number): string {
  const x0 = Math.round(fromPx) - 0.5, x1 = Math.round(toPx) + 0.5, y = 46.5;
  const r = Math.min(6, Math.abs(x1 - x0) / 2), d = Math.sign(x1 - x0);
  return `M${x0} 36V${y - r}Q${x0} ${y} ${x0 + d * r} ${y}H${x1 - d * r}Q${x1} ${y} ${x1} ${y + r}V56`;
}

const pct = (f: number) => `${(f * 100).toFixed(3)}%`;
/** A span's box, both ends on whole pixels whatever the strip's width. */
const spanStyle = ({ left, width }: Span) => ({ left: `round(${pct(left)}, 1px)`, width: `calc(round(${pct(left + width)}, 1px) - round(${pct(left)}, 1px))` });
const mmss = (s: number) => `${s < 0 ? "−" : ""}${Math.floor(Math.abs(s) / 60)}:${String(Math.floor(Math.abs(s) % 60)).padStart(2, "0")}`;

function OverviewRow({ side, lane, span, chips, bracket, onBracket }: {
  side: "out" | "in";
  lane: LaneSpec;
  span: Span;
  chips?: readonly PartChip[];
  bracket?: StripBracket;
  onBracket?: PartStripProps["onBracket"];
}) {
  const outgoing = side === "out";
  const brackets = useMemo(() => bracket ? [bracket] : undefined, [bracket]);
  return (
    <div className={cn("absolute inset-x-0 h-7", outgoing ? "top-1" : "bottom-1")}>
      {/* Only the bracket slider takes the pointer above the viewport. Chip presses still pan the view. */}
      <div className={cn("absolute inset-y-0", chips?.length && "pointer-events-none z-10 [&_[role=slider]]:pointer-events-auto")}
        style={spanStyle(span)}>
        {/* The tray: 3 px of room and a hairline round the 6 px corners of the blocks. */}
        <div aria-hidden="true" data-overview-tray className="pointer-events-none absolute -inset-1 rounded-[10px] border border-cm-border bg-(--cm-field)" />
        {chips?.length
          ? <PartStrip soft chips={chips} duration={lane.duration}
              label={outgoing ? PAIR_COPY.outParts : PAIR_COPY.inParts} brackets={brackets} onBracket={onBracket} />
          : <TrackWaveform trackId={lane.trackId} sourceRevision={lane.revision} spectral className="relative h-full w-full" />}
      </div>
    </div>
  );
}

/** Where `trackId` plays now, in its own seconds, on whichever deck plays it; null while none does. */
export function playingAt(decks: { A: LiveDeck | null; B: LiveDeck | null }, trackId: number): number | null {
  const deck = [decks.A, decks.B].find(d => d?.playing && d.trackId === trackId);
  return deck ? deck.positionS : null;
}

/**
 * A line with the decks' arrow head on a track's own half while a deck plays that track, in a live mix as in the preview (the owner, 2026-12-18:
 * "some times I gotta see it coming and know if I am gonna change the transition in time"). Over the cards, so it shows
 * from the track's first second. On the shared 4 Hz reading, and a component of its own, so a reading redraws the lines alone.
 * During a mix of this set an amber line marks the cut-off (`liveLock`), and past it the playhead is rose: a save is for
 * the next time.
 */
function OverviewPlayheads({ out, in: inn, live }: { out: LaneSpec; in: LaneSpec; live: LockPair | null }) {
  const { decks } = useLiveSample(true);
  const lock = useLiveLock(live, null);
  const { t0, t1 } = overviewLayout(out, inn);
  const left = (lane: LaneSpec, atS: number) => pct((sourceToAudio(lane, atS) - t0) / Math.max(1e-6, t1 - t0));
  const lines = ([["out", out], ["in", inn]] as const).map(([side, lane]) => {
    const at = playingAt(decks, lane.trackId);
    return at === null ? null : (
      <span key={side} aria-hidden="true" data-overview-playhead={side}
        className={cn("pointer-events-none absolute z-30 h-[42px] w-0.5 -translate-x-1/2 shadow-[0_0_0_1px_var(--cm-bg)] before:absolute before:left-1/2 before:h-1.5 before:w-2.5 before:-translate-x-1/2 before:bg-inherit",
          side === "out" && lock?.state === "locked" ? "bg-cm-rose" : "bg-cm-text",
          side === "out" ? "top-[-3px] before:top-0 before:[clip-path:polygon(0_0,100%_0,50%_100%)]" : "bottom-[-3px] before:bottom-0 before:[clip-path:polygon(0_100%,100%_100%,50%_0)]")}
        style={{ left: left(lane, at) }} />
    );
  });
  return <>
    {lock?.atS != null && (
      <span aria-hidden="true" data-overview-lock className="pointer-events-none absolute top-[-3px] z-10 h-[42px] w-0.5 -translate-x-1/2 bg-cm-amber" style={{ left: left(out, lock.atS) }} />
    )}
    {lines}
  </>;
}

/**
 * Overview strip: the outgoing track (upper half) and the incoming one (lower half) in full, the transition window as a
 * cyan band behind the rows and the zoomed view as a rectangle. A drag outside a bracket pans the view 1:1 (a press away from the
 * rectangle first centres it there); the rectangle is a slider for the keyboard (←/→ one bar, Shift four). Each track's
 * card (`card`) stands in the corner the other row leaves free and gives way (`overviewCardModes`); while a press runs here both are hidden, so a
 * moving view rectangle or a bracket's drag is never covered.
 */
export function TransitionOverview({ out, in: inn, window: win, view, onViewChange, outChips, inChips, brackets, onBracket, card, live = null, className }: {
  out: LaneSpec;
  in: LaneSpec;
  window: { outStartS: number; bars: number };
  view: { centerAudioS: number; bars: number };
  onViewChange(centerAudioS: number): void;
  outChips?: readonly PartChip[];
  inChips?: readonly PartChip[];
  brackets?: { out?: StripBracket; in?: StripBracket };
  onBracket?: PartStripProps["onBracket"];
  /** A track's card, whole or as its cover alone. It never takes the pointer. */
  card?(side: "out" | "in", tile: boolean): ReactNode;
  /** The set and pair the editor holds, for the cut-off of a running mix. */
  live?: LockPair | null;
  className?: string;
}) {
  const layout = overviewLayout(out, inn);
  const span = Math.max(1e-6, layout.t1 - layout.t0);
  const barAudioS = barAudioOf(out);
  const { vp, win: winSpan } = overviewSpans(out, inn, win, view);
  const drag = useRef<{ id: number; x: number; center: number } | null>(null);
  // As the row and its bracket are placed: the row's ends rounded, then the bracket inside it.
  const linkX = (lane: LaneSpec, at: Span, bracket: StripBracket) => {
    const left = Math.round(at.left * stripPx), right = Math.round((at.left + at.width) * stripPx);
    return left + Math.round((bracket.atS / lane.duration) * (right - left));
  };

  const root = useRef<HTMLDivElement>(null);
  const [stripPx, setStripPx] = useState(0);
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    setStripPx(el.clientWidth);
    const observer = new ResizeObserver(([entry]) => setStripPx(entry.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  // A primary press anywhere on the strip, seen in the capture phase (before a bracket stops it), until it ends anywhere.
  const [pressing, setPressing] = useState(false);
  const endPress = useRef<(() => void) | null>(null);
  useEffect(() => () => endPress.current?.(), []);
  const onPointerDownCapture = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || endPress.current) return;
    const end = () => {
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      endPress.current = null;
      setPressing(false);
    };
    endPress.current = end;
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    setPressing(true);
  };
  const modes = pressing ? { out: "hidden", in: "hidden" } as const : overviewCardModes(out, inn, win, view, brackets, stripPx);

  const link = outChips?.length && inChips?.length && brackets?.out && brackets.in
    ? linkPath(linkX(out, layout.out, brackets.out), linkX(inn, layout.in, brackets.in)) : null;

  const setCenter = (c: number) => { const next = clampViewCenter(layout, c); if (Math.abs(next - view.centerAudioS) > 1e-9) onViewChange(next); };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || drag.current) return;
    const rect = e.currentTarget.getBoundingClientRect();
    let center = view.centerAudioS;
    if (!(e.target as HTMLElement).closest("[data-overview-viewport]")) {
      center = clampViewCenter(layout, layout.t0 + ((e.clientX - rect.left) / Math.max(1, rect.width)) * span);
      setCenter(center);
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id: e.pointerId, x: e.clientX, center };
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    setCenter(d.center + ((e.clientX - d.x) / Math.max(1, e.currentTarget.getBoundingClientRect().width)) * span);
  };
  const onPointerEnd = (e: PointerEvent<HTMLDivElement>) => { if (drag.current?.id === e.pointerId) drag.current = null; };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    setCenter(view.centerAudioS + (e.key === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 4 : 1) * barAudioS);
  };

  return (
    <div ref={root} role="group" aria-label={CONTROL_COPY.overview}
      className={cn("relative isolate h-23 cursor-pointer touch-none select-none", className)}
      onPointerDownCapture={onPointerDownCapture} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerEnd} onPointerCancel={onPointerEnd}>
      {/* The window: between two bracketed rows only the gap, so that the blocks keep their colours; else behind both rows. */}
      <div aria-hidden="true" data-overview-window className={cn("pointer-events-none absolute bg-cm-cyan/16", link ? "inset-y-9" : "inset-y-1 rounded-md")} style={spanStyle(winSpan)} />
      <OverviewRow side="out" lane={out} span={layout.out} chips={outChips} bracket={brackets?.out} onBracket={onBracket} />
      <OverviewRow side="in" lane={inn} span={layout.in} chips={inChips} bracket={brackets?.in} onBracket={onBracket} />
      <div
        data-overview-viewport
        role="slider"
        tabIndex={0}
        aria-label={CONTROL_COPY.viewport}
        aria-orientation="horizontal"
        aria-valuemin={Math.round(layout.t0)}
        aria-valuemax={Math.round(layout.t1)}
        aria-valuenow={Math.round(view.centerAudioS)}
        aria-valuetext={mmss(view.centerAudioS)}
        onKeyDown={onKeyDown}
        className="absolute top-[-3px] bottom-[-3px] cursor-grab rounded-xl border border-cm-text/30 bg-cm-text/4 outline-none active:cursor-grabbing focus-visible:ring-2 focus-visible:ring-cm-cyan"
        style={spanStyle(vp)}
      />
      {link ? (
        <svg data-overview-link aria-hidden="true" className="pointer-events-none absolute inset-0 size-full fill-none stroke-cm-text/55">
          <path strokeDasharray="3 3" d={link} />
        </svg>
      ) : null}
      {card && (["out", "in"] as const).map(side => modes[side] !== "hidden" && (
        // Collapsing and hiding are instant; only a return fades in (none under reduced motion).
        <div key={side} data-overview-card={side}
          className={cn("pointer-events-none absolute z-20 flex h-12 animate-in fade-in duration-150", side === "out" ? "bottom-0 -left-1" : "top-0 -right-1")}
          style={{ width: modes[side] === "tile" ? CARD_TILE_WIDTH : CARD_WIDTH }}>
          {card(side, modes[side] === "tile")}
        </div>
      ))}
      <OverviewPlayheads out={out} in={inn} live={live} />
    </div>
  );
}
