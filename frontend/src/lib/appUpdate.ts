/**
 * The app's own updates, as the native shell reports them (native/src-tauri/src/update_flow.rs): found, downloading with
 * its percent, ready with «Εγκατάσταση τώρα». The shell sets `window.__cratemindUpdate` and fires `cm:update` on every
 * change and on every page load; outside the desktop app nothing arrives, so no chip and no card show. The title bar's
 * chip (components/layout/TopBar.tsx) and Settings › «Σύστημα» › «Ενημερώσεις» (components/UpdateSettings.tsx) read
 * the same store. Plan: .omc/plans/2026-12-08-title-bar-updates.md.
 */
import { useSyncExternalStore } from "react";
import { toast } from "sonner";
import { nativeAction } from "./desktopRuntime";
import { errorStatus } from "./labels";

/** The shell's phases and reasons, in update_flow.rs's order (tests/updateTwins.test.ts reads them from there). */
export const UPDATE_PHASES = ["idle", "checking", "found", "downloading", "ready", "unavailable"] as const;
export const UPDATE_FAILURES = ["network", "signature", "disk", "install", "location", "other"] as const;
export type UpdatePhase = (typeof UPDATE_PHASES)[number];
export type UpdateFailure = (typeof UPDATE_FAILURES)[number];
export type UpdateState = {
  phase: UpdatePhase;
  version: string | null;
  percent: number | null;
  error: UpdateFailure | null;
  needs_password: boolean;
  checked_at: number | null;
};

const VERSION = /^(\d{1,4})\.(\d{1,4})\.(\d{1,4})(?:-(rc\.\d{1,3}))?$/;
const KEYS = ["phase", "version", "percent", "error", "needs_password", "checked_at"] as const;

/** The shell's message, checked strictly: a known phase and reason, a version the bar can name, a whole percent, no
 *  other keys. Anything else is ignored (null). */
export function parseUpdateState(value: unknown): UpdateState | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  const keys = Object.keys(v);
  if (keys.length !== KEYS.length || !KEYS.every(key => keys.includes(key))) return null;
  if (!(UPDATE_PHASES as readonly unknown[]).includes(v.phase)) return null;
  if (v.version !== null && !(typeof v.version === "string" && VERSION.test(v.version))) return null;
  if (v.percent !== null && !(Number.isInteger(v.percent) && (v.percent as number) >= 0 && (v.percent as number) <= 100)) return null;
  if (v.error !== null && !(UPDATE_FAILURES as readonly unknown[]).includes(v.error)) return null;
  if (typeof v.needs_password !== "boolean") return null;
  if (v.checked_at !== null && !(Number.isInteger(v.checked_at) && (v.checked_at as number) >= 0)) return null;
  return v as UpdateState;
}

const same = (a: UpdateState | null, b: UpdateState | null) => a !== null && b !== null && KEYS.every(key => a[key] === b[key]);

let current: UpdateState | null = parseUpdateState((globalThis as Record<string, unknown>).__cratemindUpdate);
const listeners = new Set<() => void>();

/** Takes the shell's message; the snapshot stays the same object until the state really changes. */
export function receiveUpdateState(value: unknown): void {
  const next = parseUpdateState(value);
  if (next === null || same(current, next)) return;
  current = next;
  listeners.forEach(listener => listener());
}
if (typeof window !== "undefined") {
  window.addEventListener("cm:update", event => receiveUpdateState((event as CustomEvent).detail));
}

export const updateSnapshot = (): UpdateState | null => current;
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function useAppUpdate(): UpdateState | null {
  return useSyncExternalStore(subscribe, updateSnapshot, () => null);
}

/** «v1.0» for 1.0.0, «v1.0.1», «v1.0-rc.2»; "" for a version the bar refuses. Twin of update_flow.rs `version_text`
 *  (backend/tests/fixtures/twins/update_versions.json). */
export function updateVersionText(version: string | null): string {
  const match = VERSION.exec(version ?? "");
  if (!match) return "";
  return `v${match[1]}.${match[2]}${match[3] !== "0" ? `.${match[3]}` : ""}${match[4] ? `-${match[4]}` : ""}`;
}

