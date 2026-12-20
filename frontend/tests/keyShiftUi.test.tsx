// «Μετατόπιση τονικότητας» on screen: the deck menu's «Τονικότητα» and the facts row's key pill with its suggestion.
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
// As tests/deckFacts.test.tsx: the audio modules' emitted URLs and the Maximizer stand-in, for DeckFacts' imports.
mock.module("../src/lib/audio/peak-limiter.worklet.js?worker&url", () => ({ default: "/test/peak-limiter.worklet.js" }));
mock.module("../src/lib/audio/master-tap.worklet.js?worker&url", () => ({ default: "/test/master-tap.worklet.js" }));
mock.module("../src/lib/audio/masterTap.worker.ts?worker&url", () => ({ default: "/test/masterTap.worker.js" }));
(globalThis as { __MAXIMIZER__?: boolean }).__MAXIMIZER__ = true;
mock.module("virtual:maximizer-engine", () => ({ loadMaximizer: async () => new ArrayBuffer(8), createMaximizer: () => { throw new Error("not stubbed"); } }));
const { DeckFacts, FactsCentre, suggestionText } = await import("../src/components/DeckFacts");
import { buildBeatGrid } from "../src/lib/beatGrid";
import { publishDeckKey, publishDeckTempo } from "../src/lib/deckFacts";
import type { MenuEntry } from "../src/lib/menus/entries";
import { DECK_REASONS, deckMenuEntries, keyShiftEntry, type DeckControls, type KeyShiftControls } from "../src/lib/menus/deckMenu";
import type { TrackMenuContext } from "../src/lib/menus/trackMenu";
import { getMixer, resetMixer, setDeckKeyShift } from "../src/lib/mixer";
import { setTransportOwner } from "../src/lib/mix/deckTransport";
import { dispatchMix, getMixSession } from "../src/lib/mix/mixSession";
import type { DJSet, Track } from "../src/lib/types";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const labels = (entries: MenuEntry[]) => entries.map(e => (e.type === "separator" ? "—" : e.label));
function find(entries: MenuEntry[], label: string): MenuEntry {
  const hit = entries.find(e => e.type !== "separator" && e.label === label);
  if (!hit) throw new Error(`no entry «${label}» in ${labels(entries).join(" | ")}`);
  return hit;
}

describe("deck menu: «Τονικότητα»", () => {
  const shifts = (over: Partial<KeyShiftControls> = {}, calls: number[] = []): KeyShiftControls =>
    ({ shift: 0, key: "8A", reason: null, set: n => { calls.push(n); }, ...over });
  const sub = (entry: MenuEntry) => { if (entry.type !== "sub") throw new Error("not a submenu"); return entry; };

  test("+1, −1, +2, −2 with the key each gives, then «Επαναφορά» to the track's own key", () => {
    const entry = sub(keyShiftEntry(shifts()));
    expect(entry.label).toBe("Τονικότητα");
    expect(entry.icon).toBeDefined();
    expect(labels(entry.entries)).toEqual(["+1 ημιτόνιο → 3A", "−1 ημιτόνιο → 1A", "+2 ημιτόνια → 10A", "−2 ημιτόνια → 6A", "—", "Επαναφορά (8A)"]);
    expect(entry.entries.slice(0, 4).every(e => e.type === "radio" && !e.checked)).toBe(true);
    expect(find(entry.entries, "Επαναφορά (8A)")).toMatchObject({ type: "item", disabled: true });
  });

  test("the shift in use is checked and named on the submenu; each entry sets its shift", () => {
    const calls: number[] = [];
    const entry = sub(keyShiftEntry(shifts({ shift: -2 }, calls)));
    expect(entry.label).toBe("Τονικότητα (−2)");
    expect(find(entry.entries, "−2 ημιτόνια → 6A")).toMatchObject({ type: "radio", checked: true });
    for (const e of entry.entries) if ("onSelect" in e && !("disabled" in e && e.disabled)) e.onSelect();
    expect(calls).toEqual([1, -1, 2, -2, 0]);
  });

  test("a track without a key the wheel knows: the shifts without keys", () => {
    expect(labels(sub(keyShiftEntry(shifts({ key: null }))).entries)).toEqual(["+1 ημιτόνιο", "−1 ημιτόνιο", "+2 ημιτόνια", "−2 ημιτόνια", "—", "Επαναφορά"]);
  });

  test("on the element fallback it stays, disabled with key lock's reason", () => {
    expect(keyShiftEntry(shifts({ reason: DECK_REASONS.reload }))).toMatchObject({ disabled: true, reason: DECK_REASONS.reload });
    const hook = read("../src/lib/menus/useDeckMenu.tsx");
    expect(hook).toContain("reason: shiftReason, set: n => setDeckKeyShift(deck, n)");
    expect(hook).toContain("const shiftReason = reasons.keylock ?? (owned ? DECK_REASONS.transition : getMixSession().status !== \"idle\" ? MENU_REASONS.mix : null);");
    // A shift left over from the engine is not named on the fallback, where it sounds none.
    expect(hook).toContain("shift: appliedKeyShift(fx, transport?.onEngine ?? false)");
  });

  test("in the deck menu it comes right after «Key lock», only when the deck gives it", () => {
    const track = { id: 1, absolute_path: "/x/a.flac", file_name: "a.flac", extension: ".flac", artist: "A", title: "T", play_count: 0, missing: false, key_text: "8A" } as Track;
    const noop = () => {};
    const ctx = { profile: "dj", deckPlaying: { A: false, B: false }, mixRunning: false, sets: [] as DJSet[], ownSetId: null, setStatus: noop, bpm: noop, addToSet: noop, newSet: noop } as unknown as TrackMenuContext;
    const controls: DeckControls = { looping: false, keylock: false, loopReason: null, keylockReason: null, loop: noop, toggleKeylock: noop };
    const without = labels(deckMenuEntries("A", track, ctx, noop, controls));
    expect(without).not.toContain("Τονικότητα");
    const shown = labels(deckMenuEntries("A", track, ctx, noop, { ...controls, keyShift: shifts() }));
    expect(shown.slice(shown.indexOf("Key lock"), shown.indexOf("Key lock") + 2)).toEqual(["Key lock", "Τονικότητα"]);
  });
});

