import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { BULK_UNDO_MS, bulkAppliedText, bulkUndoneText, undoBulkEdit } from "../src/lib/bulkUndo";
import { stillShown } from "../src/lib/selection";
import type { BatchUndoResult } from "../src/lib/types";

const result = (restored: number, kept: number): BatchUndoResult =>
  ({ batch_id: 7, restored, kept, changes: [], tag_track_ids: [] });

function recorder() {
  const calls: [string, string, unknown][] = [];
  const say = (kind: string) => (message: string, options: unknown) => { calls.push([kind, message, options]); };
  return { calls, notify: { loading: say("loading"), success: say("success"), error: say("error") } };
}

describe("bulk edit undo", () => {
  test("the words: tracks put back, and tracks where a later change stayed", () => {
    expect(bulkAppliedText(1)).toBe("Ενημερώθηκε 1 κομμάτι");
    expect(bulkAppliedText(20000)).toBe("Ενημερώθηκαν 20.000 κομμάτια");
    expect(bulkAppliedText(0)).toBe("Δεν άλλαξε κανένα κομμάτι: είχαν ήδη αυτές τις τιμές.");
    expect(bulkUndoneText(result(1, 0))).toEqual({ message: "Αναιρέθηκε η μαζική αλλαγή σε 1 κομμάτι" });
    expect(bulkUndoneText(result(1200, 0))).toEqual({ message: "Αναιρέθηκε η μαζική αλλαγή σε 1.200 κομμάτια" });
    expect(bulkUndoneText(result(3, 1)).description).toBe("Σε 1 κομμάτι κάποιες τιμές έμειναν όπως είναι, γιατί άλλαξαν μετά.");
    expect(bulkUndoneText(result(3, 2)).description).toBe("Σε 2 κομμάτια κάποιες τιμές έμειναν όπως είναι, γιατί άλλαξαν μετά.");
    expect(bulkUndoneText(result(0, 4))).toEqual({ message: "Δεν αναιρέθηκε τίποτα: οι τιμές έχουν αλλάξει από τότε." });
  });

  test("one request, one toast, then the vocabularies and the caller's list follow", async () => {
    const { calls, notify } = recorder();
    const order: string[] = [];
    const sent: number[] = [];
    await undoBulkEdit(
      7,
      () => { order.push("after"); },
      async id => { sent.push(id); return result(2, 1); },
      notify,
      () => { order.push("facets"); },
    );
    expect(sent).toEqual([7]);
    expect(order).toEqual(["facets", "after"]);
    expect(calls.map(call => call[0])).toEqual(["loading", "success"]);
    expect(calls[1][1]).toBe("Αναιρέθηκε η μαζική αλλαγή σε 2 κομμάτια");
    expect(calls.every(call => (call[2] as { id: string }).id === "bulk-undo-7")).toBe(true);
  });

  test("an undo that put nothing back reloads nothing", async () => {
    const { calls, notify } = recorder();
    let followed = 0;
    await undoBulkEdit(7, () => { followed += 1; }, async () => result(0, 3), notify, () => { followed += 1; });
    expect(followed).toBe(0);
    expect(calls[1][1]).toBe("Δεν αναιρέθηκε τίποτα: οι τιμές έχουν αλλάξει από τότε.");
  });

  test("a refusal shows the server's Greek words in the same toast and reloads nothing", async () => {
    const { calls, notify } = recorder();
    let followed = 0;
    await undoBulkEdit(7, () => { followed += 1; }, async () => { throw new Error("Αυτή η μαζική αλλαγή έχει ήδη αναιρεθεί."); }, notify, () => { followed += 1; });
    expect(followed).toBe(0);
    expect(calls[1]).toEqual(["error", "Αυτή η μαζική αλλαγή έχει ήδη αναιρεθεί.", { id: "bulk-undo-7" }]);
  });

  test("the bulk bar offers «Αναίρεση» only for a write that made a batch, and reloads through the page's latest callback", () => {
    const bar = readFileSync(new URL("../src/components/BulkTagBar.tsx", import.meta.url), "utf8");
    expect(bar).toContain('batchId == null ? undefined : {');
    expect(bar).toContain('action: { label: "Αναίρεση", onClick: () => void undoBulkEdit(batchId, () => applied.current(picked)) }');
    expect(bar).toContain("duration: BULK_UNDO_MS");
    // The edit counts the tracks it changed, as the undo does; an older backend without `changed` gives the scope.
    expect(bar).toContain("bulkAppliedText(result.changed ?? result.updated)");
    expect(BULK_UNDO_MS).toBeGreaterThanOrEqual(6000);
  });

  test("an undo selects again the rows that were selected at the edit, where the reloaded list still shows them", () => {
    const bar = readFileSync(new URL("../src/components/BulkTagBar.tsx", import.meta.url), "utf8");
    // Taken before the write, which clears the selection; every selected row, whatever the scope.
    expect(bar.indexOf("const picked = [...selectedIds];")).toBeGreaterThan(-1);
    expect(bar.indexOf("const picked = [...selectedIds];")).toBeLessThan(bar.indexOf("api.batchEdit(withDryRun(preview.request, false))"));
    const library = readFileSync(new URL("../src/pages/Library.tsx", import.meta.url), "utf8");
    expect(library).toContain("if (reselect?.length && rows) setSelectedIds(stillShown(reselect, rows));");
    expect([...stillShown([3, 1, 9], [{ id: 1 }, { id: 2 }, { id: 3 }])]).toEqual([3, 1]);
    expect(stillShown([5], []).size).toBe(0);
    expect(stillShown([], [{ id: 1 }]).size).toBe(0);
  });

  test("the undo route announces the fields put back and the tracks whose tags changed", () => {
    const api = readFileSync(new URL("../src/lib/api.ts", import.meta.url), "utf8");
    const body = api.slice(api.indexOf("undoBatchEdit:"), api.indexOf("trackCount:"));
    expect(body).toContain("/tracks/batch-profile/${batchId}/undo");
    expect(body).toContain("for (const { track_id, patch } of result.changes) announceProfile(track_id, patch);");
    expect(body).toContain("announceTrackTags(result.tag_track_ids);");
  });
});
