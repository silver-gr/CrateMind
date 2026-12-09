import { describe, expect, test } from "bun:test";
import {
  BANDS, KICK_GAP_S, QUIET_ONSET, RANGE_DB, SILENCE_DB, bandDb, createBusListener, driveStep, normalise, onsetStep, quietDrive,
  setVisualsInput, smooth,
} from "../src/lib/visualsAudio";
import { SPECTRUM_FFT, type MasterSpectrum } from "../src/lib/audio/masterBus";
import {
  BASS_BURST, KICK_POWER, SILENT_DRIVE, drivenPower, exposureBoost, hueBoost, kickBurst, paceBoost, type AudioDrive,
} from "../src/components/backgrounds/audioDrive";

const RATE = 48000;
const BINS = SPECTRUM_FFT / 2;
const HZ = RATE / SPECTRUM_FFT;

/** A spectrum at `floor` dB with each band's bins at its own level. */
function spectrum(levels: Partial<Record<keyof typeof BANDS, number>>, floor = -140): Float32Array<ArrayBuffer> {
  const bins = new Float32Array(BINS).fill(floor);
  for (const [band, db] of Object.entries(levels) as [keyof typeof BANDS, number][]) {
    const [lo, hi] = BANDS[band];
    for (let i = Math.ceil(lo / HZ); i <= Math.floor(hi / HZ); i++) bins[i] = db;
  }
  return bins;
}

describe("band energies", () => {
  test("a band's level is the mean of its bins' power, and its own bins only", () => {
    const bins = spectrum({ bass: -20, mid: -40 });
    expect(bandDb(bins, RATE, SPECTRUM_FFT, BANDS.bass)).toBeCloseTo(-20, 6);
    expect(bandDb(bins, RATE, SPECTRUM_FFT, BANDS.mid)).toBeCloseTo(-40, 6);
    expect(bandDb(bins, RATE, SPECTRUM_FFT, BANDS.high)).toBeCloseTo(-140, 6);
    // Half the bass bins 10 dB louder: the mean of the powers, not of the dB values.
    const [lo, hi] = [Math.ceil(30 / HZ), Math.floor(140 / HZ)];
    for (let i = lo; i <= hi; i += 2) bins[i] = -10;
    const count = hi - lo + 1;
    const loud = Math.ceil(count / 2);
    const expected = 10 * Math.log10((loud * 0.1 + (count - loud) * 0.01) / count);
    expect(bandDb(bins, RATE, SPECTRUM_FFT, BANDS.bass)).toBeCloseTo(expected, 6);
  });

  test("silence (the analyser's -Infinity) is -Infinity, never NaN", () => {
    const bins = new Float32Array(BINS).fill(-Infinity);
    expect(bandDb(bins, RATE, SPECTRUM_FFT, BANDS.bass)).toBe(-Infinity);
  });

  test("a band reads against the loudest it reached lately, which falls slowly, and silence reads 0", () => {
    let step = normalise(-Infinity, -20, 0);
    expect(step).toEqual({ peakDb: -20, value: 1 });
    step = normalise(step.peakDb, -20 - RANGE_DB / 2, 0.1);
    expect(step.peakDb).toBeCloseTo(-20.3, 6);
    expect(step.value).toBeCloseTo((RANGE_DB / 2 + 0.3) / RANGE_DB, 6); // the remembered loudest fell 0.3 dB
    expect(normalise(-20, -20 - RANGE_DB - 5, 0).value).toBe(0);
    const quiet = normalise(-20, SILENCE_DB - 1, 1);
    expect(quiet.value).toBe(0);
    expect(quiet.peakDb).toBeCloseTo(-23, 6);
    // A quiet break reads full again once its own level is the loudest of the last seconds.
    let peak = -10;
    for (let i = 0; i < 300; i++) peak = normalise(peak, -40, 0.1).peakDb;
    expect(normalise(peak, -40, 0.1).value).toBe(1);
  });

  test("the shown energy rises fast and falls slowly", () => {
    const up = smooth(0, 1, 1 / 30);
    const down = smooth(1, 0, 1 / 30);
    expect(up).toBeGreaterThan(0.75);
    expect(1 - down).toBeLessThan(0.2);
    expect(smooth(0.4, 1, 0)).toBe(0.4);
  });
});

