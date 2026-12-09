import { ChoiceSwitch } from "@/components/ui/ChoiceSwitch";
import { Tip } from "@/components/ui/tooltip";
import { cn } from "../lib/cn";
import { ENERGY_DIRECTIONS, ENERGY_DIRECTION_LABEL, type EnergyDirection } from "../lib/energyDirection";

const OPTIONS = ENERGY_DIRECTIONS.map(value => ({ value, label: ENERGY_DIRECTION_LABEL[value] }));

export const ENERGY_DIRECTION_TIP = "Πού να πάει η ενέργεια στο επόμενο κομμάτι, σε σχέση με το τελευταίο. Μετρά μόνο όταν και τα δύο κομμάτια έχουν ενέργεια και το είδος τους είναι ίδιο ή διπλανό· το «Κατέβα» προτιμά και τα κομμάτια με ρόλο «ανάσα».";

/** «Ενέργεια» over Set Builder's suggestions and in the decks' next-up strip (DJ profile): «Ελεύθερα · Κράτα · Ανέβα · Κατέβα». The caller holds the choice. */
export default function EnergyDirectionControl({ value, onChange, disabled, className, captionClassName }: {
  value: EnergyDirection;
  onChange: (direction: EnergyDirection) => void;
  disabled?: boolean;
  className?: string;
  /** Classes for the «Ενέργεια» caption (the strip hides it in a narrow half). */
  captionClassName?: string;
}) {
  return (
    <div className={cn("flex flex-wrap items-center gap-x-2 gap-y-1", className)}>
      <Tip text={ENERGY_DIRECTION_TIP}>
        {/* A tab stop, so that the explanation also opens from the keyboard. */}
        <span tabIndex={0} className={cn("micro-caption rounded-sm text-cm-faint focus-visible:ring-2 focus-visible:ring-cm-cyan/60 focus-visible:outline-none", captionClassName)}>Ενέργεια</span>
      </Tip>
      <ChoiceSwitch<EnergyDirection> value={value} options={OPTIONS} onChange={onChange} ariaLabel="Κατεύθυνση ενέργειας" size="xs" disabled={disabled} />
    </div>
  );
}
