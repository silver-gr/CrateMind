import { useCallback, useEffect, useRef, useState } from "react";
import { useListMotion } from "../lib/useListMotion";
import { toast } from "sonner";
import { api } from "../lib/api";
import { TASK_RESULT_TOAST, translateDuplicateReason, translateJobError, translateJobMessage } from "../lib/labels";
import type { DuplicateGroup, Job, MovedPair, MovedTrack, MovedTracks } from "../lib/types";
import { keeperReasonLabel, loadDeclined, openPairs, pairKey, saveDeclined } from "../lib/relink";
import { GlassPanel } from "../components/ui/GlassPanel";
import { SectionHeader } from "../components/ui/SectionHeader";
import { ViewHead } from "../components/library/ViewHead";
import { LoadingLine } from "../components/ui/LoadingLine";
import { ReadFailure } from "../components/ui/ReadFailure";
import { SettingsLink } from "../components/SettingsLink";
import { pollDuplicateScan } from "../lib/jobPolling";
import { readWithTimeout, verifiedCount, verifiedList } from "../lib/readWithTimeout";
import { useVerifiedRead } from "../lib/useVerifiedRead";
import { jobStatusHref } from "../lib/settingsSections";
import { EmptyState } from "../components/ui/EmptyState";
import { EmptyLibraryGate } from "../components/EmptyLibrary";
import { Button } from "@/components/ui/button";
import { ActionContextMenu } from "../components/ui/context-menu";
import { useTrackMenu, type TrackMenuSubject } from "../lib/menus/useTrackMenu";
import { eitherMenu, type Either, type MenuSource } from "../lib/menus/entries";
import { duplicateGroupMenuEntries, movedPairMenuEntries } from "../lib/menus/duplicateMenu";
import { useCapabilities } from "../lib/capabilities";
import { copyText } from "../lib/clipboard";
import { nativeAction } from "../lib/desktopRuntime";
import { Boxes, CheckCircle2, Ban, Loader2, Crosshair, Replace, Trash2 } from "../lib/icons";
import { REMOVE_ITEM, TRACKS_REMOVED } from "../lib/libraryRemoval";
import { useLibraryRemoval } from "../lib/useLibraryRemoval";
import { useReplaceFile } from "../lib/useReplaceFile";
import { REPLACE_HERE, REPLACE_HERE_TITLE, oldCopyOf } from "../lib/replaceFile";
import { holdWholeWidth } from "../lib/wholeWidth";
import { VIEW_COLUMN as COLUMN, VIEW_HEAD_COLUMN as HEAD_COLUMN } from "../lib/viewColumn";
import type { LibraryViewProps } from "../lib/libraryViews";
import { QUALITY_LABEL, QUALITY_TONE, qualityTitle, qualityVerdict } from "../lib/fileQuality";
import { bestCopyNote } from "../lib/replaceList";
import { SmartChip } from "../components/ui/SmartChip";

// The last «Μετακινημένα κομμάτια» answer, kept while the app runs: the call decodes fingerprints and can take
// seconds, so a return to the view shows it at once and reads it again in the background. A removal or a merge
// drops it, since its pairs may name records that are gone.
let movedCache: MovedTracks | null = null;
if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener(TRACKS_REMOVED, () => { movedCache = null; });
}

function fmtDur(s?: number | null) {
  if (!s) return "--:--";
  return `${Math.floor(s / 60)}:${Math.floor(s % 60).toString().padStart(2, "0")}`;
}

function MovedRow({ label, track }: { label: string; track: MovedTrack }) {
  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
        <span className="w-24 shrink-0 micro-caption text-cm-faint">{label}</span>
        <span className="truncate text-sm text-cm-text">
          <span className="text-cm-muted">{track.artist}</span>
          {track.artist && track.title ? " — " : ""}
          {track.title}
        </span>
        <span className="font-mono text-xs tabular-nums text-cm-muted">{fmtDur(track.duration)}</span>
        <span className="font-mono text-2xs uppercase tracking-wide text-cm-faint">{track.extension}</span>
      </div>
      <div className="truncate font-mono text-2xs text-cm-faint" title={track.absolute_path}>
        {track.absolute_path}
      </div>
    </div>
  );
}

