import { useEffect, useLayoutEffect, useRef } from "react";
import { animate, useReducedMotionConfig } from "motion/react";

const fmt = new Intl.NumberFormat("el-GR");

/** What each remembered number showed last, for the app's lifetime (`id` → value). */
const lastShown = new Map<string, number>();

/** The first text and count-up start of a number: what its `id` showed last, else 0. */
export function countStart(id: string | undefined): number {
  return (id !== undefined && lastShown.get(id)) || 0;
}

/** For tests: forget every remembered number. */
export function forgetShownNumbers(): void {
  lastShown.clear();
}

/** Seconds: a first count-up from 0, and a remembered number moving to a new value. */
export const COUNT_UP_S = 0.8;
export const COUNT_CHANGE_S = 0.5;

/**
 * Count-up for a numeric stat: 0 → value on mount, then from the shown value to
 * each new value (e.g. after a scan). Fixed duration with a strong ease-out,
 * whatever the size. Reduced motion (OS or the in-app pref, via AppShell's
 * MotionConfig) shows the value at once. The text is written imperatively, so the span has no React
 * children. Never feed a non-number here.
 * With an `id` the number is remembered while the app runs: coming back to its page it starts from what it showed
 * last, so an unchanged number stands still and only a real change (after a scan) counts, in 0.5 s.
 */
export function AnimatedNumber({ value, id }: { value: number; id?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const shown = useRef(countStart(id));
  const reduce = useReducedMotionConfig();

  // First text before paint, so the span is never empty.
  useLayoutEffect(() => {
    if (ref.current) ref.current.textContent = fmt.format(reduce ? value : Math.round(shown.current));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const remember = () => { if (id !== undefined) lastShown.set(id, shown.current); };
    if (reduce || shown.current === value) {
      shown.current = value;
      el.textContent = fmt.format(value);
      remember();
      return;
    }
    const controls = animate(shown.current, value, {
      duration: id !== undefined ? COUNT_CHANGE_S : COUNT_UP_S,
      ease: [0.23, 1, 0.32, 1],
      onUpdate: (v) => {
        shown.current = v;
        el.textContent = fmt.format(Math.round(v) || 0); // `|| 0` turns -0 into 0
      },
    });
    // Left mid-count, the number comes back from where it stopped.
    return () => { controls.stop(); remember(); };
  }, [value, reduce, id]);

  return <span ref={ref} className="tabular-nums" />;
}
