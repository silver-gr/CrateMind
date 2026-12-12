// «Βοηθός σημείου μίξης» on the facts row: count down to the press that lands the incoming entry on the playing deck's exit.
import { useReducer, type MouseEvent } from "react";
import type { BeatGrid } from "../lib/beatGrid";
import { cn } from "../lib/cn";
import { useDeckClock } from "../lib/deckFacts";
import { planSync, syncSourceOf } from "../lib/deckSync";
import { deckTransportOf, transportOwnerOf } from "../lib/mix/deckTransport";
import { countdown, cueForDrop, heldMixAim, mixExitOf, mixPlan, mixPointWhyText, planTitle, TARGET_TEXT, type Countdown, type MixAim, type MixDeck, type MixTarget } from "../lib/mixPoint";
import { getPref, usePref } from "../lib/prefs";
import { cueRulesFrom, type TrackStructure } from "../lib/trackStructure";
import type { DeckId } from "../lib/player";
import { useTrackStructureState } from "../lib/trackStructureStore";
import { Tip } from "./ui/tooltip";

const TONE: Record<Countdown["tone"], string> = { plain: "text-cm-text", soon: "text-cm-amber", now: "text-cm-cyan" };

/** What the chip shows: a countdown with its tooltip, or a dash whose tooltip says why there is none. */
export type MixPointState = { count: Countdown; title: string } | { why: string };
/** «Cue για drop»: the seek it makes, or why it cannot. */
export type CueState = { title: string; onCue: (() => void) | null };
type TargetState = { label: string; onStep: (() => void) | null };

/** The chip itself, from what the data side worked out (rendered by tests as it is). */
export function MixPointView({ deck, state, cue, target }: { deck: DeckId; state: MixPointState; cue: CueState; target?: TargetState }) {
  const press = (e: MouseEvent) => { if (!e.ctrlKey) cue.onCue?.(); };
  return (
    <span data-mix-point role="group" aria-label={`Σημείο μίξης, Deck ${deck}`} className="flex shrink-0 items-center gap-2">
      {"count" in state ? (
        <Tip side="bottom" text={state.title}>
          <span data-mix-point-count={state.count.tone} className="flex shrink-0 items-baseline gap-1 tabular-nums">
            <span className="text-xs font-medium text-cm-muted @max-[570px]/facts:hidden">{state.count.lead}</span>
            <span className={cn("font-mono text-xl font-bold leading-none", TONE[state.count.tone])}>{state.count.count}</span>
            {state.count.unit && <span className="text-xs font-medium text-cm-muted">{state.count.unit}</span>}
          </span>
        </Tip>
      ) : (
        <Tip side="bottom" text={state.why}>
          <span data-mix-point-why tabIndex={0} className="shrink-0 text-xs font-medium text-cm-faint focus-visible:outline-2 focus-visible:outline-cm-cyan">
            <span className="@max-[570px]/facts:hidden">Ξεκίνα σε </span>—
          </span>
        </Tip>
      )}
      {target && (
        <Tip side="bottom" text={`${target.label} · ${target.onStep ? "Επόμενη έξοδος" : "Δεν υπάρχει επόμενη έξοδος"}`}>
          <button type="button" data-mix-point-target aria-disabled={!target.onStep}
            onClick={e => { if (!e.ctrlKey) target.onStep?.(); }}
            className="max-w-[7rem] truncate text-2xs font-medium text-cm-muted hover:text-cm-text focus-visible:outline-2 focus-visible:outline-cm-cyan aria-disabled:cursor-default aria-disabled:hover:text-cm-muted @max-[570px]/facts:max-w-[4rem]">
            {target.label}
          </button>
        </Tip>
      )}
      {cue.onCue ? (
        <Tip side="bottom" text={cue.title}>
          <button type="button" data-mix-point-cue onClick={press} aria-label={`${cue.title}, Deck ${deck}`}
            className="shrink-0 cursor-pointer rounded-[4px] border border-cm-line/20 px-1.5 text-2xs font-semibold leading-5 text-cm-muted transition-colors hover:border-cm-line/40 hover:text-cm-text focus-visible:outline-2 focus-visible:outline-cm-cyan dark:border-white/10 dark:hover:border-white/25 @max-[500px]/facts:hidden">
            Cue για drop
          </button>
        </Tip>
      ) : (
        <button type="button" data-mix-point-cue disabled title={cue.title}
          className="shrink-0 cursor-not-allowed rounded-[4px] border border-cm-line/10 px-1.5 text-2xs font-semibold leading-5 text-cm-faint opacity-60 disabled:pointer-events-auto dark:border-white/5 @max-[500px]/facts:hidden">
          Cue για drop
        </button>
      )}
    </span>
  );
}

