// «Φάκελοι μουσικής» in the desktop app (lib/musicFolders.ts, components/DesktopLibrarySettings.tsx): one card, a folder
// out of use shows only for the tracks it left behind, and an empty one goes for good. The backend's side:
// backend/tests/test_music_folders.py.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { FOLDERS_TITLE, MusicFolderRow } from "../src/components/DesktopLibrarySettings";
import type { LibraryRoot } from "../src/lib/desktopRuntime";
import { folderState, folderText, isInside, keptFolders, placesOf, removeFolderConfirm, samePath, shownFolders, withoutFolder, withPicked } from "../src/lib/musicFolders";
import { SETTINGS_ANCHORS } from "../src/lib/settingsSections";

const root = (key: string, path: string, over: Partial<LibraryRoot> = {}): LibraryRoot =>
  ({ root_key: key, logical_prefix: path, logical_flavor: "posix", local_prefix: path, enabled: true, ...over });
const MUSIC = root("m", "/Volumes/Demo/Music"), OLD = root("o", "/Users/dj/Downloads", { enabled: false });
const keys = (roots: LibraryRoot[]) => roots.map(item => item.root_key);

test("paths compare as paths, a Windows one without case", () => {
  expect(samePath("/a/b/", "/a/b")).toBe(true);
  expect(samePath("/a/B", "/a/b")).toBe(false);
  expect(samePath("D:\\Music", "d:/music")).toBe(true);
  expect(isInside("/a/bc", "/a/b")).toBe(false);
  expect(isInside("/a/b/c", "/a/b")).toBe(true);
});

describe("which folders show", () => {
  test("one out of use only while it holds tracks, and never before the count is read", () => {
    expect(keys(shownFolders([OLD, MUSIC], null))).toEqual(["m"]);
    expect(keys(shownFolders([OLD, MUSIC], { o: 0, m: 5262 }))).toEqual(["m"]);
    expect(keys(shownFolders([OLD, MUSIC], { o: 3, m: 5262 }))).toEqual(["o", "m"]);
    expect(keys(shownFolders([OLD, MUSIC], {}))).toEqual(["o", "m"]);        // the count could not be read: nothing is hidden
  });
  test("a drive that is scanned in part shows that part, and is there when that part is", () => {
    const drive = root("d", "/Volumes/Demo"), config = { scanned: { d: ["/Volumes/Demo/Media/Music"] } };
    expect(placesOf(drive, config)).toEqual(["/Volumes/Demo/Media/Music"]);
    expect(folderState(drive, config, ["/Volumes/Demo/Media/Music"])).toBe("ready");
    expect(folderState(drive, config, [])).toBe("away");
    expect(folderState(MUSIC, {}, ["/Volumes/Demo/Music"])).toBe("ready");
    expect(folderState(OLD, {}, [])).toBe("off");
  });
});

describe("what a change saves", () => {
  test("an empty folder out of use leaves with the next change; one with tracks, or not counted, stays", () => {
    expect(keys(keptFolders([OLD, MUSIC], { o: 0 }))).toEqual(["m"]);
    expect(keys(keptFolders([OLD, MUSIC], { o: 2 }))).toEqual(["o", "m"]);
    expect(keys(keptFolders([OLD, MUSIC], null))).toEqual(["o", "m"]);
  });
  test("removing a folder: gone without tracks, out of use with them", () => {
    expect(withoutFolder([MUSIC], MUSIC, { m: 0 })).toEqual([]);
    expect(withoutFolder([MUSIC], MUSIC, { m: 5 })).toEqual([{ ...MUSIC, enabled: false }]);
  });
  test("adding: a new one, an old one back with its tracks, and the reason when it is there already", () => {
    const added = withPicked([OLD, MUSIC], ["/Volumes/Demo/Downtempo"], { o: 0, m: 9 });
    expect(added.map(item => item.logical_prefix)).toEqual(["/Volumes/Demo/Music", "/Volumes/Demo/Downtempo"]);
    expect(withPicked([OLD, MUSIC], ["/Users/dj/Downloads"], { o: 4 })[0]).toEqual({ ...OLD, enabled: true });
    expect(() => withPicked([MUSIC], ["/Volumes/Demo/Music/"], {})).toThrow("είναι ήδη εδώ");
    expect(() => withPicked([MUSIC], ["/Volumes/Demo/Music/Psy"], {})).toThrow("είναι μέσα στον /Volumes/Demo/Music");
    expect(() => withPicked([MUSIC], ["/Volumes/Demo"], {})).toThrow("περιέχει τον /Volumes/Demo/Music");
    // An empty old folder never stands in the way of a wider or a narrower one.
    expect(withPicked([OLD], ["/Users/dj"], { o: 0 })).toHaveLength(1);
  });
});

