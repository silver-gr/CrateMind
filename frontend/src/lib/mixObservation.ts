// Observe the schedules accepted by the set runner. It can be disposed while a glide is still in flight.
import type { DeckAutomation, StretchDeck } from "./audio/stretchDeck";
import { eqDb } from "./mixer";

export type Automation = [number, number, number, number, number];
const flat: Automation = [1, 0, 0, 0, 0];
type Action = { at: number; plan?: DeckAutomation; neutral?: boolean; failed?: boolean; held?: Automation | null };
type Stage = { source: string; actions: Action[] };
let stages: WeakMap<StretchDeck, Stage> | undefined;
export function observeAutomation(on: boolean) {
  stages = on ? new WeakMap() : undefined;
}

function valueAt(values: Float32Array | undefined, t: number, fallback: number, db = false) {
  if (!values) return fallback;
  const x = t * (values.length - 1), i = Math.floor(x), j = Math.min(i + 1, values.length - 1);
  const a = db ? eqDb(values[i]) : values[i], b = db ? eqDb(values[j]) : values[j];
  return a + (b - a) * (x - i);
}

export function automationAt(engine: StretchDeck, time: number, owned = false): Automation | null {
  const stage = stages?.get(engine);
  if (!stage || stage.source !== engine.currentSrc) return owned ? null : flat;
  let state: Automation | null = flat;
  for (const { at, plan, neutral, failed, held } of stage.actions) {
    if (time < at) continue;
    if (failed) state = null;
    // A neutral cancellation glides then snaps the filters. Censor that short, unmeasured glide.
    else if (neutral) state = time - at >= 0.1 ? flat : null;
    else if (plan) {
      const t = Math.min(1, (time - at) / plan.duration);
      const eq = plan.eq;
      if (!state && !(plan.volume && eq?.lo && eq.mid && eq.hi && plan.filter)) continue;
      const prev: Automation = state ?? flat;
      state = [valueAt(plan.volume, t, prev[0]), valueAt(eq?.lo, t, prev[1], true),
        valueAt(eq?.mid, t, prev[2], true), valueAt(eq?.hi, t, prev[3], true), valueAt(plan.filter, t, prev[4])];
    } else state = held ?? null;
  }
  return state;
}

function remember(engine: StretchDeck, action: Action) {
  if (!stages) return;
  const old = stages.get(engine);
  const actions = old?.source === engine.currentSrc ? old.actions.filter(a => a.at < action.at).slice(-5) : [];
  stages.set(engine, { source: engine.currentSrc, actions: [...actions, action] });
}

/** These two wrappers issue the identical calls, with the original arguments, even if an observation fails. */
export function scheduleObserved(engine: StretchDeck, plan: DeckAutomation) {
  const accepted = engine.scheduleAutomation(plan);
  if (stages) remember(engine, { at: plan.at, plan, failed: !accepted });
}

export function cancelObserved(engine: StretchDeck, mode: "neutral" | "hold", now: number, at?: number) {
  engine.cancelAutomation(mode, at);
  if (stages) remember(engine, { at: at ?? now, neutral: mode === "neutral", held: mode === "hold" ? automationAt(engine, at ?? now, true) : null });
}
