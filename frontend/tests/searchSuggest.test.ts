import { expect, test } from "bun:test";
import { tokenRanges, tokenizeQuery } from "../src/lib/queryGrammar";
import {
  applyPick, artistEntries, artistSuggestions, bestMatch, librarySuggestions, looseFold, markRange, quotable,
  suggestKey, trackEntries, wordRun, type ArtistEntry, type Suggestion, type TrackEntry,
} from "../src/lib/searchSuggest";
import type { Track } from "../src/lib/types";

const NFD_MANOS = "Mános";
const artists = (...rows: [string, number][]): ArtistEntry[] => artistEntries(rows.map(([name, track_count]) => ({ name, track_count })));
const track = (id: number, title: string | null, artist: string | null = null) => ({ id, title, artist }) as unknown as Track;
const tracks = (...rows: [number, string, string?][]): readonly TrackEntry[] => trackEntries(rows.map(([id, title, artist]) => track(id, title, artist ?? null)))!;
/** `"energy:8 astr| x"` → the query without the bar and the caret's place. */
const at = (marked: string) => ({ query: marked.replace("|", ""), caret: marked.indexOf("|") });
const names = (rows: Suggestion[]) => rows.map(r => (r.kind === "artist" ? r.name : r.title));

test("looseFold drops case, accents and punctuation and keeps single spaces", () => {
  const vectors: [string, string][] = [
    ["S.U.N. Project", "sun project"], ["X-Dream", "xdream"], ["Ajja & Cosmo", "ajja cosmo"],
    ["1200 Micrograms", "1200 micrograms"], ["Μάνος Χατζιδάκις", "μανοσ χατζιδακισ"], ["Σ' αγαπώ", "σ αγαπω"],
    ["  Vini   Vici ", "vini vici"], ["ﬁre", "fire"], [NFD_MANOS, "manos"],
  ];
  for (const [text, folded] of vectors) expect(looseFold(text)).toBe(folded);
});

test("bestMatch ranks a match at the start, at a word start, then in the middle", () => {
  expect(bestMatch("astrix", "ast")).toEqual({ at: 0, tier: 0 });
  expect(bestMatch("ace ventura", "ven")).toEqual({ at: 4, tier: 1 });
  expect(bestMatch("xdream", "dream")).toEqual({ at: 1, tier: 2 });
  expect(bestMatch("bastral astral", "astral")).toEqual({ at: 8, tier: 1 });
  expect(bestMatch("astrix", "zz")).toBeNull();
});

test("markRange maps the folded match back onto the name as written", () => {
  expect(markRange("S.U.N. Project", "sun")).toEqual([0, 5]);
  expect(markRange("Ajja & Cosmo", "cosmo")).toEqual([7, 12]);
  expect(markRange("Μάνος", "μαν")).toEqual([0, 3]);
  expect(markRange(NFD_MANOS, "man")).toEqual([0, 4]);
  expect(markRange(NFD_MANOS, "ma")).toEqual([0, 3]); // the accent stays with its letter
  expect(markRange("Deep Jungle Walk", "jungle wa")).toEqual([5, 14]);
  expect(markRange("ﬁre", "fi")).toEqual([0, 1]);
  expect(markRange("Astrix", "zz")).toBeNull();
});

test("tokenRanges gives tokenizeQuery's tokens with their place in the query", () => {
  const query = 'energy:7-9 "two words" -artist:"A B" OR x';
  const ranges = tokenRanges(query);
  expect(ranges.map(r => r.token)).toEqual(tokenizeQuery(query));
  expect(ranges.map(r => query.slice(r.start, r.end))).toEqual(["energy:7-9", '"two words"', '-artist:"A B"', "OR", "x"]);
});

