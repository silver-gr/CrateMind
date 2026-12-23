/**
 * Both decks, the line between them and the mixer, in the box of `useOneLayout().decks`. The hidden players own the sound
 * (components/MiniPlayer.tsx): everything here reads what they publish and sends the commands the controller sends. The whole
 * region lets Space and 1 to 8 through to the decks, whatever was pressed last in it.
 */
import { memo, type CSSProperties, type ReactNode } from "react";
import { toast } from "sonner";
import { ErrorBoundary } from "../../components/ErrorBoundary";
import { cn } from "../../lib/cn";
import { useDeckMenu } from "../../lib/menus/useDeckMenu";
import { usePlayer, type DeckId } from "../../lib/player";
import { isMacPlatform } from "../../lib/settingsWindow";
import { useTrackDrop } from "../../lib/trackDrag";
import type { Track } from "../../lib/types";
import { Fit, KeyHint, useWholeMenu } from "../blocks/word";
import type { Box } from "../layout";
import { usePairFit } from "../list/fit";
import { loadOnDeck } from "../loadDeck";
import { BrokenPart } from "../OneRegion";
import { useOneLayout } from "../useLayout";
import { deckCells, halfCell, mixerCells, place } from "./cells";
import { OneHands } from "./OneHands";
import { OneMixer } from "./OneMixer";
import { OneNumbers, OneTitle } from "./OneNumbers";
import { OneSeam, type PairFit } from "./OneSeam";
import { OneTransport } from "./OneTransport";
import { OneWaves } from "./OneWaves";
import { useDeckPlaying } from "./playback";
import { useGhost, type Ghost } from "./useGhost";
import "./decks.css";

const LOAD_KEY = { A: "⌘1", B: "⌘2" } as const;

/** Every load of the decks' own: a refusal is said in today's words. */
function load(deck: DeckId, track: Track): void {
  const why = loadOnDeck(deck, track);
  if (why) toast.info(why);
}

export function OneDecks() {
  const g = useOneLayout(), { slots } = usePlayer(), ghost = useGhost();
  const fit = usePairFit(ghost && (slots.A.track ?? slots.B.track), ghost?.track ?? null);
  return (
    <div data-one-decks data-big={g.big || undefined} data-playback-shortcuts className="relative size-full">
      {g.mode === "slim" ? <><Half deck="A" /><Half deck="B" /></> : <>
        <Strip deck="A" loaded={slots.A.track} ghost={ghost?.deck === "A" ? ghost : null} fit={ghost?.deck === "A" ? fit : null} />
        <Strip deck="B" loaded={slots.B.track} ghost={ghost?.deck === "B" ? ghost : null} fit={ghost?.deck === "B" ? fit : null} />
        <OneSeam slots={slots} ghost={ghost} fit={fit} />
        <MixerBox />
      </>}
    </div>
  );
}

/** Kept apart from what the row under the cursor changes. A mixer that breaks leaves both decks standing. */
const MixerBox = memo(function MixerBox() {
  return (
    <div data-one-cell="mixer" className="absolute shadow-[inset_1px_0_0_var(--cm-border)]" style={place(mixerCells(useOneLayout()))}>
      <ErrorBoundary scope="page" fallback={(_, retry) => <BrokenPart onRetry={retry} />}><OneMixer /></ErrorBoundary>
    </div>
  );
});

/** The box of a deck, which takes a track dropped anywhere on it. */
function DeckBox({ deck, box, children }: { deck: DeckId; box: Box; children: ReactNode }) {
  const drop = useTrackDrop(track => load(deck, track)), playing = useDeckPlaying(deck);
  return (
    <section aria-label={`Deck ${deck}`} data-one-deck={deck} {...drop.handlers} className="absolute"
      style={{ ...place(box), "--deck": deck === "A" ? "var(--cm-deck-a)" : "var(--cm-deck-b)" } as CSSProperties}>
      {children}
      {drop.over && (
        <div aria-hidden className={cn("one-drop pointer-events-none absolute inset-0 z-20 bg-cm-bg/88 text-base leading-6 font-semibold", playing ? "text-cm-amber" : "text-(--deck)")}>
          <Fit text={playing ? `Το Deck ${deck} παίζει — δεν θα φορτωθεί` : `Άφησε για φόρτωση στο Deck ${deck}`} />
        </div>
      )}
    </section>
  );
}

