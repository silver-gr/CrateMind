import type { AppIcon as LucideIcon } from "../../lib/icons";
import { Tabs as TabsPrimitive } from "radix-ui";
import { TabsList } from "@/components/ui/tabs";
import { Tip } from "@/components/ui/tooltip";
import { cn } from "../../lib/cn";

/**
 * The pill tab row of a Library panel (the inspector and the side panel). It renders inside the consumer's own
 * Radix `Tabs` root. A pointer activation blurs the tab, so Space, J/K and the cue keys keep working
 * (keyboardGuard suppresses them while a tab has focus); a keyboard activation keeps the focus.
 * The active tab is the only tab stop (the list itself is not one), so Tab never lands on a stale tab.
 * A tab's icon shows from a 17.5rem row (a 320 px panel), where the triggers are tighter and their text 11 px so «Καλλιτέχνες»
 * still fits; from 20rem they take their usual size. Narrower, a panel keeps its labels whole without icons.
 *
 * `compact` (the Library's left panel, the owner's of 2026-12-04, so the panel can go down to 270 px): every tab is its
 * icon in a 36 px box and only the open tab also carries its caption, in the room the others leave; a closed tab's name
 * is its accessible name and its tooltip. The pill has the open tab's width and moves 36 px per index. A `Tip` puts
 * its own `data-state` on the trigger, so the compact triggers light by `aria-selected`.
 */
/** A closed compact tab's box, and the step the pill moves per index. */
const COMPACT_TAB_PX = 36;
const COMPACT_TRIGGER = "relative z-10 flex h-full min-w-0 items-center justify-center gap-1.5 rounded-md text-xs font-medium whitespace-nowrap text-cm-muted transition-colors duration-150 hover:text-cm-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cm-cyan/60 aria-selected:text-cm-text";

export function PanelTabs<T extends string>({ tabs, value, ariaLabel, compact = false }: {
  tabs: readonly { value: T; label: string; icon?: LucideIcon }[];
  value: T;
  ariaLabel: string;
  compact?: boolean;
}) {
  const index = Math.max(0, tabs.findIndex(t => t.value === value));
  if (compact) {
    const closed = (tabs.length - 1) * COMPACT_TAB_PX;
    return (
      <TabsList aria-label={ariaLabel} tabIndex={-1} className="relative flex h-9 w-full">
        <span
          aria-hidden="true"
          style={{ width: `calc(100% - ${6 + closed}px)`, transform: `translateX(${index * COMPACT_TAB_PX}px)` }}
          className="pointer-events-none absolute inset-y-[3px] left-[3px] rounded-md surface-selected shadow-sm motion-safe:transition-transform motion-safe:duration-[260ms] motion-safe:ease-[var(--ease-out)]"
        />
        {tabs.map((t, at) => {
          const open = at === index;
          return (
            <Tip key={t.value} text={t.label} side="bottom" off={open}>
              <TabsPrimitive.Trigger
                value={t.value}
                tabIndex={open ? 0 : -1}
                aria-label={t.label}
                onClick={event => { if (event.detail > 0) event.currentTarget.blur(); }}
                style={open ? undefined : { width: COMPACT_TAB_PX }}
                className={cn(COMPACT_TRIGGER, open ? "flex-1 px-2" : "shrink-0")}
              >
                {t.icon && <t.icon aria-hidden="true" className="size-3.5 shrink-0" />}
                {open && <span className="truncate">{t.label}</span>}
              </TabsPrimitive.Trigger>
            </Tip>
          );
        })}
      </TabsList>
    );
  }
  return (
    <TabsList
      aria-label={ariaLabel}
      tabIndex={-1}
      style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}
      className="@container/panel-tabs relative grid h-9 w-full"
    >
      {/* One pill behind equal triggers: it moves by its own width per index. */}
      <span
        aria-hidden="true"
        style={{ width: `calc((100% - 6px) / ${tabs.length})`, transform: `translateX(${index * 100}%)` }}
        className="pointer-events-none absolute inset-y-[3px] left-[3px] rounded-md surface-selected shadow-sm motion-safe:transition-transform motion-safe:duration-[260ms] motion-safe:ease-[var(--ease-out)]"
      />
      {tabs.map(t => (
        <TabsPrimitive.Trigger
          key={t.value}
          value={t.value}
          tabIndex={t.value === tabs[index]?.value ? 0 : -1}
          onClick={event => { if (event.detail > 0) event.currentTarget.blur(); }}
          className="relative z-10 flex h-full min-w-0 items-center justify-center gap-[3px] rounded-md px-[3px] text-2xs font-medium @min-[20rem]/panel-tabs:gap-1.5 @min-[20rem]/panel-tabs:px-1.5 @min-[20rem]/panel-tabs:text-xs whitespace-nowrap text-cm-muted transition-colors duration-150 hover:text-cm-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cm-cyan/60 data-[state=active]:text-cm-text"
        >
          {t.icon && <t.icon aria-hidden="true" className="hidden size-[11px] shrink-0 @min-[17.5rem]/panel-tabs:block @min-[20rem]/panel-tabs:size-3" />}
          <span className="truncate">{t.label}</span>
        </TabsPrimitive.Trigger>
      ))}
    </TabsList>
  );
}
