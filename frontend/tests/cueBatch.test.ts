// «Κράτα τα cues όλης της λίστας…» (lib/cueBatch.ts): the count, the write and the undo of a whole list's suggested
// cues, on a stub io over hand-built tracks and an in-memory pad storage.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  batchConfirm, batchDoneText, batchFailedText, batchNothingText, batchProgressText, batchUndoFailedText, batchUndoText,
  forgetCueBatchTracks, getLastCueBatch, planBatch, planTrack, runBatch, setLastCueBatch, undoBatch,
  type BatchCounts, type BatchIo, type BatchPlan, type KeptCue,
} from "../src/lib/cueBatch";
import { loadCuePadSlots, saveCuePadSlots } from "../src/lib/cuePads";
import { buildBeatGrid } from "../src/lib/beatGrid";
import { cueSuggestions, DEFAULT_CUE_RULES, type TrackStructure } from "../src/lib/trackStructure";
import type { BeatGridDto, Track, TrackCue } from "../src/lib/types";

// 150 BPM, beat 0 at 0:00: 64-beat intro, bass, a 16-bar break, bass, an outro (as tests/prepQueue.test.ts).
const PERIOD = 0.4;
const at = (beat: number) => beat * PERIOD;
const structure: TrackStructure = {
  track_id: 0, version: 4, quality: 0.9,
  sections: [
    { start_s: at(0), beats: 64, bass: false, level: 0.3 },
    { start_s: at(64), beats: 128, bass: true, level: 0.9 },
    { start_s: at(192), beats: 64, bass: false, level: 0.4 },
    { start_s: at(256), beats: 128, bass: true, level: 0.9 },
    { start_s: at(384), beats: 64, bass: false, level: 0.3 },
  ],
  anchors: [at(64), at(256)],
  phrases: [],
};
const DURATION = at(448);
const dto = (downbeat_confidence: number | null, anchor_s = 0): BeatGridDto =>
  ({ bpm: 150, straight: true, anchor_s, first_downbeat_index: null, beats: null, source: "cratemind", downbeat_confidence });
const sure = buildBeatGrid(dto(0.9), null, null, null)!;
const points = cueSuggestions(structure, sure, DURATION);   // pads 5–8
const track = (id: number, over: Partial<Track> = {}) => ({ id, title: `T${id}`, artist: "A", file_name: `${id}.mp3`, duration: DURATION, ...over }) as Track;
const cue = (trackId: number, id: number, ms: number, over: Partial<TrackCue> = {}): TrackCue =>
  ({ id, track_id: trackId, position_ms: ms, kind: "cue", label: null, created_at: "", updated_at: "", ...over });

type Read = "grid" | "downbeat" | "structure" | "cues";
interface Rec { dto: BeatGridDto | null; downbeat: number | null; structure: TrackStructure | null; cues: TrackCue[]; fail?: Read; failDelete?: boolean }

function stub(records: Record<number, Rec>) {
  const values = new Map<string, string>();
  const storage = { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => { values.set(k, v); } };
  const creates: { trackId: number; input: unknown }[] = [];
  const deletes: { trackId: number; cueId: number }[] = [];
  let nextId = 1000;
  const read = <T>(id: number, what: Read, value: () => T) => (records[id].fail === what ? Promise.reject(new Error("read failed")) : Promise.resolve(value()));
  const io: BatchIo = {
    grid: id => read(id, "grid", () => records[id].dto),
    downbeat: id => read(id, "downbeat", () => records[id].downbeat),
    structure: id => read(id, "structure", () => records[id].structure),
    cues: id => read(id, "cues", () => [...records[id].cues]),
    cached: id => records[id].cues,
    createCue: async (trackId, input) => {
      creates.push({ trackId, input });
      const made = cue(trackId, nextId++, input.position_ms, { kind: input.kind, label: input.label ?? null });
      records[trackId].cues = [...records[trackId].cues, made];
      return made;
    },
    deleteCue: async (trackId, cueId) => {
      if (records[trackId].failDelete) throw new Error("delete failed");
      deletes.push({ trackId, cueId });
      records[trackId].cues = records[trackId].cues.filter(c => c.id !== cueId);
    },
    storage,
  };
  return { io, storage, creates, deletes, records };
}
const rec = (over: Partial<Rec> = {}): Rec => ({ dto: dto(0.9), downbeat: null, structure, cues: [], ...over });
const keepRec = () => rec({ downbeat: at(64) });   // the user's own bar line on the first bass

