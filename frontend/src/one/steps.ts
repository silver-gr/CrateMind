/**
 * Which list «Μία οθόνη» shows, and its own back and forward: addresses (address.ts) kept for this session, outside the
 * browser's history, which stands still at /library meanwhile (routes.ts).
 */
import { useSyncExternalStore } from "react";
import { normalizeOne } from "../lib/onePrefs";
import { getPref } from "../lib/prefs";

/** Empty until somebody first asks: only then have the stored preferences been read. */
let steps: string[] = [];
let at = 0;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export function currentStep(): string {
  if (steps.length === 0) steps = [normalizeOne(getPref("one")).list.last];
  return steps[at];
}

function put(next: string[], to: number): void { steps = next; at = to; listeners.forEach(listener => listener()); }

/** The address the list reads; at first the one the last session ended on. */
export const useStep = (): string => useSyncExternalStore(subscribe, currentStep, currentStep);

/** Another list: a new step, and what was ahead goes. The same address is no step. */
export function openStep(address: string): void {
  if (address !== currentStep()) put([...steps.slice(0, at + 1), address], at + 1);
}

/** The same list with another search, order or grouping, or with a read-once field taken off. */
export function changeStep(address: string): void {
  if (address !== currentStep()) put(steps.map((step, index) => (index === at ? address : step)), at);
}

/** ⌘[ and ⌘]; nothing at either end. */
export function goStep(by: -1 | 1): void {
  const now = currentStep();
  let to = at + by;
  // A step that only brought a track into view reads like the one beside it afterwards: a press that changes nothing.
  while (steps[to] === now) to += by;
  if (to >= 0 && to < steps.length) put(steps, to);
}

export function resetStepsForTests(): void { put([], 0); }
