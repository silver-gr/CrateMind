import { useEffect, useLayoutEffect, useMemo, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Artwork } from "./ui/Artwork";
import { UNCERTAIN_KEY_TITLE } from "./ui/KeyBadge";
import { CircleAlert } from "../lib/icons";
import { ActionContextMenu } from "./ui/context-menu";
import type { BeatGrid } from "../lib/beatGrid";
import { shownKey, formatKey, keyColor, uncertainKey, type KeyFormat } from "../lib/camelot";
import { NEXT_PART_SOON_BARS, elapsedText, keyRelation, lastSeconds, loopText, nextPart, publishDeckClock, publishDeckKey, publishDeckTempo, soundingKey, tempoGapText, timeLeftText, useDeckKeys, useDeckTempos } from "../lib/deckFacts";
import { appliedKeyShift, keyShiftMark, keyShiftText, shiftedCode, suggestKeyShift, type KeyShiftSuggestion } from "../lib/keyShift";
import { usePref } from "../lib/prefs";
import type { MenuSource } from "../lib/menus/entries";
import { deckTransportOf, transportOwnerOf } from "../lib/mix/deckTransport";
import { useMixStatus } from "../lib/mix/mixSession";
import { pickDeck } from "../lib/menus/deckMenu";
import { setDeckKeyShift, useDeckFx, useSyncLock } from "../lib/mixer";
import type { DeckCommand } from "../lib/midi";
import type { DeckId } from "../lib/player";
import { useDeckStructure } from "../lib/trackStructureStore";
import { blockIndexAt, blockSpot, blocksMissing, phraseBlocks, spotText, type BlockSpot } from "../lib/phraseBlocks";
import { SECTION_COLOR } from "../lib/sectionSpans";
import type { Track } from "../lib/types";
import { cn } from "../lib/cn";
import { ArtistLink } from "./ArtistLink";
import { MixPointChip } from "./MixPointChip";
import { PhraseBlockRow } from "./PhraseBlockRow";
import { PreTriggerChip } from "./PreTriggerChip";
import { Tip } from "./ui/tooltip";
import { usePurePlaying } from "../lib/audio/purePlayState";
import { PURE_PLAYING_TIP } from "../lib/purePlayText";

/** The deck's letter at the outer end of its half, in the deck colour. */
export function FactsLetter({ deck }: { deck: "A" | "B" }) {
  return (
    <span aria-hidden className="flex size-5 shrink-0 items-center justify-center rounded-[5px] bg-[color-mix(in_oklch,var(--deck)_22%,transparent)] font-mono text-xs font-bold leading-none text-[var(--deck)] ring-1 ring-inset ring-[color-mix(in_oklch,var(--deck)_55%,transparent)] light:text-black/80">{deck}</span>
  );
}

// Coloured numbers on the white Solar Void glass: the deck colour, darkened until it reads as ink.
const deckInk = "text-[var(--deck)] light:brightness-[0.62]";

type LoopCmd = "loop-toggle" | "loop-half" | "loop-double";

/** A loop button sends the deck the command the controller's button sends. A Control-click is the deck menu's, never a press. */
function sendLoop(e: MouseEvent, deck: DeckId, cmd: LoopCmd) {
  if (e.ctrlKey) return;
  window.dispatchEvent(new CustomEvent<DeckCommand>("cratemind:deck", { detail: { deck, cmd, value: 0 } }));
}

function LoopStep({ deck, cmd, text, tip, display = false }: { deck: DeckId; cmd: LoopCmd; text: string; tip: string; display?: boolean }) {
  return (
    <Tip side="bottom" text={tip}>
      <button type="button" aria-label={`${tip}, Deck ${deck}`} onClick={e => sendLoop(e, deck, cmd)}
        className={cn("h-5 w-5 shrink-0 cursor-pointer rounded-[4px] font-mono text-legend font-bold leading-5 text-cm-faint transition-colors hover:bg-cm-contrast/8 hover:text-cm-text focus-visible:outline-2 focus-visible:outline-cm-cyan", display && "@max-[256px]/display:hidden")}>
        {text}
      </button>
    </Tip>
  );
}

