/** Per-device intro choices, newest first; compact tuples keep the shared preferences blob small. */
export type IntroBars = 16 | 32;
export type IntroLeadEntry = [trackId: number, bars: IntroBars];
export const INTRO_LEADS_MAX = 300;

const validId = (id: unknown): id is number => typeof id === "number" && Number.isSafeInteger(id) && id > 0;
const validBars = (bars: unknown): bars is IntroBars => bars === 16 || bars === 32;
const validEntry = (row: unknown): row is IntroLeadEntry =>
  Array.isArray(row) && row.length === 2 && validId(row[0]) && validBars(row[1]);

/** Stored input can come from an older or edited preference blob: only a complete valid tuple counts. */
export function introFor(list: unknown, id: number): IntroBars | null {
  if (!validId(id) || !Array.isArray(list)) return null;
  const row = list.find((item): item is IntroLeadEntry => validEntry(item) && item[0] === id);
  return row?.[1] ?? null;
}

/** A choice moves its track first; null removes it. Invalid rows and duplicate ids never reach the next write. */
export function withIntro(list: unknown, id: number, bars: IntroBars | null): IntroLeadEntry[] {
  const seen = new Set<number>();
  const result: IntroLeadEntry[] = [];
  if (validId(id)) {
    seen.add(id);
    if (validBars(bars)) result.push([id, bars]);
  }
  if (Array.isArray(list)) {
    for (const row of list) {
      if (!validEntry(row) || seen.has(row[0])) continue;
      seen.add(row[0]);
      result.push([row[0], row[1]]);
      if (result.length >= INTRO_LEADS_MAX) break;
    }
  }
  return result;
}

/** Track ids are reused after removal. Preserve the list's identity when no removed id has a choice. */
export function withoutTracks(list: IntroLeadEntry[], ids: readonly number[]): IntroLeadEntry[] {
  if (!Array.isArray(list)) return [];
  const removed = new Set(ids);
  const kept = list.filter(row => !Array.isArray(row) || !removed.has(row[0]));
  return kept.length === list.length ? list : kept;
}
