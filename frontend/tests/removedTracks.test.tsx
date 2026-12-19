import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { artworkAsk, artworkSrc } from "../src/components/ui/Artwork";
import { api } from "../src/lib/api";
import { clearBeatGridCache, readBeatGrid } from "../src/lib/beatGrid";
import { MIX_MESSAGES, dispatchMix, getMixSession, startMixSession, stopMixSession } from "../src/lib/mix/mixSession";
import { dropFromListMix } from "../src/lib/mix/mixStart";
import { followRemovalInMix, forgetRemovedTracks } from "../src/lib/removedTracks";
import { getPref, resetPrefs, setPref, setPrefWriter } from "../src/lib/prefs";
import { clearStructureCache, peekTrackStructure } from "../src/lib/trackStructureStore";
import type { TrackStructure } from "../src/lib/trackStructure";
import type { SetTransition } from "../src/lib/transitions/types";
import type { SetTrackRow, Track } from "../src/lib/types";

const source = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
const track = (id: number): Track => ({ id, title: `T${id}`, file_name: `t${id}.mp3` }) as Track;
const blend = (from: number, to: number): SetTransition => ({
  id: null, set_id: 7, from_track_id: from, to_track_id: to, persisted: false, resolved_preset: "blend", reasons: [], updated_at: null,
  preset: "auto", bars: 8, volume_curve: "overlap", eq_curve: "three_band", filter_curve: "none", loop_beats: null,
  out_anchor_s: null, in_anchor_s: null, tempo_match: true,
});
const restore = { keylock: { A: false, B: false }, range: { A: 0.08, B: 0.16 } };
const rows = (ids: number[]) => ids.map((id, i) => ({ position: i + 1, track: track(id) }) as unknown as SetTrackRow);
const settle = () => new Promise(resolve => setTimeout(resolve, 20));
const queue = () => getMixSession().queue.map(q => q.trackId);

function startMix() {
  startMixSession({
    mode: "set", setId: 7, setTitle: "Βράδυ", tracks: [1, 2, 3, 4].map(track), transitions: [blend(1, 2), blend(2, 3), blend(3, 4)],
    startIndex: 0, restore,
  });
}

describe("a running set mix follows a removal made on any page", () => {
  afterEach(() => { stopMixSession("test"); dispatchMix({ type: "stopped" }); });

  test("the mix's set lost a row ahead: its queue is rebuilt from the set as it is now", async () => {
    startMix();
    expect(queue()).toEqual([1, 2, 3, 4]);
    const asked: number[] = [];
    await followRemovalInMix([3, 7], {
      getSet: async id => { asked.push(id); return { set: { id } as never, tracks: rows([1, 2, 4]) }; },
      getSetTransitions: async () => [blend(1, 2), blend(2, 4)],
    });
    expect(asked).toEqual([7]);
    expect(queue()).toEqual([1, 2, 4]);
    expect(getMixSession().status).not.toBe("idle");
  });

  test("another set's rows, or no mix, read nothing", async () => {
    let reads = 0;
    const read = { getSet: async () => { reads += 1; return { set: {} as never, tracks: [] }; }, getSetTransitions: async () => { reads += 1; return []; } };
    await followRemovalInMix([7], read);                 // no mix runs
    startMix();
    await followRemovalInMix([9], read);                 // the mix's set lost nothing
    await followRemovalInMix([], read);
    expect(reads).toBe(0);
    expect(queue()).toEqual([1, 2, 3, 4]);
  });

  test("a failed read leaves the mix as it is", async () => {
    startMix();
    await followRemovalInMix([7], { getSet: async () => { throw new Error("offline"); }, getSetTransitions: async () => [] });
    expect(queue()).toEqual([1, 2, 3, 4]);
  });

  test("the removal flow calls it with the sets that lost rows, whatever page is open", () => {
    const hook = source("lib/useLibraryRemoval.tsx");
    expect(hook).toContain("void followRemovalInMix(done.set_ids);");
    expect(hook).toContain("forgetRemovedTracks(done.track_ids);");
  });
});

