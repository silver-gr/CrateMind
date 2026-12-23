/**
 * What he reads from a metre away: whose deck it is, time left, BPM, key and the place in the phrase. Every value stands in a box
 * of its own size (cells.ts), so none moves when another changes, and each reads the deck's values by itself: the time renders once
 * a second, the phrase once a bar.
 */
import { memo, type ReactNode } from "react";
import { toast } from "sonner";
import { BLOCKS_MISSING_TEXT } from "../../components/PhraseBlockRow";
import { Artwork } from "../../components/ui/Artwork";
import { ActionContextMenu } from "../../components/ui/context-menu";
import { Tip } from "../../components/ui/tooltip";
import type { BeatGrid } from "../../lib/beatGrid";
import { formatKey, keyColor, shownKey, uncertainKey } from "../../lib/camelot";
import { cn } from "../../lib/cn";
import { useDeckFace } from "../../lib/deckFace";
import { elapsedText, lastSeconds, nextPart, NEXT_PART_SOON_BARS, soundingKey, timeLeftText, useDeckKeys, useDeckTempos } from "../../lib/deckFacts";
import { keyShiftMark, shiftedCode } from "../../lib/keyShift";
import { pickDeck } from "../../lib/menus/deckMenu";
import type { MenuEntry, MenuSource } from "../../lib/menus/entries";
import { faderRate, formatPitchPercent, useDeckFx } from "../../lib/mixer";
import { blockSpot, blocksMissing, spotText, type PhraseBlocks } from "../../lib/phraseBlocks";
import type { DeckId } from "../../lib/player";
import { usePref } from "../../lib/prefs";
import { SECTION_COLOR } from "../../lib/sectionSpans";
import type { SectionKind, TrackStructure } from "../../lib/trackStructure";
import type { Track } from "../../lib/types";
import { Fit, Word, WordMenu } from "../blocks/word";
import { activePane } from "../keys";
import type { Box } from "../layout";
import { ejectDeck } from "../loadDeck";
import { useOneLayout } from "../useLayout";
import { deckCells, place } from "./cells";
import { bpmEntries, keyEntries, phraseEntries } from "./deckWords";
import { LONE_WHY, NO_PITCH, ownTempo, useDeckPlaying, useLone, useShown } from "./playback";
import type { Ghost } from "./useGhost";

const PRESS = "cursor-pointer rounded-sm text-left outline-none hover:bg-(--cm-hover) focus-visible:ring-2 focus-visible:ring-(--cm-focus) data-[state=open]:bg-(--cm-hover)";
const nameOf = (track: Track) => track.title || track.file_name;

// ---- Whose deck it is ----------------------------------------------------------------------------------------------------

/** `track` null: an empty deck. Without a `menu` it is only previewed; `end` then stands at the right end. */
export const OneTitle = memo(function OneTitle({ deck, track, menu, end }: { deck: DeckId; track: Track | null; menu?: MenuSource<true>; end?: ReactNode }) {
  const g = useOneLayout(), size = g.big ? 34 : 28;
  const words = track && <>
    <span className="block truncate text-sm leading-[18px] font-semibold text-cm-text">{nameOf(track)}</span>
    <span className="block truncate text-2xs leading-4 text-cm-faint">{track.artist}</span>
  </>;
  return (
    <ActionContextMenu pick={pickDeck} menu={menu}>
      <div data-one-cell="title" className="absolute flex items-center gap-2.5 px-3" style={place(deckCells(g, deck).title)}>
        <span className="w-3.5 shrink-0 font-mono text-base leading-5 font-bold text-(--deck)">{deck}</span>
        {track && <span className="shrink-0 overflow-hidden rounded-[5px]" style={{ width: size, height: size }}>
          <Artwork seed={track.id} trackId={track.id} revision={track.modified_time} size={size} glyph={false} className="size-full rounded-none" />
        </span>}
        {!track ? <span className="text-ui leading-5 text-cm-faint">Άδειο</span>
          : menu ? (
            <WordMenu entries={() => menu.entries(true)} onOpenChange={open => menu.onOpenChange?.(open, true)} back={activePane}>
              <button type="button" aria-label={`Ενέργειες του Deck ${deck}: ${nameOf(track)}`} title={nameOf(track)} className={cn("min-w-0 flex-1", PRESS)}>{words}</button>
            </WordMenu>
          ) : <div className="min-w-0 flex-1" title={nameOf(track)}>{words}</div>}
        {menu && g.mode === "mouse" ? <Eject deck={deck} /> : end}
      </div>
    </ActionContextMenu>
  );
});

