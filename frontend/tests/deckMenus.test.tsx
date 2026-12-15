import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { CueEditor, type CueState } from "../src/components/PlayerCues";
import type { MenuEntry } from "../src/lib/menus/entries";
import { api } from "../src/lib/api";
import { answerDrop, type AnswerDropIo, type DropVerdictTarget } from "../src/lib/learnedDrops";
import { DECK_REASONS, deckControlReasons, deckMenuEntries, DROP_VERDICT_REASONS, dropVerdictEntry, phraseEntry, type DeckControls, type DropVerdictControls, type PhraseControls, type SectionEndControls } from "../src/lib/menus/deckMenu";
import { heldDropVerdict, holdDropVerdict, releaseDropVerdict } from "../src/lib/menus/useDeckMenu";
import { registerDeckTransport } from "../src/lib/mix/deckTransport";
import { forgetStructures, peekTrackStructure } from "../src/lib/trackStructureStore";
import { cuePadMenuEntries, PAD_REASONS, type CuePadMenuContext } from "../src/lib/menus/cuePadMenu";
import { MENU_REASONS, type TrackMenuContext } from "../src/lib/menus/trackMenu";
import type { DJSet, Track, TrackCue } from "../src/lib/types";

type Calls = { name: string; args: unknown[] }[];
const recorder = (calls: Calls) => (name: string) => (...args: unknown[]) => { calls.push({ name, args }); };

const track = (over: Partial<Track> = {}): Track => ({
  id: 1, absolute_path: "/Music/Psy/Astrix - Deep Jungle Walk.flac", file_name: "Astrix - Deep Jungle Walk.flac", extension: ".flac",
  artist: "Astrix", title: "Deep Jungle Walk", bpm: 145, play_count: 0, missing: false, personal_status: "approved", ...over,
});
const cue = (id: number, position_ms = id * 1000, kind: TrackCue["kind"] = "cue"): TrackCue => ({
  id, track_id: 42, position_ms, kind, label: null, created_at: "", updated_at: "",
});

function trackContext(over: Partial<TrackMenuContext> = {}, calls: Calls = []): TrackMenuContext {
  const rec = recorder(calls);
  return {
    profile: "dj", deckPlaying: { A: false, B: false }, mixRunning: false, sets: [{ id: 1, title: "Old" } as DJSet], ownSetId: null,
    play: rec("play"), load: rec("load"), addToOwnSet: rec("addToOwnSet"), addToSet: rec("addToSet"), newSet: rec("newSet"),
    edit: rec("edit"), setStatus: rec("setStatus"), bpm: rec("bpm"), analyze: rec("analyze"), flowFinder: rec("flowFinder"),
    openArtist: rec("openArtist"), reveal: rec("reveal"), showInLibrary: rec("showInLibrary"), copy: rec("copy"),
    ...over,
  };
}

const source = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
const labels = (entries: MenuEntry[]) => entries.map(e => (e.type === "separator" ? "—" : e.label));
function find(entries: MenuEntry[], label: string): MenuEntry {
  const hit = entries.find(e => e.type !== "separator" && e.label === label);
  if (!hit) throw new Error(`no entry «${label}» in ${labels(entries).join(" | ")}`);
  return hit;
}
const select = (entry: MenuEntry) => { if ("onSelect" in entry) entry.onSelect(); };
const state = (entry: MenuEntry) => ({ disabled: "disabled" in entry ? !!entry.disabled : false, reason: "reason" in entry ? entry.reason : undefined });

