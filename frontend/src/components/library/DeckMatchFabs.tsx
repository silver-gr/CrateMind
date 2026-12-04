import { Tip } from "../ui/tooltip";
import { cn } from "../../lib/cn";
import { Link2 } from "../../lib/icons";
import { deckMatchTerms, termsActive, toggleTerms } from "../../lib/libraryExtras";
import { usePlayer, type DeckId } from "../../lib/player";
import { usePref } from "../../lib/prefs";

/* Each button floats over the table's bottom corner on its deck's side, in the deck's colour: an outline at rest,
   filled while its filter is in the query. */
const FAB = "pointer-events-auto absolute flex h-10 cursor-pointer items-center gap-1 rounded-full border px-3 font-mono text-sm font-bold shadow-cm-3 backdrop-blur-md transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cm-cyan bottom-[calc(0.75rem+var(--cm-dock-clearance,0px))]";
const SIDE: Record<DeckId, string> = { A: "left-3", B: "right-5" };
const TONE: Record<DeckId, { rest: string; on: string }> = {
  A: { rest: "border-cm-deck-a/60 bg-cm-bg-2/85 text-cm-deck-a hover:bg-cm-deck-a/20", on: "border-cm-deck-a bg-cm-deck-a text-black/85" },
  B: { rest: "border-cm-deck-b/60 bg-cm-bg-2/85 text-cm-deck-b hover:bg-cm-deck-b/20", on: "border-cm-deck-b bg-cm-deck-b text-black/85" },
};

/**
 * «Ταιριάζει με το Deck A/B»: one floating button per loaded deck (the owner, 2026-12-04; chips in the toolbar's first
 * row before) that adds (or, pressed again, removes) a tempo and key filter (in the DJ profile, for a deck track rated
 * «υφή»: a compatible key or a «υφή» track). They float over the Library table, Deck A's at its bottom left and Deck
 * B's at its bottom right, as the decks stand under it. The layer takes no pointer; only the buttons do.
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
    <div data-deck-match className="pointer-events-none absolute inset-0 z-30">
      {decks.map(({ deck, track, terms, on }) => (
        <Tip key={deck} side="top" text={`Ταιριάζει με το Deck ${deck}: κομμάτια με παρόμοιο BPM και συμβατό κλειδί${terms.some(term => term.includes(" OR ")) ? " ή «υφή», με" : " με"} το «${track.title || track.file_name}» (${terms.join(" ")})`}>
          <button type="button" data-deck-match-button={deck} aria-pressed={on} aria-label={`Ταιριάζει με το Deck ${deck}`}
            onClick={() => onApply(toggleTerms(query, terms))} className={cn(FAB, SIDE[deck], on ? TONE[deck].on : TONE[deck].rest)}>
            <Link2 aria-hidden="true" className="size-4" />{deck}
          </button>
        </Tip>
      ))}
    </div>
  );
}
