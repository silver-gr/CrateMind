import { describe, expect, test } from "bun:test";
import { PAIR_GAP_MS, addDeckTrackToActiveSet, previousPlay, ratePreviousTransition, type SetPadIo } from "../src/lib/setPads";
import type { PlayHistoryEntry, Track } from "../src/lib/types";

const NOW = Date.parse("2026-11-29T22:00:00Z");
const MIN = 60_000;
/** A play of `trackId` that started `startAgo` minutes ago and was last heard `endAgo` minutes ago. */
const play = (id: number, trackId: number, startAgo: number, endAgo: number): PlayHistoryEntry => ({
  id, track_id: trackId, set_id: null, deck: "A", context: null, played_seconds: (startAgo - endAgo) * 60,
  played_at: new Date(NOW - startAgo * MIN).toISOString(), ended_at: new Date(NOW - endAgo * MIN).toISOString(),
  track: { id: trackId, title: `Track ${trackId}`, file_name: `${trackId}.mp3` } as Track,
});

describe("the track played before the deck's track", () => {
  test("this load is logged: the play just before its own, even when the other deck's newer play sits on top", () => {
    const plays = [play(3, 30, 2, 0), play(2, 20, 8, 0), play(1, 10, 14, 6)];
    expect(previousPlay(plays, 20, NOW)?.track_id).toBe(10);
    expect(previousPlay(plays, 30, NOW)?.track_id).toBe(20);
  });
  test("this load is not logged yet (under 30 s of sound): the newest play", () => {
    expect(previousPlay([play(2, 20, 8, 0), play(1, 10, 14, 6)], 99, NOW)?.track_id).toBe(20);
  });
  test("an old play of the same track does not count as this load", () => {
    const plays = [play(3, 20, 4, 0), play(2, 99, 24 * 60, 24 * 60 - 5), play(1, 10, 24 * 60 + 6, 24 * 60 + 1)];
    expect(previousPlay(plays, 99, NOW)?.track_id).toBe(20);
  });
  test("nothing before it, the same track before it, or a play too old to be the track mixed out of: none", () => {
    expect(previousPlay([], 20, NOW)).toBeNull();
    expect(previousPlay([play(1, 20, 5, 0)], 20, NOW)).toBeNull();
    expect(previousPlay([play(2, 20, 5, 0), play(1, 20, 12, 6)], 20, NOW)).toBeNull();
    expect(previousPlay([play(1, 10, 120, 114)], 20, NOW)).toBeNull();                       // yesterday's last track, not logged load
    expect(previousPlay([play(2, 20, 5, 0), play(1, 10, 120, 114)], 20, NOW)).toBeNull();   // a new session started with this track
    expect(previousPlay([play(2, 20, 5, 0), play(1, 10, 45, 5 + PAIR_GAP_MS / MIN + 1)], 20, NOW)).toBeNull();
    expect(previousPlay([play(2, 20, 5, 0), play(1, 10, 40, 5 + PAIR_GAP_MS / MIN - 1)], 20, NOW)?.track_id).toBe(10);
  });
});

function fake(over: Partial<SetPadIo> = {}) {
  const log: string[] = [];
  const io: SetPadIo = {
    trackId: () => 20,
    plays: async () => [play(2, 20, 8, 0), play(1, 10, 14, 6)],
    createPairNote: async body => { log.push(`note ${body.from_track_id}->${body.to_track_id} ${body.rating}`); },
    activeSet: () => ({ id: 7, title: "Σάββατο" }),
    setTrackIds: async () => [1, 2, 3],
    addSetTrack: async (setId, trackId) => { log.push(`add ${trackId} to ${setId}`); },
    now: () => NOW,
    toast: { success: m => log.push(`ok: ${m}`), error: m => log.push(`error: ${m}`), info: m => log.push(`info: ${m}`) },
    emit: () => log.push("emit"),
    ...over,
  };
  return { io, log };
}