test("wordRun: the plain word at the caret and up to three plain words before it", () => {
  const words = (marked: string) => { const { query, caret } = at(marked); return wordRun(query, caret)?.map(w => w.text) ?? null; };
  expect(words("energy:7-9 astr| status:approved")).toEqual(["astr"]);
  expect(words("energy:7-9 astr status:app|roved")).toBeNull();
  for (const typed of ["-retired", "-astr", "energy:", "energy:7", '"deep', "OR"]) expect(words(`${typed}|`)).toBeNull();
  expect(words("astr |")).toBeNull();
  expect(words("energy:8 |astr")).toBeNull();
  expect(words("|astr")).toBeNull();
  expect(words("as|tr")).toEqual(["astr"]);
  expect(words("ace ven|")).toEqual(["ace", "ven"]);
  expect(words("bpm:140 ace ven|")).toEqual(["ace", "ven"]);
  expect(words("a b c d e|")).toEqual(["b", "c", "d", "e"]);
  expect(words("x OR ven|")).toEqual(["ven"]);
  expect(words('"quoted" ven|')).toEqual(["ven"]);
  const { query, caret } = at("energy:7-9 astr| x");
  expect(wordRun(query, caret)).toEqual([{ start: 11, end: 15, text: "astr" }]);
});

test("artists: start of the name, then start of a word, then the middle; more tracks first; then the name", () => {
  const list = artists(["Astrix", 44], ["Astral Projection", 25], ["Bastrix", 3], ["Master Astro", 2]);
  expect(names(artistSuggestions("astr", list))).toEqual(["Astrix", "Astral Projection", "Master Astro", "Bastrix"]);
  expect(names(librarySuggestions("astr", 4, list, null))).toEqual(["Astrix", "Astral Projection", "Master Astro", "Bastrix"]);
  const equal = artists(["Astro B", 5], ["Astro A", 5], ["Ástro 0", 5]);
  expect(names(artistSuggestions("ASTR", equal))).toEqual(["Ástro 0", "Astro A", "Astro B"]);
  expect(artistSuggestions("a", list)).toEqual([]);
  expect(artistSuggestions("  ", list)).toEqual([]);
  expect(artistSuggestions("astr", null)).toEqual([]);
  expect(artistSuggestions(" Astr ", list)[0]).toEqual({ kind: "artist", name: "Astrix", count: 44, needle: "astr", from: 0, to: 6 });
});

test("several typed words complete one name, and each row replaces the longest phrase it matched", () => {
  const list = artists(["Ace Ventura", 30], ["1200 Micrograms", 12], ["Ajja & Cosmo", 4], ["Astrix", 44], ["S.U.N. Project", 9], ["X-Dream", 7], ["Cosmo", 2]);
  const songs = tracks([1, "Dark Astral Journey", "Someone"], [2, "Venture", "Other"]);
  const pick = (marked: string) => { const { query, caret } = at(marked); return librarySuggestions(query, caret, list, songs); };
  expect(pick("ace ven|")[0]).toMatchObject({ name: "Ace Ventura", from: 0, to: 7, needle: "ace ven" });
  expect(pick("bpm:145-150 1200 mic|")[0]).toMatchObject({ name: "1200 Micrograms", from: 12, to: 20 });
  const cosmo = pick("ajja & co|");
  expect(cosmo[0]).toMatchObject({ name: "Ajja & Cosmo", from: 0, to: 9 });
  expect(cosmo[1]).toMatchObject({ name: "Cosmo", from: 7, to: 9 }); // «& co» is never a phrase of its own
  const dark = pick("dark astr|");
  expect(dark).toEqual([
    { kind: "artist", name: "Astrix", count: 44, needle: "astr", from: 5, to: 9 },
    { kind: "track", id: 1, title: "Dark Astral Journey", artist: "Someone", needle: "dark astr", from: 0, to: 9 },
  ]);
  expect(names(pick("ace v|"))).toEqual(["Ace Ventura"]);
  expect(pick("v|")).toEqual([]);
  expect(names(pick("s.u.n|"))).toEqual(["S.U.N. Project"]);
  expect(names(pick("x-d|"))).toEqual(["X-Dream"]);
  expect(pick("energy:8|")).toEqual([]);
  expect(pick("-ace|")).toEqual([]);
  expect(pick("ace &|")).toEqual([]);
});

test("at most twenty-four rows: artists first, five of them at least beside tracks", () => {
  const split = (a: number, t: number) => {
    const list = artists(...Array.from({ length: a }, (_, i): [string, number] => [`Zed Artist ${i}`, 50 - i]));
    const songs = tracks(...Array.from({ length: t }, (_, i): [number, string, string] => [i + 1, `Zed Song ${i}`, "Someone"]));
    const rows = librarySuggestions("zed", 3, list, songs);
    return [rows.filter(r => r.kind === "artist").length, rows.filter(r => r.kind === "track").length];
  };
  expect(split(30, 30)).toEqual([5, 19]);
  expect(split(2, 30)).toEqual([2, 22]);
  expect(split(30, 2)).toEqual([22, 2]);
  expect(split(30, 0)).toEqual([24, 0]);
  expect(split(0, 30)).toEqual([0, 24]);
  expect(split(3, 4)).toEqual([3, 4]);
  const rows = librarySuggestions("zed", 3, artists(["Zed", 1]), tracks([1, "Zed", "X"]));
  expect(rows.map(r => r.kind)).toEqual(["artist", "track"]);
});

