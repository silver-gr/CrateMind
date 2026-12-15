// «Μετρητής φράσεων»: where it is mounted and when it fits, what `buildMeter` reads from fake decks, and the row as rendered.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { PhraseMeterView } from "../src/components/PhraseMeterStrip";
import type { BeatGrid } from "../src/lib/beatGrid";
import { planSync, type SyncSource } from "../src/lib/deckSync";
import { TOP_BAR_HEIGHT, WAVE_DEFAULT_HEIGHT } from "../src/lib/deckView";
import type { DeckTransport } from "../src/lib/mix/deckTransport";
import { NEUTRAL_FX } from "../src/lib/mixer";
import type { MixDeck } from "../src/lib/mixPoint";
import { nextUpFits } from "../src/lib/nextUp";
import {
  METER_READ_MS, PHRASE_METER_GAP, PHRASE_METER_HEIGHT, PHRASE_METER_HELP, PHRASE_METER_ROW, RULER_DRAW_MS, buildMeter, keptStructureIo,
  meterKey, phraseMeterFits, rulerClock, type MeterSide, type MeterView,
} from "../src/lib/phraseMeter";
import { PHRASE_FALLBACK_BARS, phraseAligned } from "../src/lib/phraseSync";
import type { PhraseIo } from "../src/lib/phraseSyncActions";
import type { DeckId } from "../src/lib/player";
import { DEFAULT_PREFS } from "../src/lib/prefs";
import type { StructureSection, TrackStructure } from "../src/lib/trackStructure";

const source = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");

describe("where the row stands", () => {
  test("off by default, mounted only by DeckViewSlot, before the next-up strip and counted in its height", () => {
    expect(DEFAULT_PREFS.phraseMeter).toBe(false);
    const slot = source("components/DeckViewSlot.tsx");
    expect(slot).toContain("const meter = meterOn && (meterInRow || phraseMeterFits(");
    expect(slot).toContain("(meterStrip ? PHRASE_METER_HEIGHT : 0)");
    expect(slot.indexOf("{meterStrip && <PhraseMeterStrip />}")).toBeGreaterThan(-1);
    expect(slot.indexOf("{meterStrip && <PhraseMeterStrip />}")).toBeLessThan(slot.indexOf("{nextUp && <NextUpStrip />}"));
    for (const file of ["components/MiniPlayer.tsx", "components/DeckFacts.tsx", "components/DeckDock.tsx", "components/layout/AppShell.tsx"]) {
      expect(source(file)).not.toContain("PhraseMeterStrip");
    }
  });

  test("52 px (4 px gap, a 48 px box: a 1 px border round two 21 px rows 4 px apart), only with lanes or headers", () => {
    expect(PHRASE_METER_HEIGHT).toBe(52);
    expect(PHRASE_METER_HEIGHT - 4 - 2).toBe(2 * PHRASE_METER_ROW + PHRASE_METER_GAP);
    expect([PHRASE_METER_ROW, PHRASE_METER_GAP]).toEqual([21, 4]);
    expect(phraseMeterFits(2000, 262, "compact", WAVE_DEFAULT_HEIGHT)).toBe(false);
    expect(phraseMeterFits(2000, 262, "hidden", WAVE_DEFAULT_HEIGHT)).toBe(false);
  });

  test("from a 914 px window with the default dock (936 with the phrase blocks); next-up beside it from 960 px", () => {
    expect(phraseMeterFits(914, 262, "full", WAVE_DEFAULT_HEIGHT)).toBe(true);
    expect(phraseMeterFits(913, 262, "full", WAVE_DEFAULT_HEIGHT)).toBe(false);
    expect(phraseMeterFits(936, 262, "full", WAVE_DEFAULT_HEIGHT, true)).toBe(true);
    expect(phraseMeterFits(935, 262, "full", WAVE_DEFAULT_HEIGHT, true)).toBe(false);
    expect(nextUpFits(959, 262, "full", WAVE_DEFAULT_HEIGHT, TOP_BAR_HEIGHT + PHRASE_METER_HEIGHT)).toBe(false);
    expect(nextUpFits(960, 262, "full", WAVE_DEFAULT_HEIGHT, TOP_BAR_HEIGHT + PHRASE_METER_HEIGHT)).toBe(true);
  });
});