const OPEN = "Άνοιγμα των ενημερώσεων στις Ρυθμίσεις";
export const PASSWORD_LINE = "Θέλει τον κωδικό διαχειριστή του Mac: γίνεται μόνο με το «Εγκατάσταση τώρα».";
export const INSTALL_NOW = "Εγκατάσταση τώρα";
/** When the update installs: on close, or (a Mac whose install needs the administrator's password) only with
 *  «Εγκατάσταση τώρα», since an ordinary quit never stops at a password prompt. */
export function whenInstalled(state: UpdateState): string {
  return state.needs_password ? `Εγκαθίσταται μόνο με το «${INSTALL_NOW}»: θέλει τον κωδικό διαχειριστή του Mac.` : "Εγκαθίσταται όταν κλείσεις το CrateMind.";
}

/** The title bar's words: `full` in a wide bar, `short` in a narrow one, `label` for the accessible name and tooltip,
 *  `install` the Ready button's tooltip. null in every state the bar shows nothing for. */
export function updateChipText(state: UpdateState | null): { full: string; short: string; label: string; install?: string } | null {
  if (!state) return null;
  const name = updateVersionText(state.version);
  if (!name) return null;
  if (state.phase === "found") {
    return { full: `Βρέθηκε ενημέρωση ${name}`, short: name, label: `Βρέθηκε η ενημέρωση ${name}· η λήψη ξεκινά σε λίγο. ${OPEN}` };
  }
  if (state.phase === "downloading") {
    const percent = state.percent === null ? null : `${state.percent}%`;
    return {
      full: `Ενημέρωση ${name} · λήψη${percent ? ` ${percent}` : "…"}`,
      short: percent ?? "…",
      label: `Λήψη της ενημέρωσης ${name}${percent ? `: ${percent}` : ""}. ${whenInstalled(state)} ${OPEN}`,
    };
  }
  if (state.phase === "ready") {
    return {
      full: `Ενημέρωση ${name} έτοιμη`,
      short: name,
      label: `Η ενημέρωση ${name} είναι έτοιμη. ${state.needs_password ? whenInstalled(state) : `Εγκαθίσταται όταν κλείσεις το CrateMind, ή τώρα με το «${INSTALL_NOW}».`} ${OPEN}`,
      install: `Εγκατάσταση της ${name} τώρα${state.needs_password ? `. ${PASSWORD_LINE}` : ""}`,
    };
  }
  return null;
}

/** What a live region says for the state: the phase, never the percent (a download would otherwise be read out at every
 *  5% step); "" in every state the bar shows nothing for. The title bar keeps one such region mounted, since a region
 *  that arrives already filled is usually not announced. */
export function updateAnnouncement(state: UpdateState | null): string {
  const text = updateChipText(state);
  if (!state || !text) return "";
  return state.phase === "downloading" ? `Λήψη της ενημέρωσης ${updateVersionText(state.version)}` : text.full;
}

/** «Έλεγχος τώρα»: the shell checks when it is idle and not within a minute of the last check. */
export function checkNow(): Promise<unknown> {
  return nativeAction("update_check_now");
}

/** «Εγκατάσταση τώρα» (title bar and Settings): the app closes, installs and reopens. A refusal with a status (REC
 *  records: 409) is toasted; a failure without one is the app closing, so it stays silent. */
export function installNow(): Promise<void> {
  return nativeAction("update_install_now").then(() => undefined, (error: unknown) => {
    if (errorStatus(error) !== undefined) toast.error((error as Error).message);
  });
}

/** «Έλεγχος τώρα» is offered only when idle and not within a minute of the last check (the shell ignores it then). */
export const CHECK_GAP_S = 60;
export function mayCheckNow(state: UpdateState | null, nowS: number): boolean {
  return state !== null && state.phase === "idle" && (state.checked_at === null || nowS - state.checked_at >= CHECK_GAP_S || nowS < state.checked_at);
}

/** A failed install's first sentence; with `needs_password` the retry on close is not said, since a quit leaves it. */
export const INSTALL_FAILED = "Η εγκατάσταση της ενημέρωσης δεν ολοκληρώθηκε· έμεινε η έκδοση που είχες.";

