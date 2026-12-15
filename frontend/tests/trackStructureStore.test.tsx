import { afterEach, describe, expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import { api } from "../src/lib/api";
import { clearStructureCache, keptStructure, peekTrackStructure, refreshStructures, requestStructureSummaries, useDeckStructure, useStructureSummary, useTrackStructure, useTrackStructureState } from "../src/lib/trackStructureStore";
import type { StructureSection, StructureSummary, TrackStructure } from "../src/lib/trackStructure";

const sections: StructureSection[] = [{ start_s: 0.2, beats: 128, bass: false, level: 0.3 }, { start_s: 51.4, beats: 256, bass: true, level: 1 }];
const original = api.getTrackStructures;
const settle = () => new Promise(resolve => setTimeout(resolve, 120));
afterEach(() => { api.getTrackStructures = original; clearStructureCache(); });

// One row's entry, as the Library's «Κυματομορφή» cell reads it (effects do not run under renderToString, so nothing is asked).
function Row({ id }: { id: number }) {
  const summary = useStructureSummary(id);
  return <i>{summary === undefined ? "?" : summary ? "yes" : "none"}</i>;
}
function Probe({ ids }: { ids: number[] }) {
  return <span>{ids.map(id => <Row key={id} id={id} />)}</span>;
}

describe("structure summaries for the rows on screen", () => {
  test("a burst of rows is one request, and known tracks are not asked again", async () => {
    const calls: number[][] = [];
    api.getTrackStructures = async ids => { calls.push([...ids]); return { "1": { quality: 0.9, sections } } as Record<string, StructureSummary>; };
    requestStructureSummaries([1, 2]);
    requestStructureSummaries([2, 3]);
    await settle();
    expect(calls).toEqual([[1, 2, 3]]);
    expect(renderToString(<Probe ids={[1, 2, 4]} />)).toContain("<i>yes</i><i>none</i><i>?</i>");     // 2 has no structure; 4 was never asked
    requestStructureSummaries([1, 2, 3]);
    await settle();
    expect(calls.length).toBe(1);
  });
  test("more ids than the route takes go out in batches of 300", async () => {
    const sizes: number[] = [];
    api.getTrackStructures = async ids => { sizes.push(ids.length); return {}; };
    requestStructureSummaries(Array.from({ length: 650 }, (_, i) => i + 1));
    await settle();
    expect(sizes).toEqual([300, 300, 50]);
  });
  test("a failed request is not repeated on every scroll, and an analysis clears what is known", async () => {
    let calls = 0;
    api.getTrackStructures = async () => { calls += 1; throw new Error("offline"); };
    requestStructureSummaries([7]);
    await settle();
    requestStructureSummaries([7]);
    await settle();
    expect(calls).toBe(1);
    clearStructureCache();
    requestStructureSummaries([7]);
    await settle();
    expect(calls).toBe(2);
  });
});

describe("a full structure outside React", () => {
  const originalOne = api.getTrackStructure;
  afterEach(() => { api.getTrackStructure = originalOne; });
  function One({ id }: { id: number }) { return <span>{useTrackStructure(id) ? "yes" : "none"}</span>; }
  test("analysis replaces pending reads, and late pre-analysis results cannot replace version 5", async () => {
    const fresh: TrackStructure = { track_id: 84, version: 5, quality: 0.9, sections, anchors: [], phrases: [] };
    let resolveFull!: (s: TrackStructure) => void;
    let resolveBatch!: (s: Record<string, StructureSummary>) => void;
    api.getTrackStructure = () => new Promise(resolve => { resolveFull = resolve; });
    api.getTrackStructures = () => new Promise(resolve => { resolveBatch = resolve; });
    peekTrackStructure(84);
    requestStructureSummaries([84]);
    await settle();
    api.getTrackStructure = async () => fresh;
    api.getTrackStructures = async () => ({ "84": fresh });
    clearStructureCache();
    await settle();
    resolveFull({ ...fresh, version: 4 });
    resolveBatch({});
    await settle();
    expect(peekTrackStructure(84)).toBe(fresh);
    expect(renderToString(<Row id={84} />)).toContain("yes");
  });
  test("peek answers undefined while loading, then the value, on the request the hook shares", async () => {
    const full: TrackStructure = { track_id: 5, version: 1, quality: 0.9, sections, anchors: [51.4], phrases: [51.4] };
    const calls: number[] = [];
    api.getTrackStructure = async id => { calls.push(id); if (id !== 5) throw new Error("404"); return full; };
    expect(peekTrackStructure(5)).toBeUndefined();
    expect(peekTrackStructure(5)).toBeUndefined();
    expect(peekTrackStructure(6)).toBeUndefined();
    await settle();
    expect(peekTrackStructure(5)).toBe(full);
    expect(peekTrackStructure(6)).toBeNull();                   // none (or a failed request): not asked again
    expect(renderToString(<One id={5} />)).toContain("yes");
    expect(calls).toEqual([5, 6]);
  });
  test("the tri-state hook tells loading (undefined) from none (null); the decks' hook answers null for both", async () => {
    const full: TrackStructure = { track_id: 5, version: 1, quality: 0.9, sections, anchors: [51.4], phrases: [51.4] };
    api.getTrackStructure = async id => { if (id !== 5) throw new Error("404"); return full; };
    function State({ id }: { id: number | null }) {
      const value = useTrackStructureState(id);
      return <span>{value === undefined ? "loading" : value ? "yes" : "none"}</span>;
    }
    expect(renderToString(<State id={5} />)).toContain("loading");
    expect(renderToString(<One id={5} />)).toContain("none");
    expect(renderToString(<State id={null} />)).toContain("none");
    peekTrackStructure(5); peekTrackStructure(6);
    await settle();
    expect(renderToString(<State id={5} />)).toContain("yes");
    expect(renderToString(<State id={6} />)).toContain("none");
    expect(renderToString(<One id={5} />)).toContain("yes");
  });
});

describe("the decks' structure keeps the last one while an analysis's new answer is on its way", () => {
  const full: TrackStructure = { track_id: 5, version: 1, quality: 0.9, sections, anchors: [51.4], phrases: [51.4] };
  const other: TrackStructure = { ...full, quality: 0.5 };
  test("keptStructure: the same id keeps its value while the new one is undefined; a new defined value (null too) replaces it; another id never shows it", () => {
    let step = keptStructure(null, 5, undefined);
    expect(step.value).toBeUndefined();
    step = keptStructure(step.kept, 5, full);
    expect(step.value).toBe(full);
    step = keptStructure(step.kept, 5, undefined);       // the store asks again after an analysis
    expect(step.value).toBe(full);
    step = keptStructure(step.kept, 5, other);
    expect(step.value).toBe(other);
    step = keptStructure(step.kept, 5, null);            // a defined "none" replaces it
    expect(step.value).toBeNull();
    step = keptStructure(step.kept, 5, undefined);
    expect(step.value).toBeNull();
    step = keptStructure(keptStructure(null, 5, full).kept, 6, undefined);
    expect(step.value).toBeUndefined();
    expect(step.kept).toBeNull();
    expect(keptStructure(keptStructure(null, 5, full).kept, null, null)).toEqual({ kept: null, value: null });
  });
  test("useDeckStructure renders the store's value as useTrackStructureState does", async () => {
    const originalOne = api.getTrackStructure;
    api.getTrackStructure = async id => { if (id !== 5) throw new Error("404"); return full; };
    function Both({ id }: { id: number | null }) {
      const a = useTrackStructureState(id), b = useDeckStructure(id);
      const show = (v: TrackStructure | null | undefined) => (v === undefined ? "loading" : v ? "yes" : "none");
      return <span>{`${show(a)}|${show(b)}`}</span>;
    }
    try {
      expect(renderToString(<Both id={5} />)).toContain("loading|loading");
      expect(renderToString(<Both id={null} />)).toContain("none|none");
      peekTrackStructure(5); peekTrackStructure(6);
      await settle();
      expect(renderToString(<Both id={5} />)).toContain("yes|yes");
      expect(renderToString(<Both id={6} />)).toContain("none|none");
    } finally {
      api.getTrackStructure = originalOne;
    }
  });
});

describe("refreshing drop labels", () => {
  const originalOne = api.getTrackStructure;
  const full: TrackStructure = { track_id: 46, version: 7, quality: 0.9, sections, anchors: [51.4], phrases: [51.4] };
  const updated = { ...full, sections: [sections[0], { ...sections[1], drop_verdict: true }] };
  afterEach(() => { api.getTrackStructure = originalOne; });

  function Label() {
    const summary = useStructureSummary(full.track_id);
    return <span>{summary ? (summary.sections[1].drop_verdict ? "Drop" : "Groove") : "?"}</span>;
  }

  test("keeps both cached values during the refresh, replaces both on arrival, keeps them on failure", async () => {
    api.getTrackStructure = async () => full;
    api.getTrackStructures = async () => ({ [full.track_id]: full });
    peekTrackStructure(full.track_id);
    requestStructureSummaries([full.track_id]);
    await settle();
    expect(peekTrackStructure(full.track_id)).toBe(full);
    expect(renderToString(<Label />)).toBe("<span>Groove</span>");

    const pendingFull = Promise.withResolvers<TrackStructure>();
    const pendingBatch = Promise.withResolvers<Record<string, StructureSummary>>();
    api.getTrackStructure = () => pendingFull.promise;
    api.getTrackStructures = () => pendingBatch.promise;
    refreshStructures([full.track_id]);
    expect(peekTrackStructure(full.track_id)).toBe(full);
    expect(renderToString(<Label />)).toBe("<span>Groove</span>");
    pendingFull.resolve(updated);
    pendingBatch.resolve({ [full.track_id]: updated });
    await settle();
    expect(peekTrackStructure(full.track_id)).toBe(updated);
    expect(renderToString(<Label />)).toBe("<span>Drop</span>");

    api.getTrackStructure = async () => { throw new Error("offline"); };
    api.getTrackStructures = async () => { throw new Error("offline"); };
    refreshStructures([full.track_id]);
    await settle();
    expect(peekTrackStructure(full.track_id)).toBe(updated);
    expect(renderToString(<Label />)).toBe("<span>Drop</span>");
  });

  test("a global refresh supersedes requests made before the switch even when nothing is cached", async () => {
    const oldFull = Promise.withResolvers<TrackStructure>();
    const oldBatch = Promise.withResolvers<Record<string, StructureSummary>>();
    api.getTrackStructure = () => oldFull.promise;
    api.getTrackStructures = () => oldBatch.promise;
    expect(peekTrackStructure(full.track_id)).toBeUndefined();
    requestStructureSummaries([full.track_id]);
    await settle();
    expect(renderToString(<Label />)).toBe("<span>?</span>");

    api.getTrackStructure = async () => updated;
    api.getTrackStructures = async () => ({ [full.track_id]: updated });
    refreshStructures();
    await settle();
    oldFull.resolve(full);
    oldBatch.resolve({ [full.track_id]: full });
    await settle();
    expect(peekTrackStructure(full.track_id)).toBe(updated);
    expect(renderToString(<Label />)).toBe("<span>Drop</span>");
  });
});
