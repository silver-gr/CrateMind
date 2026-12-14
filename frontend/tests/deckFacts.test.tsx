import { afterEach, describe, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
// Vite supplies these emitted module URLs in-app; the Maximizer flag and stand-in engine match tests/masterHost.test.ts, which
// shares this process and expects a build that has the Maximizer whichever file loads the audio modules first.
mock.module("../src/lib/audio/peak-limiter.worklet.js?worker&url", () => ({ default: "/test/peak-limiter.worklet.js" }));
mock.module("../src/lib/audio/master-tap.worklet.js?worker&url", () => ({ default: "/test/master-tap.worklet.js" }));
mock.module("../src/lib/audio/masterTap.worker.ts?worker&url", () => ({ default: "/test/masterTap.worker.js" }));
(globalThis as { __MAXIMIZER__?: boolean }).__MAXIMIZER__ = true;
mock.module("virtual:maximizer-engine", () => ({ loadMaximizer: async () => new ArrayBuffer(8), createMaximizer: () => { throw new Error("not stubbed"); } }));
const { DeckFacts } = await import("../src/components/DeckFacts");
import { buildBeatGrid, type BeatGrid } from "../src/lib/beatGrid";
import { getDeckTempos, keyRelation, lastSeconds, loopText, nextPart, publishDeckTempo, tempoGapText, timeLeftText } from "../src/lib/deckFacts";
import type { StructureSection } from "../src/lib/trackStructure";
import type { Track } from "../src/lib/types";
import { artistLibraryHref } from "../src/components/ArtistLink";
import { setPurePlaying } from "../src/lib/audio/purePlayState";
import { PURE_PLAYING_TIP } from "../src/lib/purePlayText";
import { api } from "../src/lib/api";
import { DEFAULT_PREFS, setPref } from "../src/lib/prefs";
import { forgetStructures, peekTrackStructure } from "../src/lib/trackStructureStore";
import type { TrackStructure } from "../src/lib/trackStructure";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

// 150 BPM: a bar is 1.6 s, bar 1 starts at 0:00.
const grid = buildBeatGrid({ bpm: 150, straight: true, anchor_s: 0, first_downbeat_index: 0, beats: null }, null, null)!;
const bar = 1.6;
const section = (startBar: number, bars: number, bass: boolean): StructureSection => ({ start_s: startBar * bar, beats: bars * 4, bass, level: bass ? 0.8 : 0.3 });
// Intro 16 bars, main 32, break 16, main 32, outro 8: the track ends at bar 104.
const sections = [section(0, 16, false), section(16, 32, true), section(48, 16, false), section(64, 32, true), section(96, 8, false)];
const duration = 104 * bar;

describe("bars to the next part", () => {
  test("counts bar lines to the next section and names it as the app does", () => {
    expect(nextPart(grid, sections, 0, duration)).toEqual({ bars: 16, to: "Κύριο μέρος" });
    expect(nextPart(grid, sections, 32.5 * bar, duration)).toEqual({ bars: 16, to: "Break" });
    expect(nextPart(grid, sections, 63.9 * bar, duration)).toEqual({ bars: 1, to: "Drop" });
    expect(nextPart(grid, sections, 70 * bar, duration)).toEqual({ bars: 26, to: "Κλείσιμο" });
  });
  test("a build-up is named, and the main part after it is the «Drop»", () => {
    const built: StructureSection[] = [section(0, 16, false), { ...section(16, 8, true), kind: "buildup" }, section(24, 72, true), section(96, 8, false)];
    expect(nextPart(grid, built, 0, duration)).toEqual({ bars: 16, to: "Build-up" });
    expect(nextPart(grid, built, 20 * bar, duration)).toEqual({ bars: 4, to: "Drop" });
    expect(nextPart(grid, built, 30 * bar, duration)).toEqual({ bars: 66, to: "Κλείσιμο" });
  });
  test("in the last section it counts to the end of the track", () => {
    expect(nextPart(grid, sections, 98 * bar + 0.1, duration)).toEqual({ bars: 6, to: "Τέλος" });
    expect(nextPart(grid, sections, 98 * bar, NaN)).toBeNull();
  });
  test("a section start a few ms off its bar line still counts as on it", () => {
    const loose = sections.map((s, i) => i === 2 ? { ...s, start_s: s.start_s + 0.02 } : s);
    expect(nextPart(grid, loose, 32.5 * bar, duration)).toEqual({ bars: 16, to: "Break" });
  });
  test("with no measured sections it counts to the next phrase line of a trusted grid", () => {
    const phrased: BeatGrid = { ...grid, phrases: [0, 8 * bar, 16 * bar, 24 * bar] };
    expect(nextPart(phrased, null, 9.5 * bar, duration)).toEqual({ bars: 7, to: "Φράση" });
    expect(nextPart(phrased, [], 8 * bar + 0.01, duration)).toEqual({ bars: 8, to: "Φράση" });
    // Past the last measured line there is nothing to count down to.
    expect(nextPart(phrased, null, 25 * bar, duration)).toBeNull();
  });
  test("hidden with no grid and on a grid estimated from tempo and entry cue alone", () => {
    expect(nextPart(null, sections, 10, duration)).toBeNull();
    expect(nextPart({ ...grid, estimated: true }, sections, 10, duration)).toBeNull();
    // An estimate the owner gave a downbeat is trusted.
    expect(nextPart({ ...grid, estimated: true, overridden: true }, sections, 0, duration)).toEqual({ bars: 16, to: "Κύριο μέρος" });
    expect(nextPart(grid, sections, NaN, duration)).toBeNull();
  });
});

describe("facts row texts", () => {
  test("time left, rose in the last 30 seconds", () => {
    expect(timeLeftText(480, 228)).toBe("-4:12");
    expect(timeLeftText(480, 479.6)).toBe("-0:00");
    expect(timeLeftText(480, 500)).toBe("-0:00");
    expect(timeLeftText(0, 0)).toBe("-0:00");
    expect(timeLeftText(NaN, 3)).toBe("-0:00");
    expect(lastSeconds(480, 449)).toBe(false);
    expect(lastSeconds(480, 450)).toBe(true);
    expect(lastSeconds(0, 0)).toBe(false);
  });
  test("the loop chip prints whole beats and fractions", () => {
    expect(loopText(4)).toBe("LOOP 4");
    expect(loopText(16)).toBe("LOOP 16");
    expect(loopText(0.5)).toBe("LOOP 1/2");
    expect(loopText(0.125)).toBe("LOOP 1/8");
  });
  test("the centre cell says once whether the two keys mix, as Camelot codes", () => {
    expect(keyRelation("8A", "9A")).toEqual({ fit: true, a: "8A", b: "9A" });
    expect(keyRelation("8A", "3B")).toEqual({ fit: false, a: "8A", b: "3B" });
    expect(keyRelation("Am", "Em")).toEqual({ fit: true, a: "8A", b: "9A" });
    // An uncertain key («~8A») still takes part; a deck with no key leaves the line out.
    expect(keyRelation("~8A", "8A")?.fit).toBe(true);
    expect(keyRelation("8A", null)).toBeNull();
    expect(keyRelation(undefined, "")).toBeNull();
  });
  test("the tempo difference shows while both decks have a tempo", () => {
    expect(tempoGapText(145, 146.1)).toBe("Δ 1.1 BPM");
    expect(tempoGapText(146.1, 145)).toBe("Δ 1.1 BPM");
    expect(tempoGapText(145, null)).toBeNull();
  });
  test("each half publishes its tempo for the centre cell; an identical value keeps the snapshot", () => {
    publishDeckTempo("A", 145);
    const first = getDeckTempos();
    publishDeckTempo("A", 145);
    expect(getDeckTempos()).toBe(first);
    publishDeckTempo("B", 144);
    expect(getDeckTempos()).toEqual({ A: 145, B: 144 });
    publishDeckTempo("A", null); publishDeckTempo("B", null);
  });
});

describe("one deck's half of the facts row", () => {
  afterEach(() => { publishDeckTempo("A", null); publishDeckTempo("B", null); });
  const track: Track = { id: 611, absolute_path: "/synthetic/a.wav", file_name: "a.wav", extension: "wav", title: "Συνθετικό", artist: "Δοκιμή", key_text: "8A", missing: false, play_count: 0 };
  const half = (props: Partial<Parameters<typeof DeckFacts>[0]> = {}) => renderToString(
    <DeckFacts deck="A" track={track} time={228} duration={480} tempo={145} pitch="-0.7%" grid={grid} loop={{ beats: 4, on: false }} keyFormat="camelot" {...props}>
      <i data-overview />
    </DeckFacts>);
  const order = (html: string, labels: string[]) => labels.map(label => html.indexOf(label));

  test("from the outer edge to the playhead: title, LOOP, tempo, key, time left, then the deck's letter; the overview under them", () => {
    const html = half();
    const at = order(html, ["Συνθετικό", "LOOP 4", 'aria-label="Tempo, Deck A"', "8A", 'aria-label="Υπόλοιπο χρόνου, Deck A"', ">A</span>", "data-overview"]);
    expect(at.every((value, i) => value > -1 && (i === 0 || value > at[i - 1]))).toBe(true);
    expect(html).toContain('role="group" aria-label="Στοιχεία Deck A"');
    expect(html).toMatch(/aria-label="Υπόλοιπο χρόνου, Deck A"[^>]*>-4:12</);
    expect(html).toMatch(/aria-label="Tempo, Deck A"[^>]*>145\.0</);
    expect(html).toContain("-0.7%");
    expect(html.replace(/<!-- -->/g, "")).toContain("Συνθετικό</span> · <span>Δοκιμή</span>");
  });
  test("«Καθαρή αναπαραγωγή στο 0%»: while the deck plays on the direct path its «0.0%» is cyan with a tip; otherwise as before", () => {
    const before = half({ pitch: "0.0%" });
    expect(before).not.toContain("data-pure-play");
    setPurePlaying("A", true);
    try {
      const html = half({ pitch: "0.0%" });
      expect(html).toContain("data-pure-play");
      expect(html).toContain(`aria-label="0.0%, ${PURE_PLAYING_TIP}"`);
      expect(html).toMatch(/data-pure-play[^>]*text-cm-cyan/);
    } finally { setPurePlaying("A", false); }
    expect(half({ pitch: "0.0%" })).toBe(before);
  });
  test("the artist is plain text by itself and a link to the Library when the player passes onArtist", () => {
    // The loop's three buttons are the row's only buttons then.
    expect(half()).not.toMatch(/<button[^>]*>Δοκιμή/);
    expect(half().match(/<button/g)).toHaveLength(3);
    const html = half({ onArtist: () => {} });
    expect(html).toMatch(/<button type="button" title="Δοκιμή · εμφάνιση στα Αρχεία"[^>]*>Δοκιμή<\/button>/);
    expect(artistLibraryHref('Ixotul & Flowrest')).toBe("/library?q=" + encodeURIComponent('artist:"Ixotul & Flowrest"'));
  });
  test("deck B is mirrored, so both time-left numbers sit beside the playhead", () => {
    expect(half()).not.toContain("flex-row-reverse");
    const mirrored = half({ deck: "B", mirrored: true });
    expect(mirrored).toContain("flex-row-reverse");
    expect(mirrored).toContain("text-right");
  });
  test("a narrow half drops title, LOOP, the part's name and the pitch, in that order; the main numbers have no drop", () => {
    const html = half();
    expect(html).toMatch(/@max-\[600px\]\/facts:hidden[^>]*title="Συνθετικό · Δοκιμή"/);
    // The loop's group (÷2, the chip, ×2) drops out as one.
    expect(html).toMatch(/aria-label="Loop, Deck A" class="[^"]*@max-\[540px\]\/facts:hidden[^>]*>.*>LOOP 4</);
    expect(html).toMatch(/@max-\[380px\]\/facts:hidden[^>]*>-0\.7%</);
    expect(read("../src/components/DeckFacts.tsx")).toContain('<span data-facts-part-name className="@max-[470px]/facts:hidden"> → {part.to}</span>');
    for (const label of ['aria-label="Υπόλοιπο χρόνου, Deck A"', 'aria-label="Tempo, Deck A"']) {
      expect(html.match(new RegExp(`${label}[^>]*>`))?.[0]).not.toContain("hidden");
    }
    // The slot in the panel is the size container the steps measure.
    expect(read("../src/components/DeckViewSlot.tsx")).toContain("@container/facts relative flex min-w-0 flex-1");
  });
  test("rose means only the last 30 seconds; a running loop lights its chip in the deck colour", () => {
    expect(half()).not.toContain("text-cm-rose");
    expect(half({ time: 455 })).toMatch(/aria-label="Υπόλοιπο χρόνου, Deck A"[^>]*text-cm-rose[^>]*>-0:25</);
    // The explanation is the app's tooltip now: its text is the chip's `data-tip`, after the classes.
    // The chip is the loop's on/off button since 2026-12-01, with ÷2 and ×2 beside it.
    expect(half()).toMatch(/<button[^>]*aria-pressed="false"[^>]*text-cm-faint[^>]*data-tip="Πάτησε για loop με αυτό το μήκος, σε beats"[^>]*>LOOP 4</);
    expect(half({ loop: { beats: 8, on: true } })).toMatch(/<button[^>]*aria-pressed="true"[^>]*var\(--deck\)[^>]*data-tip="Τρέχει loop · πάτησε για έξοδο"[^>]*>LOOP 8</);
    expect(half()).toMatch(/aria-label="Μισό μήκος loop, Deck A"[^>]*>÷2<.*aria-label="Διπλό μήκος loop, Deck A"[^>]*>×2</);
  });
  test("a deck that cannot change its tempo shows no pitch, and one without a BPM a dash", () => {
    const html = half({ tempo: null, pitch: null });
    expect(html).toMatch(/aria-label="Tempo, Deck A"[^>]*>—</);
    expect(html).not.toContain("%<");
  });
  test("a window too short for the overview keeps the numbers alone", () => {
    expect(half()).toContain("data-overview");
    expect(half({ compact: true })).not.toContain("data-overview");
  });
});

