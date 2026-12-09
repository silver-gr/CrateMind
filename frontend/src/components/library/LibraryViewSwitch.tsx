import { useMemo } from "react";
import { ChoiceSwitch, type ChoiceOption } from "../ui/ChoiceSwitch";
import { List } from "../../lib/icons";
import { TABLE_VIEW_LABEL, libraryViews, type LibraryViewId } from "../../lib/libraryViews";
import type { LibraryProfile } from "../../lib/prefs";

type Choice = LibraryViewId | "table";

/** One option's face: its glyph and one word. The full name is the option's accessible name (no tooltip, as the nav bar's captions). */
function face(Icon: typeof List, short: string, label: string, id?: string) {
  return (
    <span data-tour={id ? `view-${id}` : undefined} className="flex items-center gap-1.5 whitespace-nowrap">
      <Icon aria-hidden="true" className="size-3.5 shrink-0" />
      <span aria-hidden="true">{short}</span>
      <span className="sr-only">{label}</span>
    </span>
  );
}

/** The Library's view switcher: «Κομμάτια» for the table, then the profile's views. */
export function LibraryViewSwitch({ value, profile, onChange, className }: {
  value: Choice;
  profile: LibraryProfile;
  onChange: (value: Choice) => void;
  className?: string;
}) {
  const options = useMemo<ChoiceOption<Choice>[]>(() => [
    { value: "table", label: face(List, TABLE_VIEW_LABEL, TABLE_VIEW_LABEL) },
    ...libraryViews(profile).map(view => ({ value: view.id as Choice, label: face(view.icon, view.short, view.label, view.id) })),
  ], [profile]);
  return <ChoiceSwitch value={value} options={options} onChange={onChange} ariaLabel="Προβολή συλλογής" size="xs" className={className} />;
}
