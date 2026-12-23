import type { ReactNode } from "react";
import { ErrorBoundary } from "../components/ErrorBoundary";
import { Button } from "../components/ui/button";
import { RotateCcw } from "../lib/icons";
import type { Box } from "./layout";

/** What stands where a part of the screen broke; the row fits the 44 px of the empty decks. Both widths are set, or the button
 *  would stand on a fraction of a pixel after the text. */
export function BrokenPart({ onRetry }: { onRetry: () => void }) {
  return (
    <div role="alert" className="flex items-start gap-3 p-1.5 text-sm text-cm-muted">
      <p className="w-72 py-1.5">Αυτό το μέρος σταμάτησε από σφάλμα</p>
      <Button variant="soft" size="sm" className="w-20 justify-start" onClick={onRetry}><RotateCcw />Ξανά</Button>
    </div>
  );
}

/**
 * One part of «Μία οθόνη» at its place, with a boundary of its own: a list that breaks leaves the decks and the set alone.
 * `box` is in the window's coordinates (layout.ts); `origin` is where the box this stands in begins.
 */
export function OneRegion({ name, zone, box, origin, children }: {
  /** For a screen reader. */
  name: string;
  zone: "title" | "decks" | "list" | "set";
  box: Box;
  origin: { x: number; y: number };
  children: ReactNode;
}) {
  const px = Math.round;
  return (
    <section aria-label={name} data-zone={zone} className="absolute"
      style={{ left: px(box.x - origin.x), top: px(box.y - origin.y), width: px(box.w), height: px(box.h) }}>
      <ErrorBoundary scope="page" fallback={(_, retry) => <BrokenPart onRetry={retry} />}>{children}</ErrorBoundary>
    </section>
  );
}