const other = (deck: DeckId): DeckId => (deck === "A" ? "B" : "A");

/** Each deck's chosen entry and exit, scoped to the two tracks. */
const aims: Partial<Record<DeckId, MixAim & { trackId: number; outTrackId: number }>> = {};
function aimOf(deck: DeckId, trackId: number, outTrackId: number): MixAim | null {
  const aim = aims[deck];
  return aim && aim.trackId === trackId && aim.outTrackId === outTrackId ? aim : null;
}
/** The playing deck's reason when its own state rules the countdown out: on the <audio> fallback Sync follows its tempo only
 * and never snaps the beats; looping, its playhead never reaches the target. */
function playingWhy(t: { onEngine: boolean; engine: { loop: unknown } | null }): "out-fallback" | "loop" | null {
  if (!t.onEngine) return "out-fallback";
  return t.engine?.loop ? "loop" : null;
}

type Structure = TrackStructure | null | undefined;

/** Recheck the two tracks, transports and Sync fold when either control is pressed. */
function readMixDecks(deck: DeckId, trackId: number, outTrackId: number, grid: BeatGrid | null, duration: number, inStructure: Structure, outStructure: Structure) {
  const outId = other(deck);
  const now = deckTransportOf(deck), playing = deckTransportOf(outId);
  if (!now || now.playing || !now.ready || !now.onEngine || now.trackId !== trackId) return null;
  if (!playing || !playing.playing || !playing.ready || playing.trackId !== outTrackId) return null;
  if (transportOwnerOf(deck) !== null || transportOwnerOf(outId) !== null || playingWhy(playing)) return null;
  const own = syncSourceOf(deck), ref = syncSourceOf(outId);
  const sync = own && ref ? planSync(own, ref) : null;
  if (!sync?.ok) return null;
  const outDeck: MixDeck = { grid: playing.grid, bpm: playing.bpm, position: playing.position(), duration: playing.duration, structure: outStructure };
  const inDeck: MixDeck = { grid, bpm: now.bpm, position: now.position(), duration, structure: inStructure };
  return { now, outDeck, inDeck, fold: sync.fold };
}

export function pressCue(...args: Parameters<typeof readMixDecks>): boolean {
  const [deck, trackId, outTrackId] = args;
  const live = readMixDecks(...args);
  if (!live) return false;
  const { now, outDeck, inDeck, fold } = live;
  const aim = aimOf(deck, trackId, outTrackId);
  const bars = cueRulesFrom({ cuePreDrop: getPref("cuePreDrop") }).preDropBars;
  const placement = cueForDrop(outDeck, inDeck, fold, aim, mixExitOf(getPref("mixExits")), bars);
  if (typeof placement === "string") return false;
  const { cue, drop, target, placed } = placement;
  aims[deck] = { cue, drop, target, placed, trackId, outTrackId };
  now.seekTo(cue);
  return true;
}

export function pressMixTarget(from: MixTarget, ...args: Parameters<typeof readMixDecks>): boolean {
  const [deck, trackId, outTrackId] = args;
  const live = readMixDecks(...args);
  if (!live) return false;
  const { outDeck, inDeck, fold } = live;
  const aim = heldMixAim(aimOf(deck, trackId, outTrackId), inDeck.position);
  const next = mixPlan(outDeck, inDeck, fold, aim, mixExitOf(getPref("mixExits")), from);
  if (typeof next === "string") return false;
  aims[deck] = { cue: aim?.cue ?? inDeck.position, target: next.target, drop: next.drop, placed: aim?.placed, trackId, outTrackId };
  return true;
}

