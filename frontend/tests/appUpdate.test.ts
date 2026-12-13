// The app's own updates as the shell reports them (lib/appUpdate.ts): the strict parser, the store, the title bar's words,
// Settings' row, and what «Εγκατάσταση τώρα» does with a refusal.
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { toast } from "sonner";
import {
  CHECK_GAP_S, INSTALL_FAILED, PASSWORD_LINE, UPDATE_FAILURE_TEXT, UPDATE_NEVER, UPDATE_UNAVAILABLE, installNow, mayCheckNow, parseUpdateState,
  receiveUpdateState, updateChipText, updateRow, updateSnapshot, upgrade, type UpdateState,
} from "../src/lib/appUpdate";
import { nativeAction } from "../src/lib/desktopRuntime";
import { errorStatus } from "../src/lib/labels";

const state = (over: Partial<UpdateState> = {}): UpdateState => ({
  phase: "idle", version: null, percent: null, error: null, needs_password: false, checked_at: null, ...over,
});
const realFetch = globalThis.fetch;
const realWindow = globalThis.window;
afterEach(() => {
  globalThis.fetch = realFetch;
  globalThis.window = realWindow;
  receiveUpdateState(state());
});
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
  test("found and ready share their words, with phase-specific tooltips and download progress", () => {
    const found = updateChipText(state({ phase: "found", version: "1.0.1" }));
    const ready = updateChipText(state({ phase: "ready", version: "1.0.1" }));
    for (const chip of [found, ready]) {
      expect(chip).toMatchObject({ full: "v1.0.1 διαθέσιμη · αναβάθμιση;", short: "v1.0.1" });
    }
    expect(found?.tip).toContain("Πάτα για λήψη, κλείσιμο, εγκατάσταση και επανεκκίνηση.");
    expect(ready?.tip).toContain("Η v1.0.1 κατέβηκε. Πάτα για κλείσιμο, εγκατάσταση και επανεκκίνηση.");
    for (const phase of ["found", "ready"] as const) {
      expect(updateChipText(state({ phase, version: "1.0.1", needs_password: true }))?.tip).toContain(PASSWORD_LINE);
    }
    expect(updateChipText(state({ phase: "downloading", version: "1.0.1", percent: 42 }))).toMatchObject({ full: "v1.0.1 · λήψη 42%", short: "42%" });
    expect(updateChipText(state({ phase: "downloading", version: "1.0.1" }))).toMatchObject({ full: "v1.0.1 · λήψη…", short: "…" });
    for (const phase of ["idle", "checking", "unavailable"] as const) expect(updateChipText(state({ phase, version: "1.0.1" }))).toBeNull();
    expect(updateChipText(null)).toBeNull();
  });
});

