// The track cue store outside React (lib/trackCues.ts trackCueAccess): what the batch keep of «Γρήγορη προετοιμασία»
// reads and writes through, so a deck holding the track follows.
import { afterEach, describe, expect, test } from "bun:test";
import { api } from "../src/lib/api";
import { cachedTrackCues, forgetTrackCues, trackCueAccess } from "../src/lib/trackCues";
import type { TrackCue, TrackCueCreate } from "../src/lib/types";

const IDS = [880001, 880002, 880003];
const original = { getTrackCues: api.getTrackCues, createTrackCue: api.createTrackCue, deleteTrackCue: api.deleteTrackCue };
afterEach(() => {
  Object.assign(api, original);
  forgetTrackCues(IDS);
});
const cue = (trackId: number, id: number, ms: number): TrackCue =>
  ({ id, track_id: trackId, position_ms: ms, kind: "cue", label: null, created_at: "", updated_at: "" });

describe("the cue store outside React", () => {
  test("a failed read rejects and leaves nothing cached", async () => {
    let reads = 0;
    api.getTrackCues = async () => { reads += 1; throw new Error("offline"); };
    await expect(trackCueAccess(IDS[0]).load()).rejects.toThrow();
    expect(cachedTrackCues(IDS[0])).toBeNull();
    expect(reads).toBe(1);
  });
  test("two loads at once make one request, and a later one makes none", async () => {
    let reads = 0;
    api.getTrackCues = async id => { reads += 1; await new Promise(r => setTimeout(r, 5)); return [cue(id, 1, 1000)]; };
    const [a, b] = await Promise.all([trackCueAccess(IDS[1]).load(), trackCueAccess(IDS[1]).load()]);
    expect(a.map(c => c.id)).toEqual([1]);
    expect(b.map(c => c.id)).toEqual([1]);
    expect(reads).toBe(1);
    await trackCueAccess(IDS[1]).load();
    expect(reads).toBe(1);
  });
  test("a create and a delete through the accessor show in the store", async () => {
    let next = 50;
    api.getTrackCues = async () => [];
    api.createTrackCue = async (trackId: number, input: TrackCueCreate) => ({ ...cue(trackId, next++, input.position_ms), label: input.label ?? null });
    api.deleteTrackCue = async () => {};
    const access = trackCueAccess(IDS[2]);
    await access.load();
    const made = await access.createCue({ position_ms: 2000, kind: "cue", label: "Break" });
    expect(cachedTrackCues(IDS[2])?.map(c => [c.id, c.label])).toEqual([[made.id, "Break"]]);
    await access.deleteCue(made.id);
    expect(cachedTrackCues(IDS[2])).toEqual([]);
  });
});
