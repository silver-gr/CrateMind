import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { attachBlankListListeners, beginBlankFetch, blankList, clearBlankList, storeBlankList } from "../src/lib/libraryListCache";
import {
  REMOVE_ITEM, TRACKS_REMOVED, BACKUP_LEAD, announceTracksRemoved, backupBundleName, backupLine, lostLines, removalConfirm, removedTitle, returningWarning, shortBackupPath,
  tracksText, type TracksRemovedDetail,
} from "../src/lib/libraryRemoval";
import type { MenuEntry } from "../src/lib/menus/entries";
import { deckMenuEntries } from "../src/lib/menus/deckMenu";
import { selectionMenuEntries, trackMenuEntries, type TrackMenuContext } from "../src/lib/menus/trackMenu";
import type { LibraryRemovalLost, Track } from "../src/lib/types";

const source = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
const track = (id: number, over: Partial<Track> = {}): Track => ({
  id, file_name: `t${id}.mp3`, absolute_path: `/fixture/t${id}.mp3`, extension: ".mp3", artist: "Astrix", title: `T${id}`,
  play_count: 0, missing: false, personal_status: "approved", ...over,
});
const NOTHING: LibraryRemovalLost = {
  rated: 0, tagged: 0, with_cues: 0, with_downbeat: 0, with_grid: 0, in_sets: 0, set_rows: 0, sets: 0, transitions: 0,
  pair_notes: 0, plays: 0, played: 0, name_answers: 0, source_links: 0, drop_answers: 0,
};

