/**
 * The app's own updates, as the native shell reports them (native/src-tauri/src/update_flow.rs): found, downloading with
 * its percent, or ready to install. The shell sets `window.__cratemindUpdate` and fires `cm:update` on every
 * change and on every page load; outside the desktop app nothing arrives, so no chip and no card show. The title bar's
 * chip (components/layout/TopBar.tsx) and Settings › «Σύστημα» › «Ενημερώσεις» (components/UpdateSettings.tsx) read
 * the same store and the same upgrade action.
 */
import { useSyncExternalStore } from "react";
import { toast } from "sonner";
import { nativeAction } from "./desktopRuntime";
import { errorStatus } from "./labels";
import { openSettings } from "./settingsWindow";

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
let upgradeVersion: string | null = null;
let busy = false;

/** Takes the shell's message; the snapshot stays the same object until the state really changes. */
export function receiveUpdateState(value: unknown): void {
  const next = parseUpdateState(value);
  if (next === null || same(current, next)) return;
  current = next;
  continueUpgrade();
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
export const DOWNLOAD_AND_INSTALL = "Λήψη και εγκατάσταση";
export const INSTALL_NOW = "Εγκατάσταση τώρα";
export const PASSWORD_LINE = `Χρειάζεται ο κωδικός διαχειριστή του Mac. Πάτα την ενημέρωση στην πάνω μπάρα ή επίλεξε «${DOWNLOAD_AND_INSTALL}» ή «${INSTALL_NOW}» στις Ρυθμίσεις.`;
const INSTALL_ON_CLOSE = "Εγκαθίσταται όταν κλείσεις το CrateMind.";

function whenInstalled(state: UpdateState): string {
  return state.needs_password
    ? `Χρειάζεται ο κωδικός διαχειριστή του Mac. Όταν ολοκληρωθεί η λήψη, πάτα την ενημέρωση στην πάνω μπάρα ή «${INSTALL_NOW}» στις Ρυθμίσεις.`
    : INSTALL_ON_CLOSE;
}

/** Visible labels, the action's accessible name and its tooltip. */
export function updateChipText(state: UpdateState | null): { full: string; short: string; label: string; tip: string } | null {
  if (!state) return null;
  const name = updateVersionText(state.version);
  if (!name) return null;
  if (state.phase === "found" || state.phase === "ready") {
    const full = `${name} διαθέσιμη · αναβάθμιση;`;
    const action = state.phase === "found"
      ? "Πάτα για λήψη, κλείσιμο, εγκατάσταση και επανεκκίνηση."
      : `Η ${name} κατέβηκε. Πάτα για κλείσιμο, εγκατάσταση και επανεκκίνηση.`;
    const label = `${full} ${action}`;
    return { full, short: name, label, tip: state.needs_password ? `${label} ${PASSWORD_LINE}` : label };
  }
  if (state.phase === "downloading") {
    const short = state.percent === null ? "…" : `${state.percent}%`;
    const full = `${name} · λήψη${state.percent === null ? "" : " "}${short}`;
    const label = `${full}. ${OPEN}`;
    return { full, short, label, tip: state.needs_password ? `${label}. ${whenInstalled(state)}` : label };
  }
  return null;
}

/** What a live region says for the state: the phase, never the percent (a download would otherwise be read out at every
 *  5% step); "" in every state the bar shows nothing for. The title bar keeps one such region mounted, since a region
 *  that arrives already filled is usually not announced. */
export function updateAnnouncement(state: UpdateState | null): string {
  if (!state) return "";
  const name = updateVersionText(state.version);
  if (!name) return "";
  switch (state.phase) {
    case "found": return `Βρέθηκε ενημέρωση ${name}`;
    case "downloading": return `Λήψη της ενημέρωσης ${name}`;
    case "ready": return `Ενημέρωση ${name} έτοιμη`;
    default: return "";
  }
}

/** «Έλεγχος τώρα»: the shell checks when it is idle and not within a minute of the last check. */
export function checkNow(): Promise<unknown> {
  return nativeAction("update_check_now");
}

/** «Εγκατάσταση τώρα» (title bar and Settings): the app closes, installs and reopens. A refusal with a status (REC
 *  records: 409) is toasted; a failure without one is the app closing, so it stays silent. */
export async function installNow(): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    await nativeAction("update_install_now");
  } catch (error) {
    if (errorStatus(error) !== undefined) toast.error((error as Error).message);
  } finally {
    busy = false;
  }
}

/** A Found click follows this download only. Consume it before asking to install, since the shell's answer arrives
 * before the deck question and a refusal leaves the update in Ready. */
function continueUpgrade(): void {
  if (upgradeVersion === null || current === null) return;
  if (current.phase === "idle") {
    upgradeVersion = null;
    if (current.error) toast.error(UPDATE_FAILURE_TEXT[current.error]);
  } else if (current.version !== upgradeVersion) {
    upgradeVersion = null;
  } else if (current.phase === "ready" && !busy) {
    upgradeVersion = null;
    void installNow();
  }
}

