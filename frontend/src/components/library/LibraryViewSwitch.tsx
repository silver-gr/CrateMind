import { useMemo, type ComponentProps } from "react";
import { BarIcon, useIconPlay } from "../layout/BarIcons";
import { ChoiceSwitch, type ChoiceOption } from "../ui/ChoiceSwitch";
import { Tip } from "../ui/tooltip";
import { List, type AppIcon } from "../../lib/icons";
import { TABLE_VIEW_LABEL, libraryViews, type LibraryViewId } from "../../lib/libraryViews";
import { LIBRARY_PARTS, libraryPartDrawerId, type LibraryDrawerPart, type LibraryPartToggle } from "../../lib/libraryParts";
import type { LibrarySplitPart } from "../../lib/librarySplit";
import type { LibraryProfile } from "../../lib/prefs";

type Choice = LibraryViewId | "table";

function LibraryGlyphButton({ icon, label, onClick, ...props }: ComponentProps<"button"> & { icon: AppIcon; label: string }) {
  const glyph = useIconPlay();
  return (
    <Tip text={label} side="right">
      <button {...props} aria-label={label} {...glyph.hover} onClick={event => { glyph.play(); onClick?.(event); }}>
        <BarIcon ref={glyph.icon} icon={icon} className="mx-auto size-4" />
      </button>
    </Tip>
  );
}

function viewOption(value: Choice, label: string, icon: AppIcon, id?: LibraryViewId): ChoiceOption<Choice> {
  return {
    value, label,
    renderButton: props => <LibraryGlyphButton {...props} label={label} icon={icon} data-tour={id ? `view-${id}` : undefined} />,
  };
}

/** The table and the profile's views, followed by the independent panel toggles. */
export function LibraryViewSwitch({ value, profile, onChange, drawer, split, onPartToggle }: {
  value: Choice;
  profile: LibraryProfile;
  onChange: (value: Choice) => void;
  drawer: LibraryDrawerPart | null;
  split: LibrarySplitPart | null;
  onPartToggle: (part: LibraryPartToggle) => void;
}) {
  const options = useMemo(() => [
    viewOption("table", TABLE_VIEW_LABEL, List),
    ...libraryViews(profile).map(({ id, label, icon }) => viewOption(id, label, icon, id)),
  ], [profile]);
  return (
    <div className="flex h-full min-h-0 w-10 shrink-0 flex-col justify-end">
      {/* Only the views scroll when the column is short: the panel toggles always stay in sight. */}
      <div data-library-view-scroll className="flex min-h-0 shrink flex-col overflow-x-hidden overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <ChoiceSwitch value={value} options={options} onChange={onChange} ariaLabel="Προβολή συλλογής" size="icon" orientation="vertical" bare />
      </div>
      <div role="group" aria-label="Πάνελ συλλογής" data-library-parts className="mt-2 flex shrink-0 flex-col items-center border-t border-cm-border pt-2">
        {LIBRARY_PARTS.map(({ id, name, icon, kind }) => (
          <LibraryGlyphButton
            key={id}
            type="button"
            label={name}
            icon={icon}
            data-library-part-toggle={id}
            aria-pressed={kind === "drawer" ? drawer === id : split === id}
            aria-controls={kind === "drawer" ? libraryPartDrawerId(id) : undefined}
            onClick={() => onPartToggle(id)}
            className="size-10 shrink-0 cursor-pointer rounded-md text-cm-muted transition-[background-color,color,box-shadow] duration-(--cm-dur-fast) hover:text-cm-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cm-cyan/60 aria-pressed:bg-cm-cyan/14 aria-pressed:text-cm-cyan aria-pressed:shadow-[inset_0_0_0_1px_oklch(from_var(--cm-cyan)_l_c_h/0.3)]"
          />
        ))}
      </div>
    </div>
  );
}
