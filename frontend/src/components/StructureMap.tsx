import { cn } from "../lib/cn";
import { Tip } from "./ui/tooltip";
import { formatBars, formatClock, mapBlocks, sectionNames, type StructureSection } from "../lib/trackStructure";

/**
 * A track's sections along its length: a filled block where the bass plays, a dimmer one with a dashed edge for a
 * build-up, a hollow one where the bass does not play, each as tall as that part is loud. With `phrases`, a hairline at every phrase line and a stronger one where the bass comes in.
 * Each part names itself («Break · 5:36 · 8 bars»): in the app's tooltip with `tips` (the one large map of the detail panel),
 * else in a native `title` (the list's hundred small maps sit in rows a sweeping pointer crosses).
 */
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
  const names = sectionNames(sections);
  return (
    <div role="img" aria-label="Δομή κομματιού: μέρη με και χωρίς μπάσο, και build-ups" className={cn("relative w-full overflow-hidden rounded-md border border-cm-border bg-cm-contrast/5", className)}>
      {blocks.map((b, i) => {
        const label = `${names[i]} · ${formatClock(sections[i].start_s)} · ${formatBars(sections[i].beats)}`;
        const block = (
          <div key={i} title={tips ? undefined : label}
            className="absolute bottom-0 px-px" style={{ left: `${b.left * 100}%`, width: `${b.width * 100}%`, height: `${Math.round((0.3 + 0.7 * b.level) * 100)}%` }}>
            <div className={cn("size-full rounded-[3px]", b.kind === "buildup" ? "border border-dashed border-cm-cyan/70 bg-cm-cyan/25"
              : b.bass ? "bg-cm-cyan/65" : "border border-cm-contrast/25 bg-cm-contrast/8")} />
          </div>
        );
        return tips ? <Tip key={i} text={label}>{block}</Tip> : block;
      })}
      {duration > 0 && phrases?.map(t => (
        <span key={t} aria-hidden className={cn("pointer-events-none absolute inset-y-0 w-px", strong.has(t) ? "bg-cm-text/75" : "bg-cm-text/25")}
          style={{ left: `${Math.min(100, (t / duration) * 100)}%` }} />
      ))}
    </div>
  );
}
