import { useRef, useState, type DragEvent } from "react";
import type { Track } from "./types";

/** Drag a track (Library table, Set Builder list) onto a deck to load it. */
export const TRACK_DRAG_TYPE = "application/x-cratemind-track";

// dataTransfer only carries strings, and only on drop; the Track itself stays here while it is dragged.
let dragged: Track | null = null;
// Where the drag started ("set" for a set row): a drop zone can ignore its own rows' drags.
let draggedSource: string | null = null;

export function startTrackDrag(e: DragEvent, track: Track, source?: string) {
  dragged = track;
  draggedSource = source ?? null;
  e.dataTransfer.effectAllowed = "copy";
  e.dataTransfer.setData(TRACK_DRAG_TYPE, String(track.id));
  e.dataTransfer.setData("text/plain", [track.artist, track.title || track.file_name].filter(Boolean).join(" — "));
  // A small chip instead of the browser's ghost of the whole row.
  const chip = document.createElement("div");
  chip.textContent = track.title || track.file_name;
  chip.style.cssText = "position:fixed;top:-100px;left:-100px;max-width:240px;padding:6px 10px;border-radius:10px;"
    + "font:500 12px system-ui,sans-serif;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;"
    + "background:#0b1220;color:#e6f6ff;border:1px solid rgba(34,211,238,.6)";
  document.body.appendChild(chip);
  e.dataTransfer.setDragImage(chip, 12, 12);
  setTimeout(() => chip.remove(), 0);
}

export function endTrackDrag() {
  dragged = null;
  draggedSource = null;
}

/** Whether a drop zone takes a drag: a track's, and not one started where the zone ignores (`ignoreSource`). Pure. */
export function acceptsTrackDrag(types: readonly string[], source: string | null, ignoreSource?: string): boolean {
  return types.includes(TRACK_DRAG_TYPE) && !(ignoreSource !== undefined && source === ignoreSource);
}

/**
 * Drop-zone handlers for a deck (or the Library's set column); `over` is true while a dragged track hovers it. A drag
 * from `ignoreSource` is no drop for it: no `preventDefault`, no `over`, no drop.
 */
export function useTrackDrop(onDropTrack: (track: Track) => void, options?: { ignoreSource?: string }) {
  const [over, setOver] = useState(false);
  const depth = useRef(0); // dragenter/dragleave also fire for every child
  const isTrackDrag = (e: DragEvent) => acceptsTrackDrag(Array.from(e.dataTransfer.types), draggedSource, options?.ignoreSource);
  const handlers = {
    onDragEnter: (e: DragEvent) => {
      if (!isTrackDrag(e)) return;
      e.preventDefault();
      depth.current += 1;
      setOver(true);
    },
    onDragOver: (e: DragEvent) => {
      if (!isTrackDrag(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
    },
    onDragLeave: (e: DragEvent) => {
      if (!isTrackDrag(e)) return;
      depth.current = Math.max(0, depth.current - 1);
      if (depth.current === 0) setOver(false);
    },
    onDrop: (e: DragEvent) => {
      if (!isTrackDrag(e)) return;
      e.preventDefault();
      depth.current = 0;
      setOver(false);
      const track = dragged && String(dragged.id) === e.dataTransfer.getData(TRACK_DRAG_TYPE) ? dragged : null;
      dragged = null;
      draggedSource = null;
      if (track) onDropTrack(track);
    },
  };
  return { over, handlers };
}
