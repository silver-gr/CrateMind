import * as React from "react"
import { Check as CheckIcon, ChevronRight as ChevronRightIcon, TriangleAlert } from "../../lib/icons"
import { ContextMenu as ContextMenuPrimitive } from "radix-ui"

import { cn } from "@/lib/cn"
import { holdWholeWidth } from "@/lib/wholeWidth"
import { shownEntries, type MenuEntry, type MenuSource } from "@/lib/menus/entries"
import { captureDialogOpener, withDialogOpener } from "@/lib/dialogFocus"
import { leaveToNativeMenu } from "@/lib/nativeContextMenu"
import { Tip } from "./tooltip"
import { MenuKeys } from "./KeyboardHint"

/* Same surface as Select, Popover and SetActions: surface-menu, rounded-xl, xs items, menu-item hover/focus states.
   A right-click menu only fades (no zoom), and not at all with reduced motion. */
const CONTENT_CLASS =
  "cm-menu-panel z-50 min-w-52 max-w-80 overflow-x-hidden overflow-y-auto rounded-xl border surface-menu p-1.5 text-popover-foreground outline-hidden data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:duration-100 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:duration-75 motion-reduce:animate-none"
/* The right-click menu's panel is opaque: the shared surface-menu is 90% (dark) or 96% (light) opaque and relies on its
   backdrop blur, so wherever the blur does not render, row text behind the menu reads through it. The same overlay colour
   is laid over the page background, so it looks the same but nothing shows through. Other menus keep surface-menu as is. */
// The layer is index.css `.cm-context-menu`, a plain rule outside Tailwind's layers: it outranks surface-menu's background,
// and in the Mac app's see-through the translucent overlay can still take its place (an `!important` utility outranked that
// too, since an important declaration in a layer beats an unlayered one).
const OPAQUE_CLASS = "cm-context-menu"
/* A checked radio or checkbox reads by its mark and cyan text; the hover fill stays for the highlighted row only. */
const MARKED_CLASS = "pl-8 data-[state=checked]:not-data-[highlighted]:bg-transparent!"
/* A radio row that has an icon keeps the icon in the icon column and carries its mark in a column at the row's right end. */
const MARKED_END_CLASS = "pr-8 data-[state=checked]:not-data-[highlighted]:bg-transparent!"
const ITEM_CLASS =
  "relative flex cursor-default select-none items-center gap-2 rounded-md px-2.5 py-1.5 text-xs text-cm-muted outline-hidden menu-item data-[disabled]:pointer-events-none data-[disabled]:opacity-40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg]:size-3.5"
/* A disabled row whose reason is a warning fades part by part, so the amber reason itself stays at full strength. */
const WARN_CLASS = "data-[disabled]:opacity-100 data-[disabled]:[&>*:not([data-warn])]:opacity-40"

/* A button of a `row` entry, as the track card's: an outline at rest, its colour's fill with knocked-out ink while lit. */
const BUTTON_CLASS =
  "flex h-8 cursor-default select-none items-center justify-center rounded-md border border-cm-border text-xs font-medium text-cm-text outline-hidden data-[highlighted]:border-transparent data-[highlighted]:text-black/85 light:data-[highlighted]:text-white data-[disabled]:pointer-events-none data-[disabled]:opacity-40 [&_svg]:pointer-events-none [&_svg]:size-4"
const BUTTON_FILL = {
  A: "data-[highlighted]:bg-cm-deck-a",
  B: "data-[highlighted]:bg-cm-deck-b",
  none: "data-[highlighted]:bg-cm-cyan",
} as const

/** Left and Right step along a `row` entry; Up and Down are the menu's own and walk through its buttons. */
function stepAlongRow(event: React.KeyboardEvent<HTMLElement>) {
  const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0
  if (!step) return
  event.preventDefault()
  const buttons = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]:not([data-disabled])')]
  buttons[buttons.indexOf(event.target as HTMLElement) + step]?.focus()
}

