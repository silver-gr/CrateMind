import { useMemo, type CSSProperties, type MutableRefObject, type ReactNode, type RefObject } from "react";
import { Artwork } from "./ui/Artwork";
import { TrackWaveform } from "./ui/TrackWaveform";
import type { OverviewPart } from "./ui/SpectralOverview";
import { CueMarkers } from "./PlayerCues";
import { SectionStrip, StructureMarkers } from "./StructureMarkers";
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
import { usePref } from "../lib/prefs";
import { phraseBlocks, partSpans } from "../lib/phraseBlocks";
import { sectionSpans } from "../lib/sectionSpans";
import { STRUCTURE_SURE } from "../lib/trackStructure";
import { useDeckStructure } from "../lib/trackStructureStore";
import { ArtistLink } from "./ArtistLink";

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${(seconds % 60).toString().padStart(2, "0")}`;

function elapsed(time: number): string {
  return clock(Number.isFinite(time) ? Math.max(0, Math.floor(time)) : 0);
}

/**
 * A deck's overview in the facts row under the waveforms: the whole track, wide and short, for seeking. The played part is
 * dimmed, the pad-cue flags hang from the top edge and the bass ticks stand on the bottom edge. With «Χρώμα στις μικρές
 * κυματομορφές» on «Μέρη» each part is drawn in its colour (`SpectralOverview`'s `parts`). The canvas ignores the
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
  const [sectionsOn] = usePref("waveformSections");
  const [blocksPref] = usePref("overviewBlocks");
  const [colourPref] = usePref("overviewColor");
  // Stored values are read defensively: anything but "frequency" is «Μέρη»; the block row only when exactly on (the panel's
  // height counts it the same way).
  const colour = colourPref === "frequency" ? "frequency" : "sections";
  const blocksOn = blocksPref === true;
  // The 4 px strip and the ticks standing on it: exactly the old look, only while the parts show nowhere else.
  const strip = Boolean(sectionsOn) && !blocksOn && colour === "frequency";
  const structure = useDeckStructure(track.id);
  // «Μέρη»: the parts on the blocks' bar lines (else the sections as measured), as shares of the width. One array per
  // (structure, grid, duration, colour), since this re-renders at the deck's timeupdate while it plays.
  const parts = useMemo((): OverviewPart[] | undefined => {
    if (colour !== "sections" || !structure) return undefined;
    const pb = phraseBlocks(structure, grid, seekDuration);
    const spans = pb ? partSpans(pb, seekDuration) : sectionSpans(structure.sections, seekDuration);
    const whole = seekDuration > 0 ? seekDuration : spans[spans.length - 1]?.end_s ?? 0;
    if (!(whole > 0) || spans.length === 0) return undefined;
    return spans.map(s => ({ start: s.start_s / whole, end: s.end_s / whole, kind: s.kind }));
  }, [structure, grid, seekDuration, colour]);
  const unsure = structure != null && structure.quality < STRUCTURE_SURE;
  return (
    // The cue flags' hit area is cut to the top 12 px, so most of this short strip still seeks under them.
    <div data-player-waveform className={cn("relative rounded-[4px] focus-within:ring-1 focus-within:ring-cm-cyan/70 [&_[data-player-cues]]:h-3", className)}>
      <div className="absolute inset-0 overflow-hidden rounded-[4px] bg-cm-contrast/6">
        <TrackWaveform spectral trackId={track.id} sourceRevision={track.modified_time} progress={progress} drawRef={drawRef} parts={parts} unsure={unsure} className="absolute inset-0" />
        {/* «Επισήμανση μερών» with the frequency colours and no block row: the parts' strip along the bottom, under the played part's dim. */}
        {strip && <SectionStrip trackId={track.id} duration={seekDuration} />}
        {/* The host rAF moves this element; the played part is dimmed by its child, so the dim costs no JS. */}
        <div ref={playheadRef} className="pointer-events-none absolute inset-0 z-10 will-change-transform" style={{ transform: `translateX(${progress * 100}%)` }}>
          <div aria-hidden className="absolute inset-y-0 right-full w-full bg-cm-bg/55" />
          <div className="absolute inset-y-0 -left-px w-0.5 bg-[var(--cm-playhead)]" />
        </div>
      </div>
      <CueMarkers compact cues={cues} slots={cueSlots} duration={seekDuration} canSeek={seekReady}
        onSeek={positionMs => onCueSeek(positionMs / 1000)} />
      <StructureMarkers deck={deck} trackId={track.id} duration={seekDuration} canSeek={seekReady} onSeek={onSeek} coloured={strip} />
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
 * The times and the transport (play, Sync) have two places, and a deck's width picks one (`RIDES`; the other is
 * `display: none`, so each exists once for the keyboard and a screen reader):
 * - On a deck whose cover is at least 128 px they ride on the cover (the owner, 2026-12-05): the time left, large, with the
 *   elapsed time and the deck's `status` (an error or the loading sign) on one line above the artwork, and play and Sync
 *   over the artwork's bottom edge on a dark scrim. The stack is then the FX line (`FxRackRow`), `rating` (the fast rating
 *   strip, null with its switch off; the dock is 36 px taller while it is on) and the pads, with the 48 px the time row gave
 *   back as margin: 18 px above the FX line, 20 px between it and the pads and 18 px under them in the 262 px dock
 *   (16, 12 to the rating strip, 20 and 16 with the strip on; a dock under 252 px keeps 8 px over the pads).
 * - Narrower, the cover is too small for two buttons (it shrinks to 64 px and then goes, before the pads give up any
 *   width), so the time row stands at the top of the stack: the time left with the elapsed time and the status under it,
 *   the transport on the cover's side, and the track's title in its spare width once the cover is gone. That row starts
 *   16 px in from the deck's outer edge, clear of the dock's fold button in deck B's top corner.
 * BPM and key are in the facts row under the waveforms, the octave fix («×½» / «×2») in the deck menu's «BPM», and the
 * overview there too (`DeckOverview`). The stack is the `deckinfo` size container, so the rows' variants read its real width.
 * `DeckHeader`, the cover column next to the fader: a large artwork with the title (sliding when it is too long) and artist
 * under it, centred in the dock's height. It takes the width the stack's 380 px and the fader leave, 150 px at most.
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
/**
 * The deck (the same content box) from which the times and the transport ride on the cover: 580 px, a 128 px cover
 * (128 + 452; a 1,500 px dock). Play (40 px), a 6 px gap and «SYNC ×2» (69.6 px, measured) are 115.6 px, and they keep
 * 6 px off the cover's sides, as off its bottom; a narrower cover cannot hold them.
 * One threshold, written as a pair of display classes: `RIDES` shows a box only from it up, `STANDS` only under it.
 * The other classes that follow it: the wider gaps of the stack (`STACK_ROOM` between its rows; 20 px between the rows and
 * the pads, on the stack itself in MiniPlayer, in a dock of 252 px or more) and the FX line's hairline, which goes with the
 * time row it set the effects apart from (`FxRackRow`).
 */
const RIDES = "hidden @min-[580px]/player:flex";
const STANDS = "flex @min-[580px]/player:hidden";
const STACK_ROOM = "gap-2 @min-[580px]/player:gap-3";

const TIME_LEFT = "font-mono font-bold leading-none tracking-[-0.02em] tabular-nums";
const ELAPSED = "font-mono font-semibold leading-none tracking-[-0.02em] tabular-nums text-cm-muted";

export function DeckInfo({ deck, mirrored = false, track, time, duration, transport, status, rating, menu }: {
  deck: "A" | "B";
  /** Deck B: each row reversed. */
  mirrored?: boolean;
  track: Track;
  time: number;
  duration: number;
  /** Play and Sync, in reading order: shown in the time row, on a deck too narrow for them to ride on the cover. */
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
    <div data-deck-info={deck} className={cn("flex min-w-0 shrink-0 flex-col", STACK_ROOM)}>
      {/* The time row, only on a deck too narrow for the transport to ride on the cover (`STANDS`). */}
      {/* The number read under pressure leads: a static colour change at 30 s left, no blinking. The elapsed time sits under it. */}
      {/* 16 px in from the deck's outer edge at every width: on deck B the dock's fold button stands in that corner (deck A
          mirrors it). Under a 200 px stack (a window under about 860 px) the time left and the gaps shrink instead, so the row,
          a ten-minute track's «-12:34» included, still fits beside the indent down to the app's 800 px window. */}
      <div data-deck-time-row className={cn(STANDS, "h-10 min-w-0 shrink-0 items-center gap-2 @max-[215px]/deckinfo:gap-1.5 @max-[190px]/deckinfo:gap-1", mirrored ? "flex-row-reverse pr-4" : "pl-4")}>
        <div className={cn("flex shrink-0 flex-col gap-0.5", mirrored ? "items-end" : "items-start")}>
          <span role="group" aria-label="Υπόλοιπο χρόνου" className={cn(TIME_LEFT, "text-2xl @max-[200px]/deckinfo:text-xl @max-[180px]/deckinfo:text-lg", lastSeconds(duration, time) ? "text-cm-rose" : "text-cm-text")}>
            {timeLeftText(duration, time)}
          </span>
          <span className={cn("flex h-3.5 items-center gap-1.5", mirrored && "flex-row-reverse")}>
            <span role="group" aria-label="Χρόνος αναπαραγωγής" className={cn(ELAPSED, "text-sm")}>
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

export function DeckHeader({ deck, mirrored = false, playing = false, track, coverSize, time = 0, duration = 0, transport, status, menu, onArtist }: {
  deck: "A" | "B";
  /** Deck B: the cover column on the left of the stack. */
  mirrored?: boolean;
  /** Lights the artwork ring in the deck colour. */
  playing?: boolean;
  track: Track;
  /** The artwork's largest side in px; a narrow deck shrinks it further. */
  coverSize: number;
  time?: number;
  duration?: number;
  /** Play and Sync, in reading order: over the artwork's bottom edge, on a deck wide enough for them (`RIDES`). */
  transport?: ReactNode;
  /** The deck's error or loading sign, beside the elapsed time above the artwork. */
  status?: ReactNode;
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
      {/* The times, on one line over the artwork while the transport rides on it: the time left leads at the deck's outer
          side, the elapsed time (and the status before it, as an icon or a short bar) at the fader's side. All three share
          a baseline. The time left is 20 px under a 140 px cover, so a ten-minute track's «-12:34» and «12:34» fit.
          The column is 225 px (24 - 1 + 8 + 150 + 8 + 36), so it centres on whole pixels in the 262 px dock's 245. */}
      <div data-deck-times={deck} className={cn(RIDES, "-mb-px h-6 min-w-0 shrink-0 items-baseline justify-between gap-1.5", mirrored && "flex-row-reverse")}>
        <span role="group" aria-label="Υπόλοιπο χρόνου" className={cn(TIME_LEFT, "shrink-0 text-2xl @max-[592px]/player:text-xl", lastSeconds(duration, time) ? "text-cm-rose" : "text-cm-text")}>
          {timeLeftText(duration, time)}
        </span>
        <span className={cn("flex min-w-0 items-baseline gap-1.5 [&_[role=alert]>span[aria-hidden]]:hidden", mirrored && "flex-row-reverse")}>
          {status}
          <span role="group" aria-label="Χρόνος αναπαραγωγής" className={cn(ELAPSED, "shrink-0 text-sm")}>
            {elapsed(time)}
          </span>
        </span>
      </div>
      <div className="relative aspect-square w-full shrink-0">
        <Artwork seed={track.id} trackId={track.id} revision={track.modified_time} size={150} className={cn("size-full rounded-xl object-cover outline outline-1 -outline-offset-1 outline-cm-contrast/10 transition-shadow duration-200",
          playing && "shadow-[0_0_0_2px_color-mix(in_oklch,var(--deck)_70%,transparent),0_0_14px_color-mix(in_oklch,var(--deck)_40%,transparent)]")} />
        {/* Play and Sync over the artwork: always shown (a transport is never hover-only), on a scrim that is dark in both
            themes, so the box is a `dark` scope and takes the deck's lit colour again: the buttons are the time row's own,
            with the Night Void inks. The scrim is the cover's bottom 64 px; the 40 px play button stands 6 px off its edge. */}
        {transport && (
          <div data-deck-transport={deck} style={{ "--deck": deck === "A" ? "var(--cm-deck-a)" : "var(--cm-deck-b)" } as CSSProperties}
            className={cn("dark absolute inset-x-0 bottom-0 h-16 items-center justify-center gap-1.5 rounded-b-xl bg-linear-to-t from-black/90 via-black/70 via-60% to-transparent pt-3", RIDES, mirrored && "flex-row-reverse")}>
            {transport}
          </div>
        )}
      </div>
      <div className="min-w-0">
        <div className="@container overflow-hidden text-sm font-semibold leading-[18px] tracking-[-0.01em] text-cm-text" title={label}><span className="cm-marquee">{label}</span></div>
        <div className="mt-0.5 truncate text-xs text-cm-muted" title={onArtist ? undefined : track.artist ?? undefined}>{track.artist && <ArtistLink artist={track.artist} onOpen={onArtist} className="max-w-full truncate align-bottom" />}</div>
      </div>
    </div>
    </ActionContextMenu>
  );
}
