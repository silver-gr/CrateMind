import { useId } from "react";
import { STRUCTURE_COPY } from "../../lib/transitions/copy";
import { Switch } from "../ui/switch";
import { Tip } from "../ui/tooltip";

/**
 * «Χρονισμός από τη δομή»: one switch for every transition (a preference, not part of the draft), so it stays usable
 * on a «Χωρίς μετάβαση» pair. Its scope and `hint` (what the structure decided for this pair, per side) are in the row's
 * tooltip and the switch's description, never a line of their own.
 */
export function TransitionStructureTiming({ on, onChange, hint }: { on: boolean; onChange(on: boolean): void; hint: string | null }) {
  const switchId = useId();
  const describedBy = useId();
  const text = hint ? `${STRUCTURE_COPY.scopeTip}. ${hint}` : STRUCTURE_COPY.scopeTip;
  return (
    <Tip text={text}>
      <div className="flex h-7 items-center gap-2 whitespace-nowrap">
        <Switch id={switchId} size="sm" checked={on} onCheckedChange={onChange} aria-describedby={describedBy} />
        <label htmlFor={switchId} className="cursor-pointer text-ui text-cm-text">{STRUCTURE_COPY.toggle}</label>
        <span id={describedBy} className="sr-only">{text}</span>
      </div>
    </Tip>
  );
}
