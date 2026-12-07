/**
 * Subfolders of a music folder that the scan never walks (Settings › «Συλλογή», under each music folder). The desktop
 * config keeps them per music folder (`scan_skips`: root_key → paths relative to the folder, "/" between the parts,
 * backend/app/services/scan_skips.py), so a folder mapped anew keeps its skips. They take effect at the next scan,
 * with no restart. Tracks already in the collection under a skipped folder stay as they are.
 */

export type ScanSkips = Record<string, string[]>;

const WINDOWS_PATH = /^[a-z]:[\\/]|^\\\\/i;

/** The picked folder as a skip of the music folder at `localPrefix`: its path below it with "/" between the parts, or
 *  null when it is the folder itself or lies outside it. A Windows path compares without case, as its file system. */
export function skipFor(localPrefix: string, picked: string): string | null {
  const windows = WINDOWS_PATH.test(localPrefix);
  const split = (path: string) => path.split(windows ? /[\\/]/ : "/").filter(part => part !== "");
  const root = split(localPrefix);
  const parts = split(picked);
  if (parts.length <= root.length) return null;
  const same = (a: string, b: string) => (windows ? a.toLowerCase() === b.toLowerCase() : a === b);
  if (!root.every((part, index) => same(part, parts[index]))) return null;
  const rest = parts.slice(root.length);
  if (rest.some(part => part === "." || part === "..")) return null;
  return rest.map(part => part.normalize("NFC")).join("/");
}

/** Is `skip` the same folder as one of `skips`, or inside one? */
export function alreadySkipped(skips: readonly string[], skip: string): boolean {
  return skips.some(kept => skip === kept || skip.startsWith(kept + "/"));
}

/** The folder's skips with `skip` added: the skips inside it go, since it covers them. */
export function withSkip(skips: readonly string[], skip: string): string[] {
  if (alreadySkipped(skips, skip)) return [...skips];
  return [...skips.filter(kept => !kept.startsWith(skip + "/")), skip];
}

/** The whole `scan_skips` value with one music folder's list replaced; a folder with none is left out. */
export function replaceSkips(all: ScanSkips, rootKey: string, skips: readonly string[]): ScanSkips {
  const next: ScanSkips = { ...all };
  if (skips.length > 0) next[rootKey] = [...skips];
  else delete next[rootKey];
  return next;
}

/** In the card's description, so it is read before the first pick, not only under a list that already has one. */
export const SKIP_BEFORE = "Ένας υποφάκελος που παραλείπεις ισχύει από την επόμενη σάρωση· τα κομμάτια του που είναι ήδη "
  + "στη συλλογή μένουν, και φεύγουν μόνο με την «Αφαίρεση από τη συλλογή».";

/** The help under a music folder that has skips. */
export const SKIPS_HELP = "Η σάρωση δεν μπαίνει σε αυτούς τους υποφακέλους, από την επόμενη σάρωση και χωρίς επανεκκίνηση. "
  + "Τα κομμάτια τους που είναι ήδη στη συλλογή μένουν όπως είναι· για να φύγουν, χρησιμοποίησε την «Αφαίρεση από τη συλλογή». "
  + "Όταν σταματάς να παραλείπεις έναν υποφάκελο, η επόμενη σάρωση τον διαβάζει ξανά.";

/** Why a picked folder cannot be a skip of the music folder at `localPrefix`. */
export function outsideText(localPrefix: string): string {
  return `Διάλεξε έναν υποφάκελο μέσα στο ${localPrefix}.`;
}

export const ALREADY_SKIPPED = "Αυτός ο υποφάκελος παραλείπεται ήδη.";
