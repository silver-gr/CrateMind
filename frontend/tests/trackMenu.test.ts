import { describe, expect, test } from "bun:test";
import type { MenuButton, MenuEntry } from "../src/lib/menus/entries";
import { INFO_ITEM, MENU_REASONS, MIX_FROM_ITEM, selectionMenuEntries, trackLine, trackMenuEntries, type TrackMenuContext } from "../src/lib/menus/trackMenu";
import { STATUS_LOOK } from "../src/lib/roleLook";
import { djBulkFields } from "../src/lib/bulkFields";
import { STATUS_VALUES, type DJSet, type Track } from "../src/lib/types";

const track = (over: Partial<Track> = {}): Track => ({
  id: 1, absolute_path: "/Music/Psy/Astrix - Deep Jungle Walk.flac", file_name: "Astrix - Deep Jungle Walk.flac", extension: ".flac",
  artist: "Astrix", title: "Deep Jungle Walk", bpm: 145, play_count: 0, missing: false, personal_status: "approved", ...over,
});
const set = (id: number, title: string): DJSet => ({ id, title } as DJSet);

type Calls = { name: string; args: unknown[] }[];

/** Every action present, recording calls; `over` replaces facts or removes actions (undefined). */
function context(over: Partial<TrackMenuContext> = {}, calls: Calls = []): TrackMenuContext {
  const rec = (name: string) => (...args: unknown[]) => { calls.push({ name, args }); };
  return {
    profile: "dj", deckPlaying: { A: false, B: false }, mixRunning: false, sets: [set(1, "Old"), set(3, "Newest"), set(2, "Open")],
    ownSetId: 2, ownSetTitle: "Open",
    play: rec("play"), load: rec("load"), addToOwnSet: rec("addToOwnSet"), addToSet: rec("addToSet"), newSet: rec("newSet"),
    edit: rec("edit"), setStatus: rec("setStatus"), bpm: rec("bpm"), analyze: rec("analyze"), flowFinder: rec("flowFinder"),
    openArtist: rec("openArtist"), reveal: rec("reveal"), copy: rec("copy"), bulkEdit: rec("bulkEdit"), clearSelection: rec("clearSelection"),
    ...over,
  };
}

const labels = (entries: MenuEntry[]): unknown[] => entries.map(e => (e.type === "separator" ? "—" : e.type === "row" ? e.buttons.map(b => b.label) : e.label));
/** An entry by its name; a button of the first line counts as an item. */
function find(entries: MenuEntry[], label: string): MenuEntry {
  const hit = entries.flatMap((e): MenuEntry[] => (e.type === "row" ? e.buttons.map((b: MenuButton) => ({ type: "item", ...b })) : [e]))
    .find(e => "label" in e && e.label === label);
  if (!hit) throw new Error(`no entry «${label}» in ${labels(entries).join(" | ")}`);
  return hit;
}
const sub = (entries: MenuEntry[], label: string) => {
  const hit = find(entries, label);
  if (hit.type !== "sub") throw new Error(`«${label}» is not a submenu`);
  return hit;
};
const select = (entry: MenuEntry) => { if ("onSelect" in entry) entry.onSelect(); };
const state = (entry: MenuEntry) => ({ disabled: "disabled" in entry ? !!entry.disabled : false, reason: "reason" in entry ? entry.reason : undefined });

