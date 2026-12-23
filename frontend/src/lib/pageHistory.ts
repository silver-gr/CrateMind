/**
 * The app's own back and forward (components/layout/HistoryButtons.tsx). Pages, the Library's views, searches and sets all
 * push an address, so the window's history already holds the way back; this says where in it the app stands.
 */
import { useLayoutEffect, useRef, useState } from "react";
import { useLocation, useNavigationType, type NavigationType } from "react-router-dom";

/** `at` is the open entry and `last` the furthest one ahead, counted from the app's first. */
export type PagePlace = { at: number; last: number };

/** A new page drops what was ahead, as in a browser; a step, or a page cleaning up its own address, keeps it. */
export const placeAfter = (place: PagePlace, type: `${NavigationType}`, at: number): PagePlace =>
  ({ at, last: type === "PUSH" ? at : Math.max(place.last, at) });

/** React Router numbers its entries in `history.state`, which outlives a reload: what stood before the app is never counted. */
export const entryIndex = () => (window.history.state as { idx?: number } | null)?.idx ?? 0;

/** After a reload the way forward is unknown until the next step, since the browser does not tell it. When `from` changes (a visit to
 *  «Μία οθόνη»), what lies ahead is what a menu asked for there, so it counts from the open entry again. */
export function usePagePlace(from?: unknown): PagePlace {
  const { key } = useLocation();
  const type = useNavigationType();
  const [place, setPlace] = useState<PagePlace>(() => ({ at: entryIndex(), last: entryIndex() }));
  const counted = useRef(from);
  useLayoutEffect(() => {
    const at = entryIndex(), again = counted.current !== from;
    counted.current = from;
    setPlace(now => (again ? { at, last: at } : placeAfter(now, type, at)));
  }, [key, type, from]);
  return place;
}

export const HISTORY_LABELS = { back: "Πίσω στην προηγούμενη οθόνη", forward: "Μπροστά στην επόμενη οθόνη" } as const;

/** The shortcuts as the tooltips and the shortcuts sheet show them. */
export const HISTORY_KEYS = (mac: boolean) => (mac ? { back: "⌘[", forward: "⌘]" } : { back: "Alt+←", forward: "Alt+→" });

type KeyLike = { code: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean };

/** The browsers' own keys: Cmd+[ and Cmd+] on a Mac, Alt+← and Alt+→ elsewhere (by `code`, for a Greek layout). 0: not ours. */
export function historyStep(event: KeyLike, mac: boolean): -1 | 0 | 1 {
  if (event.shiftKey || event.ctrlKey || event.metaKey !== mac || event.altKey === mac) return 0;
  const [back, forward] = mac ? ["BracketLeft", "BracketRight"] : ["ArrowLeft", "ArrowRight"];
  return event.code === back ? -1 : event.code === forward ? 1 : 0;
}
