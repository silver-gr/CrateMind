import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useLocation, useNavigationType } from "react-router-dom";
import { Dialog as DialogPrimitive } from "radix-ui";
import { Dialog, DialogContent } from "./ui/dialog";
import { guideLink, type Block, type Inline } from "../lib/guideMarkdown";
import { GLOSSARY_SCHEME, GUIDE_FILES, GUIDES, onFirstStepsRequest, openFirstSteps, openTransitionsGuide, REPOSITORY_BLOB, type FirstStepsGuide, type GuideId } from "../lib/firstSteps";
import { glossaryHref } from "../lib/glossary";
import { openGlossaryFromLink } from "./GlossaryLink";
import { ReadingContents } from "./ReadingContents";
import { useReadingContents } from "../lib/useReadingContents";
import { noteWindowOpen } from "../lib/openWindows";
import { ArrowUpRight, Repeat, Signpost, type AppIcon } from "../lib/icons";

const GUIDE_ICONS: Record<GuideId, AppIcon> = { "first-steps": Signpost, transitions: Repeat };
const OPEN_GUIDE: Record<GuideId, () => void> = { "first-steps": openFirstSteps, transitions: openTransitionsGuide };

const LINK = "rounded-sm text-cm-cyan underline decoration-cm-cyan/40 underline-offset-2 transition-colors duration-150 hover:decoration-cm-cyan focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cm-cyan";

const focusText = (box: HTMLElement | null) => { box?.querySelector<HTMLElement>("[data-guide-body]")?.focus({ preventScroll: true }); };

/** A link of the guide: «Λεξικό όρων» over the guide, a section of the guide or the other guide in this
 *  window, anything else outside the app (the desktop shell opens it in the browser, main.tsx). */
function GuideLinkView({ href, children, onSection }: { href: string; children: ReactNode; onSection: (id: string) => void }) {
  if (href.startsWith(GLOSSARY_SCHEME)) {
    const id = href.slice(GLOSSARY_SCHEME.length) || undefined;
    return (
      <Link to={glossaryHref(id)} className={LINK} onClick={event => openGlossaryFromLink(event, id)}>
        {children}
      </Link>
    );
  }
  const other = GUIDE_FILES[href];
  if (other) return <button type="button" className={LINK} onClick={OPEN_GUIDE[other]}>{children}</button>;
  const target = guideLink(href, REPOSITORY_BLOB);
  if (target.kind === "anchor") {
    return <button type="button" className={LINK} onClick={() => onSection(target.id)}>{children}</button>;
  }
  return (
    <a href={target.href} target="_blank" rel="noopener noreferrer" className={LINK}>
      {children}
      <ArrowUpRight aria-hidden="true" className="ml-0.5 inline size-3.5 align-[-2px] opacity-60" />
    </a>
  );
}

function Inlines({ parts, onSection }: { parts: readonly Inline[]; onSection: (id: string) => void }) {
  return parts.map((part, i) => {
    switch (part.kind) {
      case "text": return <Fragment key={i}>{part.text}</Fragment>;
      case "strong": return <strong key={i} className="font-semibold text-cm-text"><Inlines parts={part.children} onSection={onSection} /></strong>;
      case "code": return <code key={i} className="rounded bg-cm-contrast/5 px-1 font-mono text-xs text-cm-text">{part.text}</code>;
      case "link": return <GuideLinkView key={i} href={part.href} onSection={onSection}><Inlines parts={part.children} onSection={onSection} /></GuideLinkView>;
    }
  });
}