describe("track menu", () => {
  test("every item in the stable order, grouped by separators; play, the decks and ⓘ are buttons on the first line", () => {
    expect(labels(trackMenuEntries(track(), context()))).toEqual([
      ["Αναπαραγωγή", "Φόρτωση στο Deck A", "Φόρτωση στο Deck B", INFO_ITEM],
      "—", "Προσθήκη στο «Open»", "Προσθήκη σε set",
      "—", "Κατάσταση", "BPM", "Ανάλυση",
      "—", "Προτάσεις από εδώ", "Tracks του καλλιτέχνη", "Εμφάνιση στον φάκελο", "Αντιγραφή",
    ]);
  });

  test("a place without actions shows only what always works, with no stray separators", () => {
    const bare = context({
      play: undefined, load: undefined, addToOwnSet: undefined, edit: undefined, setStatus: undefined, bpm: undefined,
      analyze: undefined, flowFinder: undefined, openArtist: undefined, reveal: undefined,
    });
    expect(labels(trackMenuEntries(track(), bare))).toEqual(["Προσθήκη σε set", "—", "Αντιγραφή"]);
  });

  test("the first line: the deck buttons say «→ A» and «→ B»; ⓘ opens the track's card and shows only where a place has one", () => {
    const calls: Calls = [];
    const t = track();
    const [row] = trackMenuEntries(t, context({}, calls));
    if (row.type !== "row") throw new Error("no row");
    expect(row.buttons.map(b => [b.face, b.deck])).toEqual([[undefined, undefined], ["→ A", "A"], ["→ B", "B"], [undefined, undefined]]);
    row.buttons[3].onSelect();
    expect(calls).toEqual([{ name: "edit", args: [t] }]);
    expect(labels(trackMenuEntries(t, context({ edit: undefined })))[0]).toEqual(["Αναπαραγωγή", "Φόρτωση στο Deck A", "Φόρτωση στο Deck B"]);
  });

  test("a missing file disables play, deck loads and the folder; other items stay", () => {
    const entries = trackMenuEntries(track({ missing: true }), context());
    for (const label of ["Αναπαραγωγή", "Φόρτωση στο Deck A", "Φόρτωση στο Deck B", "Εμφάνιση στον φάκελο"]) {
      expect([label, state(find(entries, label))]).toEqual([label, { disabled: true, reason: MENU_REASONS.missing }]);
    }
    expect(state(find(entries, "Αντιγραφή")).disabled).toBe(false);
  });

  test("only a missing file's reason is a warning", () => {
    expect(find(trackMenuEntries(track({ missing: true }), context()), "Εμφάνιση στον φάκελο")).toMatchObject({ warn: true });
    expect(find(trackMenuEntries(track({ artist: "" }), context()), "Tracks του καλλιτέχνη")).not.toHaveProperty("warn");
  });

  test("a playing deck disables only its own load; a set mix disables play and both loads", () => {
    const playing = trackMenuEntries(track(), context({ deckPlaying: { A: true, B: false } }));
    expect(state(find(playing, "Φόρτωση στο Deck A"))).toEqual({ disabled: true, reason: "παίζει" });
    expect(state(find(playing, "Φόρτωση στο Deck B")).disabled).toBe(false);
    expect(state(find(playing, "Αναπαραγωγή")).disabled).toBe(false);
    const mix = trackMenuEntries(track(), context({ mixRunning: true, deckPlaying: { A: true, B: true } }));
    for (const label of ["Αναπαραγωγή", "Φόρτωση στο Deck A", "Φόρτωση στο Deck B"]) {
      expect([label, state(find(mix, label))]).toEqual([label, { disabled: true, reason: MENU_REASONS.mix }]);
    }
  });

  test("deck loads call load with the deck and the track", () => {
    const calls: Calls = [];
    const t = track();
    select(find(trackMenuEntries(t, context({}, calls)), "Φόρτωση στο Deck B"));
    expect(calls).toEqual([{ name: "load", args: ["B", t] }]);
  });

  test("the own set: named and enabled, disabled without one, hidden where the place has none", () => {
    const calls: Calls = [];
    const t = track();
    select(find(trackMenuEntries(t, context({}, calls)), "Προσθήκη στο «Open»"));
    expect(calls).toEqual([{ name: "addToOwnSet", args: [[t]] }]);
    const none = trackMenuEntries(t, context({ ownSetId: null, ownSetTitle: null }));
    expect(state(find(none, "Προσθήκη στο ενεργό set"))).toEqual({ disabled: true, reason: MENU_REASONS.noActiveSet });
    expect(labels(trackMenuEntries(t, context({ addToOwnSet: undefined })))).not.toContain("Προσθήκη στο «Open»");
  });

  test("the own set: a place's reason disables it (Set Builder saving, or no open set)", () => {
    const calls: Calls = [];
    const busy = trackMenuEntries(track(), context({ ownSetReason: "αποθήκευση…" }, calls));
    expect(state(find(busy, "Προσθήκη στο «Open»"))).toEqual({ disabled: true, reason: "αποθήκευση…" });
    const none = trackMenuEntries(track(), context({ ownSetId: null, ownSetTitle: null, ownSetReason: "κανένα ανοιχτό set" }));
    expect(state(find(none, "Προσθήκη στο set"))).toEqual({ disabled: true, reason: "κανένα ανοιχτό set" });
  });

  test("a long own-set title is cut inside the quotes", () => {
    const entries = trackMenuEntries(track(), context({ ownSetTitle: "Psy Night στο Κεραμεικό — Σάββατο 28 Νοεμβρίου" }));
    expect(labels(entries)).toContain("Προσθήκη στο «Psy Night στο Κεραμεικό — Σ…»");
  });

  test("«Προσθήκη σε set» lists the other sets newest first, then «Νέο set…»", () => {
    const calls: Calls = [];
    const t = track();
    const sets = sub(trackMenuEntries(t, context({}, calls)), "Προσθήκη σε set");
    expect(labels(sets.entries)).toEqual(["Newest", "Old", "—", "Νέο set…"]);
    select(find(sets.entries, "Old"));
    select(find(sets.entries, "Νέο set…"));
    expect(calls).toEqual([{ name: "addToSet", args: [set(1, "Old"), [t]] }, { name: "newSet", args: [[t]] }]);
  });

  test("«Προσθήκη σε set» while the sets load, and with no other set", () => {
    expect(labels(sub(trackMenuEntries(track(), context({ sets: null })), "Προσθήκη σε set").entries)).toEqual(["Φόρτωση…", "—", "Νέο set…"]);
    expect(labels(sub(trackMenuEntries(track(), context({ sets: [set(2, "Open")] })), "Προσθήκη σε set").entries))
      .toEqual(["Δεν υπάρχουν άλλα sets.", "—", "Νέο set…"]);
  });

  test("«Κατάσταση» is a radio list in Greek with the current status checked; choosing it again writes nothing", () => {
    const calls: Calls = [];
    const t = track();
    const status = sub(trackMenuEntries(t, context({}, calls)), "Κατάσταση");
    expect(status.entries.every(e => e.type === "radio")).toBe(true);
    // Every status carries its icon, the pads' own for the three a pad writes.
    expect(status.entries.map(e => e.type === "radio" && e.icon)).toEqual([STATUS_LOOK.testing, STATUS_LOOK.approved, STATUS_LOOK.weapon, STATUS_LOOK.avoid].map(look => look.icon));
    expect(labels(status.entries)).toEqual(["δοκιμή", "εγκεκριμένο", "banger", "απόφυγε"]);
    expect(status.entries.filter(e => e.type === "radio" && e.checked).map(e => e.type !== "separator" && e.label)).toEqual(["εγκεκριμένο"]);
    select(find(status.entries, "εγκεκριμένο"));
    expect(calls).toEqual([]);
    select(find(status.entries, "banger"));
    expect(calls).toEqual([{ name: "setStatus", args: [t, "weapon"] }]);
  });

  test("therapy: no «banger», and a DJ banger shows as approved without being overwritten", () => {
    const calls: Calls = [];
    const status = sub(trackMenuEntries(track({ personal_status: "weapon" }), context({ profile: "therapy" }, calls)), "Κατάσταση");
    expect(labels(status.entries)).toEqual(["Υπό δοκιμή", "Εγκεκριμένο", "Αποφυγή"]);
    const approved = status.entries.find(e => e.type === "radio" && e.checked);
    expect(approved).toBeDefined();
    select(approved!);
    expect(calls).toEqual([]);
  });

  test("stored unknown and retired statuses add no option or checked replacement", () => {
    for (const profile of ["dj", "therapy"] as const) for (const personal_status of ["unknown", "retired"]) {
      const status = sub(trackMenuEntries(track({ personal_status }), context({ profile })), "Κατάσταση");
      expect(status.entries).toHaveLength(profile === "dj" ? 4 : 3);
      expect(status.entries.filter(e => e.type === "radio" && e.checked)).toEqual([]);
      for (const label of ["άγνωστο", "αποσυρμένο", "Αταξινόμητο", "Αποσυρμένο"]) expect(labels(status.entries)).not.toContain(label);
    }
  });

  test("«Κατάσταση» is disabled for the track open in the inspector, and shows the place's keys", () => {
    const status = sub(trackMenuEntries(track(), context({ editingTrackId: 1 })), "Κατάσταση");
    expect(state(status)).toEqual({ disabled: true, reason: MENU_REASONS.editing });
    expect(state(sub(trackMenuEntries(track(), context({ editingTrackId: 2 })), "Κατάσταση")).disabled).toBe(false);
    const keyed = sub(trackMenuEntries(track(), context({ statusKeys: { weapon: "W", approved: "A" } })), "Κατάσταση");
    const shortcut = (label: string) => { const e = find(keyed.entries, label); return e.type === "radio" ? e.shortcut : undefined; };
    expect([shortcut("banger"), shortcut("εγκεκριμένο"), shortcut("δοκιμή")]).toEqual(["W", "A", undefined]);
  });

  test("«BPM»: halves and doubles, reset only for a manual BPM, each with an icon and no note above them", () => {
    const calls: Calls = [];
    const t = track();
    const bpm = sub(trackMenuEntries(t, context({}, calls)), "BPM");
    expect(labels(bpm.entries)).toEqual(["Μισό BPM (×½)", "Διπλό BPM (×2)"]);
    expect(bpm.entries.every(e => e.type === "item" && !!e.icon)).toBe(true);
    expect(sub(trackMenuEntries(t, context({}, calls)), "Αντιγραφή").entries.every(e => e.type === "item" && !!e.icon)).toBe(true);
    select(find(bpm.entries, "Μισό BPM (×½)"));
    select(find(bpm.entries, "Διπλό BPM (×2)"));
    expect(calls.map(c => c.args[1])).toEqual([0.5, 2]);
    const manual = sub(trackMenuEntries(track({ bpm_consensus: 146, bpm_consensus_sources: "manual:octave" }), context()), "BPM");
    expect(labels(manual.entries)).toContain("Επαναφορά αυτόματου BPM");
  });

  test("«BPM» without any BPM: ×½ and ×2 are disabled", () => {
    const bpm = sub(trackMenuEntries(track({ bpm: null }), context()), "BPM");
    expect(state(find(bpm.entries, "Μισό BPM (×½)"))).toEqual({ disabled: true, reason: MENU_REASONS.noBpm });
    expect(state(find(bpm.entries, "Διπλό BPM (×2)"))).toEqual({ disabled: true, reason: MENU_REASONS.noBpm });
  });

  test("Flow Finder is DJ only", () => {
    expect(labels(trackMenuEntries(track(), context({ profile: "therapy" })))).not.toContain("Προτάσεις από εδώ");
  });

  test("the artist's tracks: disabled without an artist, hidden when the query already filters this artist", () => {
    const calls: Calls = [];
    select(find(trackMenuEntries(track({ artist: " Astrix " }), context({}, calls)), "Tracks του καλλιτέχνη"));
    expect(calls).toEqual([{ name: "openArtist", args: ["Astrix"] }]);
    expect(state(find(trackMenuEntries(track({ artist: null }), context()), "Tracks του καλλιτέχνη")))
      .toEqual({ disabled: true, reason: MENU_REASONS.noArtist });
    const filtered = trackMenuEntries(track(), context({ artistFiltered: artist => artist === "Astrix" }));
    expect(labels(filtered)).not.toContain("Tracks του καλλιτέχνη");
  });

  test("«Αντιγραφή» copies artist – title, the file name and the full path", () => {
    const calls: Calls = [];
    const copy = sub(trackMenuEntries(track(), context({}, calls)), "Αντιγραφή");
    for (const entry of copy.entries) select(entry);
    expect(calls.map(c => c.args[0])).toEqual([
      "Astrix – Deep Jungle Walk", "Astrix - Deep Jungle Walk.flac", "/Music/Psy/Astrix - Deep Jungle Walk.flac",
    ]);
    expect(trackLine(track({ artist: null, title: null }))).toBe("Astrix - Deep Jungle Walk.flac");
  });

  test("place items come last after a separator; none leaves no trailing separator", () => {
    const remove: MenuEntry = { type: "item", label: "Αφαίρεση από το set", danger: true, onSelect: () => {} };
    expect(labels(trackMenuEntries(track(), context(), [remove])).slice(-3)).toEqual(["Αντιγραφή", "—", "Αφαίρεση από το set"]);
    expect(labels(trackMenuEntries(track(), context(), [false])).at(-1)).toBe("Αντιγραφή");
  });

  test("no internal keys reach the labels", () => {
    const all = (entries: MenuEntry[]): string[] =>
      entries.flatMap(e => (e.type === "separator" ? [] : e.type === "row" ? e.buttons.map(b => b.label) : e.type === "sub" ? [e.label, ...all(e.entries)] : [e.label]));
    for (const label of all(trackMenuEntries(track(), context()))) {
      expect([label, (STATUS_VALUES as readonly string[]).includes(label) || label.includes("_")]).toEqual([label, false]);
    }
  });
});

