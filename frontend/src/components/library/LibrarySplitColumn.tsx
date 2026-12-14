import { useLayoutEffect, type ReactNode } from "react";
import { setPref } from "../../lib/prefs";
import { SET_SPLIT_DEFAULT, SET_SPLIT_MAX, SET_SPLIT_MIN, SPLIT_PARTS, SPLIT_WIDTH_KEY, reportShownSplitPart, splitWidth, type LibrarySplitPart } from "../../lib/librarySplit";
import { SPLIT_KEY } from "../../lib/pagePanels";
import { useResizable } from "../../lib/useResizable";
import { ResizeHandle } from "../ui/ResizeHandle";

/** The chosen part stays mounted when the page is too narrow. The temporary cap never changes the saved width. */
export default function LibrarySplitColumn({ room, part, children }: {
  room: number | null;
  part: LibrarySplitPart;
  children: ReactNode;
}) {
  const shownPart = room === null ? null : part;
  useLayoutEffect(() => {
    reportShownSplitPart(shownPart);
    return () => reportShownSplitPart(null);
  }, [shownPart]);
  const { size, isDragging, handleProps } = useResizable({
    direction: "horizontal",
    initial: SET_SPLIT_DEFAULT,
    min: SET_SPLIT_MIN,
    max: SET_SPLIT_MAX,
    limit: room ?? undefined,
    storageKey: SPLIT_WIDTH_KEY,
    reverse: true,
    onClick: () => setPref("librarySplit", false),
  });
  const { label, name } = SPLIT_PARTS[part];
  return (
    <section data-library-split data-library-split-part={part} aria-label={label}
      hidden={room === null} inert={room === null} style={{ width: room === null ? undefined : splitWidth(size, room) }}
      className="relative flex h-full min-h-0 shrink-0 flex-col rounded-t-2xl">
      {/* The table's frame (the owner, 2026-12-12: "the same rounded for the right side on the split view"), open at the
          bottom as the table's is (the owner, 2026-12-14: the table's fix over the mixer for the split too): a bottom line
          stood right on the mixer and cut the parts' fading lists off there. */}
      <span aria-hidden data-library-split-frame className="pointer-events-none absolute inset-0 z-20 rounded-t-2xl border border-b-0 border-cm-border" />
      <ResizeHandle orientation="vertical" isDragging={isDragging} ariaLabel={`Αλλαγή πλάτους ${name}`}
        collapse={{ side: "left", shortcut: SPLIT_KEY }} className="absolute inset-y-0 -left-1.5 z-30" {...handleProps} />
      {children}
    </section>
  );
}