describe("the facts live inside the deck", () => {
  const player = read("../src/components/MiniPlayer.tsx");
  test("MiniPlayer portals its half into its own slot, as a sibling of the lane's portal and before the deck's root", () => {
    expect(player).toMatch(/const factsPortal = twoDeck && \(\s*<DeckFacts deck=\{deck\} mirrored=\{mirrored\}/);
    expect(player).toMatch(/const overview = <DeckOverview deck=\{deck\}[\s\S]{0,430}onSeek=\{seekTo\}[^\n]*\/>;[\s\S]*?const factsPortal = [\s\S]*?variant=\{deckDisplay \? "display" : "row"\} slot=\{deckDisplay \? displaySlot : view\.facts\}[\s\S]*?\{overview\}\s*<\/DeckFacts>\s*\);/);
    // Fixed places in the fragment in both deck modes: the deck's root (and its <audio>) never moves, so it never remounts.
    expect(player).toMatch(/<>\s*\{lanePortal\}\s*\{factsPortal\}\s*<div\s/);
  });
  test("the controller's telemetry snapshot is not what feeds the row", () => {
    expect(read("../src/components/DeckFacts.tsx")).not.toContain("deckTelemetry");
    expect(read("../src/lib/deckFacts.ts")).not.toContain("deckTelemetry");
  });
});