describe("a removed track's id can be given to another file", () => {
  const original = api.getTrackStructure;
  afterEach(() => { api.getTrackStructure = original; clearStructureCache(); });

  test("what the app kept under the id is asked for again", async () => {
    const structure = (bpm: number) => ({ bpm, quality: 0.9, sections: [], anchors: [], phrases: [] }) as unknown as TrackStructure;
    api.getTrackStructure = async () => structure(140);
    peekTrackStructure(5);
    peekTrackStructure(6);
    await settle();
    api.getTrackStructure = async () => structure(170);    // another file now holds the ids
    expect(peekTrackStructure(5)?.bpm).toBe(140);
    forgetRemovedTracks([5]);
    expect(peekTrackStructure(5)).toBeUndefined();          // asked again
    await settle();
    expect(peekTrackStructure(5)?.bpm).toBe(170);
    expect(peekTrackStructure(6)?.bpm).toBe(140);           // a track that stayed keeps what is known
  });

  test("removal forgets both saved and pending beat grids, and leaves other ids alone", async () => {
    const originalGrid = api.getBeatGrid;
    clearBeatGridCache();
    try {
      const grid = { bpm: 160, straight: true, anchor_s: 0, first_downbeat_index: 0, beats: null };
      api.getBeatGrid = async () => grid;
      await Promise.all([readBeatGrid(5), readBeatGrid(6)]);
      const pending = readBeatGrid(7);
      forgetRemovedTracks([5, 7]);
      api.getBeatGrid = async () => ({ ...grid, bpm: 175 });
      expect(await pending).toBeUndefined();
      expect((await readBeatGrid(5))?.bpm).toBe(175);
      expect((await readBeatGrid(6))?.bpm).toBe(160);
      expect((await readBeatGrid(7))?.bpm).toBe(175);
    } finally {
      api.getBeatGrid = originalGrid;
      clearBeatGridCache();
    }
  });

  test("every store kept per track id for the app's lifetime forgets the removed ids", () => {
    const module = source("lib/removedTracks.ts");
    for (const forget of ["forgetTrackCues", "forgetDownbeats", "forgetBeatGrids", "forgetStructures", "forgetGridMeasured", "forgetArtwork"]) {
      expect(module).toContain(`${forget}(trackIds);`);
    }
    expect(module).toContain("forgetCueBatchTracks(trackIds);");
    expect(source("lib/trackCues.ts")).toContain("for (const id of trackIds) stores.delete(id);");
    expect(source("lib/trackDownbeat.ts")).toContain("for (const id of trackIds) stores.delete(id);");
    expect(source("lib/useMeasuredFacts.ts")).toContain("for (const id of trackIds) measuredCache.delete(id);");
  });

  test("a removed id loses its intro choice; unrelated removals write no preference", () => {
    resetPrefs();
    setPref("transitionIntroLeads", [[5, 16], [6, 32]]);
    const writes: unknown[] = [];
    setPrefWriter((key, value) => { if (key === "transitionIntroLeads") writes.push(value); });
    try {
      const before = getPref("transitionIntroLeads");
      forgetRemovedTracks([7]);
      expect(getPref("transitionIntroLeads")).toBe(before);
      expect(writes).toEqual([]);
      forgetRemovedTracks([5]);
      expect(getPref("transitionIntroLeads")).toEqual([[6, 32]]);
      expect(writes).toEqual([[[6, 32]]]);
      forgetRemovedTracks([5]);
      expect(writes).toHaveLength(1);
    } finally { setPrefWriter(null); resetPrefs(); }
  });

  test("the cover's address names the file, so a week-long immutable cache never shows another file's cover", () => {
    expect(artworkSrc(4801, 1764500000.5)).toBe("/api/tracks/4801/artwork?v=1764500000.5");
    expect(artworkSrc(4801, 1764600000)).not.toBe(artworkSrc(4801, 1764500000.5));
    expect(artworkSrc(4801)).toBe("/api/tracks/4801/artwork");          // a payload without the file's time: as before
    expect(artworkSrc(4801, null)).toBe("/api/tracks/4801/artwork");
    // A cover is asked for at about the size it is drawn at (twice the CSS pixels, for a 2x screen): a list cover by default.
    expect(artworkSrc(4801, 1764500000.5, artworkAsk(48))).toBe("/api/tracks/4801/artwork?v=1764500000.5&size=96");
    expect(artworkSrc(4801, null, artworkAsk(150))).toBe("/api/tracks/4801/artwork?size=300");
    // Every cover drawn for a track row passes the row's modified time.
    for (const [file, uses] of [
      ["components/TrackTable.tsx", 1], ["components/DeckHeader.tsx", 1], ["components/MiniPlayer.tsx", 1], ["components/DeckFacts.tsx", 1],
      ["components/ProfileEditor.tsx", 1], ["components/SetTimeline.tsx", 1], ["pages/TaggingQueue.tsx", 1],
      ["components/transitions/TransitionEditorDialog.tsx", 0],
    ] as const) {
      const text = source(file);
      expect([file, text.split("<Artwork").length - 1]).toEqual([file, uses]);
      expect([file, text.split("modified_time}").length - 1 >= uses]).toEqual([file, true]);
    }
  });
});

describe("a running list mix («Αυτόματη μίξη») follows a removal from the collection", () => {
  afterEach(() => { stopMixSession("test"); dispatchMix({ type: "stopped" }); });
  const startList = (setId: number | null) => startMixSession({
    mode: "set", setId, setTitle: "Επιλογή", tracks: [1, 2, 3, 4].map(track), transitions: [blend(1, 2), blend(2, 3), blend(3, 4)],
    startIndex: 0, restore,
  });

  test("a queued track that left the collection leaves the queue; the mix goes on", () => {
    startList(null);
    forgetRemovedTracks([3]);
    expect(queue()).toEqual([1, 2, 4]);
    expect(getMixSession().status).toBe("loading");
  });

  test("the playing track removed: the mix stops with its reason", () => {
    startList(null);
    forgetRemovedTracks([1]);
    expect(getMixSession().status).toBe("stopping");
    expect(getMixSession().error).toBe(MIX_MESSAGES.trackRemoved);
  });

  test("a saved set's mix is left to its set (followRemovalInMix)", () => {
    startList(7);
    dropFromListMix([3]);
    expect(queue()).toEqual([1, 2, 3, 4]);
  });
});