describe("the dialog's words", () => {
  test("every scope says that only records go and no file is touched", () => {
    const missing = removalConfirm({ scope: "missing" }, { count: 12, returning: 0, lost: NOTHING });
    expect(missing.title).toBe("Αφαίρεση από τη συλλογή");
    expect(missing.text).toBe("Θα αφαιρεθούν 12 κομμάτια που τα αρχεία τους λείπουν. Φεύγουν μόνο οι εγγραφές τους από το CrateMind: κανένα αρχείο ήχου δεν σβήνεται, δεν μετακινείται και δεν αλλάζει.");
    expect(missing.button).toBe("Αφαίρεση 12 tracks");
    expect(missing.warning).toBeNull();
    expect(missing.note).toContain("αντίγραφο ασφαλείας");
    expect(missing.note).toContain("δεν αφαιρείται τίποτα");
    expect(missing.note).toContain("δεν αναιρείται");

    const folder = removalConfirm({ scope: "folder", root_key: "k", path: "/Users/me/Downloads" }, { count: 214, returning: 0, lost: NOTHING });
    expect(folder.text).toStartWith("Θα αφαιρεθούν 214 κομμάτια του φακέλου «/Users/me/Downloads», που δεν χρησιμοποιείται πια.");
    expect(folder.text).toContain("κανένα αρχείο ήχου δεν σβήνεται");

    const one = removalConfirm({ scope: "tracks", track_ids: [7], name: "Astrix – Deep Jungle Walk" }, { count: 1, returning: 0, lost: NOTHING });
    expect(one.text).toBe("Το «Astrix – Deep Jungle Walk» θα αφαιρεθεί από τη συλλογή. Φεύγει μόνο η εγγραφή του από το CrateMind: το αρχείο ήχου δεν σβήνεται, δεν μετακινείται και δεν αλλάζει.");
    expect(one.button).toBe("Αφαίρεση 1 track");
    expect(removalConfirm({ scope: "tracks", track_ids: [7] }, { count: 1, returning: 0, lost: NOTHING }).text).toStartWith("Το κομμάτι θα αφαιρεθεί");
    expect(removalConfirm({ scope: "tracks", track_ids: [1, 2, 3] }, { count: 3, returning: 0, lost: NOTHING }).text).toStartWith("Θα αφαιρεθούν 3 κομμάτια από τη συλλογή.");
    expect(removalConfirm({ scope: "missing" }, { count: 1, returning: 0, lost: NOTHING }).text).toStartWith("Θα αφαιρεθεί 1 κομμάτι που το αρχείο του λείπει.");
    expect(removalConfirm({ scope: "missing" }, { count: 1234, returning: 0, lost: NOTHING }).button).toBe("Αφαίρεση 1.234 tracks");
  });

  test("what goes with the tracks is named with its real counts, and a zero is left out", () => {
    expect(lostLines(NOTHING)).toEqual([]);
    expect(lostLines({})).toEqual([]);
    expect(lostLines({
      rated: 8, tagged: 5, with_cues: 3, with_downbeat: 1, with_grid: 10, in_sets: 12, set_rows: 14, sets: 3, transitions: 4,
      pair_notes: 2, plays: 7, played: 4, name_answers: 1, source_links: 2, drop_answers: 3,
    })).toEqual([
      "8 έχουν βαθμολογίες, κατάσταση ή σημειώσεις",
      "5 έχουν ετικέτες ή τιμές λεξιλογίων",
      "3 έχουν cues",
      "1 έχει downbeat που όρισες εσύ",
      "10 έχουν beatgrid",
      "12 είναι μέσα σε sets (3 sets): οι 14 θέσεις τους σβήνονται, μαζί με 4 αποθηκευμένες μεταβάσεις",
      "7 αναπαραγωγές σβήνονται από το ιστορικό",
      "2 σημειώσεις μετάβασης σβήνονται",
      "1 απάντησή σου για ονόματα σβήνεται",
      "3 απαντήσεις σου για drops σβήνονται",
      "2 συνδέσεις με SoundCloud σβήνονται",
    ]);
    expect(lostLines({ ...NOTHING, drop_answers: 1 })).toEqual(["1 απάντησή σου για drops σβήνεται"]);
    expect(lostLines({ ...NOTHING, drop_answers: 2 }, 1)).toEqual(["2 απαντήσεις σου για drops σβήνονται"]);
    expect(lostLines({ ...NOTHING, in_sets: 1, set_rows: 1, sets: 1, plays: 1 })).toEqual([
      "1 είναι μέσα σε sets (1 set): η θέση του σβήνεται",
      "1 αναπαραγωγή σβήνεται από το ιστορικό",
    ]);

    const empty = removalConfirm({ scope: "missing" }, { count: 5, returning: 0, lost: NOTHING });
    expect([empty.linesTitle, empty.lines]).toEqual(["Κανένα δεν έχει βαθμολογίες, cues, θέσεις σε sets ή ιστορικό.", []]);
    expect(removalConfirm({ scope: "missing" }, { count: 1, returning: 0, lost: NOTHING }).linesTitle).toBe("Δεν έχει βαθμολογίες, cues, θέσεις σε sets ή ιστορικό.");
    const some = removalConfirm({ scope: "missing" }, { count: 5, returning: 0, lost: { ...NOTHING, rated: 2 } });
    expect([some.linesTitle, some.lines]).toEqual(["Τι φεύγει μαζί τους:", ["2 έχουν βαθμολογίες, κατάσταση ή σημειώσεις"]]);
    // One track: the lines name its own data instead of counting tracks.
    const single = removalConfirm({ scope: "tracks", track_ids: [1] }, {
      count: 1, returning: 0,
      lost: { ...NOTHING, rated: 1, tagged: 1, with_cues: 1, with_downbeat: 1, with_grid: 1, in_sets: 1, set_rows: 3, sets: 2, transitions: 1, plays: 2, played: 1 },
    });
    expect([single.linesTitle, single.lines]).toEqual(["Τι φεύγει μαζί του:", [
      "οι βαθμολογίες, η κατάσταση και οι σημειώσεις του",
      "οι ετικέτες και οι τιμές λεξιλογίων του",
      "τα cues του",
      "το downbeat που όρισες εσύ",
      "το beatgrid του",
      "οι 3 θέσεις του σε 2 sets, μαζί με 1 αποθηκευμένη μετάβαση",
      "2 αναπαραγωγές σβήνονται από το ιστορικό",
    ]]);
    expect(lostLines({ ...NOTHING, in_sets: 1, set_rows: 1, sets: 1 }, 1)).toEqual(["η θέση του σε 1 set"]);
  });

  test("a file that stays in an active folder is said to come back with the next scan, without its ratings", () => {
    expect(returningWarning(0, 5)).toBeNull();
    const one = returningWarning(1, 1)!;
    expect(one).toStartWith("Το αρχείο του βρίσκεται ακόμη μέσα σε ενεργό φάκελο μουσικής.");
    for (const text of [one, returningWarning(3, 3)!, returningWarning(1, 4)!, returningWarning(2, 4)!]) {
      expect(text).toContain("στον δίσκο");
      expect(text).toContain("η επόμενη σάρωση");
      expect(text).toMatch(/χωρίς τις βαθμολογίες (του|τους)/);
      expect(text).toMatch(/βγάλε πρώτα (το αρχείο|τα αρχεία) από τον φάκελο/);
    }
    expect(returningWarning(3, 3)).toStartWith("Τα αρχεία τους βρίσκονται");
    expect(returningWarning(1, 4)).toStartWith("1 από αυτά έχει το αρχείο του");
    expect(returningWarning(2, 4)).toStartWith("2 από αυτά έχουν το αρχείο τους");
    expect(removalConfirm({ scope: "tracks", track_ids: [1, 2] }, { count: 2, returning: 2, lost: NOTHING }).warning).toBe(returningWarning(2, 2));
  });

  test("the result names the count and the backup's place", () => {
    expect(removedTitle(1)).toBe("Αφαιρέθηκε 1 κομμάτι από τη συλλογή");
    expect(removedTitle(214)).toBe("Αφαιρέθηκαν 214 κομμάτια από τη συλλογή");
    expect(shortBackupPath("/Users/x/Library/Application Support/gr.x3lixi.cratemind.preview/backups/cratemind-20261210T011551392415Z"))
      .toBe("…/backups/cratemind-20261210T011551392415Z");
    expect(BACKUP_LEAD).toBe("Αντίγραφο ασφαλείας:");
    expect(backupLine("/data/backups/cratemind-1")).toBe("Αντίγραφο ασφαλείας πριν από την αφαίρεση: /data/backups/cratemind-1");
    expect(shortBackupPath("C:\\Users\\x\\AppData\\backups\\cratemind-1")).toBe("…/backups/cratemind-1");
    expect(shortBackupPath("backups/cratemind-1")).toBe("backups/cratemind-1");
    expect(backupBundleName("/data/backups/cratemind-20261210T011551392415Z")).toBe("cratemind-20261210T011551392415Z");
    expect(tracksText(1)).toBe("1 κομμάτι");
  });

  test("no English key or count name reaches the words", () => {
    const text = JSON.stringify(removalConfirm({ scope: "folder", root_key: "k", path: "/x" }, {
      count: 3, returning: 1,
      lost: { rated: 1, tagged: 1, with_cues: 1, with_downbeat: 1, with_grid: 1, in_sets: 1, set_rows: 1, sets: 1, transitions: 1, pair_notes: 1, plays: 1, played: 1, name_answers: 1, source_links: 1, drop_answers: 1 },
    }));
    expect(text).toContain("1 απάντησή σου για drops σβήνεται");
    for (const key of ["rated", "with_cues", "set_rows", "pair_notes", "returning", "root_key", "missing", "dry_run", "drop_answers"]) expect(text).not.toContain(key);
  });
});