describe("the facts row's key pill", () => {
  // The offer reads the mix session and the deck's owner, which another file can leave behind: the files run in the file
  // system's order, which differs between machines (2026-12-20: CI failed here, this Mac passed). Start from neither.
  beforeEach(() => {
    if (getMixSession().status !== "idle") { dispatchMix({ type: "stop", reason: "test" }); dispatchMix({ type: "stopped" }); }
    setTransportOwner("A", null);
    setTransportOwner("B", null);
  });
  afterEach(() => { resetMixer(); publishDeckKey("A", null); publishDeckKey("B", null); setTransportOwner("A", null); });
  const grid = buildBeatGrid({ bpm: 150, straight: true, anchor_s: 0, first_downbeat_index: 0, beats: null }, null, null)!;
  const track: Track = { id: 611, absolute_path: "/synthetic/a.wav", file_name: "a.wav", extension: "wav", title: "Συνθετικό", artist: "Δοκιμή", key_text: "8A", missing: false, play_count: 0 };
  const half = (props: Partial<Parameters<typeof DeckFacts>[0]> = {}) => renderToString(
    <DeckFacts deck="A" track={track} time={10} duration={480} tempo={145} pitch="0.0%" grid={grid} loop={{ beats: 4, on: false }} keyFormat="camelot" {...props} />);

  test("with a shift on the engine it shows the key it gives with the mark, and the track's own key in the bubble", () => {
    setDeckKeyShift("A", 1);
    expect(getMixer().fx.A.keylock).toBe(true);
    const html = half({ onEngine: true }).replace(/<!-- -->/g, "");
    expect(html).toMatch(/>3A<span data-key-shift[^>]*>↑1<span class="sr-only"> \(μετατόπιση τονικότητας \+1, αρχικό key 8A\)/);
    expect(html).toContain('data-tip="Μετατόπιση τονικότητας +1: το αρχικό key είναι 8A"');
  });

  test("off the engine (or without key lock) the shift does not sound, so the pill shows the track's own key", () => {
    setDeckKeyShift("A", -1);
    const html = half({ onEngine: false });
    expect(html).not.toContain("data-key-shift");
    expect(html).toMatch(/>8A</);
  });

  test("with no shift the pill is as before: no mark and no offer", () => {
    const html = half({ onEngine: true });
    expect(html).not.toContain("data-key-shift");
    expect(html).not.toContain("data-key-shift-offer");
  });

  test("a paused engine deck whose key clashes with the other deck's offers the shift that mixes; a click is the menu's own action", () => {
    publishDeckKey("B", { key: "3A", shift: 0 });
    const html = half({ onEngine: true }).replace(/<!-- -->/g, "");
    expect(html).toMatch(/<button[^>]*data-key-shift-offer[^>]*>\+1 → 3A<span[^>]*@max-\[760px\]\/facts:hidden[^>]*> ταιριάζει<\/span><\/button>/);
    expect(html).toContain("Μετατόπιση τονικότητας +1 (3A): ταιριάζει με το Deck B (3A). Ανάβει το key lock.");
    expect(read("../src/components/DeckFacts.tsx")).toContain("onClick={e => { if (!e.ctrlKey) setDeckKeyShift(deck, offer.shift); }}");
  });

  test("no offer on a playing deck, off the engine, or when the keys already mix", () => {
    publishDeckKey("B", { key: "3A", shift: 0 });
    expect(half({ onEngine: true, playing: true })).not.toContain("data-key-shift-offer");
    expect(half({ onEngine: false })).not.toContain("data-key-shift-offer");
    publishDeckKey("B", { key: "9A", shift: 0 });
    expect(half({ onEngine: true })).not.toContain("data-key-shift-offer");
  });

  test("the other deck's own shift counts: its sounding key is what this deck must mix with", () => {
    publishDeckKey("B", { key: "8A", shift: 1 }); // sounds 3A
    expect(half({ onEngine: true }).replace(/<!-- -->/g, "")).toMatch(/data-key-shift-offer[^>]*>\+1 → 3A</);
  });

  test("a shifted deck that clashes is offered its own key back", () => {
    setDeckKeyShift("A", 1);
    publishDeckKey("B", { key: "8A", shift: 0 });
    expect(half({ onEngine: true }).replace(/<!-- -->/g, "")).toMatch(/data-key-shift-offer[^>]*>Αρχικό → 8A</);
    expect(suggestionText({ shift: -2, code: "6A" })).toBe("−2 → 6A");
  });

  test("MiniPlayer hands the engine the shift and tells the row whether it is on the engine and playing", () => {
    const player = read("../src/components/MiniPlayer.tsx");
    expect(player).toContain("if (fx.keylock) { (m as StretchDeck).keyShift = fx.keyShift; m.preservesPitch = true; } else { m.preservesPitch = false; (m as StretchDeck).keyShift = fx.keyShift; }");
    expect(player).toContain("onEngine={onEngine} playing={playing}");
  });

  test("the offer names the other deck's key as a code: no «~» of an uncertain key, no tag spelling", () => {
    publishDeckKey("B", { key: "~3A", shift: 0 });
    expect(half({ onEngine: true })).toContain("ταιριάζει με το Deck B (3A).");
    publishDeckKey("B", { key: "F minor", shift: 0 }); // 4A
    expect(half({ onEngine: true })).toContain("ταιριάζει με το Deck B (4A).");
  });

  test("a shift on a track without a wheel key names no original key", () => {
    setDeckKeyShift("A", 1);
    const html = half({ onEngine: true, track: { ...track, key_text: null } }).replace(/<!-- -->/g, "");
    expect(html).toContain('data-tip="Μετατόπιση τονικότητας +1"');
    expect(html).toContain("(μετατόπιση τονικότητας +1)");
    expect(html).not.toContain("αρχικό key");
  });

  test("no offer while a set mix, a preview or a transition holds the deck", () => {
    publishDeckKey("B", { key: "3A", shift: 0 });
    setTransportOwner("A", "mix");
    expect(half({ onEngine: true })).not.toContain("data-key-shift-offer");
  });

  test("the offer is the row's one item that shrinks, so it never pushes the time left out", () => {
    publishDeckKey("B", { key: "3A", shift: 0 });
    const button = /<button[^>]*data-key-shift-offer[^>]*>/.exec(half({ onEngine: true }))![0];
    expect(button).toContain("min-w-0");
    expect(button).toContain("truncate");
    expect(button).toContain("@max-[660px]/facts:hidden");
    expect(button).not.toContain("shrink-0");
  });
});

