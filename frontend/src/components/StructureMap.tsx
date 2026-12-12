import { cn } from "../lib/cn";
import { PART_SHORT } from "../lib/phraseBlocks";
import { SECTION_COLOR } from "../lib/sectionSpans";
import { Tip } from "./ui/tooltip";
import { formatBars, formatClock, mapBlocks, type MapBlock, type StructureSection } from "../lib/trackStructure";

/** The same level samples as the library waveform. Each column takes the colour of the part at its centre. */
function PartWave({ levels, blocks }: { levels: Uint8Array; blocks: MapBlock[] }) {
  const peak = levels.reduce((max, v) => Math.max(max, v), 1);
  let index = 0;
  return (
    <svg aria-hidden data-part-wave viewBox={`0 0 ${levels.length} 100`} preserveAspectRatio="none"
      className="pointer-events-none absolute inset-x-0 top-2 h-[calc(100%-2.5rem)] w-full">
      {Array.from(levels, (v, i) => {
        while (index + 1 < blocks.length && blocks[index + 1].left <= (i + 0.5) / levels.length) index++;
        const h = 100 * v / peak;
        return <rect key={i} x={i + 0.13} width={0.74} y={(100 - h) / 2} height={h} fill={SECTION_COLOR[blocks[index].kind]} />;
      })}
    </svg>
  );
}

/** List rows are passive level maps. The detail view can select a part without moving either deck. */
export function StructureMap({ sections, duration, phrases, anchors, tips = false, className, levels, selection }: {
  sections: StructureSection[];
  duration: number;
  phrases?: readonly number[];
  anchors?: readonly number[];
  tips?: boolean;
  className?: string;
  levels?: Uint8Array;
  selection?: { index: number; onSelect(index: number): void };
}) {
  const blocks = mapBlocks(sections, duration);
  const strong = new Set(anchors);
  const wave = tips && blocks.length > 0 && levels?.some(v => v > 0) ? levels : null;
  return (
    <div role={selection ? "radiogroup" : "img"} aria-label={selection ? "Επιλογή μέρους του track" : "Δομή track: μέρη, αλλαγές ήχου και γραμμές φράσεων"}
      className={cn("relative w-full overflow-hidden rounded-md border border-cm-border bg-cm-bg-2", className)}>
      {wave && <PartWave levels={wave} blocks={blocks} />}
      {blocks.map((b, i) => {
        const label = `${b.name}${b.detail && b.detail !== b.name ? ` · ${b.detail}` : ""} · ${formatClock(b.start_s)} · ${formatBars(b.beats)}`;
        const picked = selection?.index === i;
        const style = { left: `${b.left * 100}%`, width: `${b.width * 100}%`, color: SECTION_COLOR[b.kind] };
        const box = "@container/part absolute inset-y-0 overflow-hidden";
        if (!tips) return (
          <span key={i} title={label} data-section-kind={b.kind} className={cn(box, "border-r border-cm-bg/70")} style={style}>
            <span aria-hidden className="absolute inset-0 bg-current opacity-10" />
            <span aria-hidden className="absolute inset-x-0 bottom-0 border-t border-current bg-current"
              style={{ height: `${20 + 60 * Math.max(0, Math.min(1, b.level))}%`, opacity: b.bass ? 0.85 : 0.45 }} />
          </span>
        );
        const bars = formatBars(b.beats).split(" ")[0];
        const caption = b.detail && b.name === blocks[i - 1]?.name ? b.detail : b.name;
        const short = caption === b.detail ? null : PART_SHORT[b.kind];
        const long = caption.length >= 9;
        const body = (
          <>
            {!wave && <span aria-hidden className="absolute inset-x-0 top-2 bottom-8 border-r border-cm-bg">
              <span className={cn("absolute inset-x-0 bottom-0 border-t border-current bg-current", b.kind === "buildup" && "border-dashed")}
                style={{ height: `${20 + 75 * Math.max(0, Math.min(1, b.level))}%`, opacity: b.bass ? 0.72 : 0.4 }} />
            </span>}
            <span aria-hidden className={cn("absolute inset-x-0 bottom-0.5 mr-px flex h-6 items-center justify-center gap-1 overflow-hidden rounded-[4px] bg-current/12 px-0.5 text-2xs font-semibold whitespace-nowrap tabular-nums",
              picked && "bg-current/25")}>
              <span className={cn("hidden truncate", long ? "@[4.75rem]/part:block" : "@[3.75rem]/part:block", picked && "text-cm-text")}>{caption}</span>
              <span className={cn("hidden", long ? "@[4.75rem]/part:hidden" : "@[3.75rem]/part:hidden", short === "Drop" ? "@[2rem]/part:block" : "@[2.5rem]/part:block", picked && "text-cm-text")}>{short ?? bars}</span>
              <span className={cn("hidden @[1.25rem]/part:block @[6rem]/part:block", short === "Drop" ? "@[2rem]/part:hidden" : "@[2.5rem]/part:hidden", picked && "text-cm-text")}>{bars}</span>
            </span>
          </>
        );
        return (
          <Tip key={i} text={label}>
            {selection ? (
              <button type="button" role="radio" aria-label={label} aria-checked={picked} tabIndex={picked ? 0 : -1} data-section-kind={b.kind} style={style}
                onKeyDown={event => {
                  const next = event.key === "ArrowRight" || event.key === "ArrowDown" ? (i + 1) % blocks.length
                    : event.key === "ArrowLeft" || event.key === "ArrowUp" ? (i + blocks.length - 1) % blocks.length
                    : event.key === "Home" ? 0 : event.key === "End" ? blocks.length - 1 : null;
                  if (next == null || event.altKey || event.ctrlKey || event.metaKey) return;
                  event.preventDefault();
                  selection.onSelect(next);
                  event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[next]?.focus();
                }}
                onClick={() => selection.onSelect(i)}
                className={cn(box, "cursor-pointer hover:bg-current/10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-cm-cyan",
                  picked && "bg-current/10 shadow-[inset_2px_0_currentColor,inset_0_2px_currentColor,inset_-2px_0_currentColor]")}>
                {body}
              </button>
            ) : <div data-section-kind={b.kind} className={box} style={style}>{body}</div>}
          </Tip>
        );
      })}
      {duration > 0 && phrases?.map(t => (
        <span key={t} aria-hidden className={cn("pointer-events-none absolute bottom-7 w-px", strong.has(t) ? "h-[calc(100%-1.75rem)] bg-cm-text/70" : "h-2 bg-cm-text/40")}
          style={{ left: `${Math.min(100, (t / duration) * 100)}%` }}>
          {strong.has(t) && <span className="absolute -left-1 top-0 h-1.5 w-[9px] bg-cm-text [clip-path:polygon(0_0,100%_0,50%_100%)]" />}
        </span>
      ))}
    </div>
  );
}
