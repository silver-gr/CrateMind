import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { MIX_MESSAGES, getMixSession, stopMixSession, dispatchMix, subscribeMix } from "../src/lib/mix/mixSession";
import {
  SECOND_PRESS_MS, afterSetMutation, createSecondPress, setMixState, shouldRequireSecondPress, startListMix, startSetMix, startTransitionPreview,
} from "../src/lib/mix/mixStart";
import type { DeckId, DeckSlots } from "../src/lib/player";
import { PRESETS } from "../src/lib/transitions/presets";
import { pairKey, type SetTransition } from "../src/lib/transitions/types";
import type { Track } from "../src/lib/types";
import { withLiveRows } from "../src/lib/useSetEditor";

const track = (id: number) => ({ id, title: `T${id}`, file_name: `t${id}.wav` }) as Track;
const slotsWith = (a: number | null, b: number | null): DeckSlots => ({
  A: { track: a == null ? null : track(a), token: 1, autoPlay: false },
  B: { track: b == null ? null : track(b), token: 1, autoPlay: false },
});
const playingOnly = (...decks: DeckId[]) => (d: DeckId) => decks.includes(d);
const row: SetTransition = {
  id: null, set_id: 7, from_track_id: 1, to_track_id: 2, persisted: false, preset: "slam", resolved_preset: null, reasons: [],
  updated_at: null, ...PRESETS.slam, out_anchor_s: null, in_anchor_s: null, tempo_match: true,
};

afterEach(() => { stopMixSession("test"); dispatchMix({ type: "stopped" }); });

describe("shouldRequireSecondPress", () => {
  test("only a deck that is playing a track outside the set asks for a second press", () => {
    const set = new Set([1, 2, 3]);
    expect(shouldRequireSecondPress(slotsWith(9, null), playingOnly("A"), set)).toBe(true);
    expect(shouldRequireSecondPress(slotsWith(9, null), playingOnly(), set)).toBe(false);
    expect(shouldRequireSecondPress(slotsWith(3, 9), playingOnly("A"), set)).toBe(false);
    expect(shouldRequireSecondPress(slotsWith(3, 9), playingOnly("A", "B"), set)).toBe(true);
    expect(shouldRequireSecondPress(slotsWith(null, null), playingOnly("A", "B"), set)).toBe(false);
  });

  test("a running set mix asks for a second press too, even when the decks play the set's own tracks", () => {
    const set = new Set([1, 2, 3]);
    expect(shouldRequireSecondPress(slotsWith(1, 2), playingOnly("A"), set, getMixSession())).toBe(false);
    startSetMix({ load: () => true, mixer }, { setId: 7, setTitle: "x", tracks: [track(1), track(2), track(3)], transitions: [] });
    expect(shouldRequireSecondPress(slotsWith(1, 2), playingOnly("A"), set, getMixSession())).toBe(true);
    stopMixSession("user");
    expect(shouldRequireSecondPress(slotsWith(1, 2), playingOnly("A"), set, getMixSession())).toBe(false);
  });

  test("the second press counts only within 5 s of the first, then the gate re-arms", () => {
    const gate = createSecondPress();
    expect(gate.confirm(1000)).toBe(false);
    expect(gate.confirm(1000 + SECOND_PRESS_MS - 1)).toBe(true);
    expect(gate.confirm(9000)).toBe(false);
    expect(gate.confirm(9000 + SECOND_PRESS_MS + 1)).toBe(false);
    gate.reset();
    expect(gate.confirm(20000)).toBe(false);
  });
});

describe("startTransitionPreview", () => {
  test("loads B then A without playing, unlocks the audio inside the gesture and starts a preview session", () => {
    const calls: string[] = [];
    startTransitionPreview({
      load: (deck, t, opts) => { calls.push(`${deck}:${t.id}:${opts?.play}`); return true; },
      unlock: () => { calls.push("unlock"); },
      mixer: () => ({ fx: { A: { keylock: false, range: 0.08 }, B: { keylock: true, range: 0.16 } } }),
    }, { from: track(1), to: track(2), transition: row });
    expect(calls).toEqual(["B:2:false", "A:1:false", "unlock"]);
    const s = getMixSession();
    expect(s).toMatchObject({ mode: "preview", setId: null, status: "loading", currentDeck: "A" });
    expect(s.queue.map(q => q.trackId)).toEqual([1, 2]);
    expect(s.queue[0].transition).toEqual(row);
    expect(s.restore).toEqual({ keylock: { A: false, B: true }, range: { A: 0.08, B: 0.16 } });
  });
});

