import { describe, expect, test } from "bun:test";
import { bpmTargets } from "../src/components/BpmOctaveButtons";
import type { MenuEntry } from "../src/lib/menus/entries";
import { selectionMenuEntries, type TrackMenuContext } from "../src/lib/menus/trackMenu";
import type { Track } from "../src/lib/types";

const track = (id: number, over: Partial<Track> = {}): Track => ({
  id, file_name: `t${id}.mp3`, absolute_path: `/fixture/t${id}.mp3`, extension: ".mp3", artist: "Astrix", title: `T${id}`,
  play_count: 0, missing: false, ...over,
});
const context = (over: Partial<TrackMenuContext> = {}): TrackMenuContext => ({
  profile: "dj", deckPlaying: { A: false, B: false }, mixRunning: false, sets: [], ownSetId: null,
  addToSet: () => {}, newSet: () => {}, copy: () => {}, ...over,
});
const bpmSub = (entries: MenuEntry[]) => entries.find(e => e.type === "sub" && e.label === "BPM") as Extract<MenuEntry, { type: "sub" }> | undefined;
const items = (entries: MenuEntry[]) => entries.filter(e => e.type === "item") as Extract<MenuEntry, { type: "item" }>[];

describe("×½ and ×2 for a whole selection (v1.0 audit, should 32)", () => {
  const picked = [track(1, { bpm: 140 }), track(2, { bpm: 280, bpm_consensus_sources: "manual:x2" }), track(3)];

  test("a place that passes no bulk BPM change offers none", () => {
    expect(bpmSub(selectionMenuEntries(picked, context()))).toBeUndefined();
  });
  test("the selection menu offers both factors, and the reset only when a track was set by hand", () => {
    const calls: [number[], unknown][] = [];
    const ctx = context({ bpmMany: (tracks, action) => calls.push([tracks.map(t => t.id), action]) });
    const sub = bpmSub(selectionMenuEntries(picked, ctx))!;
    expect(items(sub.entries).map(e => e.label)).toEqual(["Μισό BPM (×½)", "Διπλό BPM (×2)", "Επαναφορά αυτόματου BPM"]);
    items(sub.entries).forEach(e => e.onSelect());
    expect(calls).toEqual([[[1, 2, 3], 0.5], [[1, 2, 3], 2], [[1, 2, 3], "reset"]]);
    const plain = bpmSub(selectionMenuEntries([track(1, { bpm: 140 })], ctx))!;
    expect(items(plain.entries).map(e => e.label)).toEqual(["Μισό BPM (×½)", "Διπλό BPM (×2)"]);
  });
  test("a selection without any BPM has both factors off, with the reason", () => {
    const sub = bpmSub(selectionMenuEntries([track(3), track(4)], context({ bpmMany: () => {} })))!;
    expect(items(sub.entries).map(e => [e.disabled, e.reason])).toEqual([[true, "χωρίς BPM"], [true, "χωρίς BPM"]]);
  });
  test("a factor takes the tracks with a BPM, a reset only those set by hand", () => {
    expect(bpmTargets(picked, 0.5).map(t => t.id)).toEqual([1, 2]);
    expect(bpmTargets(picked, 2).map(t => t.id)).toEqual([1, 2]);
    expect(bpmTargets(picked, "reset").map(t => t.id)).toEqual([2]);
  });
});