describe("deck menu", () => {
  test("eject and the other deck first, then the track menu's set, status, BPM, artist, folder and copy items", () => {
    expect(labels(deckMenuEntries("A", track(), trackContext(), () => {}))).toEqual([
      "Deck A", "Αφαίρεση από το Deck", "Φόρτωση και στο Deck B",
      "—", "Προσθήκη σε set",
      "—", "Επεξεργασία προφίλ", "Κατάσταση", "BPM",
      "—", "Tracks του καλλιτέχνη", "Εμφάνιση στη συλλογή", "Εμφάνιση στον φάκελο", "Αντιγραφή",
    ]);
    expect(labels(deckMenuEntries("B", track(), trackContext(), () => {})).slice(0, 3)).toEqual(["Deck B", "Αφαίρεση από το Deck", "Φόρτωση και στο Deck A"]);
  });

  test("«BPM» holds the octave fix the two-deck info column no longer shows: «×½» and «×2»", () => {
    const calls: Calls = [];
    const bpm = find(deckMenuEntries("A", track(), trackContext({}, calls), () => {}), "BPM");
    const entries = bpm.type === "sub" ? bpm.entries : [];
    select(find(entries, "Μισό BPM (×½)"));
    select(find(entries, "Διπλό BPM (×2)"));
    expect(calls.map(call => call.args[1])).toEqual([0.5, 2]);
  });

  test("the deck's status submenu offers only the current choices in either profile", () => {
    for (const profile of ["dj", "therapy"] as const) for (const personal_status of ["unknown", "retired"]) {
      const status = find(deckMenuEntries("A", track({ personal_status }), trackContext({ profile }), () => {}), "Κατάσταση");
      if (status.type !== "sub") throw new Error("not a submenu");
      expect(labels(status.entries)).toEqual(profile === "dj"
        ? ["δοκιμή", "εγκεκριμένο", "banger", "απόφυγε"]
        : ["Υπό δοκιμή", "Εγκεκριμένο", "Αποφυγή"]);
      expect(status.entries.filter(entry => entry.type === "radio" && entry.checked)).toEqual([]);
    }
  });

  test("eject ejects; the other deck loads the same track", () => {
    const calls: Calls = [];
    let ejected = 0;
    const entries = deckMenuEntries("A", track(), trackContext({}, calls), () => { ejected++; });
    select(find(entries, "Αφαίρεση από το Deck"));
    select(find(entries, "Φόρτωση και στο Deck B"));
    expect(ejected).toBe(1);
    expect(calls).toEqual([{ name: "load", args: ["B", track()] }]);
  });

  test("the other deck is disabled while it plays, while a set mix runs and for a missing file; eject never is", () => {
    const other = (ctx: Partial<TrackMenuContext>, t = track()) => state(find(deckMenuEntries("A", t, trackContext(ctx), () => {}), "Φόρτωση και στο Deck B"));
    expect(other({})).toEqual({ disabled: false, reason: undefined });
    expect(other({ deckPlaying: { A: true, B: false } })).toEqual({ disabled: false, reason: undefined });
    expect(other({ deckPlaying: { A: false, B: true } })).toEqual({ disabled: true, reason: MENU_REASONS.playing });
    expect(other({ mixRunning: true })).toEqual({ disabled: true, reason: MENU_REASONS.mix });
    expect(other({}, track({ missing: true }))).toEqual({ disabled: true, reason: MENU_REASONS.missing });
    const entries = deckMenuEntries("A", track(), trackContext({ mixRunning: true, deckPlaying: { A: true, B: true } }), () => {});
    expect(state(find(entries, "Αφαίρεση από το Deck")).disabled).toBe(false);
  });

  test("no folder item without the desktop's native dialogs", () => {
    expect(labels(deckMenuEntries("A", track(), trackContext({ reveal: undefined }), () => {}))).not.toContain("Εμφάνιση στον φάκελο");
    // «Εμφάνιση στη συλλογή» and «Επεξεργασία προφίλ» act on the deck's track (the owner, 2026-12-12).
    const calls: Calls = [];
    const entries = deckMenuEntries("A", track(), trackContext({}, calls), () => {});
    select(find(entries, "Εμφάνιση στη συλλογή"));
    select(find(entries, "Επεξεργασία προφίλ"));
    expect(calls.map(call => call.name)).toEqual(["showInLibrary", "edit"]);
  });
});