describe("selection menu", () => {
  const tracks = [track({ id: 1 }), track({ id: 2, artist: null, title: "Untitled", file_name: "u.mp3" })];

  test("the count, then the set, bulk, copy and clear groups", () => {
    expect(labels(selectionMenuEntries(tracks, context()))).toEqual([
      "2 επιλεγμένα κομμάτια", "Προσθήκη στο «Open»", "Προσθήκη σε set",
      "—", "Μαζική επεξεργασία…", "Ανάλυση",
      "—", "Αντιγραφή λίστας",
      "—", "Καθαρισμός επιλογής",
    ]);
  });

  test("every action receives the whole selection, in the given order", () => {
    const calls: Calls = [];
    const entries = selectionMenuEntries(tracks, context({}, calls));
    select(find(entries, "Προσθήκη στο «Open»"));
    select(find(sub(entries, "Προσθήκη σε set").entries, "Newest"));
    select(find(entries, "Ανάλυση"));
    select(find(entries, "Αντιγραφή λίστας"));
    expect(calls).toEqual([
      { name: "addToOwnSet", args: [tracks] },
      { name: "addToSet", args: [set(3, "Newest"), tracks] },
      { name: "analyze", args: [tracks] },
      { name: "copy", args: ["Astrix – Deep Jungle Walk\nUntitled"] },
    ]);
  });

  test("without analysis or a bulk editor those items are hidden, and no active set disables the own-set item", () => {
    const entries = selectionMenuEntries(tracks, context({ analyze: undefined, bulkEdit: undefined, ownSetTitle: null }));
    expect(labels(entries)).not.toContain("Ανάλυση");
    expect(labels(entries)).not.toContain("Μαζική επεξεργασία…");
    expect(state(find(entries, "Προσθήκη στο ενεργό set"))).toEqual({ disabled: true, reason: MENU_REASONS.noActiveSet });
  });

  test("the count is formatted in Greek", () => {
    const many = Array.from({ length: 1234 }, (_, i) => track({ id: i + 1 }));
    expect(labels(selectionMenuEntries(many, context()))[0]).toBe("1.234 επιλεγμένα κομμάτια");
  });
});

