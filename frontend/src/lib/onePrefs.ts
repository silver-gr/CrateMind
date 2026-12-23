/**
 * What «Μία οθόνη» (src/one/) remembers for itself, in the one preference `Prefs.one`, so that it never writes a preference or
 * a stored size that describes today's design. `useOne()` and `setOne()` are the only way it reads and writes them.
 */
import { useSyncExternalStore } from "react";
import { getPref, setPref, subscribePrefs } from "./prefs";

export interface OnePrefs {
  setOpen: boolean;
  /** `hide`: column keys that are closed; `last`: the address the list opens on. */
  list: { hide: string[]; rows: "dense" | "wide"; letters: "normal" | "big"; marks: "bands" | "digits"; last: string };
  playhead: "center" | "third" | "quarter";
  /** Zoom of the scrolling waves, in bars. */
  waveBars: number;
  /** «auto»: with a controller the decks and the mixer only show; «always»: their buttons stay. */
  controls: "auto" | "always";
  /** As stored: src/one/look repairs it. */
  look: unknown;
}

/** The columns the list starts without (src/one/layout.ts places them). */
export const CLOSED_AT_FIRST: readonly string[] = ["quality", "genre", "made", "scp", "scl"];

const record = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
/** The stored word when it is one of `all`, else the first of them. */
const oneOf = <T extends string>(value: unknown, all: readonly [T, ...T[]]): T => all.find(word => word === value) ?? all[0];

/** Anything unknown falls back by itself; what stands beside it stays. */
export function normalizeOne(stored: unknown): OnePrefs {
  const one = record(stored), list = record(one.list), bars = one.waveBars;
  return {
    setOpen: one.setOpen !== false,
    list: {
      hide: Array.isArray(list.hide) ? list.hide.filter((key): key is string => typeof key === "string") : [...CLOSED_AT_FIRST],
      rows: oneOf(list.rows, ["dense", "wide"]),
      letters: oneOf(list.letters, ["normal", "big"]),
      marks: oneOf(list.marks, ["bands", "digits"]),
      last: typeof list.last === "string" && /^\/library(\?|$)/.test(list.last) ? list.last : "/library",
    },
    playhead: oneOf(one.playhead, ["third", "center", "quarter"]),
    waveBars: typeof bars === "number" && Number.isFinite(bars) ? Math.min(32, Math.max(2, bars)) : 8,
    controls: oneOf(one.controls, ["auto", "always"]),
    look: one.look ?? null,
  };
}

let stored: unknown;
let current: OnePrefs | null = null;
/** The same object until something in it changes. */
function read(): OnePrefs {
  const now = getPref("one");
  if (!current || now !== stored) { stored = now; current = normalizeOne(now); }
  return current;
}

export const useOne = (): OnePrefs => useSyncExternalStore(subscribePrefs, read, read);

/** `list` and `look` merge with what stands; the rest replaces it. */
export function setOne(patch: { [K in keyof OnePrefs]?: Partial<OnePrefs[K]> }): void {
  const now = read();
  setPref("one", {
    ...now, ...patch, list: { ...now.list, ...patch.list }, look: patch.look === undefined ? now.look : { ...record(now.look), ...patch.look },
  });
}