describe("deck menu: loop and key lock", () => {
  function controls(over: Partial<DeckControls> = {}, calls: Calls = []): DeckControls {
    const rec = recorder(calls);
    return { looping: false, keylock: false, loopReason: null, keylockReason: null, loop: rec("loop"), toggleKeylock: rec("keylock"), ...over };
  }
  const withControls = (c: DeckControls) => deckMenuEntries("A", track(), trackContext(), () => {}, c);

  test("with two decks: «Loop» and «Key lock» after the deck's own items, before the track menu", () => {
    expect(labels(withControls(controls()))).toEqual([
      "Deck A", "Αφαίρεση από το Deck", "Φόρτωση και στο Deck B",
      "—", "Loop", "Key lock",
      "—", "Προσθήκη σε set",
      "—", "Επεξεργασία προφίλ", "Κατάσταση", "BPM",
      "—", "Tracks του καλλιτέχνη", "Εμφάνιση στη συλλογή", "Εμφάνιση στον φάκελο", "Αντιγραφή",
    ]);
  });

  test("the one deck (no controls) offers neither: it plays at the track's own tempo and cannot loop", () => {
    for (const none of [undefined, null]) {
      const shown = labels(deckMenuEntries("A", track(), trackContext(), () => {}, none));
      expect(shown).not.toContain("Loop");
      expect(shown).not.toContain("Key lock");
    }
  });

  test("the entries send the facts row's loop commands and the pitch strip's key lock, and show the present state", () => {
    const calls: Calls = [];
    const entries = withControls(controls({ looping: true, keylock: true }, calls));
    const loop = find(entries, "Loop");
    if (loop.type !== "sub") throw new Error("not a submenu");
    expect(labels(loop.entries)).toEqual(["Loop ενεργό", "Loop στο μέρος", "Μισό μήκος loop (÷2)", "Διπλό μήκος loop (×2)"]);
    expect(state(find(loop.entries, "Loop στο μέρος"))).toEqual({ disabled: true, reason: "χωρίς μετρημένο μέρος εδώ" });
    expect(find(loop.entries, "Loop ενεργό")).toMatchObject({ type: "check", checked: true });
    // Every loop entry and «Key lock» carries an icon (the owner, 2026-12-07).
    for (const entry of [...loop.entries, find(entries, "Key lock")]) expect((entry as { icon?: unknown }).icon).toBeDefined();
    expect(find(entries, "Key lock")).toMatchObject({ type: "check", checked: true });
    expect(find(withControls(controls()), "Key lock")).toMatchObject({ checked: false });
    for (const label of ["Loop ενεργό", "Μισό μήκος loop (÷2)", "Διπλό μήκος loop (×2)"]) select(find(loop.entries, label));
    select(find(entries, "Key lock"));
    expect(calls).toEqual([
      { name: "loop", args: ["loop-toggle"] }, { name: "loop", args: ["loop-half"] }, { name: "loop", args: ["loop-double"] },
      { name: "keylock", args: [] },
    ]);
  });

  test("«Loop στο μέρος» names the part at the playhead and sends the section loop command", () => {
    const calls: Calls = [];
    const loop = find(withControls(controls({ sectionLoop: "Break · 16 bars" }, calls)), "Loop");
    if (loop.type !== "sub") throw new Error("not a submenu");
    const part = find(loop.entries, "Loop στο μέρος: Break · 16 bars");
    expect(state(part)).toEqual({ disabled: false, reason: undefined });
    expect((part as { icon?: unknown }).icon).toBeDefined();
    select(part);
    expect(calls).toEqual([{ name: "loop", args: ["loop-section"] }]);
    const none = find(withControls(controls({ sectionLoop: null })), "Loop");
    expect(none.type === "sub" && state(find(none.entries, "Loop στο μέρος"))).toEqual({ disabled: true, reason: "χωρίς μετρημένο μέρος εδώ" });
  });

  test("where they cannot act they are disabled with the reason, never hidden", () => {
    const entries = withControls(controls({ loopReason: DECK_REASONS.transition, keylockReason: DECK_REASONS.reload }));
    expect(state(find(entries, "Loop"))).toEqual({ disabled: true, reason: DECK_REASONS.transition });
    expect(state(find(entries, "Key lock"))).toEqual({ disabled: true, reason: DECK_REASONS.reload });
    expect(state(find(withControls(controls()), "Loop"))).toEqual({ disabled: false, reason: undefined });
  });

  test("the reasons follow the deck's own rules: a transition stops the loop only, the element fallback both", () => {
    const engine = { onEngine: true, ready: true };
    expect(deckControlReasons(engine, false)).toEqual({ loop: null, keylock: null });
    expect(deckControlReasons(engine, true)).toEqual({ loop: DECK_REASONS.transition, keylock: null });
    expect(deckControlReasons({ onEngine: true, ready: false }, false)).toEqual({ loop: DECK_REASONS.loading, keylock: null });
    expect(deckControlReasons({ onEngine: false, ready: true }, false)).toEqual({ loop: DECK_REASONS.reload, keylock: DECK_REASONS.reload });
    expect(deckControlReasons({ onEngine: false, ready: true }, true)).toEqual({ loop: DECK_REASONS.transition, keylock: DECK_REASONS.reload });
    expect(deckControlReasons(null, false)).toEqual({ loop: DECK_REASONS.reload, keylock: DECK_REASONS.reload });
  });
});

