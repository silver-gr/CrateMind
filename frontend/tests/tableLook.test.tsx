// The Library table's look since 2026-12-10 (the owner's): one «Κυματομορφή» column with the track's parts in their
// colours, first after «Track»; 50 px narrow columns; energy, darkness and melody as their bands (or the bar, by choice).
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { renderToString } from "react-dom/server";
import * as virtual from "@tanstack/react-virtual";
import { readFileSync } from "node:fs";
import TrackTable from "../src/components/TrackTable";
import { WaveStripCell } from "../src/components/WaveStripCell";
import { api } from "../src/lib/api";
import { preferenceStorage } from "../src/lib/preferenceStorage";
import { DEFAULT_PREFS, resetPrefs, setPref } from "../src/lib/prefs";
import { sectionSpans, type SectionSpan } from "../src/lib/sectionSpans";
import { matchSettingsSections, SETTINGS_SECTIONS } from "../src/lib/settingsSections";
import {
  LIBRARY_COLUMNS, OLD_DEFAULT_WIDTHS, TABLE_PREFERENCES_KEY, clampColumnWidth, createTablePreferenceStore, readTablePreferences,
} from "../src/lib/tablePreferences";
import type { StructureSection, StructureSummary } from "../src/lib/trackStructure";
import { clearStructureCache, requestStructureSummaries } from "../src/lib/trackStructureStore";
import type { Track } from "../src/lib/types";
import { partAt, partColumns, stripHoverText } from "../src/lib/waveStrip";
import { clearWaveStrips, requestWaveStrips } from "../src/lib/waveStripStore";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const settle = () => new Promise(resolve => setTimeout(resolve, 120));

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  };
}

describe("the column order", () => {
  test("track, its waveform, the sub-genre, then status, role and the ratings; no «Δομή» column", () => {
    expect(LIBRARY_COLUMNS.map(column => column.id as string)).toEqual([
      "track", "wave", "substyle", "status", "role", "energy", "darkness", "valence", "melody", "weirdness", "bpm", "key",
      "loudness", "quality", "duration", "genre", "soundcloud-plays", "soundcloud-likes", "last", "plays", "added", "created",
    ]);
    const wave = LIBRARY_COLUMNS.find(column => column.id === "wave")!;
    expect(wave).toMatchObject({ label: "Κυματομορφή", width: 148, minWidth: 72 });
    expect("hidden" in wave).toBe(false);
    expect("sortKey" in wave).toBe(false);
  });

  test("the four narrow columns are 50 px, the three ratings 112 px with a 72 px minimum", () => {
    const of = (id: string) => LIBRARY_COLUMNS.find(column => column.id === id)!;
    for (const id of ["duration", "loudness", "soundcloud-plays", "soundcloud-likes"]) expect(of(id)).toMatchObject({ width: 50, minWidth: 50 });
    for (const id of ["energy", "darkness", "melody"]) expect(of(id)).toMatchObject({ width: 112, minWidth: 72 });
    expect(clampColumnWidth("duration", 10)).toBe(50);
  });
});