describe("the place in the phrase («14/16 · Drop»)", () => {
  // The same layout, its first section 3 bars in: bars 0-2 come before the first block. Blocks: intro 13, main 16 + 16,
  // break 16, main 16 + 16, closing 8 (lib/phraseBlocks.ts).
  const ID = 9611;
  const placed: Track = { id: ID, absolute_path: "/synthetic/p.wav", file_name: "p.wav", extension: "wav", title: "Φράσεις", key_text: "8A", missing: false, play_count: 0 };
  const laid = [{ ...section(3, 13, false) }, ...sections.slice(1)];
  const structure: TrackStructure = { track_id: ID, version: 4, quality: 0.9, sections: laid, anchors: [16 * bar, 64 * bar], phrases: Array.from({ length: 13 }, (_, i) => i * 8 * bar) };
  const original = api.getTrackStructure;
  afterEach(() => {
    (api as { getTrackStructure: typeof api.getTrackStructure }).getTrackStructure = original;
    forgetStructures([ID]);
    setPref("factsPartView", DEFAULT_PREFS.factsPartView);
    setPref("overviewBlocks", DEFAULT_PREFS.overviewBlocks);
  });
  const seed = async () => {
    (api as { getTrackStructure: typeof api.getTrackStructure }).getTrackStructure = async (id: number) => ({ ...structure, track_id: id });
    peekTrackStructure(ID);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(peekTrackStructure(ID)).toBeTruthy();
  };
  const at = (time: number, props: Partial<Parameters<typeof DeckFacts>[0]> = {}) => renderToString(
    <DeckFacts deck="A" track={placed} time={time} duration={duration} tempo={150} pitch="0.0%" grid={grid} loop={{ beats: 4, on: false }} keyFormat="camelot" {...props}>
      <i data-overview />
    </DeckFacts>).replace(/<!-- -->/g, "");
  const place = (html: string) => {
    const start = html.lastIndexOf("<span", html.indexOf("data-facts-place"));
    return start < 0 || !html.includes("data-facts-place") ? "" : html.slice(start, html.indexOf("</span></span>", start) + 14);
  };

  test("by default: the bar in the block, the block's length and the part in its colour, with a tooltip", async () => {
    expect(DEFAULT_PREFS.factsPartView).toBe("phrase");
    await seed();
    const html = place(at(20.5 * bar));
    expect(html).toContain("data-facts-next-part");
    expect(html.replace(/<[^>]+>/g, "")).toBe("5/16Κύριο μέρος");
    expect(html).toContain('data-tip="Bar 5 από 16 της φράσης · Κύριο μέρος · 28 bars ως το Break"');
    expect(html).toMatch(/data-facts-part-name="true" class="[^"]*@max-\[470px\]\/facts:hidden[^"]*" style="color:var\(--cm-part-groove\)"/);
    expect(html).not.toContain("text-cm-amber");
    // The countdown's text is not shown beside it.
    expect(at(20.5 * bar)).not.toContain("bars<span");
  });

  test("amber in the part's last 8 bars, not at 9", async () => {
    await seed();
    expect(place(at(39.5 * bar))).not.toContain("text-cm-amber");
    const soon = place(at(40.5 * bar));
    expect(soon.replace(/<[^>]+>/g, "")).toBe("9/16Κύριο μέρος");
    expect(soon).toMatch(/text-cm-amber[^>]*>9</);
    expect(soon).toContain("8 bars ως το Break");
    expect(place(at(100.5 * bar))).toContain("ως το τέλος");
  });

  test("before the first block: «−3 · Εισαγωγή», muted, and «Εισαγωγή σε 3 bars»", async () => {
    await seed();
    const html = place(at(0.5 * bar));
    expect(html.replace(/<[^>]+>/g, "")).toBe("−3Εισαγωγή");
    expect(html).toContain('data-tip="Εισαγωγή σε 3 bars"');
    expect(html).not.toContain("var(--cm-part-edge)");
    expect(html).toMatch(/text-cm-muted[^>]*>−3</);
  });

  test("after the last block nothing; with «16 bars → Break» chosen the countdown as before", async () => {
    await seed();
    expect(at(104 * bar + 0.1)).not.toContain("data-facts-next-part");
    setPref("factsPartView", "countdown");
    const html = at(20.5 * bar);
    expect(html).not.toContain("data-facts-place");
    expect(html).toMatch(/data-facts-next-part[^>]*>.*>28<.*bars<span data-facts-part-name="true" class="@max-\[470px\]\/facts:hidden"> → Break<\/span>/);
    // A stored value that is no choice reads as the phrase view.
    setPref("factsPartView", "other" as "phrase");
    expect(at(20.5 * bar)).toContain("data-facts-place");
  });

  test("without blocks (no structure) the countdown shows in either choice", () => {
    const phrased: BeatGrid = { ...grid, phrases: [0, 8 * bar, 16 * bar, 24 * bar] };
    const html = renderToString(<DeckFacts deck="A" track={{ ...placed, id: 9612 }} time={9.5 * bar} duration={duration} tempo={150} pitch="0.0%" grid={phrased} loop={{ beats: 4, on: false }} keyFormat="camelot" />);
    expect(html).not.toContain("data-facts-place");
    expect(html.replace(/<!-- -->/g, "")).toContain("> → Φράση</span>");
  });

  test("the block row follows the overview, only with «Γραμμή φράσεων» exactly on and never in compact", async () => {
    await seed();
    const html = at(20.5 * bar);
    expect(html.indexOf("data-phrase-blocks")).toBeGreaterThan(html.indexOf("data-overview"));
    expect(html).toMatch(/<button[^>]*data-phrase-block="main"[^>]*data-active=""/);
    expect(at(20.5 * bar, { compact: true })).not.toContain("data-phrase-blocks");
    setPref("overviewBlocks", false);
    expect(at(20.5 * bar)).not.toContain("data-phrase-blocks");
    setPref("overviewBlocks", "yes" as unknown as boolean);
    expect(at(20.5 * bar)).not.toContain("data-phrase-blocks");
  });
});