test("an artist's tracks follow the titles: offered for the artist's name, never twice, and they share the room", () => {
  const via = (rows: Suggestion[]) => rows.map(r => (r.kind === "artist" ? `A:${r.name}` : `${r.via === "artist" ? "by" : "T"}:${r.title}`));
  // The owner's case: a name that is in no title lists the artist and then that artist's tracks, by title.
  const alps = tracks([3, "Guru Pooja", "AlpsCore"], [1, "Fury", "AlpsCore"], [2, "Other Song", "Someone"]);
  expect(via(librarySuggestions("alpscore", 8, artists(["AlpsCore", 14]), alps))).toEqual(["A:AlpsCore", "by:Fury", "by:Guru Pooja"]);
  // Without the artists' index (it loads on focus) the tracks still come.
  expect(via(librarySuggestions("alps", 4, null, alps))).toEqual(["by:Fury", "by:Guru Pooja"]);
  // A title match stays a title match, even when its artist matches too; the artists come in name order.
  const mixed = tracks([1, "Technical Glitch", "Technical Hitch"], [2, "Bouncer", "Technical Hitch"], [3, "Teardrop", "Aurora"],
    [4, "Alpha", "Tengri"], [5, "Zeta", "Someone"]);
  expect(via(librarySuggestions("te", 2, artists(["Technical Hitch", 33], ["Tengri", 8]), mixed)))
    .toEqual(["A:Technical Hitch", "A:Tengri", "T:Teardrop", "T:Technical Glitch", "by:Bouncer", "by:Alpha"]);
  const picked = librarySuggestions("alps", 4, null, alps)[0];
  expect(picked.kind === "track" && picked.via).toBe("artist");
  expect(applyPick("alps", picked).query).toBe('artist:"AlpsCore" "Fury"');
  // Room: with more of both than fit, each kind of track gets half of what the artists leave.
  const many = tracks(
    ...Array.from({ length: 30 }, (_, i): [number, string, string] => [i + 1, `Zed Song ${i}`, "Someone"]),
    ...Array.from({ length: 30 }, (_, i): [number, string, string] => [i + 101, `Other ${i}`, "Zed Maker"]));
  const rows = librarySuggestions("zed", 3, artists(["Zed Maker", 30]), many);
  expect([rows.filter(r => r.kind === "artist").length, rows.filter(r => r.kind === "track" && !r.via).length,
    rows.filter(r => r.kind === "track" && r.via === "artist").length]).toEqual([1, 12, 11]);
});

test("trackEntries: one entry per shown title and artist, unusable titles left out, built once per rows array", () => {
  const rows = [track(9, "Jungle Walk", "Astrix"), track(4, " jungle walk ", "ASTRIX"), track(5, "Jungle Walk", "Other"),
    track(6, null, "Astrix"), track(7, "   ", "Astrix"), track(8, '"..."', "Astrix"), track(10, "Nightfall")];
  const entries = trackEntries(rows)!;
  expect(entries.map(e => [e.id, e.title, e.artist])).toEqual([[4, "jungle walk", "ASTRIX"], [5, "Jungle Walk", "Other"], [10, "Nightfall", ""]]);
  expect(trackEntries(rows)).toBe(entries);
  expect(trackEntries(null)).toBeNull();
  expect(artistEntries([{ name: ' "" ', track_count: 3 }, { name: " Vini Vici ", track_count: 2 }])).toEqual([{ name: "Vini Vici", count: 2, loose: "vini vici" }]);
});

test("quotable: what can stand between double quotes", () => {
  expect(quotable("Ajja & Cosmo")).toBe("Ajja & Cosmo");
  expect(quotable('Mr "Black"')).toBe("Black");
  expect(quotable('"""')).toBeNull();
  expect(quotable("-Minus-")).toBe("-Minus-");
  expect(quotable("Title: Part 2")).toBe("Title: Part 2");
  expect(quotable(" Vini Vici ")).toBe("Vini Vici");
  expect(quotable("...")).toBeNull();
});