describe("the kick", () => {
  test("a rise of the bass from below fires once; a steady bass, a small rise or a quiet bass does not", () => {
    let state = QUIET_ONSET;
    let now = 0;
    const run = (bass: number, dt = 1 / 30) => { now += dt; const step = onsetStep(state, bass, now, dt); state = step.state; return step.kick; };
    for (let i = 0; i < 30; i++) expect(run(0.3)).toBe(0); // steady
    expect(run(0.95)).toBeGreaterThan(0);
    expect(run(0.97)).toBe(0); // the next frame of the same kick
    for (let i = 0; i < 30; i++) run(0.3);
    expect(run(0.4)).toBe(0); // too small a rise
    state = { ...QUIET_ONSET };
    expect(run(0.35)).toBe(0); // under the floor
  });

  test("two kicks closer than the gap count once, and a 145 BPM kick fires on every beat", () => {
    let state = QUIET_ONSET;
    let fired = 0;
    const beat = 60 / 145;
    const fps = 30;
    for (let frame = 0; frame < fps * 20; frame++) {
      const t = frame / fps;
      const phase = (t % beat) / beat;
      const bass = phase < 0.12 ? 1 : 0.35; // a kick, then the tail
      const step = onsetStep(state, bass, t, 1 / fps);
      state = step.state;
      if (step.kick > 0) fired++;
    }
    const beats = Math.floor(20 / beat);
    expect(Math.abs(fired - beats)).toBeLessThanOrEqual(1);
    expect(KICK_GAP_S).toBeLessThan(beat);
  });
});

test("a rolling bass between the kicks (three 16ths a little softer than the kick) rarely counts", () => {
  let state = QUIET_ONSET;
  let onBeat = 0, offBeat = 0;
  const beat = 60 / 145, fps = 30;
  for (let frame = 0; frame < fps * 20; frame++) {
    const t = frame / fps;
    const sixteenth = Math.floor(((t % beat) / beat) * 4);
    const inNote = ((t % (beat / 4)) / (beat / 4)) < 0.45;
    const level = !inNote ? 0.3 : sixteenth === 0 ? 1 : 0.8; // the kick, then the bass notes
    const step = onsetStep(state, level, t, 1 / fps);
    state = step.state;
    if (step.kick > 0) { if (sixteenth === 0) onBeat++; else offBeat++; }
  }
  // The gap blocks the two 16ths after a found kick; a 16th counts only after a kick the 30 fps frames missed.
  expect(offBeat).toBeLessThanOrEqual(Math.ceil(0.15 * onBeat));
  expect(onBeat).toBeGreaterThanOrEqual(Math.floor(0.8 * (20 / beat)));
});

describe("one frame of the drive", () => {
  test("bass-heavy, bright and silent spectra", () => {
    let state = quietDrive();
    let drive: AudioDrive = SILENT_DRIVE;
    for (let i = 0; i < 10; i++) ({ state, drive } = driveStep(state, spectrum({ bass: -20, mid: -60, high: -70 }), RATE, SPECTRUM_FFT, i / 30, 1 / 30));
    // Each band against its own recent loudest: all three are steady, so all read full.
    expect(drive.bass).toBeGreaterThan(0.95);
    expect(drive.high).toBeGreaterThan(0.95);
    // The highs drop 12 dB, half the range; the remembered loudest falls 3 dB/s meanwhile, so it reads a little over half.
    for (let i = 10; i < 40; i++) ({ state, drive } = driveStep(state, spectrum({ bass: -20, mid: -60, high: -82 }), RATE, SPECTRUM_FFT, i / 30, 1 / 30));
    expect(drive.high).toBeGreaterThan(0.45);
    expect(drive.high).toBeLessThan(0.7);
    expect(drive.bass).toBeGreaterThan(0.95);
    // Silence: everything falls to 0.
    for (let i = 40; i < 100; i++) ({ state, drive } = driveStep(state, new Float32Array(BINS).fill(-Infinity), RATE, SPECTRUM_FFT, i / 30, 1 / 30));
    expect(drive.bass).toBeLessThan(0.01);
    expect(drive.kick).toBe(0);
  });
});

