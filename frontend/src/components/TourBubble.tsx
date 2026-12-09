/**
 * The bubble of «Τι νέο στην 1.0» (an ambient tip or a step of the walk) and the entry card after the update. Presentational:
 * props only, no stores (components/TourCoach.tsx places and drives them). A note, never a dialog: no Radix part, no
 * open-state attribute, never the focus when it appears, so the decks' keys, J/K and the controller act as before.
 */
import { forwardRef, type CSSProperties, type KeyboardEvent } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { FADE_IN } from "@/lib/fadeIn";
import { X } from "@/lib/icons";
import { TOUR_ID } from "@/lib/tour";

export interface TourBubbleProps {
  title: string; body: string;
  mode: "ambient" | "walk";
  step?: { index: number; count: number };        // walk: 0-based index
  action?: { label: string; onClick: () => void };
  onOk?: () => void;      // ambient «Εντάξει»
  onMute?: () => void;    // ambient «Όχι άλλες συμβουλές»
  onNext?: () => void;    // walk: «Επόμενο» when not last, «Τέλος» when last
  onClose: () => void;    // the X, and Escape while the focus is inside
  style?: CSSProperties; className?: string;
}

export interface TourCardProps { onOpen(): void; onLater(): void; style?: CSSProperties; className?: string }

const ROOT = "fixed z-[55] w-80 max-w-[calc(100vw-2rem)] rounded-xl border surface-menu cm-dense p-3 text-cm-text shadow-lg";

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
  const { title, body, mode, step, action, onOk, onMute, onNext, onClose, style, className } = props;
  const caption = mode === "walk" && step ? `Βήμα ${step.index + 1} από ${step.count}` : `Νέο στην ${TOUR_ID}`;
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
export const TourCard = forwardRef<HTMLDivElement, TourCardProps>(function TourCard({ onOpen, onLater, style, className }, ref) {
  return (
    <div ref={ref} data-tour-bubble data-mode="card" role="note" aria-label="Ενημέρωση" onKeyDown={escapeCloses(onLater)}
      className={cn(ROOT, FADE_IN, className)} style={{ pointerEvents: "auto", ...style }}>
      <Head caption={`Νέο στην ${TOUR_ID}`} onClose={onLater} />
      <p className="text-ui leading-5 font-semibold text-cm-text">{`Το CrateMind ενημερώθηκε στην ${TOUR_ID}`}</p>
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
