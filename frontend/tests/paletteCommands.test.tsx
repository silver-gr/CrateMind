import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { Command } from "cmdk";
import { CommandRow } from "../src/components/PaletteRow";
import {
  PALETTE_COMMANDS, RECENT_MAX, REASONS, commandFromKey, commandKey, deckReason, describeCommand, loadReason,
  matchTracks, needsServerSearch, nextInSet, nextPlan, parseCommands, parseRecent, pushRecent, ratingTarget, shownValues,
  commandAction, namesAPage, completeCommand, paletteEntries, alreadyHolds, addSetReason, artistLibraryHref, matchArtists,
  paletteResultOrder, type PaletteCommand, type PaletteDeck, type PaletteWorld,
} from "../src/lib/paletteCommands";
import { runAddToSet, runCommand, runLoad, runNext, type PaletteIo } from "../src/lib/paletteRun";
import { MIN_NEEDLE, artistEntries, trackEntries } from "../src/lib/searchSuggest";
import { DECK_REASONS, deckControlReasons } from "../src/lib/menus/deckMenu";
import type { Profile, Track } from "../src/lib/types";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

let nextId = 1;
const track = (title: string, artist: string, extra: Partial<Track> = {}): Track => ({
  id: nextId++, title, artist, file_name: `${title}.mp3`, absolute_path: `/music/${title}.mp3`, missing: false,
  energy: null, darkness: null, melody: null, personal_status: "unknown", set_role: null, ...extra,
} as unknown as Track);

const idle = (t: Track | null = null, more: Partial<PaletteDeck> = {}): PaletteDeck =>
  ({ track: t, playing: false, owned: false, onEngine: true, ready: true, ...more });

const world = (more: Partial<PaletteWorld> = {}): PaletteWorld => ({
  profile: "dj", twoDeck: true, mixRunning: false, decks: { A: idle(), B: idle() }, lastPlaying: null, openTrack: null, set: null, ...more,
});

describe("tracks: matched in memory, accent- and case-insensitive", () => {
  const rows = [
    track("Ψυχεδέλεια", "Άστρα"),
    track("Night Rider", "Vapor Trail"),
    track("Riders on the Storm", "Ace Ventura"),
    track("Storm", "Ριζά"),
    track("Αέρας", "Ψηλά Βουνά"),
  ];
  const entries = paletteEntries(rows)!;
  const titles = (text: string) => matchTracks(text, entries).map(entry => entry.title);

  test("Greek without accents, in capitals, finds the accented title and the accented artist", () => {
    expect(titles("ΨΥΧΕΔΕΛΕΙΑ")).toEqual(["Ψυχεδέλεια"]);
    expect(titles("αστρα")).toEqual(["Ψυχεδέλεια"]);
    expect(titles("αερασ")).toEqual(["Αέρας"]); // a final sigma typed as σ
    expect(titles("αέρας")).toEqual(["Αέρας"]);
  });

  test("partial words, in any order, across artist and title", () => {
    expect(titles("ace sto")).toEqual(["Riders on the Storm"]);
    expect(titles("vap ni")).toEqual(["Night Rider"]);
    expect(titles("ψηλ αε")).toEqual(["Αέρας"]);
  });

  test("the start of a title ranks before a word inside one, and a word start before a middle", () => {
    expect(titles("storm")).toEqual(["Storm", "Riders on the Storm"]);
    expect(titles("rider")).toEqual(["Riders on the Storm", "Night Rider"]);
  });

  test("fewer than two letters, or no list in memory, give nothing", () => {
    expect(MIN_NEEDLE).toBe(2);
    expect(titles("s")).toEqual([]);
    expect(matchTracks("storm", null)).toEqual([]);
  });

  test("every copy is offered, a present one before a missing one; a row without a title by its file name", () => {
    const old = track("Twin", "Same", { missing: true });
    const kept = track("Twin", "Same");
    const untitled = track("", "", { file_name: "loose-file.wav" });
    const own = paletteEntries([old, kept, untitled])!;
    expect(matchTracks("twin", own).map(entry => entry.id)).toEqual([kept.id, old.id]);
    expect(matchTracks("loose", own).map(entry => entry.id)).toEqual([untitled.id]);
    // The Library's suggestions keep one per name (the lowest id): the palette must not use them.
    expect(trackEntries([old, kept])!.map(entry => entry.id)).toEqual([old.id]);
  });

  test("the Library's search language goes to the server, as the palette always sent it", () => {
    expect(needsServerSearch("energy:7-9")).toBe(true);
    expect(needsServerSearch('"night rider"')).toBe(true);
    expect(needsServerSearch("storm -retired")).toBe(true);
    expect(needsServerSearch("storm")).toBe(false);
    expect(needsServerSearch("psy-trance")).toBe(false);
  });

  test("cost: 5,000 tracks, one keystroke well under a frame", () => {
    const many = Array.from({ length: 5000 }, (_, i) => track(`Title ${i} Αστέρι ${i % 97}`, `Artist ${i % 400} Ωκεανός`));
    const index = paletteEntries(many)!;
    const times: number[] = [];
    for (const text of ["ar", "art 12", "αστερ", "ωκεαν 3", "title 49"]) {
      const start = performance.now();
      matchTracks(text, index);
      times.push(performance.now() - start);
    }
    times.sort((a, b) => a - b);
    console.log(`palette track match cost on 5,000 tracks: median ${times[2].toFixed(2)} ms, max ${times[4].toFixed(2)} ms`);
    expect(times[2]).toBeLessThan(16);
  });
});

