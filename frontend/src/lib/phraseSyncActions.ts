// «Sync φράσης» and the ±1 bar move against the live decks: reads them through their transports (lib/mix/deckTransport.ts),
// turns Sync on through the deck's own command, and moves the deck with the engine's nudge (playing) or a seek (paused), so
// MiniPlayer needs no code for them. The arithmetic is lib/phraseSync.ts.
import { toast } from "sonner";
import { beatPosition, timeAtBeat } from "./beatGrid";
import { planSync, syncSourceOf, type SyncFold, type SyncSource } from "./deckSync";
import { deckTransportOf, transportOwnerOf, type DeckTransport } from "./mix/deckTransport";
import { getMixSession } from "./mix/mixSession";
import type { DeckCommand } from "./midi";
import { getMixer } from "./mixer";
import type { MixDeck } from "./mixPoint";
import { phraseAlign, phraseAligned, phraseWhyText, type PhraseMove, type PhrasePressWhy } from "./phraseSync";
import type { DeckId } from "./player";
import { quantizeGrid } from "./quantize";
import type { TrackStructure } from "./trackStructure";
import { peekTrackStructure } from "./trackStructureStore";

/** What the actions read and do; `liveIo` is the app's, tests pass their own. */
export type PhraseIo = {
  transport(deck: DeckId): DeckTransport | null;
  owner(deck: DeckId): string | null;
  mixIdle(): boolean;
  locked(): DeckId | null;
  source(deck: DeckId): SyncSource | null;
  structure(trackId: number): TrackStructure | null | undefined;
  sync(deck: DeckId): void;
  toast(text: string): void;
};

export const liveIo: PhraseIo = {
  transport: deckTransportOf,
  owner: transportOwnerOf,
  mixIdle: () => getMixSession().status === "idle",
  locked: () => getMixer().syncLock,
  source: syncSourceOf,
  structure: peekTrackStructure,
  sync: deck => { window.dispatchEvent(new CustomEvent<DeckCommand>("cratemind:deck", { detail: { deck, cmd: "sync", value: 0 } })); },
  toast: text => { toast.info(text); },
};

const otherOf = (deck: DeckId): DeckId => (deck === "A" ? "B" : "A");
const deckOf = (t: DeckTransport, position: number, io: PhraseIo): MixDeck =>
  ({ grid: t.grid, bpm: t.bpm, position, duration: t.duration, structure: t.trackId === null ? null : io.structure(t.trackId) });

export type PhraseRead =
  | { ok: true; move: PhraseMove; fold: SyncFold; aligned: boolean; ownPos: number }
  | { ok: false; why: PhrasePressWhy; refBars?: number; ownBars?: number; toasted?: true };

/** What a press on `deck` would do now; changes nothing. The first check that fails is the reason. */
export function readPhraseSync(deck: DeckId, io: PhraseIo = liveIo): PhraseRead {
  const other = otherOf(deck);
  const own = io.transport(deck), ref = io.transport(other);
  if (!own || own.trackId === null) return { ok: false, why: "empty-own" };
  if (!ref || ref.trackId === null) return { ok: false, why: "empty-ref" };
  if (io.owner(deck) || io.owner(other)) return { ok: false, why: "transition" };
  if (!io.mixIdle()) return { ok: false, why: "mix" };
  // The deck menu's order (deckControlReasons): a transition, then the element fallback, then a load still under way.
  if (!own.onEngine) return { ok: false, why: "fallback-own" };
  if (!own.ready || !ref.ready) return { ok: false, why: "loading" };
  if (ref.playing && !ref.onEngine) return { ok: false, why: "fallback-ref" };
  if (own.playing !== ref.playing) return { ok: false, why: own.playing ? "ref-paused" : "own-paused" };
  if (own.engine?.loop) return { ok: false, why: "loop-own" };
  if (ref.playing && ref.engine?.loop) return { ok: false, why: "loop-ref" };
  const ownSource = io.source(deck), refSource = io.source(other);
  if (!ownSource || !refSource) return { ok: false, why: "sync" };
  const plan = planSync(ownSource, refSource);
  if (!plan.ok) return { ok: false, why: "sync" };
  let ownPos: number, refPos: number;
  if (own.playing) {
    // Both playheads at the instant a nudge lands.
    if (!own.engine || !ref.engine) return { ok: false, why: "loading" };
    const at = own.engine.landsAt();
    ownPos = own.engine.positionAt(at);
    refPos = ref.engine.positionAt(at);
  } else {
    ownPos = own.position();
    refPos = ref.position();
  }
  const ownDeck = deckOf(own, ownPos, io), refDeck = deckOf(ref, refPos, io);
  const align = phraseAlign(ownDeck, refDeck, plan.fold);
  if (!align.ok) return { ok: false, why: align.why, refBars: align.refBars, ownBars: align.ownBars };
  return { ok: true, move: align.move, fold: plan.fold, aligned: phraseAligned(ownDeck, refDeck, plan.fold) === true, ownPos };
}