describe("Shift + pads 1-5: the transition's rating", () => {
  test("writes the pair previous → this track with the rating, says so and tells Set Builder", async () => {
    const { io, log } = fake();
    expect(await ratePreviousTransition("B", 4, io)).toBe(true);
    expect(log).toEqual(["note 10->20 4", "ok: Μετάβαση από «Track 10» στο κομμάτι του Deck B: 4/5", "emit"]);
  });
  test("no previous track, no track on the deck, or a rating outside 1-5: a toast (or nothing) and no write", async () => {
    const none = fake({ plays: async () => [] });
    expect(await ratePreviousTransition("A", 5, none.io)).toBe(false);
    expect(none.log).toHaveLength(1);
    expect(none.log[0]).toStartWith("info: Βαθμολογία μετάβασης: το ιστορικό δεν έχει προηγούμενο κομμάτι");
    const empty = fake({ trackId: () => null });
    expect(await ratePreviousTransition("A", 5, empty.io)).toBe(false);
    expect(empty.log).toEqual(["info: Βαθμολογία μετάβασης: το Deck A δεν έχει κομμάτι."]);
    for (const rating of [0, 6, 2.5]) { const bad = fake(); expect(await ratePreviousTransition("A", rating, bad.io)).toBe(false); expect(bad.log).toEqual([]); }
  });
  test("a deck loaded again while the history was read gets no note; a failed write says so in Greek", async () => {
    let id = 20;
    const moved = fake({ trackId: () => id, plays: async () => { id = 55; return [play(2, 20, 8, 0), play(1, 10, 14, 6)]; } });
    expect(await ratePreviousTransition("A", 3, moved.io)).toBe(false);
    expect(moved.log).toEqual([]);
    const broken = fake({ createPairNote: async () => { throw new Error("HTTP 500 internal"); } });
    expect(await ratePreviousTransition("A", 3, broken.io)).toBe(false);
    expect(broken.log).toEqual(["error: Η βαθμολογία μετάβασης δεν αποθηκεύτηκε."]);
  });
});

describe("Shift + pad 6: the deck's track to the active set", () => {
  test("adds it at the end and says where", async () => {
    const { io, log } = fake();
    expect(await addDeckTrackToActiveSet("A", io)).toBe(true);
    expect(log).toEqual(["add 20 to 7", "ok: Το κομμάτι του Deck A προστέθηκε στο τέλος του «Σάββατο»"]);
  });
  test("no active set, a track already in the set, or no track: a toast and no write", async () => {
    const noSet = fake({ activeSet: () => null });
    expect(await addDeckTrackToActiveSet("A", noSet.io)).toBe(false);
    expect(noSet.log).toEqual(["info: Προσθήκη στο set: δεν υπάρχει set. Φτιάξε ένα με «Νέο set» στα Αρχεία. Δεν γράφτηκε τίποτα."]);
    const there = fake({ setTrackIds: async () => [3, 20] });
    expect(await addDeckTrackToActiveSet("B", there.io)).toBe(false);
    expect(there.log).toEqual(["info: Το κομμάτι του Deck B υπάρχει ήδη στο «Σάββατο». Δεν προστέθηκε ξανά."]);
    const empty = fake({ trackId: () => null });
    expect(await addDeckTrackToActiveSet("A", empty.io)).toBe(false);
    expect(empty.log).toEqual(["info: Προσθήκη στο set: το Deck A δεν έχει κομμάτι."]);
    const gone = fake({ setTrackIds: async () => { throw new Error("404"); } });
    expect(await addDeckTrackToActiveSet("A", gone.io)).toBe(false);
    expect(gone.log).toEqual(["error: Δεν ήταν δυνατή η προσθήκη στο set"]);
    // The live value reads the set list: a promise, which may also reject.
    const fresh = fake({ activeSet: async () => ({ id: 9, title: "Κυριακή" }) });
    expect(await addDeckTrackToActiveSet("A", fresh.io)).toBe(true);
    expect(fresh.log).toEqual(["add 20 to 9", "ok: Το κομμάτι του Deck A προστέθηκε στο τέλος του «Κυριακή»"]);
    const unread = fake({ activeSet: async () => { throw new Error("offline"); } });
    expect(await addDeckTrackToActiveSet("A", unread.io)).toBe(false);
    expect(unread.log).toEqual(["error: Δεν ήταν δυνατή η προσθήκη στο set"]);
  });
});
