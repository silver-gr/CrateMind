import { forwardRef, useImperativeHandle, type ReactNode } from "react";
import { LazyMotion, domMin, m, useAnimationControls, useReducedMotionConfig, type MotionStyle, type Variants } from "motion/react";

/*
 * The nav bar's icons, animated on hover and on a click (the owner, 2026-12-10: "make the navbar icons animate on
 * hover & click"). The glyphs are the app's own Tabler icons, path for path (`@tabler/icons-react` 24 px outline,
 * drawn at the app's stroke 1.5), so the bar still matches the page headers and the palette; the motion of each part
 * is adapted from the matching AnimateIcons icon (MIT, © 2025 Avijit Dey; frontend/public/licenses/animateicons.txt).
 * Each animation ends where it started, so a click replays it from rest. Nothing runs at rest, and the app's
 * «Μειωμένη κίνηση» or the system's setting (AppShell's MotionConfig, read by `useReducedMotionConfig`) keeps them still.
 */

type Origin = readonly [box: "fill-box" | "view-box", x: string, y: string];
/** `fill`: a filled shape with no stroke (the panel glyphs' bar). */
type Part = { d: string; v?: Variants; custom?: number; o?: Origin; dash?: number; fill?: boolean };
type Group = { parts: Shape; v: Variants; o?: Origin };
export type Shape = ReadonlyArray<Part | Group>;

export const at = (x: number, y: number): Origin => ["view-box", `${x}px`, `${y}px`];
export const CENTRE: Origin = ["fill-box", "50%", "50%"];

// Each part's keyframes (AnimateIcons' timings).
const tile: Variants = {
  normal: { scale: 1 },
  animate: (i: number) => ({ scale: [1, 0.78, 1.1, 1], transition: { duration: 0.51, ease: "easeInOut", times: [0, 0.35, 0.75, 1], delay: i * 0.048 } }),
};
const pop: Variants = {
  normal: { scale: 1 },
  animate: { scale: [1, 1.08, 0.98, 1], transition: { duration: 0.6, ease: "easeInOut", times: [0, 0.4, 0.75, 1] } },
};
const hop: Variants = {
  normal: { y: 0 },
  animate: { y: [0, -1.5, 0.5, 0], transition: { duration: 0.6, ease: "easeInOut", times: [0, 0.35, 0.7, 1] } },
};
const drop: Variants = {
  normal: { y: 0 },
  animate: { y: [0, 1.5, -0.4, 0], transition: { duration: 0.6, ease: "easeInOut", times: [0, 0.35, 0.7, 1] } },
};
const node = (delay: number): Variants => ({
  normal: { y: 0 },
  animate: { y: [0, -1.8, 0.5, 0], transition: { duration: 0.6, ease: "easeInOut", times: [0, 0.35, 0.7, 1], delay } },
});
const wobble: Variants = {
  normal: { rotate: 0, x: 0 },
  animate: { rotate: [0, -7, 4, -1.5, 0], x: [0, -0.6, 0.25, -0.1, 0], transition: { duration: 0.7, ease: "easeInOut", times: [0, 0.2, 0.5, 0.78, 1] } },
};
const tick: Variants = {
  normal: { strokeDashoffset: 0, opacity: 1, scale: 1 },
  animate: {
    strokeDashoffset: [9, 0],
    opacity: [0, 1],
    scale: [0.8, 1.12, 1],
    transition: {
      strokeDashoffset: { duration: 0.45, ease: "easeOut", delay: 0.15 },
      opacity: { duration: 0.25, delay: 0.15 },
      scale: { duration: 0.45, delay: 0.19, times: [0, 0.6, 1], ease: "easeInOut" },
    },
  },
};
const track: Variants = {
  normal: { opacity: 1 },
  animate: { opacity: [1, 0.6, 1], transition: { duration: 0.6, ease: "easeInOut" } },
};
const knob: Variants = {
  normal: { x: 0 },
  animate: (i: number) => ({ x: [0, i * 3, 0], transition: { duration: 0.7, ease: "easeInOut", delay: Math.abs(i) * 0.05 } }),
};
// Tabler's layers stand 4 px apart (Lucide's 5), so they close by 2 px, not 3.
const press = (dy: number): Variants => ({
  normal: { y: 0 },
  animate: { y: [0, dy, 0], transition: { duration: 0.6, ease: "easeInOut" } },
});
const redraw: Variants = {
  normal: { pathLength: 1 },
  animate: { pathLength: [1, 0, 1], transition: { duration: 0.6, ease: "easeInOut", times: [0, 0.25, 1] } },
};
const note: Variants = {
  normal: { rotate: 0, y: 0 },
  animate: { rotate: [0, -6, 0, 5, 0], y: [0, -2, 0, -1.2, 0], transition: { duration: 0.8, ease: "easeInOut" } },
};
const row = (delay: number): Variants => ({
  normal: { scaleX: 1 },
  animate: { scaleX: [1, 0.55, 1], transition: { duration: 0.5, ease: "easeInOut", delay } },
});
const gear: Variants = {
  normal: { rotate: 0, scale: 1 },
  animate: { rotate: [0, 30, -6, 0], scale: [1, 1.05, 1.02, 1], transition: { duration: 0.9, ease: "easeInOut", times: [0, 0.4, 0.75, 1] } },
};
const hub: Variants = {
  normal: { scale: 1 },
  animate: { scale: [1, 1.25, 0.9, 1], transition: { duration: 0.6, ease: "easeInOut", times: [0, 0.35, 0.7, 1] } },
};
const lens: Variants = {
  normal: { x: 0, y: 0, rotate: 0 },
  animate: { x: [0, 2, -2, 1, 0], y: [0, -1, 2, -1, 0], rotate: [0, 6, -6, 4, 0], transition: { duration: 1, ease: "easeInOut" } },
};

