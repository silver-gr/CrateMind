import { Fragment, useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { hasOpenSurface, isTypingTarget, prepShortcutSurface } from "../lib/keyboardGuard";
import { useShownSplitPart } from "../lib/librarySplit";
import { anyWindowOpen, noteWindowOpen, useWindowOpen } from "../lib/openWindows";
import { usePagePanels } from "../lib/pagePanels";
import { usePlayer, useTwoDeck } from "../lib/player";
import { usePref } from "../lib/prefs";
import { PREP_PATH } from "../lib/prepQueue";
import { isMacPlatform } from "../lib/settingsWindow";
import { shortcutSections, type ShortcutsSection } from "../lib/shortcuts";
import { onShortcutsRequest } from "../lib/shortcutsWindow";
import { optionKeyName } from "../lib/tagKeys";
import { visualsOpen } from "../lib/visuals";
import { Button } from "./ui/button";
import { Dialog, DialogClose, DialogContent, DialogHeader, DialogTitle } from "./ui/dialog";
import { Kbd } from "./ui/KeyboardHint";

function typingInField(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (
    target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable
  );
}

function anotherSurfaceIsOpen(): boolean {
  return anyWindowOpen() || hasOpenSurface() || visualsOpen()
    || document.querySelector('[role="dialog"]:not([data-state], [inert])') !== null;
}

export function ShortcutsDialogContent({ sections }: { sections: ShortcutsSection[] }) {
  return (
    <>
      <DialogHeader className="shrink-0 px-5 pt-5 pb-3 text-left sm:px-7">
        <DialogTitle>Συντομεύσεις πληκτρολογίου</DialogTitle>
      </DialogHeader>
      <div className="min-h-0 overflow-y-auto overscroll-contain px-5 sm:px-7">
        {sections.map(({ title, groups }) => (
          <section key={title} aria-label={title} className="py-3">
            <h2 className="mb-1.5 text-sm font-semibold text-cm-text">{title}</h2>
            {groups.length > 0 && (
              <div className="gap-x-8 md:columns-2">
                {groups.map(({ section, rows }) => (
                  <div key={section} className="break-inside-avoid pt-2 pb-3 last:pb-0">
                    <h3 className="mb-1 text-xs font-medium text-cm-muted">{section}</h3>
                    <dl>
                      {rows.map(({ label, keys, alternatives }) => (
                        <div key={label} className="flex min-h-9 items-center justify-between gap-3 py-1 text-ui">
                          <dt className="text-pretty text-cm-text">{label[0].toUpperCase() + label.slice(1)}</dt>
                          <dd className="flex shrink-0 items-center gap-1">
                            {keys.map((key, index) => (
                              <Fragment key={key}>
                                {alternatives && index > 0 && <span className="text-2xs text-cm-muted">/</span>}
                                <Kbd className="dark:bg-black/25">{key}</Kbd>
                              </Fragment>
                            ))}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                ))}
              </div>
            )}
          </section>
        ))}
      </div>
      <div className="flex shrink-0 justify-end px-5 pt-2 pb-4 sm:px-7">
        <DialogClose asChild><Button variant="ghost" size="sm">Κλείσιμο</Button></DialogClose>
      </div>
    </>
  );
}

/** App-wide keyboard reference, toggled with ? outside text fields. */
export default function ShortcutsDialog() {
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  const { pathname, search } = useLocation();
  const prepOpen = useWindowOpen("prep");
  const [profile] = usePref("libraryProfile");
  const [facetPanel] = usePref("libraryFacetPanel");
  const panels = usePagePanels();
  const shownSplit = useShownSplitPart();
  const { slots } = usePlayer();
  const twoDeck = useTwoDeck();
  const hasDeckTrack = !!(slots.A.track || (twoDeck && slots.B.track));

  useEffect(() => { noteWindowOpen("shortcuts", open); return () => noteWindowOpen("shortcuts", false); }, [open]);

  useEffect(() => {
    let frame = 0;
    function show(fromPrep = false) {
      if (open || (!fromPrep && anotherSurfaceIsOpen())) return false;
      const active = document.activeElement;
      opener.current = active instanceof HTMLElement ? active : null;
      setOpen(true);
      return true;
    }
    function onKey(event: KeyboardEvent) {
      if (event.key !== "?" || event.defaultPrevented || event.repeat || event.ctrlKey || event.metaKey || event.altKey
        || event.isComposing || event.keyCode === 229 || typingInField(event.target)) return;
      if (open) {
        event.preventDefault();
        setOpen(false);
      } else {
        const prep = prepShortcutSurface(event.target);
        if (show(prep !== null && !isTypingTarget(event.target, prep))) event.preventDefault();
      }
    }
    const unsubscribe = onShortcutsRequest(() => {
      // A command palette selection can hand off to this dialog after its own close has reached the DOM.
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => show());
    });
    window.addEventListener("keydown", onKey);
    return () => {
      unsubscribe();
      window.cancelAnimationFrame(frame);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {open && (
        <DialogContent data-instant aria-describedby={undefined} showCloseButton={false}
          className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl lg:max-w-4xl"
          onCloseAutoFocus={event => {
            event.preventDefault();
            opener.current?.focus({ preventScroll: true });
            opener.current = null;
          }}
          onInteractOutside={event => {
            if (event.target instanceof Element && event.target.closest("[data-sonner-toaster]")) event.preventDefault();
          }}>
          <ShortcutsDialogContent sections={shortcutSections({
            pathname: prepOpen ? PREP_PATH : pathname, search, profile, shownSplit, hasDeckTrack,
            panels: prepOpen ? { left: null, right: null, split: null } : panels,
            cratesShown: facetPanel.open && facetPanel.tab === "crates",
            mac: isMacPlatform(), option: optionKeyName(),
          })} />
        </DialogContent>
      )}
    </Dialog>
  );
}
