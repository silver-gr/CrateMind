// «Μετατόπιση τονικότητας»: a deck's key moved by whole semitones (-2..+2) on the stretch engine, with key lock, so two
// clashing keys can mix. Pure: the shift lives in the deck's fx (lib/mixer.ts), the engine adds it to its transpose
// (lib/audio/stretchDeck.ts), and this file holds the wheel maths, the marks and the suggestion rule.
import { camelotCode, isCompatible, toCamelot, type Camelot } from "./camelot";

/** The shifts a deck offers, in semitones. Two is as far as a stretched track still sounds like itself. */
export const KEY_SHIFT_MAX = 2;
/** The order a choice is offered and suggested in: the smallest shift first, up before down (ties go to +1). */
export const KEY_SHIFT_ORDER = [1, -1, 2, -2] as const;

/** A whole number of semitones inside -2..+2 (never -0); anything else is 0. */
export function clampKeyShift(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const n = Math.max(-KEY_SHIFT_MAX, Math.min(KEY_SHIFT_MAX, Math.round(value)));
  return n === 0 ? 0 : n;
}

/**
 * A Camelot key moved by `semitones`: one semitone is seven steps round the wheel (a fifth up is one step, and seven
 * fifths are a semitone, mod 12). The letter stays: a minor key stays minor, so a relative pair moves together.
 */
export function shiftCamelot(key: Camelot, semitones: number): Camelot {
  const steps = (((key.n - 1 + 7 * Math.round(semitones)) % 12) + 12) % 12;
  return { n: steps + 1, side: key.side };
}

/** The Camelot code of a key text after the shift ("8A", +1 → "3A"); null for a key the wheel does not know. */
export function shiftedCode(keyText: string | null | undefined, semitones: number): string | null {
  const key = toCamelot(keyText?.replace(/^~/, "").trim());
  return key ? camelotCode(shiftCamelot(key, semitones)) : null;
}

/** «↑1» / «↓2» beside a shifted key; empty without a shift. */
export function keyShiftMark(semitones: number): string {
  const n = clampKeyShift(semitones);
  return n === 0 ? "" : `${n > 0 ? "↑" : "↓"}${Math.abs(n)}`;
}

/** «+1» / «−2» / «0», the shift as the menu and the suggestion write it (a real minus sign). */
export const keyShiftText = (semitones: number) => {
  const n = clampKeyShift(semitones);
  return n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0";
};

/** «+1 ημιτόνιο», «−2 ημιτόνια». */
export const keyShiftLabel = (semitones: number) => `${keyShiftText(semitones)} ${Math.abs(clampKeyShift(semitones)) === 1 ? "ημιτόνιο" : "ημιτόνια"}`;

/** The shift that sounds: only on the stretch engine and only with key lock (without it the pitch fader moves the key). */
export function appliedKeyShift(fx: { keylock: boolean; keyShift: number }, onEngine: boolean): number {
  return onEngine && fx.keylock ? clampKeyShift(fx.keyShift) : 0;
}

export type KeyShiftSuggestion = { shift: number; code: string };

/**
 * Pure: the shift that makes a deck's key mix with the other deck's, when the two clash now. `base` is the deck's own
 * key (its shown key, before any shift), `current` the shift it plays with, `other` the other deck's key as it sounds.
 * Null when either key is unknown or the two already mix. Otherwise the smallest shift in -2..+2 that mixes, back to 0
 * first, then +1, -1, +2, -2; null when none does (or only the one it already has).
 */
export function suggestKeyShift(base: string | null | undefined, current: number, other: string | null | undefined): KeyShiftSuggestion | null {
  const own = toCamelot(base?.replace(/^~/, "").trim());
  const them = toCamelot(other?.replace(/^~/, "").trim());
  if (!own || !them) return null;
  const now = clampKeyShift(current);
  if (isCompatible(shiftCamelot(own, now), them)) return null;
  for (const shift of [0, ...KEY_SHIFT_ORDER]) {
    if (shift === now) continue;
    const moved = shiftCamelot(own, shift);
    if (isCompatible(moved, them)) return { shift, code: camelotCode(moved) };
  }
  return null;
}
