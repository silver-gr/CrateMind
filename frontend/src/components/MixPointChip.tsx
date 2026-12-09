// «Βοηθός σημείου μίξης» on the facts row: the paused deck's half counts down to the moment to press play so that its drop
// lands on a phrase line of the playing deck (lib/mixPoint.ts), and «Cue για drop» puts the paused deck where a press on a
// phrase line does that. Reads both decks through their transports, as the jump pads do; MiniPlayer has no code for it.
import type { MouseEvent } from "react";
import type { BeatGrid } from "../lib/beatGrid";
import { cn } from "../lib/cn";
import { useDeckClock } from "../lib/deckFacts";
import { planSync, syncSourceOf } from "../lib/deckSync";
import { deckTransportOf, transportOwnerOf } from "../lib/mix/deckTransport";
import { countdown, cueForDrop, mixPlan, mixPointWhyText, planTitle, type Countdown, type MixAim, type MixDeck } from "../lib/mixPoint";
import type { TrackStructure } from "../lib/trackStructure";
import type { DeckId } from "../lib/player";
import { useTrackStructureState } from "../lib/trackStructureStore";
import { Tip } from "./ui/tooltip";

const TONE: Record<Countdown["tone"], string> = { plain: "text-cm-text", soon: "text-cm-amber", now: "text-cm-cyan" };

/** What the chip shows: a countdown with its tooltip, or a dash whose tooltip says why there is none. */
export type MixPointState = { count: Countdown; title: string } | { why: string };
/** «Cue για drop»: the seek it makes, or why it cannot. */
export type CueState = { title: string; onCue: (() => void) | null };

/** The chip itself, from what the data side worked out (rendered by tests as it is). */
export function MixPointView({ deck, state, cue }: { deck: DeckId; state: MixPointState; cue: CueState }) {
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

/** What the last «Cue για drop» on each deck placed it for, with the two tracks it was for: the countdown keeps to that target
 * while the deck stands on the cue (`mixPlan`'s `aim`). */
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

/**
 * «Cue για drop» at the click: both decks are read again, and nothing moves unless the other deck still plays the track the
 * chip was drawn for, ready and with no transition on either deck, and this one still holds `trackId`, paused, ready and on
 * the engine. The playing deck's grid, tempo and length and the Sync fold are read afresh too. True when it seeked.
 */
export function pressCue(deck: DeckId, trackId: number, outTrackId: number, grid: BeatGrid | null, duration: number, inStructure: Structure, outStructure: Structure): boolean {
  const outId = other(deck);
  const now = deckTransportOf(deck), playing = deckTransportOf(outId);
  if (!now || now.playing || !now.ready || !now.onEngine || now.trackId !== trackId) return false;
  if (!playing || !playing.playing || !playing.ready || playing.trackId !== outTrackId) return false;
  if (transportOwnerOf(deck) !== null || transportOwnerOf(outId) !== null || playingWhy(playing)) return false;
  const own = syncSourceOf(deck), ref = syncSourceOf(outId);
  const sync = own && ref ? planSync(own, ref) : null;
  if (!sync?.ok) return false;
  const fresh = cueForDrop(
    { grid: playing.grid, bpm: playing.bpm, position: playing.position(), duration: playing.duration, structure: outStructure },
    { grid, bpm: now.bpm, position: now.position(), duration, structure: inStructure },
    sync.fold,
  );
  if (typeof fresh === "string") return false;
  now.seekTo(fresh.cue);
  aims[deck] = { cue: fresh.cue, target: fresh.target.time, trackId, outTrackId };
  return true;
}

/**
 * The paused deck's chip. Shown only while the other deck plays and this one holds a ready track and is paused; otherwise
 * nothing. Redraws when the playing deck's half publishes its playhead (`useDeckClock` of that deck only), so at that deck's own cadence.
 */
export function MixPointChip({ deck, trackId, time, duration, grid }: { deck: DeckId; trackId: number; time: number; duration: number; grid: BeatGrid | null }) {
  const outId = other(deck);
  useDeckClock(outId);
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

  const plan = mixPlan(outDeck, inDeck, sync.fold, aimOf(deck, trackId, outTrackId));
  if (plan === "loading") return null;
  const state: MixPointState = typeof plan === "string" ? { why: why(plan) } : { count: countdown(plan.beatsToPress), title: planTitle(plan, outId, deck) };
  const placement = cueForDrop(outDeck, inDeck, sync.fold);
  const cue: CueState = typeof placement === "string"
    ? { title: why(placement), onCue: null }
    : {
      title: placement.leadBars > 0
        ? `Cue για drop: ${placement.leadBars} bars πριν το drop, ώστε το play σε γραμμή φράσης να το φέρει στη θέση του`
        : "Cue για drop: πάνω στο drop, για play ακριβώς στη γραμμή-στόχο",
      onCue: () => { pressCue(deck, trackId, outTrackId, grid, duration, inStructure, outStructure); },
    };
  return <MixPointView deck={deck} state={state} cue={cue} />;
}
