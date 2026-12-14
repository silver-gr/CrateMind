import { useLayoutEffect, useRef, type MouseEvent } from "react";
import { toast } from "sonner";
import { cn } from "../../lib/cn";
import { FADE_IN } from "../../lib/fadeIn";
import { SkipForward, SlidersHorizontal } from "../../lib/icons";
import { moveLiveBracket, useLiveSample, useLiveSaving, useStableBrackets } from "../../lib/mix/liveBrackets";
import { getMixSession, mixClock, mixOutPlaying, skipToTransition, useMixSession } from "../../lib/mix/mixSession";
import {
  MIX_VIEW_COPY, mixNowState, mixViewModel, mixViewPair, showsMixViewSession, type AxisBox, type MixViewModel, type MixViewRow,
} from "../../lib/mix/mixView";
import { useMixEdit } from "../../lib/mix/mixViewOpener";
import { formatClock } from "../../lib/trackStructure";
import { useTrackStructureState } from "../../lib/trackStructureStore";
import { usePartChips } from "../../lib/usePartChips";
import { PartStrip, type PartStripProps } from "../structure/PartStrip";
import { Button } from "../ui/button";
import { Tip } from "../ui/tooltip";

const percent = (share: number) => `${share * 100}%`;
const boxStyle = ({ left, width }: AxisBox) => ({ left: percent(left), width: percent(width) });
const LINE_BUTTON = "size-5 aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:active:scale-100";

type LiveModel = Exclude<MixViewModel, { state: "empty" }>;

/** One track on the shared time line: its whole strip in a box at its axis share, or its message at the cell's left. */
function StripRow({ row, box, message, incoming = false, onBracket }: {
  row: MixViewRow | null; box: AxisBox | null; message: string; incoming?: boolean; onBracket?: PartStripProps["onBracket"];
}) {
  const brackets = useStableBrackets(row?.bracket ?? null);
  const shown = row != null && box != null && row.message == null;
  return <div data-mix-strip-row={incoming ? "next" : "playing"} data-deck={row?.deck} className="relative h-5">
    {shown ? <div data-mix-strip-track className="absolute inset-y-0" style={boxStyle(box)}>
      {row.bracket?.label && <span className="sr-only">{row.bracket.label}</span>}
      <PartStrip dense chips={row.chips} duration={row.duration} positionLine={false} brackets={brackets}
        onBracket={row.bracket ? onBracket : undefined} edge={incoming ? "top" : "bottom"}
        label={incoming ? MIX_VIEW_COPY.inParts : MIX_VIEW_COPY.outParts} />
    </div> : message && <span className="absolute inset-y-0 left-0 flex max-w-full items-center truncate text-2xs text-cm-muted">{message}</span>}
  </div>;
}

/** The two rows over one time line: the dim layers, the shared bars, the playing deck's position and the two times. */
function StripAxis({ model, onBracket }: { model: LiveModel; onBracket?: PartStripProps["onBracket"] }) {
  const { axis, playing, next, pairKey, outPositionS } = model;
  const position = axis && outPositionS != null ? axis.x(outPositionS) : null;
  const clamp = (share: number) => Math.max(0, Math.min(1, share));
  const playingMessage = playing.message ?? "";
  const nextMessage = next?.message ?? (next ? MIX_VIEW_COPY.loadingNext : model.nextMessage);
  return <div data-mix-strip-axis className="relative h-full min-w-0 overflow-hidden">
    <StripRow key={`${pairKey}:playing`} row={playing} box={axis?.out ?? null} message={playingMessage} onBracket={onBracket} />
    <StripRow key={`${pairKey}:next`} row={next} box={axis?.in ?? null} message={nextMessage} incoming onBracket={onBracket} />
    {axis && <>
      {/* After `]` the outgoing track is gone, and before `[` the incoming one is not yet in. */}
      <span aria-hidden="true" data-mix-strip-dim="playing" className="pointer-events-none absolute top-0 right-0 h-5 bg-cm-bg/55"
        style={{ left: percent(clamp(axis.exit)) }} />
      {axis.in && <span aria-hidden="true" data-mix-strip-dim="next" className="pointer-events-none absolute bottom-0 left-0 h-5 bg-cm-bg/55"
        style={{ width: percent(clamp(axis.entry)) }} />}
      {axis.overlap && <span aria-hidden="true" data-mix-strip-overlap
        className="pointer-events-none absolute inset-y-0 rounded-[3px] border border-dashed border-cm-cyan/60" style={boxStyle(axis.overlap)} />}
      <span data-mix-strip-time="exit" className="pointer-events-none absolute top-0 flex h-5 items-center pl-1.5 font-mono text-2xs text-cm-muted"
        style={{ left: percent(clamp(axis.exit)) }}>φεύγει στο {formatClock(axis.exitS)}</span>
      {axis.in && <span data-mix-strip-time="entry" className="pointer-events-none absolute bottom-0 flex h-5 -translate-x-full items-center pr-1.5 font-mono text-2xs text-cm-muted"
        style={{ left: percent(clamp(axis.entry)) }}>μπαίνει στο {formatClock(axis.entryS)}</span>}
    </>}
    {position != null && position >= 0 && position <= 1 && <span aria-hidden="true" data-mix-strip-position
      className={cn("pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2", playing.deck === "A" ? "bg-cm-deck-a" : "bg-cm-deck-b")}
      style={{ left: percent(position) }} />}
  </div>;
}

