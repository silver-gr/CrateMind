import type { MouseEvent } from "react";
import { toast } from "sonner";
import { cn } from "../../lib/cn";
import { SkipForward, SlidersHorizontal } from "../../lib/icons";
import { moveLiveBracket, useLiveSample, useLiveSaving, useStableBrackets } from "../../lib/mix/liveBrackets";
import { getMixSession, mixClock, mixOutPlaying, skipToTransition, useMixSession } from "../../lib/mix/mixSession";
import {
  MIX_VIEW_COPY, mixNowState, mixViewModel, mixViewPair, showsMixViewSession, type MixViewModel, type MixViewRow,
} from "../../lib/mix/mixView";
import { useMixEdit } from "../../lib/mix/mixViewOpener";
import { useTrackStructureState } from "../../lib/trackStructureStore";
import type { Track } from "../../lib/types";
import { usePartChips } from "../../lib/usePartChips";
import { PartStrip, type PartStripProps } from "../structure/PartStrip";
import { Artwork } from "../ui/Artwork";
import { Button } from "../ui/button";
import { Tip } from "../ui/tooltip";

const ROOT = "@container/mixview flex min-h-0 flex-1 flex-col overflow-y-auto";
const ROW = "grid shrink-0 grid-cols-[1rem_minmax(0,1fr)] items-center gap-2";
const percent = (share: number) => `${share * 100}%`;
const trackCaption = (track: Track) => [track.title || track.file_name, track.artist].filter(Boolean).join(" — ");

function MixTitle({ label, caption }: { label: string; caption: string }) {
  return <div className="min-w-0 flex-1">
    <div className="micro-caption text-cm-faint">{label}</div>
    <div title={caption} className="truncate text-xs font-medium text-cm-text">{caption}</div>
  </div>;
}

function MixRow({ row, incoming = false, onBracket }: {
  row: MixViewRow; incoming?: boolean; onBracket?: PartStripProps["onBracket"];
}) {
  const { deck, duration, chips, message, positionS, band } = row;
  const label = row.bracket?.label;
  const brackets = useStableBrackets(row.bracket);
  return <div className={ROW} data-mix-view-row={incoming ? "next" : "playing"} data-deck={deck}>
    <span className={cn("text-center font-mono text-2xs font-semibold", deck === "A" ? "text-cm-deck-a" : "text-cm-deck-b")}>{deck}</span>
    <div className="relative h-7 min-w-0">
      {band && <span aria-hidden="true" data-mix-view-band
        className="pointer-events-none absolute inset-y-0 border-x border-cm-cyan/60 bg-cm-cyan/15"
        style={{ left: percent(band.start), right: percent(1 - band.end) }} />}
      {message && <span className="flex h-full items-center text-2xs text-cm-muted">{message}</span>}
      {label && <span className="sr-only">{label}</span>}
      {chips.length > 0 && <PartStrip chips={chips} duration={duration} positionS={positionS} brackets={brackets}
        onBracket={row.bracket ? onBracket : undefined}
        edge={incoming ? "top" : "bottom"} label={incoming ? MIX_VIEW_COPY.inParts : MIX_VIEW_COPY.outParts} />}
    </div>
  </div>;
}

function MixLink({ span }: { span: { from: number; to: number } | null }) {
  return <div aria-hidden="true" className="relative ml-6 h-4 shrink-0">
    {span && <div data-mix-view-link className="pointer-events-none absolute inset-0">
      <span className="absolute top-0 h-1/2 border-l border-dashed border-cm-cyan/60" style={{ left: percent(span.from) }} />
      <span className="absolute top-1/2 border-t border-dashed border-cm-cyan/60"
        style={{ left: percent(Math.min(span.from, span.to)), width: percent(Math.abs(span.from - span.to)) }} />
      <span className="absolute bottom-0 h-1/2 border-l border-dashed border-cm-cyan/60" style={{ left: percent(span.to) }} />
    </div>}
  </div>;
}