describe("the event the pages follow", () => {
  let target: EventTarget;
  let detach: () => void;
  beforeEach(() => {
    clearBlankList();
    target = new EventTarget();
    detach = attachBlankListListeners(target);
  });
  afterEach(() => detach());

  test("announces the removed ids and the sets they were in; nothing for an empty removal", () => {
    const seen: TracksRemovedDetail[] = [];
    target.addEventListener(TRACKS_REMOVED, e => seen.push((e as CustomEvent<TracksRemovedDetail>).detail));
    announceTracksRemoved([], [3], target);
    announceTracksRemoved([4, 9], [3], target);
    expect(seen).toEqual([{ trackIds: [4, 9], setIds: [3] }]);
  });

  test("the cached blank list drops the removed rows at once and is stale, so an older answer is never fresh", () => {
    const rows = [track(1), track(2), track(3)];
    storeBlankList(rows);
    const before = beginBlankFetch();            // a refresh that began before the removal
    announceTracksRemoved([2], [], target);
    expect(blankList()?.rows.map(row => row.id)).toEqual([1, 3]);
    expect(blankList()?.stale).toBe(true);
    storeBlankList(rows, before);                // its answer still holds the removed track
    expect(blankList()?.stale).toBe(true);       // so the next visit reads the list again
    storeBlankList([track(1), track(3)]);        // a fetch begun after the removal
    expect(blankList()).toMatchObject({ stale: false });
    expect(blankList()?.rows.map(row => row.id)).toEqual([1, 3]);
  });

  test("the Library, its cache, the Set Builder and the status drawer listen", () => {
    expect(source("lib/libraryListCache.ts")).toContain("target.addEventListener(TRACKS_REMOVED, onRemoved)");
    const library = source("pages/Library.tsx");
    expect(library).toContain("window.addEventListener(TRACKS_REMOVED, onTracksRemoved)");
    const handler = library.slice(library.indexOf("function onTracksRemoved"), library.indexOf("window.addEventListener(TRACKS_REMOVED"));
    // rows, checks, the open side card, crate bins, sets, then the current query read again
    for (const call of ["setTracks(", "setSelectedIds(", "setSelected(null)", "bumpMembership()", "refreshSets()", "void load("]) expect(handler).toContain(call);
    // Set Builder's open set reads through the hook it shares with the Library's set column.
    expect(source("lib/useSetEditor.ts")).toContain("window.addEventListener(TRACKS_REMOVED, onTracksRemoved)");
    expect(source("components/library/StatusPanel.tsx")).toContain("window.addEventListener(TRACKS_REMOVED, reload)");
    // The one flow announces it, and the facet counts with it.
    const hook = source("lib/useLibraryRemoval.tsx");
    expect(hook).toContain("announceTracksRemoved(done.track_ids, done.set_ids)");
    expect(hook).toContain("notifyFacetsChanged()");
  });
});

