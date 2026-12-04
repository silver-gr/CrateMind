import { Tip } from "../ui/tooltip";
import { cn } from "../../lib/cn";
import { Link2 } from "../../lib/icons";
import { deckMatchTerms, termsActive, toggleTerms } from "../../lib/libraryExtras";
import { usePlayer, type DeckId } from "../../lib/player";
import { usePref } from "../../lib/prefs";

/* A round button in its deck's colour: an outline at rest, filled while its filter is in the query; under the pointer
   the colour fills in and the letters take the filled button's dark ink (the owner, 2026-12-04). */
export const FAB_PLAIN = "border-cm-border-hi bg-cm-bg-2/85 text-cm-muted hover:text-cm-text aria-expanded:border-cm-cyan aria-expanded:bg-cm-cyan aria-expanded:text-black/85";
export const FAB = "pointer-events-auto flex h-10 shrink-0 cursor-pointer items-center justify-center rounded-full border shadow-cm-3 backdrop-blur-md transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cm-cyan";
const TONE: Record<DeckId, { rest: string; on: string }> = {
  A: { rest: "border-cm-deck-a/60 bg-cm-bg-2/85 text-cm-deck-a hover:bg-cm-deck-a/70 hover:text-black/85", on: "border-cm-deck-a bg-cm-deck-a text-black/85" },
  B: { rest: "border-cm-deck-b/60 bg-cm-bg-2/85 text-cm-deck-b hover:bg-cm-deck-b/70 hover:text-black/85", on: "border-cm-deck-b bg-cm-deck-b text-black/85" },
};

/**
 * «Ταιριάζει με το Deck A/B»: one floating button per loaded deck (the owner, 2026-12-04; chips in the toolbar's first
 * row before) that adds (or, pressed again, removes) a tempo and key filter (in the DJ profile, for a deck track rated
 * «υφή»: a compatible key or a «υφή» track). They stand at the end of the Library's floating row, at the table's bottom
 * right, after the search and «Ετικέτες» (his second word: both in that corner; A at the bottom left for an hour).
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
        <Tip key={deck} side="top" text={`Ταιριάζει με το Deck ${deck}: κομμάτια με παρόμοιο BPM και συμβατό κλειδί${terms.some(term => term.includes(" OR ")) ? " ή «υφή», με" : " με"} το «${track.title || track.file_name}» (${terms.join(" ")})`}>
          <button type="button" data-deck-match-button={deck} aria-pressed={on} aria-label={`Ταιριάζει με το Deck ${deck}`}
            onClick={() => onApply(toggleTerms(query, terms))} className={cn(FAB, "gap-1 px-3 font-mono text-sm font-bold", on ? TONE[deck].on : TONE[deck].rest)}>
            <Link2 aria-hidden="true" className="size-4" />{deck}
          </button>
        </Tip>
      ))}
    </>
  );
}
