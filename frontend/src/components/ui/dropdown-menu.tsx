import * as React from "react"
import { Check as CheckIcon, ChevronRight as ChevronRightIcon } from "../../lib/icons"
import { DropdownMenu as DropdownMenuPrimitive } from "radix-ui"

import { cn } from "@/lib/cn"
import { holdWholeWidth } from "@/lib/wholeWidth"
import type { MenuEntry } from "@/lib/menus/entries"
import { CONTENT_CLASS, ITEM_CLASS, MARKED_CLASS, MARKED_END_CLASS, renderEntries, type MenuParts } from "./context-menu"

/* The «…» buttons' menus: the right-click menu's twin (same surface, items, fade and entries), opened by a click. */
const DropdownOpener = React.createContext<React.RefObject<HTMLButtonElement | null> | null>(null)

function DropdownMenu(props: React.ComponentProps<typeof DropdownMenuPrimitive.Root>) {
  const trigger = React.useRef<HTMLButtonElement>(null)
  return <DropdownOpener.Provider value={trigger}><DropdownMenuPrimitive.Root {...props} /></DropdownOpener.Provider>
}

function DropdownMenuTrigger({ ref, ...props }: React.ComponentProps<typeof DropdownMenuPrimitive.Trigger>) {
  const local = React.useRef<HTMLButtonElement>(null)
  const trigger = React.useContext(DropdownOpener) ?? local
  React.useImperativeHandle(ref, () => trigger.current!, [trigger])
  return <DropdownMenuPrimitive.Trigger {...props} ref={trigger} />
}

function DropdownMenuContent({ className, sideOffset = 4, collisionPadding = 8, ...props }: React.ComponentProps<typeof DropdownMenuPrimitive.Content>) {
  return (
    <DropdownMenuPrimitive.Portal>
      <DropdownMenuPrimitive.Content
        ref={holdWholeWidth}
        data-slot="dropdown-menu-content"
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        className={cn(CONTENT_CLASS, "max-h-(--radix-dropdown-menu-content-available-height) origin-(--radix-dropdown-menu-content-transform-origin)", className)}
        {...props}
      />
    </DropdownMenuPrimitive.Portal>
  )
}

function Mark({ end }: { end?: boolean }) {
  return (
    <span data-menu-mark={end ? "end" : undefined} className={end ? "absolute right-2.5 flex size-3.5 items-center justify-center" : "absolute left-2.5 flex size-3.5 items-center justify-center"}>
      <DropdownMenuPrimitive.ItemIndicator><CheckIcon className="text-cm-cyan" /></DropdownMenuPrimitive.ItemIndicator>
    </span>
  )
}

const PARTS: MenuParts = {
  Item: ({ inset, danger, className, ...props }) => (
    <DropdownMenuPrimitive.Item data-danger={danger || undefined}
      className={cn(ITEM_CLASS, inset && "pl-8", danger && "text-cm-rose data-[highlighted]:text-cm-rose", className)} {...props} />
  ),
  Button: DropdownMenuPrimitive.Item,
  CheckboxItem: ({ children, markEnd, ...props }) => (
    <DropdownMenuPrimitive.CheckboxItem className={cn(ITEM_CLASS, markEnd ? MARKED_END_CLASS : MARKED_CLASS)} {...props}><Mark end={markEnd} />{children}</DropdownMenuPrimitive.CheckboxItem>
  ),
  RadioGroup: props => <DropdownMenuPrimitive.RadioGroup {...props} />,
  RadioItem: ({ children, markEnd, ...props }) => (
    <DropdownMenuPrimitive.RadioItem className={cn(ITEM_CLASS, markEnd ? MARKED_END_CLASS : MARKED_CLASS)} {...props}><Mark end={markEnd} />{children}</DropdownMenuPrimitive.RadioItem>
  ),
  Sub: props => <DropdownMenuPrimitive.Sub {...props} />,
  SubTrigger: ({ inset, children, ...props }) => (
    <DropdownMenuPrimitive.SubTrigger
      className={cn(ITEM_CLASS, "data-[state=open]:bg-(--cm-hover) data-[state=open]:text-cm-text", inset && "pl-8")} {...props}>
      {children}
      <ChevronRightIcon className="ml-auto text-cm-faint" />
    </DropdownMenuPrimitive.SubTrigger>
  ),
  SubContent: ({ className, ...props }) => (
    <DropdownMenuPrimitive.Portal>
      <DropdownMenuPrimitive.SubContent ref={holdWholeWidth} collisionPadding={8}
        className={cn(CONTENT_CLASS, "max-h-(--radix-dropdown-menu-content-available-height) origin-(--radix-dropdown-menu-content-transform-origin)", className)} {...props} />
    </DropdownMenuPrimitive.Portal>
  ),
  Label: ({ inset, ...props }) => (
    <DropdownMenuPrimitive.Label className={cn("truncate px-2.5 pb-1.5 pt-1 text-2xs text-cm-faint", inset && "pl-8")} {...props} />
  ),
  Separator: () => <DropdownMenuPrimitive.Separator className="-mx-1.5 my-1 h-px bg-cm-line/20" />,
}

/** Renders `MenuEntry[]` in a «…» menu: the same entries as the right-click menu of the same thing. */
function DropdownMenuEntries({ entries }: { entries: MenuEntry[] }) {
  const trigger = React.useContext(DropdownOpener)
  return <>{renderEntries(entries, PARTS, () => trigger?.current ?? null)}</>
}

export { DropdownMenu, DropdownMenuContent, DropdownMenuEntries, DropdownMenuTrigger }