describe("what each track of the list gets", () => {
  test("keep: the user's bar line, or a sure one with the bass on the 1", async () => {
    const { io } = stub({ 1: keepRec(), 2: rec() });
    for (const id of [1, 2]) {
      const plan = await planTrack(io, track(id), DEFAULT_CUE_RULES);
      expect(plan.verdict).toBe("keep");
      expect(plan.keep.map(s => s.slot)).toEqual([4, 5, 6, 7]);
    }
  });
  test("wait: a guessed bar line, or a sure one with the first bass off the 1", async () => {
    const { io } = stub({ 1: rec({ dto: dto(0.3) }), 2: rec({ dto: dto(0.9, PERIOD) }) });
    for (const id of [1, 2]) {
      const plan = await planTrack(io, track(id), DEFAULT_CUE_RULES);
      expect(plan.verdict).toBe("wait");
      expect(plan.keep).toEqual([]);
    }
  });
  test("none: no structure, an unsure one, no grid, or only an estimate from the BPM", async () => {
    const { io } = stub({ 1: rec({ structure: null }), 2: rec({ structure: { ...structure, quality: 0.5 } }), 3: rec({ dto: null }), 4: rec({ dto: null }) });
    for (const [id, over] of [[1, {}], [2, {}], [3, {}], [4, { bpm: 150 }]] as const) {
      expect((await planTrack(io, track(id, over), DEFAULT_CUE_RULES)).verdict).toBe("none");
    }
  });
  test("have: every pad 5–8 holds a cue, or a cue sits within a beat of each point", async () => {
    const taken = [cue(1, 11, 1000), cue(1, 12, 2000), cue(1, 13, 3000), cue(1, 14, 4000)];
    const near = points.map((p, i) => cue(2, 21 + i, Math.round(p.time_s * 1000) + 100));
    const s = stub({ 1: { ...keepRec(), cues: taken }, 2: { ...keepRec(), cues: near } });
    saveCuePadSlots(s.storage, 1, [null, null, null, null, 11, 12, 13, 14]);
    expect((await planTrack(s.io, track(1), DEFAULT_CUE_RULES)).verdict).toBe("have");
    expect((await planTrack(s.io, track(2), DEFAULT_CUE_RULES)).verdict).toBe("have");
  });
  test("unknown for each of the four reads failing, never none", async () => {
    for (const fail of ["grid", "downbeat", "structure", "cues"] as const) {
      const { io } = stub({ 1: rec({ fail, structure: null }) });
      const plan = await planTrack(io, track(1), DEFAULT_CUE_RULES);
      expect(plan).toEqual({ trackId: 1, verdict: "unknown", keep: [], cues: [] });
    }
  });
});

describe("the count", () => {
  test("counts per verdict, sums the cues and lists the keep tracks in order", async () => {
    const { io } = stub({ 1: rec(), 2: rec({ dto: dto(0.3) }), 3: rec({ structure: null }), 4: keepRec(), 5: rec({ fail: "cues" }), 6: keepRec() });
    const progress: [number, number][] = [];
    const plan = await planBatch(io, [1, 2, 3, 4, 5, 6].map(id => track(id)), DEFAULT_CUE_RULES, { onProgress: (d, t) => progress.push([d, t]) });
    expect(plan.counts).toEqual({ keep: 3, wait: 1, none: 1, have: 0, unknown: 1 });
    expect(plan.cues).toBe(12);
    expect(plan.tracks.map(t => t.id)).toEqual([1, 4, 6]);
    expect(plan.stopped).toBe(false);
    expect(progress).toEqual([[4, 6], [6, 6]]);
  });
  test("the rules of the count shape it: a point switched off is not counted", async () => {
    const { io } = stub({ 1: rec() });
    const plan = await planBatch(io, [track(1)], { off: new Set(["break"]), preDropBars: 8 });
    expect(plan.cues).toBe(3);
  });
  test("stops on an aborted signal, also during the last chunk", async () => {
    const records = Object.fromEntries([1, 2, 3, 4, 5, 6].map(id => [id, rec()]));
    const { io } = stub(records);
    const before = new AbortController();
    before.abort();
    const none = await planBatch(io, [1, 2, 3, 4, 5, 6].map(id => track(id)), DEFAULT_CUE_RULES, { signal: before.signal });
    expect(none.stopped).toBe(true);
    expect(none.counts.keep).toBe(0);
    const late = new AbortController();
    const partial = await planBatch(io, [1, 2, 3, 4, 5, 6].map(id => track(id)), DEFAULT_CUE_RULES, { signal: late.signal, onProgress: d => { if (d === 4) late.abort(); } });
    expect(partial.stopped).toBe(true);
    expect(partial.counts.keep).toBe(4);
    const last = new AbortController();
    const whole = await planBatch(io, [1, 2].map(id => track(id)), DEFAULT_CUE_RULES, { signal: last.signal, onProgress: () => last.abort() });
    expect(whole.counts.keep).toBe(2);
    expect(whole.stopped).toBe(true);
  });
});

