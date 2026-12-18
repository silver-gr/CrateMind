import { useState, type ReactNode, type Ref } from "react";
import { cn } from "../../lib/cn";
import type { AppIcon } from "../../lib/icons";
import { SET_PANE_DRAWERS, setPaneDrawerId, type PaneDrawerId } from "../../lib/librarySplit";
import type { SetTool } from "../../lib/menus/setMenu";
import { BarIcon, useIconPlay } from "../layout/BarIcons";
import { Button } from "../ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuEntries, DropdownMenuTrigger } from "../ui/dropdown-menu";
import { Tip } from "../ui/tooltip";

/** The head's buttons are icons alone: 32 px, an 18 px glyph, the name in the tooltip and as the accessible name. A disabled
 *  one keeps its name as a native title, since it gets no pointer events for the bubble. */
const ICON_BUTTON = "text-cm-muted focus-visible:ring-2 focus-visible:ring-cm-cyan/60 motion-reduce:active:scale-100 disabled:pointer-events-auto disabled:cursor-not-allowed aria-expanded:bg-cm-cyan/12 aria-expanded:text-cm-cyan aria-expanded:hover:text-cm-cyan";
const Glyph = ({ glyph, icon }: { glyph: ReturnType<typeof useIconPlay>; icon: AppIcon }) =>
  <BarIcon ref={glyph.icon} icon={icon} className="size-[18px]" />;
/** The menu's «…» says a window follows; a tooltip names the button. */
const nameOf = (label: string) => label.replace(/…$/, "");

export function SetPaneToggle({ id, label, open, disabled, onToggle }: {
  id: PaneDrawerId;
  label: string;
  open: boolean;
  disabled?: boolean;
  onToggle: (id: PaneDrawerId) => void;
}) {
  const glyph = useIconPlay();
  return (
    <Tip text={label} side="bottom">
      <Button type="button" size="icon-sm" variant="ghost" disabled={disabled} title={disabled ? label : undefined} {...glyph.hover}
        onClick={() => { glyph.play(); onToggle(id); }}
        aria-label={label} aria-expanded={open} aria-controls={setPaneDrawerId(id)} className={ICON_BUTTON}>
        <Glyph glyph={glyph} icon={SET_PANE_DRAWERS[id].icon} />
      </Button>
    </Tip>
  );
}

function SetSplitTool({ entry, buttonRef }: { entry: SetTool; buttonRef?: Ref<HTMLButtonElement> }) {
  const { icon, disabled } = entry;
  const name = nameOf(entry.label);
  const glyph = useIconPlay();
  const [open, setOpen] = useState(false);
  const look = {
    type: "button", variant: "ghost", size: "icon-sm", "aria-label": name, title: disabled ? name : undefined, className: ICON_BUTTON, ...glyph.hover,
  } as const;
  if (!icon) return null;
  if (entry.type === "sub") return (
    <DropdownMenu open={open} onOpenChange={next => { setOpen(next); if (next) glyph.play(); }}>
      <Tip text={name} side="bottom" off={open}>
        <DropdownMenuTrigger asChild disabled={disabled}>
          <Button ref={buttonRef} {...look}><Glyph glyph={glyph} icon={icon} /></Button>
        </DropdownMenuTrigger>
      </Tip>
      <DropdownMenuContent align="end">
        <DropdownMenuEntries entries={entry.entries} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
  return (
    <Tip text={name} side="bottom">
      <Button ref={buttonRef} {...look} disabled={disabled} onClick={() => { glyph.play(); entry.onSelect(); }}><Glyph glyph={glyph} icon={icon} /></Button>
    </Tip>
  );
}

/**
 * The set head's one row (the owner, 2026-12-18: the two-line head was "fat" and crowded): the picker, then the pane's
 * drawers, a hairline, and the set's tools. The readings are the floating pill at the list's bottom right
 * (`SplitMixControls`), and rename, copy and delete are on each set's row in the picker.
 */
export default function SetSplitActions({ selector, tools, toggles, toolRefs }: {
  selector: ReactNode;
  tools: SetTool[];
  toggles?: ReactNode;
  toolRefs?: Record<string, Ref<HTMLButtonElement>>;
}) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <div data-set-split-actions className="min-w-40 flex-1">{selector}</div>
      {toggles && <div data-set-split-actions className="flex shrink-0 items-center gap-0.5">{toggles}</div>}
      {toggles && <span aria-hidden="true" className="h-5 w-px shrink-0 bg-cm-border" />}
      <div data-set-split-actions className="flex shrink-0 items-center gap-0.5">
        {tools.map(entry => <SetSplitTool key={entry.label} entry={entry} buttonRef={toolRefs?.[entry.label]} />)}
      </div>
    </div>
  );
}