function ContextMenu(props: React.ComponentProps<typeof ContextMenuPrimitive.Root>) {
  return <ContextMenuPrimitive.Root data-slot="context-menu" {...props} />
}

function ContextMenuTrigger(props: React.ComponentProps<typeof ContextMenuPrimitive.Trigger>) {
  return <ContextMenuPrimitive.Trigger data-slot="context-menu-trigger" {...props} />
}

function ContextMenuContent({ className, collisionPadding = 8, ...props }: React.ComponentProps<typeof ContextMenuPrimitive.Content>) {
  return (
    <ContextMenuPrimitive.Portal>
      <ContextMenuPrimitive.Content
        ref={holdWholeWidth}
        data-slot="context-menu-content"
        collisionPadding={collisionPadding}
        className={cn(CONTENT_CLASS, OPAQUE_CLASS, "max-h-(--radix-context-menu-content-available-height) origin-(--radix-context-menu-content-transform-origin)", className)}
        {...props}
      />
    </ContextMenuPrimitive.Portal>
  )
}

function ContextMenuItem({ className, inset, danger, ...props }: React.ComponentProps<typeof ContextMenuPrimitive.Item> & { inset?: boolean; danger?: boolean }) {
  return (
    <ContextMenuPrimitive.Item
      data-slot="context-menu-item"
      data-danger={danger || undefined}
      className={cn(ITEM_CLASS, inset && "pl-8", danger && "text-cm-rose data-[highlighted]:text-cm-rose", className)}
      {...props}
    />
  )
}

/** Checkbox and radio items keep their mark in the icon column, so labels line up with the icon items; one that has an
 *  icon of its own (`markEnd`) shows the icon there and carries its mark at the row's right end. */
function ContextMenuCheckboxItem({ className, children, markEnd, ...props }: React.ComponentProps<typeof ContextMenuPrimitive.CheckboxItem> & { markEnd?: boolean }) {
  return (
    <ContextMenuPrimitive.CheckboxItem data-slot="context-menu-checkbox-item" className={cn(ITEM_CLASS, markEnd ? MARKED_END_CLASS : MARKED_CLASS, className)} {...props}>
      <span data-menu-mark={markEnd ? "end" : undefined} className={markEnd ? "absolute right-2.5 flex size-3.5 items-center justify-center" : "absolute left-2.5 flex size-3.5 items-center justify-center"}>
        <ContextMenuPrimitive.ItemIndicator><CheckIcon className="text-cm-cyan" /></ContextMenuPrimitive.ItemIndicator>
      </span>
      {children}
    </ContextMenuPrimitive.CheckboxItem>
  )
}

function ContextMenuRadioGroup(props: React.ComponentProps<typeof ContextMenuPrimitive.RadioGroup>) {
  return <ContextMenuPrimitive.RadioGroup data-slot="context-menu-radio-group" {...props} />
}

function ContextMenuRadioItem({ className, children, markEnd, ...props }: React.ComponentProps<typeof ContextMenuPrimitive.RadioItem> & { markEnd?: boolean }) {
  return (
    <ContextMenuPrimitive.RadioItem data-slot="context-menu-radio-item" className={cn(ITEM_CLASS, markEnd ? MARKED_END_CLASS : MARKED_CLASS, className)} {...props}>
      <span data-menu-mark={markEnd ? "end" : undefined} className={markEnd ? "absolute right-2.5 flex size-3.5 items-center justify-center" : "absolute left-2.5 flex size-3.5 items-center justify-center"}>
        <ContextMenuPrimitive.ItemIndicator><CheckIcon className="text-cm-cyan" /></ContextMenuPrimitive.ItemIndicator>
      </span>
      {children}
    </ContextMenuPrimitive.RadioItem>
  )
}

function ContextMenuSub(props: React.ComponentProps<typeof ContextMenuPrimitive.Sub>) {
  return <ContextMenuPrimitive.Sub data-slot="context-menu-sub" {...props} />
}

