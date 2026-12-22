import { stopEngines } from "./audio/stretchDeck";

export function isDesktopRuntime(): boolean {
  return import.meta.env?.MODE === "desktop" ||
    (typeof document !== "undefined" && document.documentElement?.dataset.desktop === "true");
}

export type LibraryRoot = {
  root_key: string;
  logical_prefix: string;
  logical_flavor: "posix" | "windows";
  local_prefix: string | null;
  enabled: boolean;
};
/** `scan_skips`: per music folder (root_key), the subfolders the scan never walks (lib/scanSkips.ts). `scanned`: the part
 *  of a folder the scan reads, for one mapped by a wider place (its whole drive). */
export type DesktopConfig = {
  version: 1; revision: string; library_roots: LibraryRoot[]; scan_skips?: Record<string, string[]>; scanned?: Record<string, string[]>;
};

/** A folder the user just picked on this device, as a new music folder of the library. */
export function newLibraryRoot(path: string): LibraryRoot {
  return {
    root_key: crypto.randomUUID(), logical_prefix: path,
    logical_flavor: /^[a-z]:[\\/]|^\\\\/i.test(path) ? "windows" : "posix",
    local_prefix: path, enabled: true,
  };
}
export type NativeResult<T> = { canceled: boolean; value?: T };
export type NativeAction = "pick_library_roots" | "pick_export_dir" | "reveal_path" | "open_external"
  | "master_host_scan" | "master_host_start" | "master_host_stop" | "master_host_editor" | "master_host_bypass"
  | "set_menu_screens" | "set_window_material" | "set_window_theme" | "update_check_now" | "update_download_now" | "update_install_now" | "visuals_window";

export const LOGS_HELP = "Τι έκανε η εφαρμογή και τα σφάλματά της, το πολύ 4 MB. Αν κάτι πάει στραβά, στείλε το αρχείο cratemind.log μαζί με μια περιγραφή. Δεν περιέχει κλειδιά ή κωδικούς, μόνο ονόματα αρχείων όπου ένα σφάλμα τα αναφέρει και, για κάθε παύση ή εκκίνηση ενός deck μέσα σε εγγραφή, το κουμπί ή το πλήκτρο που πάτησες πριν από αυτήν.";

/** «Άνοιγμα φακέλου logs»: the app's log folder in Finder or Explorer, with `cratemind.log` selected. The backend picks
 *  the path (backend/app/desktop_runtime/native_actions.py); the page never names one. */
export function openLogsFolder(): Promise<unknown> {
  return nativeAction("reveal_path", { logs: true });
}

export function stopMediaPlayback(): void {
  stopEngines();
  document.querySelectorAll("audio").forEach(audio => {
    audio.pause(); audio.removeAttribute("src"); audio.load();
  });
}

/** May a hand link, rejection or undo be made between these two stored records? The web runner: always. The
 *  desktop app: two records, at least one of them a local file (two SoundCloud or Spotify records stay with the web
 *  app). Its backend twin is `require_local_side` / `local_side_allowed` in backend/app/api/identity.py; both sides
 *  read backend/tests/fixtures/identity_local_side.json. */
export function mayChangeIdentity(providerWorkflows: boolean, sources: { service: string }[]): boolean {
  return providerWorkflows || (sources.length === 2 && sources.some(source => source.service === "local"));
}

/** Does the link button show? On desktop it needs a local file on one side: the record itself (then any stored
 *  record can be searched for) or, for a remote record, the candidate it would be compared with. */
export function mayOfferLink(providerWorkflows: boolean, entityService?: string, targetService?: string): boolean {
  return providerWorkflows || entityService === "local" || targetService === "local";
}

/** `timeoutMs` gives up waiting on the page's side (the native side may still finish). */
export function nativeAction<T>(action: NativeAction, arguments_: Record<string, unknown> = {}, timeoutMs?: number): Promise<NativeResult<T>> {
  const signal = timeoutMs === undefined ? undefined : AbortSignal.timeout(timeoutMs);
  return fetch("/api/desktop/native-actions", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, arguments: arguments_ }), signal,
  }).then(async response => {
    const value = await response.json();
    // The status rides on the error (lib/labels.ts `errorStatus`): «Εγκατάσταση τώρα» toasts a refusal and stays silent
    // when the request dies with the closing app.
    // (lib/labels.ts `apiError`'s shape, built here: importing labels would close an import cycle through prefs.)
    if (!response.ok) throw Object.assign(new Error(typeof value.detail === "string" ? value.detail : "Η ενέργεια δεν ολοκληρώθηκε."), { status: response.status });
    return value;
  }).catch(error => {
    throw signal?.aborted ? new Error("Η ενέργεια δεν ολοκληρώθηκε εγκαίρως.") : error;
  });
}

export function interceptExternalLinks(onError: (message: string) => void): () => void {
  const handler = (event: MouseEvent) => {
    const anchor = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
    if (!anchor || event.defaultPrevented) return;
    const url = new URL(anchor.href, location.href);
    if (url.origin === location.origin || !["http:", "https:"].includes(url.protocol)) return;
    event.preventDefault();
    void nativeAction("open_external", { url: url.href }).catch(error => onError((error as Error).message));
  };
  document.addEventListener("click", handler);
  return () => document.removeEventListener("click", handler);
}
