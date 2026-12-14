import { useEffect, useEffectEvent, useRef, type ReactNode } from "react";
import { AnimatePresence, motion, useIsPresent } from "motion/react";
import { X } from "../../lib/icons";
import type { AppIcon as LucideIcon } from "../../lib/icons";

export const EASE_DRAWER = [0.32, 0.72, 0, 1] as const; // --ease-drawer

/** The scrim of the app's dialogs (components/ui/dialog.tsx), here over the Library's table and the pane beside it. */
export const DRAWER_SCRIM = "bg-cm-bg/55 backdrop-blur-[3px]";

/**
 * A drawer inside the Library. Since 2026-12-14 (the owner's) it slides in from the left, out of the views bar's edge
 * (`left`: px from the page's left), and the rest of the page from there on, the table and the set or rating pane
 * beside it, lies dimmed and blurred under a scrim; a click on the scrim closes the drawer. The box that holds both
 * starts at `left` and clips, so the panel comes out of the bar's edge and never passes over the bar. Nothing here
 * carries `data-state`, so an open drawer is no "open surface" (lib/keyboardGuard.ts): the controller works as ever,
 * and so do the decks' keys and J/K once the focus is outside the panel (the track card, the views bar, a deck).
 * While the focus is inside it, the panel's `role="dialog"` holds those keys back as any dialog does; it takes the
 * focus on open, so that is the state right after opening (true before 2026-12-14 too, when a click on the table took
 * the focus out). The page hides its bulk bar meanwhile. Reduced motion (MotionConfig) leaves only the fades.
 * Esc closes it unless a layer inside (a Select, a dialog) already handled the key. Focus moves in on open and, when
 * it was inside on close, back to `returnFocus()` (or `fallbackFocus()`).
 */
export function LibraryDrawer({
  open,
  id,
  title,
  icon: Icon,
  width,
  left,
  onClose,
  returnFocus,
  fallbackFocus,
  children,
}: {
  open: boolean;
  id: string;
  title: string;
  icon: LucideIcon;
  /** CSS width, e.g. `min(384px, calc(100% - 48px))`. */
  width: string;
  /** Px from the page's left edge to the views bar's right edge, where the drawer comes out. */
  left: number;
  onClose: () => void;
  returnFocus: () => HTMLElement | null;
  fallbackFocus: () => HTMLElement | null;
  children: ReactNode;
}) {
  return (
    <AnimatePresence>
      {open && (
        <DrawerPanel key={id} id={id} title={title} icon={Icon} width={width} left={left} onClose={onClose}
          returnFocus={returnFocus} fallbackFocus={fallbackFocus}>
          {children}
        </DrawerPanel>
      )}
    </AnimatePresence>
  );
}

function DrawerPanel({
  id,
  title,
  icon: Icon,
  width,
  left,
  onClose,
  returnFocus,
  fallbackFocus,
  children,
}: Omit<Parameters<typeof LibraryDrawer>[0], "open">) {
  const panelRef = useRef<HTMLElement>(null);
  const titleId = `${id}-title`;
  const present = useIsPresent();

  function close() {
    const hadFocus = panelRef.current?.contains(document.activeElement) ?? false;
    onClose();
    if (!hadFocus) return;
    const target = returnFocus();
    if (target?.isConnected) target.focus();
    if (!target?.isConnected || document.activeElement !== target) fallbackFocus()?.focus({ preventScroll: true });
  }
  const onEscape = useEffectEvent((e: KeyboardEvent) => {
    if (present && e.key === "Escape" && !e.defaultPrevented) close();
  });

  useEffect(() => {
    panelRef.current?.focus({ preventScroll: true });
    // Window-level: the track card and the views bar stay in reach and take the focus out of the drawer. Radix layers inside
    // (Select, Dialog) prevent their own Esc, and React events bubble through portals.
    const onKey = (e: KeyboardEvent) => onEscape(e);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div data-library-drawer-layer className="pointer-events-none absolute inset-y-0 right-0 z-40 overflow-hidden" style={{ left }}>
    <motion.div
      data-library-drawer-scrim
      aria-hidden="true"
      // The press must not take the focus out of the panel, or `close` would not send it back to the opener.
      onMouseDown={event => event.preventDefault()}
      onClick={close}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1, transition: { duration: 0.15 } }}
      exit={{ opacity: 0, transition: { duration: 0.2 } }}
      className={`pointer-events-auto absolute inset-0 ${DRAWER_SCRIM}`}
    />
    <motion.section
      ref={panelRef}
      id={id}
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
      tabIndex={-1}
      inert={!present}
      style={{ width }}
      initial={{ x: "-100%", opacity: 0 }}
      animate={{ x: 0, opacity: 1, transition: { duration: 0.3, ease: EASE_DRAWER, opacity: { duration: 0.15 } } }}
      exit={{ x: "-100%", opacity: 0, transition: { duration: 0.2, ease: EASE_DRAWER, opacity: { duration: 0.2 } } }}
      className="cm-dense glass-strong pointer-events-auto absolute inset-y-0 left-0 flex flex-col rounded-r-2xl outline-none"
    >
      <header className="flex shrink-0 items-center gap-2 border-b border-cm-border px-4 py-3">
        <Icon className="h-4 w-4 shrink-0 text-cm-cyan" aria-hidden="true" />
        <h2 id={titleId} className="min-w-0 flex-1 truncate text-sm font-semibold text-cm-text">{title}</h2>
        <button
          type="button"
          onClick={close}
          aria-label={`Κλείσιμο: ${title}`}
          title="Κλείσιμο (Esc)"
          className="relative grid size-8 place-items-center rounded-lg text-cm-muted transition-[background-color,color,scale] duration-150 hover:bg-cm-contrast/8 hover:text-cm-text motion-safe:active:scale-[0.94] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cm-cyan/60"
        >
          <X className="size-4" />
        </button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{children}</div>
    </motion.section>
    </div>
  );
}
