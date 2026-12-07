import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useLocation, useNavigationType } from "react-router-dom";
import { useReducedMotionConfig } from "motion/react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { Dialog, DialogContent } from "./ui/dialog";
import { guideLink, type Block, type Inline } from "../lib/guideMarkdown";
import { FIRST_STEPS, GLOSSARY_SCHEME, onFirstStepsRequest, REPOSITORY_BLOB, type FirstStepsGuide } from "../lib/firstSteps";
import { glossaryHref } from "../lib/glossary";
import { noteWindowOpen } from "../lib/openWindows";
import { ArrowUpRight, Signpost } from "../lib/icons";

const LINK = "rounded-sm text-cm-cyan underline decoration-cm-cyan/40 underline-offset-2 transition-colors duration-150 hover:decoration-cm-cyan focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cm-cyan";

/** A link of the guide: «Λεξικό όρων» inside the app (the window closes behind it), a section of the guide in this
 *  window, anything else outside the app (the desktop shell opens it in the browser, main.tsx). */
function GuideLinkView({ href, children, onSection }: { href: string; children: ReactNode; onSection: (id: string) => void }) {
  if (href.startsWith(GLOSSARY_SCHEME)) {
    const id = href.slice(GLOSSARY_SCHEME.length);
    return <Link to={id ? glossaryHref(id) : "/glossary"} className={LINK}>{children}</Link>;
  }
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
        return (
          <h3 key={i} data-guide-section={block.id} className="scroll-mt-4 pt-3 text-base font-semibold text-cm-text first:pt-0">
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
export function FirstStepsBody({ guide }: { guide: FirstStepsGuide }) {
  const scroller = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotionConfig();
  const showSection = (id: string) => {
    const heading = [...(scroller.current?.querySelectorAll<HTMLElement>("[data-guide-section]") ?? [])].find(el => el.dataset.guideSection === id);
    heading?.scrollIntoView({ block: "start", behavior: reduced ? "auto" : "smooth" });
  };

  return (
    <>
      <header className="flex shrink-0 items-center gap-3 border-b border-cm-border px-6 pt-5 pb-4 pr-14">
        <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-lg bg-cm-cyan/10 text-cm-cyan ring-1 ring-inset ring-cm-cyan/20">
          <Signpost className="size-5" />
        </span>
        <DialogPrimitive.Title className="title-display min-w-0 pt-0.5 text-xl leading-7 text-balance text-cm-text">{guide.title}</DialogPrimitive.Title>
      </header>
      <div className="flex min-h-0 flex-1">
        <nav aria-label="Ενότητες" className="hidden w-52 shrink-0 overflow-y-auto border-r border-cm-border px-3 py-4 sm:block">
          <ol className="space-y-0.5">
            {guide.sections.map(section => (
              <li key={section.id}>
                <button
                  type="button"
                  onClick={() => showSection(section.id)}
                  className="w-full rounded-md px-2 py-1.5 text-left text-ui leading-snug text-cm-muted transition-colors duration-150 hover:bg-cm-contrast/6 hover:text-cm-text focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-cm-cyan"
                >
                  {section.text}
                </button>
              </li>
            ))}
          </ol>
        </nav>
        <div
          ref={scroller}
          data-guide-body
          tabIndex={0}
          role="region"
          aria-label={guide.title}
          className="scroll-fade-y min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-6 py-5 text-sm leading-relaxed text-pretty text-cm-muted outline-none"
        >
          <Blocks blocks={guide.blocks} onSection={showSection} />
        </div>
      </div>
    </>
  );
}

/**
 * «Πρώτα βήματα»: the guide of docs/FIRST_STEPS.md in a window over whatever page is showing. Mounted once in AppShell
 * beside the About window and opened only through `openFirstSteps` (the command palette, Settings › «Σύστημα», the
 * first-run step and the macOS menu «Βοήθεια»), so opening and closing it navigates nowhere. Following a link into the
 * app («Λεξικό όρων») takes the user there and the window closes behind them. Radix mounts the body only while it is open.
 */
export default function FirstStepsDialog() {
  const [open, setOpen] = useState(false);
  useEffect(() => { noteWindowOpen("guide", open); return () => noteWindowOpen("guide", false); }, [open]);
  useEffect(() => onFirstStepsRequest(() => setOpen(true)), []);
  const contentRef = useRef<HTMLDivElement>(null);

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
        onOpenAutoFocus={event => { event.preventDefault(); contentRef.current?.querySelector<HTMLElement>("[data-guide-body]")?.focus(); }}
        onInteractOutside={event => {
          // A toast over the window is closed or acted on, never a click outside (as in the Settings window).
          const at = event.target;
          if (at instanceof Element && at.closest("[data-sonner-toaster]")) event.preventDefault();
        }}
        className="flex h-[min(85dvh,820px)] flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl"
      >
        <FirstStepsBody guide={FIRST_STEPS} />
      </DialogContent>
    </Dialog>
  );
}
