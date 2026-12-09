import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { crateMenuEntries } from "../src/lib/menus/crateMenu";
import type { MenuEntry } from "../src/lib/menus/entries";
import { selectionMenuEntries, type TrackMenuContext } from "../src/lib/menus/trackMenu";
import { REKORDBOX_ITEM, rekordboxDoneText, savedPadLayouts } from "../src/lib/rekordboxExport";
import type { SavedSearch, Track } from "../src/lib/types";

const items = (entries: MenuEntry[]) => entries.filter(e => e.type === "item") as Extract<MenuEntry, { type: "item" }>[];

describe("«Εξαγωγή για Rekordbox (XML)»", () => {
  test("the saved pad layouts of every bucket go with the request; an unreadable bucket is left out", () => {
    const stored: Record<string, string> = {
      "cm:cue-pads:v1:1": JSON.stringify({ 17: [null, 4, null, null, null, null, null, null], 33: [5, null, null, null, null, null, null, null] }),
      "cm:cue-pads:v1:2": "{not json",
      "cm:cue-pads:v1:3": JSON.stringify([1, 2]),
      "cm:cue-pads:v1:4": JSON.stringify({ 20: "x" }),
    };
    expect(savedPadLayouts({ getItem: key => stored[key] ?? null })).toEqual({
      17: [null, 4, null, null, null, null, null, null], 33: [5, null, null, null, null, null, null, null],
    });
  });

  test("the layouts are read where lib/cuePads.ts writes them", () => {
    const source = readFileSync(new URL("../src/lib/cuePads.ts", import.meta.url), "utf8");
    expect(source).toContain("`cm:cue-pads:v1:${trackId % 16}`");
  });

  test("the toast counts lists and tracks, and says when files were not found", () => {
    expect(rekordboxDoneText({ count: 1, playlists: 1, missing: 0 })).toEqual({ title: "Rekordbox XML: 1 λίστα, 1 κομμάτι", missing: null });
    expect(rekordboxDoneText({ count: 1468, playlists: 10, missing: 2 })).toEqual({
      title: "Rekordbox XML: 10 λίστες, 1.468 κομμάτια",
      missing: "2 αρχεία δεν βρέθηκαν: το Rekordbox θα τα δείξει ως χαμένα.",
    });
    expect(rekordboxDoneText({ count: 3, playlists: 1, missing: 1 }).missing).toBe("1 αρχείο δεν βρέθηκε: το Rekordbox θα το δείξει ως χαμένο.");
  });

  test("a crate's menu offers it only where a place passes it", () => {
    const crate = { id: 4, name: "Night", query: "energy:7-9", pinned: false } as SavedSearch;
    const base = { mainCrateId: null, open: () => {}, pin: () => {}, toggleMain: () => {}, remove: () => {} };
    expect(items(crateMenuEntries(crate, base)).map(e => e.label)).not.toContain(REKORDBOX_ITEM);
    const got: SavedSearch[] = [];
    const entry = items(crateMenuEntries(crate, { ...base, exportRekordbox: c => got.push(c) })).find(e => e.label === REKORDBOX_ITEM)!;
    entry.onSelect();
    expect(got).toEqual([crate]);
  });

  test("a selection's menu hands over its tracks in table order", () => {
    const track = (id: number) => ({ id, file_name: `t${id}.mp3`, absolute_path: `/fixture/t${id}.mp3`, extension: ".mp3", play_count: 0, missing: false }) as Track;
    const got: number[][] = [];
    const context: TrackMenuContext = {
      profile: "dj", deckPlaying: { A: false, B: false }, mixRunning: false, sets: [], ownSetId: null,
      addToSet: () => {}, newSet: () => {}, copy: () => {}, exportRekordbox: tracks => got.push(tracks.map(t => t.id)),
    };
    items(selectionMenuEntries([track(3), track(1)], context)).find(e => e.label === REKORDBOX_ITEM)!.onSelect();
    expect(got).toEqual([[3, 1]]);
  });
});
