// «Βοηθός σημείου μίξης» on the facts row: count down to the press that lands the incoming entry on the playing deck's exit.
import { useReducer, useSyncExternalStore, type MouseEvent, type ReactNode } from "react";
import type { BeatGrid } from "../lib/beatGrid";
import { cn } from "../lib/cn";
import { useDeckClock } from "../lib/deckFacts";
import { planSync, syncSourceOf } from "../lib/deckSync";
import { deckTransportOf, transportOwnerOf } from "../lib/mix/deckTransport";
import { bassReturnCues, countdown, cueForDrop, heldMixAim, mixExitOf, mixPlan, mixPointWhyText, planTitle, TARGET_TEXT, type Countdown, type CuePlacement, type MixAim, type MixDeck, type MixTarget } from "../lib/mixPoint";
import { getPublishedNextUpEntry, preparedNextUpEntry, releaseNextUpAim, subscribePublishedNextUpEntry } from "../lib/nextUpPlacement";
import { getPref, usePref } from "../lib/prefs";
import { cueRulesFrom, sectionKinds, type TrackStructure } from "../lib/trackStructure";
import type { DeckId } from "../lib/player";
import { peekTrackStructure, useTrackStructureState } from "../lib/trackStructureStore";
import { BassReturnMenu } from "./BassReturnMenu";
import { Tip } from "./ui/tooltip";

const TONE: Record<Countdown["tone"], string> = { plain: "text-cm-text", soon: "text-cm-amber", now: "text-cm-cyan" };

/** What the chip shows: a countdown with its tooltip, or a dash whose tooltip says why there is none. */
export type MixPointState = { count: Countdown; title: string } | { why: string };
/** «Cue για drop»: the seek it makes, or why it cannot. */
export type CueState = { title: string; onCue: (() => void) | null };
type TargetState = { label: string; onStep: (() => void) | null };

/** The chip itself, from what the data side worked out (rendered by tests as it is). */
export function MixPointView({ deck, state, cue, target, returns, display = false }: { deck: DeckId; state: MixPointState; cue: CueState; target?: TargetState; returns?: ReactNode; display?: boolean }) {
  const press = (e: MouseEvent) => { if (!e.ctrlKey) cue.onCue?.(); };
  return (
    <span data-mix-point role="group" aria-label={`Σημείο μίξης, Deck ${deck}`} className={cn("flex min-w-0 items-center gap-2", !display && "@max-[460px]/facts:gap-1")}>
      <span className={cn("flex min-w-0 items-center gap-2", !display && "@max-[460px]/facts:flex-col @max-[460px]/facts:gap-0")}>
        {"count" in state ? (
          <Tip side="bottom" text={state.title}>
            <span data-mix-point-count={state.count.tone} className="flex shrink-0 items-baseline gap-1 tabular-nums">
              <span className={cn("text-xs font-medium text-cm-muted", display ? "hidden" : "@max-[840px]/facts:hidden")}>{state.count.lead}</span>
              <span className={cn("font-mono", display ? "text-sm font-bold leading-4" : "text-xl font-bold leading-none @max-[460px]/facts:text-sm @max-[460px]/facts:leading-4", TONE[state.count.tone])}>{state.count.count}</span>
              {state.count.unit && <span className={cn("text-xs font-medium text-cm-muted", !display && "@max-[460px]/facts:text-2xs @max-[460px]/facts:leading-4")}>{state.count.unit}</span>}
            </span>
          </Tip>
        ) : (
          <Tip side="bottom" text={state.why}>
            <span data-mix-point-why tabIndex={0} className="shrink-0 text-xs font-medium text-cm-faint focus-visible:outline-2 focus-visible:outline-cm-cyan">
              <span className={display ? "hidden" : "@max-[570px]/facts:hidden"}>Ξεκίνα σε </span>—
            </span>
          </Tip>
        )}
        {target && (
          <Tip side="bottom" text={`${target.label} · ${target.onStep ? "Επόμενη έξοδος" : "Δεν υπάρχει επόμενη έξοδος"}`}>
            <button type="button" data-mix-point-target aria-disabled={!target.onStep}
              onClick={e => { if (!e.ctrlKey) target.onStep?.(); }}
              className={cn(display ? "max-w-16" : "max-w-[7rem]", "truncate text-2xs font-medium text-cm-muted hover:text-cm-text focus-visible:outline-2 focus-visible:outline-cm-cyan aria-disabled:cursor-default aria-disabled:hover:text-cm-muted",
                display ? "@max-[256px]/display:hidden" : "@max-[700px]/facts:max-w-[4rem] @max-[460px]/facts:max-w-full @max-[460px]/facts:leading-[14px]")}>
              {target.label}
            </button>
          </Tip>
        )}
      </span>
      <span className="flex shrink-0 items-center">
        <Tip side="bottom" text={cue.title} off={!cue.onCue}>
          <button type="button" data-mix-point-cue onClick={press} disabled={!cue.onCue} title={cue.onCue ? undefined : cue.title}
            aria-label={`${cue.title}, Deck ${deck}`}
            className={cn("shrink-0 rounded-[4px] border border-cm-line/20 px-1.5 text-2xs font-semibold leading-5 text-cm-muted transition-colors focus-visible:outline-2 focus-visible:outline-cm-cyan dark:border-white/10", !display && "@max-[500px]/facts:hidden",
              cue.onCue ? "cursor-pointer hover:border-cm-line/40 hover:text-cm-text" : "cursor-not-allowed opacity-60 disabled:pointer-events-auto",
              returns && "rounded-r-none")}>
            Cue για drop
          </button>
        </Tip>
        {returns}
      </span>
    </span>
  );
}