describe("the one flow", () => {
  const hook = source("lib/useLibraryRemoval.tsx");

  test("counts first, writes only the confirmed count, and names the decks' tracks on both calls", () => {
    expect(hook).toContain("api.removeFromLibrary(body(subject, { dry_run: true }))");
    // The count and which tracks it stood for (the dry run's digest): the same number of other tracks is refused.
    expect(hook).toContain("setPending({ subject, expected: dry.count, digest: dry.digest, text:");
    expect(hook).toContain("api.removeFromLibrary(body(pending.subject, { expected: pending.expected, digest: pending.digest }))");
    expect(hook).toContain("deck_track_ids: decks");
    expect(hook).toContain("[A.track?.id, B.track?.id]");
    // An empty count opens no dialog; a refusal is the backend's own Greek, without its status code.
    expect(hook).toContain("if (dry.count === 0) toast.info(NOTHING_TO_REMOVE)");
    expect(hook).toContain("toast.error(apiMessage(reason))");
    // The result says where the backup is and stays until closed.
    expect(hook).toContain('description: backup ? <>{BACKUP_LEAD} <span className="whitespace-nowrap">{shortBackupPath(backup)}</span></> : undefined,');
    expect(hook).toContain('style: { "--cm-toast-cap": "680px" } as CSSProperties,');
    expect(hook).toContain('{ label: "Εμφάνιση στον φάκελο", onClick: () => void nativeAction("reveal_path", { backup: backupBundleName(backup) })');
  });

  test("the dialog is the app's own confirmation, with Cancel focused first", () => {
    expect(hook).toContain("<BulkConfirmDialog");
    const dialog = source("components/names/BulkConfirmDialog.tsx");
    expect(dialog).toContain("cancel.current?.focus()");
    for (const part of ["confirm.linesTitle", "confirm.lines.map", "confirm.warning", "confirm.note"]) expect(dialog).toContain(part);
    // A removal is dressed as a destructive action: rose frame, trash mark, the destructive button.
    expect(hook).toMatch(/busy=\{writing\}\n\s*danger\n/);
    expect(dialog).toContain('className={danger ? "border-cm-rose/40" : undefined}');
    expect(dialog).toContain('variant={danger ? "destructive" : "soft"}');
    // While it runs: a spinner in the button, its words kept only for the width.
    expect(dialog).toContain('<span className={cn("inline-flex items-center gap-2", busy && "invisible")}>');
    expect(dialog).toContain('{busy && <Loader2 aria-hidden="true" className="absolute motion-safe:animate-spin" />}');
    expect(dialog).not.toContain("Γίνεται");
  });
});

