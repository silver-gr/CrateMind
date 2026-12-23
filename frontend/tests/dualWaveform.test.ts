import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'bun:test';
import { buildBeatGrid, timeAfterBars, type BeatGrid } from '../src/lib/beatGrid';
import type { DetailWaveform } from '../src/lib/detailWaveform';
import {
  audioToSource, audioToX, curveLevel, curvePolyline, hitTestWindow, laneBeats, laneColumns, nudgeInLane, nudgeInLaneBar, playheadXs, rubberband,
  snapToBeat, snapWindow, sourceToAudio, stepBars, stepBeat, viewGeometry, windowAudioS, windowDescription, xToAudio, type WindowState,
} from '../src/lib/transitions/dualWaveform';

const straight = (bpm: number, anchor = 0): BeatGrid => buildBeatGrid({ bpm, straight: true, anchor_s: anchor, first_downbeat_index: 0, beats: null }, null, null)!;
const bar140 = 240 / 140;
const bar147 = 240 / 147;

describe('the shared audio axis', () => {
  test('audioToX and xToAudio round-trip with pxPerSec = width / (bars · barAudioS)', () => {
    const g = viewGeometry({ centerAudioS: 3, bars: 8 }, bar140, 1200);
    expect(g.pxPerSec).toBeCloseTo(1200 / (8 * bar140), 9);
    expect(audioToX(g, 3)).toBeCloseTo(600, 9);
    for (const a of [-5, 0, 2.5, 3, 11.7]) expect(xToAudio(g, audioToX(g, a))).toBeCloseTo(a, 9);
    for (const x of [0, 17, 600, 1199]) expect(audioToX(g, xToAudio(g, x))).toBeCloseTo(x, 9);
  });

  test('each lane maps source ↔ audio with its own anchor and rate', () => {
    const out = { anchorS: 60, rate: 1 };
    const inn = { anchorS: 12, rate: 0.9524 };
    expect(sourceToAudio(out, 60)).toBe(0);
    expect(sourceToAudio(out, 61.5)).toBeCloseTo(1.5, 9);
    expect(sourceToAudio(inn, 12)).toBe(0);
    // A bar of the incoming track spans barS / 0.9524 audio seconds.
    expect(sourceToAudio(inn, 12 + bar147)).toBeCloseTo(bar147 / 0.9524, 9);
    for (const a of [-3, 0, 4.2]) {
      expect(sourceToAudio(out, audioToSource(out, a))).toBeCloseTo(a, 9);
      expect(sourceToAudio(inn, audioToSource(inn, a))).toBeCloseTo(a, 9);
    }
  });

  test('bar lines of both lanes coincide at audio 0 and at every outgoing bar when rateIn equalises the tempos', () => {
    const outGrid = straight(140, 0.25), inGrid = straight(147, 0.4);
    const outStart = timeAfterBars(outGrid, 0.25, 20), inStart = timeAfterBars(inGrid, 0.4, 4);
    const rateIn = 140 / 147;
    const outBars = laneBeats({ grid: outGrid, anchorS: outStart, rate: 1 }, -0.01, 8 * bar140 + 0.01).filter(b => b.downbeat);
    const inBars = laneBeats({ grid: inGrid, anchorS: inStart, rate: rateIn }, -0.01, 8 * bar140 + 0.01).filter(b => b.downbeat);
    expect(outBars.length).toBe(9);
    expect(inBars.length).toBe(9);
    expect(outBars[0].audio).toBeCloseTo(0, 9);
    expect(inBars[0].audio).toBeCloseTo(0, 9);
    outBars.forEach((b, i) => expect(inBars[i].audio).toBeCloseTo(b.audio, 6));
    // At rate 1 the incoming bars drift apart from the outgoing ones.
    const unmatched = laneBeats({ grid: inGrid, anchorS: inStart, rate: 1 }, -0.01, 8 * bar140 + 0.01).filter(b => b.downbeat);
    expect(Math.abs(unmatched[4].audio - outBars[4].audio)).toBeGreaterThan(0.2);
  });

  test('playheads at unequal rates land on their own lane positions', () => {
    const g = viewGeometry({ centerAudioS: 0, bars: 8 }, bar140, 800);
    const out = { anchorS: 100, rate: 1.05 }, inn = { anchorS: 20, rate: 0.9 };
    const p = playheadXs(g, out, inn, { outS: 102.1, inS: 21.8 });
    expect(p.out).toBeCloseTo(audioToX(g, 2.1 / 1.05), 9);
    expect(p.in).toBeCloseTo(audioToX(g, 1.8 / 0.9), 9);
    expect(p.out).toBeCloseTo(p.in, 9); // both 2 s into the mix
  });

  test('the window spans its bars in source time divided by the outgoing rate', () => {
    expect(windowAudioS(straight(120), 10, 8, 1)).toBeCloseTo(16, 9);
    expect(windowAudioS(straight(120), 10, 8, 1.16)).toBeCloseTo(16 / 1.16, 9);
  });
});