// A signal going out: the inner arcs dim first, then the outer ones.
const wave = (delay: number): Variants => ({
  normal: { opacity: 1 },
  animate: { opacity: [1, 0.2, 1], transition: { duration: 0.6, ease: "easeInOut", delay } },
});

// The glyphs: Tabler's own paths (layout-dashboard, file-music, cloud-download, map-pin, access-point, git-branch,
// shield-check, adjustments-horizontal, stack-2, tags, playlist, settings, search), in Tabler's order.
const DASHBOARD: Shape = [
  { d: "M5 4h4a1 1 0 0 1 1 1v6a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1v-6a1 1 0 0 1 1 -1", v: tile, custom: 0, o: CENTRE },
  { d: "M5 16h4a1 1 0 0 1 1 1v2a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1v-2a1 1 0 0 1 1 -1", v: tile, custom: 3, o: CENTRE },
  { d: "M15 12h4a1 1 0 0 1 1 1v6a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1v-6a1 1 0 0 1 1 -1", v: tile, custom: 2, o: CENTRE },
  { d: "M15 4h4a1 1 0 0 1 1 1v2a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1v-2a1 1 0 0 1 1 -1", v: tile, custom: 1, o: CENTRE },
];
const LIBRARY: Shape = [{
  v: pop, o: at(12, 12), parts: [
    { d: "M14 3v4a1 1 0 0 0 1 1h4" },
    { d: "M17 21h-10a2 2 0 0 1 -2 -2v-14a2 2 0 0 1 2 -2h7l5 5v11a2 2 0 0 1 -2 2" },
    { v: hop, parts: [{ d: "M10 16a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" }, { d: "M12 16l0 -5l2 1" }] },
  ],
}];
const SOURCES: Shape = [
  { d: "M19 18a3.5 3.5 0 0 0 0 -7h-1a5 4.5 0 0 0 -11 -2a4.6 4.4 0 0 0 -2.1 8.4" },
  { v: drop, parts: [{ d: "M12 13l0 9" }, { d: "M9 19l3 3l3 -3" }] },
];
// «Πού το έχω»: the pin hops.
const WHERE: Shape = [{
  v: hop, parts: [
    { d: "M9 11a3 3 0 1 0 6 0a3 3 0 0 0 -6 0" },
    { d: "M17.657 16.657l-4.243 4.243a2 2 0 0 1 -2.827 0l-4.244 -4.243a8 8 0 1 1 11.314 0" },
  ],
}];
// «Ζωντανές λίστες»: the signal goes out from the dot.
const LIVE: Shape = [
  { d: "M12 12l0 .01" },
  { d: "M14.828 9.172a4 4 0 0 1 0 5.656", v: wave(0) },
  { d: "M17.657 6.343a8 8 0 0 1 0 11.314", v: wave(0.12) },
  { d: "M9.168 14.828a4 4 0 0 1 0 -5.656", v: wave(0) },
  { d: "M6.337 17.657a8 8 0 0 1 0 -11.314", v: wave(0.12) },
];
const PROVENANCE: Shape = [
  { d: "M5 18a2 2 0 1 0 4 0a2 2 0 1 0 -4 0", v: node(0) },
  { d: "M5 6a2 2 0 1 0 4 0a2 2 0 1 0 -4 0" },
  { d: "M15 6a2 2 0 1 0 4 0a2 2 0 1 0 -4 0", v: node(0.12) },
  { d: "M7 8l0 8" },
  { d: "M9 18h6a2 2 0 0 0 2 -2v-5" },
  { d: "M14 14l3 -3l3 3", v: node(0.06) },
];
const RECOVERY: Shape = [{
  v: wobble, o: at(12, 21), parts: [
    { d: "M11.46 20.846a12 12 0 0 1 -7.96 -14.846a12 12 0 0 0 8.5 -3a12 12 0 0 0 8.5 3a12 12 0 0 1 -.09 7.06" },
    { d: "M15 19l2 2l4 -4", v: tick, dash: 9, o: at(18, 19) },
  ],
}];
const METADATA: Shape = [
  { d: "M12 6a2 2 0 1 0 4 0a2 2 0 1 0 -4 0", v: knob, custom: 1 },
  { d: "M4 6l8 0", v: track },
  { d: "M16 6l4 0", v: track },
  { d: "M6 12a2 2 0 1 0 4 0a2 2 0 1 0 -4 0", v: knob, custom: 1 },
  { d: "M4 12l2 0", v: track },
  { d: "M10 12l10 0", v: track },
  { d: "M15 18a2 2 0 1 0 4 0a2 2 0 1 0 -4 0", v: knob, custom: -1 },
  { d: "M4 18l11 0", v: track },
  { d: "M19 18l1 0", v: track },
];
const UNIFIED: Shape = [
  { d: "M12 4l-8 4l8 4l8 -4l-8 -4", v: press(2) },
  { d: "M4 12l8 4l8 -4" },
  { d: "M4 16l8 4l8 -4", v: press(-2) },
];
// «Αξιολόγηση»: a clipboard whose tick is drawn again (the owner, 2026-12-12: neither the half nor the whole star).
const RATING: Shape = [
  { d: "M9 5h-2a2 2 0 0 0 -2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2 -2v-12a2 2 0 0 0 -2 -2h-2" },
  { d: "M9 5a2 2 0 0 1 2 -2h2a2 2 0 0 1 2 2a2 2 0 0 1 -2 2h-2a2 2 0 0 1 -2 -2" },
  { d: "M9 14l2 2l4 -4", v: redraw },
];
const SETS: Shape = [
  { v: note, o: at(17, 17), parts: [{ d: "M11 17a3 3 0 1 0 6 0a3 3 0 1 0 -6 0" }, { d: "M17 17v-13h4" }] },
  { d: "M13 5h-10", v: row(0.05), o: at(3, 5) },
  { d: "M3 9l10 0", v: row(0.17), o: at(3, 9) },
  { d: "M9 13h-6", v: row(0.29), o: at(3, 13) },
];
const SETTINGS: Shape = [
  {
    d: "M10.325 4.317c.426 -1.756 2.924 -1.756 3.35 0a1.724 1.724 0 0 0 2.573 1.066c1.543 -.94 3.31 .826 2.37 2.37a1.724 1.724 0 0 0 1.065 2.572c1.756 .426 1.756 2.924 0 3.35a1.724 1.724 0 0 0 -1.066 2.573c.94 1.543 -.826 3.31 -2.37 2.37a1.724 1.724 0 0 0 -2.572 1.065c-.426 1.756 -2.924 1.756 -3.35 0a1.724 1.724 0 0 0 -2.573 -1.066c-1.543 .94 -3.31 -.826 -2.37 -2.37a1.724 1.724 0 0 0 -1.065 -2.572c-1.756 -.426 -1.756 -2.924 0 -3.35a1.724 1.724 0 0 0 1.066 -2.573c-.94 -1.543 .826 -3.31 2.37 -2.37c1 .608 2.296 .07 2.572 -1.065",
    v: gear, o: at(12, 12),
  },
  { d: "M9 12a3 3 0 1 0 6 0a3 3 0 0 0 -6 0", v: hub, o: at(12, 12) },
];
export const SEARCH_SHAPE: Shape = [{ v: lens, parts: [{ d: "M3 10a7 7 0 1 0 14 0a7 7 0 1 0 -14 0" }, { d: "M21 21l-6 -6" }] }];

