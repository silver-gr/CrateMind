import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { ANALYSIS_FINISHED } from "../lib/bpmUpdates";
import { bpmColor } from "../lib/bpmColor";
import { keyColor } from "../lib/camelot";
import { cn } from "../lib/cn";
import { Ear, Play } from "../lib/icons";
import { TRACKS_REMOVED, type TracksRemovedDetail } from "../lib/libraryRemoval";
import type { DeckId } from "../lib/player";
import { usePref } from "../lib/prefs";
import {
  SIMILAR_HINT, SIMILAR_LIMIT, closenessText, emptySimilarText, similarReasons, type SimilarSoundResult,
} from "../lib/similarSound";
import type { Track } from "../lib/types";
import { styleKey } from "./RecommendationCard";
import { EmptyState } from "./ui/EmptyState";
import { KeyCodePill } from "./ui/KeyBadge";
import { LoadingLine } from "./ui/LoadingLine";
import { SmartChip } from "./ui/SmartChip";
import { StatusBadge } from "./ui/StatusBadge";
import { SubstylePill } from "./ui/SubstylePill";
import { Tip } from "./ui/tooltip";
import { Button } from "@/components/ui/button";

const DECK_BUTTON: Record<DeckId, string> = {
  A: "bg-cm-deck-a/12 text-cm-deck-a hover:bg-cm-deck-a/25",
  B: "bg-cm-deck-b/12 text-cm-deck-b hover:bg-cm-deck-b/25",
};

/** «Ταξινόμηση της λίστας»: the drawer's button that orders the Library by the shown track's sound. */
export function SimilarSortButton({ pressed, onClick }: { pressed: boolean; onClick: () => void }) {
  return (
    <Button type="button" size="xs" variant={pressed ? "soft" : "outline"} aria-pressed={pressed} onClick={onClick} className="mt-2">
      Ταξινόμηση της λίστας
    </Button>
  );
}

/**
 * «Παρόμοιος ήχος» (the Library drawer): the tracks whose sound (timbre and groove) is nearest to the selected
 * track's, from `GET /tracks/{id}/similar`. A row's title opens that track in the Library (and so the list follows
 * it); «A» / «B» load it paused on a deck and play auditions it, as the track card's buttons do.
 */
export default function SimilarSoundPanel({ seed, onOpen, onDeck, onPlay, onSortList, sortedBy }: {
  seed: Track | null;
  onOpen: (trackId: number) => void;
  onDeck: (deck: DeckId, trackId: number) => void;
  onPlay: (trackId: number) => void;
  /** «Ταξινόμηση της λίστας»: order the Library by this track's sound (a second press clears; the Library's handler). */
  onSortList?: (track: Track) => void;
  /** The track the Library's list is ordered by, when it is ordered by a track's sound. */
  sortedBy?: number | null;
}) {
  const [result, setResult] = useState<SimilarSoundResult | null>(null);
  const [failed, setFailed] = useState(false);
  const [keyFormat] = usePref("keyFormat");
  // The Library's selection is null while the next track loads: keep the last track meanwhile, as Flow Finder does,
  // so the drawer never flashes «Διάλεξε κομμάτι» on a click.
  const [shown, setShown] = useState<Track | null>(seed);
  if (seed && seed !== shown) setShown(seed);
  const seedId = shown?.id;
  // Asked again after an analysis (vectors may have been measured) and after a removal (a neighbour may be gone).
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const again = () => setVersion(v => v + 1);
    const removed = (event: Event) => {
      const ids = (event as CustomEvent<TracksRemovedDetail>).detail?.trackIds ?? [];
      setShown(current => current && ids.includes(current.id) ? null : current);
      again();
    };
    window.addEventListener(ANALYSIS_FINISHED, again);
    window.addEventListener(TRACKS_REMOVED, removed);
    return () => {
      window.removeEventListener(ANALYSIS_FINISHED, again);
      window.removeEventListener(TRACKS_REMOVED, removed);
    };
  }, []);

  useEffect(() => {
    if (seedId == null) return;
    let live = true;
    setFailed(false);
    api.getSimilarSound(seedId, SIMILAR_LIMIT)
      .then(answer => { if (live) setResult(answer); })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [seedId, version]);

  // A refresh keeps the rows on screen; another track's answer is never shown under this one's title.
  const current = result && result.track_id === seedId ? result : null;
  if (!shown) {
    return (
      <div className="px-5 py-6">
        <EmptyState icon={Ear} title="Διάλεξε κομμάτι">Διάλεξε ένα κομμάτι στον πίνακα για να δεις ποια ακούγονται παρόμοια.</EmptyState>
      </div>
    );
  }
  const empty = current && emptySimilarText(current);
  const seedTitle = shown.title || shown.file_name || "χωρίς τίτλο";
  return (
    <div className="space-y-4 px-5 pt-4 pb-8">
      <div>
        <p className="text-xs text-cm-muted">{SIMILAR_HINT}</p>
        <p className="mt-1 truncate text-ui font-semibold leading-5 text-cm-text" title={seedTitle}>
          {seedTitle}
        </p>
        <p className="truncate text-xs text-cm-muted">{shown.artist || "—"}</p>
        {onSortList && current?.measured && <SimilarSortButton pressed={sortedBy === seedId} onClick={() => onSortList(shown)} />}
      </div>
      {failed ? (
        <EmptyState icon={Ear} title="Δεν ήταν δυνατή η σύγκριση">Δοκίμασε ξανά σε λίγο.</EmptyState>
      ) : !current ? (
        <LoadingLine label="Σύγκριση ήχου…" />
      ) : empty ? (
        <EmptyState icon={Ear} title={empty.title}>{empty.body}</EmptyState>
      ) : (
        <ol data-similar-list className="divide-y divide-cm-border rounded-lg border border-cm-border">
          {current.items.map(item => {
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
                  {item.key && (keyColor(item.key)
                    ? <KeyCodePill keyText={item.key} uncertain={item.key_uncertain} format={keyFormat} />
                    : <SmartChip tone="violet" className="px-1.5 py-0 font-mono text-2xs">{item.key}</SmartChip>)}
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
