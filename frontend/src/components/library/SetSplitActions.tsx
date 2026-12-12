import type { ReactNode, Ref } from "react";
import { cn } from "../../lib/cn";
import type { MenuEntry } from "../../lib/menus/entries";
import { BarIcon, useIconPlay } from "../layout/BarIcons";
import { Button } from "../ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuEntries, DropdownMenuTrigger } from "../ui/dropdown-menu";
import { Tip } from "../ui/tooltip";

const CONTROL = "size-7 text-cm-muted focus-visible:ring-2 focus-visible:ring-cm-cyan/60 motion-reduce:active:scale-100";
const DIVIDER = "mx-1 h-5 w-px shrink-0 bg-cm-border";

type Action = Extract<MenuEntry, { type: "item" | "sub" }>;

function SetSplitAction({ entry, buttonRef }: { entry: Action; buttonRef?: Ref<HTMLButtonElement> }) {
  const { icon, label, disabled } = entry;
  const glyph = useIconPlay();
  if (!icon) return null;
  const image = <BarIcon ref={glyph.icon} icon={icon} className="size-[18px]" />;
  if (entry.type === "sub") return (
    <DropdownMenu onOpenChange={open => { if (open) glyph.play(); }}>
      <Tip text={label}>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="ghost" size="icon-sm" aria-label={label} disabled={disabled}
            {...glyph.hover} className={cn(CONTROL, "aria-expanded:bg-cm-contrast/8 aria-expanded:text-cm-text")}>
            {image}
          </Button>
        </DropdownMenuTrigger>
      </Tip>
      <DropdownMenuContent align="end">
        <DropdownMenuEntries entries={entry.entries} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
  return (
    <Tip text={label}>
      <Button ref={buttonRef} type="button" variant="ghost" size="icon-sm"
        aria-label={label} disabled={disabled} {...glyph.hover}
        onClick={() => { glyph.play(); entry.onSelect(); }}
        className={cn(CONTROL, entry.danger && "hover:bg-cm-rose/10 hover:text-cm-rose")}>
        {image}
      </Button>
    </Tip>
  );
}

export default function SetSplitActions({ entries, selector, stats, buttonRefs }: {
  entries: MenuEntry[];
  selector: ReactNode;
  stats?: ReactNode;
  buttonRefs?: Readonly<Record<string, Ref<HTMLButtonElement>>>;
}) {
  const beforeStats = entries.findIndex((entry, index) => entry.type === "separator" && entries[index + 1]?.type === "separator");

  function renderAction(entry: MenuEntry, index: number) {
    if (entry.type === "separator") return <span key={index} aria-hidden="true" className={DIVIDER} />;
    if (entry.type !== "item" && entry.type !== "sub") return null;
    return <SetSplitAction key={entry.label} entry={entry} buttonRef={buttonRefs?.[entry.label]} />;
  }

  return (
    <div data-set-split-actions role="group" aria-label="Ενέργειες set"
      className="flex flex-col gap-y-1 @min-[44rem]/set-rows:flex-row @min-[44rem]/set-rows:items-center">
      <div className="flex min-w-0 flex-1 items-center gap-0.5">
        <div className="min-w-40 flex-1 [&_[data-slot=input]]:h-8">{selector}</div>
        {entries.slice(0, beforeStats).map(renderAction)}
      </div>
      <div className="flex min-w-0 items-center @min-[44rem]/set-rows:shrink-0">
        <span aria-hidden="true" className={cn(DIVIDER, "hidden @min-[44rem]/set-rows:block")} />
        {stats}
        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          {stats && <span aria-hidden="true" className={DIVIDER} />}
          {entries.slice(beforeStats + 2).map(renderAction)}
        </div>
      </div>
    </div>
  );
}