function Eject({ deck }: { deck: DeckId }) {
  const playing = useDeckPlaying(deck);
  return <Word small text="Αφαίρεση" className="px-1.5 text-cm-faint" title="Αφαίρεση από το deck" disabled={playing} why={`Το Deck ${deck} παίζει`}
    onClick={() => { const why = ejectDeck(deck); if (why) toast.info(why); }}>Αφαίρεση</Word>;
}

// ---- The numbers ---------------------------------------------------------------------------------------------------------

export const OneNumbers = memo(function OneNumbers({ deck, track, ghost, menu }: { deck: DeckId; track: Track; ghost?: Ghost | null; menu?: MenuSource<true> }) {
  const { numbers } = deckCells(useOneLayout(), deck);
  return (
    <ActionContextMenu pick={pickDeck} menu={menu}>
      <div data-one-cell="numbers" className="absolute" style={place(numbers)}>
        {ghost ? <>
          <Large box={numbers.time} className="one-time text-cm-muted">{elapsedText(track.duration ?? 0)}</Large>
          <Large box={numbers.bpm} className="one-large text-cm-muted">{ownTempo(track, ghost.grid)?.toFixed(1) ?? "—"}</Large>
          <Small box={{ ...numbers.elapsed, w: numbers.key.x - 12 }} className="font-mono text-cm-faint">δεν έχει φορτωθεί</Small>
        </> : <>
          <Time deck={deck} track={track} large={numbers.time} under={numbers.elapsed} />
          <Tempo deck={deck} track={track} large={numbers.bpm} under={numbers.pitch} />
        </>}
        <Key deck={deck} track={track} ghost={!!ghost} large={numbers.key} under={numbers.note} />
        <Phrase deck={deck} track={track} ghost={ghost} box={numbers.phrase} />
      </div>
    </ActionContextMenu>
  );
});

const Large = ({ box, className, ...rest }: { box: Box; className?: string; children: ReactNode; role?: string; "aria-label"?: string }) =>
  <div {...rest} data-one-number className={cn("absolute font-mono whitespace-nowrap", className)} style={place(box)} />;
const Small = ({ box, className, children }: { box: Box; className?: string; children: ReactNode }) =>
  <div data-one-number className={cn("absolute overflow-hidden text-2xs leading-4 whitespace-nowrap", className)} style={place(box)}>{children}</div>;

function Time({ deck, track, large, under }: { deck: DeckId; track: Track; large: Box; under: Box }) {
  // The face still holds the last track while this one is on its way; the library knows how long it is.
  const ready = useDeckFace(deck, face => face?.trackId === track.id && !face.loading), error = useDeckFace(deck, face => face?.error ?? null);
  const long = useDeckFace(deck, face => face?.duration || track.duration || 0);
  const left = useDeckFace(deck, face => timeLeftText(long, face?.time ?? 0)), late = useDeckFace(deck, face => lastSeconds(long, face?.time ?? 0));
  const past = useDeckFace(deck, face => elapsedText(face?.time ?? 0));
  return <>
    <Large box={large} role="group" aria-label={`Υπόλοιπο χρόνου, Deck ${deck}`} className={cn("one-time", late ? "text-cm-rose" : "text-cm-text")}>{left}</Large>
    <Small box={under} className="font-mono text-cm-faint">
      {error ? <span role="alert" title={error} className="font-sans text-cm-rose">μη διαθέσιμο</span>
        : ready ? `${past} από ${elapsedText(long)}` : <span role="status" className="font-sans">φορτώνει</span>}
    </Small>
  </>;
}