// 150 BPM decks with an intro of 16 bars then 16-bar parts: a part change every 25.6 s.
const BAR = 1.6;
const steady = (period: number): BeatGrid => ({ kind: "straight", anchor: 0, period, estimated: false, overridden: false });
const sec = (startBar: number, bass: boolean): StructureSection => ({ start_s: startBar * BAR, beats: 64, bass, level: bass ? 0.8 : 0.3 });
const PARTS: TrackStructure = { track_id: 1, version: 4, quality: 0.9, sections: Array.from({ length: 8 }, (_, i) => sec(16 * i, i % 2 === 1)), anchors: [], phrases: [] };
const DUR = 128 * BAR + 1;

type Deck = { position: number; playing?: boolean; grid?: BeatGrid; bpm?: number } | null;
function fakeIo(A: Deck, B: Deck, lock: DeckId | null = null): PhraseIo {
  const transport = (d: Deck, id: number): DeckTransport | null => d && ({
    trackId: id, engine: { positionAt: () => d.position, landsAt: () => 0, nudge: () => true, loop: null } as unknown as DeckTransport["engine"],
    media: null, onEngine: true, ready: true, playing: d.playing ?? true, rate: 1, position: () => d.position, duration: DUR,
    grid: d.grid ?? steady(0.4), cues: [], bpm: d.bpm ?? 150, trackBpm: d.bpm ?? 150, play: () => {}, pause: () => {}, seekTo: () => {},
  });
  const decks = { A: transport(A, 1), B: transport(B, 2) };
  const sources: Record<DeckId, SyncSource | null> = {
    A: A && { bpm: A.bpm ?? 150, engine: true, fx: NEUTRAL_FX }, B: B && { bpm: B.bpm ?? 150, engine: true, fx: NEUTRAL_FX },
  };
  return {
    transport: d => decks[d], owner: () => null, mixIdle: () => true, locked: () => lock, source: d => sources[d],
    structure: () => PARTS, sync: () => {}, toast: () => {},
  };
}
const mix = (d: NonNullable<Deck>): MixDeck => ({ grid: d.grid ?? steady(0.4), bpm: d.bpm ?? 150, position: d.position, duration: DUR, structure: PARTS });

describe("buildMeter", () => {
  test("each deck's part and its bar, with no progress: the view changes once a bar", () => {
    const view = buildMeter(fakeIo({ position: 8 * BAR }, { position: 24 * BAR }));
    expect(view.A?.spot).toEqual({ name: "Εισαγωγή", bar: 9, bars: 16, level: "sections", nextName: "Κύριο μέρος" });
    expect(view.B?.spot).toMatchObject({ name: "Κύριο μέρος", bar: 9, bars: 16 });
    const spotAt = (bar: number) => buildMeter(fakeIo({ position: bar * BAR }, { position: 24 * BAR })).A?.spot;
    expect(spotAt(8.1)).toEqual(view.A!.spot);
    expect(spotAt(8.9)).toEqual(view.A!.spot);
    expect(spotAt(9)).not.toEqual(view.A!.spot);
  });

  test("an unsure structure counts 8-bar phrases, as before", () => {
    const io = fakeIo({ position: 8 * BAR }, { position: 24 * BAR });
    const unsure = buildMeter({ ...io, structure: () => ({ ...PARTS, quality: 0.5 }) });
    expect(unsure.A?.spot).toMatchObject({ level: "phrases", bar: 1, bars: 8 });
    expect(unsure.A?.spot && "progress" in unsure.A.spot).toBe(false);
  });

  test("the centre says «yes» exactly when the decks change part together", () => {
    for (const [a, b] of [[8, 24], [8, 25], [8.1, 24], [3, 40], [20, 36.05]]) {
      const view = buildMeter(fakeIo({ position: a * BAR }, { position: b * BAR }));
      const aligned = phraseAligned(mix({ position: b * BAR }), mix({ position: a * BAR }), 1);
      expect({ a, b, centre: view.centre }).toEqual({ a, b, centre: aligned ? "yes" : "no" });
    }
    expect(buildMeter(fakeIo({ position: 8 * BAR }, { position: 24 * BAR })).centre).toBe("yes");
    expect(buildMeter(fakeIo({ position: 8 * BAR }, { position: 25 * BAR })).centre).toBe("no");
  });

  test("no centre while one deck plays and the other is paused, or a deck is empty", () => {
    expect(buildMeter(fakeIo({ position: 8 * BAR }, { position: 24 * BAR, playing: false })).centre).toBeNull();
    const half = buildMeter(fakeIo({ position: 8 * BAR }, null));
    expect(half.centre).toBeNull();
    expect(half.B).toBeNull();
    expect(half.A?.press).toMatchObject({ ok: false });
  });

  test("with the lock on A, the centre reads A against B at the fold Sync gives A", () => {
    const A = { position: 8 * BAR, grid: steady(0.8), bpm: 75 }, B = { position: 24 * BAR };
    const fold = planSync({ bpm: 75, engine: true, fx: NEUTRAL_FX }, { bpm: 150, engine: true, fx: NEUTRAL_FX });
    if (!fold.ok) throw new Error("no fold");
    expect(fold.fold).toBe(2);
    const aligned = phraseAligned(mix(A), mix(B), fold.fold);
    expect(buildMeter(fakeIo(A, B, "A")).centre).toBe(aligned === null ? null : aligned ? "yes" : "no");
  });

  test("equal views give one key", () => {
    const io = fakeIo({ position: 8 * BAR }, { position: 24 * BAR });
    expect(meterKey(buildMeter(io))).toBe(meterKey(buildMeter(io)));
    expect(meterKey(buildMeter(io))).not.toBe(meterKey(buildMeter(fakeIo({ position: 9 * BAR }, { position: 24 * BAR }))));
  });
});

