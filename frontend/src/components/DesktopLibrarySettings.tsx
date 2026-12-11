import { useCallback, useEffect, useState } from "react";
import { api } from "../lib/api";
import { nativeAction, newLibraryRoot, stopMediaPlayback, type DesktopConfig, type LibraryRoot } from "../lib/desktopRuntime";
import { TRACKS_REMOVED, tracksText } from "../lib/libraryRemoval";
import { useLibraryRemoval } from "../lib/useLibraryRemoval";
import { preferenceStorage } from "../lib/preferenceStorage";
import { ALREADY_SKIPPED, SKIPS_HELP, SKIP_BEFORE, alreadySkipped, outsideText, replaceSkips, skipFor, withSkip } from "../lib/scanSkips";
import { Button } from "./ui/button";
import { SettingsCard } from "./settings/SettingRow";
import { cn } from "../lib/cn";

export function DesktopLibrarySettings({ connectedRoots }: { connectedRoots: string[] }) {
  const [config, setConfig] = useState<DesktopConfig | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [restarting, setRestarting] = useState(false);
  // How many tracks the library still holds for each switched-off folder (by root_key); they stay listed and do not
  // play, so the folder's row offers to remove them (records only, lib/useLibraryRemoval.tsx).
  const [heldTracks, setHeldTracks] = useState<Record<string, number>>({});
  const removal = useLibraryRemoval();
  const loadHeld = useCallback(() => {
    api.libraryRemoval().then(
      overview => setHeldTracks(Object.fromEntries(overview.folders.map(folder => [folder.root_key, folder.count]))),
      () => {}, // the rows stay as they are; the button simply does not show
    );
  }, []);
  useEffect(() => {
    loadHeld();
    window.addEventListener(TRACKS_REMOVED, loadHeld);
    return () => window.removeEventListener(TRACKS_REMOVED, loadHeld);
  }, [loadHeld]);

  useEffect(() => {
    let active = true;
    api.desktopConfig().then(value => { if (active) setConfig(value); })
      .catch(reason => { if (active) setError((reason as Error).message); });
    return () => { active = false; };
  }, []);

  async function save(roots: LibraryRoot[]) {
    await preferenceStorage.flush();
    await api.patchDesktopConfig(roots); // refused while a set records: the decks must then play on
    stopMediaPlayback();
    setRestarting(true);
  }
  async function choose(root?: LibraryRoot) {
    if (!config) return;
    setBusy(true); setError("");
    try {
      const selected = await nativeAction<string[]>("pick_library_roots");
      if (selected.canceled || !selected.value?.length) return;
      if (root && selected.value.length !== 1) throw new Error("Για την αντιστοίχιση επίλεξε έναν φάκελο.");
      const roots = root ? config.library_roots.map(item => item.root_key === root.root_key
        ? { ...item, local_prefix: selected.value![0], enabled: true } : item)
        : [...config.library_roots, ...selected.value.map(newLibraryRoot)];
      await save(roots);
    } catch (reason) { setError((reason as Error).message); }
    finally { setBusy(false); }
  }
  // A subfolder the scan never walks: saved at once, read by the next scan, no restart (lib/scanSkips.ts).
  async function saveSkips(root: LibraryRoot, skips: string[]) {
    if (!config) return;
    const next = await api.patchScanSkips(replaceSkips(config.scan_skips ?? {}, root.root_key, skips));
    setConfig(next);
  }
  async function skip(root: LibraryRoot) {
    if (!config || !root.local_prefix) return;
    setBusy(true); setError("");
    try {
      const selected = await nativeAction<string[]>("pick_library_roots");
      if (selected.canceled || !selected.value?.length) return;
      const current = config.scan_skips?.[root.root_key] ?? [];
      let next = current;
      for (const picked of selected.value) {
        const relative = skipFor(root.local_prefix, picked);
        if (relative === null) throw new Error(outsideText(root.local_prefix));
        if (alreadySkipped(next, relative)) {
          if (selected.value.length === 1) throw new Error(ALREADY_SKIPPED);
          continue;
        }
        next = withSkip(next, relative);
      }
      if (next !== current) await saveSkips(root, next);
    } catch (reason) { setError((reason as Error).message); }
    finally { setBusy(false); }
  }
  async function unskip(root: LibraryRoot, relative: string) {
    if (!config) return;
    setBusy(true); setError("");
    try { await saveSkips(root, (config.scan_skips?.[root.root_key] ?? []).filter(kept => kept !== relative)); }
    catch (reason) { setError((reason as Error).message); }
    finally { setBusy(false); }
  }
  async function toggle(root: LibraryRoot) {
    if (!config) return;
    setBusy(true); setError("");
    try { await save(config.library_roots.map(item => item.root_key === root.root_key ? { ...item, enabled: !item.enabled } : item)); }
    catch (reason) { setError((reason as Error).message); }
    finally { setBusy(false); }
  }

  // A group of the Settings window (Settings › «Συλλογή»): heading and hairline, «Προσθήκη φακέλου» at its end.
  return <SettingsCard
    title="Φάκελοι μουσικής σε αυτή τη συσκευή"
    action={<Button variant="outline" size="sm" disabled={!config || busy || restarting} onClick={() => void choose()}>Προσθήκη φακέλου</Button>}
    description={`Η αντιστοίχιση δείχνει πού βρίσκονται τα ίδια αρχεία σε αυτή τη συσκευή. Οι αλλαγές των φακέλων εφαρμόζονται με επανεκκίνηση της εφαρμογής. ${SKIP_BEFORE}`}
  ><div className="space-y-2 px-4 py-1.5">
    {error && <p role="alert" className="text-sm text-cm-rose">{error}</p>}
    {restarting && <p role="status" className="text-sm text-cm-cyan">Η εφαρμογή επανεκκινείται με τους νέους φακέλους…</p>}
    {!config && !error && <p role="status" className="text-sm text-cm-muted">Φόρτωση φακέλων…</p>}
    {config?.library_roots.length === 0 && <p className="text-sm text-cm-muted">Πρόσθεσε τον φάκελο με τη μουσική σου. Τα αρχεία παραμένουν στη θέση τους.</p>}
    <ul className="divide-y divide-cm-border">
      {config?.library_roots.map(root => {
        const status = !root.enabled ? "Ανενεργός" : !root.local_prefix ? "Χωρίς αντιστοίχιση"
          : connectedRoots.some(path => path === root.local_prefix || path.replace(/\\/g, "/").startsWith(root.local_prefix!.replace(/\\/g, "/").replace(/\/$/, "") + "/")) ? "Συνδεδεμένος" : "Μη συνδεδεμένος";
        const held = root.enabled ? 0 : heldTracks[root.root_key] ?? 0;
        const skips = config.scan_skips?.[root.root_key] ?? [];
        return <li key={root.root_key} className="flex flex-wrap items-center gap-3 py-2">
          <div className="min-w-0 flex-1">
            <p className="break-all font-mono text-xs text-cm-text">{root.logical_prefix}</p>
            <p className="mt-1 break-all text-xs text-cm-muted">{status}{root.local_prefix ? ` · ${root.local_prefix}` : ""}</p>
            {held > 0 && <p className="mt-1 text-xs text-cm-amber">
              {held === 1 ? "1 κομμάτι του μένει στη συλλογή και δεν παίζει." : `${tracksText(held)} του μένουν στη συλλογή και δεν παίζουν.`}
            </p>}
          </div>
          {held > 0 && <Button variant="outline" size="sm" disabled={busy || restarting || removal.busy}
            onClick={() => void removal.request({ scope: "folder", root_key: root.root_key, path: root.logical_prefix })}>Αφαίρεση tracks…</Button>}
          <Button variant="outline" size="sm" disabled={busy || restarting} onClick={() => void choose(root)}>Αντιστοίχιση φακέλου</Button>
          <Button variant="outline" size="sm" className={cn("w-[136px]", root.enabled ? "text-cm-muted" : "border-cm-cyan/40 text-cm-cyan")} disabled={busy || restarting} onClick={() => void toggle(root)}>{root.enabled ? "Απενεργοποίηση" : "Ενεργοποίηση"}</Button>
          {root.local_prefix && <div data-scan-skips className="basis-full space-y-1.5">
            {skips.length > 0 && <>
              <p className="micro-caption text-cm-faint">Υποφάκελοι που δεν σαρώνονται</p>
              <ul className="divide-y divide-cm-border rounded-lg border border-cm-border">
                {skips.map(relative => <li key={relative} className="flex items-center gap-3 px-3 py-1.5">
                  <span className="min-w-0 flex-1 break-all font-mono text-xs text-cm-text">{relative}</span>
                  <Button variant="outline" size="xs" disabled={busy || restarting} aria-label={`Να σαρώνεται ξανά ο υποφάκελος ${relative}`}
                    onClick={() => void unskip(root, relative)}>Να σαρώνεται</Button>
                </li>)}
              </ul>
              <p className="text-xs leading-relaxed text-pretty text-cm-muted">{SKIPS_HELP}</p>
            </>}
            <Button variant="outline" size="xs" disabled={busy || restarting} onClick={() => void skip(root)}>Παράλειψη υποφακέλου…</Button>
          </div>}
        </li>;
      })}
    </ul>
    {removal.dialog}
  </div></SettingsCard>;
}
