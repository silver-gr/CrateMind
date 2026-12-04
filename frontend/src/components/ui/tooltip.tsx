"use client"

import * as React from "react"
import { Tooltip as TooltipPrimitive } from "radix-ui"

import { cn } from "@/lib/cn"

/** Whether a provider stands above: Radix throws for a tooltip without one, and `Tip` sits in shared chips and buttons. */
const InProvider = React.createContext(false)

function TooltipProvider({
  delayDuration = 0,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Provider>) {
  return (
    <InProvider.Provider value={true}>
      <TooltipPrimitive.Provider
        data-slot="tooltip-provider"
        delayDuration={delayDuration}
        {...props}
      />
    </InProvider.Provider>
  )
}

function Tooltip({
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Root>) {
  return <TooltipPrimitive.Root data-slot="tooltip" {...props} />
}

function TooltipTrigger({
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Trigger>) {
  return <TooltipPrimitive.Trigger data-slot="tooltip-trigger" {...props} />
}

function TooltipContent({
  className,
  sideOffset = 6,
  children,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Content>) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content
        data-slot="tooltip-content"
        sideOffset={sideOffset}
        className={cn(
          "cm-tip z-50 w-fit max-w-xs origin-(--radix-tooltip-content-transform-origin) rounded-lg border surface-menu px-2.5 py-1.5 text-xs leading-snug text-balance text-cm-text animate-in fade-in-0 zoom-in-97 duration-125 ease-out data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-97 data-[state=closed]:duration-100 data-[state=instant-open]:animate-none",
          className
        )}
        {...props}
      >
        {children}
        {/* The pointer: the bubble's own fill, one pixel into the bubble so it covers the border under its base, and the
            border's hairline along its two free sides (a filter's shadow drew that line below the edges, and the arrow
            stood off the bubble behind its border). */}
        <TooltipPrimitive.Arrow asChild>
          <svg data-tip-arrow width={12} height={7} viewBox="0 0 12 7" aria-hidden="true" className="-mt-px overflow-visible">
            <path d="M0 0H12V.5L6 6.5 0 .5Z" className="fill-[var(--cm-tip-fill,var(--cm-overlay))]" />
            <path d="M0 .5 6 6.5 12 .5" fill="none" strokeWidth={1} strokeLinejoin="round" className="stroke-cm-border-hi" />
          </svg>
        </TooltipPrimitive.Arrow>
      </TooltipPrimitive.Content>
    </TooltipPrimitive.Portal>
  )
}

/**
 * The app's bubble for a control's name or a detail that can wait, at the provider's delay (300 ms in the shell), so a
 * pointer passing over a row of buttons opens nothing. No `text`, no bubble. The child must be one element that takes a
 * ref and spreads its props (a popover trigger nests inside: Tip > PopoverTrigger asChild > button). A native `title`
 * stays only on truncated text, on buttons a sweeping pointer crosses (the track table's rows, the pads) and on a
 * disabled button, which gets no pointer events for a bubble. Rendered outside the shell's provider (a page on its own,
 * a test) it brings its own, with the shell's delay. A plain string is also the trigger's `data-tip`, since the bubble
 * is in the page only while open: tests and the native QA read the text there. A bubble that comes and goes with a
 * state takes `off` and a constant `text`: dropping the text would remount the child (a held button, a fader).
 * A menu or popover that closes hands focus back to its trigger, and Radix opens a tooltip on focus: with the pointer
 * elsewhere no leave would ever close it. So the bubble opens only under the pointer or on a focus that Tab brought
 * (`mayOpen`). `:focus-visible` cannot tell: Chromium matches it on the focus a menu hands back after a mouse pick.
 * The trigger's `data-state` is the tooltip's, so a nested popover trigger styles its open look with `aria-expanded`.
 */
/** Whether the last key or pointer press was Tab: the one way focus reaches a control whose name the user has not seen. */
let tabbed = false
if (typeof document !== "undefined") {
  document.addEventListener("keydown", event => { tabbed = event.key === "Tab" }, true)
  document.addEventListener("pointerdown", () => { tabbed = false }, true)
}

export function mayOpen(trigger: Pick<Element, "matches"> | null, byTab = tabbed): boolean {
  return !trigger || byTab || trigger.matches(":hover")
}

function Tip({
  text,
  side = "top",
  off = false,
  children,
}: {
  text: React.ReactNode
  side?: React.ComponentProps<typeof TooltipPrimitive.Content>["side"]
  off?: boolean
  children: React.ReactElement
}) {
  const provided = React.useContext(InProvider)
  const [open, setOpen] = React.useState(false)
  const trigger = React.useRef<HTMLButtonElement>(null)
  if (!text) return children
  const tip = (
    <Tooltip open={open && !off} onOpenChange={next => setOpen(next && mayOpen(trigger.current))}>
      <TooltipTrigger ref={trigger} asChild data-tip={typeof text === "string" && !off ? text : undefined}>{children}</TooltipTrigger>
      <TooltipContent side={side}>{text}</TooltipContent>
    </Tooltip>
  )
  return provided ? tip : <TooltipProvider delayDuration={300}>{tip}</TooltipProvider>
}

/**
 * For a control that renders its own `Tooltip` (HoldButton, ScrubField): outside the shell's provider (a page on its
 * own, a test) it brings one, with the shell's delay, as `Tip` does.
 */
function OwnTooltips({ children }: { children: React.ReactNode }) {
  const provided = React.useContext(InProvider)
  return provided ? children : <TooltipProvider delayDuration={300}>{children}</TooltipProvider>
}

/**
 * `Tip` without the wait (80 ms), for text the user should not miss: a caveat, a warning, a control that has no effect
 * yet. The child must be one element that takes a ref.
 */
function Hint({
  text,
  side = "top",
  children,
}: {
  text: React.ReactNode
  side?: React.ComponentProps<typeof TooltipPrimitive.Content>["side"]
  children: React.ReactElement
}) {
  return (
    <Tooltip delayDuration={80}>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side={side}>{text}</TooltipContent>
    </Tooltip>
  )
}

export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider, Hint, Tip, OwnTooltips }
