import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { AutomixView, type AutomixViewProps } from "../src/components/AutomixView";
import {
  AUTOMIX_COPY, AUTOMIX_MAX, AUTOMIX_SORT_MAX, describeList, listTitle, orderTracks, planKey, skippedNote, sortLine, usable,
} from "../src/lib/automix";
import { crateMenuEntries, type CrateMenuContext } from "../src/lib/menus/crateMenu";
import type { MenuEntry } from "../src/lib/menus/entries";
import { deckMenuEntries } from "../src/lib/menus/deckMenu";
import { MENU_REASONS, selectionMenuEntries, trackMenuEntries, type TrackMenuContext } from "../src/lib/menus/trackMenu";
import type { SavedSearch, Track } from "../src/lib/types";

const repo = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const source = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
const track = (id: number, over: Partial<Track> = {}): Track =>
  ({ id, title: `T${id}`, artist: `A${id}`, file_name: `t${id}.mp3`, absolute_path: `/Music/t${id}.mp3`, missing: false, duration: 300, bpm: 140, ...over }) as Track;
const crate = (over: Partial<SavedSearch> = {}): SavedSearch =>
  ({ id: 4, name: "Night", query: "bpm:140-150", pinned: false, sort_order: 0, count: 37, ...over });

const labels = (entries: MenuEntry[]) => entries.map(e => (e.type === "separator" ? "—" : e.label));
const select = (entries: MenuEntry[], label: string) => {
  const hit = entries.find(e => e.type !== "separator" && e.label === label);
  if (!hit || !("onSelect" in hit)) throw new Error(`no entry «${label}» in ${labels(entries).join(" | ")}`);
  hit.onSelect();
};

/** A number named in a backend file; a file that cannot be read or holds no match fails the test. */
function backendNumber(path: string, pattern: RegExp): number {
  const match = repo(path).match(pattern);
  if (!match) throw new Error(`no ${pattern} in ${path}`);
  return Number(match[1]);
}

describe("the track list", () => {
  test("usable keeps each track once, leaves out missing files with their count, and stops at the cap", () => {
    const got = usable([track(1), track(2, { missing: true }), track(1), track(3)]);
    expect(got.tracks.map(t => t.id)).toEqual([1, 3]);
    expect(got.skipped).toBe(1);
    expect(got.cut).toBe(false);
    const many = Array.from({ length: AUTOMIX_MAX + 2 }, (_, i) => track(i + 1));
    const cut = usable(many);
    expect(cut.tracks.length).toBe(AUTOMIX_MAX);
    expect(cut.cut).toBe(true);
    // A crate cut at the cap stays cut even when its missing rows bring the count under it.
    const crateRows = [...Array.from({ length: AUTOMIX_MAX - 1 }, (_, i) => track(i + 1)), track(9_001, { missing: true }), track(9_002, { missing: true })];
    const fromCrate = usable(crateRows, crateRows.length > AUTOMIX_MAX);
    expect(fromCrate.tracks.length).toBe(AUTOMIX_MAX - 1);
    expect(fromCrate.cut).toBe(true);
  });

  test("orderTracks follows the ids and drops an unknown one", () => {
    expect(orderTracks([track(1), track(2), track(3)], [3, 9, 1]).map(t => t.id)).toEqual([3, 1]);
  });

  test("planKey, titles, the description and the skipped note", () => {
    expect(planKey([1, 2], true)).toBe("s:1,2");
    expect(planKey([1, 2], false)).toBe("u:1,2");
    const tracks = Array.from({ length: 24 }, (_, i) => track(i + 1, { duration: 403 }));
    expect(listTitle({ kind: "tracks", tracks }, 24)).toBe("Επιλογή · 24 κομμάτια");
    expect(listTitle({ kind: "tracks", tracks }, 1_200)).toBe("Επιλογή · 1.200 κομμάτια");
    expect(listTitle({ kind: "crate", crate: crate() }, 37)).toBe("Night");
    expect(listTitle({ kind: "from", track: track(5) }, 2)).toBe("Από: A5 – T5");
    expect(describeList({ kind: "tracks", tracks }, tracks)).toBe("24 κομμάτια · 2 ώ 41 λ");
    expect(describeList({ kind: "crate", crate: crate() }, tracks)).toBe("Crate «Night» · 24 κομμάτια · 2 ώ 41 λ");
    expect(skippedNote(0)).toBeNull();
    expect(skippedNote(1)).toBe("1 κομμάτι χωρίς αρχείο έμεινε έξω.");
    expect(skippedNote(3)).toBe("3 κομμάτια χωρίς αρχείο έμειναν έξω.");
  });

  test("the sort line", () => {
    expect(sortLine({ transitions: 20, key_known: 20, key_compatible: 9, jumps: 7 }, { transitions: 20, key_known: 20, key_compatible: 16, jumps: 1 }))
      .toBe("Συμβατά keys: 9/20 → 16/20 · Άλματα BPM πάνω από 4%: 7 → 1");
  });

  test("the caps are the backend's", () => {
    expect(AUTOMIX_MAX).toBe(backendNumber("backend/app/services/automix.py", /AUTOMIX_MAX = (\d+)/));
    expect(AUTOMIX_SORT_MAX).toBe(backendNumber("backend/app/api/set_reorder.py", /MAX_REORDER_ROWS = (\d+)/));
  });
});

