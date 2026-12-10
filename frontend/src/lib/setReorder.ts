/**
 * «Βελτίωση σειράς»: the proposal's types, the request's options and the dialog's Greek words.
 * The search and its score live in the backend (`services/set_reorder.py`); this file only reads the answer.
 */

export type ShiftChoice = "4" | "8" | "16" | "free";

export interface ReorderOptions {
  keepEnds: boolean;
  shift: ShiftChoice;
  /** Set positions (SetTrack.position) that stay where they are. */
  pinned: readonly number[];
}

export const DEFAULT_REORDER: ReorderOptions = { keepEnds: true, shift: "8", pinned: [] };

export const SHIFT_CHOICES: { value: ShiftChoice; label: string }[] = [
  { value: "4", label: "±4" },
  { value: "8", label: "±8" },
  { value: "16", label: "±16" },
  { value: "free", label: "Ελεύθερα" },
];

/** A step over this share of the tempo (half or double folded) is a jump. Twin of JUMP_SHARE in services/set_reorder.py. */
export const JUMP_PERCENT = 4;

export function reorderQuery(options: ReorderOptions, profile: string): string {
  const params = new URLSearchParams();
  params.set("keep_ends", String(options.keepEnds));
  if (options.shift === "free") params.set("free", "true");
  else params.set("max_shift", options.shift);
  for (const position of options.pinned) params.append("pinned", String(position));
  if (profile === "therapy") params.set("profile", "therapy");
  return params.toString();
}

export interface ReorderRow {
  row: number;
  position: number;
  track_id: number;
  artist: string | null;
  title: string | null;
  file_name: string;
  bpm: number | null;
  key: string | null;
  energy: number | null;
}

export interface ReorderStep {
  from_row: number;
  to_row: number;
  compatible: boolean | null;
  match: number | null;
  bpm_step_pct: number | null;
  jump: boolean;
  /** Both rows are the same track (a set that holds it twice). */
  same: boolean;
  score: number;
}

export interface ReorderSummary {
  transitions: number;
  key_known: number;
  key_compatible: number;
  key_share: number | null;
  jumps: number;
  mean_match: number | null;
  score: number;
  moved: number;
  max_shift: number;
  mean_shift: number;
  arc_off: number;
  arc_rated: number;
}

export interface OrderProposal {
  set_id: number;
  rows: ReorderRow[];
  /** The options the proposal was made with: whether the ends stayed, and the rows the search could move. */
  keep_ends: boolean;
  free_rows: number;
  /** Row indexes in the proposed order. */
  order: number[];
  before: ReorderSummary;
  after: ReorderSummary;
  transitions_before: ReorderStep[];
  transitions_after: ReorderStep[];
  pinned: number[];
  elapsed_ms: number;
}

/** A row's move in the proposal, as the new list shows it: «↑3» came up three places, «↓2» went down two. */
export function moveLabel(row: number, newIndex: number): string | null {
  const by = row - newIndex;
  if (by === 0) return null;
  return by > 0 ? `↑${by}` : `↓${-by}`;
}

export function moveText(row: number, newIndex: number): string | null {
  const by = row - newIndex;
  if (by === 0) return null;
  const places = Math.abs(by) === 1 ? "θέση" : "θέσεις";
  return by > 0 ? `${by} ${places} νωρίτερα` : `${-by} ${places} αργότερα`;
}

const percent = (share: number | null) => (share === null ? "—" : `${Math.round(share * 100)}%`);

export interface StatLine {
  id: "keys" | "jumps" | "match" | "moved";
  label: string;
  /** The set as it is; null where there is nothing to compare (the moves). */
  before: string | null;
  /** The proposal's value: the box's large number. */
  after: string;
  /** A small line under the value instead of «πριν»: how far the moves go. */
  detail?: string;
  /** Whether the proposal is better on this line: true, false, or null for no judgement (the moves). */
  better: boolean | null;
}

/** The four numbers the dialog compares, in Greek. */
export function statLines(p: Pick<OrderProposal, "before" | "after">): StatLine[] {
  const { before: b, after: a } = p;
  const keyText = (s: ReorderSummary) => (s.key_known ? `${s.key_compatible}/${s.key_known} · ${percent(s.key_share)}` : "—");
  const matchText = (s: ReorderSummary) => (s.mean_match === null ? "—" : `${Math.round(s.mean_match)}%`);
  const cmp = (x: number | null, y: number | null, higher: boolean) =>
    (x === null || y === null || x === y ? null : higher ? y > x : y < x);
  return [
    { id: "keys", label: "Συμβατά keys", before: keyText(b), after: keyText(a), better: cmp(b.key_share, a.key_share, true) },
    { id: "jumps", label: `Άλματα BPM πάνω από ${JUMP_PERCENT}%`, before: String(b.jumps), after: String(a.jumps), better: cmp(b.jumps, a.jumps, false) },
    {
      id: "match", label: "Μέσο ταίριασμα", before: matchText(b), after: matchText(a),
      better: cmp(b.mean_match === null ? null : Math.round(b.mean_match), a.mean_match === null ? null : Math.round(a.mean_match), true),
    },
    {
      id: "moved", label: "Μετακινήσεις", before: null,
      after: a.moved ? `${a.moved} ${a.moved === 1 ? "κομμάτι" : "κομμάτια"}` : "καμία",
      ...(a.moved ? { detail: `έως ${a.max_shift} ${a.max_shift === 1 ? "θέση" : "θέσεις"}` } : {}),
      better: null,
    },
  ];
}

/** The step into each row of an order, by its index there (the first row has none). */
export function stepsInto(steps: readonly ReorderStep[]): (ReorderStep | null)[] {
  return [null, ...steps];
}

/** The step's few words: «συμβατό key» / «σύγκρουση key» and the BPM step when it jumps. */
export function stepText(step: ReorderStep): string {
  if (step.same) return "το ίδιο κομμάτι δύο φορές στη σειρά";
  const key = step.compatible === null ? "key άγνωστο" : step.compatible ? "συμβατό key" : "σύγκρουση key";
  if (step.bpm_step_pct === null) return key;
  const pct = `${step.bpm_step_pct > 0 ? "+" : ""}${step.bpm_step_pct.toLocaleString("el-GR")}%`;
  return step.jump ? `${key} · άλμα BPM ${pct}` : `${key} · BPM ${pct}`;
}

/** The new set's name, as the backend writes it. Twin of NEW_ORDER_SUFFIX in api/set_reorder.py. */
export const NEW_ORDER_SUFFIX = " (νέα σειρά)";

export function nothingBetter(p: Pick<OrderProposal, "after">): boolean {
  return p.after.moved === 0;
}

/** Fewer than two rows were free to move (the ends and the pins hold the rest): no order can differ. */
export function tooFewFree(p: Pick<OrderProposal, "free_rows">): boolean {
  return p.free_rows < 2;
}

/** A row's name in the lists: title and artist, or the file's name for an untagged file. */
export function rowName(row: Pick<ReorderRow, "title" | "artist" | "file_name">): string {
  if (!row.title) return row.file_name || "Χωρίς τίτλο";
  return [row.title, row.artist].filter(Boolean).join(" · ");
}
