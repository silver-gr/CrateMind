import { memo, useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type Ref } from "react";
import { PHRASE_BLOCKS_HEIGHT } from "../lib/deckView";
import { blockLabels, type PhraseBlock, type PhraseBlocks } from "../lib/phraseBlocks";
import { seekToBlock } from "../lib/phraseBlockSeek";
import type { DeckId } from "../lib/player";
import { SECTION_COLOR } from "../lib/sectionSpans";
import { cn } from "../lib/cn";

const clock = (seconds: number) => {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
const barsText = (n: number) => `${n} ${n === 1 ? "bar" : "bars"}`;
const UNSURE = "η δομή δεν είναι σίγουρη";
/** What the row says when a track has no blocks (a structure still loading says nothing). */
export const BLOCKS_MISSING_TEXT = { structure: "χωρίς μετρημένη δομή", grid: "χρειάζεται beatgrid" } as const;

export type PhraseBlockRowProps = {
  deck: DeckId;
  /** The deck's phrase blocks (memoised by the caller), null when it has none. */
  pb: PhraseBlocks | null;
  duration: number;
  /** The block the playhead is in (`blockIndexAt`): -1 before the first, `blocks.length` past the last. */
  active: number;
  /** The structure is still loading: an empty row. */
  loading: boolean;
  /** Why there are no blocks (`blocksMissing`). */
  missing: "structure" | "grid" | null;
};

/** «Drop · 16 bars · 2:31 · κλικ: πήγαινε εκεί» and «Drop, φράση 2 από 5, 16 bars, 2:31». */
function blockTexts(pb: PhraseBlocks, b: PhraseBlock) {
  const own = pb.blocks.filter(x => x.part === b.part);
  const at = own.indexOf(b) + 1;
  const time = clock(b.start_s);
  return {
    title: [b.name, ...(b.detail && b.detail !== b.name ? [b.detail] : []), barsText(b.bars), time, ...(pb.unsure ? [UNSURE] : []), "κλικ: πήγαινε εκεί"].join(" · "),
    label: `${b.name}${b.detail && b.detail !== b.name ? `, ${b.detail}` : ""}, φράση ${at} από ${own.length}, ${barsText(b.bars)}, ${time}`,
  };
}

/** The row as drawn for a given width (px): one box per block, placed by its share of the duration. */
export function PhraseBlockRowView({ deck, pb, duration, active, loading, missing, width, rootRef }: PhraseBlockRowProps & { width: number; rootRef?: Ref<HTMLDivElement> }) {
  const whole = duration > 0 ? duration : pb?.blocks[pb.blocks.length - 1]?.end_s ?? 0;
  const labels = useMemo(() => (pb && whole > 0 ? blockLabels(pb, width, whole) : []), [pb, width, whole]);
  const share = (t: number) => (Math.max(0, Math.min(whole, t)) / whole) * 100;
  const click = (e: MouseEvent<HTMLButtonElement>, b: PhraseBlock) => {
    if (e.ctrlKey) return;                                  // a Control-click is the deck menu's
    seekToBlock(deck, b.start_s);
    if (e.detail > 0) e.currentTarget.blur();               // a mouse click must not keep focus: Space stays the transport toggle
  };
  const blocks = pb && whole > 0 && !loading ? pb.blocks : [];
  return (
    <div ref={rootRef} role="group" aria-label={`Φράσεις, Deck ${deck}`} data-phrase-blocks={deck}
      className={cn("-mx-2 w-[calc(100%+1rem)] shrink-0 pt-[2px]", pb?.unsure && blocks.length > 0 && "opacity-45")}
      style={{ height: PHRASE_BLOCKS_HEIGHT }}>
      <div className="relative h-full">
        {blocks.map((b, i) => {
          const label = labels[i] ?? { text: "", span: 1 };
          const on = i === active;
          const texts = blockTexts(pb!, b);
          return (
            <button key={b.index} type="button" tabIndex={-1} data-phrase-block={b.kind} data-active={on ? "" : undefined} aria-current={on ? "true" : undefined}
              title={texts.title} aria-label={texts.label} onClick={e => click(e, b)}
              style={{ "--part": SECTION_COLOR[b.kind], left: `${share(b.start_s)}%`, width: `${share(b.end_s) - share(b.start_s)}%` } as CSSProperties}
              className={cn("absolute inset-y-0 flex cursor-pointer items-center justify-center overflow-hidden whitespace-nowrap rounded-[4px] border-r border-transparent bg-clip-padding text-2xs font-semibold leading-none tabular-nums focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-cm-text",
                on ? "bg-[color-mix(in_srgb,var(--part)_35%,transparent)] text-cm-text shadow-[inset_2px_0_var(--part),inset_0_0_0_1px_var(--part)]"
                  : cn(b.first ? "bg-[color-mix(in_srgb,var(--part)_18%,transparent)]" : "bg-[color-mix(in_srgb,var(--part)_11%,transparent)]",
                    "text-[color-mix(in_srgb,var(--part)_84%,var(--color-cm-text))] hover:bg-[color-mix(in_srgb,var(--part)_25%,transparent)] hover:text-cm-text"))}>
              {label.span === 1 ? label.text : ""}
            </button>
          );
        })}
        {/* A part's name too wide for its first block runs over the part's next blocks, as one label laid over them. */}
        {blocks.map((b, i) => {
          const label = labels[i];
          if (!label || label.span <= 1 || !label.text) return null;
          const last = blocks[i + label.span - 1] ?? b;
          const lit = active >= i && active < i + label.span;
          return (
            <span key={`label-${b.index}`} aria-hidden data-phrase-label
              style={{ "--part": SECTION_COLOR[b.kind], left: `${share(b.start_s)}%`, width: `calc(${share(last.end_s) - share(b.start_s)}% - 1px)` } as CSSProperties}
              className={cn("pointer-events-none absolute inset-y-0 flex items-center justify-center overflow-hidden whitespace-nowrap text-2xs font-semibold leading-none",
                lit ? "text-cm-text" : "text-[color-mix(in_srgb,var(--part)_84%,var(--color-cm-text))]")}>
              {label.text}
            </span>
          );
        })}
        {!loading && blocks.length === 0 && missing && (
          <span className="absolute inset-0 flex items-center justify-center text-legend text-cm-faint">{BLOCKS_MISSING_TEXT[missing]}</span>
        )}
      </div>
    </div>
  );
}

/**
 * «Γραμμή φράσεων»: under a deck's seek overview, one box per phrase block (mostly 16 bars), in its part's colour; a part's
 * first box is stronger and carries the part's name where it fits (shortened, or run
 * over the part's next boxes); the box the playhead is in is lit. A click moves the deck to the block's start
 * (`seekToBlock`). It re-renders only when its active block, blocks or width change: never per frame, and it is given no
 * time. Before the first block the row's start is empty; a track without blocks says why, faintly.
 */
export const PhraseBlockRow = memo(function PhraseBlockRow(props: PhraseBlockRowProps) {
  const root = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const measure = () => {
      const next = Math.round(element.getBoundingClientRect().width);
      setWidth(previous => (previous === next ? previous : next));
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    return () => observer.disconnect();
  }, []);
  return <PhraseBlockRowView {...props} width={width} rootRef={root} />;
});
