import { WHOLE_CHIPS_HEIGHT, WHOLE_WAVE_HEIGHT } from "../../lib/deckView";
import { liveSession, useLiveSample } from "../../lib/mix/liveBrackets";
import { otherDeck, useMixSession } from "../../lib/mix/mixSession";
import type { PartChip } from "../../lib/partStrip";
import { useDeckStructure } from "../../lib/trackStructureStore";
import { usePartChips } from "../../lib/usePartChips";

const clampShare = (share: number) => Math.max(0, Math.min(1, share));
const percent = (share: number) => `${100 * share}%`;
/** As `liveMark`: a row shows its bracket only on bar-counted chips. */
const bracketed = (chips: readonly PartChip[]) => chips.length > 0 && chips.every(chip => chip.bars > 0);

/** The dashed link between `]` on the playing deck's whole-track row and `[` on the next deck's, across the screen
 *  block: down deck A's waveform, along the seam between the waveforms, down deck B's. Drawn only while both rows
 *  show their bracket. */
export function MixTrackLink() {
  const s = useMixSession();
  const live = liveSession(s);
  const { decks } = useLiveSample(live);
  const from = live ? s.queue[s.index]?.trackId ?? null : null;
  const to = live ? s.queue[s.index + 1]?.trackId ?? null : null;
  const outDeck = s.currentDeck, inDeck = otherDeck(outDeck);
  const out = from != null && decks[outDeck]?.trackId === from ? decks[outDeck] : null;
  const inn = to != null && decks[inDeck]?.trackId === to ? decks[inDeck] : null;
  const outStructure = useDeckStructure(from);
  const inStructure = useDeckStructure(to);
  const outChips = usePartChips(outStructure, out?.grid, out?.duration ?? 0);
  const inChips = usePartChips(inStructure, inn?.grid, inn?.duration ?? 0);
  const w = s.window;
  if (!live || w == null || w.provisional || !out || !inn || !(out.duration > 0) || !(inn.duration > 0)
    || !bracketed(outChips) || !bracketed(inChips)) return null;

  const outShare = clampShare(w.outEndS / out.duration), inShare = clampShare(w.inStartS / inn.duration);
  const shareA = outDeck === "A" ? outShare : inShare;
  const shareB = outDeck === "A" ? inShare : outShare;
  const seam = WHOLE_CHIPS_HEIGHT + WHOLE_WAVE_HEIGHT;
  return <div aria-hidden data-mix-track-link className="pointer-events-none absolute inset-0 z-10">
    <span className="absolute border-l border-dashed border-cm-cyan/60"
      style={{ left: percent(shareA), top: WHOLE_CHIPS_HEIGHT, height: WHOLE_WAVE_HEIGHT }} />
    <span className="absolute border-t border-dashed border-cm-cyan/60"
      style={{ left: percent(Math.min(shareA, shareB)), width: percent(Math.abs(shareA - shareB)), top: seam }} />
    <span className="absolute border-l border-dashed border-cm-cyan/60"
      style={{ left: percent(shareB), top: seam, height: WHOLE_WAVE_HEIGHT }} />
  </div>;
}