describe("deck menu: «Sync φράσης»", () => {
  function controls(over: Partial<DeckControls> = {}, calls: Calls = []): DeckControls {
    const rec = recorder(calls);
    return { looping: false, keylock: false, loopReason: null, keylockReason: null, loop: rec("loop"), toggleKeylock: rec("keylock"), ...over };
  }
  function phrase(over: Partial<PhraseControls> = {}, calls: Calls = []): PhraseControls {
    const rec = recorder(calls);
    return { reason: null, nudgeReason: null, lit: false, sync: rec("sync"), nudge: rec("nudge"), ...over };
  }
  const withControls = (c: DeckControls) => deckMenuEntries("A", track(), trackContext(), () => {}, c);
  const keyShift = { shift: 0, key: "8A", reason: null, set: () => {} };

  test("right after «Key lock» (after «Τονικότητα» when the deck gives it); none without it", () => {
    const shown = labels(withControls(controls({ phrase: phrase() })));
    expect(shown.slice(shown.indexOf("Key lock"), shown.indexOf("Key lock") + 2)).toEqual(["Key lock", "Sync φράσης"]);
    const both = labels(withControls(controls({ phrase: phrase(), keyShift })));
    expect(both.slice(both.indexOf("Key lock"), both.indexOf("Key lock") + 3)).toEqual(["Key lock", "Τονικότητα", "Sync φράσης"]);
    expect(labels(withControls(controls()))).not.toContain("Sync φράσης");
  });

  test("a submenu of the press and the two bar moves, each with an icon, calling what the deck gives", () => {
    const calls: Calls = [];
    const sub = find(withControls(controls({ phrase: phrase({}, calls) })), "Sync φράσης");
    if (sub.type !== "sub") throw new Error("not a submenu");
    expect(state(sub)).toEqual({ disabled: false, reason: undefined });
    expect(labels(sub.entries)).toEqual(["Sync φράσης", "1 bar πίσω", "1 bar μπροστά"]);
    for (const entry of sub.entries) expect((entry as { icon?: unknown }).icon).toBeDefined();
    expect(sub.entries[0]).toMatchObject({ type: "check", checked: false });
    for (const entry of sub.entries) select(entry);
    expect(calls).toEqual([{ name: "sync", args: [] }, { name: "nudge", args: [-1] }, { name: "nudge", args: [1] }]);
  });

  test("a reason disables only the press, a nudge reason both bar moves; lit checks the press", () => {
    const entriesOf = (p: PhraseControls) => {
      const sub = phraseEntry(p);
      if (sub.type !== "sub") throw new Error("not a submenu");
      expect(state(sub).disabled).toBe(false);
      return sub.entries;
    };
    const refused = entriesOf(phrase({ reason: "ήδη μαζί" }));
    expect(state(refused[0])).toEqual({ disabled: true, reason: "ήδη μαζί" });
    expect(state(refused[1])).toEqual({ disabled: false, reason: undefined });
    expect(state(refused[2])).toEqual({ disabled: false, reason: undefined });
    const stuck = entriesOf(phrase({ nudgeReason: "παίζει loop" }));
    expect(state(stuck[0])).toEqual({ disabled: false, reason: undefined });
    expect(state(stuck[1])).toEqual({ disabled: true, reason: "παίζει loop" });
    expect(state(stuck[2])).toEqual({ disabled: true, reason: "παίζει loop" });
    expect(entriesOf(phrase({ lit: true }))[0]).toMatchObject({ checked: true });
  });

  test("the hook presses through the phrase actions", () => {
    const hook = readFileSync(new URL("../src/lib/menus/useDeckMenu.tsx", import.meta.url), "utf8");
    expect(hook).toContain("sync: () => phraseSyncPress(deck)");
    expect(hook).toContain("sectionLoopOf(");
  });
});

describe("cue pad menu", () => {
  function padContext(over: Partial<CuePadMenuContext> = {}, calls: Calls = []): CuePadMenuContext {
    const rec = recorder(calls);
    return {
      cue: null, ghost: null, cues: [{ id: 7, label: "Cue 0:07.000" }], canSeek: true, canCapture: true, pending: false,
      jump: rec("jump"), keep: rec("keep"), capture: rec("capture"), assign: rec("assign"), settings: rec("settings"), deleteCue: rec("deleteCue"),
      ...over,
    };
  }
  const ghost = { slot: 2, label: "Drop", time_s: 96, source_s: 96, beat_s: 0.41 };

  test("a set pad: jump with its digit, settings, then clear the pad and delete the cue (rose)", () => {
    const entries = cuePadMenuEntries(padContext({ cue: cue(7), shortcut: "3" }));
    expect(labels(entries)).toEqual(["Μετάβαση", "Ρυθμίσεις pad…", "—", "Άδειασμα pad (το cue διατηρείται)", "Διαγραφή cue…"]);
    expect(find(entries, "Μετάβαση")).toMatchObject({ shortcut: "3" });
    expect(find(entries, "Διαγραφή cue…")).toMatchObject({ danger: true });
    expect(find(cuePadMenuEntries(padContext({ cue: cue(7) })), "Μετάβαση")).toMatchObject({ shortcut: undefined });
  });

  test("a set pad's items call the pad's own actions", () => {
    const calls: Calls = [];
    const entries = cuePadMenuEntries(padContext({ cue: cue(7) }, calls));
    for (const label of ["Μετάβαση", "Ρυθμίσεις pad…", "Άδειασμα pad (το cue διατηρείται)", "Διαγραφή cue…"]) select(find(entries, label));
    expect(calls).toEqual([
      { name: "jump", args: [] }, { name: "settings", args: [] }, { name: "assign", args: [null] }, { name: "deleteCue", args: [] },
    ]);
  });

  test("an empty pad: a cue here, a saved cue, settings", () => {
    const calls: Calls = [];
    const entries = cuePadMenuEntries(padContext({}, calls));
    expect(labels(entries)).toEqual(["Cue στο τρέχον σημείο", "Ανάθεση αποθηκευμένου cue", "Ρυθμίσεις pad…"]);
    const saved = find(entries, "Ανάθεση αποθηκευμένου cue");
    if (saved.type !== "sub") throw new Error("not a submenu");
    expect(labels(saved.entries)).toEqual(["Cue 0:07.000"]);
    select(saved.entries[0]);
    select(find(entries, "Cue στο τρέχον σημείο"));
    expect(calls).toEqual([{ name: "assign", args: [7] }, { name: "capture", args: [] }]);
    const none = find(cuePadMenuEntries(padContext({ cues: [] })), "Ανάθεση αποθηκευμένου cue");
    expect(none).toMatchObject({ type: "sub", disabled: true, entries: [] });
  });

  test("a suggested (ghost) pad offers jump and keep first", () => {
    const calls: Calls = [];
    const entries = cuePadMenuEntries(padContext({ ghost }, calls));
    expect(labels(entries)).toEqual(["Μετάβαση", "Κράτα ως cue", "—", "Cue στο τρέχον σημείο", "Ανάθεση αποθηκευμένου cue", "Ρυθμίσεις pad…"]);
    select(find(entries, "Μετάβαση"));
    select(find(entries, "Κράτα ως cue"));
    expect(calls).toEqual([{ name: "jump", args: [] }, { name: "keep", args: [] }]);
    expect(labels(cuePadMenuEntries(padContext({ ghost, keep: undefined })))).not.toContain("Κράτα ως cue");
  });

  test("not ready or saving: the items are disabled with a reason, never hidden", () => {
    const set = cuePadMenuEntries(padContext({ cue: cue(7), canSeek: false }));
    expect(state(find(set, "Μετάβαση"))).toEqual({ disabled: true, reason: PAD_REASONS.notReady });
    const empty = cuePadMenuEntries(padContext({ canCapture: false }));
    expect(state(find(empty, "Cue στο τρέχον σημείο"))).toEqual({ disabled: true, reason: PAD_REASONS.notReady });
    const saving = cuePadMenuEntries(padContext({ ghost, pending: true }));
    expect(state(find(saving, "Κράτα ως cue"))).toEqual({ disabled: true, reason: PAD_REASONS.saving });
    expect(state(find(saving, "Cue στο τρέχον σημείο"))).toEqual({ disabled: true, reason: PAD_REASONS.saving });
    expect(state(find(saving, "Ρυθμίσεις pad…"))).toEqual({ disabled: true, reason: PAD_REASONS.saving });
  });
});