describe("commands: typed in Greek or English, partial words expand", () => {
  const keys = (text: string, profile: "dj" | "therapy" = "dj") => parseCommands(text, profile).map(commandKey);

  test("a band by number or by name, with or without a deck", () => {
    expect(keys("ενέργεια 4")).toEqual(["rate:energy:4:"]);
    expect(keys("Ενέργεια ώθηση")).toEqual(["rate:energy:4:"]);
    expect(keys("ενεργεια 4 b")).toEqual(["rate:energy:4:B"]);
    expect(keys("σκοτάδι 2")).toEqual(["rate:darkness:2:"]);
    expect(keys("σκοτεινότητα βαθύ")).toEqual(["rate:darkness:5:"]);
    expect(keys("μελωδία 1 Α")).toEqual(["rate:melody:1:A"]); // a Greek capital alpha
    expect(keys("energy 5 deck a")).toEqual(["rate:energy:5:A"]);
  });

  test("a partial command lists what it can still become", () => {
    expect(keys("ενέρ")).toEqual([1, 2, 3, 4, 5].map(band => `rate:energy:${band}:`));
    expect(keys("μελ")).toEqual(["rate:melody:1:", "rate:melody:2:", "rate:melody:3:"]);
    expect(keys("sync")).toEqual(["sync:A", "sync:B"]);
    expect(parseCommands("σ", "dj")).toEqual([]); // one letter starts nothing
    expect(parseCommands("κατάσταση", "dj").length).toBeLessThanOrEqual(PALETTE_COMMANDS);
  });

  test("status and role by their Greek names or codes", () => {
    expect(keys("κατάσταση εγκεκριμένο")).toEqual(["status:approved:"]);
    expect(keys("κατασταση εγκ")).toEqual(["status:approved:"]);
    expect(keys("status banger")).toEqual(["status:weapon:"]);
    expect(keys("κατάσταση weapon")).toEqual(["status:weapon:"]);
    expect(keys("ρόλος γέφυρα")).toEqual(["role:bridge:"]);
    expect(keys("ρόλος ανάσα")).toEqual(["role:reset:"]);
  });

  test("deck commands and the next track from the set", () => {
    expect(keys("sync A")).toEqual(["sync:A"]);
    expect(keys("loop b")).toEqual(["loop:B"]);
    expect(keys("eject B")).toEqual(["eject:B"]);
    expect(keys("επόμενο set")).toEqual(["next"]);
    expect(keys("επόμενο από το set")).toEqual(["next"]);
    expect(keys("επόμενο")).toEqual(["next"]);
    expect(keys("next")).toEqual(["next"]);
    expect(keys("sync 4")).toEqual([]); // a deck command takes no number
  });

  test("only a command typed in full takes a plain Enter", () => {
    const full = (text: string) => completeCommand(text, "dj");
    for (const text of ["ενέργεια 4", "energy ωθηση b", "κατάσταση εγκ", "ρόλος γέφυρα", "sync A", "loop b", "eject B", "επόμενο", "next", "επόμενο από το set", "εν 4"]) {
      expect(full(text)).not.toBeNull();
    }
    // A verb alone, a deck command without its letter, a partial word: none (so «ενέργεια» still opens the energy maps).
    for (const text of ["ενέργεια", "energy", "κατάσταση", "status", "ρόλος", "σκοτάδι", "αφαίρεση", "eject", "sync", "loop", "εν", "συ", "με", "επ", "lo", "ne", "ενέργεια A", "κατάσταση α"]) {
      expect(full(text)).toBeNull();
    }
  });

  test("screen names start no command, so navigation stays as it was", () => {
    for (const name of ["Αρχεία", "Sets", "Ρυθμίσεις", "Αρμονία", "Ετικέτες", "Διπλότυπα", "Ιστορικό", "Πίνακας", "Καλλιτέχνες", "Crates"]) {
      expect(parseCommands(name, "dj")).toEqual([]);
    }
  });

  test("therapy has no DJ bands or roles; its statuses stay", () => {
    expect(keys("ενέργεια 4", "therapy")).toEqual([]);
    expect(keys("ρόλος γέφυρα", "therapy")).toEqual([]);
    expect(keys("κατάσταση weapon", "therapy")).toEqual([]);
    expect(keys("κατάσταση approved", "therapy")).toEqual(["status:approved:"]);
  });

  test("status commands offer only current choices and reject saved unknown or retired commands", () => {
    expect(keys("κατάσταση")).toEqual(["status:testing:", "status:approved:", "status:weapon:", "status:avoid:"]);
    expect(keys("κατάσταση", "therapy")).toEqual(["status:testing:", "status:approved:", "status:avoid:"]);
    for (const profile of ["dj", "therapy"] as const) {
      for (const value of ["unknown", "retired", "άγνωστο", "αποσυρμένο", "Αταξινόμητο"]) {
        expect(keys(`κατάσταση ${value}`, profile)).toEqual([]);
      }
      for (const status of ["unknown", "retired"]) for (const deck of ["", "A", "B"]) {
        expect(commandFromKey(`status:${status}:${deck}`, profile)).toBeNull();
      }
    }
  });

  test("a key round-trips; an unknown or other-profile key reads as nothing", () => {
    for (const text of ["ενέργεια 4 b", "κατάσταση banger", "ρόλος γέφυρα", "sync A", "eject B", "loop A", "επόμενο"]) {
      for (const cmd of parseCommands(text, "dj")) expect(commandFromKey(commandKey(cmd), "dj")).toEqual(cmd);
    }
    expect(commandFromKey("rate:energy:9:", "dj")).toBeNull();
    expect(commandFromKey("rate:energy:4:", "therapy")).toBeNull();
    expect(commandFromKey("sync:C", "dj")).toBeNull();
    expect(commandFromKey("delete:everything", "dj")).toBeNull();
  });
});

