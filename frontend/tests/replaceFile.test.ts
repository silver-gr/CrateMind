import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import type { MenuEntry } from "../src/lib/menus/entries";
import { selectionMenuEntries, type TrackMenuContext } from "../src/lib/menus/trackMenu";
import {
  REPLACE_ITEM, keptOwnLines, leftOutText, moveRows, offsetText, oldCopyOf, placeText, replaceDirection,
} from "../src/lib/replaceFile";
import type { DuplicateGroup, ReplacePreview, Track } from "../src/lib/types";
import { VIEW_COLUMN, VIEW_HEAD_COLUMN } from "../src/lib/viewColumn";

const moves = (over: Partial<ReplacePreview["moves"]> = {}): ReplacePreview["moves"] => ({
  profile: 0, tags: 0, cues: 0, downbeat: 0, drops: 0, sets: 0, lists: 0, transitions: 0, pair_notes: 0, plays: 0, ...over,
});

describe("what the dialog says moves", () => {
  test("rows in the order of a track's work, zeros left out, single records as «ναι»", () => {
    expect(moveRows({ moves: moves({ profile: 1, cues: 2, plays: 1234, downbeat: 1 }), bpm_by_hand: true, key_by_hand: false, kept_own: [] }))
      .toEqual([["Προφίλ και βαθμολογία", "ναι"], ["Cues", "2"], ["Downbeat με το χέρι", "ναι"], ["Αναπαραγωγές", "1.234"], ["BPM με το χέρι", "ναι"]]);
  });

  test("a record the new file already has is not listed as moving, and has its own line", () => {
    expect(moveRows({ moves: moves({ profile: 1, tags: 3 }), bpm_by_hand: false, key_by_hand: false, kept_own: ["profile"] }))
      .toEqual([["Ετικέτες", "3"]]);
    expect(keptOwnLines(["profile", "downbeat", "something new"])).toHaveLength(2);
  });

  test("nothing to move gives no rows", () => {
    expect(moveRows({ moves: moves(), bpm_by_hand: false, key_by_hand: false, kept_own: [] })).toEqual([]);
  });
});

describe("the offset between the two files", () => {
  test("a place in a track, to a tenth", () => {
    expect([placeText(92.44), placeText(0.04), placeText(-605.96), placeText(59.96)]).toEqual(["1:32.4", "0:00.0", "10:06.0", "1:00.0"]);
  });

  test("later, earlier, the same start, not measured, and nothing timed", () => {
    expect(offsetText({ offset_s: 92.4, timed: 3 })).toContain("Το παλιό αρχείο αρχίζει στο 1:32.4 του νέου");
    expect(offsetText({ offset_s: -5, timed: 3 })).toContain("Το νέο αρχείο αρχίζει στο 0:05.0 του παλιού");
    expect(offsetText({ offset_s: 0.02, timed: 3 })).toContain("αρχίζουν στο ίδιο σημείο");
    expect(offsetText({ offset_s: null, timed: 3 })).toContain("Δεν μετρήθηκε");
    expect(offsetText({ offset_s: 92.4, timed: 0 })).toBe("");
  });

  test("what falls outside the new file", () => {
    expect([leftOutText(0), leftOutText(1), leftOutText(2)]).toEqual([
      "", "1 χρονικό σημείο πέφτει έξω από το νέο αρχείο και δεν μεταφέρεται.",
      "2 χρονικά σημεία πέφτουν έξω από το νέο αρχείο και δεν μεταφέρονται.",
    ]);
  });
});

