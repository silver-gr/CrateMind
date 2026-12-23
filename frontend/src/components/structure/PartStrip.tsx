import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent, type Ref } from "react";
import { cn } from "../../lib/cn";
import { chipIndexAt, chipLabels, chipTitle, snapEdge, stepEdge, type PartChip } from "../../lib/partStrip";
import { SECTION_COLOR } from "../../lib/sectionSpans";
import { formatClock } from "../../lib/trackStructure";

export type StripBracket = {
  kind: "start" | "end";
  atS: number;
  edges?: readonly number[];
  locked?: string;
  label: string;
};

export type PartStripProps = {
  chips: readonly PartChip[];
  duration: number;
  positionS?: number | null;
  positionLine?: boolean;
  brackets?: readonly StripBracket[];
  onBracket?(kind: StripBracket["kind"], atS: number): void;
  onPick?(chip: PartChip, index: number): void;
  dense?: boolean;
  edge?: "top" | "bottom";
  label?: string;
};

type Callbacks = { readonly current: Pick<PartStripProps, "onBracket" | "onPick"> };
const FOCUS = "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-cm-text";
const PART_INK = "color-mix(in srgb, var(--part) 84%, var(--color-cm-text))";
const LABEL = "absolute inset-y-0 flex items-center justify-center overflow-hidden whitespace-nowrap text-2xs font-semibold leading-none tabular-nums";
const share = (time: number, duration: number) => (time / duration) * 100;

function chipStyle(chip: PartChip, endS: number, duration: number, lit: boolean): CSSProperties {
  return {
    "--part": SECTION_COLOR[chip.kind],
    left: `${share(chip.start_s, duration)}%`,
    width: `${share(endS - chip.start_s, duration)}%`,
    color: lit ? undefined : PART_INK,
  } as CSSProperties;
}

function BracketMark({ kind, atS, duration, dense, title, ghost, movable }: {
  kind: StripBracket["kind"]; atS: number; duration: number; dense: boolean; title?: string; ghost?: boolean; movable?: boolean;
}) {
  return <span aria-hidden="true" title={title}
    data-strip-bracket={ghost || movable ? undefined : kind} data-strip-ghost={ghost ? kind : undefined}
    // On a whole pixel: the closing mark is shifted by its own width, a layer that WebKit draws soft on a fraction.
    style={{ left: `round(${share(atS, duration)}%, 1px)` }}
    className={cn("absolute inset-y-0 border-y-2 border-cm-cyan",
      kind === "start" ? "border-l-2" : "-translate-x-full border-r-2",
      dense ? "w-[5px]" : "w-[7px]", (movable || ghost) && "pointer-events-none", ghost && "opacity-60")} />;
}

function bracketValueText({ kind, atS }: StripBracket, chips: readonly PartChip[]): string {
  const boundary = kind === "start" ? "start_s" : "end_s";
  const chip = chips.find(c => Math.abs(c[boundary] - atS) <= 0.001)
    ?? chips.find(c => atS >= c.start_s && atS <= c.end_s);
  const time = formatClock(atS);
  if (!chip) return time;
  const name = chip.part || chip.short;
  return `${name}${chip.bars > 0 ? ` ${chip.bars}` : ""} · ${time}`;
}

const DRAG_PX = 4;

function MovableBracket({ bracket, edges, chips, duration, dense, callbacks }: {
  bracket: StripBracket; edges: readonly number[]; chips: readonly PartChip[]; duration: number; dense: boolean; callbacks: Callbacks;
}) {
  const { kind, atS, label, locked } = bracket;
  // A lock keeps this element (and its focus) as a disabled slider that still swallows ←/→.
  const disabled = locked != null;
  const drag = useRef<{ id: number; x: number; startS: number; secondsPerPx: number } | null>(null);
  const [ghost, setGhost] = useState<number | null>(null);

  const target = (event: PointerEvent<HTMLDivElement>) => {
    const press = drag.current;
    if (!press || press.id !== event.pointerId || disabled) return null;
    const dx = event.clientX - press.x;
    return Math.abs(dx) < DRAG_PX ? press.startS : snapEdge(edges, press.startS + dx * press.secondsPerPx);
  };
  const drop = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.id !== event.pointerId) return;
    drag.current = null;
    setGhost(null);
  };
  const commit = (next: number) => {
    if (next !== atS) callbacks.current.onBracket?.(kind, next);
  };
  return <>
    <BracketMark kind={kind} atS={atS} duration={duration} dense={dense} movable />
    {!disabled && ghost != null && ghost !== atS && <BracketMark kind={kind} atS={ghost} duration={duration} dense={dense} ghost />}
    <div role="slider" tabIndex={0} data-strip-bracket={kind} aria-label={label} aria-disabled={disabled || undefined} title={locked}
      aria-valuemin={Math.round(Math.min(edges[0] ?? atS, atS))} aria-valuemax={Math.round(Math.max(edges[edges.length - 1] ?? atS, atS))}
      aria-valuenow={Math.round(atS)} aria-valuetext={bracketValueText(bracket, chips)}
      // The 16 px grab area stays inside the strip at its ends (a `[` at 0:00 sat half under a side column's handle).
      style={{ left: `clamp(8px, ${share(atS, duration)}%, calc(100% - 8px))` }}
      className={cn("absolute inset-y-0 w-4 -translate-x-1/2 touch-none", disabled ? "cursor-default" : "cursor-ew-resize", FOCUS)}
      onPointerDown={event => {
        event.stopPropagation();
        if (disabled || event.button !== 0 || event.ctrlKey || drag.current) return;
        const width = event.currentTarget.parentElement?.getBoundingClientRect().width ?? 0;
        if (width <= 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { id: event.pointerId, x: event.clientX, startS: atS, secondsPerPx: duration / width };
      }}
      onPointerMove={event => {
        const next = target(event);
        if (next != null) setGhost(next);
      }}
      onPointerUp={event => {
        const next = target(event);
        const start = drag.current?.startS;
        if (event.pointerType === "mouse") event.currentTarget.blur();
        drop(event);
        if (next != null && next !== start && edges.includes(next)) commit(next);
      }}
      onPointerCancel={drop} onLostPointerCapture={drop}
      onKeyDown={event => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
        event.stopPropagation();
        event.preventDefault();
        if (!disabled) commit(stepEdge(edges, atS, event.key === "ArrowRight" ? 1 : -1));
      }} />
  </>;
}