function ContextMenuSubTrigger({ className, inset, children, ...props }: React.ComponentProps<typeof ContextMenuPrimitive.SubTrigger> & { inset?: boolean }) {
  return (
    <ContextMenuPrimitive.SubTrigger
      data-slot="context-menu-sub-trigger"
      className={cn(ITEM_CLASS, "data-[state=open]:bg-(--cm-hover) data-[state=open]:text-cm-text", inset && "pl-8", className)}
      {...props}
    >
      {children}
      <ChevronRightIcon className="ml-auto text-cm-faint" />
    </ContextMenuPrimitive.SubTrigger>
  )
}

function ContextMenuSubContent({ className, collisionPadding = 8, ...props }: React.ComponentProps<typeof ContextMenuPrimitive.SubContent>) {
  return (
    <ContextMenuPrimitive.Portal>
      <ContextMenuPrimitive.SubContent
        ref={holdWholeWidth}
        data-slot="context-menu-sub-content"
        collisionPadding={collisionPadding}
        className={cn(CONTENT_CLASS, OPAQUE_CLASS, "max-h-(--radix-context-menu-content-available-height) origin-(--radix-context-menu-content-transform-origin)", className)}
        {...props}
      />
    </ContextMenuPrimitive.Portal>
  )
}

function ContextMenuLabel({ className, inset, ...props }: React.ComponentProps<typeof ContextMenuPrimitive.Label> & { inset?: boolean }) {
  return (
    <ContextMenuPrimitive.Label
      data-slot="context-menu-label"
      className={cn("truncate px-2.5 pb-1.5 pt-1 text-2xs text-cm-faint", inset && "pl-8", className)}
      {...props}
    />
  )
}

function ContextMenuSeparator({ className, ...props }: React.ComponentProps<typeof ContextMenuPrimitive.Separator>) {
  return <ContextMenuPrimitive.Separator data-slot="context-menu-separator" className={cn("-mx-1.5 my-1 h-px bg-cm-line/20", className)} {...props} />
}

/** A key that works in this place, right-aligned and faint. */
/** A row's keys, one small cap per key as in the tooltips (`MenuKeys`); anything but a plain text is drawn as given.
 *  The caps are 18 px in a 16 px line: the 1 px pulled in above and below keeps a row with keys as high as one without. */
function ContextMenuShortcut({ className, children, ...props }: React.ComponentProps<"kbd">) {
  return (
    <kbd data-slot="context-menu-shortcut" className={cn("-my-px ml-auto inline-flex shrink-0 items-center pl-4 font-sans", className)} {...props}>
      {typeof children === "string" ? <MenuKeys combo={children} /> : children}
    </kbd>
  )
}

/** Why an item is disabled right now («παίζει»), in the shortcut's place; `warn` marks a fault to put right (a missing file). */
function ContextMenuReason({ className, warn, children, ...props }: React.ComponentProps<"span"> & { warn?: boolean }) {
  return (
    <span ref={warn ? holdWholeWidth : undefined} data-slot="context-menu-reason" data-warn={warn || undefined} className={cn("ml-auto shrink-0 pl-4 text-2xs", warn ? "text-cm-amber" : "text-cm-muted", className)} {...props}>
      {warn && <TriangleAlert aria-hidden="true" className="mr-1 inline size-3! align-[-2px]" />}{children}
    </span>
  )
}

const Label = ({ text }: { text: string }) => <span className="min-w-0 flex-1 truncate">{text}</span>

type Children = { children?: React.ReactNode }
type OnSelect = { disabled?: boolean; onSelect?: (event: Event) => void }

