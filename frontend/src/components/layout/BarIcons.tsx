import { forwardRef, useImperativeHandle, useRef, type ReactNode } from "react";
import { LazyMotion, domMin, m, useAnimationControls, useReducedMotionConfig, type Variants } from "motion/react";
import {
  Activity, ArrowBackUp, ArrowUpDown, AudioWaveform, ChartLine, Checklist, ClipboardCheck, Clusters, Compass, Copy, Download,
  HistoryIcon, Link2, List, ListCheck, ListFilter, ListMusic, ListPlus, Moon, Palette, PanelLeft, PanelRight, Pencil, Piano,
  Play, Plus, Puzzle, Repeat, Replace, Save, Scan, Search, SettingsIcon, SkipForward, SlidersHorizontal, Spline, SplitView,
  Sun, Tags, TextSpellcheck, Trash2, Volume2, Wrench, X, Zap, type AppIcon,
} from "../../lib/icons";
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
const pull = (dir: number): Variants => ({
  normal: { x: 0, y: 0 },
  animate: { x: [0, dir * 1.5, 0], y: [0, dir * -1.5, 0], transition: { duration: 0.5, ease: "easeInOut" } },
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

// The Library's view switcher, panel toggles and floating controls. The paths are Tabler's.
const squeeze: Variants = {
  normal: { scaleX: 1 },
  animate: (i: number) => ({ scaleX: [1, 0.55, 1], transition: { duration: 0.46, ease: "easeInOut", delay: i * 0.09 } }),
};
const pianoKey: Variants = {
  normal: { scaleY: 1 },
  animate: (i: number) => ({ scaleY: [1, 1.26, 1], transition: { duration: 0.34, ease: "easeInOut", delay: i * 0.13 } }),
};
const flash: Variants = {
  normal: { opacity: 1, scale: 1 },
  animate: { opacity: [1, 0.25, 1, 1], scale: [1, 0.95, 1.16, 1], transition: { duration: 0.45, times: [0, 0.18, 0.36, 1] } },
};
const trace = (length: number): Variants => ({
  normal: { strokeDashoffset: 0 },
  animate: { strokeDashoffset: [0, -length, 0], transition: { duration: 0.62, ease: "easeInOut", times: [0, 0.23, 1] } },
});
const rewind: Variants = {
  normal: { rotate: 0 },
  animate: { rotate: [0, -70, 8, 0], transition: { duration: 0.58, ease: "easeInOut" } },
};
const scanLine: Variants = {
  normal: { y: 0 },
  animate: { y: [0, -4, 4, 0], transition: { duration: 0.7, ease: "easeInOut", times: [0, 0.25, 0.7, 1] } },
};

const LIST: Shape = [
  { d: "M9 6l11 0", v: squeeze, custom: 0, o: at(9, 6) },
  { d: "M9 12l11 0", v: squeeze, custom: 1, o: at(9, 12) },
  { d: "M9 18l11 0", v: squeeze, custom: 2, o: at(9, 18) },
  { d: "M5 6l0 .01" },
  { d: "M5 12l0 .01" },
  { d: "M5 18l0 .01" },
];
const PIANO: Shape = [
  { d: "M3 7a2 2 0 0 1 2 -2h14a2 2 0 0 1 2 2v10a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-10" },
  { d: "M9 19v-6" },
  { d: "M8 5v8h2v-8", v: pianoKey, custom: 0, o: at(9, 5) },
  { d: "M15 19v-6" },
  { d: "M14 5v8h2v-8", v: pianoKey, custom: 1, o: at(15, 5) },
];
const PUZZLE: Shape = [
  { d: "M4 7h3a1 1 0 0 0 1 -1v-1a2 2 0 0 1 4 0v1a1 1 0 0 0 1 1h3a1 1 0 0 1 1 1v3a1 1 0 0 0 1 1h1a2 2 0 0 1 0 4h-1a1 1 0 0 0 -1 1v3a1 1 0 0 1 -1 1h-3a1 1 0 0 1 -1 -1v-1a2 2 0 0 0 -4 0v1a1 1 0 0 1 -1 1h-3a1 1 0 0 1 -1 -1v-3a1 1 0 0 1 1 -1h1a2 2 0 0 0 0 -4h-1a1 1 0 0 1 -1 -1v-3a1 1 0 0 1 1 -1", v: rock, o: at(12, 12) },
];
const COPY: Shape = [
  { d: "M7 9.667a2.667 2.667 0 0 1 2.667 -2.667h8.666a2.667 2.667 0 0 1 2.667 2.667v8.666a2.667 2.667 0 0 1 -2.667 2.667h-8.666a2.667 2.667 0 0 1 -2.667 -2.667l0 -8.666", v: slide(2) },
  { d: "M4.012 16.737a2.005 2.005 0 0 1 -1.012 -1.737v-10c0 -1.1 .9 -2 2 -2h10c.75 0 1.158 .385 1.5 1" },
];
// «Λίστα αντικατάστασης»: the two boxes stay, each arrow runs towards the other box and back.
const REPLACE: Shape = [
  { d: "M3 4a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1l0 -4" },
  { d: "M15 16a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1l0 -4" },
  { d: "M21 11v-3a2 2 0 0 0 -2 -2h-6l3 3m0 -6l-3 3", v: slide(-1.5) },
  { d: "M3 13v3a2 2 0 0 0 2 2h6l-3 -3m0 6l3 -3", v: slide(1.5) },
];
const BOLT: Shape = [
  { d: "M13 3l0 7l6 0l-8 11l0 -7l-6 0l8 -11", v: flash, o: at(12, 12) },
];
const SPELLCHECK: Shape = [
  { d: "M5 15v-7.5a3.5 3.5 0 0 1 7 0v7.5" },
  { d: "M5 10h7" },
  { d: "M10 18l3 3l7 -7", v: trace(15), dash: 15 },
];
const TAGS: Shape = [
  { v: sway, o: at(7, 10), parts: [
    { d: "M3 8v4.172a2 2 0 0 0 .586 1.414l5.71 5.71a2.41 2.41 0 0 0 3.408 0l3.592 -3.592a2.41 2.41 0 0 0 0 -3.408l-5.71 -5.71a2 2 0 0 0 -1.414 -.586h-4.172a2 2 0 0 0 -2 2" },
    { d: "M7 10h-.01" },
  ] },
  { d: "M18 19l1.592 -1.592a4.82 4.82 0 0 0 0 -6.816l-4.592 -4.592" },
];
const CLUSTERS: Shape = [
  { d: "M3 16a3 3 0 1 0 6 0a3 3 0 1 0 -6 0", v: bar, custom: 1, o: at(6, 16) },
  { d: "M14 19a2 2 0 1 0 4 0a2 2 0 1 0 -4 0", v: bar, custom: 2, o: at(16, 19) },
  { d: "M10 7.5a4.5 4.5 0 1 0 9 0a4.5 4.5 0 1 0 -9 0", v: bar, custom: 0, o: at(14.5, 7.5) },
];
const CHART_LINE: Shape = [
  { d: "M4 19l16 0" },
  { d: "M4 15l4 -6l4 2l4 -5l4 4", v: trace(25), dash: 25 },
];
const ACTIVITY: Shape = [
  { d: "M3 12h4l3 8l4 -16l3 8h4", v: trace(43), dash: 43 },
];
const HISTORY: Shape = [
  { d: "M12 8l0 4l2 2", v: rewind, o: at(12, 12) },
  { d: "M3.05 11a9 9 0 1 1 .5 4m-.5 5v-5h5" },
];
const FILTER_LINES: Shape = [
  { d: "M4 6h16", v: squeeze, custom: 0, o: at(12, 6) },
  { d: "M6 12h12", v: squeeze, custom: 1, o: at(12, 12) },
  { d: "M9 18h6", v: squeeze, custom: 2, o: at(12, 18) },
];
const WRENCH: Shape = [
  { d: "M7 10h3v-3l-3.5 -3.5a6 6 0 0 1 8 8l6 6a2 2 0 0 1 -3 3l-6 -6a6 6 0 0 1 -8 -8l3.5 3.5", v: turn, o: at(9, 9) },
];
const SCAN: Shape = [
  { d: "M5 12h14", v: scanLine },
  { d: "M3 7v-2a2 2 0 0 1 2 -2h2" },
  { d: "M3 17v2a2 2 0 0 0 2 2h2" },
  { d: "M17 3h2a2 2 0 0 1 2 2v2" },
  { d: "M17 21h2a2 2 0 0 0 2 -2v-2" },
];
const SAVE: Shape = [
  { d: "M6 4h10l4 4v10a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2v-12a2 2 0 0 1 2 -2" },
  { d: "M10 14a2 2 0 1 0 4 0a2 2 0 1 0 -4 0", v: swell, o: at(12, 14) },
  { d: "M14 4l0 4l-6 0l0 -4", v: bar, custom: 0, o: at(11, 4) },
];

// A plus looks the same after a quarter turn, so it ends there and goes back to 0 unseen (as the compass needle).
const quarter: Variants = {
  normal: { rotate: 0, transition: { duration: 0 } },
  animate: { rotate: [0, 100, 86, 90], transition: { duration: 0.5, ease: "easeInOut", times: [0, 0.55, 0.8, 1] } },
};
const PLUS: Shape = [
  { d: "M12 5l0 14", v: quarter, o: CENTRE },
  { d: "M5 12l14 0", v: quarter, o: CENTRE },
];
// The link's two halves pull apart along the link and close again.
const LINK: Shape = [
  { d: "M9 15l6 -6" },
  { d: "M11 6l.463 -.536a5 5 0 0 1 7.071 7.072l-.534 .464", v: pull(1) },
  { d: "M13 18l-.397 .534a5.068 5.068 0 0 1 -7.127 0a4.972 4.972 0 0 1 0 -7.071l.524 -.463", v: pull(-1) },
];

// Set actions and mix controls. Keep the Tabler geometry while adapting the AnimateIcons motion to its parts.
const listRow: Variants = {
  normal: { scaleX: 1 },
  animate: (i: number) => ({ scaleX: [1, 0.7, 1], transition: { duration: 0.5, ease: "easeInOut", delay: i * 0.1 } }),
};
const quarterSwell: Variants = {
  normal: { rotate: 0, scale: 1, transition: { duration: 0 } },
  animate: { rotate: [0, 90], scale: [1, 1.2, 1], transition: { duration: 0.5, ease: "easeInOut" } },
};
const LIST_PLUS: Shape = [
  { d: "M19 8h-14", v: listRow, custom: 0, o: at(5, 8) },
  { d: "M5 12h9", v: listRow, custom: 1, o: at(5, 12) },
  { d: "M11 16h-6", v: listRow, custom: 2, o: at(5, 16) },
  { v: quarterSwell, o: at(18, 16), parts: [{ d: "M15 16h6" }, { d: "M18 13v6" }] },
];
const write: Variants = {
  normal: { rotate: 0 },
  animate: { rotate: [0, -4.5, 4, -2, 0], transition: { duration: 0.7, ease: "easeInOut" } },
};
const PENCIL: Shape = [{
  v: write, o: at(4, 20), parts: [
    { d: "M4 20h4l10.5 -10.5a2.828 2.828 0 1 0 -4 -4l-10.5 10.5v4" },
    { d: "M13.5 6.5l4 4" },
  ],
}];
const drawSpline: Variants = {
  normal: { pathLength: 1, opacity: 1 },
  animate: { pathLength: [0, 1], opacity: [0, 1], transition: { delay: 0.3, duration: 0.8, ease: "easeOut" } },
};
const SPLINE: Shape = [
  { d: "M17 4a1 1 0 0 1 1 -1h2a1 1 0 0 1 1 1v2a1 1 0 0 1 -1 1h-2a1 1 0 0 1 -1 -1l0 -2" },
  { d: "M3 18a1 1 0 0 1 1 -1h2a1 1 0 0 1 1 1v2a1 1 0 0 1 -1 1h-2a1 1 0 0 1 -1 -1l0 -2" },
  { d: "M17 5c-6.627 0 -12 5.373 -12 12", v: drawSpline },
];
const moveArrow = (y: number): Variants => ({
  normal: { y: 0 },
  animate: { y: [0, y, 0], transition: { duration: 0.6, ease: "easeInOut" } },
});
const ARROW_UP_DOWN: Shape = [
  { v: moveArrow(-3), parts: [{ d: "M7 3l0 18" }, { d: "M10 6l-3 -3l-3 3" }] },
  { v: moveArrow(3), parts: [{ d: "M20 18l-3 3l-3 -3" }, { d: "M17 21l0 -18" }] },
];
const drawCheck = (delay: number): Variants => ({
  normal: { pathLength: 1, opacity: 1 },
  animate: { pathLength: [0, 1], opacity: [0, 1], transition: { duration: 0.4, ease: "easeOut", delay } },
});
const CHECKLIST: Shape = [
  { d: "M9.615 20h-2.615a2 2 0 0 1 -2 -2v-12a2 2 0 0 1 2 -2h8a2 2 0 0 1 2 2v8" },
  { d: "M14 19l2 2l4 -4", v: drawCheck(0.15) },
  { d: "M9 8h4", v: squeeze, custom: 0, o: at(9, 8) },
  { d: "M9 12h2", v: squeeze, custom: 1, o: at(9, 12) },
];
const LIST_CHECK: Shape = [
  { d: "M3.5 5.5l1.5 1.5l2.5 -2.5", v: drawCheck(0.15) },
  { d: "M3.5 11.5l1.5 1.5l2.5 -2.5", v: drawCheck(0.25) },
  { d: "M3.5 17.5l1.5 1.5l2.5 -2.5", v: drawCheck(0.35) },
  { d: "M11 6l9 0", v: listRow, custom: 0, o: at(11, 6) },
  { d: "M11 12l9 0", v: listRow, custom: 1, o: at(11, 12) },
  { d: "M11 18l9 0", v: listRow, custom: 2, o: at(11, 18) },
];
const downloadArrow: Variants = {
  normal: { y: 0, opacity: 1 },
  animate: { y: [0, 4, -4, 0], opacity: [1, 0, 0, 1], transition: { duration: 0.8, ease: "easeInOut", times: [0, 0.4, 0.5, 1] } },
};
const tray: Variants = {
  normal: { y: 0 },
  animate: { y: [0, 0, 1, 0], transition: { duration: 0.8, ease: "easeInOut", times: [0, 0.75, 0.9, 1] } },
};
const DOWNLOAD: Shape = [
  { d: "M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2 -2v-2", v: tray },
  { v: downloadArrow, parts: [{ d: "M7 11l5 5l5 -5" }, { d: "M12 4l0 12" }] },
];
const lid: Variants = {
  normal: { rotate: 0 },
  animate: { rotate: [0, -24, -24, 0], transition: { duration: 0.9, ease: "easeInOut", times: [0, 0.2, 0.55, 1] } },
};
const bin: Variants = {
  normal: { scaleY: 1, y: 0 },
  animate: { scaleY: [1, 1, 0.94, 1], y: [0, 0, 1, 0], transition: { duration: 0.9, ease: "easeOut", times: [0, 0.55, 0.75, 1] } },
};
const binBars: Variants = {
  normal: { y: 0, opacity: 1 },
  animate: { y: [0, 5, 5, 0], opacity: [1, 0, 0, 1], transition: { duration: 0.9, ease: "easeInOut", times: [0, 0.35, 0.6, 1] } },
};
const TRASH: Shape = [
  { v: lid, o: at(4, 7), parts: [{ d: "M4 7l16 0" }, { d: "M9 7v-3a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v3" }] },
  { v: binBars, parts: [{ d: "M10 11l0 6" }, { d: "M14 11l0 6" }] },
  { d: "M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2 -2l1 -12", v: bin, o: at(12, 7) },
];
const SKIP_FORWARD: Shape = [
  { d: "M4 5v14l12 -7l-12 -7", v: push(1.5) },
  { d: "M20 5l0 14", v: push(0.8, 0.1) },
];
const sliderTrack: Variants = {
  normal: { opacity: 1 },
  animate: { opacity: [1, 0.6, 1], transition: { duration: 0.6, ease: "easeInOut" } },
};
const knob: Variants = {
  normal: { x: 0 },
  animate: (i: number) => ({ x: [0, i === 1 ? 3 : -2, 0], transition: { duration: 0.7, ease: "easeInOut", delay: i * 0.05 } }),
};
const SLIDERS: Shape = [
  { d: "M12 6a2 2 0 1 0 4 0a2 2 0 1 0 -4 0", v: knob, custom: 0 },
  { v: sliderTrack, parts: [{ d: "M4 6l8 0" }, { d: "M16 6l4 0" }] },
  { d: "M6 12a2 2 0 1 0 4 0a2 2 0 1 0 -4 0", v: knob, custom: 1 },
  { v: sliderTrack, parts: [{ d: "M4 12l2 0" }, { d: "M10 12l10 0" }] },
  { d: "M15 18a2 2 0 1 0 4 0a2 2 0 1 0 -4 0", v: knob, custom: 2 },
  { v: sliderTrack, parts: [{ d: "M4 18l11 0" }, { d: "M19 18l1 0" }] },
];
const undo: Variants = {
  normal: { rotate: 0 },
  animate: { rotate: [0, -12, 3, 0], transition: { duration: 0.7, ease: "easeInOut", times: [0, 0.35, 0.7, 1] } },
};
const ARROW_BACK_UP: Shape = [{
  v: undo, o: at(5, 10), parts: [{ d: "M9 14l-4 -4l4 -4" }, { d: "M5 10h11a4 4 0 1 1 0 8h-1" }],
}];
const launch: Variants = {
  normal: { x: 0, scale: 1 },
  animate: { x: [0, 3, -0.6, 0], scale: [1, 1.1, 1, 1], transition: { duration: 0.6, ease: "easeInOut", times: [0, 0.4, 0.75, 1] } },
};
const PLAY: Shape = [{ d: "M7 4v16l13 -8l-13 -8", v: launch, o: CENTRE }];
const CROSS: Shape = [{
  v: quarterSwell, o: at(12, 12), parts: [{ d: "M18 6l-12 12" }, { d: "M6 6l12 12" }],
}];

/** Animated glyphs by the stationary icon they replace. */
export const BAR_ICON_SHAPES: ReadonlyMap<AppIcon, Shape> = new Map<AppIcon, Shape>([
  [Palette, PALETTE], [Sun, SUN], [Moon, MOON], [Volume2, VOLUME], [Repeat, REPEAT], [Compass, COMPASS], [AudioWaveform, WAVEFORM],
  [PanelLeft, PANEL_LEFT], [PanelRight, PANEL_RIGHT], [SplitView, SPLIT], [SettingsIcon, NAV_ICON_SHAPES["/settings"]], [Search, SEARCH_SHAPE],
  [List, LIST], [Piano, PIANO], [Puzzle, PUZZLE], [Copy, COPY], [Replace, REPLACE], [Zap, BOLT],
  [TextSpellcheck, SPELLCHECK], [Tags, TAGS], [Clusters, CLUSTERS], [ChartLine, CHART_LINE], [Activity, ACTIVITY],
  [HistoryIcon, HISTORY], [ClipboardCheck, NAV_ICON_SHAPES["/tag"]], [ListMusic, NAV_ICON_SHAPES["/sets"]], [ListFilter, FILTER_LINES], [Wrench, WRENCH], [Scan, SCAN], [Save, SAVE],
  [Plus, PLUS], [Link2, LINK],
  [ListPlus, LIST_PLUS], [Pencil, PENCIL], [Spline, SPLINE], [ArrowUpDown, ARROW_UP_DOWN], [Checklist, CHECKLIST],
  [ListCheck, LIST_CHECK], [Download, DOWNLOAD], [Trash2, TRASH], [SkipForward, SKIP_FORWARD], [SlidersHorizontal, SLIDERS],
  [ArrowBackUp, ARROW_BACK_UP], [Play, PLAY], [X, CROSS],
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

const recPulse: Variants = {
  normal: { scale: 1, opacity: 0.7 },
  animate: { scale: [1, 1.6, 0.9, 1], opacity: [0.7, 1, 0.7], transition: { duration: 0.6, ease: "easeInOut" } },
};

/** The idle REC button's dot, played once on hover. */
export const RecDot = forwardRef<NavIconHandle>(function RecDot(_, ref) {
  const controls = useAnimationControls();
  const still = useReducedMotionConfig();
  useImperativeHandle(ref, () => ({
    play: () => { if (!still) void controls.start("animate"); },
    rest: () => { void controls.start("normal"); },
  }), [controls, still]);
  return (
    <LazyMotion features={domMin} strict>
      <m.span aria-hidden className="size-[8px] shrink-0 rounded-full bg-cm-rose"
        variants={recPulse} initial="normal" animate={controls} />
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