/**
 * The paused deck's chip. Shown only while the other deck plays and this one holds a ready track and is paused; otherwise
 * nothing. Redraws when the playing deck's half publishes its playhead (`useDeckClock` of that deck only), so at that deck's own cadence.
 */
export function MixPointChip({ deck, trackId, time, duration, grid }: { deck: DeckId; trackId: number; time: number; duration: number; grid: BeatGrid | null }) {
  const outId = other(deck);
  useDeckClock(outId);
  const first = mixExitOf(usePref("mixExits")[0]);
  const [cuePreDrop] = usePref("cuePreDrop");
  const [, redraw] = useReducer((version: number) => version + 1, 0);
  const outT = deckTransportOf(outId), inT = deckTransportOf(deck);
  const outStructure = useTrackStructureState(outT?.trackId ?? null);
  const inStructure = useTrackStructureState(trackId);
  if (!outT || !inT || outT.trackId == null || !outT.playing || !outT.ready || inT.playing || !inT.ready || inT.trackId !== trackId) return null;
  const outTrackId = outT.trackId;

  const why = (reason: Parameters<typeof mixPointWhyText>[0]) => mixPointWhyText(reason, outId, deck);
  if (transportOwnerOf(deck) !== null || transportOwnerOf(outId) !== null) {
    return <MixPointView deck={deck} state={{ why: why("transition") }} cue={{ title: why("transition"), onCue: null }} />;
  }
  const playingReason = playingWhy(outT);
  if (playingReason) return <MixPointView deck={deck} state={{ why: why(playingReason) }} cue={{ title: why(playingReason), onCue: null }} />;
  const outDeck: MixDeck = { grid: outT.grid, bpm: outT.bpm, position: outT.position(), duration: outT.duration, structure: outStructure };
  const inDeck: MixDeck = { grid, bpm: inT.bpm, position: time, duration, structure: inStructure };
  const own = syncSourceOf(deck), ref = syncSourceOf(outId);
  // An incoming deck on the <audio> fallback cannot Sync (MiniPlayer disables its button), so it cannot be counted as synced.
  const sync = own && ref && inT.onEngine ? planSync(own, ref) : null;
  if (!sync?.ok) return <MixPointView deck={deck} state={{ why: why("sync") }} cue={{ title: why("sync"), onCue: null }} />;

  const aim = heldMixAim(aimOf(deck, trackId, outTrackId), time);
  const plan = mixPlan(outDeck, inDeck, sync.fold, aim, first);
  if (plan === "loading") return null;
  const state: MixPointState = typeof plan === "string" ? { why: why(plan) } : { count: countdown(plan.beatsToPress), title: planTitle(plan, outId, deck) };
  const args = [deck, trackId, outTrackId, grid, duration, inStructure, outStructure] as const;
  const target = typeof plan !== "string" ? plan.target : plan === "no-target" ? aim?.target : undefined;
  const next = target && mixPlan(outDeck, inDeck, sync.fold, aim, first, target);
  const targetState = target && {
    label: TARGET_TEXT[target.kind],
    onStep: typeof next === "object" ? () => { if (pressMixTarget(target, ...args)) redraw(); } : null,
  };
  const placement = cueForDrop(outDeck, inDeck, sync.fold, aim, first, cueRulesFrom({ cuePreDrop }).preDropBars);
  const cue: CueState = typeof placement === "string"
    ? { title: why(placement), onCue: null }
    : {
      title: placement.leadBars > 0
        ? `Cue για drop · ${placement.leadBars / sync.fold} bars πριν από το σημείο εισόδου`
        : "Cue για drop · πάνω στο σημείο εισόδου",
      onCue: () => { if (pressCue(...args)) redraw(); },
    };
  return <MixPointView deck={deck} state={state} cue={cue} target={targetState} />;
}
