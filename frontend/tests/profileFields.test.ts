import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { changedProfileFields } from "../src/lib/profileFields";
import type { Profile } from "../src/lib/types";

const loaded = { track_id: 7, updated_at: "2026-01-01T00:00:00", energy: 6, darkness: 4, set_role: "peak", notes: null } as unknown as Partial<Profile>;

describe("what the track inspector sends on a save", () => {
  test("an unchanged draft sends nothing", () => {
    expect(changedProfileFields({ ...loaded }, loaded)).toEqual({});
  });

  test("one moved slider sends only that field", () => {
    expect(changedProfileFields({ ...loaded, energy: 8 }, loaded)).toEqual({ energy: 8 });
  });

  test("a field emptied over a stored value is sent as null", () => {
    expect(changedProfileFields({ ...loaded, set_role: null } as Partial<Profile>, loaded)).toEqual({ set_role: null });
    expect(changedProfileFields({ ...loaded, darkness: undefined }, loaded)).toEqual({ darkness: null });
  });

  test("a missing field and null are the same", () => {
    expect(changedProfileFields({ ...loaded, notes: undefined }, loaded)).toEqual({});
    expect(changedProfileFields({ melody: null } as Partial<Profile>, loaded)).toEqual({});
  });

  test("the row's id and timestamp are never sent", () => {
    const draft = { ...loaded, track_id: 9, updated_at: "later", energy: 2 } as unknown as Partial<Profile>;
    expect(changedProfileFields(draft, loaded)).toEqual({ energy: 2 });
  });

  test("fields only the loaded profile has are left alone", () => {
    expect(changedProfileFields({ energy: 6 }, loaded)).toEqual({});
  });

  test("a track with no profile yet sends every value the draft holds", () => {
    expect(changedProfileFields({ energy: 4, notes: "" } as Partial<Profile>, null)).toEqual({ energy: 4, notes: "" });
  });

  test("the editor's save diffs against the profile it loaded", () => {
    const editor = readFileSync(new URL("../src/components/ProfileEditor.tsx", import.meta.url), "utf8");
    expect(editor).toContain("const body = patch ?? changedProfileFields(draft, base);");
    expect(editor).toContain("await api.updateProfile(detail.track.id, body);");
    expect(editor).not.toContain("patch ?? draft)");
    // the baseline moves only with the track, never with the latest props
    // A track change starts from the track's profile with its unsaved edits laid over it (design audit F01, lib/profileDrafts.ts).
    expect(editor).toMatch(/const start = restoreProfileDraft\(draftKey, detail\.profile\);\s+setDraft\(start\.draft\);\s+setBase\(start\.base\);/);
  });
});

test("the track card puts the key before the BPM and shows the file's genre only on request", () => {
  const editor = readFileSync(new URL("../src/components/ProfileEditor.tsx", import.meta.url), "utf8");
  // The two filled pills stand together and the BPM's own buttons stay beside the BPM.
  expect(editor.indexOf("<KeyPill track={detail.track}")).toBeLessThan(editor.indexOf("data-bpm-pill"));
  expect(editor.indexOf("data-bpm-pill")).toBeLessThan(editor.indexOf("<BpmOctaveButtons track={detail.track} />"));
  // No «χωρίς είδος» placeholder: the file's genre is a Settings choice (off by default) and shows only when there is one.
  expect(editor).not.toContain("χωρίς είδος");
  expect(editor).toContain("{fileGenreChip && detail.track.genre && (");
  expect(readFileSync(new URL("../src/lib/prefs.ts", import.meta.url), "utf8")).toContain("fileGenreChip: false,");
  expect(readFileSync(new URL("../src/pages/Settings.tsx", import.meta.url), "utf8")).toContain('label="Είδος από τα tags του αρχείου"');
});

test("the track card's buttons stand in one block with the sub-genre: two columns, no set button, one hairline", () => {
  const editor = readFileSync(new URL("../src/components/ProfileEditor.tsx", import.meta.url), "utf8");
  const block = editor.slice(editor.indexOf('<div data-track-actions className="mt-3 grid grid-cols-[minmax(0,1fr)_auto] items-end gap-x-2">'),
    editor.indexOf('<div className="mt-3 space-y-2.5 border-t border-cm-border pt-3">'));
  // Left: the sub-genre under its caption. Right: play and Flow Finder on the caption's line, the deck loads on the field's.
  const order = ["<DjTrackFacts detail={detail}", "{playButton}", 'aria-label="Προτάσεις για το επόμενο track"', '{deckButton("A")}', '{deckButton("B")}'].map(part => block.indexOf(part));
  expect(order.every(at => at >= 0)).toBe(true);
  expect([...order].sort((x, y) => x - y)).toEqual(order);
  // Play is an icon with its name in a tooltip; the deck loads are «→ A» and «→ B» with their full names as tooltips.
  expect(editor).toContain('aria-label="Αναπαραγωγή"');
  expect(editor).toContain("aria-label={`Φόρτωση στο Deck ${deck}`}>→ {deck}</Button>");
  expect(editor).not.toContain("→ Deck A");
  // Flow Finder is lit by aria-expanded while its drawer is open, and no longer stands beside the title.
  expect(block).toContain("aria-expanded={flowFinder.open} aria-controls={flowFinder.controls} onClick={flowFinder.onToggle}");
  expect(editor.match(/aria-label="Προτάσεις για το επόμενο track"/g)).toHaveLength(1);
  // The set button is gone from the card, and so is the hairline above the block: the one under it closes it.
  expect(editor).not.toContain("Πρόσθεσε στο ενεργό set");
  expect(readFileSync(new URL("../src/components/DjRatingPanel.tsx", import.meta.url), "utf8")).toContain('<div data-track-facts className="min-w-0 [&_label>div:first-child]:h-6">');
});