describe('curves and hit testing', () => {
  test('curvePolyline maps 1 to the top and 0 to the bottom across [x0, x1]', () => {
    const pts = curvePolyline(new Float32Array([1, 0.5, 0]), 100, 300, 10, 50);
    expect(Array.from(pts)).toEqual([100, 10, 200, 30, 300, 50]);
    expect(Array.from(curvePolyline(new Float32Array([2, -1]), 0, 10, 0, 100))).toEqual([0, 0, 10, 100]);
  });

  test('curveLevel puts full volume and flat EQ at the top, with a signed filter around the middle', () => {
    expect(curveLevel('volume', 1)).toBe(1);
    expect(curveLevel('volume', 0)).toBe(0);
    expect(curveLevel('eq', 0)).toBe(1);
    expect(curveLevel('eq', -1)).toBe(0);
    expect(curveLevel('eq', -0.5)).toBe(0.5);
    expect(curveLevel('filter', 0)).toBe(0.5);
    expect(curveLevel('filter', -1)).toBe(0);
    expect(curveLevel('filter', 0.5)).toBe(0.75);
  });

  test('hitTestWindow: ±10 px edges, body, outside', () => {
    expect(hitTestWindow(205, 200, 400)).toBe('start');
    expect(hitTestWindow(191, 200, 400)).toBe('start');
    expect(hitTestWindow(189, 200, 400)).toBeNull();
    expect(hitTestWindow(395, 200, 400)).toBe('end');
    expect(hitTestWindow(410, 200, 400)).toBe('end');
    expect(hitTestWindow(300, 200, 400)).toBe('body');
    expect(hitTestWindow(411, 200, 400)).toBeNull();
    // A window under 40 px is all body.
    expect(hitTestWindow(203, 200, 212)).toBe('body');
    expect(hitTestWindow(209, 200, 212)).toBe('body');
    expect(hitTestWindow(186, 200, 212)).toBe('body');
    expect(hitTestWindow(185, 200, 212)).toBeNull();
  });

  test('rubberband is monotone, keeps the sign and stays below the dimension', () => {
    let prev = 0;
    for (const o of [1, 5, 20, 100, 1000, 1e6]) {
      const r = rubberband(o, 300);
      expect(r).toBeGreaterThan(prev);
      expect(r).toBeLessThan(300);
      expect(r).toBeLessThan(o);
      prev = r;
    }
    expect(rubberband(0, 300)).toBe(0);
    expect(rubberband(-50, 300)).toBeCloseTo(-rubberband(50, 300), 9);
  });
});