/** Settings' reason lines, one per code. */
export const UPDATE_FAILURE_TEXT: Record<UpdateFailure, string> = {
  network: "Το GitHub δεν απάντησε. Ίσως δεν υπάρχει σύνδεση στο internet.",
  signature: "Η λήψη απορρίφθηκε: ο έλεγχος γνησιότητας απέτυχε.",
  disk: "Δεν υπάρχει αρκετός χώρος στον δίσκο για την ενημέρωση.",
  install: `${INSTALL_FAILED} Θα ξαναγίνει όταν κλείσεις το CrateMind.`,
  location: "Η εφαρμογή τρέχει από το DMG ή από προσωρινή θέση: μετάφερέ την στις Εφαρμογές και άνοιξέ την από εκεί.",
  other: "Η ενημέρωση δεν ολοκληρώθηκε.",
};

export const UPDATE_AUTO_LABEL = "Αυτόματες ενημερώσεις";
export const UPDATE_AUTO_HELP = "Περίπου δέκα δευτερόλεπτα μετά από κάθε άνοιγμα, και μετά μία φορά τη μέρα, η εφαρμογή ρωτά το GitHub για νέα έκδοση και την κατεβάζει. Εγκαθίσταται όταν κλείσεις το CrateMind, ή αμέσως με το «Εγκατάσταση τώρα». Δεν στέλνεται τίποτα από τη συλλογή σου. Με τον διακόπτη κλειστό, το «Έλεγχος τώρα» ελέγχει και κατεβάζει μόνο όταν το πατήσεις.";
export const UPDATE_NEVER = "Δεν έχει γίνει έλεγχος ακόμη.";
export const UPDATE_CHECKING = "Έλεγχος για νέα έκδοση…";
export const UPDATE_CURRENT = "Έχεις την τελευταία έκδοση";
export const UPDATE_UNAVAILABLE = "Αυτή η εγκατάσταση δεν ενημερώνεται μόνη της.";
/** The Mac's help adds this: an ordinary quit never stops at a password prompt (the owner's answer of 2026-12-08). */
export const UPDATE_MAC_PASSWORD_HELP = "Σε Mac όπου η εγκατάσταση θέλει κωδικό διαχειριστή, η ενημέρωση περιμένει το «Εγκατάσταση τώρα».";

export type UpdateRow = { mark: "pending" | "running" | "done" | "failed" | null; label: string; help: string | null; progress?: number | null; install: boolean };

const timeText = (seconds: number) => new Date(seconds * 1000).toLocaleTimeString("el-GR", { hour: "2-digit", minute: "2-digit" });

/** Settings' row for a state (`pressed`: «Έλεγχος τώρα» was pressed and its turning arc still shows). */
export function updateRow(state: UpdateState | null, pressed: boolean): UpdateRow {
  const chip = updateChipText(state);
  if (state?.phase === "unavailable") {
    return { mark: null, label: state.error === "location" ? UPDATE_FAILURE_TEXT.location : UPDATE_UNAVAILABLE, help: null, install: false };
  }
  if (pressed || state?.phase === "checking") return { mark: "running", label: UPDATE_CHECKING, help: null, progress: null, install: false };
  if (state && chip && state.phase === "found") return { mark: "pending", label: chip.full, help: null, install: false };
  if (state && chip && state.phase === "downloading") {
    return { mark: "running", label: chip.full, help: whenInstalled(state), progress: state.percent === null ? null : state.percent / 100, install: false };
  }
  if (state && chip && state.phase === "ready") {
    const failure = state.error === "install" && state.needs_password ? INSTALL_FAILED : state.error ? UPDATE_FAILURE_TEXT[state.error] : null;
    const lines = [failure, state.needs_password ? PASSWORD_LINE : null].filter(Boolean);
    return { mark: state.error ? "failed" : "done", label: chip.full, help: lines.length ? lines.join(" ") : "Εγκαθίσταται όταν κλείσεις το CrateMind.", install: true };
  }
  if (state?.error) return { mark: "failed", label: UPDATE_FAILURE_TEXT[state.error], help: state.checked_at === null ? null : `Τελευταία προσπάθεια στις ${timeText(state.checked_at)}.`, install: false };
  if (state?.checked_at != null) return { mark: "done", label: UPDATE_CURRENT, help: `Τελευταίος έλεγχος στις ${timeText(state.checked_at)}.`, install: false };
  return { mark: "pending", label: UPDATE_NEVER, help: null, install: false };
}
