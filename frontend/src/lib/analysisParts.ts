// The parts of «Ανάλυση · μόνο νέα» (pure): what each is for, how long it takes, which start ticked, and the rows of the
// result. Rules: .claude/rules/scan-and-analysis.md. The ids are the backend's (services/analysis_pending.py PARTS).

export type PartId = "tempo" | "structure" | "loudness" | "quality" | "sound" | "waveforms";
export type PartWaiting = { part: PartId; waiting: number; fresh: number };
export type PartResult = { part: PartId; asked: number; done: number; failed: number; seconds: number };
export type AnalysisResult = {
  parts: PartResult[]; families: number; unreachable: Record<string, number>; unresolved: number; stopped: boolean;
};

/** `seconds` per track: the pace of the owner's own runs, read from the stored measurement times (2026-12-22).
 *  `extra`: the decks play without it. */
export const PARTS: readonly { id: PartId; name: string; what: string; seconds: number; extra?: boolean }[] = [
  { id: "tempo", name: "BPM και key", what: "Τα νέα κομμάτια, και όσα έχουν key παλιότερης μεθόδου.", seconds: 0.9 },
  { id: "structure", name: "Beatgrid και δομή", what: "Για το Sync, τα μέρη κάθε κομματιού και τις μεταβάσεις.", seconds: 0.5 },
  { id: "loudness", name: "Ένταση (LUFS)", what: "Για το Auto Gain, ώστε όλα να ακούγονται το ίδιο δυνατά.", seconds: 0.55 },
  { id: "quality", name: "Ποιότητα αρχείου", what: "Βρίσκει αρχεία που ακούγονται χειρότερα απ’ όσο γράφουν.", seconds: 1.4, extra: true },
  { id: "sound", name: "Παρόμοιος ήχος", what: "Για προτάσεις με κοντινό ήχο και για τις οικογένειες ήχου.", seconds: 0.3, extra: true },
  { id: "waveforms", name: "Κυματομορφές λίστας", what: "Η μικρή κυματομορφή κάθε κομματιού στα «Αρχεία».", seconds: 1.5, extra: true },
];
const infoOf = (id: PartId) => PARTS.find(part => part.id === id)!;
export const partName = (id: PartId): string => infoOf(id).name;

/** An extra part longer than this starts unticked while the decks need something else. */
export const LONG_S = 10 * 60;
/** The run can find work in these that the count cannot see (a ×½ pressed since, a BPM that moved): ticked also at 0. */
const HIDDEN_WORK: readonly PartId[] = ["structure", "sound"];
/** Without «BPM και key» these leave out the tracks never analysed: they need the BPM. */
const NEEDS_BPM: readonly PartId[] = ["structure", "sound"];

export type Ticks = ReadonlySet<PartId>;

export function waitingIn(row: PartWaiting, ticks: Ticks): number {
  return NEEDS_BPM.includes(row.part) && !ticks.has("tempo") ? row.waiting - row.fresh : row.waiting;
}
export const partSeconds = (row: PartWaiting, ticks: Ticks): number => waitingIn(row, ticks) * infoOf(row.part).seconds;

/** Whether an extra part can wait: it is long, and something the decks need waits too. */
export function canWait(row: PartWaiting, rows: readonly PartWaiting[]): boolean {
  const info = infoOf(row.part);
  return !!info.extra && row.waiting * info.seconds > LONG_S && rows.some(other => other.waiting > 0 && !infoOf(other.part).extra);
}

export function defaultTicks(rows: readonly PartWaiting[]): Set<PartId> {
  return new Set(rows.filter(row => (row.waiting > 0 || HIDDEN_WORK.includes(row.part)) && !canWait(row, rows)).map(row => row.part));
}

export const totalSeconds = (rows: readonly PartWaiting[], ticks: Ticks): number =>
  rows.reduce((sum, row) => sum + (ticks.has(row.part) ? partSeconds(row, ticks) : 0), 0);

/** «40 λεπτά», «1,5 ώρα»; an estimate from 10 minutes up is rounded to 5. */
export function timeText(seconds: number, rough = false): string {
  if (seconds < 60) return rough ? "κάτω από 1 λεπτό" : `${Math.max(1, Math.round(seconds))} δευτ.`;
  const minutes = seconds / 60;
  if (minutes < 90) {
    const shown = rough && minutes >= 10 ? Math.round(minutes / 5) * 5 : Math.round(minutes);
    return shown === 1 ? "1 λεπτό" : `${shown} λεπτά`;
  }
  const hours = Math.round(minutes / 30) / 2;
  return `${hours.toLocaleString("el-GR")} ${hours < 2 ? "ώρα" : "ώρες"}`;
}

/** One line of the result: a part that had work, or that still has. */
export type ResultRow = { part: PartId | "fingerprints"; name: string; done: number | null; failed: number; waiting: number | null; seconds: number | null };

/** `waiting`: what waits now, null while it is not known. A scan's fingerprints are its last row. */
export function resultRows(result: AnalysisResult & { fingerprints?: Omit<PartResult, "part"> | null }, waiting: readonly PartWaiting[] | null): ResultRow[] {
  const rows = PARTS.flatMap(({ id, name }): ResultRow[] => {
    const ran = result.parts.find(row => row.part === id && (row.asked > 0 || (id === "sound" && result.families > 0)));
    const left = waiting?.find(row => row.part === id)?.waiting ?? null;
    if (!ran && !left) return [];
    return [{ part: id, name, done: ran?.done ?? null, failed: ran?.failed ?? 0, waiting: left, seconds: ran?.seconds ?? null }];
  });
  const prints = result.fingerprints;
  return prints ? [...rows, { part: "fingerprints", name: "Fingerprints", done: prints.done, failed: prints.failed, waiting: null, seconds: prints.seconds }] : rows;
}

/** The title and whether it is good news: a run that only failed did not go well. */
export function outcomeTitle(result: AnalysisResult): { title: string; good: boolean } {
  if (result.stopped) return { title: "Η ανάλυση διακόπηκε", good: false };
  const done = result.families > 0 || result.parts.some(row => row.done > 0);
  return done ? { title: "Η ανάλυση ολοκληρώθηκε", good: true } : { title: "Η ανάλυση τελείωσε χωρίς αποτέλεσμα", good: false };
}

/** A run that had nothing to do has no result to show. */
export const didNothing = (result: AnalysisResult): boolean =>
  result.families === 0 && result.parts.every(row => row.asked === 0);
