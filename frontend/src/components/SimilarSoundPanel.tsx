import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { bpmColor } from "../lib/bpmColor";
import { keyColor } from "../lib/camelot";
import { cn } from "../lib/cn";
import { Ear, Play } from "../lib/icons";
import type { DeckId } from "../lib/player";
import {
  SIMILAR_HINT, SIMILAR_LIMIT, closenessText, emptySimilarText, similarReasons, type SimilarSoundResult,
} from "../lib/similarSound";
import type { Track } from "../lib/types";
import { styleKey } from "./RecommendationCard";
import { EmptyState } from "./ui/EmptyState";
import { KeyCodePill } from "./ui/KeyBadge";
import { LoadingLine } from "./ui/LoadingLine";
import { StatusBadge } from "./ui/StatusBadge";
import { SubstylePill } from "./ui/SubstylePill";
import { Tip } from "./ui/tooltip";

const DECK_BUTTON: Record<DeckId, string> = {
  A: "bg-cm-deck-a/12 text-cm-deck-a hover:bg-cm-deck-a/25",
  B: "bg-cm-deck-b/12 text-cm-deck-b hover:bg-cm-deck-b/25",
};

/**
 * «Παρόμοιος ήχος» (the Library drawer): the tracks whose sound (timbre and groove) is nearest to the selected
 * track's, from `GET /tracks/{id}/similar`. A row's title opens that track in the Library (and so the list follows
 * it); «A» / «B» load it paused on a deck and play auditions it, as the track card's buttons do.
 */
export default function SimilarSoundPanel({ seed, onOpen, onDeck, onPlay }: {
  seed: Track | null;
  onOpen: (trackId: number) => void;
  onDeck: (deck: DeckId, trackId: number) => void;
  onPlay: (trackId: number) => void;
}) {
  const [result, setResult] = useState<SimilarSoundResult | null>(null);
  const [failed, setFailed] = useState(false);
  const seedId = seed?.id;

  useEffect(() => {
    if (seedId == null) return;
    let live = true;
    setResult(null);
    setFailed(false);
    api.getSimilarSound(seedId, SIMILAR_LIMIT)
      .then(answer => { if (live) setResult(answer); })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [seedId]);

  if (!seed) {
    return (
      <div className="px-5 py-6">
        <EmptyState icon={Ear} title="Διάλεξε track">Διάλεξε ένα track στον πίνακα για να δεις ποια ακούγονται παρόμοια.</EmptyState>
      </div>
    );
  }
  const empty = result && emptySimilarText(result);
  return (
    <div className="space-y-4 px-5 pt-4 pb-8">
      <div>
        <p className="text-xs text-cm-muted">{SIMILAR_HINT}</p>
        <p className="mt-1 truncate text-ui font-semibold leading-5 text-cm-text" title={seed.title ?? seed.file_name}>
          {seed.title ?? seed.file_name}
        </p>
        <p className="truncate text-xs text-cm-muted">{seed.artist || "—"}</p>
      </div>
      {failed ? (
        <EmptyState icon={Ear} title="Δεν ήταν δυνατή η σύγκριση">Δοκίμασε ξανά σε λίγο.</EmptyState>
      ) : !result ? (
        <LoadingLine label="Σύγκριση ήχου…" />
      ) : empty ? (
        <EmptyState icon={Ear} title={empty.title}>{empty.body}</EmptyState>
      ) : (
        <ol data-similar-list className="divide-y divide-cm-border rounded-lg border border-cm-border">
          {result.items.map(item => {
            const reasons = similarReasons(item);
            const title = item.title || item.file_name || "χωρίς τίτλο";
            return (
              <li key={item.track_id} data-track-id={item.track_id} className="px-3 py-2.5">
                <div className="flex items-start gap-2">
                  <button type="button" onClick={() => onOpen(item.track_id)} title={`Άνοιγμα: ${title}`}
                    className="min-w-0 flex-1 cursor-pointer rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cm-cyan/60">
                    <span className="block truncate text-ui font-medium leading-5 text-cm-text hover:text-cm-cyan">{title}</span>
                    <span className="block truncate text-xs text-cm-muted">{item.artist || "—"}</span>
                  </button>
                  <div className="flex shrink-0 items-center gap-1">
                    {(["A", "B"] as const).map(deck => (
                      <Tip key={deck} text={`Φόρτωση στο Deck ${deck}`}>
                        <button type="button" onClick={() => onDeck(deck, item.track_id)} aria-label={`Φόρτωση στο Deck ${deck}: ${title}`}
                          className={cn("inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md font-mono text-2xs font-bold transition motion-safe:active:scale-95", DECK_BUTTON[deck])}>
                          {deck}
                        </button>
                      </Tip>
                    ))}
                    <Tip text="Ακρόαση">
                      <button type="button" onClick={() => onPlay(item.track_id)} aria-label={`Ακρόαση: ${title}`}
                        className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-full bg-cm-contrast/8 text-cm-muted transition hover:bg-cm-cyan/20 hover:text-cm-cyan motion-safe:active:scale-95">
                        <Play className="ml-0.5 h-3 w-3" />
                      </button>
                    </Tip>
                  </div>
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-2xs text-cm-muted">
                  {item.bpm && bpmColor(item.bpm)
                    ? <span data-bpm-pill style={{ backgroundColor: bpmColor(item.bpm) }} className="rounded-[5px] px-1.5 font-mono text-xs font-bold leading-[19px] tabular-nums text-black/85 light:text-white">{item.bpm.toFixed(0)} BPM</span>
                    : <span className="font-mono tabular-nums">{item.bpm ? `${item.bpm.toFixed(0)} BPM` : "— BPM"}</span>}
                  {item.key && keyColor(item.key) && <KeyCodePill keyText={item.key} />}
                  {item.style && <SubstylePill value={styleKey(item.style)} className="text-xs leading-[17px]" />}
                  {item.personal_status && item.personal_status !== "unknown" && <StatusBadge status={item.personal_status} />}
                </div>
                <p className="mt-1.5 text-2xs text-cm-faint">
                  {closenessText(item.percentile)}
                  {reasons.length > 0 && <span className="text-cm-cyan"> · {reasons.join(" · ")}</span>}
                </p>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
