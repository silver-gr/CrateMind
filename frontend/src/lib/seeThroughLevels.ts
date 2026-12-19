// How see-through each surface of the Mac app is (the owner, 2026-12-13: "add a slider for this in the settings window
// to dynamically change it … each one gets a value slider"). Pure: the levels as stored (Prefs.seeThrough, each the
// percent that shows through), and the CSS variables they become (written on <html> by useSeeThroughLevels in
// lib/seeThrough.ts; index.css reads them, and lib/seeThroughShapes.ts reads three of them back).

export interface SeeThroughLevels {
  /** The places that were solid: the page, the top deck panel, the mixer's ground (`--cm-see-through-solid`). */
  solid: number;
  /** The title bar (`--cm-see-through-top`). */
  title: number;
  /** Around the page: the side columns, a nav strip, the dock (`--cm-see-through-keep`). */
  columns: number;
  /** The Library's views strip and the bars under the facts row (`--cm-see-through-views`). */
  bar: number;
  /** Cards, fields, selects, tab tracks and table heads (the glass, the strong glass and the well). */
  cards: number;
  /** The lanes' screen (`--cm-wave-bg` under the see-through). */
  lanes: number;
  /** The lanes' screen with «Διαφανές πάνελ κυματομορφών» on: how much of the app's background shows (every host). */
  lanesClear: number;
}

/** Each value as it was tuned by hand before the sliders (the solid places' 15% is the owner's of 2026-12-13). */
export const SEE_THROUGH_DEFAULTS: SeeThroughLevels = { solid: 15, title: 88, columns: 40, bar: 96, cards: 40, lanes: 15, lanesClear: 55 };

/** The solid places stop at 90%: the older layers' strengths are divided by their share (index.css), never by 0. */
export const SOLID_MAX = 90;

const KEYS = Object.keys(SEE_THROUGH_DEFAULTS) as (keyof SeeThroughLevels)[];

/** A stored value as whole percents within range; anything missing or broken takes its default. */
export function normalizeSeeThrough(stored: unknown): SeeThroughLevels {
  const source = stored && typeof stored === "object" ? stored as Partial<Record<keyof SeeThroughLevels, unknown>> : {};
  const levels = { ...SEE_THROUGH_DEFAULTS };
  for (const key of KEYS) {
    const value = source[key];
    if (typeof value === "number" && Number.isFinite(value)) levels[key] = Math.round(Math.min(key === "solid" ? SOLID_MAX : 100, Math.max(0, value)));
  }
  return levels;
}

/**
 * From which values text gets hard to read. The page and the cards both at 30%: the owner's, from his tests of
 * 2026-12-19 (menus and popups over a busy page). The two upper ones, for one slider alone, are a judgement.
 */
export const READABILITY = { both: 30, solid: 50, cards: 60 } as const;

/** The warning under a slider whose value makes text hard to read. The sliders stay free: nothing is capped here. */
export function readabilityWarnings(input: SeeThroughLevels): Partial<Record<keyof SeeThroughLevels, string>> {
  const { solid, cards } = normalizeSeeThrough(input);
  const { both } = READABILITY;
  const pair = solid >= both && cards >= both
    ? `«Σελίδα» και «Κάρτες και πεδία» είναι μαζί στο ${both}% ή πάνω: μενού, κάρτες και αναδυόμενα πλαίσια διαβάζονται δύσκολα.` : undefined;
  const warnings: Partial<Record<keyof SeeThroughLevels, string>> = {};
  const page = pair ?? (solid >= READABILITY.solid ? `Από ${READABILITY.solid}% και πάνω, οι λίστες της σελίδας διαβάζονται δύσκολα.` : undefined);
  const card = pair ?? (cards >= READABILITY.cards ? `Από ${READABILITY.cards}% και πάνω, μενού και κάρτες διαβάζονται δύσκολα.` : undefined);
  if (page) warnings.solid = page;
  if (card) warnings.cards = card;
  return warnings;
}

const share = (percent: number) => 1 - percent / 100;
const text = (value: number) => String(Math.round(value * 1000) / 1000);

/**
 * The CSS variables of these levels: each the share of a surface's fill (or of the app's background) that stays. The
 * background's shares around the page are capped at the solid places' share, since the mask divides them by it: a
 * column cannot be more solid than the page. A vivid background keeps half the columns' share (as 0.3 to 0.6 before
 * the sliders), and an airy one keeps the columns' share over the title bar too.
 */
export function seeThroughVars(input: SeeThroughLevels): Record<string, string> {
  const levels = normalizeSeeThrough(input);
  const solid = share(levels.solid);
  const cap = (value: number) => Math.min(value, solid);
  const columns = share(levels.columns);
  return {
    "--cm-see-through-solid": text(solid),
    "--cm-see-through-top": text(cap(share(levels.title))),
    "--cm-see-through-keep": text(cap(columns)),
    "--cm-see-through-keep-vivid": text(cap(columns / 2)),
    "--cm-see-through-top-airy": text(cap(columns)),
    "--cm-see-through-views": text(cap(share(levels.bar))),
    "--cm-see-through-cards": text(share(levels.cards)),
    "--cm-see-through-lanes": text(share(levels.lanes)),
    "--cm-wave-clear": text(share(levels.lanesClear)),
  };
}
