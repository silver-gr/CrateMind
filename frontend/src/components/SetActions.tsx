import { cn } from "../lib/cn";
import { Layers, Plus, Spline, Upload } from "../lib/icons";
import { SEPARATOR, type MenuEntry } from "../lib/menus/entries";
import { DropdownMenu, DropdownMenuContent, DropdownMenuEntries, DropdownMenuTrigger } from "./ui/dropdown-menu";
import { Tip } from "./ui/tooltip";

interface Props {
  onNew: () => void;
  onImport?: () => void;
  /** «Αυτόματο set…» (DJ profile only: the planner reads DJ energy bands); without it the entry is not offered. */
  onAutoSet?: () => void;
  /** Opens «Διαχείριση sets»: every set at once. */
  onManage: () => void;
  /** The open set's menu (`setMenuEntries`): the same list as a right-click on the set. */
  entries: MenuEntry[];
  tooltip?: boolean;
}

/** The set's «…»: «Νέο set», the optional planner, «Διαχείριση sets…» and the open set's actions. */
export default function SetActions({ onNew, onImport, onAutoSet, onManage, entries, tooltip }: Props) {
  const label = "Ενέργειες set";
  const trigger = (
    <DropdownMenuTrigger aria-label={label} data-tour="set-menu" title={tooltip ? undefined : label}
      className={cn("flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg border surface-field text-cm-muted transition hover:bg-cm-cyan/10 hover:text-cm-cyan focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cm-cyan",
        tooltip ? "aria-expanded:bg-cm-cyan/10 aria-expanded:text-cm-cyan" : "data-[state=open]:bg-cm-cyan/10 data-[state=open]:text-cm-cyan")}>
      <span aria-hidden="true" className="mb-1 text-xl leading-none">…</span>
    </DropdownMenuTrigger>
  );
  return (
    <DropdownMenu>
      {tooltip ? <Tip text={label}>{trigger}</Tip> : trigger}
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuEntries entries={[
          { type: "item", icon: Plus, label: "Νέο set", onSelect: onNew },
          ...(onImport ? [{ type: "item" as const, icon: Upload, label: "Εισαγωγή M3U8 ή M3U…", onSelect: onImport }] : []),
          ...(onAutoSet ? [{ type: "item" as const, icon: Spline, label: "Αυτόματο set…", onSelect: onAutoSet }] : []),
          { type: "item", icon: Layers, label: "Διαχείριση sets…", onSelect: onManage },
          SEPARATOR, ...entries,
        ]} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
