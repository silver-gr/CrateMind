import { useState } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { Tip } from "./ui/tooltip";
import { ChoiceSwitch } from "./ui/ChoiceSwitch";
import { SlidersHorizontal } from "../lib/icons";
import { usePref } from "../lib/prefs";
import { cn } from "../lib/cn";

type PlayheadPlace = "center" | "third" | "quarter";
const PLAYHEAD_PLACES = [
  { value: "center" as const, label: "Κέντρο" },
  { value: "third" as const, label: "Στο 1/3" },
  { value: "quarter" as const, label: "Στο 1/4" },
];

/**
 * «Ρυθμίσεις κυματομορφών»: the third small button of the facts row's centre cell (mode "full" only), a popover with the
 * lanes' view options. Both decks' lanes read the same preferences. It always opens downwards: the facts row is under
 * the lanes in both panel positions, so the popover opens away from them.
 */
export function WaveViewMenu({ tipSide, buttonClass }: { tipSide: "top" | "bottom"; buttonClass: string }) {
  const [open, setOpen] = useState(false);
  const [playheadPref, setPlayhead] = usePref("waveformPlayhead");
  const playhead: PlayheadPlace = playheadPref === "third" || playheadPref === "quarter" ? playheadPref : "center";
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tip text="Ρυθμίσεις κυματομορφών" side={tipSide} off={open}>
        <PopoverTrigger asChild>
          <button type="button" aria-label="Ρυθμίσεις κυματομορφών" className={cn(buttonClass, "text-cm-muted aria-expanded:bg-cm-cyan/18 aria-expanded:text-cm-cyan")}>
            <SlidersHorizontal className="size-3" aria-hidden="true" />
          </button>
        </PopoverTrigger>
      </Tip>
      <PopoverContent side="bottom" align="center" collisionPadding={8} className="w-72 max-w-[calc(100vw-1rem)] space-y-3">
        <div className="space-y-1.5">
          <div className="micro-caption text-cm-faint">Θέση playhead</div>
          <ChoiceSwitch size="xs" ariaLabel="Θέση playhead" value={playhead} onChange={setPlayhead} options={PLAYHEAD_PLACES} />
          <p className="text-2xs text-cm-muted">Πιο αριστερά βλέπεις περισσότερα από όσα έρχονται.</p>
        </div>
      </PopoverContent>
    </Popover>
  );
}