describe("the write", () => {
  test("creates only for keep tracks, ordinary cues on each suggestion's own pad", async () => {
    const { io, storage, creates, records } = stub({ 1: rec(), 2: rec({ dto: dto(0.3) }), 3: keepRec() });
    const result = await runBatch(io, [1, 2, 3].map(id => track(id)), DEFAULT_CUE_RULES);
    expect(new Set(creates.map(c => c.trackId))).toEqual(new Set([1, 3]));
    expect(creates.filter(c => c.trackId === 1).map(c => c.input)).toEqual(points.map(p => ({ position_ms: Math.round(p.time_s * 1000), kind: "cue", label: p.label })));
    expect(result.kept).toHaveLength(8);
    expect(result.tracks).toBe(2);
    expect(result.failed).toBe(0);
    expect(result.stopped).toBe(false);
    for (const id of [1, 3]) {
      const slots = loadCuePadSlots(storage, id, records[id].cues);
      for (const k of result.kept.filter(k => k.trackId === id)) expect(slots[k.slot]).toBe(k.cue.id);
    }
  });
  test("a track with two saved cues and no saved layout keeps them on pads 1–2", async () => {
    const { io, storage, records } = stub({ 1: { ...rec(), cues: [cue(1, 5, 500), cue(1, 6, 1500)] } });
    await runBatch(io, [track(1)], DEFAULT_CUE_RULES);
    const slots = loadCuePadSlots(storage, 1, records[1].cues);
    expect(slots.slice(0, 2)).toEqual([5, 6]);
    expect(slots.slice(4).every(id => id != null && id >= 1000)).toBe(true);
  });
  test("a track that stopped being keep between the count and the write gets nothing", async () => {
    const s = stub({ 1: rec(), 2: rec() });
    const plan = await planBatch(s.io, [track(1), track(2)], DEFAULT_CUE_RULES);
    s.records[2].dto = dto(0.3);   // the bar line turned into a guess meanwhile
    await runBatch(s.io, plan.tracks, DEFAULT_CUE_RULES);
    expect(s.creates.every(c => c.trackId === 1)).toBe(true);
  });
  test("an abort after a track writes nothing later and returns what was kept", async () => {
    const { io, creates } = stub({ 1: rec(), 2: rec(), 3: rec() });
    const abort = new AbortController();
    const result = await runBatch(io, [1, 2, 3].map(id => track(id)), DEFAULT_CUE_RULES, { signal: abort.signal, onProgress: d => { if (d === 1) abort.abort(); } });
    expect(result.stopped).toBe(true);
    expect(result.kept.map(k => k.trackId)).toEqual([1, 1, 1, 1]);
    expect(creates.every(c => c.trackId === 1)).toBe(true);
  });
});