const NO_EDGES: readonly number[] = [];

const StripContent = memo(function StripContent({ chips, duration, width, playing, brackets, dense, edge, pickable, movable, callbacks }: {
  chips: readonly PartChip[]; duration: number; width: number; playing: number; brackets?: readonly StripBracket[];
  dense: boolean; edge?: PartStripProps["edge"]; pickable: boolean; movable: boolean; callbacks: Callbacks;
}) {
  const labels = useMemo(() => chipLabels(chips, width, duration), [chips, width, duration]);
  return <>
    {chips.map((chip, i) => {
      const on = i === playing;
      const attrs = {
        "data-part-chip": chip.kind,
        "data-playing": on ? "" : undefined,
        "aria-current": on ? "true" as const : undefined,
        style: chipStyle(chip, chip.end_s, duration, on),
        className: cn(LABEL, "border-transparent bg-clip-padding",
          dense ? "rounded-[3px]" : "rounded-[4px]",
          i < chips.length - 1 && (dense ? "border-r" : "border-r-2"),
          edge === "top" && "rounded-t-none", edge === "bottom" && "rounded-b-none",
          chip.unsure && "opacity-45",
          on ? "bg-[color-mix(in_srgb,var(--part)_35%,transparent)] text-cm-text shadow-[inset_0_0_0_1px_var(--part)]"
            : chip.name ? "bg-[color-mix(in_srgb,var(--part)_20%,transparent)]" : "bg-[color-mix(in_srgb,var(--part)_14%,transparent)]"),
      };
      const text = labels[i].span === 1 ? labels[i].text : "";
      if (!pickable) return <div key={i} {...attrs} aria-hidden="true">{text}</div>;
      const title = chipTitle(chip);
      return <button key={i} {...attrs} className={cn(attrs.className, "cursor-pointer", FOCUS)}
        type="button" tabIndex={-1} title={title} aria-label={title} onClick={event => {
          if (event.button !== 0 || event.ctrlKey) return;
          callbacks.current.onPick?.(chip, i);
          if (event.detail > 0) event.currentTarget.blur();
        }}>{text}</button>;
    })}
    {labels.map(({ text, span }, i) => {
      if (span <= 1) return null;
      const chip = chips[i];
      const lit = playing >= i && playing < i + span;
      return <span key={i} aria-hidden="true" data-strip-label
        style={chipStyle(chip, chips[i + span - 1].end_s, duration, lit)}
        className={cn(LABEL, "pointer-events-none", chip.unsure && "opacity-45", lit && "text-cm-text")}>
        {text}
      </span>;
    })}
    {brackets?.map(bracket => (bracket.locked == null && bracket.edges?.length) || (bracket.locked != null && movable)
      ? <MovableBracket key={bracket.kind} bracket={bracket} edges={bracket.locked == null ? bracket.edges ?? NO_EDGES : NO_EDGES}
        chips={chips} duration={duration} dense={dense} callbacks={callbacks} />
      : <BracketMark key={bracket.kind} kind={bracket.kind} atS={bracket.atS} duration={duration} dense={dense} title={bracket.locked} />)}
  </>;
});

/** Render for a known width, with the position line outside the memoised chips and brackets. */
export function PartStripView({
  chips, duration, positionS, positionLine = true, brackets, onBracket, onPick, dense = false, edge, label, width, rootRef,
}: PartStripProps & { width: number; rootRef?: Ref<HTMLDivElement> }) {
  const callbacks = useRef({ onBracket, onPick });
  useLayoutEffect(() => { callbacks.current = { onBracket, onPick }; }, [onBracket, onPick]);
  const hasChips = chips.length > 0 && Number.isFinite(duration) && duration > 0;
  const positioned = positionS != null && positionS >= 0 && positionS <= duration;
  const playing = hasChips && positioned ? chipIndexAt(chips, positionS) : -1;
  return <div ref={rootRef} role="group" aria-label={label} data-part-strip className="relative h-full">
    {hasChips && <StripContent chips={chips} duration={duration} width={width} playing={playing} brackets={brackets}
      dense={dense} edge={edge} pickable={onPick != null} movable={onBracket != null} callbacks={callbacks} />}
    {hasChips && positioned && positionLine && <span aria-hidden="true" data-strip-position
      style={{ left: `clamp(0px, calc(${share(positionS, duration)}% - 1px), calc(100% - 2px))` }}
      className="pointer-events-none absolute inset-y-0 w-0.5 bg-cm-text" />}
  </div>;
}

export const PartStrip = memo(function PartStrip(props: PartStripProps) {
  const root = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(element);
    setWidth(element.getBoundingClientRect().width);
    return () => observer.disconnect();
  }, []);
  return <PartStripView {...props} width={width} rootRef={root} />;
});
