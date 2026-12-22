// Settings › «Συλλογή» › «Φάκελοι μουσικής» in the desktop app (pure): where each folder is, whether it is there, which
// ones to show, and what adding or removing one saves. Rules: .claude/rules/scan-and-analysis.md.
import type { DesktopConfig, LibraryRoot } from "./desktopRuntime";
import { newLibraryRoot } from "./desktopRuntime";
import { tracksText } from "./libraryRemoval";

const WINDOWS = /^[a-z]:[\\/]|^\\\\/i;
/** A path to compare: "/" between the parts, none at the end, without case where the file system has none. */
const norm = (path: string) => {
  const plain = path.replace(/\\/g, "/").replace(/\/+$/, "");
  return WINDOWS.test(path) ? plain.toLowerCase() : plain;
};
export const samePath = (a: string, b: string) => norm(a) === norm(b);
export const isInside = (path: string, folder: string) => norm(path).startsWith(`${norm(folder)}/`);

/** Tracks per folder (root_key); null while they are not read yet, {} when they could not be. */
export type FolderCounts = Record<string, number> | null;

/** The places a folder is read from, as this device names them: usually one, the folder itself. */
export const placesOf = (root: LibraryRoot, config: Pick<DesktopConfig, "scanned">): string[] =>
  config.scanned?.[root.root_key] ?? [root.local_prefix ?? root.logical_prefix];

/** `connected`: the folders the backend can read now. */
export function folderState(root: LibraryRoot, config: Pick<DesktopConfig, "scanned">, connected: readonly string[]): "off" | "away" | "ready" {
  if (!root.enabled) return "off";
  return placesOf(root, config).every(place => connected.some(path => samePath(path, place) || isInside(path, place))) ? "ready" : "away";
}

/** A folder out of use is shown only for the tracks it left behind; while their count is not read it is not shown. */
export function shownFolders(roots: readonly LibraryRoot[], counts: FolderCounts): LibraryRoot[] {
  return roots.filter(root => root.enabled || (counts !== null && counts[root.root_key] !== 0));
}

/** What to save: a folder out of use that holds no track leaves with the next change of the folders. */
export const keptFolders = (roots: readonly LibraryRoot[], counts: FolderCounts): LibraryRoot[] =>
  roots.filter(root => root.enabled || counts?.[root.root_key] !== 0);

/** The folders with `picked` added; an old folder of the same place comes back with its tracks instead of a second one.
 *  Throws the reason in Greek when a picked folder is there already. */
export function withPicked(roots: readonly LibraryRoot[], picked: readonly string[], counts: FolderCounts): LibraryRoot[] {
  let next = keptFolders(roots, counts);
  for (const path of picked) {
    const place = (root: LibraryRoot) => root.local_prefix ?? root.logical_prefix;
    const known = next.find(root => samePath(place(root), path));
    if (known && !known.enabled) { next = next.map(root => root === known ? { ...root, local_prefix: path, enabled: true } : root); continue; }
    if (known) throw new Error("Ο φάκελος είναι ήδη εδώ.");
    const over = next.find(root => isInside(path, place(root)));
    if (over) throw new Error(`Ο φάκελος είναι μέσα στον ${place(over)}, που είναι ήδη εδώ.`);
    const under = next.find(root => isInside(place(root), path));
    if (under) throw new Error(`Ο φάκελος περιέχει τον ${place(under)}, που είναι ήδη εδώ. Αφαίρεσε πρώτα εκείνον.`);
    next = [...next, newLibraryRoot(path)];
  }
  return next;
}

/** The folders without `root`: gone when it holds no track, else kept out of use, since its tracks need it. */
export const withoutFolder = (roots: readonly LibraryRoot[], root: LibraryRoot, counts: FolderCounts): LibraryRoot[] =>
  keptFolders(roots.map(item => item.root_key === root.root_key ? { ...item, enabled: false } : item), counts);

/** The question before a folder goes. */
export function removeFolderConfirm(place: string, count: number | undefined): { title: string; text: string; button: string; note: string } {
  const left = count === 0 ? ""
    : count === undefined ? " Αν έχει κομμάτια στη συλλογή, μένουν χωρίς να παίζουν ώσπου να τα αφαιρέσεις από την ίδια κάρτα."
    : ` ${count === 1 ? "Το 1 κομμάτι του μένει στη συλλογή χωρίς να παίζει" : `Τα ${tracksText(count)} του μένουν στη συλλογή χωρίς να παίζουν`}, ώσπου να ${count === 1 ? "το αφαιρέσεις" : "τα αφαιρέσεις"} από την ίδια κάρτα.`;
  return {
    title: "Αφαίρεση του φακέλου;",
    text: `Το CrateMind δεν θα διαβάζει πια τον ${place}. Τα αρχεία μένουν όπως είναι.${left}`,
    button: "Αφαίρεση φακέλου",
    note: "Η εφαρμογή κλείνει και ξανανοίγει μόνη της.",
  };
}

/** The line under a folder: its tracks, or what is wrong and what to do about it. `movable`: it can be pointed at a new
 *  place (not one that is a part of a wider place, `DesktopConfig.scanned`). */
export function folderText(state: "off" | "away" | "ready", count: number | undefined, movable = true): string {
  if (state === "off") {
    return count === undefined ? "Δεν χρησιμοποιείται πια." : `Δεν χρησιμοποιείται πια. ${count === 1 ? "1 κομμάτι του μένει στη συλλογή και δεν παίζει." : `${tracksText(count)} του μένουν στη συλλογή και δεν παίζουν.`}`;
  }
  if (state === "away") return `Δεν βρέθηκε. Σύνδεσε τον δίσκο του.${movable ? " Αν άλλαξες θέση ή όνομα στον φάκελο, δείξε πού είναι τώρα." : ""}`;
  return count === undefined ? "Συνδεδεμένος" : count === 0 ? "Κανένα κομμάτι ακόμη. Τα βρίσκει η σάρωση." : tracksText(count);
}
