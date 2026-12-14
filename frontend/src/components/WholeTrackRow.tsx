import { useMemo, type ReactNode } from "react";
import type { BeatGrid } from "../lib/beatGrid";
import { pickDeck } from "../lib/menus/deckMenu";
import type { MenuSource } from "../lib/menus/entries";
import { chipIndexAt, type PartChip } from "../lib/partStrip";
import { useLiveMark } from "../lib/mix/liveBrackets";
import { seekToBlock } from "../lib/phraseBlockSeek";
import { blocksMissing, phraseBlocks } from "../lib/phraseBlocks";
import type { DeckId } from "../lib/player";
import { usePref } from "../lib/prefs";
import { useDeckStructure } from "../lib/trackStructureStore";
import type { Track } from "../lib/types";
import { usePartChips } from "../lib/usePartChips";
import { BLOCKS_MISSING_TEXT } from "./PhraseBlockRow";
import { PartStrip } from "./structure/PartStrip";
import { ActionContextMenu } from "./ui/context-menu";

const clampShare = (share: number) => Math.max(0, Math.min(1, share));

export function WholeTrackRow({ deck, track, grid, duration, time, menu, children }: {
  deck: DeckId;
  track: Track;
  grid: BeatGrid | null;
  duration: number;
  time: number;
  menu?: MenuSource<true>;
  children: ReactNode;
}) {
  const structure = useDeckStructure(track.id);
  const seekDuration = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const parts = usePartChips(structure, grid, seekDuration);
  const chips = seekDuration > 0 ? parts : [];
  const [dropGapBars] = usePref("dropGapBars");
  const pb = useMemo(() => phraseBlocks(structure, grid, seekDuration), [structure, grid, seekDuration, dropGapBars]);
  // The first chip covers the lead-in, but presses land on the phrase block's own bar line.
  const onPick = pb?.blocks.length && chips.length ? (chip: PartChip, i: number) =>
    seekToBlock(deck, pb.blocks.length === chips.length ? pb.blocks[i].start_s : chip.start_s) : undefined;
  const playing = chips[chipIndexAt(chips, time)];
  const live = useLiveMark(deck, track.id, chips);
  const band = live.mark?.band && seekDuration > 0 ? live.mark.band : null;
  const missing = seekDuration > 0 && !chips.length && structure !== undefined ? blocksMissing(structure, grid) : null;
  const strip = (
    <div data-whole-chips className="relative h-5 shrink-0">
      {band && <span aria-hidden data-whole-mix-band className="pointer-events-none absolute inset-y-0 border-x border-cm-cyan/60 bg-cm-cyan/15"
        style={{ left: `${100 * clampShare(band.startS / seekDuration)}%`, right: `${100 * (1 - clampShare(band.endS / seekDuration))}%` }} />}
      <PartStrip chips={chips} duration={seekDuration} positionS={time} positionLine={false} dense
        edge={deck === "A" ? "bottom" : "top"} label={`Μέρη του Deck ${deck}`} onPick={onPick}
        brackets={live.brackets} onBracket={live.onBracket} />
      {missing && <span className="pointer-events-none absolute inset-0 grid place-items-center text-2xs text-cm-faint">
        {BLOCKS_MISSING_TEXT[missing]}
      </span>}
    </div>
  );
  return (
    <ActionContextMenu pick={pickDeck} menu={menu}>
      <div data-whole-track={deck} className="flex h-full flex-col">
        {deck === "A" && strip}
        <div data-whole-wave className="relative min-h-0 flex-1">
          {children}
          {playing && <span aria-hidden data-whole-playing className="pointer-events-none absolute inset-y-0 z-20 rounded-[3px] border border-[var(--deck)]"
            style={{ left: `${100 * playing.start_s / seekDuration}%`, width: `${100 * (playing.end_s - playing.start_s) / seekDuration}%` }} />}
        </div>
        {deck === "B" && strip}
      </div>
    </ActionContextMenu>
  );
}
