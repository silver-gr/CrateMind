// «Καθαρή αναπαραγωγή στο 0%»: a sample-exact path around the vendored Signalsmith stretcher (never edited).
//
// The stretcher is not a pass-through at rate 1 (an onset lands up to about 1 ms early or late, depending on where it
// falls in the 30 ms hop; tones come out a fraction of a Hz sharp). While the deck's time map says rate exactly 1, this path copies the
// decoded samples straight to the output, frame for frame on the anchor (input sample n sounds at output frame
// round(n + (output - input) * sampleRate)), and crossfades to and from the stretcher's own output when the rate leaves
// 1 or comes back to it. The stretcher always runs (so it is warm for an immediate hand-over), and with the switch off
// and no fade under way process() is the stretcher's own, bit for bit.
//
// No worklet globals here: pure-play.worklet.js wraps the stretcher's processor class with `withPurePlay`, and the
// tests run the same class over the vendored module in a fake worklet scope.

/** The processor name the vendored module registers. */
export const STRETCH_PROCESSOR = "signalsmith-stretch";
/** The port message the processor posts when the deck starts or stops playing on the direct path alone: [PURE_MESSAGE, on]. */
export const PURE_MESSAGE = "cratemindPure";
/** The k-rate AudioParam that turns the path on (>= 0.5) or off. */
export const PURE_PARAM = "cratemindPurePlay";
/** Hand-over between the stretcher and the direct path (s). */
export const HANDOVER_S = 0.025;
/** A jump inside the direct path (seek, cue jump, nudge, loop wrap, stop) is smoothed over this long (s). */
export const JUMP_S = 0.004;
/** The rate must stay exactly 1 this long before the stretcher hands back to the direct path (s). */
export const HOLD_S = 0.3;
/** A re-anchor that moves the mapping by at most this many samples keeps the current one (rounding, not a jump). */
const SAME_MAPPING = 0.75;

/** The time map segment the vendored worklet keeps (only the fields read here). */
export interface StretchSegment {
  active: boolean;
  input: number;
  output: number;
  rate: number;
  semitones: number;
  loopStart: number;
  loopEnd: number;
}
/** What the vendored processor holds that this path reads (never writes). */
export interface StretchInternals {
  wasmReady?: boolean;
  timeMap: StretchSegment[];
  audioBuffers: Float32Array[][];
  audioBuffersStart: number;
}

/** A segment as it was first seen (the stretcher later moves `input` back on each loop wrap), in frames. */
type Snap = { active: boolean; direct: boolean; start: number; base: number; loopS: number; loopE: number };
/** The direct path's frame -> sample mapping. */
type Mapping = { off: number; loopS: number; loopE: number };

/** The sample index the mapping plays at output frame `frame`. */
export const mappedIndex = (m: Mapping, frame: number): number => {
  let idx = frame + m.off;
  const len = m.loopE - m.loopS;
  if (len > 0 && idx >= m.loopE) idx = Math.round(idx - len * Math.floor((idx - m.loopS) / len));
  return idx;
};

/** Jump fades that can overlap: a jump inside a running fade fades out the blend being heard, not one bare signal. */
const MAX_JUMPS = 8;
/** Output channels the per-channel state holds (the deck's node has two). */
const MAX_CHANNELS = 32;

export class PurePath {
  /** Which path the deck is heading for, and the direct path's weight (0 stretcher .. 1 direct). */
  private direct = false;
  private mix = 0;
  /** Frames in a row the time map has allowed the direct path. */
  private eligibleRun = 0;
  /** The segment that governed the last frame rendered. */
  private last: Snap = { active: false, direct: false, start: 0, base: 0, loopS: 0, loopE: 0 };
  private snaps = new WeakMap<object, Snap>();
  /** This quantum's segments, as first seen (reused: nothing is allocated per quantum). */
  private segs: Snap[] = [];
  /** The mapping the direct signal follows, and the sample it played last (null = silence). */
  private map: Mapping | null = null;
  private prev: number | null = null;
  /**
   * Jump fades under way, oldest first: each one's old continuation reads from `jFrom`, `jLeft` frames remain of
   * jumpFrames. The newest fades in the mapped signal; each older one's "new" signal is the next one's old continuation.
   */
  private jFrom = new Float64Array(MAX_JUMPS);
  private jLeft = new Int32Array(MAX_JUMPS);
  private jCount = 0;
  private jOut = new Float64Array(MAX_JUMPS);
  private jIn = new Float64Array(MAX_JUMPS);
  private jPos = new Float64Array(MAX_JUMPS);
  /** The buffers' list the path reads: the vendored dropBuffers() replaces it with a new, empty one. */
  private buffers: unknown;
  /** The last direct-path value per channel, and the decay of those values after the buffers were dropped while heard. */
  private lastD = new Float64Array(MAX_CHANNELS);
  private tail = new Float64Array(MAX_CHANNELS);
  private tailLeft = 0;
  /** The last frame was silence (an inactive segment): the next active frame picks its path without a fade. */
  private silent = true;
  /** Diagnostics for tests and the CPU measurement: frames rendered on the direct path only. */
  directFrames = 0;
  readonly handoverFrames: number;
  readonly jumpFrames: number;
  readonly holdFrames: number;

