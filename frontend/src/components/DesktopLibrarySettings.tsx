/** Settings › «Συλλογή» › «Φάκελοι μουσικής», desktop app: one row per folder with its tracks, or what to do when it is
 *  not found; the rest (skipped subfolders, its own BPM range, its removal) opens at the row's «Επιλογές». The words and
 *  what is saved are in lib/musicFolders.ts. The web runner shows its own card (pages/Settings.tsx). */
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { api } from "../lib/api";
import { cn } from "../lib/cn";
import { nativeAction, stopMediaPlayback, type DesktopConfig, type LibraryRoot } from "../lib/desktopRuntime";
import { ChevronDown, Folder, Plus, TriangleAlert } from "../lib/icons";
import { TRACKS_REMOVED } from "../lib/libraryRemoval";
import { folderState, folderText, placesOf, removeFolderConfirm, shownFolders, withoutFolder, withPicked, type FolderCounts } from "../lib/musicFolders";
import { preferenceStorage } from "../lib/preferenceStorage";
import { ALREADY_SKIPPED, SKIPS_HELP, SKIP_BEFORE, alreadySkipped, outsideText, replaceSkips, skipFor, withSkip } from "../lib/scanSkips";
import { useLibraryRemoval } from "../lib/useLibraryRemoval";
import { BulkConfirmDialog } from "./names/BulkConfirmDialog";
import { SettingRow, SettingsCard } from "./settings/SettingRow";
import { Button } from "./ui/button";

export const FOLDERS_TITLE = "Φάκελοι μουσικής";
export const FOLDERS_DESCRIPTION = "Πού βρίσκεται η μουσική σου. Το CrateMind μόνο διαβάζει τα αρχεία: δεν τα μετακινεί, δεν τα αλλάζει και δεν τα σβήνει.";

type FolderFacts = { root: LibraryRoot; state: "off" | "away" | "ready"; places: string[]; count: number | undefined; skips: string[]; movable: boolean };

/** One folder as drawn (tests render it). */
export function MusicFolderRow({ folder: { root, state, places, count, skips, movable }, open, locked, range, onOpen, onFind, onUse, onRemove, onRemoveTracks, onSkip, onUnskip }: {
  folder: FolderFacts; open: boolean; locked: boolean;
  /** The folder's own BPM range, when one makes sense. */
  range?: ReactNode;
  onOpen: () => void; onFind: () => void; onUse: () => void; onRemove: () => void; onRemoveTracks: () => void;
  onSkip: () => void; onUnskip: (relative: string) => void;
}) {
  const panel = `music-folder-${root.root_key}`;
  const Mark = state === "ready" ? Folder : TriangleAlert;
  return (
    <div data-music-folder={state} className="p-0!">
      <SettingRow
        mark={<Mark aria-hidden className={cn("size-4", state === "ready" ? "text-cm-cyan" : "text-cm-amber")} />}
        label={places.map(place => <span key={place} className="block font-mono text-xs leading-5 break-all">{place}</span>)}
        help={<span className={state === "ready" ? undefined : "text-cm-amber"}>{folderText(state, count, movable)}</span>}
      >
        {state === "away" && movable && <Button variant="outline" size="sm" className="w-[152px]" disabled={locked} onClick={onFind}>Βρες τον φάκελο…</Button>}
        {state === "off" ? <>
          <Button variant="outline" size="sm" className="w-[120px]" disabled={locked} onClick={onUse}>Χρήση ξανά</Button>
          <Button variant="outline" size="sm" className="w-[176px]" disabled={locked} onClick={onRemoveTracks}>Αφαίρεση κομματιών…</Button>
        </> : (
          <Button variant="ghost" size="sm" className="w-[116px]" aria-expanded={open} aria-controls={panel} onClick={onOpen}>
            Επιλογές<ChevronDown aria-hidden className={cn("size-4 transition-transform motion-reduce:transition-none", open && "rotate-180")} />
          </Button>
        )}
      </SettingRow>
      {state !== "off" && (
        <div id={panel} hidden={!open} data-scan-skips className="ml-[42px] border-t border-cm-border [&>*]:pl-0">
          <SettingRow label="Υποφάκελοι που παραλείπονται" help={skips.length > 0 ? SKIPS_HELP : SKIP_BEFORE}>
            {root.local_prefix && <Button variant="outline" size="sm" className="w-[196px]" disabled={locked} onClick={onSkip}>Παράλειψη υποφακέλου…</Button>}
          </SettingRow>
          {skips.length > 0 && (
            <ul aria-label="Υποφάκελοι που παραλείπονται" className="mr-4 mb-3 divide-y divide-cm-border rounded-lg border border-cm-border">
              {skips.map(relative => <li key={relative} className="flex items-center gap-3 px-3 py-1.5">
                <span className="min-w-0 flex-1 break-all font-mono text-xs text-cm-text">{relative}</span>
                <Button variant="outline" size="xs" className="w-[100px]" disabled={locked} aria-label={`Να σαρώνεται ξανά ο υποφάκελος ${relative}`}
                  onClick={() => onUnskip(relative)}>Να σαρώνεται</Button>
              </li>)}
            </ul>
          )}
          {range && <SettingRow className="border-t border-cm-border" label="Εύρος BPM αυτού του φακέλου" help="Για φάκελο με άλλη μουσική, π.χ. downtempo. Ισχύει για νέες αναλύσεις.">{range}</SettingRow>}
          <SettingRow className="border-t border-cm-border" label="Αφαίρεση από το CrateMind" help="Σταματά να τον διαβάζει. Τα αρχεία του μένουν όπως είναι.">
            <Button variant="outline" size="sm" className="w-[168px]" disabled={locked} onClick={onRemove}>Αφαίρεση φακέλου…</Button>
          </SettingRow>
        </div>
      )}
    </div>
  );
}