const artistPick = (marked: string, name: string, words = 1): { query: string; caret: number } => {
  const { query, caret } = at(marked);
  const run = wordRun(query, caret)!;
  return applyPick(query, { kind: "artist", name, count: 1, needle: "", from: run[run.length - words].start, to: run[run.length - 1].end });
};
const trackPick = (marked: string, title: string, artist: string, words = 1) => {
  const { query, caret } = at(marked);
  const run = wordRun(query, caret)!;
  return applyPick(query, { kind: "track", id: 1, title, artist, needle: "", from: run[run.length - words].start, to: run[run.length - 1].end });
};

test("an artist pick replaces the typed words with artist:\"Name\" and leaves the rest as typed", () => {
  expect(artistPick("energy:7-9 astr| status:approved sort:-bpm limit:20", "Astrix"))
    .toEqual({ query: 'energy:7-9 artist:"Astrix" status:approved sort:-bpm limit:20', caret: 26 });
  expect(artistPick("astr| energy:8", "Astrix")).toEqual({ query: 'artist:"Astrix" energy:8', caret: 15 });
  expect(artistPick("bpm:145-150 1200 mic|", "1200 Micrograms", 2).query).toBe('bpm:145-150 artist:"1200 Micrograms"');
  expect(artistPick("ajja & co|", "Ajja & Cosmo", 3).query).toBe('artist:"Ajja & Cosmo"');
  expect(artistPick('artist:"Ace Ventura" s.u.n|', "S.U.N. Project").query).toBe('artist:"S.U.N. Project"');
  expect(artistPick('artist:* role:peak astr|', "Astrix").query).toBe('role:peak artist:"Astrix"');
  expect(artistPick('-artist:"Astrix" ace v|', "Ace Ventura", 2).query).toBe('-artist:"Astrix" artist:"Ace Ventura"');
  expect(artistPick('artist:"Astrix" OR astr|', "Astral Projection").query).toBe('artist:"Astrix" OR artist:"Astral Projection"');
  expect(artistPick("energy:8 OR astr|", "Astrix").query).toBe('energy:8 OR artist:"Astrix"');
  expect(artistPick("bla|", 'Mr "Black"').query).toBe('artist:"Black"');
  expect(artistPick("  energy:8    as|tr   -retired ", "Astrix")).toEqual({ query: 'energy:8 artist:"Astrix" -retired', caret: 24 });
  expect(artistPick("dark astr|", "Astrix")).toEqual({ query: 'dark artist:"Astrix"', caret: 20 });
});

test("a track pick writes the artist and the quoted title", () => {
  expect(trackPick("role:peak deep jung|", "Deep Jungle Walk", "Astrix", 2))
    .toEqual({ query: 'role:peak artist:"Astrix" "Deep Jungle Walk"', caret: 44 });
  expect(trackPick("nightf|", "Nightfall", "").query).toBe('"Nightfall"');
  expect(trackPick('artist:"Ace Ventura" jung|', "Jungle Walk", "Astrix").query).toBe('artist:"Astrix" "Jungle Walk"');
  // Without a shown artist nothing is known about the artist: an artist: already typed stays.
  expect(trackPick('artist:"Ace Ventura" nightf|', "Nightfall", "").query).toBe('artist:"Ace Ventura" "Nightfall"');
  expect(trackPick("shiva|", "Shiva Space Technology: Part (II)", '""').query).toBe('"Shiva Space Technology: Part (II)"');
  expect(trackPick("jung| sort:-bpm", 'Jungle "Walk" Remix', "Astrix")).toEqual({ query: 'artist:"Astrix" "Jungle" sort:-bpm', caret: 24 });
});

