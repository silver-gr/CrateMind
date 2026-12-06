import { camelotCode, formatKey, toCamelot, shownKey, type KeySources } from "./camelot";

export function setKeyRuns(tracks: KeySources[]) {
  const runs: { code: string | null; start: number; end: number }[] = [];
  tracks.forEach((track, index) => {
    const key = toCamelot(formatKey(shownKey(track)));
    const code = key ? camelotCode(key) : null;
    const previous = runs[runs.length - 1];
    if (previous && previous.code === code) previous.end = index;
    else runs.push({ code, start: index, end: index });
  });
  return runs;
}

export function setKeyStats(tracks: KeySources[]) {
  const keys = tracks.map(track => toCamelot(formatKey(shownKey(track))));
  const counts: Record<string, number> = {};
  const path: string[] = [];
  for (const key of keys) {
    if (!key) continue;
    const code = camelotCode(key);
    counts[code] = (counts[code] ?? 0) + 1;
    path.push(code);
  }
  const last = keys[keys.length - 1] ?? null;
  return { counts, path, distinct: Object.keys(counts).length, last, lastKey: last ? camelotCode(last) : null };
}

export function formatSetBpmRange(values: (number | null)[]): string {
  const bpms = values.filter((v): v is number => v != null && Number.isFinite(v) && v > 0);
  return bpms.length ? `${Math.round(Math.min(...bpms))}–${Math.round(Math.max(...bpms))}` : "—";
}