const mixer = () => ({ fx: { A: { keylock: false, range: 0.08 }, B: { keylock: true, range: 0.16 } } });

describe("startSetMix", () => {
  test("loads B (the second track, paused) then A (the first, playing) inside the gesture and starts a set session", () => {
    const calls: string[] = [];
    startSetMix({ load: (deck, t, opts) => { calls.push(`${deck}:${t.id}:${opts?.play}`); return true; }, mixer },
      { setId: 7, setTitle: "Βραδινό", tracks: [track(1), track(2), track(3)], transitions: [row] });
    expect(calls).toEqual(["B:2:false", "A:1:true"]);
    const s = getMixSession();
    expect(s).toMatchObject({ mode: "set", setId: 7, setTitle: "Βραδινό", status: "loading", currentDeck: "A", index: 0 });
    expect(s.queue.map(q => q.trackId)).toEqual([1, 2, 3]);
    expect(s.queue[0].transition).toEqual(row);
    expect(s.expected.A?.trackId).toBe(1);
    expect(s.expected.B?.trackId).toBe(2);
    expect(s.restore).toEqual({ keylock: { A: false, B: true }, range: { A: 0.08, B: 0.16 } });
  });

  test("«Μίξη set από εδώ»: from a middle row, that row on A and the next on B, and the queue starts there", () => {
    const calls: string[] = [];
    startSetMix({ load: (deck, t, opts) => { calls.push(`${deck}:${t.id}:${opts?.play}`); return true; }, mixer },
      { setId: 7, setTitle: "Βραδινό", tracks: [track(1), track(2), track(3), track(4)], transitions: [row], startIndex: 1 });
    expect(calls).toEqual(["B:3:false", "A:2:true"]);
    const s = getMixSession();
    expect(s).toMatchObject({ mode: "set", setId: 7, status: "loading", currentDeck: "A", index: 0 });
    expect(s.queue.map(q => q.trackId)).toEqual([2, 3, 4]);
    expect(s.expected.A?.trackId).toBe(2);
    expect(s.expected.B?.trackId).toBe(3);
  });

  test("«Μίξη set από εδώ» on the last row starts nothing", () => {
    const calls: string[] = [];
    startSetMix({ load: (deck, t) => { calls.push(`${deck}:${t.id}`); return true; }, mixer },
      { setId: 7, setTitle: "x", tracks: [track(1), track(2), track(3)], transitions: [], startIndex: 2 });
    expect(calls).toEqual([]);
    expect(getMixSession().status).toBe("idle");
  });

  test("fewer than two tracks: nothing is loaded and no session starts", () => {
    const calls: string[] = [];
    startSetMix({ load: (deck, t) => { calls.push(`${deck}:${t.id}`); return true; }, mixer },
      { setId: 7, setTitle: "x", tracks: [track(1)], transitions: [] });
    expect(calls).toEqual([]);
    expect(getMixSession().status).toBe("idle");
  });

  test("an AIFF is a track like any other: it is loaded and queued, and fewer than two tracks start nothing", () => {
    const calls: string[] = [];
    const aiff = { ...track(1), extension: "aiff" } as Track;
    startSetMix({ load: (deck, t, opts) => { calls.push(`${deck}:${t.id}:${opts?.play}`); return true; }, mixer },
      { setId: 7, setTitle: "x", tracks: [aiff, track(2), track(3)], transitions: [] });
    expect(calls).toEqual(["B:2:false", "A:1:true"]);
    expect(getMixSession().queue.map(q => q.trackId)).toEqual([1, 2, 3]);
  });
});

describe("setMixState", () => {
  test("the button follows only a set session for this set", () => {
    expect(setMixState(getMixSession(), 7)).toBe("idle");
    startSetMix({ load: () => true, mixer }, { setId: 7, setTitle: "x", tracks: [track(1), track(2)], transitions: [] });
    expect(setMixState(getMixSession(), 7)).toBe("active");
    expect(setMixState(getMixSession(), 8)).toBe("idle");
    expect(setMixState(getMixSession(), null)).toBe("idle");
    stopMixSession("user");
    expect(setMixState(getMixSession(), 7)).toBe("stopping");
    dispatchMix({ type: "stopped" });
    expect(setMixState(getMixSession(), 7)).toBe("idle");
  });

  test("a transition preview is not a set mix", () => {
    startTransitionPreview({ load: () => true, unlock: () => {}, mixer }, { from: track(1), to: track(2), transition: row });
    expect(setMixState(getMixSession(), 7)).toBe("idle");
  });
});