describe('snapping the window', () => {
  const outGrid = straight(120, 0.5); // 2 s bars
  const inGrid = straight(120, 0.25);
  const out = { grid: outGrid, duration: 200, rate: 1 };
  const inn = { grid: inGrid, duration: 180, rate: 1 };

  test('one incoming nudge direction for the buttons, Alt+arrows and the drag: → moves the lane right (entry a beat earlier)', () => {
    expect(nudgeInLane(inGrid, 10.25, 1)).toBeCloseTo(9.75, 9);
    expect(nudgeInLane(inGrid, 10.25, -1)).toBeCloseTo(10.75, 9);
    // A lane drawn from inStartS: a later source point sits further right when the entry is earlier.
    const x = (inStartS: number) => sourceToAudio({ anchorS: inStartS, rate: 1 }, 20);
    expect(x(nudgeInLane(inGrid, 10.25, 1))).toBeGreaterThan(x(10.25));
    const src = (f: string) => readFileSync(new URL(`../src/components/transitions/${f}`, import.meta.url), 'utf8');
    expect(src('TransitionWaveform.tsx')).toContain('nudgeInLane(P.in.grid, ws.inStartS, dir)');
    expect(src('TransitionEditorDialog.tsx')).toContain('const nudge = unit === "bar" ? nudgeInLaneBar : nudgeInLane');
    expect(src('TransitionEditorDialog.tsx')).toContain('inStartS: nudge(grids.in, inStartS, dir)');
  });

  test('incoming bar nudges keep the beat within the bar in both directions', () => {
    expect(nudgeInLaneBar(inGrid, 10.75, 1)).toBeCloseTo(8.75, 9);
    expect(nudgeInLaneBar(inGrid, 10.75, -1)).toBeCloseTo(12.75, 9);
  });

  test('incoming bar nudges follow a beat list through its tempo change', () => {
    const changing: BeatGrid = {
      kind: 'list', downIndex: 0, estimated: false, overridden: false,
      times: [0.25, 0.75, 1.25, 1.75, 2.25, 2.5, 2.75, 3, 3.25, 3.5, 3.75, 4],
    };
    expect(nudgeInLaneBar(changing, 1.25, -1)).toBeCloseTo(2.75, 9);
    expect(nudgeInLaneBar(changing, 2.75, 1)).toBeCloseTo(1.25, 9);
  });

  test('an entry bar nudge near the start clamps to the first incoming beat', () => {
    const ws = { outStartS: 100.5, bars: 8, inStartS: 0.75 };
    const next = snapWindow({ ...ws, inStartS: nudgeInLaneBar(inGrid, ws.inStartS, 1) }, out, inn, 'beat');
    expect(next).toEqual({ ...ws, inStartS: 0.25 });
    expect(snapWindow({ ...next, inStartS: nudgeInLaneBar(inGrid, next.inStartS, 1) }, out, inn, 'beat')).toEqual(next);
  });

  test('the stage handles Alt+Shift+arrows as the entry bar buttons and Alt+arrows as beats', () => {
    // Execute the component's real handler, with its closure supplied; no DOM renderer is installed in this suite.
    const source = readFileSync(new URL('../src/components/transitions/TransitionWaveform.tsx', import.meta.url), 'utf8');
    const at = source.indexOf('  function onKeyDown(');
    const end = source.indexOf('\n  // Over the whole stage', at);
    expect(at).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(at);
    const code = new Bun.Transpiler({ loader: 'tsx' }).transformSync(source.slice(at, end));
    const ws = { outStartS: 100.5, bars: 8, inStartS: 10.75 };
    for (const shiftKey of [true, false]) for (const [key, dir] of [['ArrowLeft', -1], ['ArrowRight', 1]] as const) {
      const committed: WindowState[] = [];
      let prevented = false, stopped = false;
      const scope = {
        drag: { current: null }, anim: { current: null },
        live: { current: { props: { out, in: { ...inn, anchorS: ws.inStartS }, window: ws } } },
        shown: () => ws, commit: (next: WindowState) => committed.push(next),
        nudgeInLane, nudgeInLaneBar, timeAfterBars, stepBeat, stepBars, snapWindow,
      };
      const handler = new Function('scope', `const { ${Object.keys(scope).join(', ')} } = scope;\n${code}\nreturn onKeyDown;`)(scope);
      handler({ key, altKey: true, shiftKey, preventDefault: () => { prevented = true; }, stopPropagation: () => { stopped = true; } });
      const nudge = shiftKey ? nudgeInLaneBar : nudgeInLane;
      const buttonResult = snapWindow({ ...ws, inStartS: nudge(inGrid, ws.inStartS, dir) }, out, inn, 'beat');
      expect(committed).toEqual([buttonResult]);
      expect(committed[0].inStartS).toBeCloseTo(ws.inStartS - dir * (shiftKey ? 2 : 0.5), 9);
      expect(prevented && stopped).toBe(true);
    }
    expect(source).toContain('Alt+Shift+ArrowLeft Alt+Shift+ArrowRight');
  });

  test('dragging the entry on the lanes lets it go on one of its beats, and the window stays', () => {
    // The component's real release handler, as above. `snapWindow` keeps the entry it is given, so the drag must choose the beat.
    const source = readFileSync(new URL('../src/components/transitions/TransitionWaveform.tsx', import.meta.url), 'utf8');
    const at = source.indexOf('  function endDrag('), end = source.indexOf('\n  /** Delete or Backspace', at);
    expect(at).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(at);
    const code = new Bun.Transpiler({ loader: 'tsx' }).transformSync(source.slice(at, end));
    const ws = { outStartS: 100.5, bars: 8, inStartS: 10.75 }, settled: WindowState[] = [];
    const scope = {
      curveUp: () => false, drag: { current: { pointerId: 1, moved: true, mode: 'in', origin: ws } }, liveBars: { current: null },
      live: { current: { props: { out, in: inn } } }, pending: { current: { ...ws, inStartS: 12.43 } },
      localX: () => 0, setCursor: () => {}, hitAt: () => null, settle: (next: WindowState) => settled.push(next), snapToBeat, snapWindow,
    };
    const handler = new Function('scope', `const { ${Object.keys(scope).join(', ')} } = scope;\n${code}\nreturn endDrag;`)(scope);
    handler({ pointerId: 1, currentTarget: { hasPointerCapture: () => false } }, false);
    expect(settled).toHaveLength(1);
    expect(settled[0]).toMatchObject({ outStartS: 100.5, bars: 8 });
    expect(settled[0].inStartS).toBeCloseTo(12.25, 9);
  });

  test('snapToBeat goes down, nearest and up on the grid', () => {
    expect(snapToBeat(outGrid, 10.2, 'down')).toBeCloseTo(10, 9);
    expect(snapToBeat(outGrid, 10.2, 'nearest')).toBeCloseTo(10, 9);
    expect(snapToBeat(outGrid, 10.3, 'nearest')).toBeCloseTo(10.5, 9);
    expect(snapToBeat(outGrid, 10.2, 'up')).toBeCloseTo(10.5, 9);
    expect(snapToBeat(outGrid, 10.5, 'up')).toBeCloseTo(10.5, 9);
  });

  test('the window start lands on a bar line and bars stay in 1..64', () => {
    const w = snapWindow({ outStartS: 101.2, bars: 8.4, inStartS: 30.25 }, out, inn);
    expect(w.outStartS).toBeCloseTo(100.5, 9);
    expect(w.bars).toBe(8);
    expect(w.inStartS).toBe(30.25);
    expect(snapWindow({ outStartS: 100, bars: 0, inStartS: 30 }, out, inn).bars).toBe(1);
    expect(snapWindow({ outStartS: 100, bars: 99, inStartS: 30 }, out, inn).bars).toBe(64);
  });

  // «Έξοδος με echo» runs the next track at its own tempo: its start, counted back from its bass, is between two of its beats.
  test('an entry between two beats is a chosen one: no edit of the window moves it, only the track\'s own bounds do', () => {
    const at = 30.1, w = { outStartS: 100.5, bars: 8, inStartS: at };
    for (const unit of ['bar', 'beat'] as const) for (const edit of [{ ...w, outStartS: 102.5 }, { ...w, outStartS: 101 }, { ...w, bars: 9 }]) {
      expect(snapWindow(edit, out, inn, unit).inStartS).toBe(at);
    }
    // A bar of «Είσοδος» keeps the place in the bar, so the bass stays as far from the cut as whole bars take it.
    expect(snapWindow({ ...w, inStartS: nudgeInLaneBar(inGrid, at, -1) }, out, inn, 'beat').inStartS).toBeCloseTo(at + 2, 9);
    expect(snapWindow({ ...w, inStartS: 170 }, out, inn).inStartS).toBeCloseTo(163.75, 9); // the last beat with 8 bars left
  });

  test('a next track whose first bar line is a few ms before 0:00 starts, and stays, on 0:00', () => {
    const early = { ...inn, grid: straight(120, -0.004) };
    expect(snapWindow({ outStartS: 102.504, bars: 8, inStartS: 0 }, out, early, 'beat')).toEqual({ outStartS: 102.5, bars: 8, inStartS: 0 });
    for (const inStartS of [-0.004, -3]) expect(snapWindow({ outStartS: 100.5, bars: 8, inStartS }, out, early).inStartS).toBe(0);
  });

  test('beat units keep a beat-aligned start', () => {
    expect(snapWindow({ outStartS: 101.1, bars: 4, inStartS: 30.25 }, out, inn, 'beat').outStartS).toBeCloseTo(101, 9);
  });

  test('the window is pulled back inside the outgoing track (source time)', () => {
    const w = snapWindow({ outStartS: 195, bars: 8, inStartS: 0.25 }, out, inn);
    expect(timeAfterBars(outGrid, w.outStartS, w.bars)).toBeLessThanOrEqual(200 + 1e-9);
    expect(w.bars).toBe(8);
    expect(w.outStartS).toBeCloseTo(182.5, 9); // the last bar line that still fits 8 bars before 200 s
    const early = snapWindow({ outStartS: -7, bars: 8, inStartS: 0.25 }, out, inn);
    expect(early.outStartS).toBeCloseTo(0.5, 9);
  });

  test('the incoming lane is bounded in its own source time at its own rate', () => {
    const fast = { ...out, rate: 1.16 };
    const slowIn = { ...inn, rate: 0.9 };
    const w = snapWindow({ outStartS: 100.5, bars: 8, inStartS: 179 }, fast, slowIn);
    const span = windowAudioS(outGrid, w.outStartS, w.bars, 1.16) * 0.9;
    expect(w.inStartS + span).toBeLessThanOrEqual(180 + 1e-9);
    expect(w.inStartS).toBeGreaterThanOrEqual(0);
    expect(snapWindow({ outStartS: 100.5, bars: 8, inStartS: -4 }, out, inn).inStartS).toBeCloseTo(0.25, 9);
  });

  test('bars shrink when a track is shorter than the window', () => {
    const short = { grid: inGrid, duration: 5, rate: 1 };
    const w = snapWindow({ outStartS: 100.5, bars: 8, inStartS: 0 }, out, short);
    expect(w.bars).toBe(2);
    expect(w.inStartS + windowAudioS(outGrid, w.outStartS, w.bars, 1)).toBeLessThanOrEqual(5 + 1e-9);
  });

  test('stepBars walks 1, 2, 4, 8, 16, 32, 64 and snaps odd values onto the ladder', () => {
    expect(stepBars(8, 1)).toBe(16);
    expect(stepBars(8, -1)).toBe(4);
    expect(stepBars(32, 1)).toBe(64);
    expect(stepBars(64, 1)).toBe(64);
    expect(stepBars(48, -1)).toBe(32);
    expect(stepBars(1, -1)).toBe(1);
    expect(stepBars(6, 1)).toBe(8);
    expect(stepBars(6, -1)).toBe(4);
  });

  test('windowDescription names the bars the window covers', () => {
    expect(windowDescription(outGrid, 100.5, 8)).toBe('μπάρες 51–58 · 8 bars');
    expect(windowDescription(outGrid, 100.5, 1)).toBe('μπάρα 51 · 1 bar');
  });
});

