import { toast } from "sonner";
import { api } from "./api";
import { PART_NEAR_S } from "./jumpPads";
import { errorStatus } from "./labels";
import { getPref, subscribePrefs } from "./prefs";
import { formatClock, learnedDropsOn, sectionParts, setLearnedDrops, type TrackStructure } from "./trackStructure";
import { refreshStructures } from "./trackStructureStore";

export { learnedDropsOn };

type DropCounts = { yes: number; no: number };
export type DropLearningScores = {
  all: DropCounts;
  new: DropCounts;
  candidate: DropCounts | null;
  current: DropCounts | null;
};
export type DropLearningRound = {
  id: number;
  created_at: string;
  trained_through: number;
  verdicts: number;
  tracks: number;
  scores: DropLearningScores | null;
  adopted: boolean;
  state: "active" | "previous" | "old" | "proposed" | "not_adopted";
  reason: "few_tracks" | "one_sided" | "guard" | "no_fit" | "superseded" | null;
};
export type DropLearningStatus = {
  verdicts: number;
  trainable: number;
  waiting: number;
  override_only: number;
  since_last: number;
  every: number;
  active: DropLearningRound | null;
  previous: DropLearningRound | null;
  proposed: DropLearningRound | null;
  history: DropLearningRound[];
};
type CountsAs = "trainable" | "waiting" | "override_only";
export type DropVerdictResult = {
  verdict: { start_s: number; verdict: boolean; counts_as: CountsAs };
  training: DropLearningRound | null;
};

/** Initialise after preferences load and re-read only when this switch changes. */
export function followLearnedDrops(refresh: () => void = refreshStructures): () => void {
  let on = getPref("learnedDrops") === true;
  setLearnedDrops(on);
  return subscribePrefs(prefs => {
    const next = prefs.learnedDrops === true;
    if (next === on) return;
    on = next;
    setLearnedDrops(on);
    refresh();
  });
}

export type DropVerdictTarget = { section: number; start_s: number; called: string; verdict: boolean | null };

/** The current main section and the name at its start on the deck lane. */
export function verdictTarget(structure: TrackStructure | null | undefined, position: number): DropVerdictTarget | null {
  if (!structure || !Number.isFinite(position)) return null;
  const { sections } = structure;
  let section = sections.length - 1;
  while (section >= 0 && sections[section].start_s > position + PART_NEAR_S) section--;
  const current = sections[section];
  if (!current?.bass || current.kind === "buildup") return null;
  const first = sectionParts(sections).find(part => part.section === section);
  if (!first) return null;
  return { section, start_s: current.start_s, called: first.name,
    verdict: typeof current.drop_verdict === "boolean" ? current.drop_verdict : null };
}

const LEARNING_FAILED = "Η νέα μάθηση δεν ολοκληρώθηκε· κράτησα το τρέχον μοντέλο.";

export function trainingText(round: DropLearningRound): string {
  if (round.reason === "few_tracks") return "Για νέα μάθηση χρειάζονται απαντήσεις από τουλάχιστον 10 tracks.";
  if (round.reason === "one_sided") return "Για νέα μάθηση χρειάζονται τουλάχιστον 5 «ναι» και 5 «όχι» στις νέες απαντήσεις.";
  if (round.reason === "no_fit") return LEARNING_FAILED;
  if (round.reason === "superseded") return "αντικαταστάθηκε";
  const scores = round.scores;
  if (!scores?.candidate || !scores.current) return LEARNING_FAILED;
  const newest = scores.new.yes + scores.new.no;
  const candidate = `${scores.candidate.yes}/${scores.new.yes} «ναι» και ${scores.candidate.no}/${scores.new.no} «όχι»`;
  const current = `${scores.current.yes}/${scores.new.yes} και ${scores.current.no}/${scores.new.no}`;
  return round.reason === "guard"
    ? `Κράτησα το τρέχον μοντέλο: στις ${newest} νεότερες απαντήσεις σου το νέο βρίσκει ${candidate}, το τρέχον ${current}.`
    : `Νέο μοντέλο από ${round.verdicts} απαντήσεις σε ${round.tracks} tracks. Στις ${newest} νεότερες απαντήσεις σου βρίσκει ${candidate}· το τρέχον ${current}.`;
}

type Notice = { id?: string; action?: { label: string; onClick: () => void } };
export type AnswerDropIo = {
  api: Pick<typeof api, "setDropVerdict" | "deleteDropVerdict" | "adoptDropModel">;
  refreshStructures(ids?: readonly number[]): void;
  toast: { success(message: string, notice?: Notice): void; error(message: string): void };
};
const liveIo: AnswerDropIo = { api, refreshStructures, toast };
const VERDICT_FAILED = "Η απάντηση δεν αποθηκεύτηκε.";
const ANSWER_NOTE: Record<CountsAs, string> = {
  trainable: "",
  waiting: " · θα μετρήσει στη μάθηση μετά από νέα ανάλυση του track",
  override_only: " · ισχύει μόνο για αυτό το track",
};
// A newer click invalidates the old undo even if its answer is still in flight.
let latestAnswer: symbol | undefined;

async function writeAnswer(trackId: number, start: number, verdict: boolean | null, io: AnswerDropIo): Promise<DropVerdictResult | null> {
  if (verdict === null) {
    await io.api.deleteDropVerdict(trackId, start);
    io.refreshStructures([trackId]);
    return null;
  }
  const result = await io.api.setDropVerdict(trackId, start, verdict);
  io.refreshStructures([trackId]);
  return result;
}

function showRound(round: DropLearningRound, io: AnswerDropIo): void {
  const action = round.state === "proposed" ? { label: "Χρήση", onClick: async () => {
    try {
      await io.api.adoptDropModel(round.id);
      io.refreshStructures();
    } catch (error) {
      io.toast.error(error instanceof Error && errorStatus(error) !== undefined ? error.message : LEARNING_FAILED);
    }
  } } : undefined;
  io.toast.success(trainingText(round), { action });
}

export async function answerDrop(trackId: number, target: DropVerdictTarget, verdict: boolean | null, io: AnswerDropIo = liveIo): Promise<void> {
  const answer = Symbol();
  latestAnswer = answer;
  try {
    const result = await writeAnswer(trackId, target.start_s, verdict, io);
    if (latestAnswer === answer) {
      const time = formatClock(target.start_s);
      const message = result
        ? `Drop στο ${time}: ${verdict ? "ναι" : "όχι"}${ANSWER_NOTE[result.verdict.counts_as]}`
        : `Η απάντηση για το ${time} σβήστηκε`;
      io.toast.success(message, { id: "drop-verdict", action: { label: "Αναίρεση", onClick: async () => {
        if (latestAnswer !== answer) return;
        latestAnswer = undefined;
        try {
          const restored = await writeAnswer(trackId, target.start_s, target.verdict, io);
          if (restored?.training) showRound(restored.training, io);
        } catch { io.toast.error(VERDICT_FAILED); }
      } } });
    }
    if (result?.training) showRound(result.training, io);
  } catch { io.toast.error(VERDICT_FAILED); }
}
