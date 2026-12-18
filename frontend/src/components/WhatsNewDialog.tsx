import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigationType } from "react-router-dom";
import { Dialog as DialogPrimitive } from "radix-ui";
import { Dialog, DialogContent } from "./ui/dialog";
import { Button } from "./ui/button";
import { ReadingContents } from "./ReadingContents";
import { useReadingContents } from "../lib/useReadingContents";
import { SettingToggle } from "./settings/SettingRow";
import { isDesktopRuntime } from "../lib/desktopRuntime";
import { noteWindowOpen } from "../lib/openWindows";
import { usePref } from "../lib/prefs";
import {
  HINTS_HELP,
  HINTS_LABEL,
  TOUR_GROUPS,
  TOUR_ID,
  whatsNewTitle,
  listTips,
  onWhatsNewRequest,
  startTourWalk,
  updateTourState,
  useTourState,
  type TourTip,
} from "../lib/tour";
import { tipsOf } from "../lib/tourTips";
import { Check, Lightbulb } from "../lib/icons";

export interface WhatsNewBodyProps {
  /** The window's title: «Τι νέο στην …» of the tour it lists. */
  title: string;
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
export function WhatsNewBody({ title, tips, groups, seen, hints, onHints, onShow, hintsDisabled = false }: WhatsNewBodyProps) {
  const shown = groups
    .map(group => ({ ...group, tips: tips.filter(tip => tip.group === group.id) }))
    .filter(group => group.tips.length > 0);
  const seenCount = tips.filter(tip => seen.includes(tip.id)).length;
  const { scroller, current, showSection } = useReadingContents(shown.map(group => group.id));

  return (
    <>
      <header className="flex shrink-0 items-center gap-3 border-b border-cm-border px-6 pt-5 pb-4 pr-14">
        <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-lg bg-cm-cyan/10 text-cm-cyan ring-1 ring-inset ring-cm-cyan/20">
          <Lightbulb className="size-5" />
        </span>
        <div className="min-w-0 pt-0.5">
          <DialogPrimitive.Title className="title-display text-xl leading-7 text-balance text-cm-text">{title}</DialogPrimitive.Title>
          <p data-whats-new-count className="text-xs text-cm-muted">{seenCount} από {tips.length} · Με τη σειρά, όποτε θες.</p>
        </div>
      </header>
      <div className="flex min-h-0 flex-1">
        <ReadingContents label="Ενότητες" items={shown} current={current} onSelect={showSection} />
        <div
          ref={scroller}
          data-whats-new-body
          tabIndex={0}
          role="region"
          aria-label={title}
          className="scroll-fade-y relative min-h-0 min-w-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-6 py-5 outline-none"
        >
          {shown.map(group => (
            <section key={group.id} className="space-y-2">
              <h3 data-reading-section={group.id} className="micro-label text-cm-muted">{group.label}</h3>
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
 * «Τι νέο»: one tour's tips (lib/tourTips.ts tipsOf) as steps in groups, each with «Δείξε μου», which closes the window and
 * starts the walk at that step (components/TourCoach.tsx). Mounted once in AppShell and opened only through
 * `openWhatsNew` (the command palette, the top bar's «Βοήθεια και Ρυθμίσεις», the entry card, a release in «Ιστορικό
 * εκδόσεων», which names its own tour; the others open the tour in progress), so opening and closing it
 * navigates nowhere; a link into the app closes it. It writes only `hints`, through updateTourState.
 */
export default function WhatsNewDialog() {
  const [open, setOpen] = useState(false);
  /** The tour the window lists: the asked one, else the tour in progress. */
  const [asked, setAsked] = useState<string | null>(null);
  useEffect(() => { noteWindowOpen("whatsnew", open); return () => noteWindowOpen("whatsnew", false); }, [open]);
  useEffect(() => onWhatsNewRequest(tour => { setAsked(tour); setOpen(true); }), []);
  const contentRef = useRef<HTMLDivElement>(null);
  const [profile] = usePref("libraryProfile");
  const state = useTourState();
  const shownTour = asked ?? state?.tour ?? TOUR_ID;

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
        onOpenAutoFocus={event => { event.preventDefault(); contentRef.current?.querySelector<HTMLElement>("[data-whats-new-body]")?.focus({ preventScroll: true }); }}
        onInteractOutside={event => {
          // A toast over the window is closed or acted on, never a click outside (as in the Settings window).
          const at = event.target;
          if (at instanceof Element && at.closest("[data-sonner-toaster]")) event.preventDefault();
        }}
        className="flex h-[min(85dvh,820px)] flex-col gap-0 overflow-clip p-0 sm:max-w-3xl"
      >
        <WhatsNewBody
          title={whatsNewTitle(shownTour)}
          tips={listTips(tipsOf(shownTour), profile, isDesktopRuntime())}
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