test("a track pick writes the artist as the file's row holds it, not as the list shows it", () => {
  const shown = { id: 37, title: "Halo Rise", artist: "Halo, Drift", original_artist: "Halo ◉ Drift" } as unknown as Track;
  const noStored = { id: 38, title: "Inside Title", artist: "From Title", original_artist: null } as unknown as Track;
  const entries = trackEntries([shown, noStored, track(39, "Halo Plain", "Halo")])!;
  expect(entries.map(e => e.stored)).toEqual(["Halo ◉ Drift", "", undefined]);
  const [plain, rise] = librarySuggestions("status:approved halo", 20, null, entries);
  expect(plain).toMatchObject({ title: "Halo Plain", artist: "Halo" });
  expect(rise).toMatchObject({ id: 37, title: "Halo Rise", artist: "Halo, Drift" }); // the row still reads as the list does
  expect(applyPick("status:approved halo", rise).query).toBe('status:approved artist:"Halo ◉ Drift" "Halo Rise"');
  expect(applyPick("status:approved halo", plain).query).toBe('status:approved artist:"Halo" "Halo Plain"');
  // No stored artist (the shown one was read out of the title): artist: could not match it, so only the title is written.
  const [inside] = librarySuggestions("inside", 6, null, entries);
  expect(applyPick("inside", inside).query).toBe('"Inside Title"');
});

test("a shorter phrase of the typed words matches only at the start of a name or of a word", () => {
  const list = artists(["Vapor Trail", 3], ["Ástra Nova", 40], ["Forest Kin (Psytrance)", 30], ["Trail Mix", 1]);
  const songs = tracks([1, "Vapor Trail", "Nova & Pulse"], [2, "Astral Trip", "Other"]);
  const pick = (marked: string) => { const { query, caret } = at(marked); return names(librarySuggestions(query, caret, list, songs)); };
  expect(pick("vapor tr|")).toEqual(["Vapor Trail", "Trail Mix", "Vapor Trail", "Astral Trip"]);
  // One typed word is the whole run: it still matches inside a word.
  expect(pick("tr|")).toEqual(["Trail Mix", "Vapor Trail", "Ástra Nova", "Forest Kin (Psytrance)", "Astral Trip", "Vapor Trail"]);
});

test("a picked name survives the query grammar, and every other token stays", () => {
  const before = 'energy:7-9 -retired "old phrase" xx sort:-bpm';
  for (const name of ["1200 Micrograms", "Ajja & Cosmo", "S.U.N. Project", "-Minus-", "Name: With Colon", "O'Reilly", "Σ' αγαπώ", "(Parentheses) Name", 'Mr "Black"', "OR"]) {
    const from = before.indexOf("xx");
    const next = applyPick(before, { kind: "artist", name, count: 1, needle: "", from, to: from + 2 }).query;
    const tokens = tokenizeQuery(next);
    expect(tokens).toContainEqual({ neg: false, field: "artist", value: quotable(name)!, quoted: true });
    expect(tokens.length).toBe(5);
    for (const kept of ["energy:7-9", "-retired", '"old phrase"', "sort:-bpm"]) expect(next.split(" ").join(" ")).toContain(kept);
    const title = applyPick(before, { kind: "track", id: 1, title: name, artist: "", needle: "", from, to: from + 2 }).query;
    expect(tokenizeQuery(title)).toContainEqual({ neg: false, field: null, value: quotable(name)!, quoted: true });
  }
});