describe("selection menu: «Μαζική επεξεργασία» in the DJ profile", () => {
  const tracks = [track({ id: 1 }), track({ id: 2 })];
  const fields = djBulkFields(["goa", "psytrance"]);

  test("a submenu (no «…») of the fields, then «Περισσότερα στη μπάρα»; each value is written at once on the whole selection", () => {
    const calls: Calls = [];
    const entries = selectionMenuEntries(tracks, context({ bulkFields: fields, bulkSet: (...args: unknown[]) => { calls.push({ name: "bulkSet", args }); } }, calls));
    expect(labels(entries)).toContain("Μαζική επεξεργασία");
    expect(labels(entries)).not.toContain("Μαζική επεξεργασία…");
    const bulk = sub(entries, "Μαζική επεξεργασία");
    expect(labels(bulk.entries)).toEqual([
      "Κατάσταση", "Υποείδος", "Ρόλος στο set", "Ενέργεια", "Σκοτεινότητα", "Μελωδία", "Φωνή", "Ρίσκο για το floor", "—", "Περισσότερα στη μπάρα",
    ]);
    expect(labels(sub(bulk.entries, "Κατάσταση").entries)).toEqual(["Δοκιμή", "Εγκεκριμένο", "Banger", "Απόφυγε"]);
    select(find(sub(bulk.entries, "Κατάσταση").entries, "Banger"));
    select(find(sub(bulk.entries, "Ενέργεια").entries, "Ώθηση"));
    select(find(sub(bulk.entries, "Ρόλος στο set").entries, "Γέφυρα"));
    select(find(bulk.entries, "Περισσότερα στη μπάρα"));
    expect(calls).toEqual([
      { name: "bulkSet", args: [tracks, { personal_status: "weapon" }, "Κατάσταση: Banger"] },
      { name: "bulkSet", args: [tracks, { energy: 8 }, "Ενέργεια: Ώθηση"] },
      { name: "bulkSet", args: [tracks, { set_role: "bridge" }, "Ρόλος στο set: Γέφυρα"] },
      { name: "bulkEdit", args: [] },
    ]);
  });

  test("therapy, or a place with no writer, keeps the one item that shows the bar", () => {
    const set = (...args: unknown[]) => void args;
    expect(labels(selectionMenuEntries(tracks, context({ profile: "therapy", bulkFields: fields, bulkSet: set })))).toContain("Μαζική επεξεργασία…");
    expect(labels(selectionMenuEntries(tracks, context()))).toContain("Μαζική επεξεργασία…");
  });
});