describe("the words", () => {
  test("a folder says its tracks, or what to do", () => {
    expect(folderText("ready", 5262)).toBe("5.262 κομμάτια");
    expect(folderText("ready", 0)).toContain("Τα βρίσκει η σάρωση");
    expect(folderText("away", 5262)).toContain("δείξε πού είναι τώρα");
    expect(folderText("away", 5262, false)).not.toContain("δείξε");
    expect(folderText("off", 1)).toBe("Δεν χρησιμοποιείται πια. 1 κομμάτι του μένει στη συλλογή και δεν παίζει.");
  });
  test("the question before it goes names its tracks and says the files stay", () => {
    expect(removeFolderConfirm("/m", 0).text).toBe("Το CrateMind δεν θα διαβάζει πια τον /m. Τα αρχεία μένουν όπως είναι.");
    expect(removeFolderConfirm("/m", 12).text).toContain("Τα 12 κομμάτια του μένουν στη συλλογή χωρίς να παίζουν");
    expect(removeFolderConfirm("/m", undefined).text).toContain("Αν έχει κομμάτια");
  });
});

describe("the row", () => {
  const noop = () => {};
  const render = (over: Partial<Parameters<typeof MusicFolderRow>[0]["folder"]>, props: Partial<Parameters<typeof MusicFolderRow>[0]> = {}) => renderToStaticMarkup(
    <MusicFolderRow folder={{ root: MUSIC, state: "ready", places: ["/Volumes/Demo/Music"], count: 5262, skips: [], movable: true, ...over }} open={false} locked={false}
      onOpen={noop} onFind={noop} onUse={noop} onRemove={noop} onRemoveTracks={noop} onSkip={noop} onUnskip={noop} {...props} />);
  test("at rest: the path, the tracks and «Επιλογές»; no mapping word, no switch", () => {
    const html = render({});
    expect(html).toContain("5.262 κομμάτια");
    expect(html).toContain('aria-expanded="false"');
    expect(html).toMatch(/hidden="" data-scan-skips/);
    for (const absent of ["Αντιστοίχιση", "Απενεργοποίηση", "Βρες τον φάκελο", "Εύρος BPM"]) expect(html).not.toContain(absent);
  });
  test("not found: the way to point at its new place, unless it is a part of a drive", () => {
    expect(render({ state: "away" })).toContain("Βρες τον φάκελο…");
    expect(render({ state: "away", movable: false })).not.toContain("Βρες τον φάκελο…");
  });
  test("out of use with tracks: back, or its tracks go", () => {
    const html = render({ state: "off", count: 3 });
    for (const text of ["Χρήση ξανά", "Αφαίρεση κομματιών…"]) expect(html).toContain(text);
    expect(html).not.toContain("Επιλογές");
  });
  test("its BPM range only when the page has one to offer", () => {
    expect(render({}, { range: <i>εύρος</i> })).toContain("Εύρος BPM αυτού του φακέλου");
    const page = readFileSync(new URL("../src/pages/Settings.tsx", import.meta.url), "utf8");
    expect(page).toContain("(roots.length > 1 || roots.some(root => isDjRangeKey(tempoRangeByRoot[root])))");
  });
});

test("one card: the desktop's or the web app's list, never both", () => {
  const page = readFileSync(new URL("../src/pages/Settings.tsx", import.meta.url), "utf8");
  expect(page).toMatch(/\{capabilities\.native_dialogs\s+\? <DesktopLibrarySettings[^\n]*\n\s+: \(/);
  expect(page).not.toContain("Συνδεδεμένοι φάκελοι");
  expect(SETTINGS_ANCHORS.find(anchor => anchor.id === "folders")?.label).toBe(FOLDERS_TITLE);
});
