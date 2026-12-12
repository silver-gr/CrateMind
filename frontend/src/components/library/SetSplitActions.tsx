import type { Ref } from "react";
import { cn } from "../../lib/cn";
import { Checklist, Pencil, Trash2 } from "../../lib/icons";
import type { MenuEntry } from "../../lib/menus/entries";
import { Button } from "../ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuEntries, DropdownMenuTrigger } from "../ui/dropdown-menu";
import { Tip } from "../ui/tooltip";

const CONTROL = "text-cm-muted focus-visible:ring-2 focus-visible:ring-cm-cyan/60";

export default function SetSplitActions({ entries, renameButton, gigPrepButton, deleteButton }: {
  entries: MenuEntry[];
  renameButton?: Ref<HTMLButtonElement>;
  gigPrepButton?: Ref<HTMLButtonElement>;
  deleteButton?: Ref<HTMLButtonElement>;
}) {
  const buttonRefs = new Map([[Pencil, renameButton], [Checklist, gigPrepButton], [Trash2, deleteButton]]);
  return (
    <div data-set-split-actions role="group" aria-label="Ενέργειες set" className="flex shrink-0 gap-0.5">
      {entries.map(entry => {
        if ((entry.type !== "item" && entry.type !== "sub") || !entry.icon) return null;
        const { icon: Icon, label, disabled } = entry;
        const glyph = <Icon aria-hidden="true" className="size-4" />;
        if (entry.type === "sub") return (
          <DropdownMenu key={label}>
            <Tip text={label}>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="ghost" size="icon-sm" aria-label={label} disabled={disabled}
                  className={cn(CONTROL, "aria-expanded:bg-cm-contrast/8 aria-expanded:text-cm-text")}>
                  {glyph}
                </Button>
              </DropdownMenuTrigger>
            </Tip>
            <DropdownMenuContent align="end">
              <DropdownMenuEntries entries={entry.entries} />
            </DropdownMenuContent>
          </DropdownMenu>
        );
        return (
          <Tip key={label} text={label}>
            <Button ref={buttonRefs.get(Icon)} type="button" variant="ghost" size="icon-sm"
              aria-label={label} disabled={disabled} onClick={entry.onSelect}
              className={cn(CONTROL, entry.danger && "hover:bg-cm-rose/10 hover:text-cm-rose")}>
              {glyph}
            </Button>
          </Tip>
        );
      })}
    </div>
  );
}
