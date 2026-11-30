import { useEffect, useState } from "react";
import ShinyText from "../ShinyText";
import { useReducedMotion } from "motion/react";
import { usePref } from "../../lib/prefs";

/**
 * Metallic sheen text (react-bits ShinyText), reduced-motion aware + themed.
 * `color` defaults to cm-text (NOT ShinyText's gray default) so contrast holds;
 * the sheen is cm-cyan. Under reduced-motion the sheen is frozen (text = color).
 * `once`: the sheen crosses the text one time and then the text rests as plain coloured text, so nothing runs per
 * frame after that (ShinyText's own loop never stops, and its `delay` only spaces the sweeps).
 */
export function Shiny({
  text,
  className,
  color = "var(--color-cm-text)",
  shineColor = "var(--color-cm-cyan)",
  speed,
  once = false,
}: {
  text: string;
  className?: string;
  color?: string;
  shineColor?: string;
  speed?: number;
  once?: boolean;
}) {
  const osReduce = useReducedMotion();
  const [prefReduce] = usePref("reduceMotion");
  const [rested, setRested] = useState(false);
  useEffect(() => {
    if (!once) return;
    // One sweep takes `speed` seconds (ShinyText's default is 2).
    const timer = window.setTimeout(() => setRested(true), (speed ?? 2) * 1000);
    return () => window.clearTimeout(timer);
  }, [once, speed]);
  // Reduced-motion, or a one-time sheen that has played: plain text, no frameloop, no background-clip dependency.
  if (osReduce || prefReduce || (once && rested)) {
    return (
      <span className={className} style={{ color }}>
        {text}
      </span>
    );
  }
  return (
    <ShinyText text={text} className={className} color={color} shineColor={shineColor} speed={speed} />
  );
}
