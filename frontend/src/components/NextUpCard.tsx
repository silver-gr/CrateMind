import { bpmColor } from "../lib/bpmColor";
import { formatKey, keyColor, type KeyFormat } from "../lib/camelot";
import { cn } from "../lib/cn";
import { elapsedText } from "../lib/deckFacts";
import { countdown, DROP_TEXT, TARGET_TEXT } from "../lib/mixPoint";
import type { NextUpEntry } from "../lib/nextUpEntry";
import type { DeckId } from "../lib/player";
import { SECTION_LABELS } from "../lib/trackStructure";
import type { Recommendation } from "../lib/types";
import { Artwork } from "./ui/Artwork";
import { UNCERTAIN_KEY_TITLE } from "./ui/KeyBadge";
import { Tip } from "./ui/tooltip";

export const MATCH_TIP = "Μουσικό ταίριασμα: tempo, key και είδος";

export function nextUpTimingText(entry: NextUpEntry, target: DeckId) {
  const from = target === "A" ? "B" : "A";
  const { placement, run } = entry;
  const launch = countdown(entry.beatsToPress);
  const inRun = run.until === "end" ? "Τέλος αρχείου" : SECTION_LABELS[run.until];
  return `Cue ${elapsedText(placement.cue)} στο Deck ${target}. ${launch.lead} ${launch.count}${launch.unit ? ` ${launch.unit}` : ""} στο Deck ${from}, στο ${elapsedText(placement.pressAt)}. ${DROP_TEXT[placement.drop.kind]} στο ${elapsedText(placement.drop.time)} του Deck ${target} → ${TARGET_TEXT[placement.target.kind]} στο ${elapsedText(placement.target.time)} του Deck ${from}. Μετρημένο μπάσο για ${run.bars} bars έως «${inRun}». Με Sync στο Deck ${target}.`;
}

/** One suggestion with ordinary load and, when supported, its separate timed placement. */
export function NextUpCard({ rec, target, blocked, onLoad, keyFormat = "camelot", timed }: {
  rec: Recommendation; target: DeckId; blocked: boolean; onLoad: (rec: Recommendation) => void; keyFormat?: KeyFormat;
  timed?: { entry: NextUpEntry; replacing?: string | null; place: () => void };
}) {
  const key = rec.key ? formatKey(rec.key, null, keyFormat) : null;
  const title = rec.title || "χωρίς τίτλο";
  const artist = rec.artist || "—";
  const ordinary = (
    <button type="button" data-track-id={rec.track_id} data-next-up-card data-local-space aria-disabled={blocked || undefined}
      aria-label={`Φόρτωση στο Deck ${target}: ${artist} — ${title}`}
      onClick={e => { if (!e.ctrlKey) onLoad(rec); }}
      className={cn("flex h-9 min-w-0 flex-1 items-center gap-2 rounded-lg border border-cm-border bg-cm-bg-2/40 pr-2 pl-1 text-left transition-colors hover:border-[color-mix(in_oklch,var(--deck)_55%,transparent)] hover:bg-cm-contrast/6 focus-visible:outline-2 focus-visible:outline-cm-cyan",
        blocked && "opacity-55")}>
      <Artwork seed={rec.track_id} trackId={rec.track_id} size={28} delayMs={120} className={cn("size-7 shrink-0 rounded-md", timed && "@max-[242px]/suggestion:hidden")} />
      {/* Keep the name readable alongside a timed cue. Its tooltip includes the metrics that no longer fit. */}
      <span className="min-w-0 flex-1 overflow-hidden leading-tight">
        <span className="flex items-baseline gap-1.5">
          <span className="min-w-0 flex-1 truncate text-xs font-semibold text-cm-text" title={title}>{title}</span>
          <Tip text={MATCH_TIP}><span className={cn("shrink-0 font-mono text-2xs font-bold tabular-nums text-cm-cyan", timed && "@max-[200px]/suggestion:hidden")}>{rec.match != null ? `${Math.round(rec.match)}%` : "—"}</span></Tip>
        </span>
        <span className="flex items-baseline gap-1.5 text-2xs">
          <span className={cn("shrink-0 font-mono tabular-nums", timed && "@max-[162px]/suggestion:hidden")}>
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
  if (!timed || blocked) return ordinary;
  const { entry, place } = timed;
  const { placement } = entry;
  const launch = countdown(entry.beatsToPress);
  const replace = timed.replacing ? `Αντικατάσταση του «${timed.replacing}» στο Deck ${target}. ` : "";
  const metrics = [rec.bpm && `${Math.round(rec.bpm)} BPM`, key && `${key}${rec.key_uncertain ? "?" : ""}`,
    rec.match != null && `${Math.round(rec.match)}%`].filter(Boolean).join(" · ");
  const full = `${replace}${artist} — ${title}${metrics ? " · " + metrics : ""}. ${nextUpTimingText(entry, target)}`;
  const identity = `${entry.fold}:${placement.cue}:${placement.pressAt}:${placement.drop.time}:${placement.target.kind}:${placement.target.time}:${entry.run.bars}`;
  return (
    <div data-track-id={rec.track_id} className="@container/suggestion flex h-9 min-w-0 flex-1 items-stretch">
      {ordinary}
      <Tip text={full} key={identity}>
        <button type="button" data-next-up-entry data-local-space aria-label={`Φόρτωση με cue · ${full}`}
          onClick={e => { if (!e.ctrlKey) place(); }}
          className="ml-0.5 flex w-[76px] shrink-0 flex-col items-center justify-center overflow-hidden rounded-lg border border-cm-border bg-cm-bg-2/50 px-0.5 text-2xs leading-none tabular-nums text-cm-muted hover:border-[var(--deck)] hover:text-cm-text focus-visible:outline-2 focus-visible:outline-cm-cyan @max-[162px]/suggestion:w-16 @max-[162px]/suggestion:leading-tight @max-[130px]/suggestion:w-11">
          <span className="max-w-full truncate font-semibold text-cm-cyan">Cue <span className="@max-[130px]/suggestion:block">{elapsedText(placement.cue)}</span></span>
          <span className={cn("max-w-full truncate @max-[130px]/suggestion:hidden", launch.tone === "soon" && "text-cm-amber")}>{launch.unit ? `σε ${launch.count} ${launch.unit}` : launch.count}</span>
          <span className="max-w-full truncate @max-[162px]/suggestion:hidden">{entry.run.bars} bars · Sync</span>
        </button>
      </Tip>
    </div>
  );
}
