import { memo, useEffect, useRef, useState } from "react";
import { cn } from "../../lib/cn";
import { NO_VIEWS, VIEW_STALE_EVENTS, keepViews } from "../../lib/libraryViewKeep";
import type { LibraryViewId, LibraryViewProps } from "../../lib/libraryViews";
import { LibraryViewBody } from "./LibraryViewBody";

/** A view out of sight keeps the props it last showed with: it draws nothing and asks for nothing until it shows again. */
const HeldView = memo(function HeldView({ shown: _shown, ...props }: LibraryViewProps & { view: LibraryViewId; shown: boolean }) {
  return <LibraryViewBody {...props} />;
}, (_previous, next) => !next.shown);

/**
 * The Library's views in the table's place, each in the table's rounded frame. A view that was shown stays mounted
 * out of sight (the owner, 2026-12-12: every view loaded again on each visit), so a return shows it at once, with
 * its scroll place and its answers. It starts again, as a first visit does, when something was announced meanwhile,
 * the Library's rows changed, or it was away for long (lib/libraryViewKeep.ts). `view` null is the table: nothing
 * shows, the kept views stay.
 */
export function LibraryViewHost({ view, ...props }: LibraryViewProps & { view: LibraryViewId | null }) {
  const revision = useRef(0);
  useEffect(() => {
    const heard = () => { revision.current += 1; };
    for (const name of VIEW_STALE_EVENTS) window.addEventListener(name, heard);
    return () => { for (const name of VIEW_STALE_EVENTS) window.removeEventListener(name, heard); };
  }, []);
  const [keep, setKeep] = useState(NO_VIEWS);
  // Adjusted while rendering, so a view is mounted in the very render that first shows it.
  const next = keepViews(keep, view, { revision: revision.current, rows: props.rows, time: Date.now() });
  if (next !== keep) setKeep(next);
  return next.kept.map(kept => {
    const shown = kept.id === view;
    return (
      <div key={`${kept.id}:${kept.key}`} {...(shown ? { "data-library-view": kept.id } : { "data-library-view-kept": kept.id })}
        className={cn("@container/view relative min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-t-2xl", shown ? "flex" : "hidden")}>
        <span aria-hidden data-library-view-frame className="pointer-events-none absolute inset-0 z-30 rounded-t-2xl border border-b-0 border-cm-border" />
        <HeldView shown={shown} view={kept.id} {...props} />
      </div>
    );
  });
}