/**
 * A «Sync φράσης» press: Sync on (unless it already holds this deck), then the move that puts this deck's part change on the
 * other deck's. A refused press turns nothing on and moves nothing.
 */
export function pressPhraseSync(deck: DeckId, io: PhraseIo = liveIo): PhraseRead {
  const r = readPhraseSync(deck, io);
  if (!r.ok) return r;
  if (r.aligned && io.locked() === deck) return { ok: false, why: "aligned" };
  // Never when the lock is on this deck already: the command toggles it off.
  if (io.locked() !== deck) {
    io.sync(deck);
    if (io.locked() !== deck) return { ok: false, why: "sync", toasted: true }; // the deck said why itself
  }
  const r2 = readPhraseSync(deck, io);
  if (!r2.ok) return r2;
  if (!r2.aligned) {
    const own = io.transport(deck)!;
    if (own.playing) {
      if (!own.engine?.nudge(r2.move.target - r2.ownPos)) return { ok: false, why: "no-room" };
    } else own.seekTo(r2.move.target);
  }
  return r2;
}

/** The press as the menu and the strip make it: a toast says what happened or why nothing did. */
export function phraseSyncPress(deck: DeckId, opts?: { quietSuccess?: boolean }, io: PhraseIo = liveIo): void {
  const other = otherOf(deck);
  const r = pressPhraseSync(deck, io);
  if (r.ok) {
    if (!opts?.quietSuccess) io.toast(`Sync φράσης: το Deck ${deck} αλλάζει μέρος μαζί με το Deck ${other} σε ${r.move.refBars} bars.`);
  } else if (!r.toasted) io.toast(phraseWhyText(r.why, deck, other, r));
}

export type PhraseNudgeWhy = "loading" | "transition" | "mix" | "loop-own" | "no-tempo";

/** Why the ±1 bar move cannot act on `deck` now; null when it can (the track's range is checked by the move itself). */
export function phraseNudgeWhy(deck: DeckId, io: PhraseIo = liveIo): PhraseNudgeWhy | null {
  const t = io.transport(deck);
  if (!t || t.trackId === null || !t.ready) return "loading";
  if (io.owner(deck)) return "transition";
  if (!io.mixIdle()) return "mix";
  if (t.onEngine && t.engine?.loop) return "loop-own"; // a seek outside a loop ends it
  if (quantizeGrid(t.grid, t.bpm) === null && !(t.bpm != null && t.bpm > 0)) return "no-tempo";
  return null;
}

/**
 * The ±1 bar move: +1 moves the deck's playhead one bar forward (its part change comes a bar earlier), −1 one bar back. A
 * bar of the other deck's tempo when Sync folds the two (4 / fold own beats). False, and nothing moves, when it cannot act
 * or the bar falls outside the track. Needs no structure, lock or second deck, and never turns Sync on.
 */
export function nudgePhrase(deck: DeckId, bars: 1 | -1, io: PhraseIo = liveIo): boolean {
  if (phraseNudgeWhy(deck, io) !== null) return false;
  const t = io.transport(deck)!;
  const ownSource = io.source(deck), refSource = io.source(otherOf(deck));
  let fold: SyncFold = 1;
  if (ownSource && refSource) {
    const plan = planSync(ownSource, refSource);
    if (plan.ok) fold = plan.fold;
  }
  const engine = t.playing && t.onEngine ? t.engine : null;
  const from = engine ? engine.positionAt(engine.landsAt()) : t.position();
  const g = quantizeGrid(t.grid, t.bpm);
  const target = g ? timeAtBeat(g, beatPosition(g, from) + 4 * bars / fold) : from + bars * 240 / (t.bpm! * fold);
  if (!(target >= 0 && target < t.duration - 0.05)) return false;
  if (engine) return engine.nudge(target - from);
  t.seekTo(target);
  return true;
}

/** Every cause `phraseNudgeWhy` and the range check can give, in one sentence. */
export const PHRASE_NUDGE_REFUSED = "Δεν γίνεται τώρα: το deck φορτώνει, παίζει loop, είναι σε μετάβαση ή σε αυτόματο mix, δεν έχει tempo, ή το bar πέφτει εκτός κομματιού.";

export function phraseNudgePress(deck: DeckId, bars: 1 | -1, io: PhraseIo = liveIo): void {
  if (!nudgePhrase(deck, bars, io)) io.toast(PHRASE_NUDGE_REFUSED);
}
