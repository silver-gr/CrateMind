import { useLayoutEffect, useRef, type ComponentProps } from "react";
import TrackTable from "@/components/TrackTable";
import { setPref } from "@/lib/prefs";
import { LIBRARY_COLUMNS, type LibraryColumnId } from "@/lib/tablePreferences";
import { tablePreferenceStore } from "@/lib/useTablePreferences";
import type { TableRowSize } from "@/lib/tableLook";

// TrackTable takes sizes from its store. This store lives only in the lab tab.
function fitColumns(width: number, set: "main" | "split") {
  // Reserve the scrollbar gutter and the final resize handle.
  const available = Math.floor(width) - 18;
  const widths: Partial<Record<LibraryColumnId, number>> = {
    wave: available >= 900 ? 158 : available >= 600 ? 110 : 92, bpm: 62, key: 62, duration: 54,
  };
  if (available >= 620) widths.status = 122;
  if (available >= 730) widths.energy = 100;
  if (available >= 980) widths.substyle = 124;
  if (available >= 1100) widths.role = 102;
  if (available >= 1210) widths.darkness = 110;
  if (available >= 1330) widths.melody = 110;
  const left = available - Object.values(widths).reduce((sum, n) => sum + n, 0);
  widths.track = Math.min(540, left);
  if (left > 540) widths.wave = (widths.wave ?? 0) + left - 540;
  const { visibility, widths: previous } = tablePreferenceStore.getSnapshot(set);
  for (const { id } of LIBRARY_COLUMNS) {
    const size = widths[id];
    if (visibility[id] !== !!size) tablePreferenceStore.setVisible(id, !!size, set);
    if (size && previous[id] !== size) tablePreferenceStore.setWidth(id, size);
  }
}

export function Table({ density, columnSet = "main", ...props }: ComponentProps<typeof TrackTable> & { density: TableRowSize }) {
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    setPref("libraryRowSize", density);
    const resize = new ResizeObserver(([entry]) => fitColumns(entry.contentRect.width, columnSet));
    resize.observe(host.current!);
    return () => resize.disconnect();
  }, [density, columnSet]);
  return <div ref={host} className="h-full min-h-0 min-w-0 overflow-hidden rounded-t-2xl bg-cm-panel">
    <TrackTable columnSet={columnSet} {...props} />
  </div>;
}