describe("artists: catalog matches and Library links", () => {
  const entries = artistEntries([
    { name: "Team Gotalien", track_count: 70 },
    { name: "Gotalien", track_count: 58 },
    { name: "Gotalien F", track_count: 6 },
    { name: "Gotalien C", track_count: 9 },
    { name: "Gotalien E", track_count: 7 },
    { name: "Gotalien D", track_count: 8 },
    { name: 'Mr "Black"', track_count: 1 },
    { name: 'Gotalien "!!!!!!!!!!!!!!!!"', track_count: 100 },
  ]);
  test("takes up to five ranked name matches with their profile counts", () => {
    const matches = matchArtists("GÓTAL", entries);
    expect(matches.map(({ name, count }) => [name, count])).toEqual([
      ["Gotalien", 58], ["Gotalien C", 9], ["Gotalien D", 8], ["Gotalien E", 7], ["Gotalien F", 6],
    ]);
    expect(matches[0].needle).toBe("gotal");
  });
  test("one letter and search syntax offer no artists", () => {
    for (const text of ["g", "artist:gotalien", '"gotalien"', "-gotalien"]) {
      expect(matchArtists(text, entries)).toEqual([]);
    }
  });
  test("a quoted name uses its longest quotable part and opens the Library table", () => {
    const [match] = matchArtists("mr", entries);
    expect(match.name).toBe('Mr "Black"');
    const href = artistLibraryHref(match.query, "/library", "?q=old&view=names&section=review&track=12&panel=history");
    const url = new URL(href, "http://localhost");
    expect(url.pathname).toBe("/library");
    expect([...url.searchParams]).toEqual([["q", 'artist:"Black"'], ["panel", "history"]]);
    expect(artistLibraryHref(match.query, "/sets", "?q=old&panel=history")).toBe('/library?q=artist%3A%22Black%22');
  });
});

