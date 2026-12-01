import { describe, expect, test } from "bun:test";
import { columnOffered, hasSoundCloudNumbers, isSoundCloudColumn } from "../src/lib/soundcloudSeen";
import { LIBRARY_COLUMNS } from "../src/lib/tablePreferences";
import type { Track } from "../src/lib/types";

const track = (extra: object = {}) => ({ id: 1, absolute_path: "/m/a.mp3", file_name: "a.mp3", ...extra }) as unknown as Track;

describe("SoundCloud columns are offered only to a library that has SoundCloud numbers", () => {
  test("the two SoundCloud columns exist under the ids the rule names", () => {
    expect(LIBRARY_COLUMNS.filter(column => isSoundCloudColumn(column.id)).map(column => column.id)).toEqual(["soundcloud-plays", "soundcloud-likes"]);
  });
  test("without the flag only those two are held back", () => {
    expect(LIBRARY_COLUMNS.filter(column => !columnOffered(column.id, false)).map(column => column.id)).toEqual(["soundcloud-plays", "soundcloud-likes"]);
    expect(LIBRARY_COLUMNS.every(column => columnOffered(column.id, true))).toBe(true);
  });
  test("a list counts once one track carries a play or like count, 0 included", () => {
    expect(hasSoundCloudNumbers([])).toBe(false);
    expect(hasSoundCloudNumbers([track(), track({ soundcloud_playback_count: null, soundcloud_likes_count: null })])).toBe(false);
    expect(hasSoundCloudNumbers([track(), track({ soundcloud_playback_count: 0 })])).toBe(true);
    expect(hasSoundCloudNumbers([track({ soundcloud_likes_count: 45 })])).toBe(true);
  });
});
