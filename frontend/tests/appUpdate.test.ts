// The app's own updates as the shell reports them (lib/appUpdate.ts): the strict parser, the store, the title bar's words,
// Settings' row, and what «Εγκατάσταση τώρα» does with a refusal.
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { toast } from "sonner";
import {
  CHECK_GAP_S, INSTALL_FAILED, PASSWORD_LINE, UPDATE_FAILURE_TEXT, UPDATE_NEVER, UPDATE_UNAVAILABLE, installNow, mayCheckNow, parseUpdateState,
  receiveUpdateState, updateChipText, updateRow, updateSnapshot, type UpdateState,
} from "../src/lib/appUpdate";
import { nativeAction } from "../src/lib/desktopRuntime";
import { errorStatus } from "../src/lib/labels";

const state = (over: Partial<UpdateState> = {}): UpdateState => ({
  phase: "idle", version: null, percent: null, error: null, needs_password: false, checked_at: null, ...over,
});
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });
const answer = (status: number, body: unknown) => {
  globalThis.fetch = (async () => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })) as unknown as typeof fetch;
};

describe("the shell's message", () => {
  test("is taken only whole and well formed", () => {
    expect(parseUpdateState(state())).toEqual(state());
    expect(parseUpdateState(state({ phase: "downloading", version: "1.0.1", percent: 42, checked_at: 1765000000 }))).not.toBeNull();
    expect(parseUpdateState(state({ phase: "ready", version: "1.0.0-rc.3", error: "install", needs_password: true }))).not.toBeNull();
    for (const bad of [
      null, [], "ready", { ...state(), extra: 1 }, (({ checked_at: _, ...rest }) => rest)(state()),
      state({ phase: "installing" as never }), state({ version: "1.0" }), state({ version: "v1.0.0" }), state({ version: "1.0.0-beta.1" }),
      state({ percent: 42.5 }), state({ percent: 101 }), state({ percent: -1 }), state({ error: "boom" as never }),
      { ...state(), needs_password: "no" }, state({ checked_at: -1 }), state({ checked_at: 1.5 }),
    ]) expect(parseUpdateState(bad)).toBeNull();
  });
  test("the store keeps one snapshot until the state changes, and ignores what it cannot read", () => {
    receiveUpdateState(state({ phase: "found", version: "1.0.1" }));
    const first = updateSnapshot();
    receiveUpdateState(state({ phase: "found", version: "1.0.1" }));
    expect(updateSnapshot()).toBe(first);
    receiveUpdateState({ phase: "nonsense" });
    expect(updateSnapshot()).toBe(first);
    receiveUpdateState(state({ phase: "downloading", version: "1.0.1", percent: 5 }));
    expect(updateSnapshot()?.percent).toBe(5);
    // The shell's event and its global feed the same store (native/src-tauri/src/update_flow.rs `page_script`).
    const source = readFileSync(new URL("../src/lib/appUpdate.ts", import.meta.url), "utf8");
    expect(source).toContain(`window.addEventListener("cm:update", event => receiveUpdateState((event as CustomEvent).detail))`);
    expect(source).toContain("parseUpdateState((globalThis as Record<string, unknown>).__cratemindUpdate)");
  });
});

describe("the title bar's words", () => {
  test("found, downloading with its percent, ready with the install button", () => {
    expect(updateChipText(state({ phase: "found", version: "1.0.0" }))).toMatchObject({ full: "Βρέθηκε ενημέρωση v1.0", short: "v1.0" });
    expect(updateChipText(state({ phase: "downloading", version: "1.0.0", percent: 42 }))).toMatchObject({ full: "Ενημέρωση v1.0 · λήψη 42%", short: "42%" });
    expect(updateChipText(state({ phase: "downloading", version: "1.0.0" }))).toMatchObject({ full: "Ενημέρωση v1.0 · λήψη…", short: "…" });
    const ready = updateChipText(state({ phase: "ready", version: "1.0.1" }));
    expect(ready).toMatchObject({ full: "Ενημέρωση v1.0.1 έτοιμη", short: "v1.0.1", install: "Εγκατάσταση της v1.0.1 τώρα" });
    expect(updateChipText(state({ phase: "ready", version: "1.0.1", needs_password: true }))?.install).toContain(PASSWORD_LINE);
    expect(ready?.label).toContain("Άνοιγμα των ενημερώσεων στις Ρυθμίσεις");
    for (const phase of ["idle", "checking", "unavailable"] as const) expect(updateChipText(state({ phase, version: "1.0.1" }))).toBeNull();
    expect(updateChipText(null)).toBeNull();
  });
});

