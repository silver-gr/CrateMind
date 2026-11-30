import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { OldFieldConversions, OldFieldConversionsView, type ConversionResults } from "../src/components/OldFieldConversions";
import { TRACK_TAGS_CHANGED, announceTrackTags } from "../src/lib/profileUpdates";
import { tagTrackIds } from "../src/lib/tasteConversions";
import type { TasteConversionsOverview } from "../src/lib/types";

const PARTS = [
  { source: "long melodic break", target: "μελωδικό break", count: 2, missing: false },
  { source: "cinematic", target: "κινηματογραφικό break", count: 0, missing: false },
  { source: "fakeout", target: "fakeout", count: 0, missing: false },
];

function overview(patch: Partial<TasteConversionsOverview> = {}): TasteConversionsOverview {
  return {
    conversions: [
      { kind: "intensity_energy", count: 12, blocked: null, vocabulary_label: null, source_count: 0, parts: [] },
      { kind: "break_character", count: 2, blocked: null, vocabulary_label: "Χαρακτήρας", source_count: 2, parts: PARTS },
      { kind: "bridge_role", count: 0, blocked: null, vocabulary_label: null, source_count: 0, parts: [] },
    ],
    batches: [],
    ...patch,
  };
}

function render(data: TasteConversionsOverview, busy: string | null = null, results: ConversionResults = {}): string {
  // React marks the seams between text pieces with comments; the tests read the text as the DJ does.
  return renderToString(
    <MemoryRouter>
      <OldFieldConversionsView overview={data} busy={busy} results={results} onRun={() => {}} onUndo={() => {}} />
    </MemoryRouter>,
  ).replace(/<!-- -->/g, "");
}

const count = (html: string, text: string) => html.split(text).length - 1;

