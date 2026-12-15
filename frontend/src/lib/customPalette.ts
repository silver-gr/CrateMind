/** Only six-digit sRGB values reach preferences and the renderer. Accept shorthand in the editor. */
export function normalizeHex(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const hex = value.trim().replace(/^#/, "");
  if (!/^(?:[\da-f]{3}|[\da-f]{6})$/i.test(hex)) return null;
  return "#" + (hex.length === 3 ? hex.replace(/./g, "$&$&") : hex).toUpperCase();
}

export type CustomAccents = Readonly<{ primary: string; secondary: string; automatic: boolean }>;
export const DEFAULT_ACCENTS: CustomAccents = { primary: "#F59A46", secondary: "#B8E650", automatic: true };

export function parseAccents(raw: string | null): CustomAccents {
  if (!raw) return DEFAULT_ACCENTS;
  try {
    const saved = JSON.parse(raw);
    const primary = normalizeHex(saved?.primary);
    const secondary = normalizeHex(saved?.secondary);
    if (primary && secondary && typeof saved.automatic === "boolean") {
      return { primary, secondary, automatic: saved.automatic };
    }
  } catch { /* A damaged setting should never block startup. */ }
  return DEFAULT_ACCENTS;
}

/** Inverse of wavePalette's OKLab → sRGB. Neutral picks have no meaningful hue. */
export function accentLch(hex: string) {
  const linear = (offset: number) => {
    const v = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const r = linear(1), g = linear(3), b = linear(5);
  const l = Math.cbrt(.4122214708 * r + .5363325363 * g + .0514459929 * b);
  const m = Math.cbrt(.2119034982 * r + .6806995451 * g + .1073969566 * b);
  const s = Math.cbrt(.0883024619 * r + .2817188376 * g + .6299787005 * b);
  const lightness = .2104542553 * l + .793617785 * m - .0040720468 * s;
  const x = 1.9779984951 * l - 2.428592205 * m + .4505937099 * s;
  const y = .0259040371 * l + .7827717662 * m - .808675766 * s;
  const chroma = Math.hypot(x, y);
  return { l: lightness, c: chroma < .001 ? 0 : chroma, h: chroma < .001 ? 255 : (Math.atan2(y, x) * 180 / Math.PI + 360) % 360 };
}