describe("the drive's mapping (audioDrive.ts)", () => {
  test("no drive changes nothing: a renderer without `drive` draws as before", () => {
    expect(drivenPower(0.6, null)).toBe(0.6);
    expect(drivenPower(1, null)).toBe(1);
    expect(kickBurst(false, null)).toBe(0);
    expect(paceBoost(null)).toBe(1);
    expect(exposureBoost(null)).toBe(1);
    expect(hueBoost(null)).toBe(1);
  });

  test("the bass strengthens the beat, the kick bursts only without a beat", () => {
    expect(drivenPower(1, { ...SILENT_DRIVE, bass: 1 })).toBeCloseTo(0.6 + BASS_BURST, 9);
    expect(drivenPower(1, SILENT_DRIVE)).toBeCloseTo(0.6, 9);
    expect(kickBurst(true, { ...SILENT_DRIVE, kick: 1 })).toBe(0);
    expect(kickBurst(false, { ...SILENT_DRIVE, kick: 1 })).toBeCloseTo(KICK_POWER, 9);
    expect(kickBurst(false, SILENT_DRIVE)).toBe(0);
    expect(paceBoost({ ...SILENT_DRIVE, bass: Number.NaN })).toBe(1);
    expect(exposureBoost({ ...SILENT_DRIVE, high: 5 })).toBeCloseTo(1.35, 9);
  });
});

describe("the listener", () => {
  function fakeSpectrum(bins: () => Float32Array) {
    const calls = { opened: 0, closed: 0, reads: 0 };
    const open = (): MasterSpectrum => {
      calls.opened++;
      return {
        sampleRate: RATE,
        read(into) { calls.reads++; into.set(bins()); return true; },
        close() { calls.closed++; },
      };
    };
    return { calls, open };
  }

  test("opens the tap on its first read, keeps one, and closes it once", () => {
    const { calls, open } = fakeSpectrum(() => spectrum({ bass: -20 }));
    const listener = createBusListener(open);
    expect(calls.opened).toBe(0); // nothing until a frame reads
    expect(listener.read(1000)).not.toBeNull();
    expect(listener.read(1033)).not.toBeNull();
    expect(calls.opened).toBe(1);
    listener.close();
    listener.close();
    expect(calls.closed).toBe(1);
    expect(listener.read(1066)).toBeNull();
    expect(calls.opened).toBe(1);
  });

  test("no bus yet: nothing, and it looks again on the next frame", () => {
    let bus = false;
    const { calls, open } = fakeSpectrum(() => spectrum({ bass: -20 }));
    const listener = createBusListener(() => (bus ? open() : null));
    expect(listener.read(0)).toBeNull();
    bus = true;
    expect(listener.read(33)).not.toBeNull();
    expect(calls.opened).toBe(1);
    listener.close();
  });

  test("the harness's stand-in replaces the bus while it is set", () => {
    const { calls, open } = fakeSpectrum(() => spectrum({}));
    const listener = createBusListener(open);
    setVisualsInput(() => ({ bass: 0.5, mid: 0.25, high: 0.75, kick: 0 }));
    try {
      expect(listener.read(0)).toEqual({ bass: 0.5, mid: 0.25, high: 0.75, kick: 0 });
      expect(calls.opened).toBe(0);
    } finally {
      setVisualsInput(null);
      listener.close();
    }
  });
});
