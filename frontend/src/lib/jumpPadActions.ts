// Jump pads against a live deck: reads the deck through its transport (lib/mix/deckTransport.ts) and seeks through the
// same call a cue jump ends in, so MiniPlayer needs no code for them. The arithmetic is lib/jumpPads.ts.
import { barJumps, partJumps, partLanding } from "./jumpPads";
import { deckTransportOf, transportOwnerOf, type DeckTransport } from "./mix/deckTransport";
import { getMixer, isTwoDeck } from "./mixer";
import type { DeckId } from "./player";
import { getPref } from "./prefs";
import { quantizeGrid } from "./quantize";
import { peekTrackStructure } from "./trackStructureStore";

type Reading = { deck: DeckTransport; from: number; targets: (number | null)[] };

/**
 * The deck's eight landing points right now; null while it has no ready track or a transition owns it. The bar jumps are
 * also null while the deck loops: the engine's seek ends a loop the target lies outside, so a bar pad would drop the loop.
 * A part jump leaves a loop as a cue jump does.
 */
function read(id: DeckId, shifted: boolean): Reading | null {
  const deck = deckTransportOf(id);
  if (!deck || deck.trackId === null || !deck.ready || transportOwnerOf(id) !== null) return null;
  if (!shifted && deck.onEngine && deck.engine?.loop) return null;
  // A seek on a playing engine takes effect a moment ahead: the jump is measured from the playhead at that moment.
  const engine = deck.playing && deck.onEngine ? deck.engine : null;
  const from = engine ? engine.positionAt(engine.landsAt()) : deck.position();
  const targets = shifted
    ? partJumps(peekTrackStructure(deck.trackId)?.sections, deck.grid, deck.bpm, from, deck.duration)
    : barJumps(deck.grid, deck.bpm, from, deck.duration);
  return { deck, from, targets };
}

/** Where each of the eight pads would land now, in seconds; null where that jump cannot be made (the on-screen pads show it). */
export function jumpPadTargets(id: DeckId, shifted: boolean): (number | null)[] {
  const reading = read(id, shifted);
  return Array.from({ length: 8 }, (_, pad) => reading?.targets[pad] ?? null);
}

/** Which of the eight pads can jump now (the controller's pad lights). */
export const jumpPadLights = (id: DeckId, shifted: boolean): boolean[] => jumpPadTargets(id, shifted).map(target => target != null);

/**
 * A jump pad pressed (0..7; `shifted`: the parts layer). False, and nothing moves, when that jump cannot be made. A part
 * jump lands as a cue jump does: with Quantize («Q», two decks) on a playing deck it keeps the beat phase.
 */
export function pressJumpPad(id: DeckId, pad: number, shifted: boolean): boolean {
  const reading = read(id, shifted);
  const target = reading?.targets[pad];
  if (!reading || target == null) return false;
  const { deck, from } = reading;
  if (!shifted) { deck.seekTo(target); return true; }
  const twoDeck = isTwoDeck(getMixer().midiConnected, deckTransportOf("B")?.trackId ?? null);
  const quant = twoDeck && getPref("quantize") ? quantizeGrid(deck.grid, deck.bpm) : null;
  deck.seekTo(partLanding(quant, deck.playing, from, target, deck.duration));
  return true;
}