/** «+1 → 9A» / «Αρχικό → 8A»: the shift a suggestion offers and the key it gives. */
export const suggestionText = (s: KeyShiftSuggestion) => `${s.shift === 0 ? "Αρχικό" : keyShiftText(s.shift)} → ${s.code}`;

/**
 * «+1 → 9A ταιριάζει»: on a paused deck whose key clashes with the other deck's, the one shift that makes them mix; a click
 * plays the deck in that key (with key lock). A Control-click is the deck menu's, never a press. Keys are Camelot codes here,
 * as in the menu's «Τονικότητα». It is the one item of the row that gives way: it shrinks (and truncates) before anything
 * else, drops «ταιριάζει» under 760 px and itself under 660 px of room (the row's widest texts take about 545 px there).
 */
function KeyShiftOffer({ deck, offer, other: otherText, display = false }: { deck: DeckId; offer: KeyShiftSuggestion; other: string; display?: boolean }) {
  const otherDeck = deck === "A" ? "B" : "A";
  // «3A», never the stored text: no «~» of an uncertain key and no tag spelling («06m», «A# minor»).
  const other = shiftedCode(otherText, 0) ?? otherText;
  const tip = offer.shift === 0
    ? `Πίσω στο αρχικό key (${offer.code}): ταιριάζει με το Deck ${otherDeck} (${other})`
    : `Μετατόπιση τονικότητας ${keyShiftText(offer.shift)} (${offer.code}): ταιριάζει με το Deck ${otherDeck} (${other}). Ανάβει το key lock.`;
  return (
    <Tip side="bottom" text={tip}>
      <button type="button" data-key-shift-offer aria-label={`${tip}, Deck ${deck}`} onClick={e => { if (!e.ctrlKey) setDeckKeyShift(deck, offer.shift); }}
        className={cn("min-w-0 cursor-pointer truncate rounded-[4px] border border-cm-cyan/40 bg-cm-cyan/10 px-1.5 font-mono text-2xs font-bold leading-5 text-cm-cyan transition-colors hover:bg-cm-cyan/20 focus-visible:outline-2 focus-visible:outline-cm-cyan", !display && "@max-[660px]/facts:hidden")}>
        {suggestionText(offer)}{!display && <span className="font-sans font-semibold @max-[760px]/facts:hidden"> ταιριάζει</span>}
      </button>
    </Tip>
  );
}

/** «Bar 14 από 16 της φράσης · Drop · 3 bars ως το Break»; before the first block «Εισαγωγή σε 3 bars». */
export function placeTip(spot: BlockSpot): string {
  const bars = (n: number) => `${n} ${n === 1 ? "bar" : "bars"}`;
  if (spot.at === "before") return `${spot.part.name} σε ${bars(Math.abs(spot.bar))}`;
  if (spot.at === "after") return "";
  return `Bar ${spot.bar} από ${spot.bars} της φράσης · ${spot.part.name} · ${bars(spot.barsToPartEnd)} ως ${spot.next ? `το ${spot.next.name}` : "το τέλος"}`;
}

/**
 * «14/16 · Drop»: the bar in the phrase block (amber in the part's last 8 bars), the block's length and the part's name in
 * its colour; before the first block «−3 · Εισαγωγή», muted. The part's name drops out first on a narrow half, as the
 * countdown's does (both keep `data-facts-next-part` and `data-facts-part-name` for the chips' room rules).
 */
function PhrasePlace({ spot, place, display = false }: { spot: BlockSpot; place: NonNullable<ReturnType<typeof spotText>>; display?: boolean }) {
  const before = spot.at === "before";
  return (
    <Tip side="bottom" text={placeTip(spot)}>
      <span data-facts-next-part data-facts-place tabIndex={display ? 0 : undefined}
        className={cn("grid h-[30px] min-w-[54px] shrink-0 grid-cols-[auto_auto] content-center justify-center tabular-nums", display && "focus-visible:outline-2 focus-visible:outline-cm-cyan")}>
        <span className={cn("text-right font-mono text-base font-bold leading-[16px] tracking-tight", before ? "text-cm-muted" : place.soon ? "text-cm-amber" : "text-cm-text", !place.den && "col-span-2 text-center")}>{place.num}</span>
        {place.den && <span className="self-end font-mono text-xs font-medium leading-[14px] text-cm-muted">{place.den}</span>}
        <span data-facts-part-name className={cn("col-span-2 max-w-[96px] truncate text-center text-2xs font-semibold leading-[13px]", display ? "@max-[256px]/display:hidden" : "@max-[470px]/facts:hidden", before && "text-cm-muted")}
          style={before || !place.kind ? undefined : { color: SECTION_COLOR[place.kind] }}>{place.name}</span>
      </span>
    </Tip>
  );
}

