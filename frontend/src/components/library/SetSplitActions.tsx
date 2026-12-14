import { useRef, type ReactNode, type Ref } from "react";
import { cn } from "../../lib/cn";
import { ChevronDown, Pencil } from "../../lib/icons";
import { SET_PANE_DRAWERS, setPaneDrawerId, type PaneDrawerId } from "../../lib/librarySplit";
import type { MenuEntry } from "../../lib/menus/entries";
import type { SplitSetTool } from "../../lib/menus/setMenu";
import { BarIcon, useIconPlay } from "../layout/BarIcons";
import { Button } from "../ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuEntries, DropdownMenuTrigger } from "../ui/dropdown-menu";
import { Tip } from "../ui/tooltip";

const CONTROL = "text-cm-muted focus-visible:ring-2 focus-visible:ring-cm-cyan/60 motion-reduce:active:scale-100";
const TOOL_FROM = {
  "48rem": "hidden @min-[48rem]/set-rows:inline-flex",
  "60rem": "hidden @min-[60rem]/set-rows:inline-flex",
};
const MENU_LABEL = "Ενέργειες set";

type Action = Extract<MenuEntry, { type: "item" | "sub" }>;

export function SetPaneToggle({ id, label, open, disabled, onToggle }: {
  id: PaneDrawerId;
  label: string;
  open: boolean;
  disabled?: boolean;
  onToggle: (id: PaneDrawerId) => void;
}) {
  const { icon: Icon } = SET_PANE_DRAWERS[id];
  return (
    <Tip text={label} side="bottom">
      <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={() => onToggle(id)}
        aria-label={label} aria-expanded={open} aria-controls={setPaneDrawerId(id)}
        className={cn(CONTROL, "w-8 px-0 has-[>svg]:px-0 @min-[44rem]/set-rows:w-auto @min-[44rem]/set-rows:has-[>svg]:px-2.5",
          "aria-expanded:border-cm-cyan/30 aria-expanded:bg-cm-cyan/10 aria-expanded:text-cm-cyan aria-expanded:hover:text-cm-cyan")}>
        <Icon aria-hidden="true" />
        <span className="hidden @min-[44rem]/set-rows:inline">{label}</span>
      </Button>
    </Tip>
  );
}

function SetSplitTool({ entry, from, buttonRef }: { entry: Action; from: SplitSetTool["from"]; buttonRef?: Ref<HTMLButtonElement> }) {
  const { icon, label, disabled } = entry;
  const glyph = useIconPlay();
  const image = icon && <BarIcon ref={glyph.icon} icon={icon} className="size-[18px]" />;
  const className = cn(CONTROL, TOOL_FROM[from]);
  if (entry.type === "sub") return (
    <DropdownMenu onOpenChange={open => { if (open) glyph.play(); }}>
      <DropdownMenuTrigger asChild disabled={disabled}>
        <Button ref={buttonRef} type="button" variant="ghost" size="sm"
          {...glyph.hover} className={cn(className, "aria-expanded:bg-cm-contrast/8 aria-expanded:text-cm-text")}>
          {image}{label}<ChevronDown aria-hidden="true" className="size-3.5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuEntries entries={entry.entries} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
  return (
    <Button ref={buttonRef} type="button" variant="ghost" size="sm" disabled={disabled} {...glyph.hover}
      onClick={() => { glyph.play(); entry.onSelect(); }} className={className}>
      {image}{label}
    </Button>
  );
}

export default function SetSplitActions({ selector, stats, tools, menu, toggles, toolRefs, menuTriggerRef }: {
  selector: ReactNode;
  stats?: ReactNode;
  tools: SplitSetTool[];
  menu: MenuEntry[];
  toggles?: ReactNode;
  toolRefs?: Record<string, Ref<HTMLButtonElement>>;
  menuTriggerRef?: Ref<HTMLButtonElement>;
}) {
  const pendingRename = useRef<(() => void) | null>(null);
  const menuEntries = menu.map(entry => entry.type === "item" && entry.icon === Pencil
    ? { ...entry, onSelect: () => { pendingRename.current = entry.onSelect; } }
    : entry);

  return (
    <div className="flex flex-col gap-y-1">
      <div className="flex min-w-0 items-center gap-2">
        <div data-set-split-actions className="min-w-40 flex-1 [&_[data-slot=input]]:h-8">{selector}</div>
        {toggles && <div data-set-split-actions className="flex shrink-0 items-center gap-0.5">{toggles}</div>}
      </div>
      <div className="flex min-w-0 items-center gap-1">
        {stats && <div className="min-w-0 h-5 overflow-hidden">{stats}</div>}
        <div data-set-split-actions className="ml-auto flex shrink-0 items-center gap-0.5">
          {tools.map(({ entry, from }) => (entry.type === "item" || entry.type === "sub") && (
            <SetSplitTool key={entry.label} entry={entry} from={from} buttonRef={toolRefs?.[entry.label]} />
          ))}
          <DropdownMenu>
            <Tip text={MENU_LABEL}>
              <DropdownMenuTrigger asChild>
                <Button ref={menuTriggerRef} type="button" variant="ghost" size="icon-sm" aria-label={MENU_LABEL}
                  className={cn(CONTROL, "aria-expanded:bg-cm-contrast/8 aria-expanded:text-cm-text")}>
                  <span aria-hidden="true" className="mb-1 text-xl leading-none">…</span>
                </Button>
              </DropdownMenuTrigger>
            </Tip>
            <DropdownMenuContent align="end" onCloseAutoFocus={event => {
              // Let the menu release its focus scope before mounting the inline field.
              const rename = pendingRename.current;
              pendingRename.current = null;
              if (rename) {
                event.preventDefault();
                rename();
              }
            }}>
              <DropdownMenuEntries entries={menuEntries} />
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </div>
  );
}