describe("afterSetMutation (Review Focus 3 at the Set Builder boundary)", () => {
  const start = () => startSetMix({ load: () => true, mixer },
    { setId: 7, setTitle: "x", tracks: [track(1), track(2), track(3)], transitions: [] });
  const countChanges = () => {
    let n = 0;
    const off = subscribeMix(() => { n++; });
    return { get n() { return n; }, off };
  };

  test("a committed reorder reaches the running mix exactly once, with the new order", () => {
    start();
    const c = countChanges();
    afterSetMutation({ ok: true, setId: 7, tracks: [track(1), track(3), track(2)], transitions: [] });
    c.off();
    expect(c.n).toBe(1);
    expect(getMixSession().queue.map(q => q.trackId)).toEqual([1, 3, 2]);
    expect(getMixSession().expected.B?.trackId).toBe(3);
  });

  test("a failed reorder or removal (409, network error) never reaches the mix", () => {
    start();
    const before = getMixSession();
    const c = countChanges();
    afterSetMutation({ ok: false, error: new Error("409 Conflict") });
    afterSetMutation({ ok: false, error: new TypeError("Failed to fetch") });
    c.off();
    expect(c.n).toBe(0);
    expect(getMixSession()).toBe(before);
  });

  test("an edit to another set leaves the mix alone", () => {
    start();
    const before = getMixSession();
    afterSetMutation({ ok: true, setId: 8, tracks: [track(3)], transitions: [] });
    expect(getMixSession()).toBe(before);
  });

  test("removing the playing track stops the mix cleanly", () => {
    start();
    afterSetMutation({ ok: true, setId: 7, tracks: [track(2), track(3)], transitions: [] });
    expect(getMixSession()).toMatchObject({ status: "stopping", error: MIX_MESSAGES.trackRemoved });
  });
});

