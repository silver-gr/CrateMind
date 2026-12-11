import { forwardRef, useImperativeHandle, useRef, type ReactNode } from "react";
import { LazyMotion, domMin, m, useAnimationControls, useReducedMotionConfig, type Variants } from "motion/react";
import { AudioWaveform, Compass, Moon, Palette, PanelLeft, PanelRight, Repeat, Search, SettingsIcon, SplitView, Sun, Volume2, type AppIcon } from "../../lib/icons";
import { AnimatedNavIcon, NAV_ICON_SHAPES, SEARCH_SHAPE, at, CENTRE, type NavIconHandle, type Shape } from "./NavIcons";

/*
 * The top bar's icons, animated on hover and on a click like the nav bar's (the owner, 2026-12-11: "make all icons in
 * the title bar animated as well … where it makes sense / is viewable enough"). Same rules as NavIcons.tsx: each glyph is
 * the icon the bar already showed, path for path (Tabler's, or the app's own panel glyphs of lib/panelIcons.tsx), the
 * motion of its parts is adapted from the matching AnimateIcons icon (MIT; frontend/public/licenses/animateicons.txt),
 * every animation ends where it began, nothing runs at rest, and reduced motion keeps them still. An icon with no shape
 * here (a page's own panel glyph) is nudged whole, towards its panel's side.
 */

// Each part's keyframes (AnimateIcons' timings).
const sway: Variants = {
  normal: { rotate: 0 },
  animate: { rotate: [0, -10, 8, -4, 0], transition: { duration: 0.8, ease: "easeInOut" } },
};
const dab: Variants = {
  normal: { scale: 1 },
  animate: (i: number) => ({ scale: [1, 0, 1.5, 1], transition: { duration: 0.4, ease: "easeOut", times: [0, 0.2, 0.6, 1], delay: i * 0.08 } }),
};
const turn: Variants = {
  normal: { rotate: 0 },
  animate: { rotate: [0, 14, -6, 0], transition: { duration: 0.8, ease: "easeInOut", times: [0, 0.4, 0.75, 1] } },
};
const swell: Variants = {
  normal: { scale: 1 },
  animate: { scale: [1, 1.18, 1], transition: { duration: 0.8, ease: "easeInOut" } },
};
const dim: Variants = {
  normal: { opacity: 1 },
  animate: { opacity: [1, 0.7, 1], transition: { duration: 0.8, ease: "easeInOut" } },
};
const rock: Variants = {
  normal: { rotate: 0 },
  animate: { rotate: [0, -16, 12, -6, 0], transition: { duration: 0.8, ease: "easeInOut" } },
};
const cone: Variants = {
  normal: { scale: 1 },
  animate: { scale: [1, 1.1, 0.96, 1], transition: { duration: 0.6, ease: "easeInOut", times: [0, 0.35, 0.7, 1] } },
};
const push = (dx: number, delay = 0): Variants => ({
  normal: { x: 0 },
  animate: { x: [0, dx, dx * -0.3, 0], transition: { duration: 0.6, ease: "easeInOut", times: [0, 0.35, 0.7, 1], delay } },
});
// The needle looks the same after half a turn, so it ends there and goes back to 0 unseen.
const needle: Variants = {
  normal: { rotate: 0, transition: { duration: 0 } },
  animate: { rotate: [0, 190, 172, 180], transition: { duration: 1, ease: "easeInOut", times: [0, 0.5, 0.78, 1] } },
};
const bar: Variants = {
  normal: { scaleY: 1 },
  animate: (i: number) => ({ scaleY: [1, 0.45, 1.15, 1], transition: { duration: 0.5, ease: "easeInOut", times: [0, 0.35, 0.75, 1], delay: i * 0.07 } }),
};
const slide = (dx: number): Variants => ({
  normal: { x: 0 },
  animate: { x: [0, dx, dx * -0.2, 0], transition: { duration: 0.7, ease: "easeInOut", times: [0, 0.45, 0.8, 1] } },
});
const nudge: Variants = {
  normal: { x: 0 },
  animate: (dir: number) => ({ x: [0, dir * 2, dir * -0.5, 0], transition: { duration: 0.6, ease: "easeInOut", times: [0, 0.4, 0.75, 1] } }),
};

/** A rounded rectangle as a path, corner by corner as an SVG `<rect rx>` draws it. */
export const roundedRect = (x: number, y: number, w: number, h: number, r: number): string =>
  `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 -${r} ${r}h-${w - 2 * r}a${r} ${r} 0 0 1 -${r} -${r}v-${h - 2 * r}a${r} ${r} 0 0 1 ${r} -${r}z`;

