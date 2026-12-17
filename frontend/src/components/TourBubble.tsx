/**
 * The bubble of «Τι νέο» (an ambient tip or a step of the walk) and the entry card after the update. Presentational:
 * props only, no stores (components/TourCoach.tsx places and drives them). A note, never a dialog: no Radix part, no
 * open-state attribute, never the focus when it appears, so the decks' keys, J/K and the controller act as before.
 */
import { forwardRef, type CSSProperties, type KeyboardEvent } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { FADE_IN } from "@/lib/fadeIn";
import { X } from "@/lib/icons";
import type { Box } from "@/lib/tourDom";

export interface TourBubbleProps {
  title: string; body: string;
  mode: "ambient" | "walk";
  step?: { index: number; count: number };        // walk: 0-based index
  tour: string;                                     // the tip's tour: an ambient tip's caption «Νέο στην …»
  action?: { label: string; onClick: () => void };
  onOk?: () => void;      // ambient «Εντάξει»
  onMute?: () => void;    // ambient «Όχι άλλες συμβουλές»
  onNext?: () => void;    // walk: «Επόμενο» when not last, «Τέλος» when last
  onClose: () => void;    // the X, and Escape while the focus is inside
  style?: CSSProperties; className?: string;
}

export interface TourCardProps { tour: string; onOpen(): void; onLater(): void; style?: CSSProperties; className?: string }

const ROOT = "cm-tour-pop fixed z-[55] w-80 max-w-[calc(100vw-2rem)] rounded-xl border surface-menu cm-dense p-3 text-cm-text shadow-lg";

/** Room between the control and the ring round it. */
const HOLE_PAD = 5;
const HOLE_RADIUS = 10;

/** The dark layer as one even-odd path: everything (larger than any window; the svg clips it) less the rounded hole. Pure. */
export function dimPath(hole: Box | null): string {
  const all = "M0 0H20000V20000H0Z";
  if (!hole) return all;
  const { left: x, top: y, width: w, height: h } = hole;
  const r = Math.min(HOLE_RADIUS, w / 2, h / 2);
  return `${all}M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}`
    + `h${2 * r - w}a${r} ${r} 0 0 1 ${-r} ${-r}v${2 * r - h}a${r} ${r} 0 0 1 ${r} ${-r}Z`;
}

/** The ring's box: the control with HOLE_PAD round it, on whole pixels. */
export const holeRound = (part: Box): Box => {
  const left = Math.round(part.left) - HOLE_PAD, top = Math.round(part.top) - HOLE_PAD;
  return { left, top, width: Math.round(part.width) + 2 * HOLE_PAD, height: Math.round(part.height) + 2 * HOLE_PAD };
};

/**
 * What draws the eye to a message (the owner, 2026-12-10): the rest of the app under a dark layer, and a ring that pulses
 * three times round the control it points at. It takes no pointer, so the decks and every control work through it, and
 * it stays for as long as its message shows.
 */
export function TourSpotlight({ hole, step }: { hole: Box | null; step?: string | null }) {
  return (
    <div data-tour-spotlight aria-hidden className="pointer-events-none fixed inset-0 z-[54]">
      <svg data-tour-dim className={cn("absolute inset-0 size-full", FADE_IN)}>
        <path d={dimPath(hole)} fillRule="evenodd" className="fill-black/50 light:fill-black/35" />
      </svg>
      {/* Keyed by the message: the next one pulses again, while the layer itself stays and never blinks between steps. */}
      {hole && <span key={step ?? "ring"} data-tour-ring className="cm-tour-ring absolute" style={{ ...hole }} />}
    </div>
  );
}

/** Escape while the focus is inside: close, then let the page's keys work again. Every other key is left alone. */
function escapeCloses(close: () => void) {
  return (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    close();
    (document.activeElement as HTMLElement | null)?.blur?.();
  };
}

function Head({ caption, onClose }: { caption: string; onClose: () => void }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="micro-caption text-cm-faint">{caption}</span>
      <button type="button" aria-label="Κλείσιμο" onClick={onClose}
        className="-mr-1 inline-flex size-6 shrink-0 items-center justify-center rounded-md text-cm-faint outline-none hover:bg-cm-contrast/10 hover:text-cm-text focus-visible:ring-2 focus-visible:ring-ring/50">
        <X className="size-3.5" aria-hidden />
      </button>
    </div>
  );
}

export const TourBubble = forwardRef<HTMLDivElement, TourBubbleProps>(function TourBubble(props, ref) {
  const { title, body, mode, step, tour, action, onOk, onMute, onNext, onClose, style, className } = props;
  const caption = mode === "walk" && step ? `Βήμα ${step.index + 1} από ${step.count}` : `Νέο στην ${tour}`;
  const last = !!step && step.index + 1 >= step.count;
  return (
    <div ref={ref} data-tour-bubble data-mode={mode} role="note" aria-label="Συμβουλή για τα νέα" onKeyDown={escapeCloses(onClose)}
      className={cn(ROOT, FADE_IN, className)} style={{ pointerEvents: "auto", ...style }}>
      <Head caption={caption} onClose={onClose} />
      <p className="text-ui leading-5 font-semibold text-cm-text">{title}</p>
      <p className="mt-1 text-ui leading-relaxed text-pretty text-cm-muted">{body}</p>
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        {action && <Button type="button" size="xs" onClick={action.onClick}>{action.label}</Button>}
        {mode === "ambient" ? (
          <>
            <Button type="button" size="xs" variant="outline" onClick={onOk}>Εντάξει</Button>
            <button type="button" onClick={onMute}
              className="ml-auto text-2xs text-cm-faint hover:text-cm-muted hover:underline">Όχι άλλες συμβουλές</button>
          </>
        ) : (
          <Button type="button" size="xs" variant={action ? "outline" : "default"} onClick={onNext}>{last ? "Τέλος" : "Επόμενο"}</Button>
        )}
      </div>
    </div>
  );
});

/** The entry card after the update: once, docked, non-modal. */
export const TourCard = forwardRef<HTMLDivElement, TourCardProps>(function TourCard({ tour, onOpen, onLater, style, className }, ref) {
  return (
    <div ref={ref} data-tour-bubble data-mode="card" role="note" aria-label="Ενημέρωση" onKeyDown={escapeCloses(onLater)}
      className={cn(ROOT, FADE_IN, className)} style={{ pointerEvents: "auto", ...style }}>
      <Head caption={`Νέο στην ${tour}`} onClose={onLater} />
      <p className="text-ui leading-5 font-semibold text-cm-text">{`Το CrateMind ενημερώθηκε στην ${tour}`}</p>
      <p className="mt-1 text-ui leading-relaxed text-pretty text-cm-muted">
        Πολλά νέα, τα περισσότερα κλειστά μέχρι να τα ανοίξεις. Δες τα με τη σειρά, όποτε θες.
      </p>
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        <Button type="button" size="xs" onClick={onOpen}>Δες τι νέο</Button>
        <Button type="button" size="xs" variant="outline" onClick={onLater}>Αργότερα</Button>
      </div>
    </div>
  );
});