describe("palette group order and artist highlight", () => {
  const pages = [["Sets", "playlists"], ["Αρχεία", "library"], ["Καθαρισμός ονομάτων", "names"], ["Ρυθμίσεις · Ήχος"]];
  test("a typed page name keeps the pages first (no track called «Sunsets» takes Enter from «sets»)", () => {
    expect(namesAPage("sets", pages)).toBe(true);
    expect(namesAPage("αρχ", pages)).toBe(true);
    expect(namesAPage("ηχ", pages)).toBe(true); // a later word of a name
    expect(namesAPage("ονοματ", pages)).toBe(true);
  });
  test("a loose letter match is not a page name, so the tracks come first", () => {
    expect(namesAPage("αστρα", pages)).toBe(false); // «Καθαρισμός ονομάτων» holds α, σ, τ, ρ, α in order
    expect(namesAPage("storm", pages)).toBe(false);
  });
  test("names arriving after typing take the first highlight from the tracks", () => {
    const text = "gotalien";
    const names = artistEntries([{ name: "Gotalien", track_count: 58 }]);
    const order = (entries: typeof names | null) => paletteResultOrder({
      hasTracks: true, hasArtists: matchArtists(text, entries).length > 0, namesPage: namesAPage(text, pages), complete: false,
    });
    expect(order(null)).toEqual({ pagesFirst: false, commandsFirst: false, firstArtist: null });
    expect(order(names)).toEqual({ pagesFirst: false, commandsFirst: false, firstArtist: "artist-0" });
  });
  test("an artist alone precedes partial commands, while a named page or a complete command keeps precedence", () => {
    const artistOnly = { hasTracks: false, hasArtists: true, namesPage: false, complete: false };
    expect(paletteResultOrder(artistOnly)).toEqual({ pagesFirst: false, commandsFirst: false, firstArtist: "artist-0" });
    expect(paletteResultOrder({ ...artistOnly, namesPage: true })).toEqual({ pagesFirst: true, commandsFirst: false, firstArtist: null });
    expect(paletteResultOrder({ ...artistOnly, complete: true })).toEqual({ pagesFirst: false, commandsFirst: true, firstArtist: null });
    expect(paletteResultOrder({ ...artistOnly, hasArtists: false })).toEqual({ pagesFirst: true, commandsFirst: true, firstArtist: null });
  });
});

describe("the track a rating writes to", () => {
  const a = track("Alpha", "One");
  const b = track("Beta", "Two");
  const open = track("Open", "Three");

  test("the named deck, else the playing one, else the one that started last, else the open track", () => {
    expect(ratingTarget(world({ decks: { A: idle(a), B: idle(b) } }), "B")).toMatchObject({ track: b, deck: "B" });
    expect(ratingTarget(world({ decks: { A: idle(a), B: idle(b, { playing: true }) } }), null)).toMatchObject({ track: b, where: "Deck B (παίζει)" });
    expect(ratingTarget(world({ decks: { A: idle(a, { playing: true }), B: idle(b, { playing: true }) }, lastPlaying: "B" }), null)).toMatchObject({ track: b });
    expect(ratingTarget(world({ decks: { A: idle(a), B: idle(b) }, openTrack: open }), null)).toMatchObject({ track: open, where: "Αρχεία" });
    expect(ratingTarget(world({ decks: { A: idle(a), B: idle() } }), null)).toMatchObject({ track: a });
  });

  test("never a guess: two quiet loaded decks with no history ask for a letter; nothing loaded says so", () => {
    expect(ratingTarget(world({ decks: { A: idle(a), B: idle(b) } }), null)).toEqual({ reason: REASONS.whichDeck });
    expect(ratingTarget(world(), null)).toEqual({ reason: REASONS.noTarget });
    expect(ratingTarget(world(), "A")).toEqual({ reason: "το Deck A είναι άδειο" });
  });

  test("the row says what it will write, before Enter", () => {
    const rated = track("Rated", "Four", { energy: 6 });
    const view = describeCommand({ kind: "rate", scale: "energy", band: 4, deck: null }, world({ decks: { A: idle(rated, { playing: true }), B: idle() } }));
    expect(view).toEqual({ label: "Ενέργεια: ώθηση", detail: "Deck A (παίζει): Four – Rated · ενέργεια ροή → ώθηση", reason: null });
    const same = describeCommand({ kind: "rate", scale: "energy", band: 3, deck: null }, world({ decks: { A: idle(rated), B: idle() } }));
    expect(same.detail).toEndWith("το έχει ήδη");
    expect(alreadyHolds({ kind: "rate", scale: "energy", band: 3, deck: null }, rated, "dj")).toBe(true);
    expect(alreadyHolds({ kind: "rate", scale: "energy", band: 4, deck: null }, rated, "dj")).toBe(false);
  });

  test("shown values go with the write only when the track carries them (so «Αναίρεση» restores what was there)", () => {
    const action = commandAction({ kind: "rate", scale: "darkness", band: 2, deck: null }, "dj")!;
    expect(shownValues(track("x", "y", { darkness: 8 }), action)).toEqual({ darkness: 8 } as Partial<Profile>);
    const bare = { id: 9, title: "set row", file_name: "f" } as unknown as Track;
    expect(shownValues(bare, action)).toBeUndefined();
  });
});

