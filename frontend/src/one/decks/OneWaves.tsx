/**
 * A deck's two waves: the whole track with its parts, and the one that scrolls under the playhead. Both are today's drawings
 * (PartStrip, DeckOverview, DeckScrollWaveform) in boxes of whole pixels. While the deck plays they are moved by the one frame
 * loop (frames.ts) and React rests; at rest React paints them when the place, a loop or an EQ knob changes.
 */
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { DeckOverview } from "../../components/DeckHeader";
import { DeckScrollWaveform, type DeckPlayback, type LaneView } from "../../components/DeckScrollWaveform";
import { BLOCKS_MISSING_TEXT } from "../../components/PhraseBlockRow";
import { ActionContextMenu } from "../../components/ui/context-menu";
import { useDeckFace } from "../../lib/deckFace";
import { pickDeck } from "../../lib/menus/deckMenu";
import type { MenuSource } from "../../lib/menus/entries";
import { deckTransportOf } from "../../lib/mix/deckTransport";
import { useLiveMark } from "../../lib/mix/liveBrackets";
import { getMixer, subscribeMixer } from "../../lib/mixer";
import { setOne, useOne } from "../../lib/onePrefs";
import { chipIndexAt, type PartChip } from "../../lib/partStrip";
import { seekToBlock } from "../../lib/phraseBlockSeek";
import { blocksMissing } from "../../lib/phraseBlocks";
import type { DeckId } from "../../lib/player";
import { effectiveBpm } from "../../lib/tempo";
import { useTrackCues } from "../../lib/trackCues";
import type { Track } from "../../lib/types";
import { usePartChips } from "../../lib/usePartChips";
import { WholeParts } from "../blocks/parts";
import type { Box } from "../layout";
import { useOneLayout } from "../useLayout";
import { deckCells, place } from "./cells";
import { onDeckFrame } from "./frames";
import { onePlayback, seekDeck, sendDeck, useDeckPlaying, useShown } from "./playback";
import type { Ghost } from "./useGhost";

interface Shown { deck: DeckId; track: Track; ghost?: Ghost | null }

/** `ghost`: the track is only previewed, so nothing here takes a press or the focus. */
export const OneWaves = memo(function OneWaves({ deck, track, ghost, menu }: Shown & { menu?: MenuSource<true> }) {
  const { waves } = deckCells(useOneLayout(), deck);
  return (
    <div data-one-cell="waves" className="absolute overflow-hidden bg-(--cm-wave-bg)" style={place(waves)} inert={!!ghost}>
      {(!ghost || ghost.settled) && <>
        <ActionContextMenu pick={pickDeck} menu={menu}>
          <div data-one-cell="track" className="absolute" style={place(waves.track)}><WholeTrack deck={deck} track={track} ghost={ghost} /></div>
        </ActionContextMenu>
        <Lane deck={deck} track={track} ghost={ghost} box={waves.lane} />
      </>}
      {ghost && <div aria-hidden className="absolute inset-0 bg-cm-bg/50" />}
    </div>
  );
});

function WholeTrack({ deck, track, ghost }: Shown) {
  const { parts, wave } = deckCells(useOneLayout(), deck).waves.track, { w } = wave;
  const { grid, duration, structure, blocks } = useShown(deck, track, ghost);
  const chips = usePartChips(duration > 0 ? structure : undefined, grid, duration);
  const playing = useDeckFace(deck, face => chipIndexAt(chips, face?.time ?? 0));
  // The first chip covers the lead-in, but a press lands on the phrase block's own bar line.
  const onPick = useMemo(() => blocks?.blocks.length ? (_chip: PartChip, i: number) => {
    seekToBlock(deck, (blocks.blocks.length === chips.length ? blocks.blocks[i] : chips[i]).start_s);
  } : undefined, [deck, blocks, chips]);
  const live = useLiveMark(deck, track.id, chips);
  const px = (seconds: number) => Math.round(Math.max(0, Math.min(1, seconds / duration)) * w);
  const band = live.mark?.band && duration > 0 ? { x: px(live.mark.band.startS), end: px(live.mark.band.endS) } : null;
  const missing = duration > 0 && !chips.length && structure !== undefined ? blocksMissing(structure, grid) : null;
  return <>
    <div className="one-parts absolute" style={{ ...place(parts), lineHeight: `${parts.h}px` }}>
      {band && <span aria-hidden className="pointer-events-none absolute inset-y-0 border-x border-cm-cyan/60 bg-cm-cyan/15" style={{ left: band.x, width: band.end - band.x }} />}
      <WholeParts chips={chips} duration={duration} w={w} positionS={playing < 0 ? null : (chips[playing].start_s + chips[playing].end_s) / 2} positionLine={false} dense edge={deck === "A" ? "bottom" : "top"}
        label={`Μέρη του Deck ${deck}`} onPick={onPick} brackets={live.brackets} onBracket={live.onBracket} />
      {missing && <span className="pointer-events-none absolute inset-y-0 left-1.5 text-2xs leading-[inherit] text-cm-faint">{BLOCKS_MISSING_TEXT[missing]}</span>}
    </div>
    <Overview deck={deck} track={track} ghost={ghost} grid={grid} duration={duration} box={wave} />
  </>;
}