const other = (deck: DeckId): DeckId => (deck === "A" ? "B" : "A");

/** Each deck's chosen entry and exit, scoped to the two tracks. */
const aims: Partial<Record<DeckId, MixAim & { trackId: number; outTrackId: number; manual?: true }>> = {};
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

type DeckSnapshot = [grid: BeatGrid | null, duration: number, inStructure: Structure, outStructure: Structure];
type DeckArgs = [deck: DeckId, trackId: number, outTrackId: number, ...DeckSnapshot];

/** Recheck the two tracks, transports and Sync fold on a press. Re-read everything for a popover choice. */
function readMixDecks(deck: DeckId, trackId: number, outTrackId: number, ...snapshot: [] | DeckSnapshot) {
  const outId = other(deck);
  const now = deckTransportOf(deck), playing = deckTransportOf(outId);
  if (!now || now.playing || !now.ready || !now.onEngine || now.trackId !== trackId) return null;
  if (!playing || !playing.playing || !playing.ready || playing.trackId !== outTrackId) return null;
  if (transportOwnerOf(deck) !== null || transportOwnerOf(outId) !== null || playingWhy(playing)) return null;
  const own = syncSourceOf(deck), ref = syncSourceOf(outId);
  const sync = own && ref ? planSync(own, ref) : null;
  if (!sync?.ok) return null;
  const [grid, duration, inStructure, outStructure] = snapshot.length ? snapshot
    : [now.grid, now.duration, peekTrackStructure(trackId), peekTrackStructure(outTrackId)];
  const outDeck: MixDeck = { grid: playing.grid, bpm: playing.bpm, position: playing.position(), duration: playing.duration, structure: outStructure };
  const inDeck: MixDeck = { grid, bpm: now.bpm, position: now.position(), duration, structure: inStructure };
  return { now, outDeck, inDeck, fold: sync.fold };
}

/** An explicit return stays selected through the countdown. Never substitute another row or exit at click time. */
export function pressBassReturn(deck: DeckId, trackId: number, outTrackId: number, choice: CuePlacement): boolean {
  if (!getPref("mixPointHelper")) return false;
  const live = readMixDecks(deck, trackId, outTrackId);
  if (!live) return false;
  const { now, outDeck, inDeck, fold } = live;
  const bars = cueRulesFrom({ cuePreDrop: getPref("cuePreDrop") }).preDropBars;
  const options = bassReturnCues(outDeck, inDeck, fold, aimOf(deck, trackId, outTrackId), mixExitOf(getPref("mixExits")), bars);
  if (typeof options === "string") return false;
  const row = options.find(r => r.drop.time === choice.drop.time && r.cue === choice.cue
    && r.target.kind === choice.target.kind && r.target.time === choice.target.time);
  if (!row) return false;
  releaseNextUpAim(deck);
  aims[deck] = { cue: row.cue, drop: row.drop, target: row.target, placed: true, trackId, outTrackId, manual: true };
  now.seekTo(row.cue);
  return true;
}

export function pressCue(...args: DeckArgs): boolean {
  const [deck, trackId, outTrackId] = args;
  const live = readMixDecks(...args);
  if (!live) return false;
  const { now, outDeck, inDeck, fold } = live;
  const aim = preparedNextUpEntry(deck, trackId, outTrackId)?.placement ?? aimOf(deck, trackId, outTrackId);
  const bars = cueRulesFrom({ cuePreDrop: getPref("cuePreDrop") }).preDropBars;
  const placement = cueForDrop(outDeck, inDeck, fold, aim, mixExitOf(getPref("mixExits")), bars);
  if (typeof placement === "string") return false;
  releaseNextUpAim(deck);
  const { cue, drop, target, placed } = placement;
  aims[deck] = { cue, drop, target, placed, trackId, outTrackId };
  now.seekTo(cue);
  return true;
}

