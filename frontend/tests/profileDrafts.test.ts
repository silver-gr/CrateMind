import { beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import type { Profile } from "../src/lib/types";
import { changedProfileFields } from "../src/lib/profileFields";
import { clearProfileDrafts, hasProfileDraft, profileDraftKey, restoreProfileDraft, stashProfileDraft } from "../src/lib/profileDrafts";

// Design audit F01 (2026-12-13): a therapy note typed and not saved was lost on picking another track.
describe("profile drafts", () => {
  beforeEach(() => clearProfileDrafts());

  const loaded = { energy: 3, notes: "παλιό" } as Partial<Profile>;

  test("track A → B → A brings back the unsaved note", () => {
    const a = profileDraftKey("therapy", 1);
    const b = profileDraftKey("therapy", 2);
    stashProfileDraft(a, { ...loaded, notes: "Δοκιμή · ήρεμη εισαγωγή" }, loaded);   // leave A with a typed note
    expect(restoreProfileDraft(b, { notes: "" } as Partial<Profile>).draft.notes).toBe("");
    stashProfileDraft(b, { notes: "" } as Partial<Profile>, { notes: "" } as Partial<Profile>);   // B untouched
    expect(hasProfileDraft(b)).toBe(false);
    const back = restoreProfileDraft(a, loaded);
    expect(back.draft.notes).toBe("Δοκιμή · ήρεμη εισαγωγή");
    expect(changedProfileFields(back.draft, back.base)).toEqual({ notes: "Δοκιμή · ήρεμη εισαγωγή" } as Partial<Profile>);
  });

  test("a field written meanwhile by a deck shows its new value and is not sent back", () => {
    const a = profileDraftKey("therapy", 1);
    stashProfileDraft(a, { ...loaded, notes: "νέο" }, loaded);
    const fresh = { energy: 5, notes: "παλιό" } as Partial<Profile>;   // a pad set energy to 5 while away
    const back = restoreProfileDraft(a, fresh);
    expect(back.draft.energy).toBe(5);
    expect(changedProfileFields(back.draft, back.base)).toEqual({ notes: "νέο" } as Partial<Profile>);
  });

  test("saving or discarding forgets the track; profiles are kept apart", () => {
    const t = profileDraftKey("therapy", 1);
    const dj = profileDraftKey("dj", 1);
    stashProfileDraft(t, { ...loaded, notes: "x" }, loaded);
    expect(hasProfileDraft(dj)).toBe(false);
    stashProfileDraft(t, loaded, loaded);   // after a save or «Απόρριψη» the draft equals its base
    expect(hasProfileDraft(t)).toBe(false);
    expect(restoreProfileDraft(t, null)).toEqual({ draft: {}, base: {} });
  });

  test("the editor keeps drafts on a track change and offers Save and Discard", () => {
    const src = readFileSync(new URL("../src/components/ProfileEditor.tsx", import.meta.url), "utf8");
    expect(src).toContain("return () => stashProfileDraft(draftKey, latest.current.draft, latest.current.base);");
    expect(src).toContain("Μη αποθηκευμένες αλλαγές");
    expect(src).toContain(">Απόρριψη</Button>");
    expect(src).not.toMatch(/setDraft\(detail\.profile/);
  });
});
