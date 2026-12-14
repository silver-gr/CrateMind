import { Tip } from "../ui/tooltip";
import { cn } from "../../lib/cn";
import { Link2 } from "../../lib/icons";
import { deckMatchTerms, termsActive, toggleTerms } from "../../lib/libraryExtras";
import { usePlayer, type DeckId } from "../../lib/player";
import { usePref } from "../../lib/prefs";
import { FAB } from "./LibraryActionFabs";
import { BarIcon, useIconPlay } from "../layout/BarIcons";
import type { Track } from "../../lib/types";

/* A round button in its deck's colour: an outline on the floating glass at rest, filled while its filter is in the query
   (the owner, 2026-12-04); under the pointer a faint tint of the deck's colour over the blur, as every floating button
   (the owner, 2026-12-14; until then the colour filled in). */
const TONE: Record<DeckId, { rest: string; on: string }> = {
  A: { rest: "surface-menu border-cm-deck-a/60 text-cm-deck-a hover:border-cm-deck-a hover:bg-cm-deck-a/15", on: "border-cm-deck-a bg-cm-deck-a text-black/85" },
  B: { rest: "surface-menu border-cm-deck-b/60 text-cm-deck-b hover:border-cm-deck-b hover:bg-cm-deck-b/15", on: "border-cm-deck-b bg-cm-deck-b text-black/85" },
};

/**
 * «Ταιριάζει με το Deck A/B»: one floating button per loaded deck (the owner, 2026-12-04; chips in the toolbar's first
 * row before) that adds (or, pressed again, removes) a tempo and key filter (in the DJ profile, for a deck track rated
 * «υφή»: a compatible key or a «υφή» track). They stand at the end of the Library's floating row, at the table's bottom
 * right, after the search and «Ετικέτες» and before the library actions.
 */
export function DeckMatchFabs({ query, onApply }: { query: string; onApply: (q: string) => void }) {
  const { slots } = usePlayer();
  const dj = usePref("libraryProfile")[0] === "dj";
  const decks = (["A", "B"] as DeckId[]).flatMap(deck => {
    const track = slots[deck].track;
    const terms = track ? deckMatchTerms(track, dj) : [];
    return track && terms.length ? [{ deck, track, terms, on: termsActive(query, terms) }] : [];
  });
  if (!decks.length) return null;
  return (
    <>
      {decks.map(({ deck, track, terms, on }) => (
        <DeckMatchFab key={deck} deck={deck} track={track} terms={terms} on={on} onPress={() => onApply(toggleTerms(query, terms))} />
      ))}
    </>
  );
}

function DeckMatchFab({ deck, track, terms, on, onPress }: { deck: DeckId; track: Track; terms: string[]; on: boolean; onPress: () => void }) {
  const glyph = useIconPlay();
  return (
    <Tip side="left" text={`Ταιριάζει με το Deck ${deck}: κομμάτια με παρόμοιο BPM και συμβατό κλειδί${terms.some(term => term.includes(" OR ")) ? " ή «υφή», με" : " με"} το «${track.title || track.file_name}» (${terms.join(" ")})`}>
      <button type="button" data-deck-match-button={deck} aria-pressed={on} aria-label={`Ταιριάζει με το Deck ${deck}`} {...glyph.hover}
        onClick={() => { glyph.play(); onPress(); }} className={cn(FAB, "gap-1 px-3 font-mono text-sm font-bold", on ? TONE[deck].on : TONE[deck].rest)}>
        <BarIcon ref={glyph.icon} icon={Link2} className="size-4" />{deck}
      </button>
    </Tip>
  );
}
