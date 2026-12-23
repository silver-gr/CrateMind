/**
 * «Μία οθόνη»: decks, list and set together (.claude/rules/one-screen.md). This file only puts the parts in their places: one
 * `geometry()` per render, and every box comes from it. So far the places stand; decks, list, set and title bar come next.
 */
import { useEffect } from "react";
import { toast } from "sonner";
import { useRunningJobChips } from "../components/layout/TopBar";
import { switchDesign, useDesignWaits } from "../lib/design";
import { hostMixInSplit } from "../lib/mix/mixHost";
import { useOne } from "../lib/onePrefs";
import { onTourWalkRequest } from "../lib/tour";
import { PopHost } from "./blocks/pop";
import { Word } from "./blocks/word";
import { geometry } from "./layout";
import { OneRegion } from "./OneRegion";
import { OneRoutes } from "./routes";
import { OneLayoutContext, useSeeThroughAside, useWindowSize } from "./useLayout";
import "./one.css";

const PLAYHEAD = { center: 1 / 2, third: 1 / 3, quarter: 1 / 4 } as const;

export default function OneScreen() {
  const { W, H } = useWindowSize();
  const one = useOne();
  const g = geometry(W, H, {
    decks: "slim", setOpen: one.setOpen, fit: false, wide: one.list.rows === "wide", gap: 0, playhead: PLAYHEAD[one.playhead], hide: one.list.hide,
  });
  const waits = useDesignWaits("classic");
  useSeeThroughAside();
  // Every running scan and analysis is followed to its end from here, as today's title bar does.
  useRunningJobChips();
  // Today's strip of a running mix stands over the decks this screen does not show.
  useEffect(() => hostMixInSplit(), []);
  useEffect(() => onTourWalkRequest(() => { toast.info("Οι συμβουλές δείχνουν τον κλασικό σχεδιασμό."); }), []);

  // The main box begins under the title strip; the sizes count from the window's own corner.
  const origin = { x: 0, y: g.title };
  const half = Math.round(g.W / 2);
  return (
    <OneLayoutContext value={g}>
      {/* No box of its own: the look and its values reach everything from here. */}
      <div data-one data-one-look="solid" className="contents">
        <OneRoutes />
        {/* Not <main>: the first one in the document stays today's, for what watches it. */}
        <div data-one-main role="main" tabIndex={-1} className="relative z-10 min-h-0 flex-1 overflow-auto bg-cm-bg outline-none">
          <div className="relative" style={{ width: g.W, height: g.H - g.title }}>
            <OneRegion name="Decks" zone="decks" box={g.decks} origin={origin}>
              <span className="absolute top-3 left-3 h-5 w-5 text-sm leading-5 font-semibold text-cm-deck-a">A</span>
              <span className="absolute top-3 h-5 w-5 text-sm leading-5 font-semibold text-cm-deck-b" style={{ left: half + 12 }}>B</span>
            </OneRegion>
            <OneRegion name="Λίστα" zone="list" box={g.list} origin={origin}>
              <p className="absolute top-3 left-3 h-5 w-[480px] text-sm leading-5 text-cm-muted">Τα decks, η λίστα και το set έρχονται στο επόμενο στάδιο.</p>
              <Word text="Κλασικός" act className="absolute top-10 left-1" why={waits ?? undefined} disabled={waits !== null} onClick={() => switchDesign("classic")}>Κλασικός</Word>
            </OneRegion>
            {g.set && <OneRegion name="Set" zone="set" box={g.set} origin={origin}>{null}</OneRegion>}
            <PopHost />
          </div>
        </div>
      </div>
    </OneLayoutContext>
  );
}