describe("guards: never onto a playing deck, never under a transition or a set mix", () => {
  const a = track("Alpha", "One");
  const b = track("Beta", "Two");

  test("loads", () => {
    expect(loadReason(world({ decks: { A: idle(a, { playing: true }), B: idle() } }), "A", b)).toBe(REASONS.playing);
    expect(loadReason(world({ decks: { A: idle(null, { owned: true }), B: idle() } }), "A", b)).toBe(REASONS.transition);
    expect(loadReason(world({ mixRunning: true }), "B", b)).toBe(REASONS.mix);
    expect(loadReason(world(), "B", { missing: true })).toBe(REASONS.missing);
    expect(loadReason(world(), "B", b)).toBeNull();
  });

  test("sync, loop and eject", () => {
    const both = { A: idle(a, { playing: true }), B: idle(b) };
    expect(deckReason(world({ decks: both }), "sync", "B")).toBeNull();
    expect(deckReason(world({ decks: { A: idle(a), B: idle() } }), "sync", "A")).toBe("το Deck B είναι άδειο");
    expect(deckReason(world({ decks: both, twoDeck: false }), "sync", "B")).toBe(REASONS.twoDeck);
    expect(deckReason(world({ decks: both }), "eject", "A")).toBe(REASONS.playing);
    expect(deckReason(world({ decks: both }), "eject", "B")).toBeNull();
    expect(deckReason(world({ decks: { ...both, B: idle(b, { owned: true }) } }), "loop", "B")).toBe(REASONS.transition);
    expect(deckReason(world({ decks: { ...both, B: idle(b, { onEngine: false }) } }), "loop", "B")).toBe(REASONS.reload);
    expect(deckReason(world({ decks: { ...both, B: idle(b, { ready: false }) } }), "loop", "B")).toBe(REASONS.loading);
    expect(deckReason(world({ decks: both, mixRunning: true }), "eject", "B")).toBe(REASONS.mix);
    expect(deckReason(world(), "loop", "A")).toBe("το Deck A είναι άδειο");
    // Sync needs the engine, as the deck's own button does; turning a lock off always can.
    expect(deckReason(world({ decks: { ...both, B: idle(b, { onEngine: false }) } }), "sync", "B")).toBe(REASONS.reload);
    expect(deckReason(world({ decks: { A: idle(a), B: idle() }, syncLock: "A" }), "sync", "A")).toBeNull();
  });

  test("the deck menu's words and rule (lib/menus/deckMenu.ts)", () => {
    for (const [key, text] of Object.entries(DECK_REASONS)) expect(REASONS[key as keyof typeof DECK_REASONS]).toBe(text);
    const a2 = track("Alpha2", "One");
    for (const onEngine of [true, false]) for (const ready of [true, false]) for (const owned of [true, false]) {
      const w = world({ decks: { A: idle(a2, { onEngine, ready, owned }), B: idle(b) } });
      expect(deckReason(w, "loop", "A")).toBe(deckControlReasons({ onEngine, ready }, owned).loop);
    }
  });

  test("sync says whether it turns the lock on or off", () => {
    const both = { A: idle(a), B: idle(b) };
    expect(describeCommand({ kind: "sync", deck: "A" }, world({ decks: both })).detail).toStartWith("Ταιριάζει το tempo του Deck A");
    expect(describeCommand({ kind: "sync", deck: "A" }, world({ decks: both, syncLock: "A" })).detail).toStartWith("Sync ανενεργό");
  });

  test("a refused command is shown with its reason", () => {
    const view = describeCommand({ kind: "eject", deck: "A" }, world({ decks: { A: idle(a, { playing: true }), B: idle() } }));
    expect(view.reason).toBe(REASONS.playing);
    expect(view.detail).toBe(REASONS.playing);
  });
});