/** The animated glyph of each page the bar lists, by route; a page missing here keeps its still Tabler icon. */
export const NAV_ICON_SHAPES: Readonly<Record<string, Shape>> = {
  "/dashboard": DASHBOARD,
  "/library": LIBRARY,
  "/collections": SOURCES,
  "/where": WHERE,
  "/live": LIVE,
  "/provenance": PROVENANCE,
  "/recovery": RECOVERY,
  "/canonical": METADATA,
  "/unified": UNIFIED,
  "/tag": RATING,
  "/sets": SETS,
  "/settings": SETTINGS,
};

const style = (o?: Origin): MotionStyle | undefined => (o ? { transformBox: o[0], originX: o[1], originY: o[2] } : undefined);

function draw(shape: Shape): ReactNode[] {
  return shape.map((part, i) => {
    if ("parts" in part) return <m.g key={i} variants={part.v} style={style(part.o)}>{draw(part.parts)}</m.g>;
    const paint = part.fill ? { fill: "currentColor", stroke: "none" } : undefined;
    if (!part.v) return <path key={i} d={part.d} {...paint} />;
    return <m.path key={i} d={part.d} {...paint} variants={part.v} custom={part.custom} strokeDasharray={part.dash} style={style(part.o)} />;
  });
}

export interface NavIconHandle {
  /** Plays the animation from rest (a second call replays it). */
  play: () => void;
  /** Eases back to rest. */
  rest: () => void;
}

/** One nav glyph, drawn as the Tabler icon it replaces (24 px box, stroke 1.5), played by its item through the ref. */
export const AnimatedNavIcon = forwardRef<NavIconHandle, { shape: Shape; className?: string }>(function AnimatedNavIcon({ shape, className }, ref) {
  const controls = useAnimationControls();
  const still = useReducedMotionConfig();
  useImperativeHandle(ref, () => ({
    play: () => { if (!still) void controls.start("animate"); },
    rest: () => { void controls.start("normal"); },
  }), [controls, still]);
  return (
    <LazyMotion features={domMin} strict>
      <m.svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5}
        strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true" initial="normal" animate={controls}>
        {draw(shape)}
      </m.svg>
    </LazyMotion>
  );
});