describe("Set Builder wiring", () => {
  const src = readFileSync(new URL("../src/pages/SetBuilder.tsx", import.meta.url), "utf8");
  // The open set's state and edits live in a hook shared with the Library's set column; `add` stays in the page.
  const hook = readFileSync(new URL("../src/lib/useSetEditor.ts", import.meta.url), "utf8");
  const body = (name: string, from = name === "add" ? src : hook) => {
    const start = from.indexOf(`async function ${name}(`);
    return from.slice(start, from.indexOf("\n  }\n", start));
  };

  test("reorder and removal notify the mix only after the API call succeeded; the failure branch reports ok: false", () => {
    for (const [fn, call] of [["remove", "api.removeSetTrack("], ["commitOrder", "api.reorderSet("]] as const) {
      const b = body(fn);
      const apiAt = b.indexOf(call);
      const notifyAt = b.indexOf("afterSetMutation({ ok: true");
      const catchAt = b.indexOf("} catch (error) {");
      expect(apiAt).toBeGreaterThan(0);
      expect(notifyAt).toBeGreaterThan(apiAt);
      // The success notification sits before the API call's `catch`; the failure one inside it.
      expect(catchAt).toBeGreaterThan(notifyAt);
      expect(b.indexOf("afterSetMutation({ ok: false, error })")).toBeGreaterThan(catchAt);
    }
  });

  test("a committed add and a saved or reset transition also reach a running mix of the set", () => {
    const add = body("add");
    expect(add.indexOf("afterSetMutation({ ok: true")).toBeGreaterThan(add.indexOf("addToSet("));
    const reload = hook.slice(hook.indexOf('window.addEventListener("cratemind:set-transition"') - 600, hook.indexOf('window.addEventListener("cratemind:set-transition"'));
    expect(reload).toContain("afterSetMutation({ ok: true");
  });

  test("a failed transitions fetch never empties the running mix's transitions", () => {
    expect(hook).toContain("api.getSetTransitions(id).catch(() => null)");
    expect(hook).not.toContain("api.getSetTransitions(id).catch(() => [])");
    expect(src).not.toContain("api.getSetTransitions(id).catch(() => [])");
  });

  test("a live save patches only its open set's pair after the reload effect, without notifying the mix again", () => {
    const reloadListener = hook.indexOf('window.addEventListener("cratemind:set-transition"');
    const rowListener = hook.indexOf('window.addEventListener("cratemind:set-transition-row"');
    const effect = hook.lastIndexOf("useEffect(() => {", rowListener);
    expect(effect).toBeGreaterThan(reloadListener);
    const patch = hook.slice(effect, hook.indexOf("}, []);", rowListener));
    expect(patch).toContain("if (detail == null || detail.set_id !== activeSetId.current) return;");
    expect(patch).toContain("liveRows.current.set(key, { row: detail, at: ++rowStamp.current });");
    expect(patch).not.toContain("transitionVersion");
    expect(patch).toContain("const key = pairKey(detail.from_track_id, detail.to_track_id);");
    expect(patch).toContain("setTransitions(current => ({ ...current, [key]: detail }));");
    expect(patch).toContain('window.removeEventListener("cratemind:set-transition-row", patch)');
    expect(patch).not.toMatch(/afterSetMutation|loadSet|api\./);
  });

  test("the editor event drops only an older reload, and every read lays the live rows saved after it over its answer", () => {
    const reload = hook.slice(hook.indexOf("const reload ="), hook.indexOf('window.addEventListener("cratemind:set-transition"'));
    expect(reload).toContain("const request = ++transitionVersion.current;");
    expect(reload.indexOf("const since = rowStamp.current;")).toBeLessThan(reload.indexOf("api.getSetTransitions(id)"));
    const check = reload.indexOf("if (activeSetId.current !== id || request !== transitionVersion.current) return;");
    expect(check).toBeGreaterThan(reload.indexOf("api.getSetTransitions(id).then(fetched =>"));
    const merged = reload.indexOf("const list = withLiveRows(fetched, liveRows.current, since);");
    expect(merged).toBeGreaterThan(check);
    expect(reload.indexOf("setTransitions(transitionsByPair(list))")).toBeGreaterThan(merged);
    expect(reload.indexOf("afterSetMutation({ ok: true")).toBeGreaterThan(merged);
    // A full read never voids a reload or drops its own rows: it takes the stamp before it asks.
    const load = hook.slice(hook.indexOf("const loadSet = useCallback"), hook.indexOf("}, []);", hook.indexOf("const loadSet = useCallback")));
    expect(load).not.toContain("transitionVersion");
    expect(load.indexOf("const since = rowStamp.current;")).toBeLessThan(load.indexOf("api.getSetTransitions(id)"));
    expect(load).toContain("const nextTransitions = fetchedTransitions && withLiveRows(fetchedTransitions, liveRows.current, since);");
    expect(load).toContain("if (nextTransitions) setTransitions(transitionsByPair(nextTransitions));");
    expect(load).toContain("return { tracks: data.tracks.map(row => row.track), transitions: nextTransitions };");
  });

  test("withLiveRows lays a live row over a read sent before it, and never over a newer read", () => {
    const row = (from: number, to: number, out: number | null): SetTransition => ({
      ...PRESETS.fade, id: null, set_id: 7, from_track_id: from, to_track_id: to, preset: "auto", resolved_preset: "fade",
      bars: 8, out_anchor_s: out, in_anchor_s: null, tempo_match: true, persisted: false, updated_at: null, reasons: [],
    });
    const dragged = row(1, 2, 120);
    const live = new Map([[pairKey(1, 2), { row: dragged, at: 3 }]]);
    const fetched = [row(1, 2, 100), row(2, 4, null), row(4, 3, null)];
    // A reorder's read sent at stamp 2 answers after the drag's save (stamp 3): the drag wins, the new pairs keep their rows.
    expect(withLiveRows(fetched, live, 2)).toEqual([dragged, fetched[1], fetched[2]]);
    // A read sent after the save already holds it.
    expect(withLiveRows(fetched, live, 3)).toEqual(fetched);
    expect(withLiveRows([], live, 0)).toEqual([]);
  });

  test("the pill's ▶ asks for a second press while a set mix runs", () => {
    const start = hook.indexOf("function previewTransition(");
    expect(hook.slice(start, hook.indexOf("\n  }\n", start))).toContain("shouldRequireSecondPress(slots, deckIsPlaying, setTrackIds, getMixSession())");
  });

  test("both set pages share the synchronous gesture, stop, and second-press guard", () => {
    const mix = readFileSync(new URL("../src/lib/mix/useSetMixButton.tsx", import.meta.url), "utf8");
    const column = readFileSync(new URL("../src/components/library/SetSplitColumn.tsx", import.meta.url), "utf8");
    expect(src).toContain("useSetMixButton(editor,");
    expect(src).toContain('mix: { running: setMix !== "idle", disabled: mixDisabled, toggle: toggleSetMix }');
    expect(column).toContain("useSetMixButton(editor, title)");
    expect(column).not.toMatch(/\bmix:/);
    expect(mix).toContain("MIX_COPY.playAsMix");
    expect(mix).toContain("MIX_COPY.stopMix");
    expect(mix).toMatch(/\{\.\.\.glyph\.hover\} onClick=\{\(\) => \{\s*toggle\(\);[\s\S]*?requestAnimationFrame\(glyph\.play\);\s*\}\} disabled=\{disabled\}/);
    expect(mix).toContain('<BarIcon ref={glyph.icon} icon={state === "idle" ? Play : X}');
    const toggle = mix.match(/\n  function toggle\(\) \{([\s\S]+?)\n  \}/)?.[1] ?? "";
    expect(toggle).not.toMatch(/\bawait\b/);
    expect(toggle).toContain('if (state === "active") { stopMixSession("user"); return; }');
    expect(toggle).toContain("start(0);");
    // The round button and a set row's «Μίξη set από εδώ» share one synchronous start with the second-press guard.
    const start = mix.match(/\n  function start\(startIndex: number\) \{([\s\S]+?)\n  \}/)?.[1] ?? "";
    expect(start).not.toMatch(/\bawait\b/);
    expect(start).toContain("shouldRequireSecondPress(slots, deckIsPlaying,");
    expect(start.indexOf("startSetMix(")).toBeGreaterThan(start.indexOf("mixPress.current.reset()"));
    expect(start).toContain("startIndex });");
    const startFrom = mix.match(/\n  function startFrom\(i: number\) \{([\s\S]+?)\n  \}/)?.[1] ?? "";
    expect(startFrom).not.toMatch(/\bawait\b/);
    expect(startFrom).toContain("start(i)");
    expect(src).toContain("mixFrom={mixFrom}");
    expect(column).toContain("mixFrom={mixFrom}");
    // The split's play/stop stands at the bottom of SplitMixControls' button column (2026-12-12).
    expect(column).toContain("onActiveSetChange={onActiveSetChange} mixButton={mixButton} />");
    const split = readFileSync(new URL("../src/components/library/SplitMixControls.tsx", import.meta.url), "utf8");
    expect(split).toContain('const MIX_COLUMN = "pointer-events-none absolute right-4 bottom-3 z-30 flex flex-col items-center gap-2";');
    expect(split).toMatch(/<div className=\{MIX_COLUMN\}>\s*\{buttons\}\s*\{mixButton\}\s*<\/div>/);
    expect(column).not.toContain("Εστίαση στο set");
  });

  test("the mix button floats at the timeline's bottom right, above the focus button; there is no footer bar and the set panel no longer holds it", () => {
    const timeline = src.indexOf("{/* timeline */}"), panel = src.indexOf("data-set-controls");
    const floating = src.slice(timeline, src.indexOf("{/* analysis + recommendations"));
    expect(floating.indexOf("{mixButton}")).toBeGreaterThan(-1);
    expect(floating.indexOf("{mixButton}")).toBeLessThan(floating.indexOf("setFocus(!focused)"));
    expect(src.slice(panel)).not.toContain("{mixButton}");
    // «Σήμανση set ως παιγμένο» lives only in the set's menus now (the owner's choice of 2026-11-29).
    expect(src).not.toContain("Σήμανση set ως παιγμένο");
  });
});