export async function upgrade(): Promise<void> {
  if (!current?.version) return;
  if (current.phase === "downloading") {
    openSettings("updates");
    return;
  }
  if (busy) return;
  if (current.phase === "ready") return installNow();
  if (current.phase !== "found" || upgradeVersion !== null) return;

  const version = current.version;
  upgradeVersion = version;
  busy = true;
  try {
    await nativeAction("update_download_now", {});
  } catch (error) {
    if (upgradeVersion === version) {
      upgradeVersion = null;
      toast.error(errorStatus(error) === undefined ? UPDATE_FAILURE_TEXT.other : (error as Error).message);
    }
  } finally {
    busy = false;
    // The shell can publish Ready before the download action answers.
    continueUpgrade();
  }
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

export const UPDATE_AUTO_LABEL = "Αυτόματος έλεγχος για ενημερώσεις";
export const UPDATE_AUTO_HELP = "Το CrateMind ελέγχει για νέα έκδοση περίπου δέκα δευτερόλεπτα μετά το άνοιγμα και μετά μία φορά τη μέρα. Για έλεγχο με το χέρι, πάτα «Έλεγχος τώρα».";
export const UPDATE_DOWNLOAD_LABEL = "Αυτόματη λήψη ενημερώσεων";
export const UPDATE_DOWNLOAD_HELP = "Οι νέες εκδόσεις κατεβαίνουν στο παρασκήνιο. Η αλλαγή ισχύει από τον επόμενο έλεγχο.";
export const UPDATE_NEVER = "Δεν έχει γίνει έλεγχος ακόμη.";
export const UPDATE_CHECKING = "Έλεγχος για νέα έκδοση…";
export const UPDATE_CURRENT = "Έχεις την τελευταία έκδοση";
export const UPDATE_UNAVAILABLE = "Αυτή η εγκατάσταση δεν ενημερώνεται μόνη της.";
export const UPDATE_MAC_PASSWORD_HELP = `Αν χρειάζεται κωδικός διαχειριστή, ξεκίνα την εγκατάσταση από την πάνω μπάρα ή με «${DOWNLOAD_AND_INSTALL}» ή «${INSTALL_NOW}» στις Ρυθμίσεις.`;

export type UpdateRow = {
  mark: "pending" | "running" | "done" | "failed" | null;
  label: string;
  help: string | null;
  progress?: number | null;
  action: typeof DOWNLOAD_AND_INSTALL | typeof INSTALL_NOW | null;
};

const timeText = (seconds: number) => new Date(seconds * 1000).toLocaleTimeString("el-GR", { hour: "2-digit", minute: "2-digit" });

/** Settings' row for a state (`pressed`: «Έλεγχος τώρα» was pressed and its turning arc still shows). */
export function updateRow(state: UpdateState | null, pressed: boolean): UpdateRow {
  const chip = updateChipText(state);
  if (state?.phase === "unavailable") {
    return { mark: null, label: state.error === "location" ? UPDATE_FAILURE_TEXT.location : UPDATE_UNAVAILABLE, help: null, action: null };
  }
  if (state?.phase === "checking" || (pressed && state?.phase === "idle")) {
    return { mark: "running", label: UPDATE_CHECKING, help: null, progress: null, action: null };
  }
  const lastCheck = state?.checked_at != null ? `Τελευταίος έλεγχος στις ${timeText(state.checked_at)}.` : null;
  if (state && chip) {
    const help = (...lines: (string | null)[]) => [...lines, lastCheck].filter(Boolean).join(" ") || null;
    if (state.phase === "found") {
      return { mark: "pending", label: chip.full, help: help(state.needs_password ? PASSWORD_LINE : null), action: DOWNLOAD_AND_INSTALL };
    }
    if (state.phase === "downloading") {
      return { mark: "running", label: chip.full, help: help(whenInstalled(state)), progress: state.percent === null ? null : state.percent / 100, action: null };
    }
    const failure = state.error === "install" && state.needs_password ? INSTALL_FAILED : state.error ? UPDATE_FAILURE_TEXT[state.error] : null;
    const installHelp = state.needs_password ? PASSWORD_LINE : failure ? null : INSTALL_ON_CLOSE;
    return { mark: state.error ? "failed" : "done", label: chip.full, help: help(failure, installHelp), action: INSTALL_NOW };
  }
  if (state?.error) return { mark: "failed", label: UPDATE_FAILURE_TEXT[state.error], help: state.checked_at === null ? null : `Τελευταία προσπάθεια στις ${timeText(state.checked_at)}.`, action: null };
  if (lastCheck) return { mark: "done", label: UPDATE_CURRENT, help: lastCheck, action: null };
  return { mark: "pending", label: UPDATE_NEVER, help: null, action: null };
}
