import { useEffect, useRef, useState } from "react";
import { cn } from "../lib/cn";
import { useLocation, useNavigationType } from "react-router-dom";
import { useReducedMotionConfig } from "motion/react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { Dialog, DialogContent } from "./ui/dialog";
import { Button } from "./ui/button";
import { SettingToggle } from "./settings/SettingRow";
import { isDesktopRuntime } from "../lib/desktopRuntime";
import { noteWindowOpen } from "../lib/openWindows";
import { usePref } from "../lib/prefs";
import {
  HINTS_HELP,
  HINTS_LABEL,
  TOUR_GROUPS,
  WHATS_NEW_TITLE,
  listTips,
  onWhatsNewRequest,
  startTourWalk,
  updateTourState,
  useTourState,
  type TourTip,
} from "../lib/tour";
import { TOUR_TIPS } from "../lib/tourTips";
import { Check, Lightbulb } from "../lib/icons";

export interface WhatsNewBodyProps {
  tips: readonly TourTip[];
  groups: typeof TOUR_GROUPS;
  seen: readonly string[];
  hints: boolean;
  onHints(next: boolean): void;
  onShow(id: string): void;
  /** No tour state yet (a new install before the profile question): the switch and every «Δείξε μου» are off. */
  hintsDisabled?: boolean;
}

/** The window's body: a fixed head with the count, the groups on the left from `sm` up, the tips in one scrolling
 *  region (a row per tip, «Δείξε μου» only where the tip has a place to show), and the switch in a fixed foot. */