/** BPM or key: a word that opens its menu; without `entries` plain text, whose tip says why. */
function Value({ label, box, className, color, entries, tip, children }: {
  label: string; box: Box; className: string; color?: string; entries?: () => MenuEntry[]; tip?: string; children: string;
}) {
  const props = { "data-one-number": true, "aria-label": label, style: { ...place(box), color } };
  const look = cn("one-large absolute overflow-x-clip font-mono whitespace-nowrap", className);
  if (!entries) return <Tip text={tip}><div role="group" {...props} className={look}>{children}</div></Tip>;
  return (
    <WordMenu entries={entries} back={activePane}>
      <button type="button" {...props} title={tip} className={cn(look, PRESS)}>{children}</button>
    </WordMenu>
  );
}

function Tempo({ deck, track, large, under }: { deck: DeckId; track: Track; large: Box; under: Box }) {
  const lone = useLone(deck);
  const grid = useDeckFace(deck, face => face?.grid ?? null);
  const file = useDeckFace(deck, face => !!face && !face.onEngine && !face.loading && !face.error);
  const sounds = useDeckTempos()[deck], pitch = formatPitchPercent(faderRate(useDeckFx(deck)));
  const text = (lone ? ownTempo(track, grid) : sounds)?.toFixed(1) ?? "—";
  return <>
    <Value label={`BPM και pitch, Deck ${deck}: ${text}`} box={large} className="text-cm-text" tip={lone ? LONE_WHY : undefined} entries={lone ? undefined : () => bpmEntries(deck, track)}>{text}</Value>
    {!lone && <Small box={under} className={file ? "text-cm-faint" : pitch === "0.0%" ? "font-mono text-cm-faint" : "font-mono text-(--deck) light:brightness-[0.62]"}>
      {file ? <Tip text={NO_PITCH}><span tabIndex={0}>χωρίς pitch</span></Tip> : pitch}
    </Small>}
  </>;
}

function Key({ deck, track, ghost, large, under }: { deck: DeckId; track: Track; ghost: boolean; large: Box; under: Box }) {
  const lone = useLone(deck), own = lone || ghost;
  const [format] = usePref("keyFormat");
  const published = useDeckKeys()[deck], { key, shift } = own ? { key: shownKey(track), shift: 0 } : published;
  const { keylock, pitch } = useDeckFx(deck);
  // «8A · Am» has no room: the code, and the pair in its tip.
  const sounds = soundingKey(key, shift), pair = formatKey(sounds, null, format), text = format === "both" ? formatKey(sounds, null, "camelot") : pair;
  // Without key lock the fader moves the key, so the printed one holds only at 0 %.
  const note = shift ? `από ${shiftedCode(key, 0) ?? key} ${keyShiftMark(shift)}` : !own && !keylock && pitch !== 0 ? "χωρίς lock" : uncertainKey(track) ? "αβέβαιο" : null;
  return <>
    <Value label={`Key, Deck ${deck}: ${pair}`} box={large} color={keyColor(sounds)} className="font-semibold text-cm-text" tip={lone ? LONE_WHY : pair !== text ? pair : undefined}
      entries={own ? undefined : () => keyEntries(deck, track)}>{text}</Value>
    {note && <Small box={under} className="text-cm-amber">{note}</Small>}
  </>;
}

// ---- The phrase ----------------------------------------------------------------------------------------------------------

export interface PhraseLine {
  count: string; part: string; kind?: SectionKind; soon?: boolean;
  /** «Break» «σε 5 bars», at the right end. */
  next?: { name: string; kind?: SectionKind; when: string };
  /** The bar he is on, from 1, of so many. */
  bar?: number; bars?: number;
}

