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
    expect(editor).toMatch(/setDraft\(detail\.profile \?\? \{\}\);\s+setBase\(detail\.profile \?\? \{\}\);\s+\}, \[detail\.track\.id\]\);/);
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

test("the track card's buttons are one compact row, with Flow Finder beside the title and no set button", () => {
  const editor = readFileSync(new URL("../src/components/ProfileEditor.tsx", import.meta.url), "utf8");
  const row = editor.slice(editor.indexOf('<div className="mt-3 flex items-center justify-center gap-1.5">'));
  // Play is an icon with its name in a tooltip; the deck loads are «→ A» and «→ B».
  expect(row.indexOf('aria-label="Ακρόαση"')).toBeGreaterThan(-1);
  expect(row.indexOf('aria-label="Ακρόαση"')).toBeLessThan(row.indexOf("→ A</Button>"));
  expect(row.indexOf("→ A</Button>")).toBeLessThan(row.indexOf("→ B</Button>"));
  expect(editor).not.toContain("→ Deck A");
  // The set button is gone from the card (the table, the row's menu and the pads still add to the active set).
  expect(editor).not.toContain("Πρόσθεσε στο ενεργό set");
  // Flow Finder: an icon button beside the title, lit by aria-expanded while its drawer is open.
  const title = editor.slice(editor.indexOf('<div className="mt-2 flex min-w-0 items-center gap-2">'), editor.indexOf('<div className="mt-3 flex items-center justify-center gap-1.5">'));
  expect(title).toContain('aria-label="Flow Finder"');
  expect(title).toContain("aria-expanded={flowFinder.open} aria-controls={flowFinder.controls} onClick={flowFinder.onToggle}");
});