describe("the menus", () => {
  const trackCtx = (over: Partial<TrackMenuContext> = {}): TrackMenuContext => ({
    profile: "dj", deckPlaying: { A: false, B: false }, mixRunning: false, sets: [], ownSetId: null,
    addToSet: () => {}, newSet: () => {}, copy: () => {}, prep: () => {}, ...over,
  });
  const crateCtx = (over: Partial<CrateMenuContext> = {}): CrateMenuContext => ({
    mainCrateId: null, open: () => {}, pin: () => {}, toggleMain: () => {}, remove: () => {}, ...over,
  });

  test("the selection menu offers «Αυτόματη μίξη…» only with the action, after «Γρήγορη προετοιμασία…»", () => {
    const tracks = [track(1), track(2)];
    expect(labels(selectionMenuEntries(tracks, trackCtx()))).not.toContain("Αυτόματη μίξη…");
    const got: Track[][] = [];
    const entries = selectionMenuEntries(tracks, trackCtx({ automix: t => { got.push(t); } }));
    const names = labels(entries);
    expect(names.indexOf("Αυτόματη μίξη…")).toBe(names.indexOf("Γρήγορη προετοιμασία…") + 1);
    select(entries, "Αυτόματη μίξη…");
    expect(got).toEqual([tracks]);
  });

  test("the track menu offers «Αυτόματη μίξη από εδώ…» only with the action, right after «Προτάσεις από εδώ»", () => {
    const ctx = trackCtx({ flowFinder: () => {} });
    expect(labels(trackMenuEntries(track(1), ctx))).not.toContain("Αυτόματη μίξη από εδώ…");
    const got: Track[] = [];
    const t = track(1);
    const entries = trackMenuEntries(t, { ...ctx, automixFrom: x => { got.push(x); } });
    const names = labels(entries);
    expect(names.indexOf("Αυτόματη μίξη από εδώ…")).toBe(names.indexOf("Προτάσεις από εδώ") + 1);
    select(entries, "Αυτόματη μίξη από εδώ…");
    expect(got).toEqual([t]);
    const missing = trackMenuEntries(track(2, { missing: true }), { ...ctx, automixFrom: () => {} })
      .find(e => e.type !== "separator" && e.label === "Αυτόματη μίξη από εδώ…");
    expect(missing).toMatchObject({ disabled: true, reason: MENU_REASONS.missing });
  });

  test("the deck menu never shows it", () => {
    expect(labels(deckMenuEntries("A", track(1), trackCtx({ flowFinder: () => {} }), () => {}))).not.toContain("Αυτόματη μίξη από εδώ…");
    const lines = source("lib/menus/useTrackMenu.tsx").split("\n").filter(line => line.includes("automixFrom"));
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) expect(line).toContain("trackMenuEntries(");
  });

  test("the crate menu offers it only with the action, right after «Άνοιγμα»", () => {
    expect(labels(crateMenuEntries(crate(), crateCtx()))).not.toContain("Αυτόματη μίξη…");
    const got: SavedSearch[] = [];
    const c = crate();
    const entries = crateMenuEntries(c, crateCtx({ automix: x => { got.push(x); } }));
    expect(labels(entries).slice(0, 2)).toEqual(["Άνοιγμα", "Αυτόματη μίξη…"]);
    select(entries, "Αυτόματη μίξη…");
    expect(got).toEqual([c]);
  });
});