export function MixViewBody({ model, onMixNow, onEdit, onBracket }: {
  model: MixViewModel; onMixNow: () => void; onEdit?: (() => void) | null; onBracket?: PartStripProps["onBracket"];
}) {
  if (model.state === "empty") return <div role="region" aria-label={MIX_VIEW_COPY.title} className={ROOT}>
    <p className="px-3 py-2 text-xs text-cm-muted">{MIX_VIEW_COPY.empty}</p>
  </div>;

  function blurMouse(event: MouseEvent<HTMLButtonElement>) {
    if (event.detail > 0) event.currentTarget.blur();
  }

  return <div role="region" aria-label={MIX_VIEW_COPY.title} className={ROOT}>
    <div className="shrink-0 px-3 py-2">
      <header className="mb-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
        <div className="flex min-w-0 flex-1 basis-44 gap-3">
          <MixTitle label={MIX_VIEW_COPY.now} caption={trackCaption(model.playing.track)} />
          <MixTitle label={MIX_VIEW_COPY.next} caption={model.next ? trackCaption(model.next.track) : model.nextMessage} />
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          {model.canEdit && onEdit && <Button data-local-space type="button" variant="ghost" size="xs"
            onClick={event => { blurMouse(event); onEdit(); }}>
            <SlidersHorizontal aria-hidden="true" />{MIX_VIEW_COPY.edit}
          </Button>}
          {model.state === "mixing" ? <div className="relative overflow-hidden rounded-md border border-cm-cyan/30 px-2 py-1 text-xs text-cm-cyan"
            role={model.progress == null ? undefined : "progressbar"} aria-label={model.progress == null ? undefined : MIX_VIEW_COPY.mixing}
            aria-valuenow={model.progress == null ? undefined : Math.round(model.progress * 100)}>
            {model.progress != null && <span aria-hidden="true" className="absolute inset-y-0 left-0 bg-cm-cyan/15"
              style={{ width: percent(model.progress) }} />}
            <span className="relative">{MIX_VIEW_COPY.mixing}</span>
          </div> : <Tip text={model.mixNowTip}>
            <Button data-local-space type="button" variant="soft" size="xs" aria-disabled={!model.canMixNow}
              className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:active:scale-100"
              onClick={event => { blurMouse(event); if (model.canMixNow) onMixNow(); }}>
              <SkipForward aria-hidden="true" />{MIX_VIEW_COPY.mixNow}
            </Button>
          </Tip>}
        </div>
      </header>
      <MixRow row={model.playing} onBracket={onBracket} />
      {model.next && <>
        <MixLink span={model.linkSpan} />
        <MixRow row={model.next} incoming onBracket={onBracket} />
      </>}
      {model.covers.length > 0 && <div data-mix-view-covers className="ml-6 mt-2 hidden gap-1.5 @min-[40rem]/mixview:flex">
        {model.covers.map((track, i) => <div key={`${track.id}-${i}`} title={trackCaption(track)}>
          <Artwork seed={track.id} revision={track.modified_time} size={28} className="size-7" />
        </div>)}
      </div>}
    </div>
  </div>;
}

export function MixView() {
  const s = useMixSession();
  const sample = useLiveSample(showsMixViewSession(s));
  const saving = useLiveSaving();
  const { playing, next } = mixViewPair(s, sample.decks);
  const playingStructure = useTrackStructureState(playing?.track.id ?? null);
  const nextStructure = useTrackStructureState(next?.track.id ?? null);
  const playingGrid = playing?.snapshot?.grid;
  const nextGrid = next?.snapshot?.grid;
  const playingChips = usePartChips(playingGrid ? playingStructure : undefined, playingGrid, playing?.duration ?? 0);
  const nextChips = usePartChips(nextGrid ? nextStructure : undefined, nextGrid, next?.duration ?? 0);
  const onEdit = useMixEdit();
  const model = mixViewModel({ s, ...sample, saving, structures: { playing: playingStructure, next: nextStructure },
    chips: { playing: playingChips, next: nextChips } });

  const from = s.queue[s.index]?.trackId;
  const to = s.queue[s.index + 1]?.trackId;
  const onBracket: PartStripProps["onBracket"] = from != null && to != null ? (kind, atS) => {
    const message = moveLiveBracket(kind, atS, { session: s.id, from, to });
    if (message !== null) toast.info(message);
  } : undefined;

  function mixNow() {
    const current = getMixSession();
    // A hand-over or replan can arrive between painting the button and the click.
    if (current.id !== s.id || current.currentDeck !== s.currentDeck
      || current.queue[current.index]?.trackId !== playing?.track.id
      || current.queue[current.index + 1]?.trackId !== next?.track.id) return;
    if (mixNowState(current, mixClock(), mixOutPlaying()).canMixNow) skipToTransition();
  }

  return <MixViewBody model={model} onMixNow={mixNow} onEdit={onEdit} onBracket={onBracket} />;
}