/** The styled parts a menu surface renders entries with: the right-click menu's below, the «…» button's in dropdown-menu.tsx. */
export type MenuParts = {
  Item: React.ComponentType<Children & OnSelect & { danger?: boolean; inset?: boolean; className?: string }>
  /** An unstyled item: a `row` entry's button. */
  Button: React.ComponentType<Children & OnSelect & { className?: string; textValue?: string; "aria-label"?: string; onFocus?: React.FocusEventHandler }>
  CheckboxItem: React.ComponentType<Children & OnSelect & { checked?: boolean; markEnd?: boolean }>
  RadioGroup: React.ComponentType<Children & { value?: string }>
  RadioItem: React.ComponentType<Children & OnSelect & { value: string; markEnd?: boolean }>
  Sub: React.ComponentType<Children>
  SubTrigger: React.ComponentType<Children & { disabled?: boolean; inset?: boolean }>
  SubContent: React.ComponentType<Children & { className?: string }>
  Label: React.ComponentType<Children & { inset?: boolean }>
  Separator: React.ComponentType
}

/** A menu closes on its first select, so a second one this soon after is never the user's. */
export const SELECT_GAP_MS = 250
let lastSelectAt = Number.NEGATIVE_INFINITY

/**
 * One click, one action. In the Mac app a click on a submenu entry reached Radix's select twice (its pointer-up
 * fallback, which calls `click()` when the item saw no pointer-down, and then the click itself), so «Διπλό BPM (×2)»
 * quadrupled the BPM and a copy toasted twice (the owner, 2026-12-07; seen only in the app's own webview, not in
 * Chromium, a WebKit test build or a plain system web view). Every entry closes its menu, so the rule holds whatever
 * sends the second select: the first one acts and another inside `SELECT_GAP_MS` is dropped.
 */
export function once(action: () => void, now = performance.now()): void {
  if (now - lastSelectAt < SELECT_GAP_MS) return
  lastSelectAt = now
  action()
}

/** Renders `MenuEntry[]` with a surface's parts; a run of radio entries becomes one radio group. */
function renderEntries(entries: MenuEntry[], P: MenuParts, opener?: () => HTMLElement | null): React.ReactNode[] {
  const select = (action: () => void) => once(() => withDialogOpener(opener?.() ?? null, action))
  // One icon column for the whole list once any row has an icon or a mark, so every label starts at the same x.
  const inset = entries.some(e => ((e.type === "item" || e.type === "sub") && e.icon) || e.type === "check" || e.type === "radio")
  const out: React.ReactNode[] = []
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]
    const key = `${i}:${entry.type}:${"label" in entry ? entry.label : ""}`
    switch (entry.type) {
      case "separator":
        out.push(<P.Separator key={key} />)
        break
      case "label":
        out.push(<P.Label key={key} inset={inset}>{entry.label}</P.Label>)
        break
      case "row":
        out.push(
          <div key={key} className="flex gap-1" onKeyDown={stepAlongRow}>
            {entry.buttons.map(button => (
              // The bubble hangs on a wrapper: a disabled button gets no pointer, and it is the one that must say why.
              <Tip key={button.label} text={button.disabled && button.reason ? `${button.label}: ${button.reason}` : button.label}>
                <span className="min-w-0 flex-1">
                  <P.Button className={cn(BUTTON_CLASS, BUTTON_FILL[button.deck ?? "none"])} aria-label={button.label} textValue={button.label}
                    disabled={button.disabled} onSelect={() => select(() => button.onSelect())}
                    // The menu focuses what the pointer crosses, and a focus opens the bubble with no delay.
                    onFocus={event => event.stopPropagation()}>
                    {button.icon ? <button.icon aria-hidden="true" /> : button.face}
                  </P.Button>
                </span>
              </Tip>
            ))}
          </div>,
        )
        break
      case "item": {
        const Icon = entry.icon
        out.push(
          <P.Item key={key} disabled={entry.disabled} danger={entry.danger} inset={inset && !Icon} className={entry.warn ? WARN_CLASS : undefined} onSelect={() => select(() => entry.onSelect())}>
            {Icon && <Icon aria-hidden="true" />}
            <Label text={entry.label} />
            {entry.disabled && entry.reason ? <ContextMenuReason warn={entry.warn}>{entry.reason}</ContextMenuReason>
              : entry.shortcut ? <ContextMenuShortcut>{entry.shortcut}</ContextMenuShortcut> : null}
          </P.Item>,
        )
        break
      }
      case "check": {
        const Icon = entry.icon
        out.push(
          <P.CheckboxItem key={key} checked={entry.checked} markEnd={!!Icon} disabled={entry.disabled} onSelect={() => select(() => entry.onSelect())}>
            {Icon && <Icon aria-hidden="true" />}
            <Label text={entry.label} />
            {entry.disabled && entry.reason && <ContextMenuReason>{entry.reason}</ContextMenuReason>}
          </P.CheckboxItem>,
        )
        break
      }
      case "radio": {
        let end = i
        while (end + 1 < entries.length && entries[end + 1].type === "radio") end++
        const group = entries.slice(i, end + 1) as Extract<MenuEntry, { type: "radio" }>[]
        const checked = group.findIndex(r => r.checked)
        // A group with icons shows them in the icon column and its mark at the right end; a row of it without one keeps the column.
        const markEnd = group.some(r => r.icon)
        out.push(
          <P.RadioGroup key={key} value={checked < 0 ? "" : String(checked)}>
            {group.map((radio, j) => (
              <P.RadioItem key={j} value={String(j)} markEnd={markEnd} disabled={radio.disabled} onSelect={() => select(() => radio.onSelect())}>
                {radio.icon ? <radio.icon aria-hidden="true" /> : markEnd ? <span aria-hidden="true" className="size-3.5 shrink-0" /> : null}
                <Label text={radio.label} />
                {radio.shortcut && <ContextMenuShortcut>{radio.shortcut}</ContextMenuShortcut>}
              </P.RadioItem>
            ))}
          </P.RadioGroup>,
        )
        i = end
        break
      }
      case "sub": {
        const Icon = entry.icon
        out.push(
          <P.Sub key={key}>
            <P.SubTrigger disabled={entry.disabled} inset={inset && !Icon}>
              {Icon && <Icon aria-hidden="true" />}
              <Label text={entry.label} />
              {entry.disabled && entry.reason && <ContextMenuReason className="pl-2">{entry.reason}</ContextMenuReason>}
            </P.SubTrigger>
            <P.SubContent className={entry.fit ? "[&>[role=menuitemcheckbox]]:py-1" : "max-h-72"}>
              {renderEntries(entry.entries, P, opener)}
            </P.SubContent>
          </P.Sub>,
        )
        break
      }
    }
  }
  return out
}

