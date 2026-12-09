// «Ρολόι βραδιάς» in Set Builder: the DJ gives the set a start time ("02:00") and, if he likes, the end of his slot; every
// row then shows the clock time it starts at, from the tracks' lengths less a mix overlap per transition, and the set's
// end says how it sits against the slot. While a deck plays a row of the set, that row says how far ahead or behind the
// plan he is. Pure: the plan is kept per set in the preferences (`Prefs.setClocks`); nothing here reads a deck.
import { AUDIBLE_GAIN } from "./playHistory";
import type { DeckId } from "./player";
import type { SetClockPlan } from "./prefs";

const DAY = 86_400;
/** How many sets keep a plan; the oldest is dropped (the preferences blob must stay small). */
export const SET_CLOCKS_MAX = 40;
/** The mix overlap choices, in seconds (0: the tracks follow end to start). */
export const OVERLAP_CHOICES = [0, 15, 30, 45, 60, 90, 120] as const;
/** Further off the plan than this, a row says nothing: a set rehearsed at home at another hour is not "11 hours late". */
export const DRIFT_SHOWN_MAX_S = 90 * 60;
/** Within this, a row reads «στην ώρα». */
export const ON_TIME_S = 30;

/** "02:00", "2:00", "2.00", "0200", "200" → minutes after midnight; null for anything else. */
export function parseClock(text: string): number | null {
  const value = text.trim();
  const match = /^(\d{1,2})[:.](\d{2})$/.exec(value) ?? /^(\d{1,2})(\d{2})$/.exec(value);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  return hours < 24 && minutes < 60 ? hours * 60 + minutes : null;
}

