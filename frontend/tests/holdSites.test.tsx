import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { CUE_DELETE_HINT, CueEditor, CueList, type CueState } from "../src/components/PlayerCues";
import { sessionMenuEntries } from "../src/lib/menus/historyMenu";
import type { TrackCue } from "../src/lib/types";

/** Stage 2 of the React Bits micro controls: the five deletes that are held for a second instead of confirmed. */
const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
const SITES = {
  crate: read("components/library/LibraryCrates.tsx"),
  session: read("pages/PlayHistory.tsx"),
  djay: read("components/DjayBeatgridCard.tsx"),
  key: read("components/LlmSettings.tsx"),
  cue: read("components/PlayerCues.tsx"),
};
/** Each site's `<HoldButton …>` opening tag. */
const tag = (source: string) => {
  const at = source.indexOf("<HoldButton");
  return at < 0 ? "" : source.slice(at, source.indexOf(">\n", at) + 1);
};
const hint = (source: string, name: string) => source.match(new RegExp(`const ${name} = "([^"]+)"`))?.[1] ?? "";

const cue = (id: number, position_ms = id * 1000): TrackCue => ({ id, track_id: 42, position_ms, kind: "cue", label: null, created_at: "", updated_at: "" });
const cueState = (cues: TrackCue[], pending: number[] = []): CueState => ({ cues, loading: false, loaded: true, error: null, pendingKinds: new Set(), pendingCueIds: new Set(pending),
  createCue: async () => cues[0], updateCue: async () => cues[0], deleteCue: async () => {}, refresh: async () => {} });

describe("the five held deletes", () => {
  test("each site has exactly one hold button, and all five hold for the same (default) second", () => {
    for (const [name, source] of Object.entries(SITES)) {
      expect([name, source.match(/<HoldButton\b/g)?.length]).toEqual([name, 1]);
      expect(tag(source)).not.toContain("holdMs");
    }
    expect(read("components/ui/HoldButton.tsx")).toContain("holdMs = 1000");
  });

  test("each hint names what is deleted, in the informal singular, and a screen reader's first click says what the second does", () => {
    const hints = {
      crate: hint(SITES.crate, "CRATE_DELETE_HINT"),
      session: hint(SITES.session, "SESSION_DELETE_HINT"),
      djay: hint(SITES.djay, "DJAY_REMOVE_HINT"),
      key: hint(SITES.key, "KEY_DELETE_HINT"),
      cue: CUE_DELETE_HINT,
    };
    expect(hints).toEqual({
      crate: "Κράτα πατημένο για διαγραφή του crate",
      session: "Κράτα πατημένο για διαγραφή όλου του session",
      djay: "Κράτα πατημένο για αφαίρεση όλων των beatgrid και key του djay",
      key: "Κράτα πατημένο για διαγραφή του κλειδιού",
      cue: "Κράτα πατημένο για διαγραφή του cue",
    });
    for (const [name, source] of Object.entries(SITES)) {
      const what = hints[name as keyof typeof hints].replace("Κράτα πατημένο για ", "");
      expect(tag(source)).toContain(`armedText="Πάτησε ξανά για ${what}"`);
      expect(source).not.toContain("Κρατήστε");
    }
  });

  test("the confirmation steps they replace are gone, with their state", () => {
    expect(SITES.session).not.toMatch(/confirmKey|Διαγραφή όλου του session;|>Επιβεβαίωση</);
    expect(SITES.djay).not.toMatch(/confirming|Να αφαιρεθούν όλα τα beatgrid djay;|>Επιβεβαίωση</);
    expect(SITES.key).not.toMatch(/confirmDelete|Επιβεβαίωση διαγραφής/);
    expect(SITES.cue).not.toContain('setMode("delete")');
    // What a finished hold does is what the confirmed click did.
    expect(tag(SITES.session)).toContain('remove(selected.plays.map(play => play.id), "Το session διαγράφηκε")');
    expect(tag(SITES.djay)).toContain("onConfirm={() => void remove()}");
    expect(tag(SITES.key)).toContain("onConfirm={() => void removeKey()}");
    expect(tag(SITES.crate)).toContain("onConfirm={onDelete}");
  });

  test("each takes the box of the button it replaces", () => {
    expect(tag(SITES.crate)).toContain('size="icon-sm"');   // 32 px, as the card's other action buttons
    expect(tag(SITES.crate)).toMatch(/ml-auto .*hover:bg-cm-rose\/12 hover:text-cm-rose/);
    expect(tag(SITES.session)).toMatch(/size="sm" variant="ghost"/);
    // Tied to its session: another selection remounts it, so an armed click or a running hold never reaches that one.
    expect(tag(SITES.session)).toContain("<HoldButton key={selected.key} ");
    // The djay removal wears the destructive style since 2026-12-01 (the owner's choice); same size, same box.
    expect(tag(SITES.djay)).toMatch(/size="sm" variant="destructive"/);
    expect(tag(SITES.key)).toMatch(/variant="outline" size="sm"/);
    expect(tag(SITES.cue)).toContain('size="icon-xs"');
  });

  test("the key's button names the key for a screen reader and shows the delete running", () => {
    expect(tag(SITES.key)).toContain('aria-label="Διαγραφή του κλειδιού API"');
    expect(tag(SITES.key)).toContain('busy={busy === "delete"}');
  });
});