describe("next track from the set", () => {
  const a = track("Alpha", "One");
  test("the decks decide where it goes", () => {
    expect(nextPlan(world())).toEqual({ deck: "A", after: null });
    expect(nextPlan(world({ decks: { A: idle(a, { playing: true }), B: idle() } }))).toEqual({ deck: "B", after: a });
    // One deck shown: the next track goes to the other deck, as the palette's own loads may.
    expect(nextPlan(world({ decks: { A: idle(a, { playing: true }), B: idle() }, twoDeck: false }))).toEqual({ deck: "B", after: a });
    expect(nextPlan(world({ decks: { A: idle(a, { playing: true }), B: idle(null, { owned: true }) } }))).toEqual({ reason: REASONS.transition });
  });
  test("the row names a track it would replace on the other deck", () => {
    const b2 = track("Cued", "Two");
    const set = { id: 1, title: "Friday" };
    const view = describeCommand({ kind: "next" }, world({ decks: { A: idle(a, { playing: true }), B: idle(b2) }, set }));
    expect(view.detail).toEndWith("αντί για «Cued»");
  });
  test("before the active set's title is read, the row names it «το ενεργό set»", () => {
    const view = describeCommand({ kind: "next" }, world({ decks: { A: idle(a, { playing: true }), B: idle() }, set: { id: 1, title: null } }));
    expect(view.detail).toContain("από το ενεργό set");
  });
  test("the row after the track, the first row, the end, a track not in the set", () => {
    expect(nextInSet([5, 6, 7], 6)).toBe(7);
    expect(nextInSet([5, 6, 7], null)).toBe(5);
    expect(nextInSet([5, 6, 7], 7)).toBeNull();
    expect(nextInSet([5, 6, 7], 9)).toBe("absent");
  });
});

describe("running: through the app's own paths, with the guards read again at the press", () => {
  type Call = [string, ...unknown[]];
  const fakeIo = (setTracks: Track[] = [], loadOk = true) => {
    const calls: Call[] = [];
    const io: PaletteIo = {
      load: (deck, t) => { calls.push(["load", deck, t.id]); return loadOk; },
      eject: deck => { calls.push(["eject", deck]); },
      deckCommand: (deck, cmd) => { calls.push(["deck", deck, cmd]); },
      write: async (action, t, values) => { calls.push(["write", t.id, action.patch, values]); return true; },
      readSet: async () => ({ title: "Friday", tracks: setTracks }),
      addSetTrack: async (setId, trackId) => { calls.push(["add", setId, trackId]); },
      toast: { success: m => { calls.push(["ok", m]); }, info: m => { calls.push(["info", m]); }, error: m => { calls.push(["error", m]); } },
    };
    return { io, calls };
  };
  const a = track("Alpha", "One", { energy: 2 });
  const b = track("Beta", "Two");
  const c = track("Gamma", "Three");

  test("a rating goes to writeRating with the shown values (undo), on the playing deck's track", async () => {
    const { io, calls } = fakeIo();
    await runCommand({ kind: "rate", scale: "energy", band: 4, deck: null }, world({ decks: { A: idle(a, { playing: true }), B: idle(b) } }), io);
    expect(calls).toEqual([["write", a.id, { energy: 8 }, { energy: 2 }]]);
  });

  test("sync and loop are the controller's deck commands; eject is the player's", async () => {
    const decks = { A: idle(a, { playing: true }), B: idle(b) };
    const { io, calls } = fakeIo();
    await runCommand({ kind: "sync", deck: "B" }, world({ decks }), io);
    await runCommand({ kind: "loop", deck: "A" }, world({ decks }), io);
    await runCommand({ kind: "eject", deck: "B" }, world({ decks }), io);
    expect(calls).toEqual([["deck", "B", "sync"], ["deck", "A", "loop-toggle"], ["eject", "B"]]);
  });

  test("a refused command writes and dispatches nothing, and says why", async () => {
    const { io, calls } = fakeIo();
    await runCommand({ kind: "eject", deck: "A" }, world({ decks: { A: idle(a, { playing: true }), B: idle() } }), io);
    await runCommand({ kind: "rate", scale: "energy", band: 1, deck: null }, world(), io);
    expect(calls.map(call => call[0])).toEqual(["info", "info"]);
  });

  test("a load never goes onto a playing deck", () => {
    const { io, calls } = fakeIo();
    expect(runLoad("A", b, world({ decks: { A: idle(a, { playing: true }), B: idle() } }), io)).toBe(false);
    expect(calls).toEqual([["info", "Deck A: παίζει — δεν φορτώθηκε"]]);
    const second = fakeIo([], false); // the player's own ifIdle refused it after all
    expect(runLoad("B", b, world(), second.io)).toBe(false);
    expect(second.calls.map(call => call[0])).toEqual(["load", "info"]);
  });

  test("next: the row after the playing track, cued on the other deck", async () => {
    const { io, calls } = fakeIo([a, b, c]);
    const set = { id: 4, title: "Friday" };
    expect(await runNext(world({ decks: { A: idle(b, { playing: true }), B: idle() }, set }), io)).toBe(true);
    expect(calls[0]).toEqual(["load", "B", c.id]);
    const end = fakeIo([a, b, c]);
    expect(await runNext(world({ decks: { A: idle(c, { playing: true }), B: idle() }, set }), end.io)).toBe(false);
    expect(end.calls).toEqual([["info", "Το «Friday» τελειώνει εδώ."]]);
    const none = fakeIo([a]);
    expect(await runNext(world({ mixRunning: true, set }), none.io)).toBe(false);
    expect(none.calls.map(call => call[0])).toEqual(["info"]);
  });

  test("add to set: once, at the end", async () => {
    const set = { id: 4, title: "Friday" };
    const { io, calls } = fakeIo([a]);
    expect(await runAddToSet(b, world({ set }), io)).toBe(true);
    expect(calls[0]).toEqual(["add", 4, b.id]);
    const again = fakeIo([a]);
    expect(await runAddToSet(a, world({ set }), again.io)).toBe(false);
    expect(again.calls.map(call => call[0])).toEqual(["info"]);
    const noSet = fakeIo();
    expect(await runAddToSet(a, world(), noSet.io)).toBe(false);
    expect(addSetReason(world())).toBe(REASONS.noSet);
    // The one active set is written to, also before the palette's read of the list names it.
    const unnamed = { id: 4, title: null };
    expect(addSetReason(world({ set: unnamed }))).toBeNull();
    const unnamedIo = fakeIo([a]);
    expect(await runAddToSet(b, world({ set: unnamed }), unnamedIo.io)).toBe(true);
    expect(unnamedIo.calls[0]).toEqual(["add", 4, b.id]);
  });

  test("a rating the track already holds (same band) writes nothing, as its row said", async () => {
    const { io, calls } = fakeIo();
    await runCommand({ kind: "rate", scale: "energy", band: 1, deck: "A" }, world({ decks: { A: idle(a), B: idle() } }), io);
    expect(calls.map(call => call[0])).toEqual(["info"]);
  });
});

