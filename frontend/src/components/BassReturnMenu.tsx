import { useState } from "react";
import { cn } from "../lib/cn";
import { eventClock } from "../lib/deckEventLog";
import { ArrowRight, Check, ChevronDown } from "../lib/icons";
import { TARGET_TEXT, type CuePlacement } from "../lib/mixPoint";
import type { DeckId } from "../lib/player";
import { SECTION_COLOR } from "../lib/sectionSpans";
import { ROLE_LABELS } from "../lib/trackStructure";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { Tip } from "./ui/tooltip";

type Props = {
  deck: DeckId;
  bars: number;
  selected?: number;
  choices: () => CuePlacement[] | string;
  onPick: (choice: CuePlacement) => boolean;
};

const columns = "grid grid-cols-[1fr_auto_1.25rem_auto] items-center gap-1.5 px-2.5";

export function BassReturnMenu({ deck, bars, selected, choices, onPick }: Props) {
  const [open, setOpen] = useState(false);
  const [missed, setMissed] = useState(false);
  // Only calculate placements while the list is visible. The playing clock keeps its exit up to date.
  const rows = open ? choices() : [];
  const target = typeof rows === "string" ? null : rows[0]?.target;
  const title = `Επιστροφές μπάσου, Deck ${deck}`;
  const lead = bars ? `${bars} bars πριν` : "Πάνω στο μπάσο";
  return (
    <Popover open={open} onOpenChange={value => { setOpen(value); setMissed(false); }}>
      <Tip text={`${title} · ${lead}${selected == null ? "" : ` · ${eventClock(selected)}`}`} off={open} side="bottom">
        <PopoverTrigger asChild>
          <button type="button" aria-label={title} data-bass-returns
            onClick={e => { if (e.ctrlKey) e.preventDefault(); }}
            className={cn("flex size-[22px] shrink-0 items-center justify-center rounded-r-[4px] border border-l-0 border-cm-line/20 text-cm-muted hover:bg-cm-line/10 hover:text-cm-text focus-visible:outline-2 focus-visible:outline-cm-cyan aria-expanded:text-cm-cyan dark:border-white/10 @max-[500px]/facts:rounded-l-[4px] @max-[500px]/facts:border-l",
              selected != null && "bg-cm-cyan/10 text-cm-cyan")}>
            <ChevronDown className="size-3.5" aria-hidden />
          </button>
        </PopoverTrigger>
      </Tip>
      <PopoverContent aria-label={title} align="end" collisionPadding={8}
        className="flex max-h-(--radix-popover-content-available-height) w-72 max-w-[calc(100vw-1rem)] flex-col overflow-hidden p-1.5">
        <div className="flex items-center justify-between gap-2 px-2.5 py-2">
          <span className="text-ui font-semibold text-cm-text">Επιστροφές μπάσου</span>
          <span className="text-2xs font-medium text-cm-muted">{lead}</span>
        </div>
        {typeof rows === "string" || !target ? (
          <p className="px-2.5 pb-2 text-xs text-cm-muted">{typeof rows === "string" ? rows : "Δεν χωράει η επιλεγμένη προετοιμασία πριν από το μπάσο."}</p>
        ) : (
          <>
            <div className={cn(columns, "border-b border-cm-border pb-1.5 text-2xs text-cm-muted")} aria-hidden>
              <span>Μέρος</span><span className="w-16 text-right">Cue</span><span /><span className="w-16 text-right">Μπάσο</span>
            </div>
            <div className="max-h-64 min-h-0 overflow-y-auto overscroll-contain py-1">
              {rows.map(row => {
                const kind = row.drop.kind === "drop" ? "drop" : "groove";
                const active = selected === row.drop.time;
                const cue = eventClock(row.cue), landing = eventClock(row.drop.time);
                return (
                  <button type="button" key={row.drop.time} data-bass-return={kind}
                    aria-label={`${ROLE_LABELS[kind]} · Cue ${cue} · Επιστροφή μπάσου ${landing}`} aria-current={active ? "true" : undefined}
                    className={cn(columns, "w-full rounded-md py-2 text-xs text-cm-text hover:bg-(--cm-hover) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-cm-cyan", active && "bg-cm-cyan/10")}
                    onClick={e => {
                      if (e.ctrlKey) return;
                      if (onPick(row)) setOpen(false);
                      else setMissed(true);
                    }}>
                    <span className="flex items-center gap-1.5 font-medium">
                      <span className="h-3.5 w-1 rounded-full" style={{ backgroundColor: SECTION_COLOR[kind] }} />
                      {ROLE_LABELS[kind]}{active && <Check className="size-3.5 text-cm-cyan" aria-hidden />}
                    </span>
                    <span className="w-16 text-right font-mono text-cm-muted">{cue}</span>
                    <ArrowRight className="size-3.5 justify-self-center text-cm-faint" aria-hidden />
                    <span className="w-16 text-right font-mono font-semibold">{landing}</span>
                  </button>
                );
              })}
            </div>
            <div className="flex justify-between gap-2 border-t border-cm-border px-2.5 pt-2 pb-1 text-2xs text-cm-muted">
              <span>Έξοδος {deck === "A" ? "B" : "A"} · {TARGET_TEXT[target.kind]}</span>
              <span className="font-mono">{eventClock(target.time)}</span>
            </div>
            {missed && <p role="status" className="px-2.5 py-1 text-xs text-cm-amber">Η μίξη άλλαξε. Διάλεξε ξανά σημείο.</p>}
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}
