const SERVER_TARGET_LUFS = -18;

export const AUTO_GAIN_TARGET_MIN = SERVER_TARGET_LUFS;
export const AUTO_GAIN_TARGET_DEFAULT = -12;
export const AUTO_GAIN_TARGET_MAX = -9;

const MIN_GAIN_DB = -24;
const MAX_GAIN_DB = 12;
const TRUE_PEAK_CEILING_DBFS = -1;
const MIN_TRUSTED_PEAK_DBFS = -70;
const MAX_TRUSTED_PEAK_DBFS = 6;
const MAX_LOUDNESS_ABOVE_PEAK_DB = 12;
const SILENCE_LUFS = -70;

export function normalizeAutoGainTarget(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) &&
    value >= AUTO_GAIN_TARGET_MIN && value <= AUTO_GAIN_TARGET_MAX ? value : AUTO_GAIN_TARGET_DEFAULT;
}

export interface PlaybackLoudness {
  status: "ready" | "silent" | "unavailable";
  gain_db: number;
  integrated_lufs: number | null;
  true_peak_dbfs: number | null;
  target_lufs: number;
}

function validGainDb(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= MIN_GAIN_DB && value <= MAX_GAIN_DB;
}

export function autoGainDb(result: PlaybackLoudness | null, targetLufs: number, enabled: boolean): number {
  if (!enabled || result?.status !== "ready" || !validGainDb(result.gain_db)) return 0;
  const { gain_db: baseline, integrated_lufs: integrated, true_peak_dbfs: peak, target_lufs: baselineTarget } = result;
  const target = normalizeAutoGainTarget(targetLufs);
  if (target === SERVER_TARGET_LUFS || baselineTarget !== SERVER_TARGET_LUFS ||
      typeof integrated !== "number" || !Number.isFinite(integrated) || integrated <= SILENCE_LUFS || integrated > 0 ||
      typeof peak !== "number" || !Number.isFinite(peak) ||
      peak <= MIN_TRUSTED_PEAK_DBFS || peak > MAX_TRUSTED_PEAK_DBFS ||
      peak < integrated - MAX_LOUDNESS_ABOVE_PEAK_DB) return baseline;
  // A higher target only adds gain that fits under the measured peak ceiling.
  return Math.max(baseline, Math.min(target - integrated, TRUE_PEAK_CEILING_DBFS - peak, MAX_GAIN_DB));
}

function wait(milliseconds: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const abort = () => { clearTimeout(timer); reject(new DOMException("Aborted", "AbortError")); };
    const timer = setTimeout(() => { signal.removeEventListener("abort", abort); resolve(); }, milliseconds);
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
  });
}

export async function fetchPlaybackLoudness(trackId: number, signal: AbortSignal): Promise<PlaybackLoudness> {
  for (let attempt = 0; attempt < 90; attempt++) {
    const response = await fetch(`/api/tracks/${trackId}/playback-loudness`, { signal });
    if (response.status === 503) { await wait(2000, signal); continue; }
    if (!response.ok) throw new Error("Loudness unavailable");
    const value = await response.json();
    if (!value || !["ready", "silent", "unavailable"].includes(value.status) ||
      !validGainDb(value.gain_db) ||
      (value.status !== "ready" && value.gain_db !== 0)) throw new Error("Invalid loudness response");
    return value;
  }
  throw new Error("Loudness measurement busy");
}
