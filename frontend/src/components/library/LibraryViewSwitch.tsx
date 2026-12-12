import { Fragment, useMemo, type ComponentProps } from "react";
import { BarIcon, useIconPlay } from "../layout/BarIcons";
import { ChoiceSwitch, VERTICAL_ICON_BUTTON, type ChoiceOption } from "../ui/ChoiceSwitch";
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
        {/* 18 px, the title bar's icon size (the owner, 2026-12-12). */}
        <BarIcon ref={glyph.icon} icon={icon} className="relative mx-auto size-[18px]" />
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
    <div className="flex h-full min-h-0 w-10 shrink-0 flex-col justify-end pb-2">
      {/* Only the views scroll when the column is short: the panel toggles always stay in sight. */}
      <div data-library-view-scroll className="flex min-h-0 shrink flex-col overflow-x-hidden overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <ChoiceSwitch value={value} options={options} onChange={onChange} ariaLabel="Προβολή συλλογής" size="icon" orientation="vertical" bare className="gap-[5px]" />
      </div>
      <div role="group" aria-label="Πάνελ συλλογής" data-library-parts className="mt-2 flex shrink-0 flex-col items-center gap-[5px]">
        {/* Two dividers (the owner, 2026-12-12): the first a short line with sharp ends, the second fading out at both ends.
            5 px between the icons (the owner, 2026-12-12: none was "overdone"). */}
        <span aria-hidden data-library-parts-rule className="mb-[3px] h-px w-6 shrink-0 bg-cm-contrast/25" />
        {LIBRARY_PARTS.map(({ id, name, icon, kind }, index) => (
          <Fragment key={id}>
            {index === 2 && <span aria-hidden data-library-parts-divider className="h-px w-5 shrink-0 bg-linear-to-r from-transparent via-cm-contrast/15 to-transparent" />}
            <LibraryGlyphButton
              type="button"
              label={name}
              icon={icon}
              data-library-part-toggle={id}
              aria-pressed={kind === "drawer" ? drawer === id : split === id}
              aria-controls={kind === "drawer" ? libraryPartDrawerId(id) : undefined}
              onClick={() => onPartToggle(id)}
              className={VERTICAL_ICON_BUTTON}
            />
          </Fragment>
        ))}
      </div>
    </div>
  );
}
