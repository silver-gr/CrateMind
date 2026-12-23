/**
 * «Μία οθόνη»: decks, list and set together (.claude/rules/one-screen.md). This file only puts the parts in their places: one
 * `geometry()` per change, and every box comes from it.
 */
import { useEffect, useMemo } from "react";
import { toast } from "sonner";
import { hostMixInSplit } from "../lib/mix/mixHost";
import { useOne } from "../lib/onePrefs";
import { onTourWalkRequest } from "../lib/tour";
import { OneBar } from "./bar/OneBar";
import { PopHost } from "./blocks/pop";
import { OneDecks } from "./decks/OneDecks";
import { useOneKeys } from "./keys";
import { geometry } from "./layout";
import { useReference } from "./list/fit";
import { OneList } from "./list/OneList";
import { useDeckLoader } from "./loadDeck";
import { OneRegion } from "./OneRegion";
import { OneRoutes } from "./routes";
import { OneSet, SetWord } from "./set/OneSet";
import { OneLayoutContext, useDecksMode, useSeeThroughAside, useWindowSize } from "./useLayout";
import "./one.css";

const PLAYHEAD = { center: 1 / 2, third: 1 / 3, quarter: 1 / 4 } as const;
/** One element for good, so the list renders for its own reasons only. */
const aside = <SetWord />;

export default function OneScreen() {
  const { W, H } = useWindowSize();
  const { setOpen, playhead, list } = useOne();
  const { mode } = useDecksMode();
  const fit = useReference() !== null;
  const wide = list.rows === "wide", hide = list.hide.join();
  // The same object until a size changes: every part reads it.
  const g = useMemo(() => geometry(W, H, { decks: mode, setOpen, fit, wide, gap: 0, playhead: PLAYHEAD[playhead], hide: hide.split(",") }),
    [W, H, mode, setOpen, fit, wide, playhead, hide]);
  useSeeThroughAside();
  useDeckLoader();
  useOneKeys();
  // Today's strip of a running mix stands over the decks this screen does not show.
  useEffect(() => hostMixInSplit(), []);
  useEffect(() => onTourWalkRequest(() => { toast.info("Οι συμβουλές δείχνουν τον κλασικό σχεδιασμό."); }), []);

  // The main box begins under the title strip; the sizes count from the window's own corner.
  const origin = { x: 0, y: g.title };
  return (
    <OneLayoutContext value={g}>
      {/* No box of its own: the look and its values reach everything from here. */}
      <div data-one data-one-look="solid" className="contents">
        <OneRoutes />
        {/* Not <main>: the first one in the document stays today's, for what watches it. */}
        <div data-one-main role="main" tabIndex={-1} className="relative z-10 min-h-0 flex-1 overflow-auto bg-cm-bg outline-none">
          {/* Clipped: what sticks out of a part for one moment would leave WebKit with scrollbars round the whole screen. */}
          <div className="relative overflow-clip" style={{ width: g.W, height: g.H - g.title }}>
            <OneRegion name="Decks" zone="decks" box={g.decks} origin={origin}><OneDecks /></OneRegion>
            <OneRegion name="Λίστα" zone="list" box={g.list} origin={origin}><OneList aside={aside} /></OneRegion>
            <OneSet />
            <PopHost />
          </div>
        </div>
        <OneBar />
      </div>
    </OneLayoutContext>
  );
}