/** What the line says at a place of the track; null: nothing, since the parts still load or have ended. */
export function phraseLine(blocks: PhraseBlocks | null, structure: TrackStructure | null | undefined, grid: BeatGrid | null, time: number, duration: number): PhraseLine | null {
  const bars = (n: number) => (n === 1 ? "bar" : "bars");
  if (blocks?.blocks.length) {
    const spot = blockSpot(blocks, time), text = spotText(spot);
    if (!text || spot.at === "after") return null;
    if (spot.at === "before") return { count: text.num, part: text.name };
    const { next, barsToPartEnd: left } = spot;
    return {
      count: text.num + text.den, part: text.name, kind: text.kind ?? undefined, soon: text.soon, bar: spot.bar, bars: spot.bars,
      next: { name: next?.name ?? "Τέλος", kind: next?.kind, when: `σε ${left} ${bars(left)}` },
    };
  }
  if (structure === undefined || !(duration > 0)) return null;
  const next = nextPart(grid, structure?.sections, time, duration);
  if (next) return { count: String(next.bars), part: `${bars(next.bars)} ως ${next.to}`, soon: next.bars <= NEXT_PART_SOON_BARS };
  const missing = blocksMissing(structure, grid);
  return missing && { count: "", part: BLOCKS_MISSING_TEXT[missing] };
}

function Phrase({ deck, track, ghost, box }: { deck: DeckId; track: Track; ghost?: Ghost | null; box: Box }) {
  const { grid, duration, structure, blocks } = useShown(deck, track, ghost);
  // As text, so that a quarter of a second in the same bar renders nothing.
  const line = JSON.parse(useDeckFace(deck, face => JSON.stringify(phraseLine(blocks, structure, grid, face?.time ?? 0, duration)))) as PhraseLine | null;
  if (!line) return null;
  const { count, part, kind, soon, next, bar, bars } = line, ink = (of?: SectionKind) => (of ? { color: SECTION_COLOR[of] } : undefined);
  const face = <>
    {/* From the top: a button would put it in its middle, on half a pixel. */}
    <span className="one-phrase absolute inset-x-0 top-0 flex items-baseline gap-2 whitespace-nowrap">
      {count && <Fit text={count} className={cn("one-count font-mono font-semibold", soon ? "text-cm-amber" : kind ? "text-cm-text" : "text-cm-muted")} />}
      <span className="min-w-0 flex-1 overflow-hidden text-cm-muted" style={ink(kind)}><Fit text={part} className={cn("one-part", kind && "font-semibold")} /></span>
      {next && <span className="flex shrink-0 gap-1 text-cm-muted"><span style={ink(next.kind)}><Fit text={next.name} className="one-part font-semibold" /></span><Fit text={next.when} className="one-part" /></span>}
    </span>
    {bar && bars && <Ticks w={box.w} bar={bar} bars={bars} color={ink(kind)?.color} />}
  </>;
  const props = { "data-one-number": true, style: place(box), "aria-label": `Πού είμαι στη φράση, Deck ${deck}: ${count} ${part}${next ? `, ${next.name} ${next.when}` : ""}` };
  if (ghost) return <div role="group" {...props} className="absolute overflow-hidden">{face}</div>;
  return (
    <WordMenu entries={() => phraseEntries(deck, track)} back={activePane}>
      <button type="button" {...props} className={cn("absolute overflow-hidden", PRESS, "rounded-none")}>{face}</button>
    </WordMenu>
  );
}

/** One mark per bar of the phrase; those behind him in the part's colour, the one he is on in white. */
const Ticks = memo(function Ticks({ w, bar, bars, color }: { w: number; bar: number; bars: number; color?: string }) {
  const at = (i: number) => Math.round(i * (w + 2) / bars);
  return Array.from({ length: bars }, (_, i) => (
    <span key={i} aria-hidden className={cn("absolute bottom-0 h-[3px]", i + 1 === bar ? "bg-cm-text" : i + 1 < bar ? "opacity-75" : "bg-cm-contrast/12")}
      style={{ left: at(i), width: at(i + 1) - at(i) - 2, background: i + 1 < bar ? color : undefined }} />
  ));
});