  constructor(private host: StretchInternals, private sampleRate: number) {
    this.handoverFrames = Math.max(1, Math.round(HANDOVER_S * sampleRate));
    this.jumpFrames = Math.max(1, Math.round(JUMP_S * sampleRate));
    this.holdFrames = Math.round(HOLD_S * sampleRate);
    this.buffers = host.audioBuffers;
  }

  /** True while the output is the stretcher's own (no fade, not on the direct path). */
  get idle() { return !this.direct && this.mix === 0 && this.jCount === 0 && this.tailLeft === 0; }
  /** True while the deck sounds on the direct path alone (not while it is stopped). */
  get pure() { return this.direct && this.mix === 1 && !this.silent; }

  private snap(seg: StretchSegment): Snap {
    let s = this.snaps.get(seg);
    if (!s) {
      const sr = this.sampleRate;
      const loop = seg.loopEnd > seg.loopStart;
      s = {
        active: !!seg.active,
        direct: !!seg.active && seg.rate === 1 && (seg.semitones ?? 0) === 0,
        start: Math.ceil(seg.output * sr - 1e-6),
        base: seg.input * sr - seg.output * sr,
        loopS: loop ? seg.loopStart * sr : 0,
        loopE: loop ? seg.loopEnd * sr : 0,
      };
      this.snaps.set(seg, s);
    }
    return s;
  }

  private mappingOf(s: Snap): Mapping {
    const m = this.map;
    // A re-anchor on the same line (a loop set or cleared, a rate re-issued) keeps the offset: no one-sample jump.
    const same = m !== null && Math.abs(s.base - m.off) <= SAME_MAPPING;
    if (same && m.loopS === s.loopS && m.loopE === s.loopE) return m;
    return { off: same ? m.off : Math.round(s.base), loopS: s.loopS, loopE: s.loopE };
  }

  private read(c: number, idx: number): number {
    const host = this.host;
    let i = idx - host.audioBuffersStart;
    if (i < 0) return 0;
    const buffers = host.audioBuffers;
    for (let b = 0; b < buffers.length; b++) {
      const buffer = buffers[b];
      const channel = buffer[c % buffer.length];
      if (i < channel.length) return channel[i];
      i -= channel.length;
    }
    return 0;
  }

  /** Starts a jump fade from `from` (the old continuation), keeping any fade under way inside the old signal. */
  private startJump(from: number) {
    if (this.jCount === MAX_JUMPS) {
      this.jFrom.copyWithin(0, 1);
      this.jLeft.copyWithin(0, 1);
      this.jCount--;
    }
    this.jFrom[this.jCount] = from;
    this.jLeft[this.jCount] = this.jumpFrames;
    this.jCount++;
  }

