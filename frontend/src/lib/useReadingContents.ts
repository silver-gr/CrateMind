import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { useReducedMotionConfig } from "motion/react";
import { sectionInView, sectionScrollTop } from "./readingContents";

const SECTION = "[data-reading-section]";
const headings = (box: HTMLElement) => Array.from(box.querySelectorAll<HTMLElement>(SECTION));

/** The marked sections use the reading scroller as their offset parent. */
export function useReadingContents(ids: readonly string[]) {
  const scroller = useRef<HTMLDivElement>(null);
  const held = useRef<{ top: number; moving: boolean; timer?: number } | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const reduceMotion = useReducedMotionConfig();
  const sectionKey = ids.join("\n");

  const release = useCallback(() => {
    if (held.current) window.clearTimeout(held.current.timer);
    held.current = null;
  }, []);
  const settle = useCallback(() => {
    const box = scroller.current;
    const selection = held.current;
    if (!box || !selection) return;
    window.clearTimeout(selection.timer);
    selection.top = box.scrollTop;
    selection.moving = false;
  }, []);

  useLayoutEffect(() => {
    const box = scroller.current;
    if (!box) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      if (held.current) return;
      const sections = headings(box).map(head => ({ id: head.dataset.readingSection!, top: head.offsetTop }));
      setActive(sectionInView(sections, box));
    };
    const queueMeasure = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    const onScroll = () => {
      const selection = held.current;
      if (!selection) {
        queueMeasure();
      } else if (Math.abs(box.scrollTop - selection.top) <= 1) {
        settle();
      } else if (selection.moving) {
        window.clearTimeout(selection.timer);
        selection.timer = window.setTimeout(settle, 150);
      } else {
        release();
        queueMeasure();
      }
    };
    measure();
    box.addEventListener("scroll", onScroll, { passive: true });
    const resize = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(queueMeasure);
    resize?.observe(box);
    return () => {
      box.removeEventListener("scroll", onScroll);
      resize?.disconnect();
      if (frame) cancelAnimationFrame(frame);
      release();
    };
  }, [release, sectionKey, settle]);

  const showSection = useCallback((id: string, immediately = false) => {
    const box = scroller.current;
    const head = box && headings(box).find(el => el.dataset.readingSection === id);
    if (!box || !head) return;
    release();
    const top = sectionScrollTop(head.offsetTop, box.clientHeight, box.scrollHeight);
    const smooth = !immediately && !reduceMotion;
    const moving = smooth && Math.abs(box.scrollTop - top) > 1;
    // Keep the explicit selection lit at its landing point until reading resumes.
    setActive(id);
    held.current = { top, moving, timer: moving ? window.setTimeout(settle, 600) : undefined };
    box.scrollTo({ top, behavior: smooth ? "smooth" : "auto" });
  }, [reduceMotion, release, settle]);

  return { scroller, current: active && ids.includes(active) ? active : ids[0] ?? null, showSection };
}