describe("Settings › Metadata › «Παλιά πεδία»", () => {
  test("three rows, each with its count and a button only when there is something to copy", () => {
    const html = render(overview());
    expect(html).toContain("Παλιά πεδία");
    expect(html).toContain("Ένταση → Ενέργεια");
    expect(html).toContain("Διάλειμμα → Χαρακτήρας");
    expect(html).toContain("Ρόλος μετάβασης «γέφυρα» → Ρόλος στο set");
    expect(html).toContain("12 κομμάτια");
    expect(html).toContain("2 κομμάτια");
    expect(count(html, "Αντιγραφή…")).toBe(2);       // the row with 0 offers no button
    expect(count(html, "Κανένα κομμάτι")).toBe(1);
    expect(html).not.toContain("Αναίρεση…");
    expect(html).not.toContain('role="status"');
  });

  test("a renamed vocabulary shows under its own name", () => {
    const data = overview();
    data.conversions[1] = { ...data.conversions[1], vocabulary_label: "Ύφος" };
    const html = render(data);
    expect(html).toContain("Διάλειμμα → Ύφος");
    expect(html).toContain("στο λεξιλόγιο «Ύφος»");
  });

  test("without the vocabulary the row explains itself and offers nothing", () => {
    const data = overview();
    data.conversions[1] = { ...data.conversions[1], blocked: "no_vocabulary", count: 0, vocabulary_label: null, source_count: 2,
      parts: PARTS.map(part => ({ ...part, count: 0 })) };
    const html = render(data);
    expect(html).toContain("Το λεξιλόγιο «Χαρακτήρας» δεν έχει φορτωθεί σε αυτή τη βιβλιοθήκη");
    expect(html).toContain("2 κομμάτια έχουν τέτοιο «Διάλειμμα».");
    expect(count(html, "Αντιγραφή…")).toBe(1);        // only «Ένταση → Ενέργεια»
    expect(count(html, "Κανένα κομμάτι")).toBe(1);    // only the bridge row: a blocked row shows neither
  });

  test("a missing value is named, and its tracks are not offered", () => {
    const data = overview();
    data.conversions[1] = { ...data.conversions[1], count: 0,
      parts: [{ ...PARTS[0], missing: true, count: 2 }, PARTS[1], PARTS[2]] };
    const html = render(data);
    expect(html).toContain("Λείπει η τιμή «μελωδικό break» από το λεξιλόγιο «Χαρακτήρας», οπότε 2 κομμάτια");
    expect(count(html, "Αντιγραφή…")).toBe(1);
  });

  test("a batch line offers its undo only while a value is still as the conversion wrote it", () => {
    const html = render(overview({
      batches: [
        { id: 31, kind: "intensity_energy", created_at: "2026-11-30T19:52:00+00:00", count: 12, undo_count: 11, kept: 1 },
        { id: 30, kind: "bridge_role", created_at: "2026-11-29T10:00:00+00:00", count: 1, undo_count: 0, kept: 1 },
      ],
    }));
    expect(count(html, "data-conversion-batch")).toBe(2);
    expect(html).toContain("σε 12 κομμάτια.");
    expect(html).toContain("σε 1 κομμάτι.");
    expect(count(html, "Αναίρεση…")).toBe(1);
    expect(html).toContain("Όλες οι τιμές έχουν αλλάξει από τότε· δεν μένει κάτι να αναιρεθεί.");
  });

  test("after a write the row says how many were written and where the backup is", () => {
    const html = render(overview(), null, { intensity_energy: { title: "Γράφτηκαν 12 κομμάτια", backup: "/lib/backups/cratemind-1" } });
    expect(count(html, 'role="status"')).toBe(1);
    expect(html).toContain("Γράφτηκαν 12 κομμάτια. Αντίγραφο ασφαλείας της βιβλιοθήκης από πριν: /lib/backups/cratemind-1.");
  });

  test("every button is off while one count is being fetched", () => {
    const html = render(overview({
      batches: [{ id: 31, kind: "intensity_energy", created_at: "2026-11-30T19:52:00+00:00", count: 12, undo_count: 12, kept: 0 }],
    }), "run:break_character");
    expect(count(html, "<button")).toBe(3);
    expect(count(html, 'disabled=""')).toBe(3);
  });

  test("no internal key reaches the page", () => {
    const html = render(overview({
      batches: [{ id: 31, kind: "break_character", created_at: "2026-11-30T19:52:00+00:00", count: 2, undo_count: 2, kept: 0 }],
    }));
    for (const key of ["intensity_energy", "break_character", "bridge_role", "long melodic break", "cinematic", "no_vocabulary",
      "transition_role", "breakdown_profile", "set_role"]) {
      expect(html, key).not.toContain(key);
    }
  });

  test("Settings mounts the block for the DJ profile only, after «Λεξιλόγια»", () => {
    const source = readFileSync(join(import.meta.dir, "../src/pages/Settings.tsx"), "utf8");
    expect(count(source, "<OldFieldConversions")).toBe(1);
    expect(source).toContain('{libraryProfile === "dj" && <OldFieldConversions />}');
    expect(source.indexOf("<VocabularySettings />")).toBeLessThan(source.indexOf("<OldFieldConversions />"));
    // No pop-up and nothing at launch: the shell never imports it.
    const shell = readFileSync(join(import.meta.dir, "../src/components/layout/AppShell.tsx"), "utf8");
    expect(shell).not.toContain("OldFieldConversions");
    // Every request says the profile is DJ; the server refuses any other.
    const component = readFileSync(join(import.meta.dir, "../src/components/OldFieldConversions.tsx"), "utf8");
    expect(component).toContain('const DJ = { profile: "dj" } as const;');
    expect(component).not.toContain("HoldButton");
  });

  test("the anchor Settings lands on is in the page before the overview has loaded", () => {
    // renderToString runs no effect, so this is the first render: the overview is still null.
    const html = renderToString(<MemoryRouter><OldFieldConversions /></MemoryRouter>);
    expect(html.split('id="settings-old-fields"')).toHaveLength(2);
    expect(html).toContain("scroll-mt-3");
    expect(html).not.toContain("Ένταση → Ενέργεια");
    // One anchor only: the card inside it carries no id of its own.
    expect(render(overview())).not.toContain("settings-old-fields");
  });

  test("a vocabulary run or undo tells the Library whose tags to read again", () => {
    const heard: number[][] = [];
    const target = new EventTarget();
    target.addEventListener(TRACK_TAGS_CHANGED, event => heard.push((event as CustomEvent<{ trackIds: number[] }>).detail.trackIds));
    announceTrackTags(tagTrackIds({ field: null, changes: [{ track_id: 4, value: 31 }, { track_id: 9, value: null }] }), target);
    announceTrackTags(tagTrackIds({ field: "energy", changes: [{ track_id: 4, value: 7 }] }), target); // its patches say it all
    announceTrackTags(tagTrackIds({ field: null, changes: [] }), target);
    expect(heard).toEqual([[4, 9]]);
    const page = readFileSync(join(import.meta.dir, "../src/components/OldFieldConversions.tsx"), "utf8");
    expect(page).toContain("announceTrackTags(tagTrackIds(result))");
    // Library.tsx does not load under bun test: its source must listen and read the selected track again.
    const library = readFileSync(join(import.meta.dir, "../src/pages/Library.tsx"), "utf8");
    const handler = library.slice(library.indexOf("function onTrackTags"), library.indexOf("removeEventListener(TRACK_TAGS_CHANGED"));
    expect(handler).toContain("api.getTrack(id)");
    expect(handler).toContain("tags: detail.tags");
    expect(handler).toContain("addEventListener(TRACK_TAGS_CHANGED, onTrackTags)");
  });
});