  /**
   * Renders one quantum. `stretch` is the vendored process(); it always runs, first, into `outputs`. `frame` is the
   * quantum's first output frame (the worklet's currentFrame).
   */
  process(inputs: Float32Array[][], outputs: Float32Array[][], on: boolean, frame: number,
    stretch: (inputs: Float32Array[][], outputs: Float32Array[][]) => boolean): boolean {
    // Seen before the stretcher runs: it moves a looping segment's input back as it wraps.
    const segs = this.segs, timeMap = this.host.timeMap;
    segs.length = 0;
    for (let s = 0; s < timeMap.length; s++) segs.push(this.snap(timeMap[s]));
    const result = stretch(inputs, outputs);
    const out = outputs[0];
    const n = out?.[0]?.length ?? 0;
    let k = 0;
    // The buffers were dropped (a load or an eject on a playing deck): what the direct path played can no longer be
    // read, so its last value decays to 0 over a jump fade instead of stepping to silence.
    if (this.host.audioBuffers !== this.buffers) {
      this.buffers = this.host.audioBuffers;
      this.jCount = 0;
      if (this.mix > 0) {
        this.tail.set(this.lastD);
        this.tailLeft = this.jumpFrames;
      }
    }
    if (!this.host.wasmReady || n === 0 || (!on && this.idle)) {
      const f = frame + n - 1;
      while (k < segs.length && segs[k].start <= f) this.last = segs[k++];
      this.silent = !this.last.active;
      return result;
    }
    const live = (inputs?.[0]?.length ?? 0) > 0;
    const channels = Math.min(out.length, MAX_CHANNELS);
    const step = 1 / this.handoverFrames;
    const jumpFrames = this.jumpFrames;
    const jFrom = this.jFrom, jLeft = this.jLeft, jOut = this.jOut, jIn = this.jIn, jPos = this.jPos;
    const half = Math.PI / 2;
    let directOnly = 0;
    for (let j = 0; j < n; j++) {
      const f = frame + j;
      while (k < segs.length && segs[k].start <= f) this.last = segs[k++];
      const seg = this.last;
      const eligible = on && !live && seg.direct;
      // The direct signal's mapping: the segment's own when it allows the path, the last one frozen while the
      // stretcher takes over (it only fades out), none while the deck is stopped.
      // While nothing of the direct path is heard it just follows the segment (no fade for its jumps).
      const heard = this.mix > 0 || this.direct;
      let idx: number | null = null;
      if (!seg.active) this.map = null;
      else {
        if (eligible || this.map === null || !heard) this.map = this.mappingOf(seg);
        idx = mappedIndex(this.map, f);
      }
      // A jump inside the direct path: fade from where the last sample would have continued. A start after silence
      // needs none (the deck's own fade is closed until the anchor).
      if (heard && this.prev !== null && idx !== this.prev + 1) this.startJump(this.prev + 1);
      else if (!heard) this.jCount = 0;
      this.prev = idx;

      if (!seg.active) {
        this.silent = true;
        this.eligibleRun = 0;
      } else if (this.silent) {
        // Starting from silence: no hand-over, take the path the segment allows at once.
        this.silent = false;
        this.direct = eligible;
        this.mix = eligible ? 1 : 0;
        this.eligibleRun = eligible ? this.holdFrames : 0;
      } else if (!eligible) {
        this.eligibleRun = 0;
        this.direct = false;
      } else if (!this.direct && ++this.eligibleRun >= this.holdFrames) this.direct = true;
      if (seg.active) {
        if (this.direct && this.mix < 1) this.mix = Math.min(1, this.mix + step);
        else if (!this.direct && this.mix > 0) this.mix = Math.max(0, this.mix - step);
      } else if (!on) this.mix = 0;

      // This frame's fade gains, then the fades move on (the oldest ends first: they all last jumpFrames).
      const jc = this.jCount;
      for (let m = 0; m < jc; m++) {
        const x = (1 - jLeft[m] / jumpFrames) * half;
        jOut[m] = Math.cos(x);
        jIn[m] = Math.sin(x);
        jPos[m] = jFrom[m] + (jumpFrames - jLeft[m]);
        jLeft[m]--;
      }
      let done = 0;
      while (done < jc && jLeft[done] <= 0) done++;
      if (done > 0) {
        jFrom.copyWithin(0, done, jc);
        jLeft.copyWithin(0, done, jc);
        this.jCount = jc - done;
      }
      let tailGain = 0;
      if (this.tailLeft > 0) tailGain = Math.cos((1 - this.tailLeft-- / jumpFrames) * half);

      const mix = this.mix;
      if (mix === 0) continue;   // the stretcher's sample stands
      const gS = Math.cos(mix * half), gD = Math.sin(mix * half);
      for (let c = 0; c < channels; c++) {
        let d = idx === null ? 0 : this.read(c, idx);
        if (jc > 0) {
          // The oldest old continuation, faded into each newer signal in turn; the newest fades into the mapped one.
          let acc = this.read(c, jPos[0]);
          for (let m = 0; m < jc; m++) acc = jIn[m] * (m + 1 < jc ? this.read(c, jPos[m + 1]) : d) + jOut[m] * acc;
          d = acc;
        }
        if (tailGain > 0) d += tailGain * this.tail[c];
        this.lastD[c] = d;
        out[c][j] = mix === 1 ? d : gS * out[c][j] + gD * d;
      }
      if (mix === 1 && jc === 0 && tailGain === 0) directOnly++;
    }
    this.directFrames += directOnly;
    return result;
  }
}

/** The processor's AudioParam descriptor for PURE_PARAM. */
export const PURE_PARAM_DESCRIPTOR = { name: PURE_PARAM, defaultValue: 0, minValue: 0, maxValue: 1, automationRate: "k-rate" as const };

type ProcessorClass = (new (...args: any[]) => StretchInternals & { process(inputs: Float32Array[][], outputs: Float32Array[][], parameters: Record<string, Float32Array>): boolean }) & { parameterDescriptors?: unknown[] };

/**
 * The vendored processor class with the direct path: one extra k-rate AudioParam, PURE_PARAM, and a process() that
 * hands to the stretcher's own while it is 0 and nothing fades. `env` gives the worklet's sampleRate and currentFrame.
 */
export function withPurePlay<T extends ProcessorClass>(Base: T, env: { sampleRate: () => number; frame: () => number }): T {
  const descriptors = Base.parameterDescriptors ?? [];
  return class PurePlayProcessor extends (Base as ProcessorClass) {
    static get parameterDescriptors() { return [...descriptors, PURE_PARAM_DESCRIPTOR]; }
    purePath: PurePath;
    constructor(...args: any[]) {
      super(...args);
      this.purePath = new PurePath(this, env.sampleRate());
    }
    /** The last direct-path state posted to the main thread (["pure", on], only on a change). */
    purePosted = false;
    process(inputs: Float32Array[][], outputs: Float32Array[][], parameters: Record<string, Float32Array>): boolean {
      const on = (parameters?.[PURE_PARAM]?.[0] ?? 0) >= 0.5;
      const result = this.purePath.process(inputs, outputs, on, env.frame(), (i, o) => super.process(i, o, parameters));
      const pure = this.purePath.pure;
      if (pure !== this.purePosted) {
        this.purePosted = pure;
        (this as unknown as { port?: MessagePort }).port?.postMessage([PURE_MESSAGE, pure]);
      }
      return result;
    }
  } as unknown as T;
}