/** Seconds of the day (any number, wrapped round midnight) → "HH:MM", to the nearest minute. */
export function clockText(seconds: number): string {
  const minutes = ((Math.round(seconds / 60) % 1440) + 1440) % 1440;
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

/** A stored plan for `setId`, checked whole; null when there is none or it is not a valid plan. */
export function planFor(plans: unknown, setId: number | null): SetClockPlan | null {
  if (setId === null || !Array.isArray(plans)) return null;
  const plan = plans.find(item => (item as SetClockPlan | null)?.setId === setId) as SetClockPlan | undefined;
  if (!plan || typeof plan.start !== "string" || parseClock(plan.start) === null) return null;
  const end = typeof plan.end === "string" && parseClock(plan.end) !== null ? plan.end : null;
  const overlap = typeof plan.overlap === "number" && Number.isFinite(plan.overlap) && plan.overlap >= 0 && plan.overlap <= 600
    ? plan.overlap : 0;
  return { setId, start: plan.start, end, overlap };
}

/** The stored list with `plan` first (null removes the set's plan), at most `SET_CLOCKS_MAX` long; invalid rows dropped. */
export function withPlan(plans: unknown, setId: number, plan: Omit<SetClockPlan, "setId"> | null): SetClockPlan[] {
  const rest = (Array.isArray(plans) ? plans : [])
    .map(item => planFor([item], (item as SetClockPlan | null)?.setId ?? null))
    .filter((item): item is SetClockPlan => item !== null && item.setId !== setId);
  return (plan ? [{ ...plan, setId }, ...rest] : rest).slice(0, SET_CLOCKS_MAX);
}

export type ClockRow = {
  /** Seconds from the set's start to this row's start. */
  offset: number;
  /** Its start on the clock, "HH:MM". */
  time: string;
  /** A row before it has no length (counted as 0), so the time is a lower bound. */
  approx: boolean;
};

export type SlotState = { kind: "over" | "under" | "on"; minutes: number; text: string };

export type SetClock = {
  rows: ClockRow[];
  /** Seconds from the start to the set's end. */
  length: number;
  end: string;
  approx: boolean;
  /** Tracks without a length (counted as 0). */
  unknown: number;
  slot: SlotState | null;
};

const minutesText = (n: number) => `${n} ${n === 1 ? "λεπτό" : "λεπτά"}`;

/**
 * The plan's times: each row starts where the one before started plus its length, less the overlap of the mix between
 * them (never more than either track's length). A track without a length counts as 0 and marks every later time «≈».
 * The slot end may lie after midnight («02:00» to «04:00», or «23:30» to «01:00»): an end at or before the start is the
 * next day's.
 */
export function setClock(durations: readonly (number | null | undefined)[], plan: Pick<SetClockPlan, "start" | "end" | "overlap">): SetClock | null {
  const startMin = parseClock(plan.start);
  if (startMin === null) return null;
  const start = startMin * 60;
  const overlap = Math.max(0, plan.overlap);
  const rows: ClockRow[] = [];
  let offset = 0;
  let approx = false;
  let unknown = 0;
  const lengthOf = (raw: number | null | undefined) => (typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? raw : null);
  durations.forEach((raw, i) => {
    rows.push({ offset, time: clockText(start + offset), approx });
    const length = lengthOf(raw);
    if (length === null) { unknown += 1; approx = true; }
    // The mix into a track without a length is unknown too: it counts as 0 (so the set never gets shorter than the
    // tracks before it), and that track's start is «≈» when an overlap could have applied.
    const hasNext = i + 1 < durations.length;
    const next = hasNext ? lengthOf(durations[i + 1]) : null;
    if (hasNext && next === null && Math.min(overlap, length ?? 0) > 0) approx = true;
    const mix = hasNext ? Math.min(overlap, length ?? 0, next ?? 0) : 0;
    offset += (length ?? 0) - mix;
  });
  const endMin = plan.end ? parseClock(plan.end) : null;
  let slot: SlotState | null = null;
  if (endMin !== null && durations.length > 0) {
    const slotLength = ((endMin - startMin + 1440) % 1440 || 1440) * 60;
    const minutes = Math.round((offset - slotLength) / 60);
    slot = minutes > 0 ? { kind: "over", minutes, text: `+${minutesText(minutes)} μετά το τέλος του slot` }
      : minutes < 0 ? { kind: "under", minutes: -minutes, text: `${minutesText(-minutes)} πριν από το τέλος του slot` }
      : { kind: "on", minutes: 0, text: "Τελειώνει με το τέλος του slot" };
  }
  return { rows, length: offset, end: clockText(start + offset), approx, unknown, slot };
}

export type Drift = { seconds: number; text: string; tone: "on" | "ahead" | "behind" };

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/**
 * How far the deck is from the plan: the plan has the row at `position` seconds at (start + row offset + position);
 * the clock says `nowSeconds` (seconds of the local day). Positive = behind the plan (late). Taken round midnight, so a
 * set planned from 23:30 works on either side of it. Null when it is more than `DRIFT_SHOWN_MAX_S` off.
 */
export function drift(startText: string, rowOffset: number, position: number, nowSeconds: number): Drift | null {
  const startMin = parseClock(startText);
  if (startMin === null || !Number.isFinite(position)) return null;
  const planned = startMin * 60 + rowOffset + position;
  let diff = ((nowSeconds - planned) % DAY + DAY) % DAY;
  if (diff > DAY / 2) diff -= DAY;
  if (Math.abs(diff) > DRIFT_SHOWN_MAX_S) return null;
  if (Math.abs(diff) < ON_TIME_S) return { seconds: diff, text: "στην ώρα", tone: "on" };
  return diff > 0
    ? { seconds: diff, text: `πίσω ${mmss(diff)}`, tone: "behind" }
    : { seconds: diff, text: `μπροστά ${mmss(-diff)}`, tone: "ahead" };
}

/** The row a playing track stands for: the one of its rows whose plan is nearest now (a track may be in the set twice). */
export function playingRow(trackIds: readonly number[], trackId: number, clock: SetClock, startText: string, position: number,
  nowSeconds: number): { index: number; drift: Drift } | null {
  let best: { index: number; drift: Drift } | null = null;
  trackIds.forEach((id, index) => {
    if (id !== trackId || !clock.rows[index]) return;
    const value = drift(startText, clock.rows[index].offset, position, nowSeconds);
    if (value && (!best || Math.abs(value.seconds) < Math.abs(best.drift.seconds))) best = { index, drift: value };
  });
  return best;
}

/** One deck at one tick, for the drift: its registry's track, play state and gain on the master (1 for a single deck). */
export type DriftDeck = { deck: DeckId; trackId: number | null; playing: boolean; currentTime: number; gain: number };

/**
 * The deck the drift follows: of the playing decks that hold a track of the set, the one heard loudest on the master;
 * when none of them is heard (a set track cued at fader 0 while something else plays), the first that plays. Never a
 * deck that plays a track outside the set, so a cue on the other deck does not hide the chip.
 */
export function driftDeck(decks: readonly DriftDeck[], setTrackIds: readonly number[]): DriftDeck | null {
  const inSet = decks.filter(deck => deck.playing && deck.trackId !== null && setTrackIds.includes(deck.trackId));
  let best: DriftDeck | null = null;
  for (const deck of inSet) {
    if (deck.gain >= AUDIBLE_GAIN && (!best || deck.gain > best.gain)) best = deck;
  }
  return best ?? inSet[0] ?? null;
}

/** Seconds of the local day for a time in ms. */
export function secondsOfDay(ms: number): number {
  const date = new Date(ms);
  return date.getHours() * 3600 + date.getMinutes() * 60 + date.getSeconds() + date.getMilliseconds() / 1000;
}

/** An overlap choice's short label: «Χωρίς» for 0, «30″» for seconds, «1′» for whole minutes. */
export const overlapLabel = (seconds: number) => (seconds === 0 ? "Χωρίς" : seconds % 60 === 0 ? `${seconds / 60}′` : `${seconds}″`);