/**
 * The centre cell's two lines, under the playhead: whether the two keys mix («KEY ✓ 8A · 9A», only the mark is coloured), then
 * which deck follows the other while a Sync lock holds («B ακολουθεί A», in the follower's colour), else how far apart the
 * two tempos are («Δ 1.1 BPM»). Each line is left out while a deck has nothing to compare. `large`: the lines on their own
 * between the cell's corner buttons and its bottom row, in the 12 px type (the row with «Γραμμή φράσεων» is 82 px tall,
 * the owner, 2026-12-14: "we have space unused"); otherwise 10 px, the first line between the corner buttons.
 */
export function FactsCentre({ large = false }: { large?: boolean }) {
  const follower = useSyncLock();
  const tempos = useDeckTempos();
  const decks = useDeckKeys();
  // The keys as they sound: a deck's key shift moves its key (lib/keyShift.ts). Key and shift come from the same entry, which
  // each half publishes before paint, so a new track never shows for a frame with the old track's shift.
  const keys = keyRelation(soundingKey(decks.A.key, decks.A.shift), soundingKey(decks.B.key, decks.B.shift));
  const gap = tempoGapText(tempos.A, tempos.B);
  return (
    // The mono's spaces drawn 2 px narrower, so the widest pair, «KEY ✕ 12A · 11B», keeps clear of «Q» and the settings
    // button in the corners beside it (the owner, 2026-12-14).
    <div className={cn("grid h-[30px] place-items-center whitespace-nowrap font-mono font-bold leading-none [word-spacing:-2px]",
      large ? "grid-rows-[16px_14px] text-xs" : "grid-rows-[18px_12px] text-legend")}>
      {keys && (
        <Tip side="bottom" text={keys.fit ? "Τα δύο keys ταιριάζουν" : "Τα δύο keys δεν ταιριάζουν"}>
        <span className="row-start-1 text-cm-text/85">
          KEY <span className={keys.fit ? "text-emerald-400 light:text-emerald-700" : "text-cm-rose"}>{keys.fit ? "✓" : "✕"}</span> {keys.a} · {keys.b}
          <span className="sr-only">{keys.fit ? " (ταιριάζουν)" : " (δεν ταιριάζουν)"}</span>
        </span>
        </Tip>
      )}
      {follower
        ? <span style={{ "--deck": follower === "A" ? "var(--cm-deck-a)" : "var(--cm-deck-b)" } as CSSProperties} className={cn("row-start-2 font-sans", deckInk)}>{follower} ακολουθεί {follower === "A" ? "B" : "A"}</span>
        : gap && <span className="row-start-2 text-cm-muted">{gap}</span>}
    </div>
  );
}

/**
 * One deck's readouts, kept in its player tree while the markup moves between the facts row and the dock display.
 * Its numbers and its overview come from the same source. From the playhead outwards: time left, key, tempo with the
 * pitch, the place in the phrase («14/16 · Drop», or the bars to the next part with «Ένδειξη μέρους» on the countdown or
 * without phrase blocks), the loop size, title and artist, the deck's letter. Deck B is mirrored, so both time-left
 * numbers and both keys flank the centre. A narrow half drops, in this order: title, «LOOP», the part's name, the pitch
 * (at 600, 540, 470 and 380 px of room inside the half: windows under about 1380, 1260, 1120 and 940 px); the time left, the
 * key, the tempo and the bars number never hide. The steps leave room for the widest texts («-10:00», «10A», «LOOP 16»).
 * `children` is the overview under the numbers, and with «Γραμμή φράσεων» on the phrase block row follows it; `compact` (a
 * window too short for them) keeps the numbers alone. A right-click
 * anywhere on the half, the overview included (a right-click never seeks), opens the deck's `menu`.
 */