describe("«Κυματομορφή» visibility from a stored map", () => {
  const stored = (visibility: Record<string, unknown>) => JSON.stringify({ version: 2, widths: {}, visibility });
  test("a map written before the merge (it holds `structure`) shows the column, in either profile", () => {
    expect(readTablePreferences(stored({ dj: { structure: true, wave: false } }), null, "dj").visibility.wave).toBe(true);
    expect(readTablePreferences(stored({ dj: { structure: false, wave: false } }), null, "dj").visibility.wave).toBe(true);
    expect(readTablePreferences(stored({ therapy: { structure: false, wave: false } }), null, "therapy").visibility.wave).toBe(true);
  });
  test("a map without `structure` reads `wave` as stored; no map shows it", () => {
    expect(readTablePreferences(stored({ dj: { wave: false } }), null, "dj").visibility.wave).toBe(false);
    expect(readTablePreferences(null, null, "dj").visibility.wave).toBe(true);
    expect(readTablePreferences(null, null, "therapy").visibility.wave).toBe(true);
  });
  test("migrate() writes the active map without `structure`, so a later hide stays", () => {
    const storage = memoryStorage({ [TABLE_PREFERENCES_KEY]: stored({ dj: { structure: false, wave: false }, therapy: { structure: false } }) });
    const store = createTablePreferenceStore(storage, () => "dj");
    store.migrate();
    const written = JSON.parse(storage.values.get(TABLE_PREFERENCES_KEY)!);
    expect("structure" in written.visibility.dj).toBe(false);
    expect(written.visibility.dj.wave).toBe(true);
    expect("structure" in written.visibility.therapy).toBe(true);   // the other profile runs the rule when it is active
    store.setVisible("wave", false);
    expect(createTablePreferenceStore(storage, () => "dj").getSnapshot().visibility.wave).toBe(false);
  });
});

describe("stored widths move once from the old defaults", () => {
  test("old defaults become the new ones, a tuned width stays, and `rev` makes it a one-off", () => {
    expect(OLD_DEFAULT_WIDTHS).toEqual({ duration: 96, loudness: 72, "soundcloud-plays": 65, "soundcloud-likes": 64, energy: 136, darkness: 138, melody: 135 });
    const old = JSON.stringify({ version: 2, widths: { duration: 96, loudness: 72, energy: 136, darkness: 138, melody: 135, structure: 132, wave: 200 }, visibility: {} });
    expect(readTablePreferences(old, null, "dj").widths).toMatchObject({ duration: 50, loudness: 50, energy: 112, darkness: 112, melody: 112, wave: 200 });
    expect("structure" in readTablePreferences(old, null, "dj").widths).toBe(false);
    const tuned = JSON.stringify({ version: 2, widths: { duration: 80 }, visibility: {} });
    expect(readTablePreferences(tuned, null, "dj").widths.duration).toBe(80);
    const storage = memoryStorage({ [TABLE_PREFERENCES_KEY]: old });
    const store = createTablePreferenceStore(storage, () => "dj");
    store.migrate();
    const written = JSON.parse(storage.values.get(TABLE_PREFERENCES_KEY)!);
    expect(written).toMatchObject({ version: 2, rev: 1 });
    expect(written.widths.duration).toBe(50);
    store.setWidth("duration", 96);
    expect(createTablePreferenceStore(storage, () => "dj").getSnapshot().widths.duration).toBe(96);
  });
});

describe("the part helpers", () => {
  const sections: StructureSection[] = [
    { start_s: 0, beats: 64, bass: false, level: 0.3 },
    { start_s: 26, beats: 128, bass: true, level: 1 },
    { start_s: 80, beats: 32, bass: false, level: 0.3 },
    { start_s: 93, beats: 16, bass: true, level: 0.6, kind: "buildup" },
    { start_s: 100, beats: 128, bass: true, level: 1 },
    { start_s: 153, beats: 32, bass: false, level: 0.3 },
    { start_s: 166, beats: 64, bass: false, level: 0.2 },
  ];
  const covers = (columns: { x: number; w: number }[], width: number) => {
    let at = 0;
    for (const column of columns) { expect(column.x).toBe(at); expect(column.w).toBeGreaterThan(0); at += column.w; }
    expect(at).toBe(width);
  };
  test("partColumns covers the strip once with no gap", () => {
    for (const count of [1, 2, 7]) {
      const spans = sectionSpans(sections.slice(0, count), 192);
      for (const width of [48, 124, 248]) covers(partColumns(spans, 192, width), width);
    }
    expect(partColumns([], 192, 100)).toEqual([]);
    expect(partColumns(sectionSpans(sections, 192), 0, 100)).toEqual([]);
  });
  test("partAt: start inclusive, end exclusive, the last part takes the end", () => {
    const spans = sectionSpans(sections, 192);
    expect(partAt(spans, 0)?.start_s).toBe(0);
    expect(partAt(spans, 25.99)?.start_s).toBe(0);
    expect(partAt(spans, 26)?.start_s).toBe(26);
    expect(partAt(spans, 192)?.start_s).toBe(166);
    expect(partAt(spans, 193)).toBeNull();
    expect(partAt(spans, Number.NaN)).toBeNull();
  });
  test("stripHoverText: the part's name and the time, «≈» when unsure, the time alone without a part", () => {
    const drop: SectionSpan = { start_s: 100, end_s: 153, kind: "main", name: "Drop", bass: true };
    expect(stripHoverText(drop, false, "2:31")).toBe("Drop · 2:31");
    expect(stripHoverText(drop, true, "2:31")).toBe("≈ Drop · 2:31");
    expect(stripHoverText(null, false, "2:31")).toBe("2:31");
  });
});