describe("which copy is the old one", () => {
  const copy = (track_id: number, over: Partial<DuplicateGroup["tracks"][number]> = {}) =>
    ({ track_id, extension: "mp3", absolute_path: `/m/${track_id}.mp3`, ...over });

  test("in a duplicate group: the one other copy that carries the user's work", () => {
    const group = { tracks: [copy(1, { has_taste: true }), copy(2), copy(3)] };
    expect(oldCopyOf(group, 2)?.track_id).toBe(1);
    expect(oldCopyOf(group, 1)).toBeNull();                                   // no other copy has work
    expect(oldCopyOf({ tracks: [copy(1, { has_taste: true }), copy(2, { has_taste: true }), copy(3)] }, 3)).toBeNull();   // two do
    expect(oldCopyOf({ tracks: [copy(1, { has_taste: true }), copy(2, { missing: true })] }, 2)).toBeNull();           // no file to keep
  });

  test("two selected tracks: the one in use, else the shorter, else the first added", () => {
    const t = (id: number, over: Partial<Track> = {}) => ({ id, play_count: 0, duration: 300, ...over });
    expect(replaceDirection(t(1), t(2, { play_count: 4 })).map(x => x.id)).toEqual([2, 1]);
    expect(replaceDirection(t(1, { personal_status: "approved" }), t(2)).map(x => x.id)).toEqual([1, 2]);
    expect(replaceDirection(t(1, { duration: 460 }), t(2, { duration: 150 })).map(x => x.id)).toEqual([2, 1]);
    expect(replaceDirection(t(5), t(3)).map(x => x.id)).toEqual([3, 5]);
  });
});

describe("the selection menu", () => {
  const track = (id: number): Track => ({ id, absolute_path: `/m/${id}.mp3`, file_name: `${id}.mp3`, extension: ".mp3", play_count: 0, missing: false } as Track);
  const context = (over: Partial<TrackMenuContext> = {}): TrackMenuContext => ({
    profile: "dj", deckPlaying: { A: false, B: false }, mixRunning: false, sets: [], ownSetId: null, ownSetTitle: null,
    play() {}, load() {}, addToOwnSet() {}, addToSet() {}, newSet() {}, setStatus() {}, bpm() {}, copy() {}, ...over,
  } as TrackMenuContext);
  const names = (entries: MenuEntry[]) => entries.map(entry => ("label" in entry ? entry.label : ""));

  test("offers the replacement for exactly two tracks, and only where the place passes it", () => {
    const chosen: Track[][] = [];
    const withIt = context({ replaceFile: list => { chosen.push(list); } });
    const two = selectionMenuEntries([track(1), track(2)], withIt);
    expect(names(two)).toContain(REPLACE_ITEM);
    const item = two.find(entry => "label" in entry && entry.label === REPLACE_ITEM);
    if (item?.type === "item") item.onSelect();
    expect(chosen[0].map(t => t.id)).toEqual([1, 2]);
    expect(names(selectionMenuEntries([track(1), track(2), track(3)], withIt))).not.toContain(REPLACE_ITEM);
    expect(names(selectionMenuEntries([track(1), track(2)], context()))).not.toContain(REPLACE_ITEM);
  });
});

describe("whole pixels", () => {
  test("the working body is centred with rounding, and every text line has a whole line height", () => {
    const source = readFileSync(new URL("../src/components/ReplaceFileDialog.tsx", import.meta.url), "utf8");
    expect(source).toContain("top-[round(50%,1px)] translate-y-[round(-50%,1px)]");
    expect(source).toContain("ml-[round(down,calc(50%_-_10px),1px)]");
    expect(source).not.toMatch(/leading-(relaxed|snug|normal|tight)/);
    // One column that may shrink (a long path once made the body 902 px wide in a 576 px frame), a fixed count
    // column, and the text-wide buttons held at a whole width.
    expect(source).toContain('className="grid-cols-[minmax(0,1fr)] sm:max-w-xl"');
    expect(source).toContain("grid-cols-[minmax(0,1fr)_64px]");
    expect(source.match(/holdWholeWidth/g)?.length).toBeGreaterThanOrEqual(5);
  });

  test("the «Διπλότυπα» view is centred with a rounded margin, never by auto margins", () => {
    const source = readFileSync(new URL("../src/pages/Duplicates.tsx", import.meta.url), "utf8");
    expect(source).not.toContain("mx-auto");
    expect(source).toContain("VIEW_COLUMN as COLUMN, VIEW_HEAD_COLUMN as HEAD_COLUMN");
    expect(VIEW_COLUMN).toBe("ml-[max(0px,round(down,calc((100%_-_64rem)/2),1px))] max-w-5xl");
    expect(VIEW_HEAD_COLUMN).toBe("ml-[max(0px,round(down,calc((100%_-_67rem)/2),1px))] w-full max-w-[67rem]");
  });
});