describe("«Μίξη set από εδώ» (a set row's entry)", () => {
  const withAutomix = (over: Partial<TrackMenuContext> = {}) => context({ automixFrom: () => {}, ...over });

  test("only where the place gives it, right after «Αυτόματη μίξη από εδώ…»", () => {
    expect(labels(trackMenuEntries(track(), withAutomix()))).not.toContain(MIX_FROM_ITEM);
    let started = 0;
    const entries = trackMenuEntries(track(), withAutomix({ setMixFrom: { onSelect: () => { started += 1; }, reason: false } }));
    const names = labels(entries);
    expect(names.indexOf(MIX_FROM_ITEM)).toBe(names.indexOf("Αυτόματη μίξη από εδώ…") + 1);
    const item = find(entries, MIX_FROM_ITEM);
    expect(item).toMatchObject({ disabled: false });
    if (item.type === "item") item.onSelect();
    expect(started).toBe(1);
  });

  test("disabled with the place's reason, and for a missing file", () => {
    const reason = "τελευταίο track του set";
    expect(find(trackMenuEntries(track(), withAutomix({ setMixFrom: { onSelect: () => {}, reason } })), MIX_FROM_ITEM))
      .toMatchObject({ disabled: true, reason });
    expect(find(trackMenuEntries(track({ missing: true }), withAutomix({ setMixFrom: { onSelect: () => {}, reason: false } })), MIX_FROM_ITEM))
      .toMatchObject({ disabled: true, reason: MENU_REASONS.missing });
  });
});
