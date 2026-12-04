// The Mac app's quiet check for a newer release (v1.0 decision: once a day, with an off switch). The backend makes
// the one request (services/update_check.py: GitHub's "latest release", nothing about the library is sent); this
// file decides when to ask, remembers the answer on this device and says so once per version. Nothing is ever
// downloaded or installed: «Σελίδα λήψης» opens the release's page in the browser. Windows updates through
// Velopack (native/src-tauri/src/updates.rs) and never comes here.
import { useEffect, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { api } from "./api";
import { APP_VERSION } from "./appInfo";
import { isDesktopRuntime, nativeAction } from "./desktopRuntime";
import { TASK_RESULT_TOAST } from "./labels";
import { preferenceStorage } from "./preferenceStorage";
import { getPrefs } from "./prefs";
import { isMacPlatform } from "./settingsWindow";

export const UPDATE_CHECK_KEY = "cratemind:update-check";
export const CHECK_EVERY_MS = 24 * 60 * 60 * 1000;
/** The first look waits for the launch to settle; after that the app asks itself hourly whether a day has passed. */
export const FIRST_CHECK_DELAY_MS = 60_000;
export const RECHECK_TICK_MS = 60 * 60 * 1000;
const RELEASES = "https://github.com/";

/** The last answer: when it came, the latest stable version and its page, and the version already announced. */
export interface UpdateRecord { at: number; version: string; url: string; announced: string | null }

const VERSION = /^(\d{1,4})\.(\d{1,4})\.(\d{1,4})(-[0-9A-Za-z.]+)?$/;
const STABLE = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;

/** Whether `latest` is a later release than `current`. A text that is no version is never «newer»; a stable
 *  1.0.0 is newer than its own candidate 1.0.0-rc.1. */
export function isNewer(latest: string, current: string): boolean {
  const a = VERSION.exec(latest), b = VERSION.exec(current);
  if (!a || !b) return false;
  for (const i of [1, 2, 3]) if (Number(a[i]) !== Number(b[i])) return Number(a[i]) > Number(b[i]);
  return !a[4] && !!b[4];
}

export function parseRecord(raw: string | null): UpdateRecord | null {
  try {
    const value: unknown = JSON.parse(raw ?? "null");
    if (!value || typeof value !== "object") return null;
    const { at, version, url, announced } = value as Record<string, unknown>;
    if (typeof at !== "number" || !Number.isFinite(at) || typeof version !== "string" || !STABLE.test(version)) return null;
    if (typeof url !== "string" || !url.startsWith(RELEASES)) return null;
    return { at, version, url, announced: typeof announced === "string" ? announced : null };
  } catch {
    return null;
  }
}

/** A check is due with no answer yet, a day after the last one, and after a clock that went backwards. */
export function checkDue(record: UpdateRecord | null, now: number): boolean {
  return !record || now < record.at || now - record.at >= CHECK_EVERY_MS;
}

/** Whether the last answer names a release later than this build. */
export function updateWaiting(record: UpdateRecord | null, current: string = APP_VERSION): record is UpdateRecord {
  return !!record && isNewer(record.version, current);
}

export function updateStatusText(record: UpdateRecord | null, current: string = APP_VERSION, timeZone?: string): string {
  if (!record) return "Δεν έχει γίνει έλεγχος ακόμη.";
  const when = new Date(record.at).toLocaleString("el-GR", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", hour12: false, timeZone });
  return `${updateWaiting(record, current) ? `Έχεις την ${current}.` : "Έχεις την τελευταία έκδοση."} Τελευταίος έλεγχος: ${when}.`;
}

/** What the Settings row shows: a check on demand under way, one that just failed, then what the last answer says. */
export type UpdateRowState = "checking" | "failed" | "waiting" | "current" | "never";

export function updateRowState(record: UpdateRecord | null, checking: boolean, failed: boolean, current: string = APP_VERSION): UpdateRowState {
  if (checking) return "checking";
  if (failed) return "failed";
  if (!record) return "never";
  return updateWaiting(record, current) ? "waiting" : "current";
}

/** A check on demand turns its ring for at least this long: the answer comes in a fraction of a second, and a ring
 *  that only flashed would not show that anything was asked. */
export const MIN_CHECK_MS = 700;

/** Only the Mac app checks: a build that knows its own version, in the desktop shell, on macOS. */
export function updateCheckSupported(): boolean {
  return APP_VERSION !== "" && isDesktopRuntime() && isMacPlatform();
}

const listeners = new Set<() => void>();
let cached: { raw: string | null; record: UpdateRecord | null } | null = null;

export function readRecord(): UpdateRecord | null {
  let raw: string | null = null;
  try { raw = preferenceStorage.getItem(UPDATE_CHECK_KEY); } catch { /* no storage: nothing is remembered */ }
  if (!cached || cached.raw !== raw) cached = { raw, record: parseRecord(raw) };
  return cached.record;
}

function writeRecord(record: UpdateRecord): void {
  try { preferenceStorage.setItem(UPDATE_CHECK_KEY, JSON.stringify(record)); } catch { /* as above */ }
  listeners.forEach(fn => fn());
}

const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export function useUpdateRecord(): UpdateRecord | null {
  return useSyncExternalStore(subscribe, readRecord, () => null);
}

let inFlight: Promise<UpdateRecord> | null = null;

/** Asks once (a second caller takes the same answer) and remembers what came back. Throws the Greek reason. */
export function checkForUpdate(now: number = Date.now()): Promise<UpdateRecord> {
  inFlight ??= api.latestRelease().then(found => {
    const record: UpdateRecord = { at: now, version: found.version, url: found.url, announced: readRecord()?.announced ?? null };
    writeRecord(record);
    return record;
  }).finally(() => { inFlight = null; });
  return inFlight;
}

export function openReleasePage(record: UpdateRecord): void {
  void nativeAction("open_external", { url: record.url }).catch(error => { toast.error((error as Error).message); });
}

/** Says a newer release exists: once per version, in a toast that stays until it is closed. */
export function announceUpdate(record: UpdateRecord): void {
  if (!updateWaiting(record) || record.announced === record.version) return;
  writeRecord({ ...record, announced: record.version });
  toast.info(`Υπάρχει νέα έκδοση του CrateMind: ${record.version}`, {
    description: `Έχεις την ${APP_VERSION}. Η λήψη γίνεται από τη σελίδα της έκδοσης· τίποτα δεν εγκαθίσταται μόνο του.`,
    action: { label: "Σελίδα λήψης", onClick: () => openReleasePage(record) },
    ...TASK_RESULT_TOAST,
  });
}

/** The quiet check: only with the setting on and a day after the last answer. A failure says nothing, and the next
 *  hourly tick tries again. */
function quietCheck(): void {
  if (!getPrefs().updateCheck || !checkDue(readRecord(), Date.now())) return;
  checkForUpdate().then(announceUpdate).catch(() => {});
}

/** Mounted once in AppShell. Outside the Mac app it does nothing and makes no request. */
export function useUpdateCheck(): void {
  useEffect(() => {
    if (!updateCheckSupported()) return;
    const first = window.setTimeout(quietCheck, FIRST_CHECK_DELAY_MS);
    const later = window.setInterval(quietCheck, RECHECK_TICK_MS);
    return () => { window.clearTimeout(first); window.clearInterval(later); };
  }, []);
}