describe("Settings' row", () => {
  test("one line per state, the failure's own line, and «Εγκατάσταση τώρα» only when ready", () => {
    expect(updateRow(null, false)).toMatchObject({ mark: "pending", label: UPDATE_NEVER, install: false });
    expect(updateRow(state(), true).mark).toBe("running");
    expect(updateRow(state({ phase: "checking" }), false).label).toBe("Έλεγχος για νέα έκδοση…");
    expect(updateRow(state({ checked_at: 1765000000 }), false)).toMatchObject({ mark: "done", label: "Έχεις την τελευταία έκδοση" });
    for (const [code, line] of Object.entries(UPDATE_FAILURE_TEXT)) {
      expect(updateRow(state({ error: code as UpdateState["error"], checked_at: 1 }), false)).toMatchObject({ mark: "failed", label: line });
    }
    expect(updateRow(state({ phase: "downloading", version: "1.0.1", percent: 50 }), false)).toMatchObject({ mark: "running", progress: 0.5 });
    expect(updateRow(state({ phase: "ready", version: "1.0.1" }), false)).toMatchObject({ mark: "done", install: true });
    const failedInstall = updateRow(state({ phase: "ready", version: "1.0.1", error: "install", needs_password: true }), false);
    expect(failedInstall).toMatchObject({ mark: "failed", install: true });
    expect(failedInstall.help).toContain(INSTALL_FAILED);
    expect(failedInstall.help).not.toContain("όταν κλείσεις");
    expect(failedInstall.help).toContain(PASSWORD_LINE);
    const failedPlain = updateRow(state({ phase: "ready", version: "1.0.1", error: "install" }), false);
    expect(failedPlain.help).toBe(UPDATE_FAILURE_TEXT.install);
    expect(updateRow(state({ phase: "unavailable" }), false)).toMatchObject({ mark: null, label: UPDATE_UNAVAILABLE });
    expect(updateRow(state({ phase: "unavailable", error: "location" }), false).label).toBe(UPDATE_FAILURE_TEXT.location);
  });
  test("«Έλεγχος τώρα» only when idle and not within a minute of the last check", () => {
    expect(mayCheckNow(null, 100)).toBe(false);
    expect(mayCheckNow(state(), 100)).toBe(true);
    expect(mayCheckNow(state({ checked_at: 100 }), 100 + CHECK_GAP_S - 1)).toBe(false);
    expect(mayCheckNow(state({ checked_at: 100 }), 100 + CHECK_GAP_S)).toBe(true);
    expect(mayCheckNow(state({ phase: "downloading", version: "1.0.1" }), 1e9)).toBe(false);
  });
});

describe("«Εγκατάσταση τώρα»", () => {
  test("a native action's refusal carries its status", async () => {
    answer(409, { detail: "Η εγκατάσταση γίνεται όταν τελειώσει η εγγραφή. Σταμάτησε πρώτα το REC." });
    const error = await nativeAction("update_install_now").catch((e: unknown) => e);
    expect(errorStatus(error)).toBe(409);
    expect((error as Error).message).toContain("REC");
  });
  test("toasts a refusal with a status and stays silent when the closing app drops the request", async () => {
    const shown = spyOn(toast, "error").mockImplementation(() => 0);
    answer(409, { detail: "Η εγκατάσταση γίνεται όταν τελειώσει η εγγραφή. Σταμάτησε πρώτα το REC." });
    await installNow();
    expect(shown).toHaveBeenCalledTimes(1);
    globalThis.fetch = (async () => { throw new TypeError("Load failed"); }) as unknown as typeof fetch;
    await installNow();
    expect(shown).toHaveBeenCalledTimes(1);
    shown.mockRestore();
  });
});
