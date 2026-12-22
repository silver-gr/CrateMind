// Settings › Σύστημα › «Εισαγωγή metadata από JSON»: what the toast says after an import, and why one was refused.
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { toast } from "sonner";
import { importMetadataFile } from "../src/components/MetadataImportSettings";
import { api } from "../src/lib/api";
import { apiError, TASK_RESULT_TOAST } from "../src/lib/labels";

const file = (text = "{}") => ({ text: async () => text });
const said = (kind: { mock: { calls: unknown[][] } }) => {
  expect(kind.mock.calls).toHaveLength(1);
  expect(kind.mock.calls[0][1]).toEqual(TASK_RESULT_TOAST);
  return kind.mock.calls[0][0];
};
/** The backend's whole answer (services/legacy_import.py), of which the toast reads a part. */
const answer = (over: Record<string, unknown> = {}) => ({
  analysis_tracks: 12, matched_tracks: 40, profiles: 38, sets: 0, set_tracks: 0, set_transitions: 0,
  skipped_set_transitions: 0, skipped_tracks: 0, conflicts: [], ...over,
}) as unknown as Record<string, number>;

let request: ReturnType<typeof spyOn<typeof api, "importBackup">>;
let success: ReturnType<typeof spyOn<typeof toast, "success">>;
let error: ReturnType<typeof spyOn<typeof toast, "error">>;
const savedWindow = globalThis.window;
beforeEach(() => {
  globalThis.window = { dispatchEvent: () => true } as any;
  request = spyOn(api, "importBackup").mockResolvedValue(answer());
  success = spyOn(toast, "success").mockReturnValue(1);
  error = spyOn(toast, "error").mockReturnValue(1);
});
afterEach(() => {
  for (const spy of [request, success, error]) spy.mockRestore();
  globalThis.window = savedWindow;
});

test("nothing else came in and nothing was left out: the toast says only the three counts", async () => {
  await importMetadataFile(file('{"version": 2}'));
  expect(request).toHaveBeenCalledWith({ version: 2 });
  expect(said(success)).toBe("Τα metadata εισήχθησαν — BPM/key σε 12 κομμάτια, 40 αντιστοιχίστηκαν, 38 profiles");
  expect(error).not.toHaveBeenCalled();
});

test("sets and transitions that came in, then everything that was left out", async () => {
  request.mockResolvedValue(answer({
    sets: 2, set_transitions: 14, skipped_set_transitions: 3, skipped_tracks: 5,
    // Only a kept title is a set left out; a kept BPM is a track's.
    conflicts: [{ set_id: 1, field: "title" }, { track_id: 9, field: "bpm_consensus" }, { set_id: 4, field: "title" }],
  }));
  await importMetadataFile(file());
  expect(said(success)).toBe("Τα metadata εισήχθησαν — BPM/key σε 12 κομμάτια, 40 αντιστοιχίστηκαν, 38 profiles, 2 sets, 14 μεταβάσεις."
    + " Εκτός εισαγωγής: 5 κομμάτια χωρίς αντιστοίχιση, 2 sets με τίτλους που υπάρχουν ήδη, 3 μεταβάσεις");
});

test("one of each is in the singular", async () => {
  request.mockResolvedValue(answer({
    analysis_tracks: 1, matched_tracks: 1, profiles: 1, sets: 1, set_transitions: 1, skipped_set_transitions: 1, skipped_tracks: 1,
    conflicts: [{ set_id: 1, field: "title" }],
  }));
  await importMetadataFile(file());
  expect(said(success)).toBe("Τα metadata εισήχθησαν — BPM/key σε 1 κομμάτι, 1 αντιστοιχίστηκε, 1 profile, 1 set, 1 μετάβαση."
    + " Εκτός εισαγωγής: 1 κομμάτι χωρίς αντιστοίχιση, 1 set με τίτλο που υπάρχει ήδη, 1 μετάβαση");
});

test("a refusal shows the backend's reason", async () => {
  const reason = "Μη έγκυρο metadata backup: Απαιτείται metadata backup έκδοσης 1 ή 2 με λίστα κομματιών.";
  request.mockRejectedValue(apiError(422, reason));
  await importMetadataFile(file());
  expect(said(error)).toBe(`Η εισαγωγή δεν ολοκληρώθηκε. ${reason}`);
  expect(success).not.toHaveBeenCalled();
});

test("a file that is not JSON, or cannot be read, never reaches the backend and shows no English", async () => {
  for (const text of [async () => "Artist,Title", async () => { throw new Error("The file could not be read"); }]) {
    error.mockClear();
    await importMetadataFile({ text });
    expect(said(error)).toBe("Η εισαγωγή δεν ολοκληρώθηκε. Το αρχείο δεν διαβάζεται ως JSON.");
  }
  expect(request).not.toHaveBeenCalled();
});