describe("the session menu's «Διαγραφή session…»", () => {
  test("it selects the session and goes to the hold button; it never deletes", () => {
    const entry = SITES.session.slice(SITES.session.indexOf("const sessionMenu ="), SITES.session.indexOf("return ("));
    expect(entry).toContain("remove: () => { setSelectedKey(session.key); window.setTimeout(() => deleteButton.current?.focus(), MENU_CLOSE_MS); }");
    expect(entry).not.toContain("removePlays");
    expect(tag(SITES.session)).toContain("ref={deleteButton}");
  });
  test("the entry keeps its name and waits with the button", () => {
    const entries = sessionMenuEntries({ partial: true, busy: false, saveAsSet: () => {}, remove: () => {} });
    expect(entries.at(-1)).toMatchObject({ label: "Διαγραφή session…", danger: true, disabled: true });
  });
});

describe("the cue list's delete", () => {
  const list = (pending: number[] = []) => renderToString(<CueList state={cueState([cue(7, 62_350)], pending)} canSeek onSeek={() => {}} />);
  const hold = (html: string) => html.match(/<button[^>]*data-slot="hold-button"[^>]*>/)?.[0] ?? "";

  test("a hold button in the row, named after its cue and described by the hint; no confirmation under the row", () => {
    const html = list();
    expect(hold(html)).toContain('aria-label="Διαγραφή 1 · Cue 1:02.350"');
    expect(hold(html)).toContain("size-6");
    expect(hold(html)).toContain('data-hold-key=""');
    expect(html).toContain(`>${CUE_DELETE_HINT}</span>`);
    expect(html).not.toContain("Επιβεβαίωση διαγραφής cue");
    expect(html).not.toContain('title="Διαγραφή cue"');
  });
  test("it waits while the cue is being saved", () => {
    expect(hold(list())).not.toContain('disabled=""');
    expect(hold(list([7]))).toContain('disabled=""');
  });
  test("the pad menu's «Διαγραφή cue…» keeps its confirmation, which holds no hold button", () => {
    const confirm = renderToString(<CueEditor cue={cue(7)} ordinal={3} state={cueState([cue(7)])} onClose={() => {}} confirmDelete />);
    expect(confirm).toContain("Επιβεβαίωση διαγραφής cue");
    expect(confirm).not.toContain("hold-button");
    expect(read("components/CuePads.tsx")).toContain("confirmDelete={confirmDelete}");
  });
});

describe("HoldButton outside the shell", () => {
  test("it brings its own tooltip provider and hands its button to a caller's ref", () => {
    const source = read("components/ui/HoldButton.tsx");
    expect(source).toContain("<OwnTooltips>");
    expect(source).toContain("ref={ref}");
  });
});
