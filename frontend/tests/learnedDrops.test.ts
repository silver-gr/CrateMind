import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { api } from "../src/lib/api";
import { answerDrop, followLearnedDrops, learnedDropsOn, trainingText, verdictTarget, type AnswerDropIo, type DropLearningRound } from "../src/lib/learnedDrops";
import { DEFAULT_PREFS, getPref, setPref } from "../src/lib/prefs";
import { setLearnedDrops, type StructureSection, type TrackStructure } from "../src/lib/trackStructure";

function measured(sections: StructureSection[]): TrackStructure {
  return { track_id: 7, version: 5, quality: 0.9, sections, anchors: [], phrases: [] };
}

describe("where an answer can be given", () => {
  const sections: StructureSection[] = [
    { start_s: 0, beats: 16, bass: false, level: 0.3 },
    { start_s: 8, beats: 16, bass: true, level: 0.8, role: "groove", drop_verdict: false },
    { start_s: 16, beats: 16, bass: false, level: 0.3 },
    { start_s: 24, beats: 16, bass: true, level: 0.5, kind: "buildup" },
    { start_s: 32, beats: 32, bass: true, level: 0.8, drop_verdict: true },
  ];
  const structure = measured(sections);

  test("targets the main section with the lane's v5 name and the current answer", () => {
    const first = { section: 1, start_s: 8, called: "Groove", verdict: false };
    expect(verdictTarget(structure, 9)).toEqual(first);
    expect(verdictTarget(structure, 7.5)).toEqual(first);
    expect(verdictTarget(structure, 32)).toEqual({ section: 4, start_s: 32, called: "Drop", verdict: true });
  });

  test("refuses an intro, break, measured build-up, missing structure and invalid position", () => {
    for (const position of [3, 7.49, 18, 30, NaN, Infinity]) expect(verdictTarget(structure, position)).toBeNull();
    expect(verdictTarget(null, 9)).toBeNull();
    expect(verdictTarget(measured([]), 9)).toBeNull();
  });

  type EntranceVector = { name: string; sections: StructureSection[]; candidates: number[] };
  const vectors: EntranceVector[] = JSON.parse(readFileSync(new URL("../../backend/tests/fixtures/twins/entrance_candidates.json", import.meta.url), "utf8"));
  for (const { name, sections, candidates } of vectors) {
    test(name, () => {
      const structure = measured(sections);
      for (const [index, section] of sections.entries()) {
        const target = verdictTarget(structure, section.start_s);
        if (section.bass && section.kind !== "buildup") expect(target?.section).toBe(index);
        else expect(target).toBeNull();
      }
      for (const index of candidates) expect(verdictTarget(structure, sections[index].start_s)?.section).toBe(index);
    });
  }
});

test("the structure URLs opt in only while learned drops is on", async () => {
  const realFetch = globalThis.fetch;
  const paths: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    paths.push(String(input));
    return Response.json({});
  }) as typeof fetch;
  try {
    expect(DEFAULT_PREFS.learnedDrops).toBe(false);
    await api.getTrackStructure(7);
    await api.getTrackStructures([7, 9]);
    setLearnedDrops(true);
    await api.getTrackStructure(7);
    await api.getTrackStructures([7, 9]);
    expect(paths).toEqual([
      "/api/tracks/7/structure", "/api/tracks/structures?ids=7,9",
      "/api/tracks/7/structure?drops=learned", "/api/tracks/structures?ids=7,9&drops=learned",
    ]);
  } finally { globalThis.fetch = realFetch; }
});

test("followLearnedDrops sets the initial preference and refreshes only for a change to it", () => {
  const original = getPref("learnedDrops");
  const density = getPref("density");
  const refreshes: boolean[] = [];
  setPref("learnedDrops", true);
  const stop = followLearnedDrops(() => refreshes.push(learnedDropsOn()));
  try {
    expect(learnedDropsOn()).toBe(true);
    expect(refreshes).toEqual([]);
    setPref("density", density === "comfortable" ? "compact" : "comfortable");
    setPref("learnedDrops", true);
    expect(refreshes).toEqual([]);
    setPref("learnedDrops", false);
    setPref("learnedDrops", true);
    expect(refreshes).toEqual([false, true]);
  } finally {
    stop();
    setPref("density", density);
    setPref("learnedDrops", original);
  }
});

const proposal: DropLearningRound = {
  id: 2, created_at: "2026-12-15T00:00:00", trained_through: 50, verdicts: 50, tracks: 31,
  state: "proposed", reason: null, adopted: false,
  scores: { all: { yes: 10, no: 40 }, new: { yes: 5, no: 20 }, candidate: { yes: 4, no: 18 }, current: { yes: 2, no: 19 } },
};

test("the proposal and the refusal compare both models on the same newest answers", () => {
  expect(trainingText(proposal)).toBe(
    "Νέο μοντέλο από 50 απαντήσεις σε 31 tracks. Στις 25 νεότερες απαντήσεις σου βρίσκει 4/5 «ναι» και 18/20 «όχι»· το τρέχον 2/5 και 19/20.",
  );
  expect(trainingText({ ...proposal, state: "not_adopted", reason: "guard" })).toBe(
    "Κράτησα το τρέχον μοντέλο: στις 25 νεότερες απαντήσεις σου το νέο βρίσκει 4/5 «ναι» και 18/20 «όχι», το τρέχον 2/5 και 19/20.",
  );
});

test("a new answer replaces the old undo, and undo restores the frozen previous answer", async () => {
  const writes: [number, number, boolean | null][] = [];
  const refreshes: (readonly number[] | undefined)[] = [];
  const notices: { message: string; id?: string; action?: { label: string; onClick: () => void } }[] = [];
  const io: AnswerDropIo = {
    api: {
      async setDropVerdict(id, start_s, verdict) {
        writes.push([id, start_s, verdict]);
        return { verdict: { start_s, verdict, counts_as: "waiting" }, training: null };
      },
      async deleteDropVerdict(id, start_s) { writes.push([id, start_s, null]); return { removed: true }; },
      async adoptDropModel() { throw new Error("unexpected adoption"); },
    },
    refreshStructures: ids => { refreshes.push(ids); },
    toast: { success: (message, options) => { notices.push({ message, ...options }); }, error: message => { throw new Error(message); } },
  };
  const target = { section: 2, start_s: 151, called: "Groove", verdict: false };
  await answerDrop(7, target, true, io);
  await answerDrop(7, { ...target, verdict: true }, null, io);
  expect(notices.map(({ message, id, action }) => [message, id, action?.label])).toEqual([
    ["Drop στο 2:31: ναι · θα μετρήσει στη μάθηση μετά από νέα ανάλυση του track", "drop-verdict", "Αναίρεση"],
    ["Η απάντηση για το 2:31 σβήστηκε", "drop-verdict", "Αναίρεση"],
  ]);
  await notices[0].action?.onClick();
  await notices[1].action?.onClick();
  expect(writes).toEqual([[7, 151, true], [7, 151, null], [7, 151, true]]);
  expect(refreshes).toEqual([[7], [7], [7]]);
});
