import { bpmColor } from "../lib/bpmColor";
import { formatKey, keyColor, type KeyFormat } from "../lib/camelot";
import { cn } from "../lib/cn";
import type { DeckId } from "../lib/player";
import type { Recommendation } from "../lib/types";
import { Artwork } from "./ui/Artwork";
import { UNCERTAIN_KEY_TITLE } from "./ui/KeyBadge";
import { Tip } from "./ui/tooltip";

export const MATCH_TIP = "Μουσικό ταίριασμα: tempo, key και είδος";

/** One suggestion: cover, then title and match over BPM, key and artist. */
export function NextUpCard({ rec, target, blocked, onLoad, keyFormat = "camelot" }: { rec: Recommendation; target: DeckId; blocked: boolean; onLoad: (rec: Recommendation) => void; keyFormat?: KeyFormat }) {
  const key = rec.key ? formatKey(rec.key, null, keyFormat) : null;
  const title = rec.title || "χωρίς τίτλο";
  const artist = rec.artist || "—";
  return (
    <button type="button" data-track-id={rec.track_id} data-next-up-card aria-disabled={blocked || undefined}
      aria-label={`Φόρτωση στο Deck ${target}: ${artist} — ${title}`}
      onClick={e => { if (!e.ctrlKey) onLoad(rec); }}
      className={cn("flex h-9 min-w-0 flex-1 items-center gap-2 rounded-lg border border-cm-border bg-cm-bg-2/40 pr-2 pl-1 text-left transition-colors hover:border-[color-mix(in_oklch,var(--deck)_55%,transparent)] hover:bg-cm-contrast/6 focus-visible:outline-2 focus-visible:outline-cm-cyan",
        blocked && "opacity-55")}>
      <Artwork seed={rec.track_id} trackId={rec.track_id} size={28} delayMs={120} className="size-7 shrink-0 rounded-md" />
      {/* Title and match on the first line; BPM, key and artist on the second, so a narrow card truncates the names, never the numbers. */}
      <span className="min-w-0 flex-1 leading-tight">
        <span className="flex items-baseline gap-1.5">
          <span className="min-w-0 flex-1 truncate text-xs font-semibold text-cm-text" title={title}>{title}</span>
          <Tip text={MATCH_TIP}><span className="shrink-0 font-mono text-2xs font-bold tabular-nums text-cm-cyan">{rec.match != null ? `${Math.round(rec.match)}%` : "—"}</span></Tip>
        </span>
        <span className="flex items-baseline gap-1.5 text-2xs">
          <span className="shrink-0 font-mono tabular-nums">
            <span style={{ color: bpmColor(rec.bpm) }} className={bpmColor(rec.bpm) ? undefined : "text-cm-muted"}>{rec.bpm ? rec.bpm.toFixed(0) : "—"}</span>
            {key && <> {rec.key_uncertain
              ? <Tip text={UNCERTAIN_KEY_TITLE}><span style={{ color: keyColor(rec.key) }}>{`${key}?`}</span></Tip>
              : <span style={{ color: keyColor(rec.key) }}>{key}</span>}</>}
          </span>
          <span className="min-w-0 flex-1 truncate text-cm-muted" title={artist}>{artist}</span>
        </span>
      </span>
    </button>
  );
}