describe("the undo", () => {
  async function written() {
    const s = stub({ 1: rec(), 2: rec() });
    const result = await runBatch(s.io, [track(1), track(2)], DEFAULT_CUE_RULES);
    return { ...s, kept: result.kept };
  }
  test("removes the exact matches; a moved or renamed cue stays, a deleted one is skipped", async () => {
    const { io, kept, records, storage } = await written();
    const mine = kept.filter(k => k.trackId === 1);
    const [moved, renamed, gone] = mine;
    records[1].cues = records[1].cues
      .map(c => (c.id === moved.cue.id ? { ...c, position_ms: c.position_ms + 400 } : c.id === renamed.cue.id ? { ...c, label: "Mine" } : c))
      .filter(c => c.id !== gone.cue.id);
    const result = await undoBatch(io, kept);
    expect(result).toEqual({ removed: 5, changed: 2, failed: 0, left: [] });
    expect(records[1].cues.map(c => c.id).sort()).toEqual([moved.cue.id, renamed.cue.id].sort());
    expect(records[2].cues).toEqual([]);
    expect(loadCuePadSlots(storage, 2, records[2].cues).every(id => id == null)).toBe(true);
  });
  test("a pad given another cue since is not emptied", async () => {
    const { io, kept, records, storage } = await written();
    const entry = kept.find(k => k.trackId === 1 && k.slot === 4)!;
    records[1].cues = [...records[1].cues, cue(1, 77, 1234)];
    const slots = loadCuePadSlots(storage, 1, records[1].cues);
    slots[slots.indexOf(77)] = null;
    slots[4] = 77;
    saveCuePadSlots(storage, 1, slots);
    await undoBatch(io, [entry]);
    expect(loadCuePadSlots(storage, 1, records[1].cues)[4]).toBe(77);
    expect(records[1].cues.some(c => c.id === entry.cue.id)).toBe(false);
  });
  test("a failed read or delete keeps the entries for another try", async () => {
    const { io, kept, records } = await written();
    records[1].fail = "cues";
    records[2].failDelete = true;
    const result = await undoBatch(io, kept);
    expect(result.removed).toBe(0);
    expect(result.failed).toBe(8);
    expect(result.left).toHaveLength(8);
  });
  test("an abort before a track leaves its entries untouched and counted nowhere", async () => {
    const { io, kept, records } = await written();
    const abort = new AbortController();
    const result = await undoBatch(io, kept, { signal: abort.signal, onProgress: () => abort.abort() });
    expect(result).toEqual({ removed: 4, changed: 0, failed: 0, left: kept.filter(k => k.trackId === 2) });
    expect(records[2].cues).toHaveLength(4);
  });
  test("a removal drops the removed tracks' entries, and an empty list becomes nothing", () => {
    const k = (trackId: number): KeptCue => ({ trackId, slot: 4, cue: cue(trackId, trackId * 10, 1000) });
    setLastCueBatch({ title: "Set «X»", kept: [k(1), k(2), k(2)] });
    forgetCueBatchTracks([2]);
    expect(getLastCueBatch()).toEqual({ title: "Set «X»", kept: [k(1)] });
    forgetCueBatchTracks([1]);
    expect(getLastCueBatch()).toBeNull();
    forgetCueBatchTracks([1]);
    expect(getLastCueBatch()).toBeNull();
  });
});

