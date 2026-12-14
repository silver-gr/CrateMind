import { useEffectEvent, useLayoutEffect, useRef, type ReactNode } from "react";
import { motion, useAnimationControls, useReducedMotionConfig } from "motion/react";
import { cn } from "../../lib/cn";
import { clearSearchOnEscape } from "../../lib/escapeClears";
import { X } from "../../lib/icons";
import { SET_PANE_DRAWERS, setPaneDrawerId, type PaneDrawerId, type PaneDrawerMode } from "../../lib/librarySplit";
import { Button } from "../ui/button";
import { Tip } from "../ui/tooltip";
import { EASE_DRAWER } from "./LibraryDrawer";

export default function SetPaneDrawer({ id, open, mode, onClose, children }: {
  id: PaneDrawerId;
  open: boolean;
  mode: PaneDrawerMode;
  onClose: () => void;
  children: ReactNode;
}) {
  const { title, icon: Icon, width } = SET_PANE_DRAWERS[id];
  const regionId = setPaneDrawerId(id);
  const titleId = `${regionId}-title`;
  const section = useRef<HTMLElement>(null);
  const controls = useAnimationControls();
  const reduceMotion = useReducedMotionConfig();
  const animateOpen = useEffectEvent(() => {
    const slide = mode === "overlay" && !reduceMotion;
    controls.set({ x: slide ? "-100%" : 0, opacity: slide ? 1 : 0 });
    void controls.start({ x: 0, opacity: 1, transition: { duration: slide ? 0.3 : 0.15, ease: EASE_DRAWER } });
  });

  useLayoutEffect(() => {
    if (!open) return;
    section.current?.focus({ preventScroll: true });
    animateOpen();
    return () => controls.stop();
  }, [open, controls]);

  return (
    <motion.section ref={section} id={regionId} aria-labelledby={titleId} data-set-pane-drawer={id} tabIndex={-1} hidden={!open}
      className={cn("pointer-events-auto absolute flex flex-col cm-dense glass-strong outline-none",
        mode === "column" ? "inset-y-0 left-0 border-r border-cm-border" : "inset-0")}
      style={{ width: mode === "column" ? width : undefined }} animate={controls}
      onKeyDown={event => {
        // A nested dialog's portal can bubble here without its target being inside the region.
        if (!open || event.key !== "Escape" || event.defaultPrevented || !event.currentTarget.contains(event.target as Node)) return;
        if (clearSearchOnEscape(event)) return;
        event.preventDefault();
        onClose();
      }}>
      <header className="flex shrink-0 items-center gap-2 border-b border-cm-border px-4 py-2">
        <Icon className="size-4 shrink-0 text-cm-cyan" aria-hidden="true" />
        <h2 id={titleId} className="min-w-0 flex-1 truncate text-sm font-semibold text-cm-text">{title}</h2>
        <Tip text="Κλείσιμο (Esc)">
          <Button type="button" variant="ghost" size="icon-sm" data-local-space aria-label={`Κλείσιμο: ${title}`}
            onClick={onClose} className="text-cm-muted hover:text-cm-text">
            <X aria-hidden="true" />
          </Button>
        </Tip>
      </header>
      <div className="flex min-h-0 flex-1 flex-col">{children}</div>
    </motion.section>
  );
}