/** `connectedRoots`: the folders the backend reads now, null until it said. `rangeOf`: the BPM range select of a folder, or nothing. */
export function DesktopLibrarySettings({ connectedRoots, rangeOf }: { connectedRoots: string[] | null; rangeOf?: (place: string) => ReactNode }) {
  const [config, setConfig] = useState<DesktopConfig | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [leaving, setLeaving] = useState<LibraryRoot | null>(null);
  const [counts, setCounts] = useState<FolderCounts>(null);
  const removal = useLibraryRemoval();
  const loadCounts = useCallback(() => {
    api.libraryRemoval().then(
      overview => setCounts(Object.fromEntries(overview.folders.map(folder => [folder.root_key, folder.count]))),
      () => setCounts(now => now ?? {}), // the rows show without a number
    );
  }, []);
  useEffect(() => {
    loadCounts();
    window.addEventListener(TRACKS_REMOVED, loadCounts);
    return () => window.removeEventListener(TRACKS_REMOVED, loadCounts);
  }, [loadCounts]);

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
  /** One change at a time; its failure is the card's red line. */
  async function act(change: () => Promise<void>) {
    setBusy(true); setError("");
    try { await change(); }
    catch (reason) { setError((reason as Error).message); }
    finally { setBusy(false); }
  }
  async function pick(): Promise<string[]> {
    const selected = await nativeAction<string[]>("pick_library_roots");
    return selected.canceled ? [] : selected.value ?? [];
  }
  const add = () => act(async () => {
    const picked = await pick();
    if (config && picked.length) await save(withPicked(config.library_roots, picked, counts));
  });
  // The folder was moved or renamed: the same tracks, read from the new place.
  const find = (root: LibraryRoot) => act(async () => {
    const picked = await pick();
    if (!config || !picked.length) return;
    if (picked.length !== 1) throw new Error("Διάλεξε έναν φάκελο: αυτόν που έχει τώρα τα ίδια αρχεία.");
    await save(config.library_roots.map(item => item.root_key === root.root_key ? { ...item, local_prefix: picked[0], enabled: true } : item));
  });
  const use = (root: LibraryRoot) => act(async () => {
    if (config) await save(config.library_roots.map(item => item.root_key === root.root_key ? { ...item, enabled: true } : item));
  });
  const remove = (root: LibraryRoot) => act(async () => {
    if (config) await save(withoutFolder(config.library_roots, root, counts));
    setLeaving(null);
  });
  // A subfolder the scan never walks: saved at once, read by the next scan, no restart (lib/scanSkips.ts).
  async function saveSkips(root: LibraryRoot, skips: string[]) {
    if (!config) return;
    const next = await api.patchScanSkips(replaceSkips(config.scan_skips ?? {}, root.root_key, skips));
    setConfig(next);
  }
  const skip = (root: LibraryRoot) => act(async () => {
    if (!config || !root.local_prefix) return;
    const picked = await pick();
    const current = config.scan_skips?.[root.root_key] ?? [];
    let next = current;
    for (const path of picked) {
      const relative = skipFor(root.local_prefix, path);
      if (relative === null) throw new Error(outsideText(root.local_prefix));
      if (alreadySkipped(next, relative)) {
        if (picked.length === 1) throw new Error(ALREADY_SKIPPED);
        continue;
      }
      next = withSkip(next, relative);
    }
    if (next !== current) await saveSkips(root, next);
  });
  const unskip = (root: LibraryRoot, relative: string) =>
    act(() => saveSkips(root, (config?.scan_skips?.[root.root_key] ?? []).filter(kept => kept !== relative)));

  const locked = busy || restarting || removal.busy;
  const ready = config !== null && connectedRoots !== null;
  const folders = config ? shownFolders(config.library_roots, counts) : [];
  return <SettingsCard
    title={FOLDERS_TITLE}
    action={<Button variant="outline" size="sm" className="w-[168px]" disabled={!config || locked} onClick={() => void add()}><Plus aria-hidden />Προσθήκη φακέλου</Button>}
    description={FOLDERS_DESCRIPTION}
  >
    {error && <p role="alert" className="px-4 text-xs text-cm-rose">{error}</p>}
    {restarting && <p role="status" className="px-4 text-xs text-cm-cyan">Η εφαρμογή κλείνει και ξανανοίγει με τους νέους φακέλους…</p>}
    {!ready && !error && <p role="status" className="px-4 text-xs text-cm-muted">Φόρτωση φακέλων…</p>}
    {ready && folders.length === 0 && <p className="px-4 text-xs text-cm-muted">Πρόσθεσε τον φάκελο με τη μουσική σου. Τα αρχεία μένουν στη θέση τους.</p>}
    {ready && folders.map(root => {
      const places = placesOf(root, config);
      return <MusicFolderRow key={root.root_key} locked={locked} open={open === root.root_key} range={rangeOf?.(places[0])}
        folder={{ root, places, state: folderState(root, config, connectedRoots), count: counts?.[root.root_key], skips: config.scan_skips?.[root.root_key] ?? [],
          movable: !config.scanned?.[root.root_key] }}
        onOpen={() => setOpen(now => now === root.root_key ? null : root.root_key)}
        onFind={() => void find(root)} onUse={() => void use(root)} onRemove={() => setLeaving(root)}
        onRemoveTracks={() => void removal.request({ scope: "folder", root_key: root.root_key, path: places[0] })}
        onSkip={() => void skip(root)} onUnskip={relative => void unskip(root, relative)} />;
    })}
    <BulkConfirmDialog busy={busy} confirm={leaving && config ? removeFolderConfirm(placesOf(leaving, config)[0], counts?.[leaving.root_key]) : null}
      onCancel={() => setLeaving(null)} onConfirm={() => { if (leaving) void remove(leaving); }} />
    {removal.dialog}
  </SettingsCard>;
}
