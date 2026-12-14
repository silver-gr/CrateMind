import { BARS_MAX, type CurveLine, type CurvePoint, type CurvePointKey, type CurvePoints, type CurveShape } from "./types";

type Side = keyof CurveShape;
const SIDES = ["out", "in"] as const;
export const POINTS_MAX = 4 * BARS_MAX + 2;
export const POINT_RANGES = { volume: [0, 1], eq_lo: [-1, 0], filter: [-1, 1] } as const;
const FAMILIES = Object.keys(POINT_RANGES) as CurvePointKey[];
const isFamily = (key: string): key is CurvePointKey => FAMILIES.some(family => family === key);
const isSide = (key: string): key is Side => key === "out" || key === "in";

/** A null end level can be edited. The locked ends are needed for a neutral hand-over. */
export function lockedEnd(family: CurvePointKey, side: Side): number | null {
  if (side === "in") return family === "volume" ? 1 : 0;
  return family === "volume" ? 0 : null;
}

/** Sample a validated line. The second point at a shared time takes effect at that time. */
export function pointsAt(line: CurveLine, u: number): number {
  let low = 0, high = line.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (line[mid][0] <= u) low = mid + 1;
    else high = mid;
  }
  if (low === 0) return line[0][1];
  const [leftU, leftV] = line[low - 1];
  if (u === leftU || low === line.length) return leftV;
  const [rightU, rightV] = line[low];
  return leftV + (rightV - leftV) * ((u - leftU) / (rightU - leftU));
}

const isRecord = (value: unknown): value is Record<string, unknown> => {
  if (value == null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};
const isPoint = (value: unknown): value is CurvePoint =>
  Array.isArray(value) && value.length === 2 && Number.isFinite(value[0]) && Number.isFinite(value[1]);

export function lineError(line: unknown, family: CurvePointKey, side: Side): string | null {
  if (!Array.isArray(line) || line.length < 2 || line.length > POINTS_MAX) {
    return `Η γραμμή πρέπει να έχει από 2 έως ${POINTS_MAX} σημεία.`;
  }
  if (line.findIndex(point => !isPoint(point)) !== -1) return "Κάθε σημείο πρέπει να έχει δύο πεπερασμένους αριθμούς.";
  const points = line as CurveLine;
  const last = points[points.length - 1];
  if (points[0][0] !== 0 || last[0] !== 1) return "Η γραμμή πρέπει να ξεκινά στο 0 και να τελειώνει στο 1.";
  for (let i = 1; i < points.length; i++) {
    const u = points[i][0];
    if (u < points[i - 1][0]) return "Τα σημεία πρέπει να είναι σε χρονική σειρά.";
    if (u === 0) return "Μόνο ένα σημείο επιτρέπεται στην αρχή.";
    if (i >= 2 && u === points[i - 2][0]) return "Επιτρέπονται το πολύ δύο σημεία στην ίδια θέση.";
  }
  const [min, max] = POINT_RANGES[family];
  if (points.some(([, v]) => v < min || v > max)) return "Η τιμή ενός σημείου είναι έξω από τα όρια της γραμμής.";
  const end = lockedEnd(family, side);
  if (end != null && last[1] !== end) return "Η τελική τιμή της γραμμής είναι κλειδωμένη.";
  return null;
}

/** D3 of the custom-curves plan, shared with the backend's curve_points_error. */
export function pointsError(value: unknown, preset: string, anchors: readonly [number | null, number | null]): string | null {
  if (value == null) return null;
  if (!isRecord(value)) return "Οι καμπύλες πρέπει να δίνονται ως αντικείμενο.";
  const entries = Object.entries(value);
  for (const [family, shape] of entries) {
    if (!isFamily(family)) return "Άγνωστη οικογένεια καμπύλης.";
    const shapeError = "Κάθε οικογένεια πρέπει να έχει γραμμή εξόδου ή εισόδου.";
    if (!isRecord(shape)) return shapeError;
    const sides = Object.keys(shape);
    if (!sides.length || !sides.every(isSide)) return shapeError;
    for (const side of sides) {
      const error = lineError(shape[side], family, side);
      if (error) return error;
    }
  }
  if (!entries.length) return null;
  if (preset !== "custom") return "Τα σημεία επιτρέπονται μόνο στην «Προσαρμογή».";
  if (anchors[0] == null || anchors[1] == null) return "Τα σημεία χρειάζονται αρχή παραθύρου και σημείο εισόδου.";
  return null;
}

export function hasPoints(points: CurvePoints | null | undefined): boolean {
  return FAMILIES.some(key => SIDES.some(side => !!points?.[key]?.[side]?.length));
}

/** Drop empty lines and families from editor data before saving it. */
export function normalisePoints(points: CurvePoints | null | undefined): CurvePoints | null {
  const result: CurvePoints = {};
  for (const key of FAMILIES) {
    const shape = points?.[key];
    const out = shape?.out, inn = shape?.in;
    if (out?.length || inn?.length) {
      result[key] = { ...(out?.length && { out }), ...(inn?.length && { in: inn }) };
    }
  }
  return Object.keys(result).length ? result : null;
}

export function samePoints(a: CurvePoints | null | undefined, b: CurvePoints | null | undefined): boolean {
  if (a === b) return true;
  return FAMILIES.every(key => SIDES.every(side => {
    const left = a?.[key]?.[side], right = b?.[key]?.[side];
    if (!left?.length || !right?.length) return !left?.length && !right?.length;
    return left === right || (left.length === right.length && left.every(([u, v], i) => right[i][0] === u && right[i][1] === v));
  }));
}
