// What a scan leaves for its window (pure): its counts as tiles, whether there is news worth a window, its title and the
// notes under it. The backend writes it (jobs/worker.py `_scan_result`). Rules: .claude/rules/scan-and-analysis.md.
import type { AnalysisResult } from "./analysisParts";
import { translateJobMessage } from "./labels";
import { scanHeldBack } from "./relink";

export type ScanCounts = {
  mode: "delta" | "full"; scanned: number; added: number; updated: number; unchanged: number; missing: number;
  duplicates: number; moved: number; seconds: number; warnings: string[];
  /** Where «Διακοπή» caught it, in Greek; null for a scan that went to its end. */
  note: string | null;
  /** Later steps that broke; the scan itself stands. */
  failed: ("artists" | "analysis")[];
};
export type FingerprintResult = { asked: number; done: number; failed: number; seconds: number };
export type ScanResult = AnalysisResult & { scan: ScanCounts; fingerprints: FingerprintResult | null };
/** What `Job.result` holds: a scan's, or an analysis's. */
export type JobResult = AnalysisResult | ScanResult;

export const isScan = (result: JobResult): result is ScanResult => "scan" in result;

const count = (n: number) => n.toLocaleString("el-GR");
const tracks = (n: number) => (n === 1 ? "1 νέο κομμάτι" : `${count(n)} νέα κομμάτια`);

export type ScanTile = { id: keyof ScanCounts; label: string; hint: string; value: number; tone: "news" | "gap" | "plain" };

/** The six counts, news first. A file that moved is one of «Μετακινήθηκαν», neither new nor missing. */
export function scanTiles(scan: ScanCounts): ScanTile[] {
  return [
    { id: "added", label: "Νέα", hint: "Μπήκαν στη συλλογή.", value: scan.added, tone: "news" },
    { id: "updated", label: "Ενημερώθηκαν", hint: "Άλλαξε το αρχείο τους.", value: scan.updated, tone: "news" },
    { id: "moved", label: "Μετακινήθηκαν", hint: "Βρέθηκαν στη νέα τους θέση.", value: scan.moved, tone: "news" },
    { id: "duplicates", label: "Διπλότυπα", hint: "Τα έχεις ήδη, δεν μπήκαν ξανά.", value: scan.duplicates, tone: "plain" },
    { id: "missing", label: "Λείπουν", hint: "Δεν βρέθηκε το αρχείο τους.", value: scan.missing, tone: "gap" },
    { id: "unchanged", label: "Αμετάβλητα", hint: "Έμειναν όπως ήταν.", value: scan.unchanged, tone: "plain" },
  ];
}

/** Whether the scan has something to show in a window. The files it leaves out as duplicates are the same at every scan. */
export const scanHasNews = ({ scan, stopped }: ScanResult): boolean =>
  stopped || scan.added + scan.updated + scan.moved + scan.missing > 0 || scan.warnings.length > 0 || scan.failed.length > 0;

/** The line of a scan that found nothing: a toast is enough. */
export function quietScanText({ scan }: ScanResult): string {
  const same = scan.unchanged === 1 ? "1 κομμάτι όπως ήταν" : `${count(scan.unchanged)} κομμάτια όπως ήταν`;
  const left = scan.duplicates === 0 ? "" : scan.duplicates === 1 ? ", 1 διπλότυπο έμεινε έξω" : `, ${count(scan.duplicates)} διπλότυπα έμειναν έξω`;
  return `Η σάρωση δεν βρήκε αλλαγές: ${same}${left}.`;
}

export function scanTitle({ scan, stopped }: ScanResult): { title: string; good: boolean } {
  if (stopped) return { title: "Η σάρωση διακόπηκε", good: false };
  if (scan.failed.includes("analysis")) return { title: "Η σάρωση έγινε, η ανάλυση απέτυχε", good: false };
  return { title: "Η σάρωση ολοκληρώθηκε", good: true };
}

/** The toast that stands for the window: the title and what is new. */
export const scanToastText = (result: ScanResult): string =>
  `${scanTitle(result).title}${result.scan.added > 0 ? ` · ${tracks(result.scan.added)}` : ""}`;

/** What the DJ should know, one paragraph each. */
export function scanNotes({ scan }: ScanResult): string[] {
  const held = scan.warnings.some(warning => scanHeldBack(warning).length > 0);
  return [
    ...(scan.note ? [`${scan.note.replace(/\.$/, "")}.`] : []),
    ...(scan.failed.includes("analysis") ? ["Τα νέα κομμάτια μπήκαν στη συλλογή χωρίς ανάλυση. Τα παίρνει η «Ανάλυση · μόνο νέα»."] : []),
    ...(scan.failed.includes("artists") ? ["Οι σελίδες των καλλιτεχνών δεν ενημερώθηκαν. Θα ξαναδοκιμάσει η επόμενη πλήρης σάρωση."] : []),
    ...scan.warnings.map(warning => `${translateJobMessage(`; ${warning}`).slice(2)}.`),
    ...(held ? ["Αν ο φάκελος είναι όντως έτσι, δώσε την άδεια από τις Ρυθμίσεις › «Συλλογή» › «Σάρωση»."] : []),
  ];
}

/** Whether «Συνέχεια…» has something to do: the new tracks' analysis broke or was stopped. */
export const analysisLeft = ({ scan, stopped, parts, fingerprints }: ScanResult): boolean =>
  scan.failed.includes("analysis") || (stopped && !fingerprints && (scan.added > 0 || parts.length > 0));
