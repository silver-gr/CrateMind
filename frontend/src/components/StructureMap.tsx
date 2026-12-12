import { cn } from "../lib/cn";
import { SECTION_COLOR } from "../lib/sectionSpans";
import { Tip } from "./ui/tooltip";
import { formatBars, formatClock, mapBlocks, type StructureSection } from "../lib/trackStructure";

/** Measured, proportionally sized parts: a slim colour flag, the section's level below, and phrase/bass lines.
 * The detail map (`tips`) also prints names; narrow list maps keep their labels in a native title. */
export function StructureMap({ sections, duration, phrases, anchors, tips = false, className }: {
  sections: StructureSection[];
  duration: number;
  phrases?: readonly number[];
  anchors?: readonly number[];
  tips?: boolean;
  className?: string;
}) {
  const blocks = mapBlocks(sections, duration);
  const strong = new Set(anchors);
  return (
    <div role="img" aria-label="Δομή track: μέρη, αλλαγές ήχου και γραμμές φράσεων" className={cn("relative w-full overflow-hidden rounded-md border border-cm-border bg-cm-bg-2", className)}>
      {blocks.map((b, i) => {
        const label = `${b.name}${b.detail && b.detail !== b.name ? ` · ${b.detail}` : ""} · ${formatClock(b.start_s)} · ${formatBars(b.beats)}`;
        const block = (
          <div key={i} title={tips ? undefined : label} data-section-kind={b.kind}
            className="@container/part absolute inset-y-0 overflow-hidden border-r border-cm-bg/70 last:border-r-0"
            style={{ left: `${b.left * 100}%`, width: `${b.width * 100}%`, color: SECTION_COLOR[b.kind] }}>
            <span aria-hidden className="absolute inset-x-0 top-0 h-[3px] bg-current" />
            <span aria-hidden className={cn("absolute inset-x-0 bottom-0 border-t border-current bg-current", b.kind === "buildup" && "border-dashed")}
              style={{ height: `${Math.round((0.2 + 0.6 * Math.max(0, Math.min(1, b.level))) * 100)}%`, opacity: b.bass ? 0.22 : 0.1 }} />
            {tips && (
              <span aria-hidden className="absolute inset-x-0 top-2 px-1">
                <span className="hidden truncate text-2xs font-semibold leading-4 @[3.75rem]/part:block">
                  {b.kind === "breakdown" && b.name === "Breakdown"
                    ? <><span className="@[4.75rem]/part:hidden">Down</span><span className="hidden @[4.75rem]/part:inline">Breakdown</span></> : b.name}
                </span>
                <span className="hidden whitespace-nowrap font-mono text-2xs leading-4 text-cm-muted tabular-nums @[3.75rem]/part:block">{formatBars(b.beats)}</span>
                <span className="hidden text-center font-mono text-2xs tabular-nums @[1.75rem]/part:block @[3.75rem]/part:hidden">{formatBars(b.beats).split(" ")[0]}</span>
              </span>
            )}
          </div>
        );
        return tips ? <Tip key={i} text={label}>{block}</Tip> : block;
      })}
      {duration > 0 && phrases?.map(t => (
        <span key={t} aria-hidden className={cn("pointer-events-none absolute bottom-0 w-px", strong.has(t) ? "h-3/5 bg-cm-text/65" : "h-1/4 bg-cm-text/20")}
          style={{ left: `${Math.min(100, (t / duration) * 100)}%` }} />
      ))}
    </div>
  );
}
