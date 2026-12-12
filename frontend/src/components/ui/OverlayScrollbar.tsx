import { useEffect, useRef, type RefObject } from "react";

/**
 * A vertical scrollbar that floats over its scroller's right edge and takes no width (the owner, 2026-12-12, on the
 * track table: "an auto-hide scrollbar … so it shows when active, but does not take up space"). The scroller hides its
 * own vertical bar (`[&::-webkit-scrollbar]:w-0`, which keeps the horizontal one) and stays scrollable by wheel,
 * trackpad and keys; this draws a thumb that shows while the list scrolls, while the pointer is on the edge and while
 * it is dragged, then fades (`.cm-overlay-scroll` in index.css). A press on the edge above or below the thumb pages there.
 * Pointer only, so it is hidden from assistive technology. Nothing runs per frame at rest: it moves on the scroller's
 * own scroll events and on size changes. It must stand in the scroller's positioned parent, which it follows.
 */
export function OverlayScrollbar({ target }: { target: RefObject<HTMLElement | null> }) {
  const bar = useRef<HTMLDivElement>(null);
  const thumb = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const el = target.current;
    const track = bar.current;
    const knob = thumb.current;
    if (!el || !track || !knob) return;
    let frame = 0;
    let fade = 0;
    let drag: { y: number; top: number; ratio: number } | null = null;

    const place = () => {
      frame = 0;
      const parent = track.offsetParent as HTMLElement | null;
      const box = el.getBoundingClientRect();
      const top = parent ? box.top - parent.getBoundingClientRect().top + parent.scrollTop : el.offsetTop;
      track.style.top = `${Math.round(top)}px`;
      track.style.height = `${el.clientHeight}px`;
      const over = el.scrollHeight - el.clientHeight;
      if (over <= 1) { track.dataset.empty = ""; return; }
      delete track.dataset.empty;
      const room = el.clientHeight;
      const size = Math.max(32, Math.round(room * el.clientHeight / el.scrollHeight));
      knob.style.height = `${size}px`;
      knob.style.transform = `translateY(${Math.round((room - size) * Math.min(1, el.scrollTop / over))}px)`;
    };
    const schedule = () => { if (!frame) frame = window.requestAnimationFrame(place); };
    const show = () => {
      track.dataset.shown = "";
      window.clearTimeout(fade);
      fade = window.setTimeout(() => { if (!drag) delete track.dataset.shown; }, 900);
    };
    const onScroll = () => { schedule(); show(); };

    const onDown = (event: PointerEvent) => {
      if (event.button !== 0) return;
      event.preventDefault();
      const over = el.scrollHeight - el.clientHeight;
      const size = knob.getBoundingClientRect().height;
      const room = el.clientHeight - size;
      if (event.target !== knob) {
        // A press beside the thumb pages towards the press.
        const knobTop = knob.getBoundingClientRect().top;
        el.scrollBy({ top: (event.clientY < knobTop ? -1 : 1) * el.clientHeight * 0.9 });
        return;
      }
      drag = { y: event.clientY, top: el.scrollTop, ratio: room > 0 ? over / room : 0 };
      track.dataset.dragging = "";
      track.setPointerCapture(event.pointerId);
    };
    const onMove = (event: PointerEvent) => {
      if (!drag) return;
      el.scrollTop = drag.top + (event.clientY - drag.y) * drag.ratio;
    };
    const onUp = (event: PointerEvent) => {
      if (!drag) return;
      drag = null;
      delete track.dataset.dragging;
      if (track.hasPointerCapture(event.pointerId)) track.releasePointerCapture(event.pointerId);
      show();
    };

    const sizes = new ResizeObserver(schedule);
    const watch = () => { sizes.disconnect(); sizes.observe(el); for (const child of el.children) sizes.observe(child); };
    // The rows' box is replaced when the table goes from loading to rows, so the children are watched again then.
    const kids = new MutationObserver(() => { watch(); schedule(); });
    watch();
    kids.observe(el, { childList: true });
    el.addEventListener("scroll", onScroll, { passive: true });
    track.addEventListener("pointerdown", onDown);
    track.addEventListener("pointermove", onMove);
    track.addEventListener("pointerup", onUp);
    track.addEventListener("pointercancel", onUp);
    place();
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(fade);
      sizes.disconnect();
      kids.disconnect();
      el.removeEventListener("scroll", onScroll);
      track.removeEventListener("pointerdown", onDown);
      track.removeEventListener("pointermove", onMove);
      track.removeEventListener("pointerup", onUp);
      track.removeEventListener("pointercancel", onUp);
    };
  }, [target]);

  return (
    <div ref={bar} aria-hidden data-overlay-scrollbar data-empty="" className="cm-overlay-scroll">
      <span ref={thumb} />
    </div>
  );
}
