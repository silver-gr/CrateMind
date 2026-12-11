import { useMemo } from "react";
import { ChoiceSwitch, type ChoiceOption } from "../ui/ChoiceSwitch";
import { List } from "../../lib/icons";
import { TABLE_VIEW_LABEL, libraryViews, type LibraryViewId } from "../../lib/libraryViews";
import { LIBRARY_PARTS, libraryPartDrawerId, type LibraryDrawerPart, type LibraryPartToggle } from "../../lib/libraryParts";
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
export function LibraryViewSwitch({ value, profile, onChange, drawer, split, onPartToggle, className }: {
  value: Choice;
  profile: LibraryProfile;
  onChange: (value: Choice) => void;
  drawer: LibraryDrawerPart | null;
  split: boolean;
  onPartToggle: (part: LibraryPartToggle) => void;
  className?: string;
}) {
  const options = useMemo<ChoiceOption<Choice>[]>(() => [
    { value: "table", label: face(List, TABLE_VIEW_LABEL, TABLE_VIEW_LABEL) },
    ...libraryViews(profile).map(view => ({ value: view.id as Choice, label: face(view.icon, view.short, view.label, view.id) })),
  ], [profile]);
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      <ChoiceSwitch value={value} options={options} onChange={onChange} ariaLabel="Προβολή συλλογής" size="xs" className={className} />
      <div role="group" aria-label="Πάνελ συλλογής" data-library-parts className="flex max-w-full flex-wrap items-center gap-0.5 border-l border-cm-border pl-2">
        {LIBRARY_PARTS.filter(part => part.id !== "tag").map(({ id, word, name, icon: Icon, kind }) => (
          <button
            key={id}
            type="button"
            data-library-part-toggle={id}
            aria-label={name}
            aria-pressed={kind === "drawer" ? drawer === id : split}
            aria-controls={kind === "drawer" ? libraryPartDrawerId(id) : undefined}
            onClick={() => onPartToggle(id)}
            className="inline-flex h-6 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 text-xs font-medium text-cm-muted transition-[background-color,color,box-shadow] duration-(--cm-dur-fast) hover:text-cm-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cm-cyan/60 aria-pressed:bg-cm-cyan/14 aria-pressed:text-cm-cyan aria-pressed:shadow-[inset_0_0_0_1px_oklch(from_var(--cm-cyan)_l_c_h/0.3)]"
          >
            <Icon aria-hidden="true" className="size-3.5 shrink-0" />
            {word}
          </button>
        ))}
      </div>
    </div>
  );
}
