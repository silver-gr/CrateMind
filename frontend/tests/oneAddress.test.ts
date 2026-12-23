// «Μία οθόνη»: which list an address of today's design names, and the list's own back and forward (src/one/address.ts, steps.ts).
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { GROUP_KEYS } from "../src/lib/libraryGrouping";
import { setOne } from "../src/lib/onePrefs";
import { resetPrefs } from "../src/lib/prefs";
import { LIBRARY_COLUMNS } from "../src/lib/tablePreferences";
import { readListAddress, writeListAddress, type ListAddress, type ListLink, type OneOrder } from "../src/one/address";
import { changeStep, currentStep, goStep, openStep, resetStepsForTests } from "../src/one/steps";

const PLAIN: ListAddress = { src: "all", q: "", order: null, group: "none" };
const LINK: ListLink = { ...PLAIN, track: null, show: false, openRow: false, openSources: false };
const read = (address: string) => {
  const { pathname, search } = new URL(address, "http://localhost");
  return readListAddress(pathname, search);
};

describe("which list an address names", () => {
  test("the Library's own addresses, and the old ones that led to it", () => {
    expect(read("/")).toEqual(LINK);
    expect(read("/library")).toEqual(LINK);
    expect(read("/library?q=missing")).toEqual({ ...LINK, q: "missing" });
    expect(read("/library?tab=crates")).toEqual({ ...LINK, openSources: true });
    expect(read("/crates")).toEqual({ ...LINK, openSources: true });
    expect(read("/tag")).toEqual({ ...LINK, src: "untagged", openRow: true });
  });

  test("a track to open, and «Εμφάνιση στη συλλογή», which only means something with a track", () => {
    expect(read("/library?track=7")).toEqual({ ...LINK, track: 7 });
    expect(read("/library?track=7&show=1")).toEqual({ ...LINK, track: 7, show: true });
    for (const none of ["0", "-3", "1.5", "x", ""]) expect(read(`/library?track=${none}&show=1`)).toEqual(LINK);
  });

  test("Greek text reads the same however it was written: by hand, by encodeURIComponent, by URLSearchParams", () => {
    const q = 'artist:"Νύχτα & Φως" bpm:140-150';
    expect(readListAddress("/library", `?q=artist:"Νύχτα %26 Φως" bpm:140-150`)?.q).toBe(q);
    expect(read(`/library?q=${encodeURIComponent(q)}`)?.q).toBe(q);
    expect(read(`/library?${new URLSearchParams({ q })}`)?.q).toBe(q);
  });

  test("null for whatever is not a list: routes.ts answers those", () => {
    for (const address of ["/library?tab=sets", "/library?panel=history", "/library?panel=artists", "/library?drawer=status", "/library?view=names&section=look",
      "/library?q=x&view=energy", "/artists", "/dashboard", "/sets", "/sets?id=3", "/playlists", "/history", "/settings", "/collections", "/energy-maps", "/nowhere"]) {
      expect(read(address), address).toBeNull();
    }
  });

  test("junk in one field falls back alone", () => {
    expect(read("/library?q=a&src=set:3&sort=toString&group=nothing")).toEqual({ ...LINK, q: "a", src: "set:3" });
    expect(read("/library?sort=&group=&src=&q=")).toEqual(LINK);
  });
});

describe("the address the list keeps", () => {
  test("empty fields are left out", () => {
    expect(writeListAddress(PLAIN)).toBe("/library");
    expect(writeListAddress({ ...PLAIN, src: "untagged" })).toBe("/library?src=untagged");
    expect(writeListAddress({ src: "crate:4", q: "energy:4", order: { key: "bpm", dir: "desc" }, group: "key" })).toBe("/library?q=energy%3A4&src=crate%3A4&sort=-bpm&group=key");
  });

  test("what is written is read back: every order both ways, every grouping, any source and text", () => {
    // Every column of today's table that sorts, «Μετά το A», and `modified`, an order without a column.
    const keys = [...LIBRARY_COLUMNS.flatMap(column => ("sortKey" in column ? [column.sortKey] : [])), "fit", "modified"] as OneOrder["key"][];
    for (const key of keys) for (const dir of ["asc", "desc"] as const) {
      expect(read(writeListAddress({ ...PLAIN, order: { key, dir } })), key).toEqual({ ...LINK, order: { key, dir } });
    }
    for (const group of GROUP_KEYS) expect(read(writeListAddress({ ...PLAIN, group }))).toEqual({ ...LINK, group });
    const full: ListAddress = { src: "set:12", q: 'tag:"αργό & βαθύ" +1 100%', order: { key: "fit", dir: "desc" }, group: "folder" };
    expect(read(writeListAddress(full))).toEqual({ ...LINK, ...full });
  });

  test("the read-once fields never come back in it", () => {
    const link = read("/library?q=missing&track=7&show=1")!;
    expect(writeListAddress(link)).toBe("/library?q=missing");
    expect(writeListAddress(read("/tag")!)).toBe("/library?src=untagged");
    expect(writeListAddress(read("/crates")!)).toBe("/library");
  });
});

describe("the list's own back and forward", () => {
  beforeEach(() => { resetPrefs(); resetStepsForTests(); });
  afterEach(() => { resetPrefs(); resetStepsForTests(); });

  test("the session starts on the list the last one ended on", () => {
    setOne({ list: { last: "/library?src=untagged" } });
    expect(currentStep()).toBe("/library?src=untagged");
    // Only the start asks: where the list comes to rest later must not move it.
    setOne({ list: { last: "/library?q=x" } });
    expect(currentStep()).toBe("/library?src=untagged");
  });

  test("another list is a step, the same address is none, and either end stays where it is", () => {
    openStep("/library?src=crate:1");
    openStep("/library?src=crate:1");
    openStep("/library?src=set:2");
    goStep(1);
    expect(currentStep()).toBe("/library?src=set:2");
    goStep(-1);
    expect(currentStep()).toBe("/library?src=crate:1");
    goStep(-1);
    expect(currentStep()).toBe("/library");
    goStep(-1);
    expect(currentStep()).toBe("/library");
    goStep(1);
    expect(currentStep()).toBe("/library?src=crate:1");
  });

  test("a new list drops what was ahead; a search in the same list keeps it", () => {
    openStep("/library?src=crate:1");
    openStep("/library?src=set:2");
    goStep(-1);
    changeStep("/library?src=crate:1&q=x");
    goStep(1);
    expect(currentStep()).toBe("/library?src=set:2");
    goStep(-1);
    expect(currentStep()).toBe("/library?src=crate:1&q=x");
    openStep("/library?src=recent");
    goStep(1);
    expect(currentStep()).toBe("/library?src=recent");
  });

  test("a step that only showed a track reads like its neighbour afterwards, so back passes it by", () => {
    openStep("/library?src=set:2");
    openStep("/library?track=7&show=1");
    changeStep("/library");
    openStep("/library?track=8&show=1");
    changeStep("/library");
    goStep(-1);
    expect(currentStep()).toBe("/library?src=set:2");
    goStep(1);
    expect(currentStep()).toBe("/library");
    goStep(1);
    expect(currentStep()).toBe("/library");
  });
});