export function WhatsNewBody({ tips, groups, seen, hints, onHints, onShow, hintsDisabled = false }: WhatsNewBodyProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotionConfig();
  const shown = groups
    .map(group => ({ ...group, tips: tips.filter(tip => tip.group === group.id) }))
    .filter(group => group.tips.length > 0);
  const seenCount = tips.filter(tip => seen.includes(tip.id)).length;
  // The list on the left follows the reading (the owner, 2026-12-10): the group whose part of the list crosses a line a
  // third down the scroller is lit, and the last one once the list is scrolled to its end. A group picked on the left
  // stays lit while its own scroll runs (`held`), so the light does not sweep through the groups it passes.
  const [current, setCurrent] = useState<string | null>(null);
  const held = useRef<{ id: string; timer: number } | null>(null);
  const firstGroup = shown[0]?.id ?? null;
  useEffect(() => {
    const box = scroller.current;
    if (!box) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      if (held.current) return;
      const heads = [...box.querySelectorAll<HTMLElement>("[data-tour-group]")];
      if (heads.length === 0) return;
      const rect = box.getBoundingClientRect();
      const atEnd = box.scrollTop + box.clientHeight >= box.scrollHeight - 2;
      const line = rect.top + box.clientHeight / 3;
      const passed = heads.filter(head => head.getBoundingClientRect().top <= line);
      const head = atEnd && box.scrollTop > 0 ? heads[heads.length - 1] : passed[passed.length - 1] ?? heads[0];
      setCurrent(head.dataset.tourGroup ?? null);
    };
    const onScroll = () => {
      const hold = held.current;
      if (hold) {
        window.clearTimeout(hold.timer);
        hold.timer = window.setTimeout(() => { held.current = null; }, 150);
        return;
      }
      if (!frame) frame = requestAnimationFrame(measure);
    };
    measure();
    box.addEventListener("scroll", onScroll, { passive: true });
    const resize = new ResizeObserver(() => { if (!frame) frame = requestAnimationFrame(measure); });
    resize.observe(box);
    return () => {
      box.removeEventListener("scroll", onScroll);
      resize.disconnect();
      if (frame) cancelAnimationFrame(frame);
      if (held.current) window.clearTimeout(held.current.timer);
      held.current = null;
    };
  }, [firstGroup, tips.length]);
  const showGroup = (id: string) => {
    const head = [...(scroller.current?.querySelectorAll<HTMLElement>("[data-tour-group]") ?? [])].find(el => el.dataset.tourGroup === id);
    if (held.current) window.clearTimeout(held.current.timer);
    // Held until the scroll it starts has been still for 150 ms; a group already in place starts no scroll, so a timer
    // lets go of it too.
    held.current = { id, timer: window.setTimeout(() => { held.current = null; }, 600) };
    setCurrent(id);
    head?.scrollIntoView({ block: "start", behavior: reduced ? "auto" : "smooth" });
  };
  const lit = current ?? firstGroup;

  return (
    <>
      <header className="flex shrink-0 items-center gap-3 border-b border-cm-border px-6 pt-5 pb-4 pr-14">
        <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-lg bg-cm-cyan/10 text-cm-cyan ring-1 ring-inset ring-cm-cyan/20">
          <Lightbulb className="size-5" />
        </span>
        <div className="min-w-0 pt-0.5">
          <DialogPrimitive.Title className="title-display text-xl leading-7 text-balance text-cm-text">{WHATS_NEW_TITLE}</DialogPrimitive.Title>
          <p data-whats-new-count className="text-xs text-cm-muted">{seenCount} από {tips.length} · Με τη σειρά, όποτε θες.</p>
        </div>
      </header>
      <div className="flex min-h-0 flex-1">
        <nav aria-label="Ενότητες" className="hidden w-52 shrink-0 overflow-y-auto border-r border-cm-border px-3 py-4 sm:block">
          <ol className="space-y-0.5">
            {shown.map(group => (
              <li key={group.id}>
                <button
                  type="button"
                  onClick={() => showGroup(group.id)}
                  aria-current={lit === group.id ? "location" : undefined}
                  className={cn(
                    "w-full rounded-md px-2 py-1.5 text-left text-ui leading-snug transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-cm-cyan",
                    lit === group.id ? "row-current font-medium text-cm-text" : "text-cm-muted hover:bg-cm-contrast/6 hover:text-cm-text",
                  )}
                >
                  {group.label}
                </button>
              </li>
            ))}
          </ol>
        </nav>
        <div
          ref={scroller}
          data-whats-new-body
          tabIndex={0}
          role="region"
          aria-label={WHATS_NEW_TITLE}
          className="scroll-fade-y min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-6 py-5 outline-none"
        >
          {shown.map(group => (
            <section key={group.id} className="space-y-2">
              <h3 data-tour-group={group.id} className="micro-label scroll-mt-4 text-cm-muted">{group.label}</h3>
              <ul className="divide-y divide-cm-border rounded-lg border border-cm-border">
                {group.tips.map(tip => {
                  const wasSeen = seen.includes(tip.id);
                  return (
                    <li key={tip.id} data-tour-tip={tip.id} className="flex items-start gap-3 px-3 py-2.5">
                      <span aria-hidden="true" className="mt-0.5 grid size-4 shrink-0 place-items-center">
                        {wasSeen
                          ? <Check className="size-4 text-cm-cyan" />
                          : <span className="size-1.5 rounded-full bg-cm-faint" />}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-ui leading-5 font-semibold text-cm-text">
                          {tip.title}
                          {wasSeen && <span className="sr-only"> (το είδες)</span>}
                        </p>
                        <p className="text-xs leading-relaxed text-pretty text-cm-muted">{tip.body}</p>
                      </div>
                      {tip.show && (
                        <Button
                          size="xs"
                          variant="outline"
                          className="shrink-0 self-end"
                          disabled={hintsDisabled}
                          aria-label={`Δείξε μου: ${tip.title}`}
                          onClick={() => onShow(tip.id)}
                        >
                          Δείξε μου
                        </Button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      </div>
      <footer className="shrink-0 border-t border-cm-border px-6 py-3">
        <SettingToggle
          className="px-0 py-0"
          label={HINTS_LABEL}
          help={HINTS_HELP}
          checked={hints}
          onCheckedChange={onHints}
          disabled={hintsDisabled}
          centered
        />
      </footer>
    </>
  );
}

/**
 * «Τι νέο στην 1.0»: the tips of lib/tourTips.ts as steps in groups, each with «Δείξε μου», which closes the window and
 * starts the walk at that step (components/TourCoach.tsx). Mounted once in AppShell and opened only through
 * `openWhatsNew` (the command palette, Settings › «Σύστημα» › «Σχετικά», the entry card), so opening and closing it
 * navigates nowhere; a link into the app closes it. It writes only `hints`, through updateTourState.
 */
export default function WhatsNewDialog() {
  const [open, setOpen] = useState(false);
  useEffect(() => { noteWindowOpen("whatsnew", open); return () => noteWindowOpen("whatsnew", false); }, [open]);
  useEffect(() => onWhatsNewRequest(() => setOpen(true)), []);
  const contentRef = useRef<HTMLDivElement>(null);
  const [profile] = usePref("libraryProfile");
  const state = useTourState();

  const location = useLocation();
  const navigationType = useNavigationType();
  const seenKey = useRef(location.key);
  useEffect(() => {
    if (seenKey.current === location.key) return;
    seenKey.current = location.key;
    if (navigationType !== "REPLACE") setOpen(false);
  }, [location.key, navigationType]);

  const show = (id: string) => {
    setOpen(false);
    startTourWalk(id);
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        ref={contentRef}
        aria-describedby={undefined}
        // The list takes the focus, so the arrows and Page keys scroll it at once; no control shows a ring.
        onOpenAutoFocus={event => { event.preventDefault(); contentRef.current?.querySelector<HTMLElement>("[data-whats-new-body]")?.focus(); }}
        onInteractOutside={event => {
          // A toast over the window is closed or acted on, never a click outside (as in the Settings window).
          const at = event.target;
          if (at instanceof Element && at.closest("[data-sonner-toaster]")) event.preventDefault();
        }}
        className="flex h-[min(85dvh,820px)] flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl"
      >
        <WhatsNewBody
          tips={listTips(TOUR_TIPS, profile, isDesktopRuntime())}
          groups={TOUR_GROUPS}
          seen={state?.seen ?? []}
          hints={state?.hints ?? false}
          hintsDisabled={state === null}
          onHints={next => updateTourState(s => ({ ...s, hints: next }))}
          onShow={show}
        />
      </DialogContent>
    </Dialog>
  );
}