describe("the row as rendered", () => {
  const side = (over: Partial<MeterSide> = {}): MeterSide => ({
    spot: { name: "Εισαγωγή", bar: 9, bars: 16, level: "sections", nextName: "Κύριο μέρος" },
    press: { ok: true, bars: 3, title: "Sync φράσης: …" }, nudgeOff: false, lit: false, ...over,
  });
  const render = (view: MeterView) => renderToString(<PhraseMeterView view={view} onSync={() => {}} onNudge={() => {}} />);
  const plain = (html: string) => html.replace(/<!-- -->/g, "");

  test("the centre, a lit side and a refused one", () => {
    const html = render({ A: side({ lit: true }), B: side({ press: { ok: false, title: "Τρέχει αυτόματη μετάβαση." } }), centre: "yes" });
    expect(html).toContain("ΦΡΑΣΗ");
    expect(html).toContain("✓");
    expect(html).toContain("(αλλάζουν μέρος μαζί)");
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('aria-disabled="true"');
    expect(html).toContain('data-tip="Τρέχει αυτόματη μετάβαση."');
    expect(html).not.toContain('disabled=""');
    expect(render({ A: side(), B: side(), centre: "no" })).toContain("(δεν αλλάζουν μέρος μαζί)");
  });

  test("the part, its bar, the move and the unsure mark", () => {
    const html = plain(render({ A: side(), B: side({ spot: { ...side().spot!, level: "phrases" }, press: { ok: true, bars: -14, title: "x" } }), centre: null }));
    expect(html).toContain("Εισαγωγή");
    expect(html).toContain("9/16");
    expect(html).toContain("+3");
    expect(html).toContain("−14");
    expect(html).toContain("≈");
    expect(plain(render({ A: side(), B: null, centre: null }))).not.toContain("≈");
  });

  test("two rows, A over B, in four columns: controls, the ruler, the position and the status beside both", () => {
    const html = render({ A: side(), B: side(), centre: "yes" });
    expect(html).toMatch(/data-phrase-box[^>]*class="[^"]*grid-cols-\[auto_minmax\(0,1fr\)_auto_64px\] grid-rows-\[21px_21px\][^"]*gap-y-1/);
    expect(html).toMatch(/data-phrase-meter[^>]*class="[^"]*h-\[52px\] shrink-0 pt-1/);
    const a = html.indexOf('data-phrase-half="A"'), b = html.indexOf('data-phrase-half="B"');
    expect(a).toBeGreaterThan(-1);
    expect(b).toBeGreaterThan(a);
    expect(html.match(/data-phrase-controls="true" class="col-start-1[^"]*row-start-1/g)).toHaveLength(1);
    expect(html.match(/data-phrase-controls="true" class="col-start-1[^"]*row-start-2/g)).toHaveLength(1);
    expect(html.match(/<canvas data-phrase-ruler="[AB]"/g)).toHaveLength(2);
    expect(html.match(/col-start-2[^"]*row-start-1"><canvas data-phrase-ruler="A"/g)).toHaveLength(1);
    expect(html.match(/col-start-2[^"]*row-start-2"><canvas data-phrase-ruler="B"/g)).toHaveLength(1);
    expect(html.match(/data-phrase-position="true" class="col-start-3[^"]*min-w-\[128px\]/g)).toHaveLength(2);
    expect(html).toMatch(/data-phrase-status="true" class="col-start-4 row-span-2 row-start-1/);
    // Both decks keep their arrows back then forward, and their letter.
    for (const deck of ["A", "B"]) {
      const row = html.slice(html.indexOf(`data-phrase-half="${deck}"`));
      expect(row.indexOf('data-phrase-nudge="-1"')).toBeLessThan(row.indexOf('data-phrase-nudge="1"'));
      expect(row.slice(0, 1200)).toContain(`>${deck}</span>`);
    }
    // No progress bar: the ruler took its place.
    expect(html).not.toContain("data-phrase-fill");
  });

  test("one playhead line across both rulers, at the lanes' playhead share", () => {
    for (const [share, left] of [[0.5, "50%"], [1 / 3, "33.33333333333333%"], [0.25, "25%"]] as const) {
      const html = renderToString(<PhraseMeterView view={{ A: side(), B: side(), centre: null }} share={share} onSync={() => {}} onNudge={() => {}} />);
      expect(html.match(/data-phrase-playhead/g)).toHaveLength(1);
      expect(html).toMatch(/data-phrase-playhead="true" class="pointer-events-none relative z-10 col-start-2 row-span-2 row-start-1"/);
      expect(html).toContain(`left:calc(${left} - 1px)`);
      expect(html).toContain("w-[2px] bg-[var(--cm-playhead)]");
    }
    expect(source("components/PhraseMeterStrip.tsx")).toContain('const share = playheadShare(playhead);');
    expect(source("components/PhraseMeterStrip.tsx")).toContain('usePref("waveformPlayhead")');
  });

  test("the position keeps today's text: the part · bar/bars, «≈» at the 8-bar fallback, «—» with no grid", () => {
    const html = plain(render({ A: side(), B: side({ spot: null }), centre: null }));
    expect(html).toContain("Εισαγωγή");
    expect(html).toContain("9/16");
    expect(html).toContain("μετά: Κύριο μέρος");
    expect(html).toContain("—");
  });

  test("a deck with nothing loaded has no controls", () => {
    expect(render({ A: null, B: side(), centre: null }).match(/role="group"/g)?.length).toBe(1);
  });

  test("the strip reads on a 250 ms timer, draws no frames, sets no type size, and a Control-click never presses", () => {
    const strip = source("components/PhraseMeterStrip.tsx");
    expect(METER_READ_MS).toBe(250);
    expect(RULER_DRAW_MS).toBe(33);
    expect(strip).toContain("setInterval(tick, METER_READ_MS)");
    expect(strip).toContain("rulerClock(");
    expect(strip).not.toContain("requestAnimationFrame");
    expect(strip).not.toContain("text-legend");
    expect(strip).not.toMatch(/text-\[(?:clamp\(|[0-9.]+(?:px|rem)\])/);
    expect(strip).toMatch(/const onSync = \(deck: DeckId, e: MouseEvent\) => \{ if \(e\.ctrlKey\) return;/);
    expect(strip).toMatch(/const onNudge = \(deck: DeckId, bars: 1 \| -1, e: MouseEvent\) => \{ if \(e\.ctrlKey\) return;/);
  });

  test("its help names the fallback phrase length; Settings puts the switch after the mix-point helper, in «Mixer»", () => {
    expect(PHRASE_METER_HELP).toContain(`${PHRASE_FALLBACK_BARS} bars`);
    const settings = source("pages/Settings.tsx");
    const at = settings.indexOf("label={PHRASE_METER_LABEL}");
    expect(at).toBeGreaterThan(settings.indexOf('label="Βοηθός σημείου μίξης"'));
    expect(at).toBeLessThan(settings.indexOf('<SettingsCard id={anchorDomId("deck-play")} title="Αναπαραγωγή">'));
  });
});

describe("the panel's io keeps each deck's structure", () => {
  test("the same track keeps its last structure while the store asks again; a new track never shows the old one", () => {
    const store = new Map<number, TrackStructure | null | undefined>([[1, PARTS], [2, null]]);
    const ids: Record<DeckId, number | null> = { A: 1, B: 2 };
    const base = fakeIo({ position: 8 * BAR }, { position: 24 * BAR });
    const io = keptStructureIo({ ...base, structure: id => store.get(id), transport: d => { const t = base.transport(d); return t && ids[d] !== null ? { ...t, trackId: ids[d] } : null; } });
    expect(io.structure(1)).toBe(PARTS);
    expect(io.structure(2)).toBeNull();
    store.set(1, undefined); store.set(2, undefined);               // an analysis ended: the store forgets and asks again
    expect(io.structure(1)).toBe(PARTS);
    expect(io.structure(2)).toBeNull();
    expect(io.structure(3)).toBeUndefined();                        // never seen: loading
    const next = { ...PARTS, quality: 0.7 };
    store.set(1, next);
    expect(io.structure(1)).toBe(next);
    ids.A = 5;                                                      // a new track on deck A: the old one is dropped at the next read
    io.prune();
    store.set(1, undefined);
    expect(io.structure(1)).toBeUndefined();
    expect(io.structure(2)).toBeNull();                             // still on deck B
  });
});

describe("the rulers' clock", () => {
  function clock() {
    let playing = false, hidden = false, draws = 0;
    const listeners = new Set<() => void>();
    const intervals = new Map<number, { fn: () => void; ms: number }>();
    let next = 1;
    const stop = rulerClock({
      playing: () => playing, hidden: () => hidden, draw: () => { draws++; },
      subscribe: l => { listeners.add(l); return () => listeners.delete(l); },
      setInterval: (fn, ms) => { const id = next++; intervals.set(id, { fn, ms }); return id; },
      clearInterval: h => { intervals.delete(h as number); },
    });
    const set = (p: boolean) => { playing = p; listeners.forEach(l => l()); };
    const beat = () => intervals.forEach(i => i.fn());
    return { stop, set, beat, intervals, listeners, hide: (h: boolean) => { hidden = h; }, draws: () => draws };
  }
  test("no timer at rest; one 33 ms timer while a deck plays; gone when both stop", () => {
    const c = clock();
    expect(c.intervals.size).toBe(0);
    c.set(true);
    expect([...c.intervals.values()].map(i => i.ms)).toEqual([RULER_DRAW_MS]);
    c.set(true);
    expect(c.intervals.size).toBe(1);
    c.beat(); c.beat();
    expect(c.draws()).toBe(2);
    c.set(false);
    expect(c.intervals.size).toBe(0);
    c.stop();
    expect(c.listeners.size).toBe(0);
  });
  test("draws nothing while the page is hidden", () => {
    const c = clock();
    c.set(true);
    c.hide(true);
    c.beat(); c.beat();
    expect(c.draws()).toBe(0);
    c.hide(false);
    c.beat();
    expect(c.draws()).toBe(1);
    c.stop();
    expect(c.intervals.size).toBe(0);
  });
  test("the live strip feeds it the decks' play state and keeps no animation frame", () => {
    const strip = source("components/PhraseMeterStrip.tsx");
    expect(strip).toContain("subscribe: subscribeDeckPlayState");
    expect(strip).toContain("playing.A || playing.B");
    expect(strip).toContain("hidden: () => document.hidden");
    expect(strip).toContain("if (document.hidden) return;");
    expect(strip).not.toContain("requestAnimationFrame");
    // At rest the rulers draw only when a deck moved or the text changed, and after a resize, a palette, theme or share change.
    expect(strip).toContain("if (changed || stand !== lastStand.current)");
    expect(strip).toContain("new ResizeObserver(");
    expect(strip).toContain("[share, theme, accent]");
    // The press keeps the live io; the text and the rulers read the kept one.
    expect(strip).toContain("const io = useMemo(() => keptStructureIo(), []);");
    expect(strip).toContain("phraseSyncPress(deck, { quietSuccess: true })");
  });
});
