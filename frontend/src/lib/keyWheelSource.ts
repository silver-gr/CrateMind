import { camelotCode, toCamelot, fallbackKey, shownKey, type KeySources } from "./camelot";

export type KeyWheelSource = "playing" | "selection" | "last";
export const KEY_WHEEL_SOURCES: KeyWheelSource[] = ["playing", "selection", "last"];

export const KEY_WHEEL_SOURCE_LABELS: Record<KeyWheelSource, string> = {
  playing: "Παίζει",
  selection: "Επιλογή",
  last: "Τελευταίο",
};

/** The shown key first (a key picked by hand, else recognized metadata), then the analyses if that cannot be parsed. */
export function canonicalCamelot(track?: KeySources | null): string | null {
  if (!track) return null;
  const key = toCamelot(shownKey(track)?.replace(/^~/, ""))
    ?? toCamelot(fallbackKey(track)?.trim().replace(/^~/, ""));
  return key ? camelotCode(key) : null;
}

export function resolveKeyWheelSource(
  preferred: KeyWheelSource,
  keys: Record<KeyWheelSource, string | null>,
): KeyWheelSource | null {
  if (keys[preferred]) return preferred;
  return (["last", "selection", "playing"] as const).find(source => keys[source] !== null) ?? null;
}