export function DeckFacts({ deck, mirrored = false, track, time, duration, tempo, pitch, grid, loop, keyFormat, compact = false, menu, onArtist, onEngine = false, playing = false,
  variant = "row", slot, transport, status, lit = false, children }: {
  deck: "A" | "B";
  mirrored?: boolean;
  track: Track;
  time: number;
  duration: number;
  /** The track's BPM at the pitch fader's rate; null without a BPM. */
  tempo: number | null;
  /** «-0.7%»; null on a deck that cannot change its tempo. */
  pitch: string | null;
  grid: BeatGrid | null;
  /** The length the next loop gets, in beats, and whether a loop runs now. */
  loop: { beats: number; on: boolean };
  keyFormat: KeyFormat;
  compact?: boolean;
  /** The deck's right-click menu (`useDeckMenu`). */
  menu?: MenuSource<true>;
  /** Opens the Library on the track's artist; without it the artist is plain text. */
  onArtist?: (artist: string) => void;
  /** The deck plays on the stretch engine (only there does a key shift sound, and only there is one offered). */
  onEngine?: boolean;
  /** The deck is playing: a key shift is offered only on a paused deck, the one being prepared. */
  playing?: boolean;
  variant?: "row" | "display";
  /** Undefined renders inline; null keeps the publisher mounted with no visible readouts. */
  slot?: HTMLElement | null;
  transport?: ReactNode;
  status?: ReactNode;
  lit?: boolean;
  children?: ReactNode;
}) {
  useEffect(() => {
    publishDeckTempo(deck, tempo);
    return () => publishDeckTempo(deck, null);
  }, [deck, tempo]);
  const fx = useDeckFx(deck);
  const base = shownKey(track);
  const shift = appliedKeyShift(fx, onEngine);
  // The centre reads the sounding key before paint. This effect belongs to the deck, so moving its portal leaves it live.
  useLayoutEffect(() => {
    publishDeckKey(deck, { key: base, shift });
    return () => publishDeckKey(deck, null);
  }, [deck, base, shift]);
  const otherKeys = useDeckKeys()[deck === "A" ? "B" : "A"];
  const other = soundingKey(otherKeys.key, otherKeys.shift);
  // Never while a set mix, a preview or a transition holds the deck: a shift there would change what it is about to play.
  const held = useMixStatus() !== "idle" || transportOwnerOf(deck) !== null;
  const offer = onEngine && !playing && !held ? suggestKeyShift(base, shift, other) : null;
  const baseCode = shiftedCode(base, 0);
  const sounding = soundingKey(base, shift);
  // «Βοηθός σημείου μίξης»: this half publishes its playhead for the other half's chip, only while the switch is on.
  const [mixHelper] = usePref("mixPointHelper");
  const [preTriggerOn] = usePref("preTrigger");
  const clockPlaying = mixHelper ? deckTransportOf(deck)?.playing ?? false : false;
  useEffect(() => {
    if (!mixHelper) return;
    publishDeckClock(deck, { time: clockPlaying ? time : 0, playing: clockPlaying });
  }, [mixHelper, deck, time, clockPlaying]);
  useEffect(() => (mixHelper ? () => publishDeckClock(deck, null) : undefined), [mixHelper, deck]);
  // The structure is read once here, kept while an analysis's new answer is on its way, and feeds the countdown, the
  // place in the phrase and the block row under the overview.
  const structure = useDeckStructure(track.id);
  const pb = useMemo(() => phraseBlocks(structure, grid, duration), [structure, grid, duration]);
  const [blocksPref] = usePref("overviewBlocks");
  const [partView] = usePref("factsPartView");
  // «Ένδειξη μέρους»: anything but "countdown" stored reads as the place in the phrase; without blocks the countdown shows.
  const phrase = partView !== "countdown" && pb != null;
  const spot = phrase ? blockSpot(pb, time) : null;
  const place = spot ? spotText(spot) : null;
  const part = phrase ? null : nextPart(grid, structure?.sections, time, duration);
  const active = pb ? blockIndexAt(pb, time) : -1;
  // «Καθαρή αναπαραγωγή στο 0%»: while the deck sounds on the direct path, its «0.0%» is cyan (never while the switch is off).
  const pure = usePurePlaying(deck);
  const color = keyColor(sounding);
  const title = track.title || track.file_name;
  const row = (
    <ActionContextMenu pick={pickDeck} menu={menu}>
    <div data-deck-facts-half role="group" aria-label={`Στοιχεία Deck ${deck}`} className="flex min-w-0 flex-1 flex-col">
      <div className={cn("flex h-[30px] min-w-0 shrink-0 items-center gap-3 @max-[380px]/facts:gap-2", mirrored && "flex-row-reverse",
        // While the mix-point chip shows, the loop controls and then the part's name give it room first; once the countdown
        // loses its «Ξεκίνα σε», the deck's own bar count goes too, so two bare bar counts never stand side by side.
        mixHelper && "@max-[760px]/facts:[&:has([data-mix-point])_[data-facts-loop]]:hidden @max-[650px]/facts:[&:has([data-mix-point])_[data-facts-part-name]]:hidden @max-[570px]/facts:[&:has([data-mix-point-count])_[data-facts-next-part]]:hidden",
        // A selectable return needs room for its chevron even with a long exit name and three-digit countdown.
        mixHelper && "@max-[650px]/facts:[&:has([data-bass-returns])]:gap-1 @max-[570px]/facts:[&:has([data-bass-returns])_[data-facts-next-part]]:hidden",
        // «Ενέργειες στο τέλος του μέρους»: the waiting chip takes the same room first.
        preTriggerOn && "@max-[760px]/facts:[&:has([data-pre-trigger])_[data-facts-loop]]:hidden @max-[650px]/facts:[&:has([data-pre-trigger])_[data-facts-part-name]]:hidden")}>
        {/* Once the title has dropped out, this takes its room, so the numbers stay beside the playhead. */}
        <span aria-hidden className="hidden min-w-0 flex-1 @max-[600px]/facts:block" />
        <span className={cn("min-w-0 flex-1 truncate text-xs text-cm-muted @max-[600px]/facts:hidden", mirrored && "text-right")} title={track.artist ? `${title} · ${track.artist}` : title}>
          <span className="font-semibold text-cm-text">{title}</span>{track.artist && " · "}{track.artist && <ArtistLink artist={track.artist} onOpen={onArtist} />}
        </span>
        {/* The loop's controls: what the controller's AUTO LOOP row does (on or off, half, double), for a deck without one. */}
        <span data-facts-loop role="group" aria-label={`Loop, Deck ${deck}`} className="flex shrink-0 items-center gap-0.5 @max-[540px]/facts:hidden">
          <LoopStep deck={deck} cmd="loop-half" text="÷2" tip="Μισό μήκος loop" />
          <Tip side="bottom" text={loop.on ? "Τρέχει loop · πάτησε για έξοδο" : "Πάτησε για loop με αυτό το μήκος, σε beats"}>
          <button type="button" aria-pressed={loop.on} onClick={e => sendLoop(e, deck, "loop-toggle")}
            className={cn("shrink-0 cursor-pointer rounded-[4px] border px-1.5 font-mono text-2xs font-bold leading-5 transition-colors focus-visible:outline-2 focus-visible:outline-cm-cyan",
              loop.on ? cn("border-[color-mix(in_oklch,var(--deck)_60%,transparent)] bg-[color-mix(in_oklch,var(--deck)_18%,transparent)]", deckInk) : "border-cm-line/20 text-cm-faint hover:border-cm-line/40 hover:text-cm-text dark:border-white/10 dark:hover:border-white/25")}>
            {loopText(loop.beats)}
          </button>
          </Tip>
          <LoopStep deck={deck} cmd="loop-double" text="×2" tip="Διπλό μήκος loop" />
        </span>
        {mixHelper && <MixPointChip deck={deck} trackId={track.id} time={time} duration={duration} grid={grid} />}
        {preTriggerOn && <PreTriggerChip deck={deck} />}
        {spot && place && <PhrasePlace spot={spot} place={place} />}
        {part && (
          <Tip side="bottom" text="Bars μέχρι το επόμενο μέρος του κομματιού">
          <span data-facts-next-part className="flex shrink-0 items-baseline gap-1.5 tabular-nums">
            <span className={cn("font-mono text-2xl font-bold leading-none tracking-[-0.02em]", part.bars <= NEXT_PART_SOON_BARS ? "text-cm-amber" : deckInk)}>{part.bars}</span>
            <span className="text-xs font-medium text-cm-muted">bars<span data-facts-part-name className="@max-[470px]/facts:hidden"> → {part.to}</span></span>
          </span>
          </Tip>
        )}
        <span className="flex shrink-0 items-baseline gap-1.5 font-mono tabular-nums">
          <span role="group" aria-label={`Tempo, Deck ${deck}`} className="text-xl font-bold leading-none text-cm-text">{tempo != null ? tempo.toFixed(1) : "—"}</span>
          {pitch && !pure && <span className={cn("text-2xs font-semibold @max-[380px]/facts:hidden", pitch === "0.0%" ? "text-cm-muted" : deckInk)}>{pitch}</span>}
          {pitch && pure && (
            <Tip side="bottom" text={PURE_PLAYING_TIP}>
              <span data-pure-play tabIndex={0} aria-label={`${pitch}, ${PURE_PLAYING_TIP}`} className="text-2xs font-semibold text-cm-cyan focus-visible:outline-2 focus-visible:outline-cm-cyan @max-[380px]/facts:hidden">{pitch}</span>
            </Tip>
          )}
        </span>
        {offer && other && <KeyShiftOffer deck={deck} offer={offer} other={other} />}
        <span className="flex h-6 shrink-0 -translate-y-px items-center rounded-md border border-cm-line/20 px-1.5 font-mono text-lg font-bold leading-none text-cm-muted"
          style={color ? { color, borderColor: `color-mix(in oklch, ${color} 40%, transparent)`, backgroundColor: `color-mix(in oklch, ${color} 12%, transparent)` } : undefined}>
          {formatKey(sounding, null, keyFormat)}
          {/* A key shift: the mark after the key it gives («9A ↑1»); the bubble names the track's own key. */}
          {shift !== 0 && (
            <Tip side="bottom" text={`Μετατόπιση τονικότητας ${keyShiftText(shift)}${baseCode ? `: το αρχικό key είναι ${formatKey(baseCode, null, keyFormat)}` : ""}`}>
              <span data-key-shift tabIndex={0} className="ml-1 text-xs focus-visible:outline-2 focus-visible:outline-cm-cyan">
                {keyShiftMark(shift)}<span className="sr-only"> (μετατόπιση τονικότητας {keyShiftText(shift)}{baseCode ? `, αρχικό key ${formatKey(baseCode, null, keyFormat)}` : ""})</span>
              </span>
            </Tip>
          )}
          {/* An uncertain key: a warning icon whose bubble says why (every chip here is outlined, so the outline cannot say it). */}
          {uncertainKey(track) && (
            <Tip side="bottom" text={UNCERTAIN_KEY_TITLE}>
              <span data-key-unsure tabIndex={0} aria-label={UNCERTAIN_KEY_TITLE} className="ml-1 flex items-center text-cm-amber focus-visible:outline-2 focus-visible:outline-cm-cyan">
                <CircleAlert aria-hidden="true" className="size-3.5" />
              </span>
            </Tip>
          )}
        </span>
        <span role="group" aria-label={`Υπόλοιπο χρόνου, Deck ${deck}`} className={cn("shrink-0 font-mono text-[28px] font-bold leading-none tracking-[-0.03em] tabular-nums", lastSeconds(duration, time) ? "text-cm-rose" : "text-cm-text")}>
          {timeLeftText(duration, time)}
        </span>
        {/* The deck's letter closes the row at the centre side, beside the time left. */}
        <span className="flex shrink-0"><FactsLetter deck={deck} /></span>
      </div>
      {!compact && children}
      {/* «Γραμμή φράσεων»: given the blocks and which is lit, never the time, so it re-renders only when the lit block changes. */}
      {!compact && blocksPref === true && (
        <PhraseBlockRow deck={deck} pb={pb} duration={duration} active={active} loading={structure === undefined} missing={structure === undefined ? null : blocksMissing(structure, grid)} />
      )}
    </div>
    </ActionContextMenu>
  );

  const displayRow = cn("flex h-7.5 min-w-0 shrink-0 items-center justify-between gap-2", mirrored && "flex-row-reverse text-right");
  const display = (
    // Measure the full width before the display's 18 px of padding and borders.
    <div className="@container/display size-full min-h-0">
      <ActionContextMenu pick={pickDeck} menu={menu}>
        <div data-deck-display={deck} role="group" aria-label={`Οθόνη Deck ${deck}`}
          className="flex size-full min-h-0 flex-col justify-between gap-0.5 rounded-xl border border-cm-border bg-[var(--cm-well)] px-2 py-2">
          <div className={displayRow}>
            <Artwork seed={track.id} trackId={track.id} revision={track.modified_time} size={30}
              className={cn("size-7.5 shrink-0 rounded-md object-cover outline outline-1 -outline-offset-1 outline-cm-contrast/10",
                lit && "shadow-[0_0_0_2px_color-mix(in_oklch,var(--deck)_70%,transparent),0_0_14px_color-mix(in_oklch,var(--deck)_40%,transparent)]")} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-ui font-semibold leading-[15px] text-cm-text" title={title}>{title}</div>
              {track.artist && (
                <div className="truncate text-xs leading-[15px] text-cm-muted" title={onArtist ? undefined : track.artist}>
                  <ArtistLink artist={track.artist} onOpen={onArtist} className="max-w-full truncate align-bottom" />
                </div>
              )}
            </div>
            <span className={cn("flex shrink-0 items-center gap-1 [&_[role=alert]>span[aria-hidden]]:hidden", mirrored && "flex-row-reverse")}>
              {status}
              <span role="group" aria-label="Χρόνος αναπαραγωγής" className="font-mono text-2xs font-semibold leading-none tabular-nums text-cm-muted">
                {elapsedText(time)}
              </span>
            </span>
          </div>
          <div className={displayRow}>
            <span role="group" aria-label={`Υπόλοιπο χρόνου, Deck ${deck}`}
              className={cn("shrink-0 font-mono text-3xl font-bold leading-none tracking-[-0.03em] tabular-nums @max-[256px]/display:text-2xl",
                lastSeconds(duration, time) ? "text-cm-rose" : "text-cm-text")}>
              {timeLeftText(duration, time)}
            </span>
            <span className="flex h-6 min-w-0 items-center rounded-md border border-cm-line/20 px-1.5 font-mono text-lg font-bold leading-none text-cm-muted"
              style={color ? { color, borderColor: `color-mix(in oklch, ${color} 40%, transparent)`, backgroundColor: `color-mix(in oklch, ${color} 12%, transparent)` } : undefined}>
              {keyFormat === "both" ? (
                <Tip side="bottom" text={formatKey(sounding, null, "both")}>
                  <span tabIndex={0} className="truncate focus-visible:outline-2 focus-visible:outline-cm-cyan">{formatKey(sounding, null, "camelot")}</span>
                </Tip>
              ) : <span className="truncate">{formatKey(sounding, null, keyFormat)}</span>}
              {shift !== 0 && (
                <Tip side="bottom" text={`Μετατόπιση τονικότητας ${keyShiftText(shift)}${baseCode ? `: το αρχικό key είναι ${formatKey(baseCode, null, keyFormat)}` : ""}`}>
                  <span data-key-shift tabIndex={0} className="ml-1 shrink-0 text-xs focus-visible:outline-2 focus-visible:outline-cm-cyan">
                    {keyShiftMark(shift)}<span className="sr-only"> (μετατόπιση τονικότητας {keyShiftText(shift)}{baseCode ? `, αρχικό key ${formatKey(baseCode, null, keyFormat)}` : ""})</span>
                  </span>
                </Tip>
              )}
              {uncertainKey(track) && (
                <Tip side="bottom" text={UNCERTAIN_KEY_TITLE}>
                  <span data-key-unsure tabIndex={0} aria-label={UNCERTAIN_KEY_TITLE} className="ml-1 flex shrink-0 items-center text-cm-amber focus-visible:outline-2 focus-visible:outline-cm-cyan">
                    <CircleAlert aria-hidden="true" className="size-3.5" />
                  </span>
                </Tip>
              )}
            </span>
          </div>
          <div className={displayRow}>
            <span className={cn("flex shrink-0 items-baseline gap-1.5 font-mono tabular-nums", mirrored && "flex-row-reverse")}>
              <span role="group" aria-label={`Tempo, Deck ${deck}`} className="text-xl font-bold leading-none text-cm-text">{tempo != null ? tempo.toFixed(1) : "—"}</span>
              {pitch && !pure && <span className={cn("text-2xs font-semibold", pitch === "0.0%" ? "text-cm-muted" : deckInk)}>{pitch}</span>}
              {pitch && pure && (
                <Tip side="bottom" text={PURE_PLAYING_TIP}>
                  <span data-pure-play tabIndex={0} aria-label={`${pitch}, ${PURE_PLAYING_TIP}`} className="text-2xs font-semibold text-cm-cyan focus-visible:outline-2 focus-visible:outline-cm-cyan">{pitch}</span>
                </Tip>
              )}
            </span>
            {spot && place && <PhrasePlace spot={spot} place={place} display />}
            {part && (
              <Tip side="bottom" text={`Bars μέχρι το επόμενο μέρος: ${part.to}`}>
                <span data-facts-next-part tabIndex={0} className="flex min-w-0 items-baseline gap-1 tabular-nums focus-visible:outline-2 focus-visible:outline-cm-cyan">
                  <span className={cn("shrink-0 font-mono text-2xl font-bold leading-none tracking-[-0.02em]", part.bars <= NEXT_PART_SOON_BARS ? "text-cm-amber" : deckInk)}>{part.bars}</span>
                  <span className="flex min-w-0 items-baseline text-xs font-medium text-cm-muted">
                    <span className="shrink-0">bars</span>
                    <span data-facts-part-name className="min-w-0 max-w-24 truncate @max-[256px]/display:hidden">&nbsp;→ {part.to}</span>
                  </span>
                </span>
              </Tip>
            )}
          </div>
          <div className={cn(displayRow, "h-8")}>
            <span className={cn("flex shrink-0 items-center gap-1 [&_[data-playback-toggle]]:size-8 [&_[data-playback-toggle]_svg]:size-3.5 @max-[256px]/display:[&_button[aria-pressed]]:px-1.5",
              mirrored && "flex-row-reverse")}>
              {transport}
            </span>
            <span data-facts-loop role="group" aria-label={`Loop, Deck ${deck}`} className="flex shrink-0 items-center gap-0.5">
              <LoopStep deck={deck} cmd="loop-half" text="÷2" tip="Μισό μήκος loop" display />
              <Tip side="bottom" text={loop.on ? "Τρέχει loop · πάτησε για έξοδο" : "Πάτησε για loop με αυτό το μήκος, σε beats"}>
                <button type="button" aria-pressed={loop.on} onClick={e => sendLoop(e, deck, "loop-toggle")}
                  className={cn("shrink-0 cursor-pointer rounded-[4px] border px-1.5 font-mono text-2xs font-bold leading-5 transition-colors focus-visible:outline-2 focus-visible:outline-cm-cyan",
                    loop.on ? cn("border-[color-mix(in_oklch,var(--deck)_60%,transparent)] bg-[color-mix(in_oklch,var(--deck)_18%,transparent)]", deckInk) : "border-cm-line/20 text-cm-faint hover:border-cm-line/40 hover:text-cm-text dark:border-white/10 dark:hover:border-white/25")}>
                  {loopText(loop.beats)}
                </button>
              </Tip>
              <LoopStep deck={deck} cmd="loop-double" text="×2" tip="Διπλό μήκος loop" display />
            </span>
          </div>
          <div className={cn("hidden has-[*]:flex flex-wrap items-center gap-1", mirrored && "flex-row-reverse text-right")}>
            {offer && other && <KeyShiftOffer deck={deck} offer={offer} other={other} display />}
            {mixHelper && <MixPointChip deck={deck} trackId={track.id} time={time} duration={duration} grid={grid} display />}
            {preTriggerOn && <PreTriggerChip deck={deck} />}
          </div>
        </div>
      </ActionContextMenu>
    </div>
  );
  const out = variant === "display" ? display : row;
  return slot === undefined ? out : slot ? createPortal(out, slot) : null;
}