describe("recent commands", () => {
  test("newest first, once each, at most six; a damaged value reads as none", () => {
    let list: string[] = [];
    for (const key of ["a", "b", "c", "a", "d", "e", "f", "g"]) list = pushRecent(list, key);
    expect(list).toEqual(["g", "f", "e", "d", "a", "c"]);
    expect(list.length).toBe(RECENT_MAX);
    expect(parseRecent(JSON.stringify(list))).toEqual(list);
    expect(parseRecent("{not json")).toEqual([]);
    expect(parseRecent(JSON.stringify({ a: 1 }))).toEqual([]);
    expect(parseRecent(null)).toEqual([]);
  });
});

describe("rows and wiring", () => {
  test("the palette's spacing (2026-12-18): 40 px rows that may grow, a 56 px field, 18 px icons, one left edge", () => {
    const classes = read("../src/components/ui/command.tsx").match(/<Command \{\.\.\.commandProps\} className="([^"]+)"/)?.[1].split(/\s+/) ?? [];
    for (const token of ["[&_[cmdk-item]]:min-h-10", "[&_[cmdk-input]]:h-14", "[&_[cmdk-item]_svg]:size-4.5!", "[&_[data-slot=command-input-wrapper]_svg]:w-4.5"]) expect(classes).toContain(token);
    expect(classes.some(token => token.startsWith("[&_[cmdk-item]]:h-"))).toBe(false);
    // The field's 16 px is the group's 8 and the row's 8, with the same 12 px to the text.
    for (const token of ["**:data-[slot=command-input-wrapper]:px-4", "[&_[cmdk-group]]:px-2", "[&_[cmdk-item]]:px-2", "[&_[cmdk-group-heading]]:px-2",
      "**:data-[slot=command-input-wrapper]:gap-3", "[&_[cmdk-item]]:gap-3"]) expect(classes).toContain(token);
    // The palette adds no spacing of its own.
    expect(read("../src/components/CommandPalette.tsx")).not.toContain("cmdk-item");
  });

  test("a command row shows its name and what it will do; a refused one is disabled with its reason", () => {
    const html = renderToString(
      <Command>
        <Command.List>
          <CommandRow value="x" view={{ label: "Sync · Deck B", detail: "Ταιριάζει το tempo", reason: null }} icon={() => null} onSelect={() => {}} />
          <CommandRow value="y" view={{ label: "Αφαίρεση από το Deck A", detail: "παίζει", reason: "παίζει" }} icon={() => null} onSelect={() => {}} />
        </Command.List>
      </Command>,
    );
    expect(html).toContain("Sync · Deck B");
    expect(html).toContain("Ταιριάζει το tempo");
    expect(html).toMatch(/aria-disabled="true"[^>]*>|data-disabled="true"/);
    expect(html).toContain("text-cm-amber");
  });

  test("the palette uses the app's write paths and the Library's list in memory", () => {
    const palette = read("../src/components/CommandPalette.tsx");
    expect(palette).toContain("writeRating(action, track, values, profile)");
    expect(palette).toContain('new CustomEvent<DeckCommand>("cratemind:deck"');
    expect(palette).toContain("load(deck, track, { play: false, ifIdle: true })");
    expect(palette).toContain("blankList()?.rows");
    expect(palette).toContain("paletteEntries(rows)");
    expect(palette).not.toContain("trackEntries(");
    // The blank list is never fetched for the palette.
    expect(palette).not.toMatch(/listTracks\(""/);
    expect(palette).not.toContain("beginBlankFetch");
  });

  test("each opening clears the highlight and loads names; late artists respect manual selection", () => {
    const palette = read("../src/components/CommandPalette.tsx");
    // A highlight left from the last opening would match no row, and Enter would do nothing.
    expect(palette).toContain('setHighlighted(""); }');
    expect(palette).toContain("filter: paletteFilter");
    expect(palette).toMatch(/if \(open\) \{\s*setRecent\(readRecent\(\)\);\s*requestArtistNames\(\);/);
    expect(palette.match(/requestArtistNames\(\)/g)).toHaveLength(1);
    expect(palette).toContain("open && !page ? matchArtists(searchText, artistNames)");
    expect(palette).toContain("if (firstArtist && !moved.current) setHighlighted(firstArtist)");
    // Back from a track's actions gives the typed text back.
    expect(palette).toContain("setSearch(before)");
  });

  test("«Πακέτο για YouTube…» is a «Πλοήγηση» row that opens the window on the newest recording, found by its words", () => {
    const palette = read("../src/components/CommandPalette.tsx");
    expect(palette).toContain('const SET_VIDEO_TITLE = "Πακέτο για YouTube…";');
    expect(palette).toContain('const SET_VIDEO_KEYWORDS = ["youtube", "βίντεο", "εγγραφή", "κεφάλαια", "λίστα με χρόνους", "εξώφυλλο"];');
    expect(palette).toContain("<CommandItem value={SET_VIDEO_TITLE} keywords={SET_VIDEO_KEYWORDS} onSelect={() => { setOpen(false); openSetVideo(); }}>");
    const navigation = palette.slice(palette.indexOf('<CommandGroup heading="Πλοήγηση">'), palette.indexOf('<CommandGroup heading="Συλλογή">'));
    expect(navigation).toContain("openSetVideo()");
    // Its words count as a page's, so «youtube» never goes to a track first.
    expect(palette).toMatch(/const EXTRA_PAGE_NAMES = \[[\s\S]*?\[SET_VIDEO_TITLE, \.\.\.SET_VIDEO_KEYWORDS\],[\s\S]*?\];/);
  });

  test("Enter on a track opens it in the Library, which reads ?track= and drops it", () => {
    const library = read("../src/pages/Library.tsx");
    expect(library).toContain('const trackParam = params.get("track");');
    expect(library).toContain('next.delete("track");');
    expect(library).toContain("setOpenTrack(");
  });

  test("artist selection opens the Library, which updates the list on a new q", () => {
    const palette = read("../src/components/CommandPalette.tsx");
    const library = read("../src/pages/Library.tsx");
    expect(palette).toContain("forceMount onSelect={() => openArtist(query)}");
    expect(palette).toContain("navigate(artistLibraryHref(query, here.pathname, here.search))");
    expect(library).toContain('const appliedQuery = params.get("q") ?? "";');
    expect(library).toContain("setQuery(appliedQuery)");
    expect(library).toContain("load(appliedQuery, cached !== null)");
  });
});
