import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { renderToString } from "react-dom/server";
import * as virtual from "@tanstack/react-virtual";
import { readFileSync } from "node:fs";
import TrackTable from "../src/components/TrackTable";
import { preferenceStorage } from "../src/lib/preferenceStorage";
import { forgetLibraryState, refreshLibraryState } from "../src/lib/libraryState";
import type { GroupRow } from "../src/lib/libraryGrouping";
import type { Track } from "../src/lib/types";

const fixture: Track = {
  id: 1, file_name: "fixture.wav", absolute_path: "/fixture.wav", extension: "wav",
  title: "Πολύ μεγάλο όνομα κομματιού για ένα στενό panel", artist: "Ένας καλλιτέχνης",
  play_count: 0, missing: false, bpm: 150, key_analyzed: "~Am",
};

afterEach(() => {
  virtualizerSpy?.mockRestore();
  storageSpy?.mockRestore();
});

let virtualizerSpy: ReturnType<typeof spyOn> | undefined;
let storageSpy: ReturnType<typeof spyOn> | undefined;

function render({ compact = true, play = true, tracks = [fixture], visibility = null as Record<string, boolean> | null,
  selectedId = undefined as number | undefined, selectedIds = undefined as Set<number> | undefined, loading = false,
  rows = undefined as GroupRow[] | undefined, mountedFrom = 0, showEmpty = true } = {}) {
  // SSR does not measure a viewport; provide visible rows without changing the
  // table's sizing/column implementation or touching a real browser or library.
  virtualizerSpy = spyOn(virtual, "useVirtualizer").mockImplementation((options: any) => ({
    getTotalSize: () => options.count * options.estimateSize(),
    getVirtualItems: () => Array.from({ length: options.count }, (_, index) => ({
      index, size: options.estimateSize(), start: options.scrollMargin + index * options.estimateSize(),
    })).slice(mountedFrom),
    scrollToIndex: () => {},
  }) as any);
  storageSpy = spyOn(preferenceStorage, "getItem").mockImplementation(key => key === "cratemind:colw:v1"
    ? JSON.stringify({ "compact-track": 640, "compact-bpm": 640, "compact-key": 640, add: 640, bpm: 88 })
    : key === "cratemind:table:full:v2" && visibility
      ? JSON.stringify({ version: 2, widths: { bpm: 88 }, visibility }) : null);
  return renderToString(<TrackTable tracks={tracks} variant={compact ? "compact" : "full"}
    onSelect={() => {}} onPlay={play ? () => {} : undefined}
    sortKey="key" sortDir="asc" onSort={() => {}} selectedId={selectedId} loading={loading} rows={rows} showEmpty={showEmpty}
    {...(selectedIds ? { selectedIds, onSelectionChange: () => {} } : {})} />);
}

test("the virtual table counts its header and exposed groups and indexes even a partially mounted list", () => {
  const rows: GroupRow[] = [
    { kind: "header", groupId: "folded", label: "Πτυγμένη ομάδα", collapsed: true, count: 40 },
    { kind: "header", groupId: "open", label: "Ανοιχτή ομάδα", collapsed: false, count: 1 },
    { kind: "track", index: 0 },
  ];
  const grouped = render({ compact: false, rows, mountedFrom: 1, selectedId: fixture.id });
  expect(grouped).toContain('aria-rowcount="4"');
  expect([...grouped.matchAll(/role="row" aria-rowindex="(\d+)"/g)].map(match => Number(match[1]))).toEqual([1, 3, 4]);
  expect(grouped.match(/data-track-key-row="true"[^>]+tabindex="0"/g)).toHaveLength(1);
  expect(render({ tracks: [] })).toContain('aria-rowcount="1"');
});

test.each([true, false])("the virtual table overscans six rows per side: compact=%s", compact => {
  render({ compact });
  expect(virtualizerSpy?.mock.calls[0]?.[0]).toMatchObject({ overscan: 6 });
});

test("a missing file leaves its reason, artist, and remix readable in a selected row", () => {
  const track = { ...fixture, title: "Κομμάτι (Δοκιμή Remix)", missing: true };
  const html = render({ compact: false, tracks: [track], selectedId: track.id, selectedIds: new Set([track.id]), loading: true });
  expect(html).toMatch(/<span data-missing-mark="true"[^>]*text-cm-amber[^>]*><svg[^>]*aria-hidden="true"[\s\S]*?<\/svg>λείπει<\/span>/);
  expect(html).toContain(track.artist!);
  expect(html).toMatch(/<span data-remix-tag="true"> (?:<!-- -->)?\(Δοκιμή Remix\)<\/span>/);
  expect(html).not.toContain("opacity-40");
});