const Half = ({ deck }: { deck: DeckId }) => (
  <DeckBox deck={deck} box={halfCell(useOneLayout(), deck)}>
    <div className={cn("flex h-full items-center gap-3.5 px-4 text-ui leading-5 text-cm-faint", deck === "B" && "shadow-[inset_1px_0_0_var(--cm-border)]")}>
      <span className="w-2.5 font-mono text-base leading-5 font-bold text-(--deck)">{deck}</span>
      <Fit text="Σύρε εδώ ένα track ή φόρτωσε την τρέχουσα γραμμή" />
      <KeyHint combo={LOAD_KEY[deck]} />
    </div>
  </DeckBox>
);

/** `ghost`: the row that would stand here. The waves keep their place in the tree, so on a load they only light up. */
const Strip = memo(function Strip({ deck, loaded, ghost, fit }: { deck: DeckId; loaded: Track | null; ghost: Ghost | null; fit: PairFit }) {
  const g = useOneLayout(), cells = deckCells(g, deck);
  const { menu: own, dialogs } = useDeckMenu(deck, loaded), menu = useWholeMenu(own);
  const track = loaded ?? ghost?.track ?? null;
  const take = !loaded && track && <LoadButton deck={deck} track={track} />;
  return (
    <DeckBox deck={deck} box={cells}>
      <OneTitle deck={deck} track={track} menu={menu} end={g.mode === "hands" && take} />
      {track && <OneNumbers deck={deck} track={track} ghost={ghost} menu={menu} />}
      {track && <OneWaves deck={deck} track={track} ghost={ghost} menu={menu} />}
      {loaded && cells.transport && <div data-one-cell="transport" className="absolute" style={place(cells.transport)}><OneTransport deck={deck} track={loaded} /></div>}
      {track && cells.hands && (
        <div data-one-cell="hands" className="absolute" style={place(cells.hands)}>
          {loaded ? <OneHands deck={deck} track={loaded} /> : (
            <div className="flex h-full items-center gap-3.5 px-3 text-ui leading-5 text-cm-muted">
              {take}
              <span className="min-w-0 flex-1 truncate">
                {fit?.match == null ? "Η τρέχουσα γραμμή. Δεν έχει φορτωθεί." : `Η τρέχουσα γραμμή, αν μπει τώρα: ${fit.match} στα 100.${fit.reasons.length ? ` ${fit.reasons.join(", ")}` : ""}`}
              </span>
            </div>
          )}
        </div>
      )}
      {/* The line along the numbers' right side, over all of them. */}
      <span aria-hidden className="pointer-events-none absolute inset-y-0 w-px bg-cm-border" style={{ left: g.LC - 1 }} />
      {dialogs}
    </DeckBox>
  );
});

function LoadButton({ deck, track }: { deck: DeckId; track: Track }) {
  const key = isMacPlatform() ? LOAD_KEY[deck] : LOAD_KEY[deck].replace("⌘", "Ctrl ");
  return (
    <button type="button" onClick={() => load(deck, track)}
      className="one-take shrink-0 cursor-pointer rounded-md border border-(--deck) bg-cm-panel-2 px-2.5 text-left text-ui whitespace-nowrap text-(--deck) outline-none hover:bg-(--cm-hover) focus-visible:ring-2 focus-visible:ring-(--cm-focus)">
      <Fit text={`Φόρτωση στο ${deck}`} /><Fit text={key} className="ml-2" />
    </button>
  );
}