export function MixViewBody({ model, onMixNow, onEdit, onBracket }: {
  model: MixViewModel; onMixNow: () => void; onEdit?: (() => void) | null; onBracket?: PartStripProps["onBracket"];
}) {
  const region = useRef<HTMLDivElement>(null);
  // A hand-over remounts both rows (they are keyed by the pair), and «Μίξη τώρα» turning into the progress removes the
  // focused button: either drops the focus to the page, where ←/→ seek and Space plays or pauses the playing deck.
  // Note during render, while the old elements still stand, whether the focus was inside, and keep it in the region.
  const focusKey = model.state === "empty" ? null : `${model.pairKey}|${model.state === "mixing" ? "mixing" : ""}`;
  const lastKey = useRef(focusKey);
  const hadFocus = useRef(false);
  if (lastKey.current !== focusKey) {
    lastKey.current = focusKey;
    hadFocus.current = typeof document !== "undefined" && region.current?.contains(document.activeElement) === true;
  }
  useLayoutEffect(() => {
    if (!hadFocus.current) return;
    hadFocus.current = false;
    const element = region.current;
    if (element && !element.contains(document.activeElement)) element.focus({ preventScroll: true });
  }, [focusKey]);

  if (model.state === "empty") return null;

  function blurMouse(event: MouseEvent<HTMLButtonElement>) {
    if (event.detail > 0) event.currentTarget.blur();
  }

  const { caption, progress } = model;
  return <div ref={region} data-mix-strip role="region" aria-label={MIX_VIEW_COPY.title} tabIndex={-1} className="h-[52px] shrink-0 pt-1">
    <div data-mix-strip-box className={cn("grid h-full grid-cols-[176px_minmax(0,1fr)_20px] gap-x-2.5 rounded-2xl border border-cm-border bg-cm-bg-2/35 px-[10px] py-[3px] backdrop-blur-xl dark:bg-cm-bg-2/50", FADE_IN)}>
      <div data-mix-strip-caption className="relative flex min-w-0 flex-col justify-center">
        <div className="min-w-0 truncate text-xs font-semibold text-cm-text">{caption.title}</div>
        <div className="min-w-0 truncate font-mono text-2xs text-cm-muted">{caption.detail}</div>
        {model.state === "mixing" && progress != null && <span aria-hidden="true" data-mix-strip-progress
          className="pointer-events-none absolute bottom-0 left-0 h-0.5 rounded-full bg-cm-cyan" style={{ width: percent(progress) }} />}
      </div>
      <StripAxis model={model} onBracket={onBracket} />
      <div className="grid grid-rows-[20px_20px]">
        {model.state === "mixing" ? <div role="progressbar" aria-label={MIX_VIEW_COPY.mixing}
          aria-valuenow={progress == null ? undefined : Math.round(progress * 100)}
          className="relative size-5 overflow-hidden rounded-md border border-cm-cyan/30">
          {progress != null && <span aria-hidden="true" className="absolute inset-x-0 bottom-0 bg-cm-cyan/40" style={{ height: percent(progress) }} />}
        </div> : <Tip text={model.mixNowTip}>
          <Button data-local-space type="button" variant="ghost" size="icon-xs" className={LINE_BUTTON}
            aria-label={MIX_VIEW_COPY.mixNow} aria-disabled={!model.canMixNow}
            onClick={event => { blurMouse(event); if (model.canMixNow) onMixNow(); }}>
            <SkipForward aria-hidden="true" />
          </Button>
        </Tip>}
        {model.canEdit && onEdit && <Tip text={MIX_VIEW_COPY.edit}>
          <Button data-local-space type="button" variant="ghost" size="icon-xs" className={LINE_BUTTON}
            aria-label={MIX_VIEW_COPY.edit} onClick={event => { blurMouse(event); onEdit(); }}>
            <SlidersHorizontal aria-hidden="true" />
          </Button>
        </Tip>}
      </div>
    </div>
  </div>;
}

/** The mix strip: one time line for the two tracks of the next transition. DeckViewSlot alone decides when it shows. */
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
