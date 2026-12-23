/** The see-through look of «Μία οθόνη» in numbers: one value, 0 to 100, moves every surface. Pure. */
import type { CSSProperties } from "react";
import type { SectionKind } from "../../lib/trackStructure";

/** The calm ones of the app's backgrounds; the strong ones have «Οπτικά», where no text lies over them. */
export const SCENES = ["threads", "scanner", "quiet-drift", "quiet", "waves", "line-spiral", "soft-aurora", "aurora", "prismatic-burst-prism"] as const;
export type SceneId = (typeof SCENES)[number];
/** Plain CSS: nothing is drawn. */
export const isQuietScene = (scene: SceneId): boolean => scene === "quiet" || scene === "quiet-drift";
export interface OneLook {
  id: "glass" | "solid";
  scene: SceneId;
  /** How much shows through: at 50 each surface stands where it was tuned by hand. */
  lv: number;
  /** His emblem behind the lists. */
  mark: boolean;
  /** The lit edge of a deck that plays. */
  edge: boolean;
  /** The scene follows the part of the track that is heard. */
  music: boolean;
  move: "always" | "playing" | "never";
}

/** What shows of the ground behind each surface, in percent, at 50 and at 100. */
export const THROUGH = { title: [65, 100], head: [55, 96], deck: [40, 78], list: [15, 48], card: [40, 62], lane: [15, 42] } as const;
type Surface = keyof typeof THROUGH;
export function through(lv: number): Record<Surface, number> {
  const of = ([half, full]: readonly [number, number]) => Math.round(lv <= 50 ? half * lv / 50 : half + (full - half) * (lv - 50) / 50);
  return Object.fromEntries(Object.entries(THROUGH).map(([key, pair]) => [key, of(pair)])) as Record<Surface, number>;
}

/**
 * How dark the scene is made under what is read there: against what shows through, from corner to corner. Even a white window behind,
 * of which the Mac's material leaves a grey of 160, keeps the quiet words at 4.5 to 1 up to `WHITE_FROM`.
 */
export const DIMS: Record<"title" | "head" | "deck" | "list", readonly (readonly [number, number])[]> = {
  title: [[0, .66], [65, .3], [86, .3], [100, .16]],
  head: [[0, .66], [55, .48], [96, .2], [100, .16]],
  deck: [[0, .74], [40, .48], [78, .24], [100, .1]],
  list: [[0, .8], [15, .55], [48, .32], [100, .1]],
};
export const WHITE_FROM = 75;
function dim(shows: number, corners: readonly (readonly [number, number])[]): number {
  const to = corners.findIndex(([at]) => shows <= at), [x1, y1] = corners[Math.max(0, to - 1)], [x2, y2] = corners[to];
  return x2 === x1 ? y1 : Math.round((y1 + (y2 - y1) * (shows - x1) / (x2 - x1)) * 1000) / 1000;
}

/** `--one-fill-…`: the share of its ground a surface keeps, over the desktop; `--one-dim-…`: of the dark over the scene. */
export function lookVars({ lv }: Pick<OneLook, "lv">): CSSProperties {
  const shows = through(lv);
  return Object.fromEntries([
    ...Object.entries(shows).map(([key, percent]) => [`--one-fill-${key}`, String((100 - percent) / 100)]),
    ...Object.entries(DIMS).map(([key, corners]) => [`--one-dim-${key}`, String(dim(shows[key as keyof typeof DIMS], corners))]),
  ]) as CSSProperties;
}

const oneOf = <T,>(value: unknown, all: readonly T[], other: T): T => all.find(one => one === value) ?? other;

/**
 * Until he chooses here, the screen looks as he has today's design: its background, when it is one of the calm ones, and as much of the
 * desktop as his page lets through. `page`: `seeThrough.solid`, whose own default of 15 is the 50 here.
 */
export function firstLook(background: string, page: number): OneLook {
  const [half, full] = THROUGH.list, lv = page <= half ? 50 * page / half : 50 + 50 * (page - half) / (full - half);
  return { id: "glass", scene: oneOf<SceneId>(background, SCENES, "scanner"), lv: Math.round(Math.max(20, Math.min(80, lv))), mark: true, edge: true, music: true, move: "always" };
}

/** As stored in `Prefs.one.look`; what is missing or broken falls back by itself. */
export function readLook(stored: unknown, first: OneLook): OneLook {
  const own = (typeof stored === "object" && stored !== null ? stored : {}) as Partial<Record<keyof OneLook, unknown>>;
  return {
    id: oneOf(own.id, ["glass", "solid"] as const, first.id), scene: oneOf<SceneId>(own.scene, SCENES, first.scene),
    lv: typeof own.lv === "number" && Number.isFinite(own.lv) ? Math.round(Math.max(0, Math.min(100, own.lv))) : first.lv,
    mark: typeof own.mark === "boolean" ? own.mark : first.mark, edge: typeof own.edge === "boolean" ? own.edge : first.edge,
    music: typeof own.music === "boolean" ? own.music : first.music, move: oneOf(own.move, ["always", "playing", "never"] as const, first.move),
  };
}

// ---- What the scene hears --------------------------------------------------------------------------------------------------

/** How high the lines of Threads stand in each part of a track, and how bright any scene is. */
const MOODS: Record<SectionKind, readonly [swell: number, light: number]> = {
  intro: [.7, .76], outro: [.7, .76], groove: [.95, .9], main: [1, .92], drop: [1.4, 1], break: [.5, .62], breakdown: [.45, .56], buildup: [1.2, 1],
};
/** `null`: nothing plays, or its parts are not known. */
export function moodOf(part: SectionKind | null): { swell: number; light: number } {
  const [swell, light] = part ? MOODS[part] : [.85, .84];
  return { swell, light };
}