describe("the menus", () => {
  const labels = (entries: MenuEntry[]) => entries.map(e => (e.type === "separator" ? "—" : e.label));
  function context(over: Partial<TrackMenuContext> = {}): TrackMenuContext {
    return {
      profile: "dj", deckPlaying: { A: false, B: false }, mixRunning: false, sets: [], ownSetId: null,
      addToSet: () => {}, newSet: () => {}, copy: () => {}, ...over,
    };
  }

  test("a place that passes no removal offers none", () => {
    expect(labels(trackMenuEntries(track(1), context()))).not.toContain(REMOVE_ITEM);
    expect(labels(selectionMenuEntries([track(1), track(2)], context()))).not.toContain(REMOVE_ITEM);
  });

  test("the track menu ends with it, after a separator, and hands over the track; a missing track can go too", () => {
    const calls: Track[][] = [];
    const t = track(1, { missing: true });
    const entries = trackMenuEntries(t, context({ remove: tracks => calls.push(tracks) }));
    expect(labels(entries).slice(-3)).toEqual(["Αντιγραφή", "—", REMOVE_ITEM]);
    const item = entries.at(-1)!;
    expect(item.type === "item" && !item.disabled).toBe(true);
    if (item.type === "item") item.onSelect();
    expect(calls).toEqual([[t]]);
  });

  test("a place's own items still come last", () => {
    const entries = trackMenuEntries(track(1), context({ remove: () => {} }), [{ type: "item", label: "Αφαίρεση από το set", onSelect: () => {} }]);
    expect(labels(entries).slice(-4)).toEqual(["—", REMOVE_ITEM, "—", "Αφαίρεση από το set"]);
  });

  test("the selection menu hands over every checked track, before «Καθαρισμός επιλογής»", () => {
    const calls: Track[][] = [];
    const picked = [track(1), track(2), track(3)];
    const entries = selectionMenuEntries(picked, context({ remove: tracks => calls.push(tracks), clearSelection: () => {} }));
    expect(labels(entries).slice(-5)).toEqual(["Αντιγραφή λίστας", "—", REMOVE_ITEM, "—", "Καθαρισμός επιλογής"]);
    const item = entries.find(e => e.type === "item" && e.label === REMOVE_ITEM)!;
    if (item.type === "item") item.onSelect();
    expect(calls).toEqual([picked]);
  });

  test("a deck's menu never offers it: a loaded track cannot be removed", () => {
    const entries = deckMenuEntries("A", track(1), context({ remove: () => {} }), () => {});
    expect(labels(entries)).not.toContain(REMOVE_ITEM);
  });

  test("only the Library passes a removal to its track menu", () => {
    expect(source("pages/Library.tsx")).toContain("remove: list => void removal.request({");
    for (const page of ["pages/SetBuilder.tsx", "pages/TaggingQueue.tsx", "pages/PlayHistory.tsx"]) {
      expect(source(page)).not.toContain("removal.request");
    }
  });
});