describe("Settings' row", () => {
  test("one line per state, the failure's own line, and the action for found and ready", () => {
    expect(updateRow(null, false)).toMatchObject({ mark: "pending", label: UPDATE_NEVER, action: null });
    expect(updateRow(state(), true).mark).toBe("running");
    expect(updateRow(state({ phase: "checking" }), false).label).toBe("Έλεγχος για νέα έκδοση…");
    expect(updateRow(state({ checked_at: 1765000000 }), false)).toMatchObject({ mark: "done", label: "Έχεις την τελευταία έκδοση" });
    for (const [code, line] of Object.entries(UPDATE_FAILURE_TEXT)) {
      expect(updateRow(state({ error: code as UpdateState["error"], checked_at: 1 }), false)).toMatchObject({ mark: "failed", label: line });
    }
    expect(updateRow(state({ phase: "downloading", version: "1.0.1", percent: 50 }), false)).toMatchObject({ mark: "running", progress: 0.5 });
    expect(updateRow(state({ phase: "ready", version: "1.0.1" }), false)).toMatchObject({ mark: "done", action: "Εγκατάσταση τώρα" });
    const failedInstall = updateRow(state({ phase: "ready", version: "1.0.1", error: "install", needs_password: true }), false);
    expect(failedInstall).toMatchObject({ mark: "failed", action: "Εγκατάσταση τώρα" });
    expect(failedInstall.help).toContain(INSTALL_FAILED);
    expect(failedInstall.help).not.toContain("όταν κλείσεις");
    expect(failedInstall.help).toContain(PASSWORD_LINE);
    const failedPlain = updateRow(state({ phase: "ready", version: "1.0.1", error: "install" }), false);
    expect(failedPlain.help).toBe(UPDATE_FAILURE_TEXT.install);
    expect(updateRow(state({ phase: "unavailable" }), false)).toMatchObject({ mark: null, label: UPDATE_UNAVAILABLE });
    expect(updateRow(state({ phase: "unavailable", error: "location" }), false).label).toBe(UPDATE_FAILURE_TEXT.location);
  });
  test("keeps the check time for every offered phase and the password warning before download", () => {
    for (const phase of ["found", "downloading", "ready"] as const) {
      const row = updateRow(state({ phase, version: "1.0.1", checked_at: 1 }), false);
      expect(row.help).toContain("Τελευταίος έλεγχος στις ");
    }
    const found = updateRow(state({ phase: "found", version: "1.0.1", needs_password: true }), false);
    expect(found.action).toBe("Λήψη και εγκατάσταση");
    expect(found.help).toContain(PASSWORD_LINE);
    expect(found.help).not.toContain("Τελευταίος έλεγχος");
    expect(updateRow(state({ phase: "ready", version: "1.0.1" }), false).help).not.toContain("Τελευταίος έλεγχος");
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

describe("upgrading from the chip or Settings", () => {
  const found = state({ phase: "found", version: "1.0.1" });
  const ready = state({ ...found, phase: "ready" });
  const ok = () => Response.json({ canceled: false });
  const rejected = () => Response.json({ detail: "Δεν υπάρχει ενημέρωση για λήψη." }, { status: 409 });

  function nativeRequests(respond: (action: string) => Response | Promise<Response> = ok) {
    const sent: { action: string; arguments: Record<string, unknown> }[] = [];
    globalThis.fetch = (async (_url, init) => {
      const request = JSON.parse(String(init?.body)) as (typeof sent)[number];
      sent.push(request);
      return respond(request.action);
    }) as typeof fetch;
    return sent;
  }

  test("one Found click sends the empty download ask and installs once when that version gets to Ready", async () => {
    const download = Promise.withResolvers<Response>();
    const install = Promise.withResolvers<Response>();
    const requests = nativeRequests(action => action === "update_download_now" ? download.promise : install.promise);
    receiveUpdateState(found);
    const click = upgrade();
    await upgrade();
    expect(requests).toEqual([{ action: "update_download_now", arguments: {} }]);
    receiveUpdateState({ ...found, phase: "downloading", percent: 90 });
    receiveUpdateState(ready); // the shell can publish Ready before answering the download ask
    download.resolve(ok());
    await click;
    receiveUpdateState({ ...ready, checked_at: 1 });
    await upgrade();
    expect(requests).toEqual([
      { action: "update_download_now", arguments: {} },
      { action: "update_install_now", arguments: {} },
    ]);
    install.resolve(ok());
    await new Promise(resolve => setTimeout(resolve, 0));
  });

  test("clicking during automatic download opens Settings and a Ready publication alone never installs", async () => {
    const requests = nativeRequests();
    const settings = new EventTarget();
    globalThis.window = settings as unknown as typeof window;
    let target: string | null = null;
    settings.addEventListener("cm:settings", event => { target = (event as CustomEvent).detail.target; });
    receiveUpdateState({ ...found, phase: "downloading", percent: 42 });
    await upgrade();
    expect(target).toBe("updates");
    receiveUpdateState(ready);
    expect(requests).toEqual([]);
    await upgrade();
    expect(requests.map(r => r.action)).toEqual(["update_install_now"]);
  });

  test("a failed asked download reports its reason once and loses the restart intent", async () => {
    const requests = nativeRequests();
    using shown = spyOn(toast, "error").mockImplementation(() => 0);
    receiveUpdateState(found);
    await upgrade();
    await upgrade(); // Found may still be on screen after the shell answers
    receiveUpdateState(state({ error: "disk" }));
    receiveUpdateState(state({ error: "disk", checked_at: 1 }));
    receiveUpdateState(ready);
    expect(shown.mock.calls).toEqual([[UPDATE_FAILURE_TEXT.disk]]);
    expect(requests.map(r => r.action)).toEqual(["update_download_now"]);
  });

  test("a Greek refusal clears the intent and a new version cannot inherit it", async () => {
    let refuse = true;
    const requests = nativeRequests(() => refuse ? rejected() : ok());
    using shown = spyOn(toast, "error").mockImplementation(() => 0);
    receiveUpdateState(found);
    await upgrade();
    receiveUpdateState(ready);
    expect(shown.mock.calls).toEqual([["Δεν υπάρχει ενημέρωση για λήψη."]]);
    refuse = false;
    receiveUpdateState(found);
    await upgrade();
    receiveUpdateState({ ...found, version: "1.0.2" });
    receiveUpdateState(ready);
    expect(requests.map(r => r.action)).toEqual(["update_download_now", "update_download_now"]);
  });

  test("a clean Idle clears a Found click, and REC refusal or a declined quit allows another manual click", async () => {
    const recordingLine = "Η εγκατάσταση γίνεται όταν τελειώσει η εγγραφή. Σταμάτησε πρώτα το REC.";
    let recording = true;
    const requests = nativeRequests(action => action === "update_install_now" && recording
      ? Response.json({ detail: recordingLine }, { status: 409 }) : ok());
    using shown = spyOn(toast, "error").mockImplementation(() => 0);
    receiveUpdateState(found);
    await upgrade();
    receiveUpdateState(state());
    receiveUpdateState(ready);
    expect(requests.map(r => r.action)).toEqual(["update_download_now"]);

    receiveUpdateState(found);
    await upgrade();
    receiveUpdateState(ready);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(shown.mock.calls).toEqual([[recordingLine]]);
    expect(updateSnapshot()?.phase).toBe("ready");
    recording = false;
    receiveUpdateState({ ...ready, checked_at: 1 });
    expect(requests.map(r => r.action)).toEqual(["update_download_now", "update_download_now", "update_install_now"]);
    await upgrade(); // the shell answers before its question, so both a decline and another click leave Ready actionable
    await upgrade();
    expect(requests.map(r => r.action)).toEqual([
      "update_download_now", "update_download_now", "update_install_now", "update_install_now", "update_install_now",
    ]);
  });
});