/** «Μετακινημένα κομμάτια»: missing tracks with the user's work, beside the file found with the same audio.
 *  Nothing is merged until the user confirms a pair (or all shown); the files are never touched. */
function MovedTracksSection({ moved, reload }: { moved: MovedTracks; reload: () => void }) {
  const [declined, setDeclined] = useState(loadDeclined);
  const [merging, setMerging] = useState(false);
  const canReveal = useCapabilities().native_dialogs;
  const pairs = openPairs(moved.pairs, declined);
  const hiddenCount = moved.pairs.length - pairs.length;
  const count = (n: number) => n.toLocaleString("el-GR");

  function setAnswers(next: string[]) {
    setDeclined(next);
    saveDeclined(next);
  }

  async function confirm(chosen: MovedPair[]) {
    setMerging(true);
    movedCache = null;
    try {
      const done = await api.mergeMovedTracks(chosen.map(p => ({ old_id: p.old.track_id, new_id: p.new.track_id })));
      if (done.merged > 0) {
        toast.success(done.merged === 1 ? "Τα δεδομένα πέρασαν στο νέο αρχείο" : `Τα δεδομένα πέρασαν σε ${count(done.merged)} νέα αρχεία`);
      }
      if (done.skipped > 0) {
        toast.warning(done.skipped === 1 ? "1 ζευγάρι δεν ισχύει πια και έμεινε όπως ήταν" : `${count(done.skipped)} ζευγάρια δεν ισχύουν πια και έμειναν όπως ήταν`);
      }
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setMerging(false);
      reload();
    }
  }

  // A right-click on a pair: its two answers, the new file's folder and both paths.
  const pairMenu = {
    entries: (pair: MovedPair) => movedPairMenuEntries(pair, {
      merging,
      confirm: chosen => void confirm([chosen]),
      decline: chosen => setAnswers([...declined, pairKey(chosen)]),
      reveal: canReveal ? chosen => {
        void nativeAction("reveal_path", { track_id: chosen.new.track_id }).catch(error => toast.error((error as Error).message));
      } : undefined,
      copy: text => void copyText(text),
    }),
  };

  if (moved.missing_with_data === 0) return null;
  return (
    <GlassPanel className={`${COLUMN} mb-4 p-4`}>
      <SectionHeader>Μετακινημένα κομμάτια</SectionHeader>
      <p className="mb-3 text-xs text-cm-muted">
        Κομμάτια που λείπουν και έχουν δικά σου δεδομένα (προφίλ, tags, cues, sets, σημειώσεις, ιστορικό), δίπλα στο αρχείο που
        βρέθηκε με τον ίδιο ήχο και την ίδια διάρκεια. Αν επιβεβαιώσεις ένα ζευγάρι, τα δεδομένα περνούν στο νέο αρχείο και η
        παλιά εγγραφή φεύγει από τη συλλογή. Τίποτα δεν γίνεται αυτόματα και τα αρχεία δεν αλλάζουν.
      </p>
      {pairs.length === 0 ? (
        <p className="text-xs text-cm-muted">
          Δεν υπάρχει ζευγάρι για έλεγχο. {count(moved.missing_with_data)} κομμάτια που λείπουν έχουν δικά σου δεδομένα.
          Αν μόλις έκανες σάρωση, τρέξε «Fingerprint» στις Ρυθμίσεις, για να ελεγχθούν και τα νέα αρχεία.
        </p>
      ) : (
        <ActionContextMenu menu={pairMenu} rowSelector="[data-pair-key]" pick={row => pairs.find(pair => pairKey(pair) === row.dataset.pairKey)}>
        <div className="divide-y divide-cm-border overflow-hidden rounded-lg border border-cm-border bg-cm-contrast/[0.03]">
          {pairs.map(pair => (
            <div
              key={pairKey(pair)}
              data-pair-key={pairKey(pair)}
              className="grid grid-cols-[1fr_auto] items-center gap-x-4 px-3 py-2"
            >
              <div className="min-w-0 space-y-1.5">
                <MovedRow label="Παλιό (λείπει)" track={pair.old} />
                <MovedRow label="Νέο αρχείο" track={pair.new} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Button
                  onClick={() => confirm([pair])}
                  disabled={merging}
                  variant="outline"
                  size="xs"
                  className="border-cm-chartreuse/25 bg-cm-chartreuse/12 font-medium text-cm-chartreuse hover:bg-cm-chartreuse/20 hover:text-cm-chartreuse"
                >
                  <CheckCircle2 />
                  Είναι το ίδιο
                </Button>
                <Button
                  onClick={() => setAnswers([...declined, pairKey(pair)])}
                  disabled={merging}
                  variant="outline"
                  size="xs"
                  className="border-cm-contrast/10 bg-cm-contrast/5 font-medium text-cm-muted hover:bg-cm-contrast/10 hover:text-cm-muted"
                >
                  <Ban />
                  Όχι
                </Button>
              </div>
            </div>
          ))}
        </div>
        </ActionContextMenu>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-cm-muted">
        {pairs.length > 1 && (
          <Button onClick={() => confirm(pairs)} disabled={merging} variant="outline" size="sm">
            {merging ? <Loader2 className="animate-spin" /> : <CheckCircle2 />}
            Επιβεβαίωση και των {count(pairs.length)}
          </Button>
        )}
        {hiddenCount > 0 && (
          <Button onClick={() => setAnswers([])} variant="link" size="sm" className="h-auto p-0 text-xs text-cm-muted">
            Εμφάνιση όσων απέρριψα ({count(hiddenCount)})
          </Button>
        )}
        {moved.not_checked > 0 && (
          <span>Δεν ελέγχθηκαν {count(moved.not_checked)} κομμάτια που λείπουν, γιατί δεν έχουν fingerprint ή διάρκεια.</span>
        )}
        {moved.ambiguous > 0 && (
          <span>{count(moved.ambiguous)} κομμάτια έχουν πάνω από ένα πιθανό νέο αρχείο και δεν προτείνονται.</span>
        )}
      </div>
    </GlassPanel>
  );
}

/** The Library's «Διπλότυπα» view. It does not follow the Library's search: it lists every group that waits for a
 *  decision and every moved-track pair. Of the view props it takes only `onQuery`, for the track menu's artist. */
export default function Duplicates({ onQuery }: Partial<Pick<LibraryViewProps, "onQuery">> = {}) {
  const [scanning, setScanning] = useState(false);
  const [scanNotice, setScanNotice] = useState<{ id: number; status: "continuing" | "unavailable" } | null>(null);
  const animateRef = useListMotion<HTMLDivElement>();
  // Each list shows as it arrives: the moved-track pass decodes fingerprints and can take seconds.
  const readGroups = useCallback((signal: AbortSignal) => api.listDuplicates(signal).then(verifiedList), []);
  const readMoved = useCallback(async (signal: AbortSignal) => {
    const result = await api.listMovedTracks(signal);
    verifiedList(result?.pairs);
    verifiedCount({ count: result.missing_with_data });
    verifiedCount({ count: result.ambiguous });
    verifiedCount({ count: result.not_checked });
    if (!signal.aborted) movedCache = result;
    return result;
  }, []);
  const { data: groups, state: groupsState, reload: loadGroups } = useVerifiedRead(readGroups);
  const { data: moved, state: movedState, reload: loadMoved } = useVerifiedRead(readMoved, { initial: movedCache });
  const load = useCallback(() => {
    void loadGroups();
    void loadMoved();
  }, [loadGroups, loadMoved]);
  const scanFollow = useRef<AbortController | null>(null);
  useEffect(() => () => scanFollow.current?.abort(), []);

  async function followScan(jobId?: number) {
    if (scanFollow.current) return;
    const follow = new AbortController();
    scanFollow.current = follow;
    setScanning(true);
    setScanNotice(null);
    try {
      let job: Job | null = null;
      if (jobId === undefined) {
        toast.info("Έλεγχος για διπλότυπα…");
        job = await api.startDuplicateScan();
        if (!Number.isSafeInteger(job?.id) || job.id <= 0) throw new Error("Η κατάσταση του ελέγχου είναι άγνωστη.");
        jobId = job.id;
      }
      const readStatus = (id: number, signal: AbortSignal) => readWithTimeout(s => api.scanStatus(id, s), signal);
      const result = await pollDuplicateScan(jobId, job, readStatus, follow.signal);
      if (follow.signal.aborted || result.status === "cancelled") return;
      if (result.status === "done") {
        toast.success(result.job.message ? translateJobMessage(result.job.message) : "Ο έλεγχος διπλοτύπων ολοκληρώθηκε", TASK_RESULT_TOAST);
        load();
      } else if (result.status === "error") {
        toast.error(translateJobError(result.job.error, "Ο έλεγχος διπλοτύπων απέτυχε"), TASK_RESULT_TOAST);
      } else if (result.status === "continuing" || result.status === "unavailable") {
        setScanNotice({ id: jobId, status: result.status });
      }
    } catch (e) {
      if (!follow.signal.aborted) toast.error((e as Error).message);
    } finally {
      if (!follow.signal.aborted) setScanning(false);
      scanFollow.current = null;
    }
  }

  // «Αφαίρεση από τη συλλογή…» for a copy's record (never its file); both lists are read again after it.
  const removal = useLibraryRemoval(load);
  type Copy = DuplicateGroup["tracks"][number];
  const copyName = (t: Copy) => (t.artist && t.title ? `${t.artist} – ${t.title}` : t.title || t.artist || t.absolute_path);
  const removeCopy = (t: Copy) => void removal.request({ scope: "tracks", track_ids: [t.track_id], name: copyName(t) });
  // «Αντικατάσταση με αυτό…» on the copy to keep: the work on the group's other copy moves to it (never a file).
  const replacing = useReplaceFile(load);
  const replaceWith = (g: DuplicateGroup, newId: number) => {
    const old = oldCopyOf(g, newId);
    if (old) replacing.request(old.track_id, newId);
  };

  async function resolve(g: DuplicateGroup, masterId: number | null, status: string) {
    await api.resolveDuplicate(g.id, {
      status,
      master_track_id: masterId ?? undefined,
    });
    void loadGroups();
    // The decision is recorded, and the other copies' records stay in the library: offer to remove them.
    const others = masterId === null ? [] : g.tracks.filter(t => t.track_id !== masterId);
    if (status === "resolved" && others.length > 0) {
      toast.success("Η ομάδα σημειώθηκε ως λυμένη", {
        description: others.length === 1
          ? "Η εγγραφή του άλλου αντιγράφου μένει στη συλλογή."
          : `Οι εγγραφές των άλλων ${others.length.toLocaleString("el-GR")} αντιγράφων μένουν στη συλλογή.`,
        duration: 15000,
        action: {
          label: others.length === 1 ? "Αφαίρεσή της…" : "Αφαίρεσή τους…",
          onClick: () => void removal.request({
            scope: "tracks", track_ids: others.map(t => t.track_id), name: others.length === 1 ? copyName(others[0]) : undefined,
          }),
        },
      });
    }
  }

  // A group's track: the track menu (loaded on open), then «master + επίλυση» as its button. The group itself: «αγνόηση».
  // The artist's tracks open in the Library's table, through the Library's own search.
  const { menu: trackMenu, dialogs: trackMenuDialogs } = useTrackMenu({ openArtist: onQuery && (artist => onQuery(`artist:"${artist}"`)) });
  const groupMenu: MenuSource<DuplicateGroup> = { entries: group => duplicateGroupMenuEntries(() => void resolve(group, null, "ignored")) };
  const menu = eitherMenu(trackMenu, groupMenu);
  function pick(row: HTMLElement): Either<TrackMenuSubject, DuplicateGroup> | null {
    const group = groups?.find(g => g.id === Number(row.dataset.groupId));
    if (!group) return null;
    if (!row.dataset.trackId) return { second: group };
    const id = Number(row.dataset.trackId);
    return { first: {
      kind: "ref",
      id,
      placeItems: [
        { type: "item", icon: CheckCircle2, label: "Ορισμός ως master και επίλυση", onSelect: () => void resolve(group, id, "resolved") },
        oldCopyOf(group, id) && { type: "item", icon: Replace, label: REPLACE_HERE, onSelect: () => replaceWith(group, id) },
        { type: "item", icon: Trash2, label: REMOVE_ITEM, onSelect: () => { const copy = group.tracks.find(t => t.track_id === id); if (copy) removeCopy(copy); } },
      ],
    } };
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {trackMenuDialogs}
      {removal.dialog}
      {replacing.dialog}
      <ViewHead
        className={HEAD_COLUMN}
        title="Έλεγχος διπλοτύπων"
        count={groups ? `${groups.length.toLocaleString("el-GR")} ομάδες${groupsState === "failed" ? " · προηγούμενη μέτρηση" : ""}` : undefined}
        subtitle="Τα αρχεία δεν διαγράφονται ούτε μετακινούνται. Διάλεξε master copy και σημείωσε την ομάδα ως λυμένη — το CrateMind καταγράφει μόνο την απόφαση. Με «Αντικατάσταση με αυτό…» τα δεδομένα σου από το άλλο αντίγραφο περνούν στο αρχείο που κρατάς. Με «Αφαίρεση…» φεύγει από τη συλλογή η εγγραφή ενός αντιγράφου που δεν θέλεις, ποτέ το αρχείο του."
        actions={
          <Button onClick={() => void followScan()} disabled={scanning || scanNotice !== null} variant="soft" size="sm">
            {scanning ? <Loader2 className="animate-spin" /> : <Crosshair />}
            {scanning ? "Εντοπισμός…" : "Εντοπισμός"}
          </Button>
        }
      />
      {/* pb-24: nothing ends under the Library's floating buttons. */}
      <div className="min-h-0 flex-1 overflow-auto px-6 py-5 pb-24 scroll-fade-y">
        {scanNotice && (
          <div className={`${COLUMN} mb-4 space-y-2 text-xs`}>
            {scanNotice.status === "continuing" ? <p role="status">Ο έλεγχος διπλοτύπων συνεχίζεται.</p> : (
              <ReadFailure message="Η κατάσταση του ελέγχου είναι άγνωστη."
                onRetry={() => void followScan(scanNotice.id)} />
            )}
            <SettingsLink className="text-cm-cyan underline" to={jobStatusHref(scanNotice.id)}>Προβολή εργασίας</SettingsLink>
            {scanNotice.status === "continuing" && (
              <Button className="ml-2" variant="outline" size="sm" onClick={() => void followScan(scanNotice.id)}>
                Έλεγχος κατάστασης
              </Button>
            )}
          </div>
        )}
        {(groupsState === "failed" || movedState === "failed") && (
          <div className={`${COLUMN} mb-4`}>
            <ReadFailure
              message={groupsState === "failed" && movedState === "failed" ? "Δεν φορτώθηκαν τα διπλότυπα και τα μετακινημένα κομμάτια."
                : groupsState === "failed" ? "Δεν φορτώθηκαν τα διπλότυπα." : "Δεν φορτώθηκαν τα μετακινημένα κομμάτια."}
              stale={(groupsState === "failed" && !!groups?.length) || (movedState === "failed" && !!moved?.missing_with_data)}
              onRetry={() => {
                if (groupsState === "failed") void loadGroups();
                if (movedState === "failed") void loadMoved();
              }} />
          </div>
        )}
        {moved && (movedState !== "failed" || moved.pairs.length > 0) && <MovedTracksSection moved={moved} reload={load} />}
        {groups === null ? (
          groupsState === "loading" && <LoadingLine label="Φόρτωση διπλοτύπων…" />
        ) : groups.length === 0 ? (
          // An empty library says how to add music; with tracks in it, the search for duplicates has found none or has not run.
          groupsState === "ready" && <EmptyLibraryGate>
            <EmptyState icon={Boxes} title="Δεν υπάρχουν ομάδες διπλοτύπων">
              Πάτησε «Εντοπισμός» για να ψάξει το CrateMind διπλότυπα στη συλλογή σου.
            </EmptyState>
          </EmptyLibraryGate>
        ) : (
          <ActionContextMenu menu={menu} rowSelector="[data-group-id]" pick={pick}>
          <div className={`${COLUMN} space-y-4`} ref={animateRef}>
            {groups.map((g) => (
              <GlassPanel key={g.id} data-group-id={g.id} className="p-4">
                <SectionHeader>{g.reason ? translateDuplicateReason(g.reason) : "Πιθανό διπλότυπο"}</SectionHeader>
                <div className="divide-y divide-cm-border overflow-hidden rounded-lg border border-cm-border bg-cm-contrast/[0.03]">
                  {g.tracks.map((t) => (
                    <div
                      key={t.track_id}
                      data-track-id={t.track_id}
                      data-group-id={g.id}
                      className="grid grid-cols-[1fr_auto] items-center gap-x-4 px-3 py-2"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                          <span className="truncate text-sm text-cm-text">
                            <span className="text-cm-muted">{t.artist}</span>
                            {t.artist && t.title ? " — " : ""}
                            {t.title}
                          </span>
                          <span className="font-mono text-xs tabular-nums text-cm-muted">{fmtDur(t.duration)}</span>
                          {t.bpm ? (
                            <span className="font-mono text-xs tabular-nums text-cm-cyan">{t.bpm.toFixed(0)} BPM</span>
                          ) : null}
                          <span className="font-mono text-2xs uppercase tracking-wide text-cm-faint">{t.extension}</span>
                          {t.missing && (
                            <span className="rounded-full border border-cm-amber/25 bg-cm-amber/10 px-2 py-0.5 text-2xs text-cm-amber">
                              λείπει το αρχείο
                            </span>
                          )}
                          {/* The copy's quality verdict, shown when the copies differ, so «Καλύτερη ποιότητα» says why. */}
                          {(g.best_quality?.length ?? 0) > 0 && qualityVerdict(t) && (
                            <SmartChip tone={QUALITY_TONE[qualityVerdict(t)!]} title={qualityTitle(t)} className="px-1.5 py-0.5 text-2xs">
                              {QUALITY_LABEL[qualityVerdict(t)!]}
                            </SmartChip>
                          )}
                          {bestCopyNote(g.tracks, g.best_quality, t.track_id) && (
                            <span data-best-quality className="rounded-full border border-cm-chartreuse/25 bg-cm-chartreuse/10 px-2 py-0.5 text-2xs text-cm-chartreuse">
                              {bestCopyNote(g.tracks, g.best_quality, t.track_id)}
                            </span>
                          )}
                          {g.suggested_keep?.track_id === t.track_id && g.suggested_keep.reason !== "quality" && (
                            <span className="rounded-full border border-cm-cyan/25 bg-cm-cyan/10 px-2 py-0.5 text-2xs text-cm-cyan">
                              Προτεινόμενο για κράτημα
                              {keeperReasonLabel(g.suggested_keep.reason) ? `: ${keeperReasonLabel(g.suggested_keep.reason)}` : ""}
                            </span>
                          )}
                        </div>
                        <div className="truncate font-mono text-2xs text-cm-faint" title={t.absolute_path}>
                          {t.absolute_path}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {oldCopyOf(g, t.track_id) && (
                          <Button
                            ref={holdWholeWidth}
                            onClick={() => replaceWith(g, t.track_id)}
                            disabled={replacing.busy}
                            title={REPLACE_HERE_TITLE}
                            variant="outline"
                            size="xs"
                            data-replace-here
                            className="border-cm-cyan/25 bg-cm-cyan/10 font-medium text-cm-cyan hover:bg-cm-cyan/20 hover:text-cm-cyan"
                          >
                            <Replace />
                            {REPLACE_HERE}
                          </Button>
                        )}
                        <Button
                          ref={holdWholeWidth}
                          onClick={() => resolve(g, t.track_id, "resolved")}
                          variant="outline"
                          size="xs"
                          className="border-cm-chartreuse/25 bg-cm-chartreuse/12 font-medium text-cm-chartreuse hover:bg-cm-chartreuse/20 hover:text-cm-chartreuse"
                        >
                          <CheckCircle2 />
                          master + επίλυση
                        </Button>
                        <Button
                          ref={holdWholeWidth}
                          onClick={() => removeCopy(t)}
                          disabled={removal.busy}
                          variant="outline"
                          size="xs"
                          className="border-cm-contrast/10 bg-cm-contrast/5 font-medium text-cm-muted hover:bg-cm-contrast/10 hover:text-cm-muted"
                        >
                          <Trash2 />
                          Αφαίρεση…
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="mt-3 flex">
                  <Button
                    onClick={() => resolve(g, null, "ignored")}
                    variant="outline"
                    size="sm"
                    className="border-cm-contrast/10 bg-cm-contrast/5 font-medium text-cm-muted hover:bg-cm-contrast/10 hover:text-cm-muted"
                  >
                    <Ban />
                    Δεν είναι διπλότυπο (αγνόηση)
                  </Button>
                </div>
              </GlassPanel>
            ))}
          </div>
          </ActionContextMenu>
        )}
      </div>
    </div>
  );
}