describe("pad editor and wiring", () => {
  const cueState = (cues: TrackCue[]): CueState => ({ cues, loading: false, loaded: true, error: null, pendingKinds: new Set(), pendingCueIds: new Set(),
    createCue: async () => cues[0], updateCue: async () => cues[0], deleteCue: async () => {}, refresh: async () => {} });

  test("the cue editor opens on its delete confirmation only when asked", () => {
    const editor = (confirmDelete?: boolean) => renderToString(<CueEditor cue={cue(7)} ordinal={3} state={cueState([cue(7)])} onClose={() => {}} confirmDelete={confirmDelete} />);
    expect(editor(true)).toContain("Επιβεβαίωση διαγραφής cue");
    expect(editor(true)).not.toContain("<form");
    expect(editor()).toContain("<form");
    expect(editor()).not.toContain("Επιβεβαίωση διαγραφής cue");
  });


  test("a Control-click (the Mac's right-click) never presses a pad", () => {
    expect(source("components/CuePads.tsx")).toMatch(/onClick=\{event => \{\s*\/\/[^\n]*\n\s*if \(event\.ctrlKey\) return;/);
  });

  test("a Control-click never seeks an overview, and a right or Control press never drags a knob", () => {
    expect(source("components/DeckHeader.tsx")).toContain("onMouseDown={event => { if (event.ctrlKey) event.preventDefault(); }}");
    expect(source("components/MiniPlayer.tsx")).toContain("onMouseDown={(e) => { if (e.ctrlKey) e.preventDefault(); }}");
    expect(source("components/ui/Knob.tsx")).toContain("onPointerDown={e => { if (e.button !== 0 || e.ctrlKey) return;");
  });

  test("the deck menu is on the header, the facts half and the one-deck info, overview and time; not on the scrolling lane", () => {
    const player = source("components/MiniPlayer.tsx");
    expect(player).toContain("const deckMenu = useDeckMenu(deck, current);");
    expect(player.match(/<ActionContextMenu pick=\{pickDeck\} menu=\{deckMenu\.menu\}>/g)?.length).toBe(3);
    expect(player).toMatch(/<DeckHeader [\s\S]*?menu=\{deckMenu\.menu\} \/>/);
    expect(player).toMatch(/<DeckFacts [^\n]*menu=\{deckMenu\.menu\}/);
    expect(player).not.toMatch(/<ActionContextMenu[^>]*>\s*<DeckScrollWaveform/);
    expect(source("components/DeckHeader.tsx").match(/<ActionContextMenu pick=\{pickDeck\} menu=\{menu\}>/g)?.length).toBe(2);
    expect(source("components/DeckFacts.tsx")).toMatch(/<ActionContextMenu pick=\{pickDeck\} menu=\{menu\}>\s*<div data-deck-facts-half/);
  });

  test("the deck menu's loop and key lock send what the on-screen controls send, and only with two decks", () => {
    const hook = source("lib/menus/useDeckMenu.tsx");
    expect(hook).toContain("controls: twoDeck ? deckControls(deck, shown) : null");
    expect(hook).toContain('window.dispatchEvent(new CustomEvent<DeckCommand>("cratemind:deck", { detail: { deck, cmd, value: 0 } }));');
    expect(hook).toContain("toggleKeylock: () => toggleKeylock(deck),");
    expect(hook).toContain("sectionLoopOf(");
    expect(source("components/DeckFacts.tsx")).toContain('window.dispatchEvent(new CustomEvent<DeckCommand>("cratemind:deck", { detail: { deck, cmd, value: 0 } }));');
    expect(source("components/PitchStrip.tsx")).toContain("toggleKeylock(deck)");
    // The single deck plays on the element: no engine is ever chosen without two decks, so it can neither loop nor key lock.
    expect(source("components/MiniPlayer.tsx")).toContain("const context = twoDeckRef.current ? playbackContext() : undefined;");
    expect(source("components/MiniPlayer.tsx")).toContain("const fx = twoDeck ? storedFx : NEUTRAL_FX;");
  });

  test("a disabled check entry shows its reason, as an item does", () => {
    expect(source("components/ui/context-menu.tsx")).toMatch(/<P\.CheckboxItem[^\n]*>\s*\{Icon && <Icon aria-hidden="true" \/>\}\s*<Label text=\{entry\.label\} \/>\s*\{entry\.disabled && entry\.reason && <ContextMenuReason>\{entry\.reason\}<\/ContextMenuReason>\}/);
  });

  test("the context menu's panel is opaque in both themes, other menus untouched", () => {
    const menu = source("components/ui/context-menu.tsx");
    expect(menu).toContain('const OPAQUE_CLASS = "cm-context-menu"\n');
    expect(source("index.css")).toContain(".cm-context-menu { background: linear-gradient(var(--cm-overlay), var(--cm-overlay)), var(--cm-bg); }");
    expect(menu.match(/cn\(CONTENT_CLASS, OPAQUE_CLASS,/g)?.length).toBe(2);
    expect(source("components/ui/dropdown-menu.tsx")).not.toContain("OPAQUE_CLASS");
  });
});

describe("deck menu: «Στο τέλος του μέρους»", () => {
  const base: DeckControls = { looping: false, keylock: false, loopReason: null, keylockReason: null, loop: () => {}, toggleKeylock: () => {} };
  const rows: SectionEndControls["rows"] = [
    { id: "pause", label: "Παύση", checked: false, reason: null },
    { id: "drop", label: "Επόμενο drop · 0:26", checked: true, reason: "περιμένουν ήδη 4" },
    { id: "break", label: "Επόμενο break · 1:17", checked: false, reason: "περιμένουν ήδη 4" },
    { id: "bass", label: "Πρώτο μπάσο", checked: false, reason: "δεν υπάρχει πιο κάτω" },
    { id: "loop", label: "Loop στο επόμενο μέρος", checked: true, reason: null },
  ];
  function sectionEnd(over: Partial<SectionEndControls> = {}, calls: Calls = []): SectionEndControls {
    const rec = recorder(calls);
    return { reason: null, pending: 2, rows, run: rec("run"), cancel: rec("cancel"), ...over };
  }
  const entries = (s?: SectionEndControls) => deckMenuEntries("A", track(), trackContext(), () => {}, { ...base, sectionEnd: s });

  test("none without the controls; with them, right after «Loop»", () => {
    expect(labels(entries())).not.toContain("Στο τέλος του μέρους");
    const shown = labels(entries(sectionEnd()));
    expect(shown.indexOf("Στο τέλος του μέρους")).toBe(shown.indexOf("Loop") + 1);
  });

  test("the rows in order, then «Ακύρωση όλων»; checks, reasons and the calls", () => {
    const calls: Calls = [];
    const sub = find(entries(sectionEnd({}, calls)), "Στο τέλος του μέρους");
    if (sub.type !== "sub") throw new Error("not a submenu");
    expect(state(sub)).toEqual({ disabled: false, reason: undefined });
    expect(labels(sub.entries)).toEqual(["Παύση", "Επόμενο drop · 0:26", "Επόμενο break · 1:17", "Πρώτο μπάσο", "Loop στο επόμενο μέρος", "—", "Ακύρωση όλων"]);
    expect(sub.entries.slice(0, 5).map(e => e.type === "check" && e.checked)).toEqual([false, true, false, false, true]);
    // A row with a reason is disabled unless it is checked (a press then takes it back).
    expect(state(find(sub.entries, "Επόμενο drop · 0:26"))).toEqual({ disabled: false, reason: "περιμένουν ήδη 4" });
    expect(state(find(sub.entries, "Επόμενο break · 1:17"))).toEqual({ disabled: true, reason: "περιμένουν ήδη 4" });
    expect(state(find(sub.entries, "Πρώτο μπάσο"))).toEqual({ disabled: true, reason: "δεν υπάρχει πιο κάτω" });
    for (const entry of sub.entries) if (entry.type !== "separator") expect((entry as { icon?: unknown }).icon).toBeDefined();
    select(find(sub.entries, "Παύση"));
    select(find(sub.entries, "Loop στο επόμενο μέρος"));
    select(find(sub.entries, "Ακύρωση όλων"));
    expect(calls).toEqual([{ name: "run", args: ["pause"] }, { name: "run", args: ["loop"] }, { name: "cancel", args: [] }]);
  });

  test("the submenu disabled with its reason; «Ακύρωση όλων» disabled with nothing waiting", () => {
    expect(state(find(entries(sectionEnd({ reason: DECK_REASONS.transition })), "Στο τέλος του μέρους"))).toEqual({ disabled: true, reason: DECK_REASONS.transition });
    const sub = find(entries(sectionEnd({ pending: 0 })), "Στο τέλος του μέρους");
    if (sub.type !== "sub") throw new Error("not a submenu");
    expect(state(find(sub.entries, "Ακύρωση όλων")).disabled).toBe(true);
  });
});

describe("deck menu: «Είναι drop;»", () => {
  const base: DeckControls = { looping: false, keylock: false, loopReason: null, keylockReason: null, loop: () => {}, toggleKeylock: () => {} };
  const target = (verdict: boolean | null = null): DropVerdictTarget => ({ section: 3, start_s: 151, called: "Drop", verdict });
  const controls = (over: Partial<DropVerdictControls> = {}, calls: Calls = []): DropVerdictControls =>
    ({ target: target(), reason: null, answer: recorder(calls)("answer"), ...over });
  const entries = (d?: DropVerdictControls) => deckMenuEntries("A", track(), trackContext(), () => {}, { ...base, dropVerdict: d });
  const sub = (d: DropVerdictControls) => {
    const entry = find(entries(d), "Είναι drop;");
    if (entry.type !== "sub") throw new Error("not a submenu");
    return entry;
  };

  test("off: the menu is today's, entry for entry", () => {
    // Entry for entry, every field but the handlers (new closures on every build).
    expect(JSON.stringify(entries())).toBe(JSON.stringify(deckMenuEntries("A", track(), trackContext(), () => {}, base)));
    expect(labels(entries())).not.toContain("Είναι drop;");
    // Only with the switch on does the deck hand the menu its answer controls.
    expect(source("lib/menus/useDeckMenu.tsx")).toContain("dropVerdict: learnedDropsOn() ? heldDropVerdict(deck, track.id) : undefined,");
  });

  test("on: the entrance and its name now, the two answers, then «Χωρίς απάντηση»; the answer given is checked", () => {
    const shown = labels(entries(controls()));
    expect(shown.indexOf("Είναι drop;")).toBe(shown.indexOf("Key lock") + 1);
    expect(state(sub(controls()))).toEqual({ disabled: false, reason: undefined });
    expect(labels(sub(controls()).entries)).toEqual(["Είσοδος μπάσου 2:31 · τώρα: Drop", "Ναι, είναι drop", "Όχι, δεν είναι drop", "—", "Χωρίς απάντηση"]);
    const checks = (verdict: boolean | null) => sub(controls({ target: target(verdict) })).entries
      .map(e => (e.type === "radio" ? e.checked : null)).filter(e => e !== null);
    expect(checks(null)).toEqual([false, false]);
    expect(checks(true)).toEqual([true, false]);
    expect(checks(false)).toEqual([false, true]);
    expect(state(find(sub(controls()).entries, "Χωρίς απάντηση")).disabled).toBe(true);
    expect(state(find(sub(controls({ target: target(true) })).entries, "Χωρίς απάντηση")).disabled).toBe(false);
    expect(labels(sub(controls({ target: { ...target(), called: "Groove" } })).entries)[0]).toBe("Είσοδος μπάσου 2:31 · τώρα: Groove");
  });

  test("each press answers once; the answer already given sends nothing", () => {
    const calls: Calls = [];
    const yes = sub(controls({ target: target(true) }, calls)).entries;
    select(find(yes, "Ναι, είναι drop"));
    select(find(yes, "Όχι, δεν είναι drop"));
    select(find(yes, "Χωρίς απάντηση"));
    expect(calls).toEqual([{ name: "answer", args: [false] }, { name: "answer", args: [null] }]);
  });

  test("no main part at the playhead, or no structure: the entry stays, disabled with the reason", () => {
    expect(state(sub(controls({ target: null, reason: DROP_VERDICT_REASONS.noBass })))).toEqual({ disabled: true, reason: "Εδώ δεν παίζει μπάσο" });
    expect(state(sub(controls({ target: null, reason: DROP_VERDICT_REASONS.noStructure })))).toEqual({ disabled: true, reason: "Το track δεν έχει μετρημένη δομή" });
    expect(sub(controls({ target: null, reason: DROP_VERDICT_REASONS.noBass })).entries).toEqual([]);
  });
});

describe("deck menu: «Είναι drop;» on a deck", () => {
  const id = 9301;
  // Intro, a groove from 32 s, a break from 64 s, a drop from 80 s (120 BPM, 2 s a bar).
  const structure = {
    track_id: id, version: 7, quality: 0.9, anchors: [32, 80], phrases: [],
    sections: [
      { start_s: 0, beats: 64, bass: false, level: 0.2 },
      { start_s: 32, beats: 64, bass: true, level: 0.8 },
      { start_s: 64, beats: 32, bass: false, level: 0.3 },
      // An 8-bar pause names this return «Drop»; the owner's «όχι» makes it «Groove».
      { start_s: 80, beats: 64, bass: true, level: 0.9, drop_verdict: false },
    ],
  };
  let position = 90;
  let unregister = () => {};
  const restores: (() => void)[] = [];
  beforeEach(async () => {
    position = 90;
    const request = spyOn(api, "getTrackStructure").mockResolvedValue(structure as never);
    restores.push(() => request.mockRestore());
    unregister = registerDeckTransport("A", () => ({
      trackId: id, ready: true, playing: true, onEngine: true, engine: null, media: null, rate: 1,
      position: () => position, duration: 240, grid: null, cues: [], bpm: 120, trackBpm: 120, play() {}, pause() {}, seekTo() {},
    }));
    peekTrackStructure(id);
    await Promise.resolve();
    await Promise.resolve();
  });
  afterEach(() => {
    releaseDropVerdict("A");
    unregister();
    forgetStructures([id]);
    for (const restore of restores.splice(0)) restore();
  });

  test("read when the menu opens and held while it is open, even when the playhead moves on", () => {
    const answers: unknown[][] = [];
    const opened = holdDropVerdict("A", id, (...args) => { answers.push(args); });
    expect(opened.target).toEqual({ section: 3, start_s: 80, called: "Groove", verdict: false });
    position = 40; // into the groove: the open menu still names the drop
    const again = heldDropVerdict("A", id);
    expect(again).toBe(opened);
    const entry = dropVerdictEntry(again);
    const entries = entry.type === "sub" ? entry.entries : [];
    expect(labels(entries)[0]).toBe("Είσοδος μπάσου 1:20 · τώρα: Groove");
    select(find(entries, "Ναι, είναι drop"));
    expect(answers).toEqual([[id, { section: 3, start_s: 80, called: "Groove", verdict: false }, true]]);
    // The next opening reads the playhead again.
    releaseDropVerdict("A");
    expect(heldDropVerdict("A", id).target?.start_s).toBe(32);
    const hook = source("lib/menus/useDeckMenu.tsx");
    expect(hook).toMatch(/onOpenChange: \(open: boolean, target: true\) => \{\s*if \(open && twoDeck && learnedDropsOn\(\)\) holdDropVerdict\(deck, shown\.id\);\s*else releaseDropVerdict\(deck\);/);
    expect(hook).toContain("controls: twoDeck ? deckControls(deck, shown) : null");
  });

  test("a break, a missing structure: the reasons", () => {
    position = 70;
    expect(holdDropVerdict("A", id)).toMatchObject({ target: null, reason: DROP_VERDICT_REASONS.noBass });
    expect(holdDropVerdict("A", id + 1)).toMatchObject({ target: null, reason: DROP_VERDICT_REASONS.noStructure });
  });

  test("an answer refreshes only that track's names and its toast replaces the one before", async () => {
    const toasts: { message: string; id?: string }[] = [];
    const refreshed: (readonly number[] | undefined)[] = [];
    const io: AnswerDropIo = {
      api: {
        setDropVerdict: async (_id, start_s, verdict) => ({ verdict: { start_s, verdict, counts_as: "trainable" }, training: null }),
        deleteDropVerdict: async () => ({ removed: true }),
        adoptDropModel: async () => { throw new Error("not called"); },
      },
      refreshStructures: ids => { refreshed.push(ids); },
      toast: { success: (message, notice) => { toasts.push({ message, id: notice?.id }); }, error: message => { toasts.push({ message }); } },
    };
    const held = holdDropVerdict("A", id, (trackId, t, verdict) => answerDrop(trackId, t, verdict, io));
    held.answer(true);
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    held.answer(null);
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    expect(refreshed).toEqual([[id], [id]]);
    expect(toasts).toEqual([{ message: "Drop στο 1:20: ναι", id: "drop-verdict" }, { message: "Η απάντηση για το 1:20 σβήστηκε", id: "drop-verdict" }]);
    for (const file of ["lib/menus/useDeckMenu.tsx", "lib/learnedDrops.ts", "components/DropLearningSettings.tsx"]) {
      expect(source(file)).not.toContain("clearStructureCache");
      expect(source(file)).not.toContain("forgetStructures");
    }
  });
});