describe("startListMix («Αυτόματη μίξη»)", () => {
  const loads = () => {
    const calls: string[] = [];
    const load = (deck: DeckId, t: Track, opts?: { play?: boolean; placed?: string }) => { calls.push(`${deck}:${t.id}:${opts?.play}:${opts?.placed}`); return true; };
    return { calls, load };
  };

  test("loads B then A as a set mix loads them and starts a list session with no set", () => {
    const { calls, load } = loads();
    expect(startListMix({ load, mixer }, { title: "Επιλογή · 3 κομμάτια", tracks: [track(1), track(2), track(3)], transitions: [row], plain: false })).toBe(true);
    expect(calls).toEqual(["B:2:false:deck", "A:1:true:deck"]);
    const s = getMixSession();
    expect(s).toMatchObject({ mode: "set", setId: null, setTitle: "Επιλογή · 3 κομμάτια", plain: false, status: "loading" });
    expect(s.queue[0].transition).toEqual(row);
  });

  test("plain: true leaves every queue transition null though transitions were passed", () => {
    const { load } = loads();
    expect(startListMix({ load, mixer }, { title: "x", tracks: [track(1), track(2), track(3)], transitions: [row], plain: true })).toBe(true);
    const s = getMixSession();
    expect(s.plain).toBe(true);
    expect(s.queue.every(q => q.transition === null)).toBe(true);
  });

  test("one track: false, nothing loaded, nothing started", () => {
    const { calls, load } = loads();
    expect(startListMix({ load, mixer }, { title: "x", tracks: [track(1)], transitions: [], plain: false })).toBe(false);
    expect(calls).toEqual([]);
    expect(getMixSession().status).toBe("idle");
  });
});