const CONTEXT_MENU_PARTS: MenuParts = {
  Item: ContextMenuItem,
  Button: ContextMenuPrimitive.Item,
  CheckboxItem: ContextMenuCheckboxItem,
  RadioGroup: ContextMenuRadioGroup,
  RadioItem: ContextMenuRadioItem,
  Sub: ContextMenuSub,
  SubTrigger: ContextMenuSubTrigger,
  SubContent: ContextMenuSubContent,
  Label: ContextMenuLabel,
  Separator: ContextMenuSeparator,
}

/** Renders `MenuEntry[]` in a right-click menu. */
function MenuEntries({ entries, opener }: { entries: MenuEntry[]; opener?: () => HTMLElement | null }) {
  return <>{renderEntries(entries, CONTEXT_MENU_PARTS, opener)}</>
}

/**
 * One menu for a whole list: the trigger is the list's own container and `pick` maps the right-clicked row
 * (`rowSelector`, or the container itself) to a target. No row → no menu and no webview menu. Text fields and
 * selected text keep the webview's menu. The row carries `data-menu-target` while its menu is open.
 * Without a `menu` the children render alone.
 */
function ActionContextMenu<T>({ rowSelector, pick, menu, onCloseAutoFocus, children }: {
  rowSelector?: string
  pick: (row: HTMLElement) => T | null | undefined
  menu: MenuSource<T> | undefined
  onCloseAutoFocus?: React.ComponentProps<typeof ContextMenuContent>["onCloseAutoFocus"]
  children: React.ReactElement
}) {
  // `target` is set only while the menu is open; `last` keeps its entries for the fade-out.
  const [target, setTarget] = React.useState<{ value: T } | null>(null)
  const current = React.useRef<{ value: T } | null>(null)
  const pressed = React.useRef<{ value: T; row: HTMLElement } | null>(null)
  const last = React.useRef<MenuEntry[]>([])
  const marked = React.useRef<HTMLElement | null>(null)
  const opener = React.useRef<HTMLElement | null>(null)
  const byPointer = React.useRef(true)

  if (!menu) return children

  function unmark() {
    marked.current?.removeAttribute("data-menu-target")
    marked.current = null
  }

  function picked(event: React.SyntheticEvent<HTMLElement>): { value: T; row: HTMLElement } | null {
    const row = rowSelector ? (event.target as Element).closest<HTMLElement>(rowSelector) : event.currentTarget
    const value = row && event.currentTarget.contains(row) ? pick(row) : null
    return value == null || !row ? null : { value, row }
  }

  function choose(choice: { value: T; row: HTMLElement }) {
    unmark()
    const active = captureDialogOpener()
    opener.current = active && choice.row.contains(active) ? active
      : choice.row.matches("[tabindex], button, a[href]") ? choice.row
      : choice.row.querySelector<HTMLElement>("[data-menu-opener], [data-playback-toggle]")
        ?? choice.row.querySelector<HTMLElement>("button:not(:disabled), a[href], [tabindex]") ?? active
    if (rowSelector) {
      choice.row.setAttribute("data-menu-target", "")
      marked.current = choice.row
    }
    current.current = { value: choice.value }
    setTarget(current.current)
  }

  function onContextMenu(event: React.MouseEvent<HTMLElement>) {
    pressed.current = null
    const choice = picked(event)
    if (!choice) {
      event.preventDefault()
      return
    }
    // The Menu key and Shift+F10 fire a contextmenu without a pointer (Chromium: pointerType "").
    byPointer.current = (event.nativeEvent as PointerEvent).pointerType !== ""
    choose(choice)
  }

  // A touch or pen long-press opens the menu from Radix's own timer, without a contextmenu: pick its row here.
  function onPointerDown(event: React.PointerEvent<HTMLElement>) {
    if (event.pointerType === "mouse") return
    pressed.current = picked(event)
    byPointer.current = true
  }

  return (
    <ContextMenu modal open={target !== null} onOpenChange={open => {
      if (open) {
        if (pressed.current) choose(pressed.current)
        pressed.current = null
        // No row under the pointer: the menu stays shut.
        if (current.current) menu.onOpenChange?.(true, current.current.value)
        return
      }
      unmark()
      if (current.current) menu.onOpenChange?.(false, current.current.value)
      current.current = null
      setTarget(null)
    }}>
      <ContextMenuTrigger asChild
        onContextMenuCapture={event => { if (leaveToNativeMenu(event)) event.stopPropagation() }}
        onContextMenu={onContextMenu}
        onPointerDown={onPointerDown}>
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent onCloseAutoFocus={event => {
        onCloseAutoFocus?.(event)
        // A pointer-opened menu must not send focus back to the search box (it would swallow J/K and Space).
        if (byPointer.current) event.preventDefault()
      }}>
        <OpenEntries menu={menu} target={target} last={last} opener={() => opener.current} />
      </ContextMenuContent>
    </ContextMenu>
  )
}

/** Rendered only inside the open (or fading) menu, so a closed menu never rebuilds its entries. */
function OpenEntries<T>({ menu, target, last, opener }: { menu: MenuSource<T>; target: { value: T } | null; last: React.RefObject<MenuEntry[]>; opener: () => HTMLElement | null }) {
  last.current = shownEntries(menu, target, last.current)
  return <MenuEntries entries={last.current} opener={opener} />
}

export {
  CONTENT_CLASS,
  ITEM_CLASS,
  MARKED_CLASS,
  MARKED_END_CLASS,
  renderEntries,
  ActionContextMenu,
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuReason,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
  MenuEntries,
}
