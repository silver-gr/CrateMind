// What CrateMind knows of the Maximizer's engine. The engine (master_me, GPL-3) is in `maximizerEngine/` and ships since 1.0;
// vite.config.ts builds it in as `virtual:maximizer-engine`, and a build without the folder leaves every Maximizer control out.
export const MAXIMIZER_BUILT = typeof __MAXIMIZER__ !== "undefined" && __MAXIMIZER__;

/** Short-term output loudness (LUFS) and the two gain reductions (dB, ≤ 0). */
export interface MaximizerMeters { lufsOut: number; limiterDb: number; brickwallDb: number }
export interface MaximizerLevels { targetDb: number; ceilingDb: number }

export interface Maximizer {
  node: AudioWorkletNode;
  /** Resolves once the DSP runs; rejects on a load error or a processor error. */
  ready: Promise<void>;
  set(levels: MaximizerLevels): void;
  /** Inactive passes audio through without computing; re-activation clears the DSP state first. */
  setActive(active: boolean): void;
  onMeters(callback: (meters: MaximizerMeters) => void): void;
  /** A load error, a wasm trap or a processor error; the node then passes audio through (or goes silent). */
  onError(callback: () => void): void;
}

/** Module loading paused or slow: not a failure. `loading` settles when the load finally ends. */
export class MaximizerNotYet extends Error {
  loading: Promise<unknown>;
  constructor(loading: Promise<unknown>) {
    super("Maximizer still loading");
    this.loading = loading;
  }
}