// Tabler's own paths (palette, sun, moon, volume, repeat, compass, waveform), in Tabler's order.
const PALETTE: Shape = [{
  v: sway, o: at(12, 12), parts: [
    { d: "M12 21a9 9 0 0 1 0 -18c4.97 0 9 3.582 9 8c0 1.06 -.474 2.078 -1.318 2.828c-.844 .75 -1.989 1.172 -3.182 1.172h-2.5a2 2 0 0 0 -1 3.75a1.3 1.3 0 0 1 -1 2.25" },
    { d: "M7.5 10.5a1 1 0 1 0 2 0a1 1 0 1 0 -2 0", v: dab, custom: 0, o: CENTRE },
    { d: "M11.5 7.5a1 1 0 1 0 2 0a1 1 0 1 0 -2 0", v: dab, custom: 1, o: CENTRE },
    { d: "M15.5 10.5a1 1 0 1 0 2 0a1 1 0 1 0 -2 0", v: dab, custom: 2, o: CENTRE },
  ],
}];
const SUN: Shape = [{
  v: turn, o: at(12, 12), parts: [
    { d: "M8 12a4 4 0 1 0 8 0a4 4 0 1 0 -8 0", v: swell, o: at(12, 12) },
    { d: "M3 12h1m8 -9v1m8 8h1m-9 8v1m-6.4 -15.4l.7 .7m12.1 -.7l-.7 .7m0 11.4l.7 .7m-12.1 -.7l-.7 .7", v: dim },
  ],
}];
const MOON: Shape = [
  { d: "M12 3c.132 0 .263 0 .393 0a7.5 7.5 0 0 0 7.92 12.446a9 9 0 1 1 -8.313 -12.454l0 .008", v: rock, o: at(12, 12) },
];
const VOLUME: Shape = [
  { d: "M15 8a5 5 0 0 1 0 8", v: push(1.5, 0.1) },
  { d: "M17.7 5a9 9 0 0 1 0 14", v: push(0.9, 0.2) },
  { d: "M6 15h-2a1 1 0 0 1 -1 -1v-4a1 1 0 0 1 1 -1h2l3.5 -4.5a.8 .8 0 0 1 1.5 .5v14a.8 .8 0 0 1 -1.5 .5l-3.5 -4.5", v: cone, o: at(6.5, 12) },
];
const REPEAT: Shape = [
  { d: "M4 12v-3a3 3 0 0 1 3 -3h13m-3 -3l3 3l-3 3", v: push(1.5) },
  { d: "M20 12v3a3 3 0 0 1 -3 3h-13m3 3l-3 -3l3 -3", v: push(-1.5) },
];
const COMPASS: Shape = [
  { d: "M8 16l2 -6l6 -2l-2 6l-6 2", v: needle, o: at(12, 12) },
  { d: "M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0" },
  { d: "M12 3l0 2" },
  { d: "M12 19l0 2" },
  { d: "M3 12l2 0" },
  { d: "M19 12l2 0" },
];
const WAVEFORM: Shape = [
  { d: "M4 10.5v3", v: bar, custom: 0, o: at(4, 12) },
  { d: "M8 7v10", v: bar, custom: 1, o: at(8, 12) },
  { d: "M12 8v8", v: bar, custom: 2, o: at(12, 12) },
  { d: "M16 4v16", v: bar, custom: 3, o: at(16, 12) },
  { d: "M20 10v4", v: bar, custom: 4, o: at(20, 12) },
];
// The app's own panel glyphs (lib/panelIcons.tsx), with the same numbers: the bar slides towards the page and back.
const FRAME = roundedRect(2.75, 4.75, 18.5, 14.5, 4);
const PANEL_LEFT: Shape = [{ d: FRAME }, { d: roundedRect(5.6, 7.6, 3.8, 8.8, 1.4), fill: true, v: slide(3) }];
const PANEL_RIGHT: Shape = [{ d: FRAME }, { d: roundedRect(14.6, 7.6, 3.8, 8.8, 1.4), fill: true, v: slide(-3) }];
const SPLIT: Shape = [
  { d: FRAME },
  { v: slide(-3), parts: [{ d: "M12.75 4.75v14.5" }, { d: "M15.5 9.25h3M15.5 12h3M15.5 14.75h3" }] },
];

/** The animated glyph of each icon the top bar shows, by the icon it replaces. */
export const BAR_ICON_SHAPES: ReadonlyMap<AppIcon, Shape> = new Map<AppIcon, Shape>([
  [Palette, PALETTE], [Sun, SUN], [Moon, MOON], [Volume2, VOLUME], [Repeat, REPEAT], [Compass, COMPASS], [AudioWaveform, WAVEFORM],
  [PanelLeft, PANEL_LEFT], [PanelRight, PANEL_RIGHT], [SplitView, SPLIT], [SettingsIcon, NAV_ICON_SHAPES["/settings"]], [Search, SEARCH_SHAPE],
]);

/** An icon the bar has no shape for, moved whole: 2 px towards `dir` and back. */
const NudgedIcon = forwardRef<NavIconHandle, { dir: -1 | 1; children: ReactNode }>(function NudgedIcon({ dir, children }, ref) {
  const controls = useAnimationControls();
  const still = useReducedMotionConfig();
  useImperativeHandle(ref, () => ({
    play: () => { if (!still) void controls.start("animate"); },
    rest: () => { void controls.start("normal"); },
  }), [controls, still]);
  return (
    <LazyMotion features={domMin} strict>
      <m.span className="inline-flex" variants={nudge} custom={dir} initial="normal" animate={controls}>{children}</m.span>
    </LazyMotion>
  );
});

/** One top-bar glyph: `icon` drawn animated where the bar has its shape, else the icon itself, nudged towards `nudge`. */
export const BarIcon = forwardRef<NavIconHandle, { icon: AppIcon; className?: string; nudge?: -1 | 1 }>(function BarIcon({ icon: Icon, className, nudge: dir = 1 }, ref) {
  const shape = BAR_ICON_SHAPES.get(Icon);
  if (shape) return <AnimatedNavIcon ref={ref} shape={shape} className={className} />;
  return <NudgedIcon ref={ref} dir={dir}><Icon aria-hidden className={className} /></NudgedIcon>;
});

/** A button's way to play its glyph: `icon` is the BarIcon's ref, `hover` goes on the button, `play` into its click. */
export function useIconPlay() {
  const icon = useRef<NavIconHandle>(null);
  const play = () => icon.current?.play();
  return { icon, play, hover: { onMouseEnter: play, onMouseLeave: () => icon.current?.rest() } };
}