function Blocks({ blocks, onSection }: { blocks: readonly Block[]; onSection: (id: string) => void }) {
  return blocks.map((block, i) => {
    switch (block.kind) {
      case "heading":
        // Only the sections of the contents list are marked: the list follows the marked ones.
        if (block.level > 2) return <h4 key={i} className="pt-1.5 text-sm font-semibold text-cm-text">{block.text}</h4>;
        return (
          <h3 key={i} data-reading-section={block.id} className="pt-3 text-base font-semibold text-cm-text first:pt-0">
            {block.text}
          </h3>
        );
      case "paragraph":
        return <p key={i}><Inlines parts={block.inlines} onSection={onSection} /></p>;
      case "list": {
        const List = block.ordered ? "ol" : "ul";
        return (
          <List key={i} className={`space-y-1.5 pl-5 marker:text-cm-faint ${block.ordered ? "list-decimal" : "list-disc"}`}>
            {block.items.map((item, j) => <li key={j} className="space-y-1.5 pl-1"><Blocks blocks={item} onSection={onSection} /></li>)}
          </List>
        );
      }
      case "table":
        return (
          <div key={i} className="overflow-x-auto rounded-lg border border-cm-border">
            <table className="w-full text-left">
              <thead>
                <tr className="border-b border-cm-border">
                  {block.head.map((cell, j) => <th key={j} scope="col" className="micro-caption px-3 py-2 text-cm-faint"><Inlines parts={cell} onSection={onSection} /></th>)}
                </tr>
              </thead>
              <tbody className="divide-y divide-cm-border">
                {block.rows.map((row, j) => (
                  <tr key={j}>
                    {row.map((cell, k) => <td key={k} className={`px-3 py-1.5 align-top ${k === 0 ? "whitespace-nowrap font-medium text-cm-text" : ""}`}><Inlines parts={cell} onSection={onSection} /></td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
    }
  });
}

/** The window's body: a fixed head, the sections on the left from `sm` up, and the guide's text, which scrolls. */
export function FirstStepsBody({ guide, icon: Icon = Signpost }: { guide: FirstStepsGuide; icon?: AppIcon }) {
  const { scroller, current, showSection } = useReadingContents(guide.sections.map(section => section.id));

  return (
    <>
      <header className="flex shrink-0 items-center gap-3 border-b border-cm-border px-6 pt-5 pb-4 pr-14">
        <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-lg bg-cm-cyan/10 text-cm-cyan ring-1 ring-inset ring-cm-cyan/20">
          <Icon className="size-5" />
        </span>
        <DialogPrimitive.Title className="title-display min-w-0 pt-0.5 text-xl leading-7 text-balance text-cm-text">{guide.title}</DialogPrimitive.Title>
      </header>
      <div className="flex min-h-0 flex-1">
        <ReadingContents label="Ενότητες" items={guide.sections.map(({ id, text }) => ({ id, label: text }))} current={current} onSelect={showSection} />
        <div
          ref={scroller}
          data-guide-body
          tabIndex={0}
          role="region"
          aria-label={guide.title}
          // Lines of 23 px: at 22.75 px (`leading-relaxed`) every paragraph, table row and heading under one stood on a fraction.
          className="scroll-fade-y relative min-h-0 min-w-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-6 py-5 text-sm leading-[23px] text-pretty text-cm-muted outline-none"
        >
          <Blocks blocks={guide.blocks} onSection={showSection} />
        </div>
      </div>
    </>
  );
}

/**
 * The guides of docs/ in a window over whatever page is showing: «Πρώτα βήματα» and «Automix και μεταβάσεις». Mounted once
 * in AppShell beside the About window and opened only through `openFirstSteps` (the command palette, the help menu, Settings ›
 * «Γενικά», the first-run step and the macOS menu «Βοήθεια») and `openTransitionsGuide` (the first three, and a link in
 * «Πρώτα βήματα»), so opening and closing it navigates nowhere. The glossary opens over the guide.
 * Radix mounts the guide body while it is open.
 */
export default function FirstStepsDialog() {
  const [open, setOpen] = useState(false);
  const [guide, setGuide] = useState<GuideId>("first-steps");
  useEffect(() => { noteWindowOpen("guide", open); return () => noteWindowOpen("guide", false); }, [open]);
  useEffect(() => onFirstStepsRequest(asked => { setGuide(asked); setOpen(true); }), []);
  const contentRef = useRef<HTMLDivElement>(null);
  // The link that changed the guide is gone with the old text, so the new text takes the focus, as on opening.
  useEffect(() => focusText(contentRef.current), [guide]);

  const location = useLocation();
  const navigationType = useNavigationType();
  const seenKey = useRef(location.key);
  useEffect(() => {
    if (seenKey.current === location.key) return;
    seenKey.current = location.key;
    if (navigationType !== "REPLACE") setOpen(false);
  }, [location.key, navigationType]);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        ref={contentRef}
        aria-describedby={undefined}
        // The text takes the focus, so the arrows and Page keys scroll it at once; no control shows a ring.
        onOpenAutoFocus={event => { event.preventDefault(); focusText(contentRef.current); }}
        onInteractOutside={event => {
          // A toast over the window is closed or acted on, never a click outside (as in the Settings window).
          const at = event.target;
          if (at instanceof Element && at.closest("[data-sonner-toaster]")) event.preventDefault();
        }}
        // A whole height: 85% of an odd window height is a fraction (765.85 px at 901).
        className="flex h-[round(down,min(85dvh,820px),1px)] flex-col gap-0 overflow-clip p-0 sm:max-w-3xl"
      >
        <FirstStepsBody key={guide} guide={GUIDES[guide]} icon={GUIDE_ICONS[guide]} />
      </DialogContent>
    </Dialog>
  );
}
