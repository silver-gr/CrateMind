/** What the number under «Μετά» opens: why this track follows the one it counts from. */
import { toast } from "sonner";
import { cn } from "../../lib/cn";
import type { Track } from "../../lib/types";
import { closePop, type PopSpec } from "../blocks/pop";
import { Fit, Word } from "../blocks/word";
import { activePane } from "../keys";
import { loadOnDeck } from "../loadDeck";
import { addToSet } from "../set/OneSet";
import { usePairFit, type Reference } from "./fit";
import { inPop } from "./SourcePop";

export function fitPop(from: Reference, to: Track): Omit<PopSpec, "id" | "at"> {
  const title = `Μετά το ${from.deck}`, free = from.deck === "A" ? "B" : "A", load = `Φόρτωση στο ${free}`;
  function Why() {
    // One question for the number and its reasons, so both stay true while it is open.
    const fit = usePairFit(from, to);
    return (
      <>
        <div className="flex gap-2.5 px-3.5 pt-3 pb-2 leading-5">
          <Fit text={title} className="text-ui leading-5 font-semibold text-cm-text" />
          {fit && fit.match !== null && <span className="min-w-0 flex-1 truncate text-xs leading-5 text-cm-faint">{fit.match} στα 100</span>}
        </div>
        <ul aria-busy={!fit} className="flex min-h-[90px] flex-col gap-1.5 px-3.5 pb-3 text-ui leading-[18px] text-cm-muted">
          {fit?.reasons.map(reason => {
            const [, sign, words] = /^([+-]?)\s*(.*)$/.exec(reason)!;
            return (
              <li key={reason} className="flex gap-2.5">
                <span className={cn("w-3 shrink-0", sign === "-" ? "text-cm-amber" : "text-cm-chartreuse")}>{sign.replace("-", "−")}</span>
                <span className="min-w-0 flex-1">{words.replace(/->/g, " → ")}</span>
              </li>
            );
          })}
        </ul>
        <div {...inPop} className="flex gap-0.5 border-t border-cm-border p-2">
          <Word text={load} onClick={() => { const why = loadOnDeck(free, to); if (why) toast.info(why); else closePop(); }}>{load}</Word>
          <Word text="Στο set" onClick={() => { closePop(); void addToSet([to]); }}>Στο set</Word>
        </div>
      </>
    );
  }
  return { w: 320, label: title, back: activePane, Body: Why };
}
