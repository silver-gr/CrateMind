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

describe("a value set from the selection menu (applyBulkProfile)", () => {
  type Call = [string, string, unknown];
  const notifier = () => {
    const calls: Call[] = [];
    return { calls, notify: { success: (m: string, o: unknown) => { calls.push(["success", m, o]); }, error: (m: string) => { calls.push(["error", m, undefined]); } } };
  };

  test("one real write of the selected ids, the bar's toast with the value as its line and «Αναίρεση», then the list", async () => {
    const { calls, notify } = notifier();
    const sent: unknown[] = [];
    const order: string[] = [];
    const { applyBulkProfile } = await import("../src/lib/bulkUndo");
    await applyBulkProfile([9, 3, 5], { personal_status: "weapon" }, "Κατάσταση: Banger", () => { order.push("after"); },
      async body => { sent.push(body); return { updated: 3, matched: 3, replaced: 0, dry_run: false, batch_id: 41, changed: 2 }; },
      notify, () => order.push("facets"));
    expect(sent).toEqual([{ track_ids: [3, 5, 9], profile: { personal_status: "weapon" }, dry_run: false }]);
    expect(calls).toHaveLength(1);
    const [kind, message, options] = calls[0] as [string, string, { description: string; duration: number; action: { label: string } }];
    expect([kind, message]).toEqual(["success", "Ενημερώθηκαν 2 κομμάτια"]);
    expect(options.description).toBe("Κατάσταση: Banger");
    expect(options.duration).toBe(BULK_UNDO_MS);
    expect(options.action.label).toBe("Αναίρεση");
    expect(order).toEqual(["facets", "after"]);
  });

  test("a write that changed nothing has no «Αναίρεση»; a refusal shows the server's words and reloads nothing", async () => {
    const { applyBulkProfile } = await import("../src/lib/bulkUndo");
    const quiet = notifier();
    await applyBulkProfile([1], { energy: 6 }, "Ενέργεια: Ροή", () => {},
      async () => ({ updated: 1, matched: 1, replaced: 0, dry_run: false, batch_id: null, changed: 0 }), quiet.notify, () => {});
    expect(quiet.calls).toEqual([["success", "Δεν άλλαξε κανένα κομμάτι: είχαν ήδη αυτές τις τιμές.", { description: "Ενέργεια: Ροή" }]]);
    const refused = notifier();
    let reloaded = false;
    await applyBulkProfile([1], { set_role: "peak" }, "x", () => { reloaded = true; },
      async () => { throw new Error("Ο ρόλος πρέπει να είναι ένας από τους: άνοιγμα, γέφυρα, ανάσα, κλείσιμο."); }, refused.notify, () => {});
    expect(refused.calls[0][0]).toBe("error");
    expect(reloaded).toBe(false);
  });
});
