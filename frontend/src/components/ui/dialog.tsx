"use client"

import * as React from "react"
import { X as XIcon } from "../../lib/icons"
import { Dialog as DialogPrimitive } from "radix-ui"

import { cn } from "@/lib/cn"
import { clearSearchOnEscape } from "@/lib/escapeClears"
import { Button } from "@/components/ui/button"
import { captureDialogOpener, rememberDialogOpener, restoreDialogOpener } from "@/lib/dialogFocus"

const DialogOpener = React.createContext<React.RefObject<HTMLElement | null> | null>(null)

function Dialog({
  returnFocus,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Root> & { returnFocus?: HTMLElement | null }) {
  const opener = React.useRef<HTMLElement | null>(null)
  const wasOpen = React.useRef(false)
  const open = props.open ?? props.defaultOpen
  React.useLayoutEffect(() => {
    if (open && !wasOpen.current) opener.current = returnFocus === undefined ? captureDialogOpener() : returnFocus
    wasOpen.current = Boolean(open)
  }, [open, returnFocus])
  return (
    <DialogOpener.Provider value={opener}>
      <DialogPrimitive.Root data-slot="dialog" {...props} />
    </DialogOpener.Provider>
  )
}

function DialogTrigger({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />
}

function DialogPortal({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />
}

function DialogClose({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

function DialogOverlay({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
  return (
    <DialogPrimitive.Overlay
      data-slot="dialog-overlay"
      className={cn(
        "fixed inset-0 z-50 bg-cm-bg/55 backdrop-blur-[3px] ease-out data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:duration-150 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:duration-240",
        className
      )}
      {...props}
    />
  )
}

export const DIALOG_CLOSE_CLASS =
  "absolute top-3 right-3 grid size-8 place-items-center rounded-lg text-cm-muted transition-[background-color,color] duration-150 hover:bg-cm-contrast/8 hover:text-cm-text focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"

/** Shared focus lifecycle for the standard dialog, the custom windows, and sheets. */
function DialogSurface({ onOpenAutoFocus, onCloseAutoFocus, ...props }: React.ComponentProps<typeof DialogPrimitive.Content>) {
  const captured = React.useContext(DialogOpener)
  const opener = React.useRef<HTMLElement | null>(null)
  const parent = React.useRef<HTMLElement | null>(null)
  return (
    <DialogPrimitive.Content {...props}
      onOpenAutoFocus={event => {
        const content = event.target as HTMLElement
        const back = captured?.current ?? captureDialogOpener(content.ownerDocument)
        opener.current = back && !content.contains(back) ? back : null
        parent.current = opener.current?.closest<HTMLElement>('[role="dialog"], [role="alertdialog"]') ?? null
        rememberDialogOpener(content, opener.current)
        onOpenAutoFocus?.(event)
      }}
      onCloseAutoFocus={event => {
        onCloseAutoFocus?.(event)
        const back = opener.current ?? captured?.current ?? null
        const fallback = parent.current
        opener.current = null
        parent.current = null
        if (event.defaultPrevented || !back) return
        event.preventDefault()
        if (!restoreDialogOpener(back)) restoreDialogOpener(fallback)
      }}
    />
  )
}

function DialogContent({
  className,
  overlayClassName,
  children,
  showCloseButton = true,
  onEscapeKeyDown,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  overlayClassName?: string
  showCloseButton?: boolean
}) {
  return (
    <DialogPortal data-slot="dialog-portal">
      <DialogOverlay className={overlayClassName} />
      {/* Rounded to whole pixels: the blur makes the window a layer of its own, and WebKit draws a layer shifted by half a
          pixel with soft text. */}
      <DialogSurface
        data-slot="dialog-content"
        className={cn(
          "fixed top-[round(50%,1px)] left-[round(50%,1px)] z-50 grid w-full max-w-[calc(100%-2rem)] translate-x-[round(-50%,1px)] translate-y-[round(-50%,1px)] gap-4 rounded-2xl border surface-menu p-6 ease-out outline-none data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-98 data-[state=closed]:duration-150 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-96 data-[state=open]:slide-in-from-bottom-1 data-[state=open]:duration-240 sm:max-w-lg",
          className
        )}
        {...props}
        onEscapeKeyDown={event => { onEscapeKeyDown?.(event); if (!event.defaultPrevented) clearSearchOnEscape(event); }}
      >
        {children}
        {showCloseButton && (
          <DialogPrimitive.Close
            data-slot="dialog-close"
            className={DIALOG_CLOSE_CLASS}
          >
            <XIcon />
            <span className="sr-only">Κλείσιμο</span>
          </DialogPrimitive.Close>
        )}
      </DialogSurface>
    </DialogPortal>
  )
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex flex-col gap-2 text-center sm:text-left", className)}
      {...props}
    />
  )
}

function DialogFooter({
  className,
  showCloseButton = false,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  showCloseButton?: boolean
}) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "flex flex-col-reverse gap-2 sm:flex-row sm:justify-end",
        className
      )}
      {...props}
    >
      {children}
      {showCloseButton && (
        <DialogPrimitive.Close asChild>
          <Button variant="outline">Κλείσιμο</Button>
        </DialogPrimitive.Close>
      )}
    </div>
  )
}

function DialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn("text-lg leading-none font-semibold tracking-tight text-balance", className)}
      {...props}
    />
  )
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn("text-sm text-muted-foreground", className)}
      {...props}
    />
  )
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogSurface,
  DialogTitle,
  DialogTrigger,
}