test("suggestKey: the list never takes a key while closed, and Enter without a row stays the field's", () => {
  const key = (name: string, mods: Partial<{ shift: boolean; alt: boolean; ctrl: boolean; meta: boolean; composing: boolean }> = {}) =>
    ({ key: name, shift: false, alt: false, ctrl: false, meta: false, composing: false, ...mods });
  const closed = { open: false, active: -1, count: 0 };
  for (const name of ["ArrowDown", "ArrowUp", "Enter", "Escape", "Tab", "a", "Home"]) {
    expect(suggestKey(closed, key(name))).toEqual({ open: false, active: -1, pick: null, prevent: false, stop: false });
  }
  const open = (active: number) => ({ open: true, active, count: 3 });
  const moved = (active: number) => ({ open: true, active, pick: null, prevent: true, stop: false });
  expect(suggestKey(open(-1), key("ArrowDown"))).toEqual(moved(0));
  expect(suggestKey(open(1), key("ArrowDown"))).toEqual(moved(2));
  expect(suggestKey(open(2), key("ArrowDown"))).toEqual(moved(-1));
  expect(suggestKey(open(-1), key("ArrowUp"))).toEqual(moved(2));
  expect(suggestKey(open(2), key("ArrowUp"))).toEqual(moved(1));
  expect(suggestKey(open(0), key("ArrowUp"))).toEqual(moved(-1));
  expect(suggestKey(open(1), key("Enter"))).toEqual({ open: false, active: -1, pick: 1, prevent: true, stop: false });
  const shut = { open: false, active: -1, pick: null, prevent: false, stop: false };
  expect(suggestKey(open(-1), key("Enter"))).toEqual(shut);
  expect(suggestKey(open(1), key("Enter", { meta: true }))).toEqual(shut);
  expect(suggestKey(open(1), key("Escape"))).toEqual({ open: false, active: -1, pick: null, prevent: true, stop: true });
  for (const name of ["Tab", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"]) expect(suggestKey(open(1), key(name))).toEqual(shut);
  expect(suggestKey(open(1), key("Tab", { shift: true }))).toEqual(shut);
  for (const mods of [{ shift: true }, { alt: true }, { ctrl: true }, { meta: true }]) {
    expect(suggestKey(open(1), key("ArrowDown", mods))).toEqual(shut);
    expect(suggestKey(open(1), key("ArrowUp", mods))).toEqual(shut);
  }
  for (const name of ["a", "Backspace", "Delete", " ", "Shift", "b"]) {
    expect(suggestKey(open(1), key(name, name === "b" ? { meta: true } : {}))).toEqual({ open: true, active: 1, pick: null, prevent: false, stop: false });
  }
  for (const name of ["ArrowDown", "Enter", "Escape", "Tab"]) {
    expect(suggestKey(open(1), key(name, { composing: true }))).toEqual({ open: true, active: 1, pick: null, prevent: false, stop: false });
  }
});

test("cost: 5,000 tracks and 2,000 artists are indexed once and a keystroke stays far under a frame", () => {
  // Deterministic synthetic names (an LCG over a word list with Greek, punctuation and multi-word names).
  const WORDS = ["Astral", "Dark", "Jungle", "Walk", "Deep", "Night", "Fall", "S.U.N.", "X-Dream", "Ajja", "&", "Cosmo", "1200", "Micro",
    "Μάνος", "Νύχτα", "Σ' αγαπώ", "Forest", "Signal", "Vini", "Vici", "Proj-ect", "Ωκεανός", "Echo", "Space", "Tribe", "Ace", "Vent",
    "Moon", "Sun", "Acid", "Fractal", "Portal", "Shiva", "(Remix)", "Part", "II", "Live", "Original", "Mix"];
  let seed = 12345;
  const next = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  const phrase = (min: number, max: number) => Array.from({ length: min + Math.floor(next() * (max - min + 1)) }, () => WORDS[Math.floor(next() * WORDS.length)]).join(" ");
  const names = Array.from({ length: 2000 }, (_, i) => ({ name: `${phrase(1, 3)} ${i}`, track_count: 1 + Math.floor(next() * 40) }));
  const rows = Array.from({ length: 5000 }, (_, i) => track(i + 1, `${phrase(2, 6)} ${i}`, names[Math.floor(next() * names.length)].name));

  const t0 = performance.now();
  const artistList = artistEntries(names);
  const trackList = trackEntries(rows)!;
  const build = performance.now() - t0;
  expect(trackList.length).toBe(5000);
  expect(artistList.length).toBe(2000);

  const needles = ["as", "astr", "da", "dark j", "jungle walk", "s.u.n", "x-d", "μαν", "νυχ", "σ' αγ", "12", "1200 mic", "ace v", "vini vici", "energy:8 de", "role:peak deep night fa"];
  const times: number[] = [];
  let shown = 0;
  for (let round = 0; round < 20; round++) {
    for (const needle of needles) {
      const start = performance.now();
      shown += librarySuggestions(needle, needle.length, artistList, trackList).length;
      times.push(performance.now() - start);
    }
  }
  times.sort((a, b) => a - b);
  const median = times[Math.floor(times.length / 2)];
  const p95 = times[Math.floor(times.length * 0.95)];
  console.log(`search suggestions cost: build ${build.toFixed(1)} ms; per keystroke median ${median.toFixed(2)} ms, p95 ${p95.toFixed(2)} ms, max ${times[times.length - 1].toFixed(2)} ms`);
  expect(shown).toBeGreaterThan(needles.length * 20);
  expect(build).toBeLessThan(100);
  expect(median).toBeLessThan(3);
  expect(p95).toBeLessThan(8);
});