describe("a «Κυματομορφή» cell", () => {
  const sure: StructureSummary = { quality: 0.9, sections: [{ start_s: 0, beats: 64, bass: false, level: 0.3 }, { start_s: 26, beats: 256, bass: true, level: 1 }] };
  const strip = { duration: 90, strip: btoa(String.fromCharCode(200, 7, 100, 95)) };
  afterEach(() => { clearWaveStrips(); clearStructureCache(); });
  async function prime(strips: Record<string, unknown>, structures: Record<string, StructureSummary>, ids: number[]) {
    const s = spyOn(api, "getWaveformStrips").mockImplementation(async () => strips as never);
    const t = spyOn(api, "getTrackStructures").mockImplementation(async () => structures);
    try {
      requestWaveStrips(ids.filter(id => String(id) in strips));
      requestStructureSummaries(ids.filter(id => id !== 99));
      await settle();
    } finally { s.mockRestore(); t.mockRestore(); }
  }
  const cell = (trackId: number, canPick = true, tabIndex = 0) => renderToString(<WaveStripCell trackId={trackId} width={124}
    palette="cratemind-dark" theme="dark" duration={90} tabIndex={tabIndex} onPick={canPick ? () => {} : undefined} />);

  test("a strip and a sure structure: the canvas, with the summary in its name", async () => {
    await prime({ "11": strip }, { "11": sure }, [11]);
    const html = cell(11);
    expect(html).toContain("<canvas");
    expect(html).toMatch(/role="slider" tabindex="0" aria-label="Κυματομορφή, 1:30, δομή: [^"]+"/);
    expect(html).toContain("Με Enter ακούς από εκεί.");
    expect(html).toContain('aria-valuemax="88" aria-valuenow="0" aria-valuetext="0:00"');
    expect(cell(11, false)).toMatch(/<canvas role="img" aria-label="Κυματομορφή, 1:30, δομή: [^"]+"/);
    expect(cell(11, false)).not.toContain("tabindex");
  });
  test("a structure and a strip answered none: the part blocks, one per section", async () => {
    await prime({ "12": null }, { "12": sure }, [12]);
    const html = cell(12, true, -1);
    expect(html).not.toContain("<canvas");
    expect(html).toContain('role="slider" tabindex="-1"');
    expect(html).toContain("data-part-blocks");
    expect(html.match(/data-section-kind=/g)).toHaveLength(2);
    expect(html).toContain('data-section-kind="main"');
  });
  test("a structure with the strip still unknown, or a strip with the structure still unknown: nothing yet", async () => {
    await prime({}, { "13": sure }, [13]);
    expect(cell(13)).toBe("");
    await prime({ "99": strip }, {}, [99]);   // the structure was never asked
    expect(cell(99)).toBe("");
  });
  test("neither: nothing", async () => {
    await prime({ "14": null }, {}, [14]);
    expect(cell(14)).toBe("");
  });
  test("the tint uses the decks' own unsure strength and one label at the lower-left corner", () => {
    const source = read("../src/components/WaveStripCell.tsx");
    expect(source).toContain('import { SECTION_STRIP_UNSURE_ALPHA } from "../lib/deckScroll";');
    expect(source).not.toContain("UNSURE_ALPHA = ");
    expect(source).toContain('context.globalCompositeOperation = "source-atop";');
    expect(source).toContain("absolute bottom-0 left-0 max-w-full truncate");
    expect(source).not.toMatch(/text-\[\d+px\]/);
  });
});