test("the library table gives empty guidance only when its list read was verified", () => {
  expect(render({ compact: false, tracks: [] })).toContain("data-empty-result");
  expect(render({ compact: false, tracks: [], loading: true })).not.toContain("data-empty-result");
  expect(render({ compact: false, tracks: [], showEmpty: false })).not.toContain("data-empty-result");
  expect(render({ compact: false, showEmpty: false })).toContain(fixture.title);
});

describe("TrackTable candidate panel layout", () => {
  test("ignores oversized compact saved widths and shares a panel-fitting header/body grid", () => {
    const html = render();
    const grids = [...html.matchAll(/grid-template-columns:([^";]+)/g)].map(match => match[1]);
    // Play and add have no column: the track gets the row's width and the two buttons lie over BPM and Key.
    expect(grids).toEqual(["minmax(0,1fr) 48px 52px", "minmax(0,1fr) 48px 52px"]);
    expect(html).not.toContain("640px");
    expect(html).not.toContain("min-width:");
    expect(html).not.toContain("overflow-x-auto");
    expect(html.match(/overflow-x-hidden/g)).toHaveLength(1);
    // The compact header sits above the scroller (so the scroller can carry the scroll fade without fading or un-blurring a
    // sticky header): both reserve the same stable gutter, and the panel never scrolls sideways, so their columns line up.
    // Since 2026-12-12 the rows' vertical bar takes no width (an overlay, OverlayScrollbar), so neither the scroller nor
    // the header reserves a gutter and their columns line up.
    expect(html).not.toContain("[scrollbar-gutter:stable]");
    expect(html).toContain("cm-overlay-scroller min-h-0 min-w-0 flex-1 overflow-y-auto");
    expect(html).toContain('data-overlay-scrollbar="true"');
    // Since 2026-12-01 the wrapper also paints the caption row's glass and edge, round at the top.
    expect(html).toContain('data-compact-head="true" class="panel-head-edge shrink-0 rounded-t-2xl bg-cm-glass-strong"');
    expect(html).not.toContain("sticky top-0");
    expect(html).toContain("scroll-fade-y overflow-x-hidden");
    expect(html.indexOf('role="columnheader"')).toBeLessThan(html.indexOf("scroll-fade-y"));
    expect(html).not.toContain('role="separator"');
    // Fixed columns total 100px, leaving the title room even in a 240px panel
    // with a conventional 15px vertical scrollbar gutter.
    expect(240 - 15 - (48 + 52)).toBeGreaterThan(0);
    expect(html).toContain("height:40px");
  });

  test.each([false, true])(
    "play takes no column: three headers, and one overlay cell over BPM and Key when it exists: play=%s",
    play => {
      const html = render({ play });
      expect(html.match(/role="columnheader"/g)).toHaveLength(3);
      expect(html.match(/role="cell"/g)).toHaveLength(play ? 4 : 3);
      expect(html.includes("data-row-actions")).toBe(play);
      expect(html.includes('aria-label="Ακρόαση track"')).toBe(play);
    },
  );

  test.each([true, false])("no row carries an add button, and play has no tooltip but the pointer hand: compact=%s", compact => {
    // The owner, 2026-12-10: the rows' + button is gone (the row menu and a drag add to the set), and the cover's play
    // button shows no «Ακρόαση» tooltip at all, only the hand.
    const html = render({ compact });
    expect(html).not.toContain("Προσθήκη στο set");
    const play = html.match(/<button[^>]*aria-label="Ακρόαση track"[^>]*>/)?.[0] ?? "";
    expect(play).not.toContain("title=");
    expect(play).toContain("cursor-pointer");
  });

  test("the overlay shows on hover, selection or keyboard focus, and BPM and Key fade out under it", () => {
    const idle = render();
    expect(idle).toContain("pointer-events-none opacity-0 group-hover/row:pointer-events-auto group-hover/row:opacity-100");
    expect(idle).toContain("focus-within:pointer-events-auto focus-within:opacity-100");
    expect(idle.match(/group-hover\/row:opacity-0/g)).toHaveLength(2); // the BPM and the Key cell
  });

  test("preserves full table resizing and scrolling", () => {
    const html = render({ compact: false });
    expect(html).toContain("overflow-x-auto");
    expect(html).toContain('role="separator"');
    const grids = [...html.matchAll(/grid-template-columns:([^";]+)/g)].map(match => match[1]);
    expect(grids).toHaveLength(2);
    for (const grid of grids) {
      expect(grid).toContain("88px");
      expect(grid).not.toContain("640px");
    }
    expect(html).toContain("height:52px");
    const headers = html.match(/<div[^>]*role="columnheader"[^>]*>.*?<\/div>/g) ?? [];
    const cells = html.match(/<div[^>]*role="cell"[^>]*>.*?<\/div>/g) ?? [];
    expect(headers.find(header => header.includes("Κατάσταση"))).toContain("justify-center px-1.5 text-center");
    expect(headers.find(header => header.includes("BPM"))).toContain("justify-center px-1.5 text-center");
    expect(cells.some(cell => cell.includes("ποτέ"))).toBe(false);
    expect(html).toContain("Μελωδία");
    expect(html).toContain("Ιδιορρυθμία");
    // One cell per header: the play button lies on the cover, inside the track cell, and there is no tick box.
    expect(cells).toHaveLength(headers.length);
  });

  test("explicit column choices keep full headers and cells aligned, including default-hidden columns", () => {
    const html = render({ compact: false, visibility: { genre: true, last: true, created: true, energy: false, role: false } });
    const headers = html.match(/role="columnheader"/g) ?? [];
    const cells = html.match(/role="cell"/g) ?? [];
    expect(cells).toHaveLength(headers.length); // the play button lies on the cover, inside the track cell
    expect(html).toContain("Δημιουργήθηκε");
    expect(html).toContain("Παίχτηκε");
    expect(html).toContain("Είδος");
    expect(html).not.toContain("Ενέργεια");
    expect(html).not.toContain("Ρόλος");
    expect([...html.matchAll(/grid-template-columns:([^";]+)/g)].map(match => match[1])[0])
      .toBe([...html.matchAll(/grid-template-columns:([^";]+)/g)].map(match => match[1])[1]);
  });

  test("retains the key-group divider independently of narrow columns", () => {
    const html = render({ tracks: [fixture, { ...fixture, id: 2, key_text: "2A" }] });
    expect(html.match(/data-key-group-end="true"/g)).toHaveLength(1);
  });

  test("checked, inspector-selected and both get distinct row styles; the left bar stays when both", () => {
    const tracks = [fixture, { ...fixture, id: 2 }, { ...fixture, id: 3 }, { ...fixture, id: 4 }];
    const html = render({ compact: false, tracks, selectedId: 1, selectedIds: new Set([1, 2]) });
    const rows = [...html.matchAll(/<div[^>]*role="row"[^>]*class="([^"]*group\/row[^"]*)"/g)].map(m => m[1]);
    const bar = "inset_2px_0_0_var(--color-cm-cyan)";
    expect(rows).toHaveLength(4);
    expect(rows[0]).toContain("bg-cm-cyan/[0.18]");   // both
    expect(rows[0]).toContain(bar);
    expect(rows[1]).toContain("bg-cm-cyan/[0.12]");   // in the selection only
    expect(rows[1]).not.toContain(bar);
    expect(rows[1]).toContain("border-cm-cyan/10");   // a run of checked rows reads as one block
    expect(rows[3]).toContain("bg-cm-contrast/[0.025]"); // zebra untouched
    expect(rows[2]).not.toContain("bg-cm-cyan");
  });
});

describe("TrackTable while a search runs", () => {
  test.each([true, false])("keeps the rows it has on screen, dimmed after a delay: compact=%s", compact => {
    const html = render({ compact, loading: true });
    expect(html).not.toContain("Φόρτωση");
    expect(html).toContain(fixture.title!);
    expect(html).toContain('aria-busy="true"');
    // Only the rows dim (never the scroller, whose sticky glass header must stay crisp), and only after 200 ms.
    expect(html).toMatch(/role="rowgroup" class="transition-opacity duration-\(--cm-dur-fast\) ease-out opacity-95 delay-200"/);
  });

  test("rows that are not waiting carry no dim and no delay", () => {
    const html = render();
    expect(html).toContain('aria-busy="false"');
    expect(html).toMatch(/role="rowgroup" class="transition-opacity duration-\(--cm-dur-fast\) ease-out"/);
    expect(html).not.toContain("opacity-95 delay-200");
  });

  test.each([[true, "Φόρτωση tracks…"], [false, "Φόρτωση συλλογής…"]])("shows the turntable only on a cold load: compact=%s", async (compact, title) => {
    const html = render({ compact, loading: true, tracks: [] });
    expect(html).toContain(title);
    // The side column waits with the one calm line; only the Library's own table keeps the turntable.
    expect(html.includes("cm-eq-bar")).toBe(!compact);
    expect(html.includes("delay-200 fill-mode-backwards")).toBe(compact);
    expect(html).not.toContain('role="rowgroup" class="transition-opacity');
    // No rows in a library that has tracks: the filter matched nothing. In an empty library: how to add music.
    await refreshLibraryState(async () => ({ configured: 1, connected: 1, tracks: 12, job: null }));
    const filtered = render({ compact, tracks: [] });
    expect(filtered).toContain("Δεν βρέθηκαν κομμάτια");
    expect(filtered).toContain("Χαλάρωσε το φίλτρο ή άλλαξε την αναζήτηση.");
    expect(filtered).not.toContain("Η συλλογή σου είναι άδεια");
    await refreshLibraryState(async () => ({ configured: 0, connected: 0, tracks: 0, job: null }));
    const empty = render({ compact, tracks: [] });
    expect(empty).toContain("Η συλλογή σου είναι άδεια");
    expect(empty).toContain("Πρόσθεσε τη μουσική σου");
    expect(empty).not.toContain("Δεν βρέθηκαν κομμάτια");
    forgetLibraryState();
  });

  test("the Library's count line keeps the last count", () => {
    const library = readFileSync(new URL("../src/pages/Library.tsx", import.meta.url), "utf8");
    expect(library).toContain("tracks.length === 0 && (verifiedQuery !== appliedQuery || listFailed)");
    expect(library).toContain('(loading || !listFailed ? "Φόρτωση…" : "άγνωστο")');
    expect(library).toContain('className={cn("truncate whitespace-nowrap text-2xs text-cm-muted", STALE_FADE, loading && STALE_DIM)}');
  });
});

test("column heads: an icon before the name for the ratings and the waveform, the icon alone for duration and plays, the name alone elsewhere", async () => {
  const table = await import("../src/components/TrackTable");
  expect(Object.keys(table.HEAD_ICON_NAMED).sort()).toEqual(["darkness", "energy", "melody", "wave"]);
  // The only icon-only heads (the owner, 2026-12-04: "only exceptions").
  expect(Object.keys(table.HEAD_ICON_ALONE).sort()).toEqual(["duration", "plays"]);
  // No icon for the key, the dates, LUFS, BPM, the role or the status.
  for (const id of ["key", "added", "created", "last", "loudness", "bpm", "role", "status"]) expect(id in table.HEAD_ICON_ALONE || id in table.HEAD_ICON_NAMED).toBe(false);
  const source = readFileSync(new URL("../src/components/TrackTable.tsx", import.meta.url), "utf8");
  // An icon-only head keeps its name as a title and for screen readers.
  expect(source).toContain('<span data-head-icon="alone" title={label} className="inline-flex items-center"><Alone aria-hidden="true" className="size-3.5 shrink-0" /><span className="sr-only">{label}</span></span>');
});

test("the filled status pill: a capital first letter, BANGER in capitals, 13 px with a 14 px icon", async () => {
  const { pillLabel } = await import("../src/components/ui/StatusBadge");
  expect(pillLabel("weapon")).toBe("BANGER");
  for (const status of ["approved", "testing", "avoid", "retired", "unknown"]) {
    const label = pillLabel(status);
    expect(label.charAt(0)).toBe(label.charAt(0).toUpperCase());
    expect(label.slice(1)).toBe(label.slice(1).toLowerCase());
  }
  const source = readFileSync(new URL("../src/components/ui/StatusBadge.tsx", import.meta.url), "utf8");
  expect(source).toContain("px-1.5 text-ui font-bold leading-[22px] text-black/85 light:text-white");
  expect(source).toContain('className="size-3.5 shrink-0" strokeWidth={2}');
});

test("the status column shows a filled pill with the status's icon, and rows are 52 px", () => {
  const source = readFileSync(new URL("../src/components/TrackTable.tsx", import.meta.url), "utf8");
  expect(source).toContain("<StatusBadge status={t.personal_status} profile={libraryProfile} solid />");
  expect(source).toContain("const rowHeight = compact ? 40 : tableRowHeight(rowSizeOf(rowPref), fontSize);");   // 52 px at the normal sizes (tests/tableSize.test.tsx)
  for (const [status, tone] of Object.entries({ testing: "blue", approved: "cyan", weapon: "chartreuse", retired: "muted", avoid: "rose" })) {
    const table = render({ compact: false, visibility: { status: true }, tracks: [{ ...fixture, personal_status: status }] });
    expect(table).toMatch(new RegExp(`data-status-pill="${status}"[^>]*class="[^"]*bg-cm-${tone}\\b`));
    expect(table).toMatch(/data-status-pill="[^"]+"[^>]*><svg[^>]+aria-hidden="true"/);
  }
});

test("the sub-genre cell: an outline pill with the glyph before the name, both in the sub-genre's colour", () => {
  const table = readFileSync(new URL("../src/components/TrackTable.tsx", import.meta.url), "utf8");
  expect(table).toContain("<SubstylePill value={key} dashed={fromArtist}");
  expect(table).toContain("από το επιβεβαιωμένο είδος του καλλιτέχνη");
  const source = readFileSync(new URL("../src/components/ui/SubstylePill.tsx", import.meta.url), "utf8");
  expect(source).toContain('<span data-substyle={value} style={{ color: substyleColor(value) }}');
  expect(source).toContain('border border-current/50 bg-cm-bg/55 px-1.5 text-ui font-medium leading-5');
  expect(source).toContain('{Mark && <Mark aria-hidden="true" color="inherit" className="size-4 shrink-0" />}');
  // One inherited from the artist's confirmed genre has a dashed outline at full strength, and says so.
  expect(source).toContain('dashed && "border-dashed"');
  expect(source).not.toContain('"opacity-60"');
});

test("the role cell is Set Builder's outlined chip with its icon, right after the status; role captions start with a capital", async () => {
  const { LIBRARY_COLUMNS } = await import("../src/lib/tablePreferences");
  const ids = LIBRARY_COLUMNS.map(column => column.id as string);
  expect(ids.indexOf("role")).toBe(ids.indexOf("status") + 1);
  const { capFirst } = await import("../src/components/ui/StatusBadge");
  expect([capFirst("άνοιγμα"), capFirst("γέφυρα"), capFirst("")]).toEqual(["Άνοιγμα", "Γέφυρα", ""]);
  const source = readFileSync(new URL("../src/components/TrackTable.tsx", import.meta.url), "utf8");
  expect(source).toContain('<SmartChip tone={ROLE_LOOK[role].tone} icon={ROLE_LOOK[role].icon} title={ROLE_MEANING[role]} className="max-w-full px-1.5 py-0.5 text-xs">{capFirst(ROLE_LABEL[role])}</SmartChip>');
  const sets = readFileSync(new URL("../src/components/SetTimeline.tsx", import.meta.url), "utf8");
  expect(sets).toContain("{capFirst(ROLE_LABEL[code])}</SmartChip>");
  // Set Builder's status is the Library table's filled pill.
  expect(sets).toContain("<StatusBadge status={row.profile?.personal_status} profile={libraryProfile} solid />");
});

test("«Κυματομορφή»: a row with a stored strip draws it in its own cell, shown by default and gone when hidden", async () => {
  const { api } = await import("../src/lib/api");
  const { clearWaveStrips, requestWaveStrips } = await import("../src/lib/waveStripStore");
  const { clearStructureCache, requestStructureSummaries } = await import("../src/lib/trackStructureStore");
  const strips = spyOn(api, "getWaveformStrips").mockImplementation(async (ids: number[]) =>
    Object.fromEntries(ids.map(id => [String(id), { duration: 90, strip: btoa(String.fromCharCode(200, 7, 100, 95)) }])));
  // The cell draws once both the strip and the structure are known (here: the track has none).
  const structures = spyOn(api, "getTrackStructures").mockImplementation(async () => ({}));
  try {
    requestWaveStrips([fixture.id]);
    requestStructureSummaries([fixture.id]);
    await new Promise(resolve => setTimeout(resolve, 120));
    const hidden = render({ compact: false, play: false, add: false, visibility: { wave: false } });
    expect(hidden).not.toContain("data-wave-cell");
    virtualizerSpy?.mockRestore(); storageSpy?.mockRestore();
    const shown = render({ compact: false, play: false, add: false });
    expect(shown).toContain("data-wave-cell");
    expect(shown).toContain('aria-label="Κυματομορφή, 1:30"');
    expect(shown).toContain("Κυματομορφή");   // the head
    // The hairline after «Track» stands on the track's own head and cell; the status no longer carries one.
    expect(shown).toContain('class="px-3 micro-caption text-cm-faint relative h-full min-w-0 flex items-center justify-start text-left border-r border-cm-contrast/8"');
    expect(shown).toContain('class="flex min-w-0 items-center gap-2.5 px-3 pb-px border-r border-cm-contrast/8"');
    expect(shown).toContain('<div role="cell" class="flex h-full min-w-0 items-center justify-center px-1.5"><');
    expect(shown).not.toContain('items-center justify-center px-1.5 border-l');
  } finally {
    strips.mockRestore();
    structures.mockRestore();
    clearWaveStrips();
    clearStructureCache();
  }
});
