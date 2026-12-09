import type { DeckId } from "../lib/player";
import { chipText, chipTitle } from "../lib/preTrigger";
import { cancelAll, usePreTrigger } from "../lib/preTriggerStore";
import { Tip } from "./ui/tooltip";

/**
 * «Στο τέλος → Drop 2:31 +1»: what waits for the end of the part on this deck («Ενέργειες στο τέλος του μέρους»). A click
 * cancels it all; a Control-click is the deck menu's, never a press.
 */
export function PreTriggerView({ deck, text, title, onCancel }: { deck: DeckId; text: string; title: string; onCancel: () => void }) {
  return (
    <Tip side="bottom" text={title}>
      <button type="button" data-pre-trigger aria-label={`${title}, Deck ${deck}`} onClick={e => { if (!e.ctrlKey) onCancel(); }}
        className="flex min-w-0 max-w-56 cursor-pointer items-center gap-1.5 rounded-[4px] border border-cm-cyan/40 bg-cm-cyan/10 px-1.5 leading-5 transition-colors hover:bg-cm-cyan/20 focus-visible:outline-2 focus-visible:outline-cm-cyan">
        <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-cm-cyan motion-safe:animate-pulse" />
        <span className="min-w-0 truncate text-2xs font-semibold text-cm-cyan">{text}</span>
      </button>
    </Tip>
  );
}

/** The chip of one deck; nothing while nothing waits. */
export function PreTriggerChip({ deck }: { deck: DeckId }) {
  const { items } = usePreTrigger(deck);
  if (items.length === 0) return null;
  const other: DeckId = deck === "A" ? "B" : "A";
  return <PreTriggerView deck={deck} text={chipText(items, other)} title={chipTitle(items, other)} onCancel={() => cancelAll(deck)} />;
}
