import { useEffect } from "react";
import { useAutoAnimate } from "@formkit/auto-animate/react";
import { usePref } from "./prefs";

/** The app's list motion: 180 ms on the ease-out curve of index.css (`--ease-out`), not auto-animate's 250 ms ease-in-out. */
export const LIST_MOTION = { duration: 180, easing: "cubic-bezier(0.23, 1, 0.32, 1)" } as const;

/**
 * The ref of a list whose rows fade and slide when one is added, removed or moved. Every animated list uses this and
 * never auto-animate directly: auto-animate reads only the OS's reduced motion, and this also rests under the in-app
 * «Μειωμένη κίνηση». Not for the virtualized track table, the artist lists or the set timeline (its own reorder).
 * A list that swaps all its rows at once (a pager, a filter) takes a `key`, so the swap is a remount and not 25 moves.
 */
export function useListMotion<T extends Element>() {
  const [ref, setEnabled] = useAutoAnimate<T>(LIST_MOTION);
  const [reduce] = usePref("reduceMotion");
  // `setEnabled` changes when the list's node (and so its controller) does, which runs this again for the new one.
  useEffect(() => { setEnabled(!reduce); }, [setEnabled, reduce]);
  return ref;
}