describe("energy, darkness and melody in the table", () => {
  const rated: Track = { id: 21, file_name: "a.wav", absolute_path: "/a.wav", extension: "wav", title: "Α", artist: "Β", play_count: 0, missing: false, energy: 7 };
  const melodic: Track = { ...rated, id: 22, energy: null, melody: 5 };
  let spies: ReturnType<typeof spyOn>[] = [];
  afterEach(() => { spies.forEach(spy => spy.mockRestore()); spies = []; resetPrefs(); });
  function render(tracks: Track[]) {
    spies.push(spyOn(virtual, "useVirtualizer").mockImplementation((options: any) => ({
      getTotalSize: () => options.count * options.estimateSize(),
      getVirtualItems: () => Array.from({ length: options.count }, (_, index) => ({ index, size: options.estimateSize(), start: options.scrollMargin + index * options.estimateSize() })),
      scrollToIndex: () => {},
    }) as any));
    spies.push(spyOn(preferenceStorage, "getItem").mockImplementation(() => null));
    return renderToString(<TrackTable tracks={tracks} variant="full" onSelect={() => {}} sortKey="key" sortDir="asc" onSort={() => {}} />);
  }
  const cellOf = (html: string, marker: string) => {
    const at = html.indexOf(marker);
    const start = html.lastIndexOf('role="cell"', at);
    return html.slice(start, html.indexOf('role="cell"', at));
  };

  test("the default is the bands", () => expect(DEFAULT_PREFS.tableRatings).toBe("bands"));

  test("DJ profile, bands: a read-only band meter with no number, and «—» without a value", () => {
    setPref("libraryProfile", "dj");
    setPref("tableRatings", "bands");
    const html = render([rated, melodic]);
    const energy = cellOf(html, 'aria-label="Ενέργεια" aria-valuemin');
    expect(energy).toContain('role="meter"');
    expect(energy).toContain('aria-valuetext="ώθηση"');
    expect(energy).not.toContain(">7<");
    expect(html).toContain('role="meter" aria-label="Μελωδία"');
    expect(html).not.toContain('title="7/10"');
    expect(html.match(/role="meter" aria-label="Ενέργεια"/g)).toHaveLength(1);   // the second row has no energy: «—»
  });

  test("the bar by choice, and always in therapy: today's bar and number", () => {
    setPref("libraryProfile", "dj");
    setPref("tableRatings", "bar");
    expect(render([rated])).toContain('title="7/10"');
    resetPrefs();
    spies.forEach(spy => spy.mockRestore()); spies = [];
    setPref("libraryProfile", "therapy");
    setPref("tableRatings", "bands");
    const therapy = render([rated]);
    expect(therapy).toContain('title="7/10"');
    expect(therapy).not.toContain('role="meter"');
  });

  test("Settings offers the choice in the DJ profile only, and its search finds it", () => {
    const settings = read("../src/pages/Settings.tsx");
    const card = settings.indexOf('<SettingsCard title="Πίνακας των Αρχείων">');
    expect(card).toBeGreaterThan(-1);
    const ratings = settings.indexOf('label="Ενέργεια, σκοτεινότητα και μελωδία"', card);
    expect(settings.lastIndexOf("{!therapy && (", ratings)).toBeGreaterThan(card);
    expect(settings).toContain('options={[{ value: "bands", label: "Ζώνες" }, { value: "bar", label: "Μπάρα και αριθμός" }]}');
    expect(matchSettingsSections(SETTINGS_SECTIONS, "ζώνες").map(section => section.id)).toContain("appearance");
  });
});
