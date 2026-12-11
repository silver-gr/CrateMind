export const DEFAULT_CRATES_SHARE = 0.5;
export const CRATES_SETS_HANDLE_HEIGHT = 12;
export const MIN_CRATES_SETS_PART = 112;
export const MIN_CRATES_SETS_HEIGHT = 2 * MIN_CRATES_SETS_PART + CRATES_SETS_HANDLE_HEIGHT;

export function readCratesShare(stored: string | null): number {
  const share = Number(stored);
  return share > 0 && share < 1 ? share : DEFAULT_CRATES_SHARE;
}

export function cratesSetsPixels(height: number, share: number) {
  const available = Math.max(height, MIN_CRATES_SETS_HEIGHT) - CRATES_SETS_HANDLE_HEIGHT;
  const min = MIN_CRATES_SETS_PART;
  const max = available - min;
  return { available, min, max, top: Math.max(min, Math.min(max, Math.round(available * share))) };
}

export function cratesShareFromPixels(top: number, available: number): number {
  // Half of an odd pixel budget rounds up. Persist exactly 50% when resetting to that pixel.
  const clamped = Math.max(MIN_CRATES_SETS_PART, Math.min(available - MIN_CRATES_SETS_PART, top));
  return clamped === Math.round(available * DEFAULT_CRATES_SHARE) ? DEFAULT_CRATES_SHARE : clamped / available;
}
