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
import { cn } from "../lib/cn";
import { Crosshair, Disc3, Globe, Keyboard, type AppIcon } from "../lib/icons";
import { Dialog, DialogContent, DialogTitle } from "./ui/dialog";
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

/** Each section's mark and the line beside its name (the owner, 2026-12-12: "better layout / design"). */
const SECTION_LOOK: Record<ShortcutsSection["kind"], { icon: AppIcon; note: string | null }> = {
  here: { icon: Crosshair, note: null },
  everywhere: { icon: Globe, note: "σε κάθε οθόνη" },
  decks: { icon: Disc3, note: "όσο ένα deck έχει track" },
};

/** A row's words: the name, then what follows a colon in a fainter ink, and a closing parenthesis as a note under it. */
export function labelParts(label: string): { head: string; detail: string | null; note: string | null } {
  let text = label[0].toUpperCase() + label.slice(1);
  let note: string | null = null;
  const aside = /^(.*\S)\s+\(([^()]+)\)$/.exec(text);
  if (aside) [, text, note] = aside;
  const colon = text.indexOf(": ");
  return colon > 0 ? { head: text.slice(0, colon), detail: text.slice(colon + 2), note } : { head: text, detail: null, note };
}

/** Groups flow in columns as wide as the window allows; a section of one or two groups takes no more columns than it has. */
const flow = (groups: number, wide: boolean) =>
  groups >= 3 && wide ? "md:columns-2 lg:columns-3" : groups >= 2 ? "md:columns-2" : "";

function Section({ section, wide, single }: { section: ShortcutsSection; wide: boolean; single?: boolean }) {
  const { title, kind, place, groups } = section;
  const look = SECTION_LOOK[kind];
  const Icon = look.icon;
  const name = kind === "here" ? "Εδώ" : title;
  return (
    <section aria-label={title} className="min-w-0">
      <header className="mb-3 flex min-w-0 items-center gap-2.5">
        <span aria-hidden="true" className={cn("grid size-7 shrink-0 place-items-center rounded-md ring-1 ring-inset",
          kind === "here" ? "bg-cm-cyan/10 text-cm-cyan ring-cm-cyan/25" : "bg-cm-contrast/5 text-cm-muted ring-cm-border")}>
          <Icon className="size-4" />
        </span>
        <h2 className="shrink-0 text-sm font-semibold text-cm-text">{name}</h2>
        {place && <span className="min-w-0 truncate rounded-full border border-cm-cyan/30 bg-cm-cyan/10 px-2 py-0.5 text-xs text-cm-cyan">{place}</span>}
        {look.note && <span className="min-w-0 truncate text-xs text-cm-faint">{look.note}</span>}
      </header>
      {groups.length === 0 ? (
        <p className="rounded-lg border border-dashed border-cm-border px-3 py-2.5 text-ui text-cm-muted">Αυτή η οθόνη δεν έχει δικά της πλήκτρα.</p>
      ) : (
        <div className={cn("gap-x-5", single ? flow(groups.length, wide) : flow(groups.length, wide) && "md:columns-2 lg:columns-1")}>
          {groups.map(({ section: group, rows }) => (
            <div key={group} className="mb-4 break-inside-avoid last:mb-0">
              <h3 className="micro-label mb-1.5 px-0.5 text-cm-muted">{group}</h3>
              <dl className="divide-y divide-cm-border overflow-hidden rounded-lg border border-cm-border bg-cm-bg-2/50">
                {rows.map(({ label, keys, alternatives }) => {
                  const { head, detail, note } = labelParts(label);
                  return (
                    <div key={label} className="flex min-h-10 items-center justify-between gap-4 px-3 py-1.5">
                      <dt className="min-w-0 text-ui leading-5 text-pretty">
                        <span className="text-cm-text">{head}</span>
                        {detail && <span className="text-cm-muted">: {detail}</span>}
                        {note && <span className="block text-2xs leading-4 text-cm-faint">{note}</span>}
                      </dt>
                      <dd className="flex shrink-0 items-center gap-1">
                        {keys.map((key, index) => (
                          <Fragment key={key}>
                            {alternatives && index > 0 && <span aria-hidden="true" className="px-0.5 text-2xs text-cm-faint">/</span>}
                            <Kbd className={KEY_CAP}>{key}</Kbd>
                          </Fragment>
                        ))}
                      </dd>
                    </div>
                  );
                })}
              </dl>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

/** The window's caps: larger and brighter than a tooltip's, with a key's lower edge. */
const KEY_CAP = "h-6 min-w-6 border-cm-contrast/20 bg-cm-contrast/8 px-1.5 text-xs text-cm-text shadow-[inset_0_-1.5px_0_var(--color-cm-border-hi)] dark:bg-white/8";

export function ShortcutsDialogContent({ sections }: { sections: ShortcutsSection[] }) {
  const [here, ...rest] = sections;
  return (
    <>
      <header className="flex shrink-0 items-center gap-3 border-b border-cm-border px-6 pt-5 pb-4 pr-14">
        <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-lg bg-cm-cyan/10 text-cm-cyan ring-1 ring-inset ring-cm-cyan/20">
          <Keyboard className="size-5" />
        </span>
        <DialogTitle className="title-display min-w-0 pt-0.5 text-xl leading-7 text-balance text-cm-text">Συντομεύσεις πληκτρολογίου</DialogTitle>
      </header>
      {/* The scroller takes the focus when the window opens, so the arrows and Page keys move the list at once. */}
      <div data-shortcuts-body tabIndex={0} className="scroll-fade-y min-h-0 space-y-6 overflow-y-auto overscroll-contain px-6 py-5 outline-none">
        {here && <Section section={here} wide single />}
        {rest.length > 0 && (
          <div className={cn("grid gap-6 border-t border-cm-border pt-5", rest.length > 1 && "lg:grid-cols-2 lg:gap-x-5")}>
            {rest.map(section => <Section key={section.title} section={section} wide={false} single={rest.length === 1} />)}
          </div>
        )}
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
        <DialogContent data-instant aria-describedby={undefined}
          className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl lg:max-w-5xl"
          onOpenAutoFocus={event => {
            event.preventDefault();
            document.querySelector<HTMLElement>("[data-shortcuts-body]")?.focus({ preventScroll: true });
          }}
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