describe("the words", () => {
  const counts = (over: Partial<BatchCounts> = {}): BatchCounts => ({ keep: 0, wait: 0, none: 0, have: 0, unknown: 0, ...over });
  const plan = (cues: number, keepTracks: number, over: Partial<BatchCounts> = {}): BatchPlan =>
    ({ counts: counts({ keep: keepTracks, ...over }), cues, tracks: Array.from({ length: keepTracks }, (_, i) => track(i + 1)), stopped: false });
  test("the confirmation", () => {
    const many = batchConfirm(plan(212, 61, { wait: 14, none: 380, have: 40, unknown: 5 }), false, false);
    expect(many.title).toBe("Κράτημα των προτεινόμενων cues");
    expect(many.button).toBe("Κράτα 212 cues");
    expect(many.text).toBe("Θα αποθηκευτούν 212 cues σε 61 κομμάτια, μόνο σε άδεια pads 5–8. Κανένα υπάρχον cue δεν αλλάζει και τίποτα δεν γράφεται στα αρχεία.");
    expect(many.linesTitle).toBe("Τα υπόλοιπα κομμάτια");
    expect(many.lines).toEqual([
      "Περιμένουν την αρχή του bar: 14", "Χωρίς προτάσεις από τη δομή: 380",
      "Δεν έχουν κάτι να κρατηθεί (τα pads ή τα σημεία έχουν ήδη cue): 40", "Άγνωστο (δεν διαβάστηκαν): 5",
    ]);
    expect(many.note).toBe("Η «Αναίρεση» αφαιρεί μόνο τα cues αυτής της ενέργειας και ισχύει όσο μένει ανοιχτή η εφαρμογή.");
    const one = batchConfirm(plan(1, 1, { none: 3 }), true, true);
    expect(one.button).toBe("Κράτα 1 cue");
    expect(one.text).toBe("Θα αποθηκευτεί 1 cue σε 1 κομμάτι, μόνο σε άδεια pads 5–8. Κανένα υπάρχον cue δεν αλλάζει και τίποτα δεν γράφεται στα αρχεία.");
    expect(one.lines).toEqual(["Χωρίς προτάσεις από τη δομή: 3"]);
    expect(one.note).toBe("Η «Αναίρεση» αφαιρεί μόνο τα cues αυτής της ενέργειας και ισχύει όσο μένει ανοιχτή η εφαρμογή. Η αναίρεση του προηγούμενου μαζικού κρατήματος δεν θα είναι πια διαθέσιμη. Μόνο τα πρώτα 500 κομμάτια της λίστας.");
    const clean = batchConfirm(plan(8, 2), false, false);
    expect(clean.lines).toBeUndefined();
    expect(clean.linesTitle).toBeUndefined();
    expect(batchConfirm(plan(1234, 300), false, false).button).toBe("Κράτα 1.234 cues");
  });
  test("nothing to keep", () => {
    expect(batchNothingText(counts())).toBe("Κανένα προτεινόμενο cue για κράτημα σε αυτή τη λίστα.");
    expect(batchNothingText(counts({ wait: 14, unknown: 5 }))).toBe("Κανένα προτεινόμενο cue για κράτημα σε αυτή τη λίστα. 14 κομμάτια περιμένουν πρώτα την αρχή του bar. 5 κομμάτια δεν διαβάστηκαν.");
    expect(batchNothingText(counts({ wait: 1, unknown: 1 }))).toBe("Κανένα προτεινόμενο cue για κράτημα σε αυτή τη λίστα. 1 κομμάτι περιμένει πρώτα την αρχή του bar. 1 κομμάτι δεν διαβάστηκε.");
  });
  test("the end of the write", () => {
    const kept = (k: number) => Array.from({ length: k }, (_, i): KeptCue => ({ trackId: 1, slot: 4, cue: cue(1, i + 1, 1000) }));
    expect(batchDoneText({ kept: kept(212), failed: 0, tracks: 61, stopped: false })).toBe("Κρατήθηκαν 212 cues σε 61 κομμάτια");
    expect(batchDoneText({ kept: kept(1), failed: 0, tracks: 1, stopped: false })).toBe("Κρατήθηκε 1 cue σε 1 κομμάτι");
    expect(batchDoneText({ kept: kept(100), failed: 0, tracks: 30, stopped: true })).toBe("Διακόπηκε: κρατήθηκαν 100 cues σε 30 κομμάτια");
    expect(batchDoneText({ kept: [], failed: 0, tracks: 0, stopped: true })).toBe("Διακόπηκε: δεν κρατήθηκε κανένα cue.");
    expect(batchDoneText({ kept: [], failed: 0, tracks: 0, stopped: false })).toBe("Δεν κρατήθηκε κανένα cue: τα κομμάτια άλλαξαν στο μεταξύ.");
    expect(batchFailedText(1)).toBe("Ένα cue δεν αποθηκεύτηκε.");
    expect(batchFailedText(3)).toBe("3 cues δεν αποθηκεύτηκαν.");
  });
  test("the undo and the progress", () => {
    expect(batchUndoText({ removed: 208, changed: 0 })).toBe("Αφαιρέθηκαν 208 cues");
    expect(batchUndoText({ removed: 1, changed: 0 })).toBe("Αφαιρέθηκε 1 cue");
    expect(batchUndoText({ removed: 0, changed: 0 })).toBe("Τα cues είχαν ήδη αφαιρεθεί.");
    expect(batchUndoText({ removed: 0, changed: 1 })).toBe("Δεν αφαιρέθηκε κανένα cue · 1 έμεινε, γιατί άλλαξε στο μεταξύ");
    expect(batchUndoText({ removed: 208, changed: 4 })).toBe("Αφαιρέθηκαν 208 cues · 4 έμειναν, γιατί άλλαξαν στο μεταξύ");
    expect(batchUndoFailedText).toBe("Κάποια cues δεν αφαιρέθηκαν. Η «Αναίρεση» μένει για να δοκιμάσεις ξανά.");
    expect(batchProgressText("count", 120, 468)).toBe("Έλεγχος 120 από 468…");
    expect(batchProgressText("write", 40, 61)).toBe("Αποθήκευση 40 από 61…");
    expect(batchProgressText("undo", 10, 61)).toBe("Αναίρεση 10 από 61…");
  });
});

describe("the module writes only through its io", () => {
  test("no direct cue route, and the live store named only in liveBatchIo", () => {
    const src = readFileSync(new URL("../src/lib/cueBatch.ts", import.meta.url), "utf8");
    for (const call of ["api.createTrackCue", "api.deleteTrackCue", "api.updateTrackCue"]) expect(src).not.toContain(call);
    const start = src.indexOf("export function liveBatchIo");
    const end = src.indexOf("\n}\n", start);
    expect(start).toBeGreaterThan(0);
    const outside = src.slice(0, start) + src.slice(end);
    for (const name of ["preferenceStorage", "cachedTrackCues"]) {
      const lines = outside.split("\n").filter(line => line.includes(name));
      expect(lines.every(line => line.startsWith("import "))).toBe(true);
      expect(src.slice(start, end)).toContain(name);
    }
  });
});
