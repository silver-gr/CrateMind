import { useId } from "react";
import { Info } from "../../lib/icons";
import { STRUCTURE_COPY } from "../../lib/transitions/copy";
import { Switch } from "../ui/switch";
import { Tip } from "../ui/tooltip";

/**
 * «Χρονισμός από τη δομή»: one switch for every transition (a preference, not part of the draft), so it stays usable
 * on a «Χωρίς μετάβαση» pair. Its scope and `hint` (what the structure decided for this pair, per side) are in the row's
 * tooltip and the switch's description, never a line of their own: the editor's left column never grows.
 */
export function TransitionStructureTiming({ on, onChange, hint }: { on: boolean; onChange(on: boolean): void; hint: string | null }) {
  const switchId = useId();
  const describedBy = useId();
  const text = hint ? `${STRUCTURE_COPY.scopeTip}. ${hint}` : STRUCTURE_COPY.scopeTip;
  return (
    <Tip text={text}>
      <div className="flex min-h-5 items-center gap-2">
        <Switch id={switchId} checked={on} onCheckedChange={onChange} aria-describedby={describedBy} />
        <label htmlFor={switchId} className="cursor-pointer text-xs font-medium text-cm-text">{STRUCTURE_COPY.toggle}</label>
        <Info aria-hidden="true" className="size-3.5 shrink-0 text-cm-faint" />
        <span id={describedBy} className="sr-only">{text}</span>
      </div>
    </Tip>
  );
}