describe("the published key survives a remount in one commit", () => {
  // React runs an unmounting half's layout cleanup before the mounting half's layout effect, but its passive cleanup after
  // it; a portal slot swap («deckViewPosition») remounts both halves in one commit. So the key is cleared in the layout
  // effect that publishes it, never in a passive cleanup (measured with React 19 on a fake DOM, review pass 2).
  test("the cleanup that clears the key belongs to the layout effect", () => {
    const src = read("../src/components/DeckFacts.tsx");
    expect(src).toMatch(/useLayoutEffect\(\(\) => \{\s*publishDeckKey\(deck, \{ key: base, shift \}\);\s*return \(\) => publishDeckKey\(deck, null\);\s*\}, \[deck, base, shift\]\);/);
    expect(src).not.toMatch(/useEffect\([^;]*publishDeckKey\(deck, null\)/);
  });
});

describe("the centre cell compares the keys as they sound", () => {
  afterEach(() => {
    for (const deck of ["A", "B"] as const) {
      publishDeckKey(deck, null);
      publishDeckTempo(deck, null);
    }
  });
  const centre = () => renderToString(<FactsCentre />).replace(/<!-- -->/g, "");

  test("each deck's published key moved by its own shift", () => {
    publishDeckKey("A", { key: "8A", shift: 0 });
    publishDeckKey("B", { key: "3A", shift: 0 });
    expect(centre()).toMatch(/KEY <span[^>]*>✕<\/span> 8A · 3A/);
    publishDeckKey("A", { key: "8A", shift: 1 }); // sounds 3A
    expect(centre()).toMatch(/KEY <span[^>]*>✓<\/span> 3A · 3A/);
  });

  test("nothing to compare while a deck has published no key", () => {
    publishDeckKey("A", { key: "8A", shift: 1 });
    expect(centre()).not.toContain("KEY");
  });

  test("the tempo stays on the second line when the key is missing, and the key stays on the first without a tempo", () => {
    publishDeckTempo("A", 125);
    publishDeckTempo("B", 237.5);
    expect(centre()).toMatch(/<span class="row-start-2 [^"]*">Δ 112\.5 BPM<\/span>/);
    publishDeckTempo("B", null);
    publishDeckKey("A", { key: "12A", shift: 0 });
    publishDeckKey("B", { key: "10B", shift: 0 });
    const html = centre();
    expect(html).toMatch(/class="row-start-1 [^"]*"[^>]*>KEY <span[^>]*>✕<\/span> 12A · 10B/);
    expect(html).not.toContain("BPM");
  });
});