/** Apart from the parts, since it follows the time four times a second for its hover and its slider. */
function Overview({ deck, track, ghost, grid, duration, box }: Shown & Pick<ReturnType<typeof useShown>, "grid" | "duration"> & { box: Box }) {
  const time = useDeckFace(deck, face => face?.time ?? 0), canSeek = useDeckFace(deck, face => face?.canSeek ?? false);
  const slots = useDeckFace(deck, face => face?.slots);
  const { cues } = useTrackCues(ghost ? null : track.id);
  useDeckPlaying(deck);
  const line = useRef<HTMLDivElement>(null), unused = useRef(null);
  const move = useRef<(always?: boolean) => void>(() => {}), at = useRef(-1);
  move.current = always => {
    const seconds = ghost ? 0 : onePlayback(deck, track.id)?.position ?? 0;
    const x = duration > 0 ? Math.round(Math.max(0, Math.min(1, seconds / duration)) * box.w) : 0;
    if (!line.current || (x === at.current && !always)) return;
    at.current = x;
    line.current.style.transform = `translateX(${x / box.w * 100}%)`;
  };
  // A render writes the place it knows, which is up to a quarter of a second old: the line would step back.
  useLayoutEffect(() => move.current(true));
  useEffect(() => ghost ? undefined : onDeckFrame(deck, () => move.current()), [deck, ghost]);
  return (
    <div className="absolute" style={place(box)}>
      <DeckOverview deck={deck} track={track} time={time} duration={duration} progress={duration > 0 ? time / duration : 0} className="one-overview size-full"
        drawRef={unused} playheadRef={line} canSeek={canSeek} onSeek={seconds => seekDeck(deck, seconds)} onCueSeek={seconds => sendDeck(deck, "jump", seconds)}
        cues={cues} cueSlots={slots} grid={grid} />
    </div>
  );
}

/** A previewed track stands at its beginning. */
const AT_ZERO: DeckPlayback = { position: 0, rate: 1, playing: false, cueing: true, loop: null };
const nothing = () => {};

function Lane({ deck, track, ghost, box }: Shown & { box: Box }) {
  const { ph } = useOneLayout(), { playhead, waveBars } = useOne();
  const own = useDeckFace(deck, face => face?.grid ?? null), slots = useDeckFace(deck, face => face?.slots);
  const { cues } = useTrackCues(ghost ? null : track.id);
  const playing = useDeckPlaying(deck);
  // Read for the painting alone: what moves a deck at rest.
  useDeckFace(deck, face => face && `${playing || face.time} ${face.canSeek} ${face.loading} ${face.looping}`);
  const knobs = () => playing ? null : getMixer().fx[deck].eq;
  useSyncExternalStore(subscribeMixer, knobs, knobs);
  const draw = useRef<(() => void) | null>(null);
  useEffect(() => ghost ? undefined : onDeckFrame(deck, () => draw.current?.()), [deck, ghost]);
  const view = useMemo((): LaneView => ({ playhead, zoomBars: waveBars, onZoom: bars => setOne({ waveBars: bars }) }), [playhead, waveBars]);
  const engine = useMemo(() => ({ get current() { return deckTransportOf(deck)?.engine ?? null; } }), [deck]);
  const top = deck === "A";
  return (
    <div data-one-cell="lane" data-deck-lane={deck} className="absolute" style={place(box)}>
      <DeckScrollWaveform className="absolute inset-0" edge={top ? "top" : "bottom"} view={view} trackId={track.id} revision={track.modified_time} bpm={effectiveBpm(track)}
        durationS={track.duration} grid={ghost ? ghost.grid : own} cues={cues} cueSlots={slots} drawRef={draw} eqDeck={ghost ? undefined : deck} eqEngine={engine}
        getPlayback={() => ghost ? AT_ZERO : onePlayback(deck, track.id)}
        onScrub={seconds => sendDeck(deck, "seek", seconds)} onScrubHold={nothing} onSeek={seconds => seekDeck(deck, seconds)} />
      {/* What was heard steps back: one still box, so it costs no frame. */}
      <div aria-hidden className="pointer-events-none absolute inset-y-0 left-0 bg-[rgb(8_9_12/.46)] light:bg-white/50" style={{ width: ph - 1 }} />
      <span aria-hidden className={`pointer-events-none absolute border-x-[5px] border-x-transparent ${top ? "top-0 border-t-[6px] border-t-(--cm-playhead)" : "bottom-0 border-b-[6px] border-b-(--cm-playhead)"}`} style={{ left: ph - 5 }} />
    </div>
  );
}