describe('lane columns', () => {
  const frames = 100;
  const detail: DetailWaveform = {
    version: 2, sampleRate: 100, hop: 10, win: 10, frames, duration: 10, digestHex: '',
    rms: Uint8Array.from({ length: frames }, (_, i) => (i < 50 ? 100 : 200)),
    peak: Uint8Array.from({ length: frames }, (_, i) => (i < 50 ? 150 : 250)),
    red: new Uint8Array(frames).fill(10), green: new Uint8Array(frames).fill(20), blue: new Uint8Array(frames).fill(30),
  };

  test('one [rms, peak, r, g, b] per column through sampleBands', () => {
    const cols = laneColumns(detail, 0, 10, 4);
    expect(cols.length).toBe(4);
    expect(cols[0][0]).toBeCloseTo(100, 6);
    expect(cols[0][1]).toBe(150);
    expect(cols[3][0]).toBeCloseTo(200, 6);
    expect(cols[3][1]).toBe(250);
    expect(cols[1].slice(2)).toEqual([10, 20, 30]);
  });

  test('columns outside the track are empty', () => {
    const cols = laneColumns(detail, -10, 20, 3);
    expect(cols[0]).toEqual([0, 0, 0, 0, 0]);
    expect(cols[2]).toEqual([0, 0, 0, 0, 0]);
    expect(cols[1][1]).toBe(250);
  });
});
