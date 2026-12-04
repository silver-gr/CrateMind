import type { MutableRefObject, ReactNode, RefObject } from "react";
import { Artwork } from "./ui/Artwork";
import { TrackWaveform } from "./ui/TrackWaveform";
import { CueMarkers } from "./PlayerCues";
import { StructureMarkers } from "./StructureMarkers";
import { FxRackRow } from "./FxRackRow";
import { OverviewHover } from "./OverviewHover";
import { ActionContextMenu } from "./ui/context-menu";
import type { BeatGrid } from "../lib/beatGrid";
import { lastSeconds, timeLeftText } from "../lib/deckFacts";
import type { Track, TrackCue } from "../lib/types";
import type { CuePadSlots } from "../lib/cuePads";
import type { MenuSource } from "../lib/menus/entries";
import { pickDeck } from "../lib/menus/deckMenu";
import { cn } from "../lib/cn";
import { ArtistLink } from "./ArtistLink";

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${(seconds % 60).toString().padStart(2, "0")}`;

function elapsed(time: number): string {
  return clock(Number.isFinite(time) ? Math.max(0, Math.floor(time)) : 0);
}

/**
 * A deck's overview in the facts row under the waveforms: the whole track, wide and short, for seeking. The played part is
 * dimmed, the pad-cue flags hang from the top edge and the bass ticks stand on the bottom edge. The canvas ignores the
 * pointer; the invisible range input on top does the seeking, and the hover («+16 bars») listens on the wrapper.
 */
export function DeckOverview({ deck, track, time, duration, progress, drawRef, playheadRef, canSeek, onSeek, onCueSeek = onSeek, cues = [], cueSlots, grid = null, className }: {
  deck: "A" | "B";
  track: Track;
  time: number;
  duration: number;
  progress: number;
  drawRef: MutableRefObject<((progress: number) => void) | null>;
  playheadRef: RefObject<HTMLDivElement | null>;
  canSeek: boolean;
  onSeek: (seconds: number) => void;
  /** A click on a cue marker (a jump to that cue); `onSeek` when omitted. */
  onCueSeek?: (seconds: number) => void;
  cues?: TrackCue[];
  cueSlots?: CuePadSlots;
  /** The deck's beat grid, for the seek hover («+16 bars»); none: it shows the time. */
  grid?: BeatGrid | null;
  className?: string;
}) {
  const seekDuration = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const seekReady = canSeek && seekDuration > 0;
  return (
    // The cue flags' hit area is cut to the top 12 px, so most of this short strip still seeks under them.
    <div data-player-waveform className={cn("relative rounded-[4px] focus-within:ring-1 focus-within:ring-cm-cyan/70 [&_[data-player-cues]]:h-3", className)}>
      <div className="absolute inset-0 overflow-hidden rounded-[4px] bg-cm-contrast/6">
        <TrackWaveform spectral trackId={track.id} sourceRevision={track.modified_time} progress={progress} drawRef={drawRef} className="absolute inset-0" />
        {/* The host rAF moves this element; the played part is dimmed by its child, so the dim costs no JS. */}
        <div ref={playheadRef} className="pointer-events-none absolute inset-0 z-10 will-change-transform" style={{ transform: `translateX(${progress * 100}%)` }}>
          <div aria-hidden className="absolute inset-y-0 right-full w-full bg-cm-bg/55" />
          <div className="absolute inset-y-0 -left-px w-0.5 bg-[var(--cm-playhead)]" />
        </div>
      </div>
      <CueMarkers compact cues={cues} slots={cueSlots} duration={seekDuration} canSeek={seekReady}
        onSeek={positionMs => onCueSeek(positionMs / 1000)} />
      <StructureMarkers trackId={track.id} duration={seekDuration} canSeek={seekReady} onSeek={onSeek} />
      <input data-playback-shortcuts type="range" min={0} max={seekDuration} step={0.1}
        value={Number.isFinite(time) ? Math.max(0, Math.min(seekDuration, time)) : 0}
        disabled={!seekReady}
        onChange={event => { if (seekReady) onSeek(Number(event.target.value)); }}
        onPointerDown={event => event.stopPropagation()}
        onMouseDown={event => { if (event.ctrlKey) event.preventDefault(); }}
        className="cm-overview-seek absolute inset-0 z-20 h-full w-full cursor-pointer touch-none opacity-0 disabled:cursor-default"
        aria-label={`Μετακίνηση στο track, Deck ${deck}`}
        title="Κλικ ή σύρσιμο για μετακίνηση" />
      <OverviewHover grid={grid} time={time} duration={seekDuration} trackId={track.id} canSeek={seekReady} />
    </div>
  );
}

/**
 * One deck in the two-deck dock, outer edge to mixer: the stack (at most 380 px: `DeckInfo`'s rows over the pads, which
 * MiniPlayer keeps in their own tree position), the cover column (`DeckHeader`) and the pitch fader. The dock is tall and
 * thin so the pads are always full size (the owner, 2026-12-05); the 248 px info column that stood beside them is gone.
 * `DeckInfo`, top to bottom: the time left, large, with the elapsed time and the deck's `status` (an error or the loading
 * sign) under it, and the transport (`transport`: play, Sync) on the cover's side; the FX line (`FxRackRow`); then `rating`
 * (the fast rating strip, null with its switch off; the dock is 36 px taller while it is on). BPM and key are in the facts row
 * under the waveforms, the octave fix («×½» / «×2») in the deck menu's «BPM», and the overview there too (`DeckOverview`).
 * The stack is the `deckinfo` size container, so the rows' variants read its real width. The time row starts 16 px in from
 * the deck's outer edge, clear of the dock's fold button in deck B's top corner.
 * `DeckHeader`, the cover column next to the fader: a large artwork with the title (sliding when it is too long) and artist
 * under it, centred in the dock's height. It takes the width the stack's 380 px and the fader leave, 150 px at most; on a
 * narrower deck it shrinks to 64 px and then goes (before the pads give up any width), and the title shows in the time row.
 * Deck B is mirrored. A right-click on the rows or the cover opens the deck's `menu`; the pads keep their own.
 */
const DECK_RULE = {
  left: "relative before:pointer-events-none before:absolute before:inset-y-4 before:-left-1.5 before:z-10 before:w-px before:bg-linear-to-b before:from-transparent before:via-cm-contrast/16 before:to-transparent",
  right: "relative before:pointer-events-none before:absolute before:inset-y-4 before:-right-1.5 before:z-10 before:w-px before:bg-linear-to-b before:from-transparent before:via-cm-contrast/16 before:to-transparent",
};
/**
 * A hairline between two of the deck's columns: one pixel in the middle of the 12 px gap on the given side, fading out toward
 * the dock's top and bottom. It takes no room, and it is drawn over the cover's playing glow, which spills into the same gap.
 */
export const deckRule = (side: "left" | "right") => DECK_RULE[side];

const DECK_EDGE_RULE = {
  left: "after:pointer-events-none after:absolute after:inset-y-4 after:-left-0.5 after:z-10 after:w-px after:bg-linear-to-b after:from-transparent after:via-cm-contrast/16 after:to-transparent",
  right: "after:pointer-events-none after:absolute after:inset-y-4 after:-right-0.5 after:z-10 after:w-px after:bg-linear-to-b after:from-transparent after:via-cm-contrast/16 after:to-transparent",
};
/** The same hairline on a column's other side, for the pitch fader: in the 4 px between it and the deck letter and eject
 *  button in the dock's inner gutter. Used with `deckRule`, which makes the column the positioning parent. */
export const deckEdgeRule = (side: "left" | "right") => DECK_EDGE_RULE[side];

/** The narrowest deck (its content box, the `player` container) that still shows the cover, at 64 px: under it the cover goes
 *  and the time row names the track. 380 (stack) + 12 + 64 + 12 + 48 (pitch). */
const COVER_HIDES = "@max-[516px]/player:hidden";
const TITLE_SHOWS = "@max-[516px]/player:block";

export function DeckInfo({ deck, mirrored = false, track, time, duration, transport, status, rating, menu }: {
  deck: "A" | "B";
  /** Deck B: each row reversed. */
  mirrored?: boolean;
  track: Track;
  time: number;
  duration: number;
  /** Play and Sync, in reading order. */
  transport?: ReactNode;
  /** The deck's error or loading sign, beside the elapsed time. */
  status?: ReactNode;
  /** The fast rating strip (`DeckRatingStrip`). */
  rating?: ReactNode;
  /** The deck's right-click menu (`useDeckMenu`). */
  menu?: MenuSource<true>;
}) {
  const label = track.title || track.file_name;
  return (
    <ActionContextMenu pick={pickDeck} menu={menu}>
    <div data-deck-info={deck} className="flex min-w-0 shrink-0 flex-col gap-2">
      {/* The number read under pressure leads: a static colour change at 30 s left, no blinking. The elapsed time sits under it. */}
      {/* 16 px in from the deck's outer edge at every width: on deck B the dock's fold button stands in that corner (deck A
          mirrors it). Under a 200 px stack (a window under about 860 px) the time left and the gaps shrink instead, so the row,
          a ten-minute track's «-12:34» included, still fits beside the indent down to the app's 800 px window. */}
      <div className={cn("flex h-10 min-w-0 shrink-0 items-center gap-2 @max-[215px]/deckinfo:gap-1.5 @max-[190px]/deckinfo:gap-1", mirrored ? "flex-row-reverse pr-4" : "pl-4")}>
        <div className={cn("flex shrink-0 flex-col gap-0.5", mirrored ? "items-end" : "items-start")}>
          <span role="group" aria-label="Υπόλοιπο χρόνου" className={cn("font-mono text-2xl font-bold leading-none tracking-[-0.02em] tabular-nums @max-[200px]/deckinfo:text-xl @max-[180px]/deckinfo:text-lg", lastSeconds(duration, time) ? "text-cm-rose" : "text-cm-text")}>
            {timeLeftText(duration, time)}
          </span>
          <span className={cn("flex h-3.5 items-center gap-1.5", mirrored && "flex-row-reverse")}>
            <span role="group" aria-label="Χρόνος αναπαραγωγής" className="font-mono text-sm font-semibold leading-none tracking-[-0.02em] tabular-nums text-cm-muted">
              {elapsed(time)}
            </span>
            {status}
          </span>
        </div>
        {/* The row's spare width; on a deck too narrow for the cover it names the track. */}
        <span className={cn("min-w-0 flex-1 text-xs font-semibold text-cm-text", mirrored && "text-right")}>
          <span className={cn("hidden truncate", TITLE_SHOWS)} title={label}>{label}</span>
        </span>
        {transport}
      </div>
      <FxRackRow deck={deck} mirrored={mirrored} track={track} />
      {rating}
    </div>
    </ActionContextMenu>
  );
}

export function DeckHeader({ deck, mirrored = false, playing = false, track, coverSize, menu, onArtist }: {
  deck: "A" | "B";
  /** Deck B: the cover column on the left of the stack. */
  mirrored?: boolean;
  /** Lights the artwork ring in the deck colour. */
  playing?: boolean;
  track: Track;
  /** The artwork's largest side in px; a narrow deck shrinks it further. */
  coverSize: number;
  /** The deck's right-click menu (`useDeckMenu`). */
  menu?: MenuSource<true>;
  /** Opens the Library on the track's artist; without it the artist is plain text. */
  onArtist?: (artist: string) => void;
}) {
  const label = track.title || track.file_name;
  return (
    // Sized against the deck's width (`cqw`: the deck's content box): what the 380 px stack, the 48 px fader and two 12 px
    // gaps leave, so the cover gives way before the pads do. Not clipped, so the playing ring and glow spill past the cover's
    // edges; the title and artist clip and truncate on their own.
    <ActionContextMenu pick={pickDeck} menu={menu}>
    <div data-deck-cover={deck} style={{ width: `clamp(64px, 100cqw - 452px, ${coverSize}px)` }} className={cn("flex h-full min-h-0 shrink-0 flex-col justify-center gap-2", COVER_HIDES, mirrored ? "order-2" : "order-3")}>
      <Artwork seed={track.id} trackId={track.id} revision={track.modified_time} size={150} className={cn("aspect-square w-full shrink-0 rounded-xl object-cover outline outline-1 -outline-offset-1 outline-cm-contrast/10 transition-shadow duration-200",
        playing && "shadow-[0_0_0_2px_color-mix(in_oklch,var(--deck)_70%,transparent),0_0_14px_color-mix(in_oklch,var(--deck)_40%,transparent)]")} />
      <div className="min-w-0">
        <div className="@container overflow-hidden text-sm font-semibold leading-[1.3] tracking-[-0.01em] text-cm-text" title={label}><span className="cm-marquee">{label}</span></div>
        <div className="mt-0.5 truncate text-xs text-cm-muted" title={onArtist ? undefined : track.artist ?? undefined}>{track.artist && <ArtistLink artist={track.artist} onOpen={onArtist} className="max-w-full truncate align-bottom" />}</div>
      </div>
    </div>
    </ActionContextMenu>
  );
}