describe("the dialog's view", () => {
  const props = (over: Partial<AutomixViewProps> = {}): AutomixViewProps => ({
    description: "3 κομμάτια · 15 λ", form: { mode: "mix", sort: false, endless: false }, onForm: () => {}, timing: false, onTiming: () => {},
    numbers: null, notes: [], loading: null, error: null, onRetry: () => {}, tracks: [track(1), track(2), track(3)],
    keyFormat: "camelot", canStart: true, onStart: () => {}, onCancel: () => {}, ...over,
  });
  const html = (over: Partial<AutomixViewProps> = {}) => renderToStaticMarkup(<AutomixView {...props(over)} />);
  const startDisabled = (markup: string) => /<button[^>]*disabled=""[^>]*data-automix-start/.test(markup);

  test("ready: the list in order, the modes, the switches and «Έναρξη» enabled", () => {
    const markup = html();
    expect(markup).toContain(AUTOMIX_COPY.mix);
    expect(markup).toContain(AUTOMIX_COPY.play);
    expect(markup).toContain(AUTOMIX_COPY.sort);
    expect(markup).toContain(AUTOMIX_COPY.timing);
    expect(markup.indexOf("A1 – T1")).toBeLessThan(markup.indexOf("A2 – T2"));
    expect(startDisabled(markup)).toBe(false);
  });

  test("loading, a failure with «Δοκίμασε ξανά», the sort line and the notes", () => {
    expect(html({ loading: AUTOMIX_COPY.loadingSort, canStart: false })).toContain(AUTOMIX_COPY.loadingSort);
    const failed = html({ error: "Δεν βρέθηκε", canStart: false });
    expect(failed).toContain("Δεν βρέθηκε");
    expect(failed).toContain(AUTOMIX_COPY.retry);
    const numbers = { before: { transitions: 2, key_known: 2, key_compatible: 0, jumps: 2 }, after: { transitions: 2, key_known: 2, key_compatible: 2, jumps: 0 } };
    expect(html({ form: { mode: "mix", sort: true, endless: false }, numbers })).toContain(sortLine(numbers.before, numbers.after));
    expect(html({ notes: [AUTOMIX_COPY.cut] })).toContain("Τα πρώτα 500 κομμάτια.");
  });

  test("fewer than two tracks: «Έναρξη» disabled with the reason", () => {
    const markup = html({ tracks: [track(1)], notes: [AUTOMIX_COPY.needTwo], canStart: false });
    expect(markup).toContain(AUTOMIX_COPY.needTwo);
    expect(startDisabled(markup)).toBe(true);
  });

  test("from one track: two rows, no sort, «Συνέχεια με προτάσεις» on and fixed; no pick disables «Έναρξη»", () => {
    const markup = html({ from: true, tracks: [track(1), track(2)] });
    expect(markup).toContain("A1 – T1");
    expect(markup).toContain("A2 – T2");
    expect(markup).not.toContain(AUTOMIX_COPY.sort);
    const endless = markup.slice(markup.indexOf("data-automix-endless"));
    expect(endless).toMatch(/^[^>]*>\s*<button[^>]*aria-checked="true"[^>]*disabled=""/);
    const none = html({ from: true, tracks: [track(1)], notes: [AUTOMIX_COPY.noPick], canStart: false });
    expect(none).toContain("Δεν βρέθηκε επόμενο κομμάτι για αυτό.");
    expect(startDisabled(none)).toBe(true);
    expect(html()).toContain(AUTOMIX_COPY.sort);
  });

  test("«Απλή αναπαραγωγή» has no «Χρονισμός από τη δομή»", () => {
    const markup = html({ form: { mode: "play", sort: false, endless: false } });
    expect(markup).not.toContain(AUTOMIX_COPY.timing);
    expect(markup).toContain(AUTOMIX_COPY.playHelp);
  });
});

describe("the wiring", () => {
  test("«Έναρξη» runs inside the click: no async start, no await before startListMix", () => {
    const text = source("components/AutomixDialog.tsx");
    expect(text).toContain("function start()");
    expect(text).not.toContain("async function start");
    const body = text.slice(text.indexOf("function start()"), text.indexOf("startListMix(", text.indexOf("function start()")));
    expect(body.length).toBeGreaterThan(0);
    expect(body).not.toContain("await");
  });

  test("the deck menu never gets the entry; the conductor mounts the dialog", () => {
    const hook = source("lib/menus/useTrackMenu.tsx");
    const deckBranch = hook.slice(hook.indexOf('if (subject.kind === "deck") {'), hook.indexOf("const loaded = subject.kind"));
    expect(deckBranch).toContain("return deckMenuEntries(subject.deck, subject.track, {");
    expect(deckBranch).not.toContain("automixFrom");
    expect(source("components/MixConductor.tsx")).toContain("<AutomixDialog />");
  });
});
