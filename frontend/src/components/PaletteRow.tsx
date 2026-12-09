import type { Hash } from "../lib/icons";
import type { CommandView } from "../lib/paletteCommands";
import { CommandItem } from "./ui/command";

// The command palette's row for a command (lib/paletteCommands.ts), in a file of its own so tests can render it: the
// palette's module needs the player, which does not load under bun test.
/** One command row: its name, what Enter will do (or why it cannot act now), and its icon. */
export function CommandRow({ value, view, icon: Icon, keywords, force = false, onSelect }: {
  value: string; view: CommandView; icon: typeof Hash; keywords?: string[]; force?: boolean; onSelect: () => void;
}) {
  return (
    <CommandItem value={value} keywords={keywords} forceMount={force} disabled={view.reason !== null} onSelect={onSelect}>
      <Icon className="h-4 w-4" />
      <span className="flex min-w-0 flex-col">
        <span className="truncate">{view.label}</span>
        <span className={`truncate text-2xs ${view.reason ? "text-cm-amber" : "text-cm-faint"}`}>{view.detail}</span>
      </span>
    </CommandItem>
  );
}

