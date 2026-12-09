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
import { PHRASE_METER_HEIGHT, PHRASE_METER_HELP, buildMeter, meterKey, phraseMeterFits, type MeterSide, type MeterView } from "../src/lib/phraseMeter";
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
    expect(slot).toContain("const meter = meterOn && phraseMeterFits(");
    expect(slot).toContain("(meter ? PHRASE_METER_HEIGHT : 0)");
    expect(slot.indexOf("{meter && <PhraseMeterStrip />}")).toBeGreaterThan(-1);
    expect(slot.indexOf("{meter && <PhraseMeterStrip />}")).toBeLessThan(slot.indexOf("{nextUp && <NextUpStrip />}"));
    for (const file of ["components/MiniPlayer.tsx", "components/DeckFacts.tsx", "components/DeckDock.tsx", "components/layout/AppShell.tsx"]) {
      expect(source(file)).not.toContain("PhraseMeterStrip");
    }
  });

  test("30 px, only with lanes or headers, from an 892 px window with the default dock; next-up beside it from 938 px", () => {
    expect(PHRASE_METER_HEIGHT).toBe(30);
    expect(phraseMeterFits(2000, 262, "compact", WAVE_DEFAULT_HEIGHT)).toBe(false);
    expect(phraseMeterFits(2000, 262, "hidden", WAVE_DEFAULT_HEIGHT)).toBe(false);
    expect(phraseMeterFits(892, 262, "full", WAVE_DEFAULT_HEIGHT)).toBe(true);
    expect(phraseMeterFits(891, 262, "full", WAVE_DEFAULT_HEIGHT)).toBe(false);
    expect(nextUpFits(937, 262, "full", WAVE_DEFAULT_HEIGHT, TOP_BAR_HEIGHT + 30)).toBe(false);
    expect(nextUpFits(938, 262, "full", WAVE_DEFAULT_HEIGHT, TOP_BAR_HEIGHT + 30)).toBe(true);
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
  test("each deck's part, its bar and its progress", () => {
    const view = buildMeter(fakeIo({ position: 8 * BAR }, { position: 24 * BAR }));
    expect(view.A?.spot).toEqual({ name: "Εισαγωγή", bar: 9, bars: 16, progress: 0.5, level: "sections", nextName: "Κύριο μέρος" });
    expect(view.B?.spot).toMatchObject({ name: "Κύριο μέρος", bar: 9, bars: 16 });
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
    spot: { name: "Εισαγωγή", bar: 9, bars: 16, progress: 0.5, level: "sections", nextName: "Κύριο μέρος" },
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

  test("half B mirrors half A, with the arrows still back then forward", () => {
    const html = render({ A: side(), B: side(), centre: null });
    const b = html.slice(html.indexOf('data-phrase-half="B"'));
    expect(b.slice(0, 400)).toContain("flex-row-reverse");
    expect(b).toContain("ml-auto");
    expect(b.indexOf('data-phrase-nudge="-1"')).toBeLessThan(b.indexOf('data-phrase-nudge="1"'));
    expect(html.match(/@container\/meter/g)?.length).toBe(2);
    expect(html).toMatch(/data-phrase-meter[^>]*class="[^"]*shrink-0/);
  });

  test("a deck with nothing loaded has no controls", () => {
    expect(render({ A: null, B: side(), centre: null }).match(/role="group"/g)?.length).toBe(1);
  });

  test("the strip reads on a 250 ms timer, draws no frames, sets no type size, and a Control-click never presses", () => {
    const strip = source("components/PhraseMeterStrip.tsx");
    expect(strip).toContain("setInterval(");
    expect(strip).toContain("250");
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