export function pressMixTarget(from: MixTarget, ...args: DeckArgs): boolean {
  const [deck, trackId, outTrackId] = args;
  const live = readMixDecks(...args);
  if (!live) return false;
  const { outDeck, inDeck, fold } = live;
  const aim = heldMixAim(preparedNextUpEntry(deck, trackId, outTrackId)?.placement ?? aimOf(deck, trackId, outTrackId), inDeck.position);
  const next = mixPlan(outDeck, inDeck, fold, aim, mixExitOf(getPref("mixExits")), from);
  if (typeof next === "string") return false;
  releaseNextUpAim(deck);
  aims[deck] = { cue: aim?.cue ?? inDeck.position, target: next.target, drop: next.drop, placed: aim?.placed, trackId, outTrackId, manual: aim ? aims[deck]?.manual : undefined };
  return true;
}

/**
 * The paused deck's chip. Shown only while the other deck plays and this one holds a ready track and is paused; otherwise
 * nothing. Redraws when the playing deck's half publishes its playhead (`useDeckClock` of that deck only), so at that deck's own cadence.
 */
export function MixPointChip({ deck, trackId, time, duration, grid, display = false }: { deck: DeckId; trackId: number; time: number; duration: number; grid: BeatGrid | null; display?: boolean }) {
  const outId = other(deck);
  useDeckClock(outId);
  useSyncExternalStore(subscribePublishedNextUpEntry, getPublishedNextUpEntry, () => null);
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
    return <MixPointView deck={deck} display={display} state={{ why: why("transition") }} cue={{ title: why("transition"), onCue: null }} />;
  }
  const playingReason = playingWhy(outT);
  if (playingReason) return <MixPointView deck={deck} display={display} state={{ why: why(playingReason) }} cue={{ title: why(playingReason), onCue: null }} />;
  const outDeck: MixDeck = { grid: outT.grid, bpm: outT.bpm, position: outT.position(), duration: outT.duration, structure: outStructure };
  const inDeck: MixDeck = { grid, bpm: inT.bpm, position: time, duration, structure: inStructure };
  const own = syncSourceOf(deck), ref = syncSourceOf(outId);
  // An incoming deck on the <audio> fallback cannot Sync (MiniPlayer disables its button), so it cannot be counted as synced.
  const sync = own && ref && inT.onEngine ? planSync(own, ref) : null;
  if (!sync?.ok) return <MixPointView deck={deck} display={display} state={{ why: why("sync") }} cue={{ title: why("sync"), onCue: null }} />;

  const prepared = preparedNextUpEntry(deck, trackId, outTrackId);
  const aim = heldMixAim(prepared?.placement ?? aimOf(deck, trackId, outTrackId), time);
  const plan = prepared && prepared.fold === sync.fold
    ? { ...prepared.placement, beatsToPress: prepared.beatsToPress, leadBeats: 4 * prepared.placement.leadBars }
    : mixPlan(outDeck, inDeck, sync.fold, aim, first);
  if (plan === "loading") return null;
  const state: MixPointState = typeof plan === "string" ? { why: why(plan) } : { count: countdown(plan.beatsToPress), title: planTitle(plan, outId, deck) };
  const args = [deck, trackId, outTrackId, grid, duration, inStructure, outStructure] as const;
  const target = typeof plan !== "string" ? plan.target : plan === "no-target" ? aim?.target : undefined;
  const next = target && mixPlan(outDeck, inDeck, sync.fold, aim, first, target);
  const targetState = target && {
    label: TARGET_TEXT[target.kind],
    onStep: typeof next === "object" ? () => { if (pressMixTarget(target, ...args)) redraw(); } : null,
  };
  const bars = cueRulesFrom({ cuePreDrop }).preDropBars;
  const placement = cueForDrop(outDeck, inDeck, sync.fold, aim, first, bars);
  const cue: CueState = typeof placement === "string"
    ? { title: why(placement), onCue: null }
    : {
      title: placement.leadBars > 0
        ? `Cue για drop · ${placement.leadBars / sync.fold} bars πριν από το σημείο εισόδου`
        : "Cue για drop · πάνω στο σημείο εισόδου",
      onCue: () => { if (pressCue(...args)) redraw(); },
    };
  const kinds = inStructure && sectionKinds(inStructure.sections);
  const firstMain = kinds?.indexOf("main") ?? -1;
  const hasReturns = firstMain >= 0 && kinds?.some((kind, i) => i > firstMain && kind === "main" && kinds[i - 1] !== "main");
  const returns = hasReturns && (typeof plan !== "string" || plan === "past-drop" || plan === "no-target") ? (
      <BassReturnMenu key={`${trackId}:${outTrackId}`} deck={deck} bars={bars} selected={aim?.placed && aims[deck]?.manual ? aim.drop.time : undefined}
        choices={() => {
          const options = bassReturnCues(outDeck, inDeck, sync.fold, aim, first, bars);
          return typeof options === "string" ? why(options) : options;
        }}
        onPick={choice => {
          const placed = pressBassReturn(deck, trackId, outTrackId, choice);
          redraw();
          return placed;
        }} />
    ) : null;
  return <MixPointView deck={deck} display={display} state={state} cue={cue} target={targetState} returns={returns} />;
}
