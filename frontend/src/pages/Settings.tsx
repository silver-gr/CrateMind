import { PlaybackOptions } from "../components/PlaybackOptions";
import { ThemeSwitch } from "../components/ThemeSwitch";
import { PalettePicker } from "../components/settings/PalettePicker";
import { FONT_SIZE_LABEL, FONT_SIZE_OPTIONS, ROW_SIZE_LABEL, ROW_SIZE_OPTIONS, TABLE_SIZE_HELP, fontSizeOf, rowSizeOf } from "../lib/tableLook";
import { PAD_MODE_HELP } from "../lib/bankPads";
import { PAD_BANK_LABEL } from "../lib/padBank";
import { padBankButtons, useControllerDevice } from "../lib/controllers";
import { controllerCardText, showsFxButtons } from "../lib/controllerUi";
import { MasterHostSection } from "../components/MasterHostSection";
import { TestToolsSettings } from "../components/TestToolsSettings";
import { NowPlayingSettings } from "../components/NowPlayingSettings";
import { MixRecordSetting } from "../components/MixRecordSetting";
import { OscOutSettings } from "../components/OscOutSettings";
import BackgroundPicker from "../components/backgrounds/BackgroundPicker";
import { FactsPartSetting, WaveformStructureSettings } from "../components/WaveformStructureSettings";
import { DeckLayoutSettings } from "../components/DeckLayoutSettings";
import { DesignRow } from "../components/DesignRow";
import { profileBusy, sayDesignWaits } from "../lib/design";
import { MilkdropSettings } from "../components/MilkdropSettings";
import { SeeThroughSettings } from "../components/SeeThroughSettings";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Link } from "react-router-dom";
import { viewHref } from "../lib/libraryViews";
import { Dialog as DialogPrimitive, Tabs as TabsPrimitive } from "radix-ui";
import { toast } from "sonner";
import { hasProviderWorkflows, useCapabilities } from "../lib/capabilities";
import { isDesktopRuntime, LOGS_HELP, openLogsFolder } from "../lib/desktopRuntime";
import { announceExport } from "../lib/exportDone";
import { ExportFolderSettings } from "../components/ExportFolderSettings";
import { APP_VERSION, CHANGELOG_TITLE, openAbout, openReleaseHistory } from "../lib/appInfo";
import { openGlossary } from "../lib/glossary";
import { openFirstSteps, openTransitionsGuide } from "../lib/firstSteps";
import { HINTS_HELP, HINTS_LABEL, updateTourState, useTourState } from "../lib/tour";
import { api } from "../lib/api";
import type { Job } from "../lib/types";
import { pollJob, type JobConnection } from "../lib/jobPolling";
import { heldBackRoots, scanHeldBack, scanMissingCount } from "../lib/relink";
import { jobKindLabel, jobStatusLabel } from "../lib/labels";
import { SmartChip } from "../components/ui/SmartChip";
import { BpmAnalysisCard } from "../components/BpmAnalysisCard";
import { AnalysisStopRow, ReanalyzeButton, ScanStopRow } from "../components/AnalysisRunControls";
import { announceJobEnd, JOB_STARTED, runningJob } from "../lib/jobRun";
import { hasResult, openAnalysis, showResult } from "../lib/analysisWindow";
import { canStopAnalysis, canStopScan, wasStopped } from "../lib/analysisRun";
import { isScan } from "../lib/scanResult";
import { playedWhen } from "../lib/libraryExtras";
import { jobMark, jobPercentText } from "../lib/jobMark";
import { StatusMark } from "../components/ui/StatusMark";
import { ReadFailure } from "../components/ui/ReadFailure";
import { useVerifiedRead } from "../lib/useVerifiedRead";
import { DjayBeatgridCard } from "../components/DjayBeatgridCard";
import { TraktorKeyCard } from "../components/TraktorKeyCard";
import { UpdateSettings } from "../components/UpdateSettings";
import { DesktopLibrarySettings, FOLDERS_DESCRIPTION, FOLDERS_TITLE } from "../components/DesktopLibrarySettings";
import { LibraryRemovalSettings } from "../components/LibraryRemovalSettings";
import { MusicMirrorSettings } from "../components/MusicMirrorSettings";
import { LibraryExchangeSettings } from "../components/LibraryExchangeSettings";
import { BackupRestoreSettings } from "../components/BackupRestoreSettings";
import { MetadataImportSettings } from "../components/MetadataImportSettings";
import { JSON_EXPORT_LABEL, jsonExportHelp } from "../lib/backups";
import { VocabularySettings } from "../components/VocabularySettings";
import { LlmFold } from "../components/LlmSettings";
import { NamesSettings } from "../components/NamesSettings";
import { OldFieldConversions } from "../components/OldFieldConversions";
import { CueRulesSettings } from "../components/CueRulesSettings";
import { SettingsToolbar, type SectionMark } from "../components/settings/SettingsToolbar";
import { ChoiceGroup, SettingRow, SettingsCard, SettingToggle } from "../components/settings/SettingRow";
import { FoldsContext, SettingsPair } from "../components/settings/SettingsTile";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { RATING_HINTS_HELP } from "../lib/ratingHints";
import { getPref, setPref, usePref } from "../lib/prefs";
import { RECORDING_FORMAT_HELP, RECORDING_FORMAT_OPTIONS } from "../lib/recordingCore";
import { setCrossfaderCurve, setStartPitchRange } from "../lib/mixer";
import { FilterFxSettings } from "../components/FilterFxSettings";
import { MixExitsSetting } from "../components/MixExitsSetting";
import { setPurePlay } from "../lib/audio/stretchDeck";
import { PURE_PLAY_HELP, PURE_PLAY_LABEL, PURE_PLAY_LATER } from "../lib/purePlayText";
import { PHRASE_METER_HELP, PHRASE_METER_LABEL } from "../lib/phraseMeter";
import { preferenceStorage } from "../lib/preferenceStorage";
import { followAnalysisJob } from "../lib/bpmUpdates";
import {
  activeRootRanges,
  activeTempoRange,
  DEFAULT_DJ_RANGE,
  DJ_RANGE_KEYS,
  isDjRangeKey,
  TEMPO_RANGE_LABELS,
  type DjRangeKey,
} from "../lib/tempoRanges";
import {
  anchorDomId,
  matchSettingsAnchor,
  matchSettingsSections,
  pickSettingsTarget,
  resolveSettingsTarget,
  settingsJobId,
  SETTINGS_ANCHORS,
  SETTINGS_SECTIONS,
  type SettingsSectionId,
} from "../lib/settingsSections";
import { useSettingsTarget } from "../lib/settingsWindow";
import { clearRawMidi, clearUnhandledMidi, formatUnhandled, setRawMidiLog, useRawMidiLog, useUnhandledMidi } from "../lib/midiDiagnostics";
import { SHIFT_SHORTCUT_HELP } from "../lib/midi";
import { DECK_EVENTS_MAX, eventWallTime, useDeckEvents } from "../lib/deckEventLog";
import { FxButtonRows } from "../components/FxButtonSettings";
import {
  Activity,
  Download,
  Loader2,
  TriangleAlert,
  Scan,
  Search,
  AudioWaveform,
  BookOpen,
  Folder,
  HistoryIcon,
  Info,
  Repeat,
  Signpost,
  ChevronDown,
  X,
} from "../lib/icons";
import SpecularButton from "../components/ui/SpecularButton";

// Desktop only: read by the backend at launch (config._apply_desktop_backup_keep); "1"–"7", else 3.
const BACKUP_KEEP_KEY = "cratemind-backup-keep";
const BACKUP_KEEP_DAYS = ["1", "2", "3", "4", "5", "6", "7"];

/** How long a linked group's heading stays lit after the window lands on it. */
const LANDING_FLASH_MS = 1400;
/** How long after the last keystroke the Settings search scrolls to what it found. */
const SEARCH_LAND_MS = 250;

/** One of the guides in «Γενικά» › «Βοήθεια»: its name, what it holds, and the whole cell opens it. */
function HelpCell({ icon: Icon, title, text, onClick }: { icon: typeof Info; title: string; text: string; onClick: () => void }) {
  return (
    <button type="button" data-setting-row onClick={onClick}
      className="group flex min-w-0 cursor-pointer flex-col gap-1 px-4 py-3.5 text-left hover:bg-cm-contrast/5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-cm-cyan">
      <span className="flex items-center gap-2 text-ui leading-5 font-medium text-cm-text">
        <Icon aria-hidden className="size-4 shrink-0 text-cm-cyan" />{title}
      </span>
      <span className="text-xs leading-5 text-pretty text-cm-muted">{text}</span>
    </button>
  );
}

/** Under the two fingerprint rows while their tool is missing. */
const FPCALC_MISSING = () => isDesktopRuntime()
  ? "Λείπει το ενσωματωμένο fpcalc· επανεγκατάστησε το CrateMind." : "Δεν βρέθηκε το fpcalc στο PATH, οπότε δεν γίνονται fingerprints.";

/** The name over a group of small cards, as a card's own heading. */
function GroupHeading({ children }: { children: string }) {
  return <h2 className="-mb-1 px-1 text-ui leading-5 font-semibold text-cm-text">{children}</h2>;
}

function JobStatusRow({ job }: { job: Job }) {
  const percent = jobPercentText(job);
  const status = wasStopped(job) ? "Διακόπηκε" : jobStatusLabel(job.status);
  return (
    <SettingRow label={<>{jobKindLabel(job.kind)}{job.updated_at && <span className="ml-2 font-normal text-cm-muted">{playedWhen(job.updated_at)}</span>}</>}>
      <StatusMark {...jobMark(job)} srText="" label={percent ? `${status} · ${percent}` : status}
        className="text-2xs font-medium tabular-nums" />
      {hasResult(job) && <Button variant="outline" size="sm" className="w-[112px]" onClick={() => showResult(job)}>Αποτέλεσμα</Button>}
    </SettingRow>
  );
}

function LinkedJobStatus({ id }: { id: number }) {
  const read = useCallback(async (signal: AbortSignal) => {
    const job = await api.scanStatus(id, signal);
    if (job?.id !== id) throw new Error("Η κατάσταση της εργασίας είναι άγνωστη.");
    return job;
  }, [id]);
  const { data: job, state, reload } = useVerifiedRead(read, { key: String(id) });
  useEffect(() => {
    if (state !== "ready" || (job?.status !== "running" && job?.status !== "pending")) return;
    const timer = setTimeout(() => void reload(), 1000);
    return () => clearTimeout(timer);
  }, [job, state, reload]);
  return <>
    {state === "failed" && <div className="px-4 py-1.5"><ReadFailure message="Η κατάσταση της εργασίας είναι άγνωστη."
      stale={job !== null} onRetry={() => void reload()} /></div>}
    {job ? <JobStatusRow job={job} /> : state === "loading" &&
      <p role="status" className="px-4 py-1.5 text-xs text-cm-muted">Σύνδεση με την εργασία…</p>}
  </>;
}

export default function Settings() {
  const capabilities = useCapabilities();
  const [settings, setSettings] = useState<Record<string, unknown> | null>(null);
  const [health, setHealth] = useState<Record<string, unknown> | null>(null);
  const [job, setJob] = useState<Job | null>(null);
  const [starting, setStarting] = useState(false);
  const [connection, setConnection] = useState<JobConnection>("connecting");
  const [pollTarget, setPollTarget] = useState<{ id?: number }>({});
  const busy = starting || connection !== "connected" || job?.status === "pending" || job?.status === "running";
  // What the last finished scan left behind: folders the scan guard held back, and tracks marked as missing.
  const lastScan = job?.kind === "scan" && job.status === "done" ? job.message : null;
  const heldBack = scanHeldBack(lastScan);
  const scanMissing = job?.result && isScan(job.result) ? job.result.scan.missing : scanMissingCount(lastScan);
  const [scanMode, setScanMode] = useState<"delta" | "full">("delta");
  const [scanFolder, setScanFolder] = useState("");
  const [requested, setRequested] = useSettingsTarget();

  // ── per-device preferences, applied live ────────────────────────────────
  const [density, setDensity] = usePref("density");
  const [reduceMotion, setReduceMotion] = usePref("reduceMotion");
  const [defaultQueue, setDefaultQueue] = usePref("defaultQueue");
  const [libraryProfile, setLibraryProfile] = usePref("libraryProfile");
  const tour = useTourState();
  const [cueSuggestions, setCueSuggestions] = usePref("cueSuggestions");
  const [deckRating, setDeckRating] = usePref("deckRating");
  const [deckNextUp, setDeckNextUp] = usePref("deckNextUp");
  const [crossfaderCurve, setCrossfaderCurvePref] = usePref("crossfaderCurve");
  const [pitchRange, setPitchRange] = usePref("pitchRange");
  const [resetOnLoad, setResetOnLoad] = usePref("resetOnLoad");
  const [analyzeOnLoad, setAnalyzeOnLoad] = usePref("analyzeOnLoad");
  const [purePlayPref, setPurePlayPref] = usePref("purePlay");
  const [mixPointHelper, setMixPointHelper] = usePref("mixPointHelper");
  const [phraseMeter, setPhraseMeter] = usePref("phraseMeter");
  const [preTrigger, setPreTrigger] = usePref("preTrigger");
  const [loadStartPoint, setLoadStartPoint] = usePref("loadStartPoint");
  const [keyFormat, setKeyFormat] = usePref("keyFormat");
  const [fileGenreChip, setFileGenreChip] = usePref("fileGenreChip");
  const [ratingHints, setRatingHints] = usePref("ratingHints");
  const [scanFingerprint, setScanFingerprint] = usePref("scanFingerprint");
  const [recordingFormat, setRecordingFormat] = usePref("recordingFormat");
  const [waveformPalette, setWaveformPalette] = usePref("waveformPalette");
  const [deckViewPosition, setDeckViewPosition] = usePref("deckViewPosition");
  const [decksOnTop] = usePref("decksOnTop");
  const [navBarPosition, setNavBarPosition] = usePref("navBarPosition");
  const [navBarAutoHide, setNavBarAutoHide] = usePref("navBarAutoHide");
  const [tableRatings, setTableRatings] = usePref("tableRatings");
  const [libraryFontSize, setLibraryFontSize] = usePref("libraryFontSize");
  const [libraryRowSize, setLibraryRowSize] = usePref("libraryRowSize");
  const [djTempoRange, setDjTempoRange] = usePref("djTempoRange");
  const [tempoRangeByRoot, setTempoRangeByRoot] = usePref("tempoRangeByRoot");
  const therapy = libraryProfile === "therapy";

  function setRootRange(root: string, value: string) {
    const next = { ...tempoRangeByRoot };
    if (isDjRangeKey(value)) next[root] = value;
    else delete next[root];
    setTempoRangeByRoot(next);
  }
  const [backupKeep, setBackupKeep] = useState(() => {
    const stored = isDesktopRuntime() ? preferenceStorage.getItem(BACKUP_KEEP_KEY) : null;
    return stored && BACKUP_KEEP_DAYS.includes(stored) ? stored : "3";
  });
  function chooseBackupKeep(value: string) {
    setBackupKeep(value);
    preferenceStorage.setItem(BACKUP_KEEP_KEY, value);
  }

  const load = useCallback(async () => {
    const [s, h] = await Promise.allSettled([
      api.settings(),
      api.health(),
    ]);
    if (s.status === "fulfilled") setSettings(s.value);
    if (h.status === "fulfilled") setHealth(h.value);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const controller = new AbortController();
    let observedActive = pollTarget.id !== undefined;
    void pollJob({
      jobId: pollTarget.id,
      signal: controller.signal,
      read: api.scanStatus,
      onConnection: setConnection,
      onJob: current => {
        observedActive ||= current.status === "pending" || current.status === "running";
        // ANALYSIS_FINISHED must reach the decks even after the user leaves Ρυθμίσεις.
        followAnalysisJob(current, api.scanStatus);
        setJob(current);
      },
    }).then(terminal => {
      if (controller.signal.aborted) return;
      if (!terminal) { setJob(null); return; }
      if (!observedActive) return;
      announceJobEnd(terminal);  // one toast per job, also when the Library or the palette started it (lib/jobRun.ts)
    });
    return () => controller.abort();
  }, [pollTarget]);

  // An analysis started from its own window (over this one) is followed here too: the progress row and «Διακοπή».
  useEffect(() => {
    const started = () => { const id = runningJob()?.id; if (id !== undefined) setPollTarget({ id }); };
    window.addEventListener(JOB_STARTED, started);
    return () => window.removeEventListener(JOB_STARTED, started);
  }, []);

  function followJob(current: Job) {
    followAnalysisJob(current, api.scanStatus);
    setJob(current);
    setConnection("connecting");
    setPollTarget({ id: current.id });
  }

  async function runScan(allowMassMissing = false, only?: string[]) {
    setStarting(true);
    try {
      const j = await api.startScan(only?.length ? only : scanFolder.trim() ? [scanFolder.trim()] : undefined, scanMode, {
        tempoRange: activeTempoRange(),
        rootRanges: activeRootRanges(),
        allowMassMissing,
        fingerprintNew: scanFingerprint,
      });
      followJob(j);
    } catch (e) {
      toast.error((e as Error).message);
      setPollTarget({});
    } finally {
      setStarting(false);
    }
  }

  async function runFingerprint() {
    setStarting(true);
    try {
      const j = await api.startFingerprint();
      followJob(j);
    } catch (e) {
      toast.error((e as Error).message);
      setPollTarget({});
    } finally {
      setStarting(false);
    }
  }

  async function runAnalyze(force = false) {
    if (!capabilities.analysis) return;
    setStarting(true);
    try {
      const j = await api.startAnalyze({ force, tempoRange: activeTempoRange(), rootRanges: activeRootRanges() });
      followJob(j);
    } catch (e) {
      toast.error((e as Error).message);
      setPollTarget({});
    } finally {
      setStarting(false);
    }
  }

  async function backup() {
    try {
      const r = await api.exportArtifact("json-backup", { overwrite: true });
      announceExport(r.path, "Η εξαγωγή γράφτηκε");
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  // ── derived facts (null-guarded) ─────────────────────────────────────────
  const roots = (settings?.library_roots as string[] | undefined) ?? [];
  const dbPath = settings?.db_path != null ? String(settings.db_path) : "";
  const outputDir = settings?.output_dir != null ? String(settings.output_dir) : "";
  const backupDir = settings?.backup_dir != null ? String(settings.backup_dir) : "";
  // A tool says something only when it is missing (the owner, 2026-12-22); until the settings are read nothing is.
  const missingTool = (name: "ffmpeg" | "ffprobe" | "fpcalc") => settings !== null && !(health?.[name] ?? settings[name]);
  const noFpcalc = missingTool("fpcalc");
  const analysisTools = (["ffmpeg", "ffprobe"] as const).filter(missingTool);
  const canAnalyze = settings !== null && !analysisTools.includes("ffmpeg");
  // The toolbar marks «Συλλογή» once health has answered and something it needs is missing.
  const problems = health && settings
    ? [...analysisTools.map(tool => `λείπει το ${tool}`), ...(roots.length === 0 ? ["δεν υπάρχει συνδεδεμένος φάκελος μουσικής"] : [])] : [];
  const marks: Partial<Record<SettingsSectionId, SectionMark>> | undefined = problems.length > 0
    ? { library: { tone: problems.length === 1 ? "amber" : "rose", label: `Συλλογή: ${problems.join(", ")}` } }
    : undefined;

  // ── sections: the selection lives in the window (components/SettingsDialog.tsx), never in the address of the page
  // behind; openSettings(id) and `/settings?section=` ask for one. An older section id (`scan`, `names`, `llm`, …) is
  // now a group: the window opens its section and lands on it. ──
  const target = resolveSettingsTarget(requested);
  const linkedJobId = settingsJobId(requested);
  const section = SETTINGS_SECTIONS.find(item => item.id === target.section) ?? SETTINGS_SECTIONS[0];
  const [landing, setLanding] = useState(0);
  function selectSection(id: string) {
    setRequested(id);
    setLanding(count => count + 1);
  }

  // The cards of «Συλλογή» that open at a press; a link and the search open the one they land in.
  const [openFolds, setOpenFolds] = useState<ReadonlySet<string>>(new Set());
  const openFold = useCallback((id: string) => setOpenFolds(now => now.has(id) ? now : new Set(now).add(id)), []);
  const folds = useMemo(() => ({
    open: openFolds,
    toggle: (id: string) => setOpenFolds(now => { const next = new Set(now); if (!next.delete(id)) next.add(id); return next; }),
  }), [openFolds]);

  // Search: sections that do not match dim (they stay reachable); Enter opens the first match, on its matching group.
  const [query, setQuery] = useState("");
  const searchId = useId();
  const matched = useMemo(() => matchSettingsSections(SETTINGS_SECTIONS, query), [query]);
  const searching = query.trim() !== "";
  const dimmed = useMemo(
    () => searching ? new Set(SETTINGS_SECTIONS.filter(item => !matched.includes(item)).map(item => item.id)) : undefined,
    [searching, matched],
  );
  function openFirstMatch() {
    const first = matched[0];
    if (!first) return;
    selectSection(matchSettingsAnchor(first.id, query)?.id ?? first.id);
    landAtOnce.current = true;
    setFindNow(count => count + 1);
  }

  // Land on a linked group: scroll the window's own panel (never the page around it), keep it in place while the
  // section's lists load above it, until the user scrolls, and light its heading for a moment.
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const panel = panelRef.current;
    const anchor = target.anchor;
    if (!panel || !anchor) return;
    const group = document.getElementById(anchorDomId(anchor));
    if (!group) return;
    if (SETTINGS_ANCHORS.some(item => item.id === anchor && item.fold)) openFold(anchor);  // `place` follows its growth
    const place = () => {
      panel.scrollTop += group.getBoundingClientRect().top - panel.getBoundingClientRect().top - 12;
    };
    place();
    group.setAttribute("data-landed", "");
    const unflash = window.setTimeout(() => group.removeAttribute("data-landed"), LANDING_FLASH_MS);
    const follow = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    if (follow && panel.firstElementChild) follow.observe(panel.firstElementChild);
    const stop = () => follow?.disconnect();
    const settle = window.setTimeout(stop, 1500);
    panel.addEventListener("wheel", stop, { once: true, passive: true });
    panel.addEventListener("pointerdown", stop, { once: true });
    panel.addEventListener("keydown", stop, { once: true });
    return () => {
      stop();
      window.clearTimeout(settle);
      window.clearTimeout(unflash);
      group.removeAttribute("data-landed");
      panel.removeEventListener("wheel", stop);
      panel.removeEventListener("pointerdown", stop);
      panel.removeEventListener("keydown", stop);
    };
  }, [target.anchor, section.id, landing, openFold]);

  // The search lands on what it found (since 2026-12-07; before, it only dimmed the other sections and waited for
  // Enter): a moment after the last keystroke the open section scrolls to the card or the row that holds the words,
  // and lights it. When the open section holds none, the first matching section opens and the same happens there.
  // Enter does it at once.
  const [findNow, setFindNow] = useState(0);
  const landAtOnce = useRef(false);
  useEffect(() => {
    if (!searching) return;
    let unflash = 0;
    let lit: HTMLElement | null = null;
    const land = () => {
      const panel = panelRef.current;
      if (!panel) return;
      const headings = [...panel.querySelectorAll<HTMLElement>("[data-settings-heading]")];
      const rows = [...panel.querySelectorAll<HTMLElement>("[data-setting-row]")];
      const found = pickSettingsTarget(headings.map(el => el.textContent ?? ""), rows.map(el => el.textContent ?? ""), query);
      if (!found) {
        if (!matched.includes(section) && matched[0]) setRequested(matched[0].id);
        return;
      }
      const el = found.kind === "heading" ? headings[found.index].closest<HTMLElement>("section") ?? headings[found.index] : rows[found.index];
      // A folded list is found by its name (its summary element is a row): open it, so what was searched for shows.
      if (el.tagName === "SUMMARY" && el.parentElement instanceof HTMLDetailsElement) el.parentElement.open = true;
      // So is a card that opens at a press, by its name or by a row inside it.
      const fold = el.dataset.settingsTile ?? el.closest<HTMLElement>("[data-settings-fold]")?.dataset.settingsFold;
      if (fold) flushSync(() => openFold(fold));
      panel.scrollTop += el.getBoundingClientRect().top - panel.getBoundingClientRect().top - 12;
      lit = el;
      el.setAttribute("data-landed", "");
      unflash = window.setTimeout(() => el.removeAttribute("data-landed"), LANDING_FLASH_MS);
    };
    const timer = window.setTimeout(land, landAtOnce.current ? 0 : SEARCH_LAND_MS);
    landAtOnce.current = false;
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(unflash);
      lit?.removeAttribute("data-landed");
    };
    // `matched` follows `query`; `findNow` is Enter.
  }, [query, section.id, findNow, openFold]);

  const connectionNote = connection === "retrying"
    ? "Η σύνδεση διακόπηκε. Γίνεται νέα προσπάθεια· η εργασία μπορεί να συνεχίζεται."
    : "Σύνδεση με την τρέχουσα εργασία…";
  // A folder's own BPM range says something only beside another folder, or when one was set: with one folder it is the
  // general range of the analysis over again.
  const showRootRanges = capabilities.analysis && !therapy && (roots.length > 1 || roots.some(root => isDjRangeKey(tempoRangeByRoot[root])));
  const rootRange = (root: string) => (
    <Select value={isDjRangeKey(tempoRangeByRoot[root]) ? tempoRangeByRoot[root] : "default"} onValueChange={value => setRootRange(root, value)}>
      <SelectTrigger size="sm" className="w-[190px] max-w-full text-xs" aria-label={`Εύρος BPM για ${root}`}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="default">Όπως η προεπιλογή</SelectItem>
        {DJ_RANGE_KEYS.map(key => (
          <SelectItem key={key} value={key}>{TEMPO_RANGE_LABELS[key]}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );

  function renderSection() {
    switch (section.id) {
      case "general":
        return (
          <>
            <SettingsCard title="Βοήθεια">
              {/* py-0!: the card pads any child that is not a row; these cells pad themselves, so their hover fills the cell. */}
              <div className="grid grid-cols-1 divide-y divide-cm-border py-0! sm:grid-cols-[repeat(2,round(down,calc(100%/3),1px))_minmax(0,1fr)] sm:divide-x sm:divide-y-0">
                <HelpCell icon={Signpost} title="Πρώτα βήματα" text="Από τον πρώτο φάκελο ως το πρώτο set και την εγγραφή." onClick={openFirstSteps} />
                <HelpCell icon={Repeat} title="Automix και μεταβάσεις" text="Τι κάνει το Automix, οι τύποι μετάβασης και πώς τους αλλάζεις με τα bars." onClick={openTransitionsGuide} />
                <HelpCell icon={BookOpen} title="Λεξικό όρων" text="LUFS, limiter, Sync, Camelot και άλλοι όροι με απλά λόγια." onClick={() => openGlossary()} />
              </div>
              <SettingToggle
                label={HINTS_LABEL}
                help={HINTS_HELP}
                checked={tour?.hints ?? false}
                onCheckedChange={next => updateTourState(s => ({ ...s, hints: next }))}
                disabled={!tour}
              />
            </SettingsCard>
            <SettingsCard id={anchorDomId("status")} title="Τελευταία εργασία">
              {linkedJobId !== undefined ? <LinkedJobStatus id={linkedJobId} /> : <>
                {connection !== "connected" && <p role="status" className="px-4 text-xs text-cm-amber">{connectionNote}</p>}
                {job ? <JobStatusRow job={job} /> : connection === "connected" &&
                  <p className="px-4 text-xs text-cm-muted">Δεν υπάρχει πρόσφατη εργασία.</p>}
              </>}
            </SettingsCard>
            <SettingsCard title="Ροή εργασίας">
              <SettingRow
                label="Προφίλ χρήσης"
                help="Το DJ ενεργοποιεί το beatgrid από djay και τα εύρη BPM ανά φάκελο. Η μουσικοθεραπεία αναλύει σε εύρος 40–240 BPM."
              >
                <ChoiceGroup
                  ariaLabel="Προφίλ χρήσης"
                  value={libraryProfile}
                  onChange={next => { const why = profileBusy(next); if (why) sayDesignWaits(why); else setLibraryProfile(next); }}
                  options={[{ value: "dj", label: "DJ" }, { value: "therapy", label: "Μουσικοθεραπεία" }]}
                />
              </SettingRow>
              <SettingRow label="Προεπιλεγμένη ουρά" help="Η ουρά με την οποία ανοίγει ο «Χαρακτηρισμός tracks» την επόμενη φορά. Μετά η σελίδα θυμάται ό,τι διάλεξες τελευταία εκεί.">
                <ChoiceGroup
                  ariaLabel="Προεπιλεγμένη ουρά"
                  value={defaultQueue}
                  // The page remembers its last queue, so a new default must reach that record too, or it would never show.
                  onChange={value => { setDefaultQueue(value); const kept = getPref("tagQueue"); if (kept) setPref("tagQueue", { ...kept, queue: value }); }}
                  options={[
                    { value: "untagged", label: "Χωρίς χαρακτηρισμό" },
                    { value: "testing", label: "Δοκιμή" },
                    { value: "", label: "Όλα" },
                  ]}
                />
              </SettingRow>
            </SettingsCard>
            <SettingsCard title="Κλειδί">
              <SettingRow label="Μορφή κλειδιού" help="Για tracklist και player. Camelot: 8A · μουσικό: Am.">
                <ChoiceGroup
                  ariaLabel="Μορφή κλειδιού"
                  value={keyFormat}
                  onChange={setKeyFormat}
                  options={[
                    { value: "camelot", label: "Camelot" },
                    { value: "musical", label: "Μουσικό" },
                    { value: "both", label: "Και τα δύο" },
                  ]}
                />
              </SettingRow>
            </SettingsCard>
            <SettingsCard title="Κάρτα track">
              <SettingToggle
                label="Είδος από τα tags του αρχείου"
                help="Δείχνει στην κάρτα του κομματιού και το είδος που γράφει το ίδιο το αρχείο (π.χ. «Electronic»), όταν υπάρχει. Το υποείδος του CrateMind φαίνεται πάντα."
                checked={fileGenreChip}
                onCheckedChange={setFileGenreChip}
              />
            </SettingsCard>
            {!therapy && (
              <SettingsCard title="Προτάσεις αξιολόγησης">
                <SettingToggle
                  label="Προτάσεις από τον ήχο"
                  help={RATING_HINTS_HELP}
                  checked={ratingHints}
                  onCheckedChange={setRatingHints}
                />
              </SettingsCard>
            )}
            <UpdateSettings />
            <SettingsCard title="Σχετικά">
              <SettingRow label={APP_VERSION ? `Έκδοση ${APP_VERSION}` : "CrateMind"} help="Συντελεστές, άδεια, σύνδεσμοι και τι άλλαξε σε κάθε έκδοση.">
                <div className="flex flex-wrap justify-end gap-2">
                  <Button variant="outline" size="sm" onClick={openAbout}>
                    <Info aria-hidden className="size-3.5" />Σχετικά με το CrateMind
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => openReleaseHistory()}>
                    <HistoryIcon aria-hidden className="size-3.5" />{CHANGELOG_TITLE}
                  </Button>
                </div>
              </SettingRow>
              {isDesktopRuntime() && (
                <SettingRow label="Αρχείο καταγραφής" help={LOGS_HELP}>
                  <Button variant="outline" size="sm" onClick={() => { openLogsFolder().catch(error => toast.error((error as Error).message)); }}>
                    Άνοιγμα φακέλου logs
                  </Button>
                </SettingRow>
              )}
            </SettingsCard>
          </>
        );

      case "appearance":
        return (
          <>
            <SettingsCard title="Θέμα">
              <DesignRow />
              <SettingRow label="Θέμα εμφάνισης">
                <ThemeSwitch />
              </SettingRow>
              <PalettePicker />
              <SettingRow label="Φόντο" help="Προσαρμόζεται στο θέμα της εφαρμογής. Η μειωμένη κίνηση κρατά το φόντο στατικό.">
                <BackgroundPicker compact hideLabel />
              </SettingRow>
              <SettingToggle label="Μειωμένη κίνηση" checked={reduceMotion} onCheckedChange={setReduceMotion} />
            </SettingsCard>
            <SeeThroughSettings />
            <SettingsCard title="Διάταξη">
              <SettingRow label="Πυκνότητα">
                <ChoiceGroup
                  ariaLabel="Πυκνότητα"
                  value={density}
                  onChange={setDensity}
                  options={[{ value: "comfortable", label: "Άνετη" }, { value: "compact", label: "Συμπαγής" }]}
                />
              </SettingRow>
              <SettingRow label="Θέση μπάρας πλοήγησης" help="Η μπάρα με τα εικονίδια των σελίδων. Διάλεξε σε ποια άκρη του παραθύρου θα στέκεται.">
                <ChoiceGroup
                  ariaLabel="Θέση μπάρας πλοήγησης"
                  value={navBarPosition}
                  onChange={setNavBarPosition}
                  options={[{ value: "right", label: "Δεξιά" }, { value: "left", label: "Αριστερά" }, { value: "bottom", label: "Κάτω" }]}
                />
              </SettingRow>
              <SettingToggle
                label="Αυτόματη απόκρυψη της μπάρας πλοήγησης"
                help="Η μπάρα κρύβεται μόνη της και δεν πιάνει χώρο· εμφανίζεται όταν αφήσεις τον δείκτη στην άκρη της."
                checked={navBarAutoHide}
                onCheckedChange={setNavBarAutoHide}
              />
            </SettingsCard>
            <SettingsCard title="Πίνακας των Αρχείων">
              <SettingRow label={FONT_SIZE_LABEL} help={TABLE_SIZE_HELP}>
                <ChoiceGroup ariaLabel={FONT_SIZE_LABEL} value={fontSizeOf(libraryFontSize)} onChange={setLibraryFontSize} options={FONT_SIZE_OPTIONS} />
              </SettingRow>
              <SettingRow label={ROW_SIZE_LABEL} help="Στον πίνακα των Αρχείων. Τα ίδια υπάρχουν και στα εργαλεία της συλλογής, στο κουμπί με τα δύο «Τ».">
                <ChoiceGroup ariaLabel={ROW_SIZE_LABEL} value={rowSizeOf(libraryRowSize)} onChange={setLibraryRowSize} options={ROW_SIZE_OPTIONS} />
              </SettingRow>
              {!therapy && (
                <SettingRow label="Ενέργεια, σκοτεινότητα και μελωδία" help="Πώς τις δείχνει ο πίνακας των Αρχείων. «Ζώνες»: οι ζώνες φωτίζονται ως τη ζώνη του κομματιού, όπως στην αξιολόγηση. «Μπάρα και αριθμός»: μια μπάρα και η αποθηκευμένη τιμή, από 0 έως 10.">
                  <ChoiceGroup
                    ariaLabel="Ενέργεια, σκοτεινότητα και μελωδία"
                    value={tableRatings === "bar" ? "bar" : "bands"}
                    onChange={setTableRatings}
                    options={[{ value: "bands", label: "Ζώνες" }, { value: "bar", label: "Μπάρα και αριθμός" }]}
                  />
                </SettingRow>
              )}
            </SettingsCard>
            <SettingsCard id={anchorDomId("waveforms")} title="Κυματομορφές" description="Πώς φαίνονται οι κυματομορφές στη μπάρα αναπαραγωγής και στα decks.">
              <SettingRow label="Χρώματα κυματομορφής" help="Στα decks, στις μικρές κυματομορφές και στη λωρίδα επισκόπησης της μετάβασης· οι δύο μεγάλες κυματομορφές της μετάβασης παίρνουν το χρώμα του deck τους.">
                <ChoiceGroup
                  ariaLabel="Χρώματα κυματομορφής"
                  value={waveformPalette}
                  onChange={setWaveformPalette}
                  options={[{ value: "theme", label: "CrateMind" }, { value: "frequency", label: "djay" }]}
                />
              </SettingRow>
              <SettingRow label="Θέση κυματομορφών decks" help="Σε λειτουργία δύο decks. Δεν ισχύει όταν τα decks είναι στην κορυφή.">
                <ChoiceGroup
                  ariaLabel="Θέση κυματομορφών decks"
                  value={deckViewPosition}
                  onChange={setDeckViewPosition}
                  disabled={decksOnTop}
                  options={[{ value: "top", label: "Πάνω" }, { value: "bottom", label: "Κάτω, πάνω από τα decks" }]}
                />
              </SettingRow>
              <DeckLayoutSettings />
              <WaveformStructureSettings />
            </SettingsCard>
            <MilkdropSettings />
          </>
        );

      case "decks":
        return (
          <>
            <SettingsCard title="Φόρτωση">
              <SettingRow
                label="Σημείο εκκίνησης στη φόρτωση"
                help="Πού στέκεται ένα κομμάτι μόλις φορτωθεί σε deck. «Πρώτο cue»: το νωρίτερο αποθηκευμένο cue (όχι το Exit). «Πρώτο beat»: το πρώτο beat του beatgrid, μόνο σε beatgrid που εμπιστεύεται και το Sync. Χωρίς τέτοιο σημείο, η αρχή του αρχείου. Δεν ισχύει στην επαναφορά των decks ούτε σε μίξη set, και δεν μετακινεί deck που έχει ήδη προχωρήσει."
              >
                <ChoiceGroup
                  ariaLabel="Σημείο εκκίνησης στη φόρτωση"
                  value={loadStartPoint}
                  onChange={setLoadStartPoint}
                  options={[{ value: "file", label: "Αρχή αρχείου" }, { value: "cue", label: "Πρώτο cue" }, { value: "beat", label: "Πρώτο beat" }]}
                />
              </SettingRow>
              <SettingToggle
                label="Μηδενισμός EQ, FILTER και FX στη φόρτωση"
                help="Όταν φορτώνεις κομμάτι σε ένα deck, τα HIGH, MID, LOW και FILTER του γυρίζουν στη μέση και το FX του σβήνει· το TRIM, τα faders και το pitch μένουν. Όχι στην επαναφορά των decks ούτε σε μίξη set. Η εφαρμογή δεν μπορεί να γυρίσει τα knobs του controller: μόλις κουνήσεις ένα, ο ήχος πάει εκεί που δείχνει το knob. Με controller, λοιπόν, σβήνει κυρίως το FX και ό,τι είχες ρυθμίσει στην οθόνη."
                checked={resetOnLoad}
                onCheckedChange={setResetOnLoad}
              />
              <SettingToggle
                label="Ανάλυση στη φόρτωση"
                help="Όταν φορτώνεις σε deck ένα κομμάτι που δεν έχει αναλυθεί ακόμη, το CrateMind το αναλύει αμέσως (BPM, key, beatgrid, δομή, ένταση), χωρίς να περιμένει να σταματήσουν τα decks. Αναλύει μόνο αυτό το κομμάτι, σε χαμηλή προτεραιότητα· η πρόοδος φαίνεται στην επάνω μπάρα και, μόλις τελειώσει, το deck δείχνει το beatgrid και τα μέρη του. Δεν ξεκινά όσο τρέχει σάρωση ή άλλη ανάλυση."
                checked={analyzeOnLoad}
                onCheckedChange={setAnalyzeOnLoad}
              />
            </SettingsCard>
            <SettingsCard id={anchorDomId("deck-cues")} title="Cues και βαθμολογία">
              <SettingToggle
                label="Προτεινόμενα cues από τη δομή"
                help="Σε κομμάτια με μετρημένη δομή, τα άδεια pads δείχνουν προτάσεις (δες «Τι προτείνουν τα pads»). Πάτημα: η αναπαραγωγή πηγαίνει εκεί· τίποτα δεν αποθηκεύεται μέχρι να πατήσεις «Κράτα ως cue» στις ρυθμίσεις του pad."
                checked={cueSuggestions}
                onCheckedChange={setCueSuggestions}
              />
              <CueRulesSettings />
              <SettingToggle
                label="Γρήγορη βαθμολογία στα decks"
                help="Με δύο decks, κάτω από το FX κάθε deck: η κατάσταση και δύο μπάρες, «Ενέργεια» και «Σκοτεινότητα»· με ένα deck, οι δύο μπάρες κάτω από τον τίτλο. Ένα κλικ στη μπάρα γράφει την τιμή κάτω από τον δείκτη (1 αριστερά, 10 δεξιά)· το μήνυμα δείχνει την παλιά και τη νέα τιμή και έχει «Αναίρεση» για 6 δευτερόλεπτα."
                checked={deckRating}
                onCheckedChange={setDeckRating}
              />
              <SettingToggle
                label="Προτάσεις επόμενου track στα decks"
                help="Με δύο decks, μια λωρίδα κάτω από τα στοιχεία των decks: όσο παίζει ένα deck, οι τρεις πρώτες προτάσεις για το άλλο deck, με το κομμάτι που παίζει ως αφετηρία, και η δική της «Ενέργεια». Κλικ σε μια πρόταση: φορτώνεται στο άλλο deck χωρίς να ξεκινήσει· ποτέ σε deck που παίζει, σε μετάβαση ή όσο τρέχει μίξη set. Λείπουν τα κομμάτια των δύο decks και όσα φόρτωσες τις τελευταίες τέσσερις ώρες. Η λωρίδα μπαίνει μόνο όταν το παράθυρο έχει χώρο χωρίς να μικρύνουν οι κυματομορφές."
                checked={deckNextUp}
                onCheckedChange={setDeckNextUp}
              />
            </SettingsCard>
            <SettingsCard id={anchorDomId("deck-mixer")} title="Mixer">
              <SettingRow
                label="Crossfader"
                help="Ομαλό: στη μέση ακούγονται και τα δύο decks ολόκληρα. Απότομο: κάθε deck φτάνει σε όλη του την ένταση μόλις ο crossfader φύγει λίγο από την άκρη του άλλου deck. Ανενεργό: ο crossfader δεν κόβει κανένα deck, ούτε από την οθόνη ούτε από τον controller· οι μεταβάσεις γίνονται με τα faders και το EQ. Οι αυτόματες μεταβάσεις δεν επηρεάζονται."
              >
                <ChoiceGroup
                  ariaLabel="Crossfader"
                  value={crossfaderCurve}
                  onChange={v => { setCrossfaderCurvePref(v); setCrossfaderCurve(v); }}
                  options={[{ value: "smooth", label: "Ομαλό" }, { value: "cut", label: "Απότομο" }, { value: "off", label: "Ανενεργό" }]}
                />
              </SettingRow>
              <FilterFxSettings />
              <SettingRow
                label="Εύρος pitch fader"
                help="Το εύρος με το οποίο ξεκινά κάθε deck. Το κουμπί εύρους του controller το αλλάζει ανά deck όπως πριν."
              >
                <ChoiceGroup
                  ariaLabel="Εύρος pitch fader"
                  value={pitchRange}
                  onChange={v => { setPitchRange(v); setStartPitchRange(v); }}
                  options={[{ value: "8", label: "±8%" }, { value: "16", label: "±16%" }, { value: "50", label: "±50%" }]}
                />
              </SettingRow>
              <SettingToggle
                label="Βοηθός σημείου μίξης"
                help="Με δύο decks, όσο το ένα παίζει και το άλλο έχει φορτωμένο track σε παύση: στη γραμμή κάτω από τις κυματομορφές, το deck σε παύση μετρά «Ξεκίνα σε 16 bars» μέχρι τη στιγμή που πρέπει να πατήσεις play, ώστε το επόμενο drop του (ή το πρώτο του μπάσο) να πέσει στην έξοδο του άλλου track που διαλέγεις παρακάτω, ή στην επόμενη γραμμή φράσης του που προλαβαίνει. Δουλεύει και στη μέση του track: από εκεί που στέκεται το deck σε παύση, μετρά για το επόμενο drop. Πορτοκαλί στα τελευταία 4 bars, κυανό στο bar του play· το «Ξεκίνα τώρα» βγαίνει ένα beat νωρίτερα, οπότε πάτα play μόλις το δεις. Το «Cue για drop» βάζει το deck σε σημείο όπου ένα play πάνω σε γραμμή φράσης φέρνει το drop στη θέση του (στη μέση του track, όσα bars πριν το drop λέει το «Cue πριν το drop»)· πατημένο ξανά, περνά στο επόμενο drop. Μετρά με το Sync: πάτα Sync στο deck που μπαίνει. Χρειάζεται beatgrid που εμπιστεύεται το Sync και σίγουρη δομή και στα δύο tracks."
                checked={mixPointHelper}
                onCheckedChange={setMixPointHelper}
              />
              <MixExitsSetting />
              <FactsPartSetting />
              <SettingToggle label={PHRASE_METER_LABEL} help={PHRASE_METER_HELP} checked={phraseMeter} onCheckedChange={setPhraseMeter} />
              <SettingToggle
                label="Ενέργειες στο τέλος του μέρους"
                help="Με δύο decks, σε deck που παίζει: Shift + κλικ σε σημάδι μέρους της μικρής κυματομορφής ή σε cue pad βάζει το άλμα σε αναμονή, και γίνεται μόλις τελειώσει το μέρος που παίζει, πάνω στο beat (ή στο τέλος του loop, αν παίζει loop). Το μενού του deck έχει «Στο τέλος του μέρους»: παύση, επόμενο drop, επόμενο break, πρώτο μπάσο, loop στο επόμενο μέρος. Χωράνε έως 4 ενέργειες στη σειρά και η παύση είναι πάντα η τελευταία. Το chip στη γραμμή κάτω από τις κυματομορφές δείχνει τι περιμένει· ένα κλικ πάνω του, ή δικό σου άλμα, play ή παύση στο deck, τα ακυρώνει. Σε deck σε παύση, ⌘ + κλικ (Ctrl + κλικ στα Windows) σε σημάδι μέρους το πάει εκεί και το ξεκινά μόνο του μαζί με το επόμενο μέρος του deck που παίζει· ο ήχος του μπαίνει όσο είναι ανοιχτό το fader του. Χρειάζεται beatgrid που εμπιστεύεται το Sync και μετρημένη δομή."
                checked={preTrigger}
                onCheckedChange={setPreTrigger}
              />
            </SettingsCard>
            <SettingsCard id={anchorDomId("deck-play")} title="Αναπαραγωγή">
              <SettingToggle
                label={PURE_PLAY_LABEL}
                help={PURE_PLAY_HELP}
                checked={purePlayPref}
                onCheckedChange={on => { setPurePlayPref(on); if (setPurePlay(on)) toast.info(PURE_PLAY_LATER); }}
              />
            </SettingsCard>
            {isDesktopRuntime() && <ControllerSettings />}
          </>
        );

      case "audio":
        return (
          <>
            <SettingsCard id={anchorDomId("playback")} title="Ένταση ακρόασης">
              <PlaybackOptions />
              <div className="px-4">
                <MasterHostSection />
              </div>
            </SettingsCard>
            <SettingsCard id={anchorDomId("recording")} title="Εγγραφή">
              <MixRecordSetting />
              <SettingRow label="Μορφή εγγραφής set" help={RECORDING_FORMAT_HELP}>
                <ChoiceGroup
                  ariaLabel="Μορφή εγγραφής set"
                  value={recordingFormat}
                  onChange={setRecordingFormat}
                  options={RECORDING_FORMAT_OPTIONS}
                />
              </SettingRow>
            </SettingsCard>
          </>
        );

      case "library":
        return (
          <>
            <div id={anchorDomId("folders")} className="flex scroll-mt-3 flex-col gap-5">
              {capabilities.native_dialogs
                ? <DesktopLibrarySettings connectedRoots={settings && roots} rangeOf={showRootRanges ? rootRange : undefined} />
                : (
                  // The web app takes its folders from its own settings file: they are listed here, not changed.
                  <SettingsCard title={FOLDERS_TITLE} description={FOLDERS_DESCRIPTION}>
                    {roots.map(root => (
                      <SettingRow key={root} mark={<Folder aria-hidden className="size-4 text-cm-cyan" />}
                        label={<span className="block font-mono text-xs leading-5 break-all">{root}</span>}
                        help={showRootRanges ? "Το εύρος BPM ισχύει για νέες αναλύσεις των κομματιών του." : undefined}>
                        {showRootRanges && rootRange(root)}
                      </SettingRow>
                    ))}
                    <p className="px-4 text-xs text-cm-muted">
                      {roots.length === 0 && "Δεν έχουν οριστεί φάκελοι μουσικής. "}Στη web εφαρμογή ορίζονται με τη μεταβλητή{" "}
                      <code className="rounded bg-cm-contrast/5 px-1 font-mono">CRATEMIND_LIBRARY_ROOTS</code> στο{" "}
                      <code className="rounded bg-cm-contrast/5 px-1 font-mono">backend/.env</code> και ισχύουν μετά από επανεκκίνηση του διακομιστή.
                    </p>
                  </SettingsCard>
                )}
            </div>
            {/* Finding the files and measuring them, side by side: each card ends with its own button. */}
            <SettingsPair>
              <SettingsCard id={anchorDomId("scan")} title="Σάρωση"
                description="Βρίσκει νέα, αλλαγμένα και μετακινημένα αρχεία στους φακέλους μουσικής και αναλύει μόνη της όσα είναι νέα. Τα αρχεία ήχου δεν τροποποιούνται.">
                <SettingRow
                  label="Τρόπος σάρωσης"
                  help="Ο έλεγχος αλλαγών διαβάζει metadata μόνο για νέα ή τροποποιημένα αρχεία, με βάση όνομα, μέγεθος και ημερομηνία. Η πλήρης σάρωση ανανεώνει τα metadata όλων."
                >
                  <ChoiceGroup
                    ariaLabel="Τρόπος σάρωσης"
                    value={scanMode}
                    onChange={setScanMode}
                    disabled={busy}
                    options={[{ value: "delta", label: "Μόνο αλλαγές" }, { value: "full", label: "Πλήρης σάρωση" }]}
                  />
                </SettingRow>
                <SettingRow label="Υποφάκελος" help="Προαιρετικό. Περιορίζει τη σάρωση σε έναν υποφάκελο.">
                  <Input
                    aria-label="Φάκελος σάρωσης"
                    placeholder="Πλήρης διαδρομή υποφακέλου"
                    value={scanFolder}
                    onChange={event => setScanFolder(event.target.value)}
                    disabled={busy}
                    className="h-8 w-72 max-w-full text-xs"
                  />
                </SettingRow>
                <SettingToggle
                  label="Fingerprint στα νέα tracks"
                  help={noFpcalc ? FPCALC_MISSING() : "Βρίσκει διπλότυπα και μετακινημένα αρχεία από τον ήχο τους. Η πρώτη σάρωση κρατά περισσότερο."}
                  checked={scanFingerprint && !noFpcalc}
                  onCheckedChange={setScanFingerprint}
                  disabled={noFpcalc}
                >
                  {noFpcalc && <SmartChip tone="amber" icon={TriangleAlert}>fpcalc λείπει</SmartChip>}
                </SettingToggle>
                <SettingRow label="Σάρωση τώρα" help="Στο τέλος ανοίγει ένα παράθυρο με όσα βρήκε.">
                  <SpecularButton onClick={() => runScan()} disabled={busy || roots.length === 0} size="sm" className="w-[156px]">
                    {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" /> : <Scan className="h-3.5 w-3.5" />}
                    {busy ? "Εργασία…" : scanMode === "delta" ? "Έλεγχος αλλαγών" : "Πλήρης σάρωση"}
                  </SpecularButton>
                </SettingRow>
              </SettingsCard>
              {capabilities.analysis && (
                <SettingsCard id={anchorDomId("bpm-key")} title="Ανάλυση αρχείων ήχου"
                  description="Tempo, key, beatgrid, δομή, ένταση (LUFS), ποιότητα αρχείου, παρόμοιος ήχος και οικογένειες ήχου, κυματομορφές λίστας και fingerprints.">
                  {analysisTools.length > 0 && (
                    <SettingRow label="Λείπουν εργαλεία"
                      help={isDesktopRuntime() ? "Έρχονται μαζί με την εφαρμογή· επανεγκατάστησε το CrateMind." : "Δεν βρέθηκαν στο PATH. Χωρίς το ffmpeg δεν γίνεται ανάλυση."}>
                      {analysisTools.map(tool => <SmartChip key={tool} tone="rose" icon={TriangleAlert}>{tool} λείπει</SmartChip>)}
                    </SettingRow>
                  )}
                  {therapy ? (
                    <SettingRow label="Εύρος BPM ανάλυσης" help="Μουσικοθεραπεία. Μουσική χωρίς σταθερό ρυθμό μένει χωρίς BPM.">
                      <span className="font-mono text-xs tabular-nums text-cm-text">40–240 BPM</span>
                    </SettingRow>
                  ) : (
                    <SettingRow
                      label="Εύρος BPM ανάλυσης"
                      help="Ισχύει για νέες αναλύσεις. Για κομμάτια που έχουν ήδη αναλυθεί, χρησιμοποίησε «Ανάλυση» σε επιλογή ή crate."
                    >
                      <Select value={isDjRangeKey(djTempoRange) ? djTempoRange : DEFAULT_DJ_RANGE} onValueChange={value => setDjTempoRange(value as DjRangeKey)}>
                        <SelectTrigger size="sm" className="w-[210px] max-w-full text-xs" aria-label="Εύρος BPM ανάλυσης">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {DJ_RANGE_KEYS.map(key => (
                            <SelectItem key={key} value={key}>{TEMPO_RANGE_LABELS[key]}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </SettingRow>
                  )}
                  <SettingRow label="Όλη η συλλογή από την αρχή" help="Μετρά ξανά κάθε κομμάτι, εκτός από όσα αρχεία σημειώθηκαν ως απόντα.">
                    <ReanalyzeButton disabled={busy || !canAnalyze} onConfirm={() => runAnalyze(true)} />
                  </SettingRow>
                  <SettingRow label="Fingerprint στα παλιότερα tracks" help={noFpcalc ? FPCALC_MISSING() : "Ακουστικό αποτύπωμα για όσα δεν έχουν ακόμη. Με αυτό βρίσκονται τα διπλότυπα."}>
                    <Button onClick={runFingerprint} disabled={busy || noFpcalc || settings === null} variant="outline" size="sm" className="w-[132px]">
                      <Activity className="h-3.5 w-3.5" />
                      Fingerprint
                    </Button>
                  </SettingRow>
                  <SettingRow label="Όσα περιμένουν" help="Ανοίγει τη λίστα τους, χωρισμένη σε μέρη με τον χρόνο τους, και διαλέγεις τι θα γίνει τώρα.">
                    <SpecularButton onClick={openAnalysis} disabled={busy || !canAnalyze} size="sm" className="w-[164px]">
                      {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" /> : <AudioWaveform className="h-3.5 w-3.5" />}
                      Ανάλυση · μόνο νέα
                    </SpecularButton>
                  </SettingRow>
                </SettingsCard>
              )}
            </SettingsPair>
            {/* The run itself, and what the last scan left to decide: across both, and only when there is something. */}
            {(canStopScan(job) || canStopAnalysis(job) || heldBack.length > 0 || scanMissing > 0) && (
              <SettingsCard>
                <ScanStopRow job={job} />
                <AnalysisStopRow job={job} />
                {heldBack.length > 0 && (
                  <div role="status" className="space-y-2 px-4 text-xs">
                    <p className="font-medium text-cm-amber">Η τελευταία σάρωση δεν σημείωσε κομμάτια ότι λείπουν, για προστασία:</p>
                    {heldBack.map(warning => <p key={warning} className="break-words text-cm-text">{warning}</p>)}
                    <p className="text-cm-muted">
                      Αν ο φάκελος είναι όντως έτσι (π.χ. μετέφερες αλλού τα αρχεία), τρέξε ξανά τη σάρωση με την άδειά σου.
                      Τα δεδομένα των κομματιών μένουν και τα αρχεία δεν αλλάζουν.
                    </p>
                    <Button onClick={() => runScan(true, heldBackRoots(heldBack))} disabled={busy || roots.length === 0} variant="outline" size="sm">
                      Σάρωση ξανά και σήμανση όσων λείπουν
                    </Button>
                  </div>
                )}
                {scanMissing > 0 && (
                  <SettingRow
                    label="Μετακινημένα κομμάτια"
                    help={`Η τελευταία σάρωση σημείωσε ${scanMissing.toLocaleString("el-GR")} κομμάτια ότι λείπουν. Αν τα μετέφερες και άλλαξες τα tags τους, τρέξε «Fingerprint» και δες αν βρέθηκαν τα νέα αρχεία τους.`}
                  >
                    <Button asChild variant="outline" size="sm"><Link to={viewHref("duplicates")}>Έλεγχος</Link></Button>
                  </SettingRow>
                )}
              </SettingsCard>
            )}
            {capabilities.analysis && hasProviderWorkflows(capabilities) && (
              <BpmAnalysisCard job={job} busy={busy} canAnalyze={canAnalyze} onRunAnalyze={() => runAnalyze(false)} />
            )}
            <FoldsContext value={folds}>
              <div className="grid gap-3">
                <GroupHeading>Προαιρετικά</GroupHeading>
                {libraryProfile === "dj" && (
                  <SettingsPair tiles>
                    <DjayBeatgridCard job={job} busy={busy} onStarted={followJob} />
                    <TraktorKeyCard busy={busy} />
                  </SettingsPair>
                )}
                <SettingsPair tiles>
                  <LlmFold />
                  {capabilities.native_dialogs && <MusicMirrorSettings />}
                </SettingsPair>
              </div>
            </FoldsContext>
            <div className="grid gap-3">
              <GroupHeading>Ειδικά εργαλεία</GroupHeading>
              <SettingsPair tiles>
                <LibraryRemovalSettings />
                {capabilities.library_exchange && <LibraryExchangeSettings desktop={!!capabilities.native_dialogs} />}
              </SettingsPair>
            </div>
          </>
        );

      case "metadata":
        return (
          <>
            <div id={anchorDomId("names")} className="scroll-mt-3">
              <NamesSettings />
            </div>
            <SettingsCard
              id={anchorDomId("vocabularies")}
              title="Λεξιλόγια"
              description="Δικές σου κατηγορίες με τιμές (π.χ. «Θεραπευτικός στόχος: χαλάρωση»). Αποθηκεύονται μόνο στο CrateMind· τα αρχεία ήχου δεν αλλάζουν."
            >
              <VocabularySettings />
            </SettingsCard>
            {libraryProfile === "dj" && <OldFieldConversions />}
          </>
        );

      case "system":
        return (
          <>
            <SettingsCard id={anchorDomId("backup")} title="Αντίγραφα ασφαλείας">
              {isDesktopRuntime() && (
                <SettingRow
                  label="Αντίγραφα ασφαλείας που κρατιούνται"
                  help="Όταν ανοίγει, η εφαρμογή φτιάχνει αντίγραφο ασφαλείας της συλλογής, το πολύ ένα την ημέρα. Εδώ ορίζεις πόσα κρατιούνται, από 1 έως 7: με 7 μπορείς να επαναφέρεις τη συλλογή όπως ήταν σε μία από τις 7 τελευταίες ημέρες που άνοιξε η εφαρμογή (οι ημέρες που έμεινε κλειστή δεν μετράνε). Λιγότερες ημέρες πιάνουν λιγότερο χώρο. Τα αντίγραφα που γίνονται πριν από αφαίρεση, εισαγωγή ή διαγραφή λεξιλογίου κρατιούνται επιπλέον, ως το ίδιο πλήθος και για 30 ημέρες. Η αλλαγή ισχύει την επόμενη φορά που θα ανοίξει η εφαρμογή."
                >
                  <Select value={backupKeep} onValueChange={chooseBackupKeep}>
                    <SelectTrigger size="sm" className="w-[190px] max-w-full text-xs" aria-label="Αντίγραφα ασφαλείας που κρατιούνται">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {BACKUP_KEEP_DAYS.map(days => (
                        <SelectItem key={days} value={days}>
                          {days === "1" ? "1 ημέρα" : `${days} ημέρες`}{days === "3" ? " (προεπιλογή)" : ""}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </SettingRow>
              )}
              {isDesktopRuntime() && <BackupRestoreSettings />}
              {/* Not a backup: the JSON has no cues, downbeats, beatgrids or crates. Its name and help say so. */}
              <SettingRow label={JSON_EXPORT_LABEL} help={jsonExportHelp(isDesktopRuntime())}>
                <SpecularButton onClick={backup} size="sm">
                  <Download className="h-3.5 w-3.5" />
                  Εξαγωγή JSON
                </SpecularButton>
              </SettingRow>
              <MetadataImportSettings />
            </SettingsCard>
            {(dbPath || outputDir || backupDir) && (
              <SettingsCard title="Διαδρομές">
                <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-1.5 px-4 py-1.5 text-xs">
                  {dbPath && <><dt className="text-cm-muted">Βάση δεδομένων</dt><dd className="break-all font-mono text-cm-text">{dbPath}</dd></>}
                  {outputDir && <><dt className="text-cm-muted">Φάκελος export</dt><dd className="break-all font-mono text-cm-text">{outputDir}</dd></>}
                  {backupDir && <><dt className="text-cm-muted">Φάκελος backup</dt><dd className="break-all font-mono text-cm-text">{backupDir}</dd></>}
                </dl>
                {isDesktopRuntime() && <ExportFolderSettings onChanged={load} />}
              </SettingsCard>
            )}
            <NowPlayingSettings folder={outputDir} />
            <OscOutSettings />
            <TestToolsSettings />
          </>
        );
    }
  }

  // The modal window's body (components/SettingsDialog.tsx holds the dialog): a content-sized glass panel, toolbar on
  // top, anchored under the top edge so the toolbar never moves when a section changes height. It scrolls inside
  // itself when a section is taller than the room. The outer box spans the window and lets clicks reach the backdrop.
  // The box begins under the top bar, so its bottom padding adds the bar's height: a section that fills the room
  // leaves the same gap (60 px) to the window's top and bottom edges. So the panel is at most the window's height less
  // 120 px, and as wide as the window up to 1,050 px (the owner, 2026-12-18; 720 px wide before).
  return (
    <div className="cm-settings-page flex h-full min-h-0 flex-col items-center px-4 pt-5 pb-[calc(20px+var(--cm-titlebar-height))] text-sm">
      <TabsPrimitive.Root
        value={section.id}
        onValueChange={value => selectSection(value)}
        className="cm-settings-panel glass-strong backdrop-blur-[5px] pointer-events-auto flex max-h-full min-h-0 w-full max-w-[1050px] flex-col overflow-clip rounded-2xl shadow-2xl shadow-black/30"
      >
        <header className="shrink-0 border-b border-cm-border">
          <div className="cm-settings-titlebar flex min-h-11 items-center gap-3 px-4 pt-2.5">
            <DialogPrimitive.Title asChild>
              <h1 className="title-display text-lg leading-6 text-cm-text">Ρυθμίσεις</h1>
            </DialogPrimitive.Title>
            {/* While a search finds nothing, its answer shows beside the title, so nothing below it moves. */}
            {searching && matched.length === 0
              ? <p aria-hidden className="min-w-0 truncate text-xs text-cm-amber">Καμία ρύθμιση για «{query.trim()}».</p>
              : null}
            <div className="cm-settings-search relative ml-auto flex w-52 max-w-[45%] shrink-0 items-center">
              <label htmlFor={searchId} className="sr-only">Αναζήτηση ρυθμίσεων</label>
              <Search aria-hidden className="pointer-events-none absolute left-2.5 z-10 size-3.5 text-cm-faint" />
              <Input
                id={searchId}
                type="search"
                value={query}
                onChange={event => setQuery(event.target.value)}
                onKeyDown={event => {
                  if (event.key === "Enter") { event.preventDefault(); openFirstMatch(); }
                  if (event.key === "Escape" && query) { event.preventDefault(); event.stopPropagation(); setQuery(""); }
                }}
                placeholder="Αναζήτηση"
                className="h-7 pl-8 text-xs"
              />
            </div>
            <span role="status" className="sr-only">
              {searching ? (matched.length === 0 ? `Καμία ρύθμιση για «${query.trim()}».` : `${matched.length} ενότητες ταιριάζουν.`) : ""}
            </span>
            <DialogPrimitive.Close className="-mr-1.5 grid size-7 shrink-0 place-items-center rounded-lg text-cm-muted transition-[background-color,color] duration-150 hover:bg-cm-contrast/8 hover:text-cm-text focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
              <X aria-hidden className="size-4" />
              <span className="sr-only">Κλείσιμο</span>
            </DialogPrimitive.Close>
          </div>
          <SettingsToolbar sections={SETTINGS_SECTIONS} current={section.id} dimmed={dimmed} marks={marks} />
        </header>
        <TabsPrimitive.Content
          key={section.id}
          ref={panelRef}
          data-settings-scroll
          value={section.id}
          className="scroll-fade-y min-h-0 shrink overflow-y-auto overscroll-contain outline-none focus-visible:ring-2 focus-visible:ring-cm-cyan/40 focus-visible:ring-inset"
        >
          <div className="cm-settings-panel flex flex-col gap-5 px-5 pt-4 pb-5">
            {renderSection()}
          </div>
        </TabsPrimitive.Content>
      </TabsPrimitive.Root>
    </div>
  );
}

/** Controller settings and diagnostics (desktop only): two switches, the FX buttons' effects, and the MIDI messages
 *  CrateMind received but does not use, newest first, with the raw log. */
function ControllerSettings() {
  const entries = useUnhandledMidi();
  const [jogNudge, setJogNudge] = usePref("jogNudge");
  const [fxPick, setFxPick] = usePref("fxButtonsPickEffect");
  const device = useControllerDevice();
  const card = controllerCardText(device);
  const buttons = padBankButtons(device);
  const [preTrigger] = usePref("preTrigger");
  const [shiftPad, setShiftPad] = usePref("preTriggerShiftPad");
  return (
    <SettingsCard
      id={anchorDomId("controller")}
      title="Controller"
      description={card.description}
    >
      <SettingToggle
        label="Jog nudge όταν παίζει το deck"
        help="Όσο ένα deck παίζει, το γύρισμα του jog ανεβάζει ή κατεβάζει λίγο το tempo για όσο γυρίζει, όπως τα κουμπιά bend. Όταν είναι κλειστό, το jog δεν κάνει τίποτα σε deck που παίζει. Το jog δεν σταματά και δεν μετακινεί ποτέ ένα deck που παίζει: με Shift, ή όσο κρατάς ένα κουμπί bend, το γύρισμα εκεί δεν κάνει τίποτα. Σε σταματημένο deck το jog μετακινεί τη θέση όπως πριν, και με Shift πιο γρήγορα. Τη θέση ενός deck που παίζει την αλλάζεις με κλικ στη μεγάλη ή στη μικρή κυματομορφή, από τα cue pads και τα jump pads. Στο DDJ-FLX4 το ίδιο κάνουν η πάνω πλευρά του jog και το πλαϊνό του δαχτυλίδι."
        checked={jogNudge}
        onCheckedChange={setJogNudge}
      />
      {/* The six FX buttons are the Mixtrack's; the DDJ-FLX4 shows its own help in their place. The card shows only in the desktop app. */}
      {showsFxButtons(true, device) ? <>
      <SettingToggle
        label="Τα κουμπιά FX διαλέγουν εφέ"
        help="Κάθε ένα από τα έξι κουμπιά FX βάζει το εφέ του σε ένα deck: σε αυτό που έπαιξε τελευταίο, αλλιώς σε αυτό που άναψε τελευταίο το FX του. Το άλλο deck κρατά το δικό του εφέ. Το εφέ κάθε κουμπιού το διαλέγεις εδώ από κάτω, με δεξί κλικ σε ένα εφέ στη λίστα του deck, ή με Shift + κουμπί, που του δίνει το εφέ που έχει τώρα εκείνο το deck. Όσο είναι κλειστό, τα κουμπιά γράφουν σημειώσεις μετάβασης, όπως πριν. Shift + Beats αλλάζει εφέ με τη σειρά της λίστας, στο ίδιο deck, πάντα."
        checked={fxPick}
        onCheckedChange={setFxPick}
      />
      <FxButtonRows />
      </> : card.help && (
        <div className="px-4 pt-1.5">
          <p data-setting-row className="py-1 text-ui text-cm-text">DDJ-FLX4</p>
          <ul aria-label="DDJ-FLX4" className="max-w-prose list-disc space-y-1 pl-5 text-xs leading-relaxed text-cm-muted">
            {card.help.map(line => <li key={line}>{line}</li>)}
          </ul>
        </div>
      )}
      <SettingToggle
        label="Shift + cue pad: άλμα στο τέλος του μέρους"
        help="Στην ομάδα Cue του controller, Shift + pad βάζει το άλμα στο cue του pad σε αναμονή για το τέλος του μέρους, αντί να σβήνει το cue. Όσο είναι ανοιχτό, το cue σβήνεται από το μενού του pad στην οθόνη («Διαγραφή cue…»). Θέλει ανοιχτό το «Ενέργειες στο τέλος του μέρους» (Decks › Mixer)."
        checked={shiftPad}
        onCheckedChange={setShiftPad}
        disabled={!preTrigger}
      />
      {/* Mixxx's map of the Mixtrack; the DDJ-FLX4's Shift presses are in its own help above. */}
      {showsFxButtons(true, device) && (
      <div className="px-4 pt-1.5">
        <p data-setting-row className="text-ui text-cm-text">Συντομεύσεις με Shift</p>
        <ul aria-label="Συντομεύσεις του controller με Shift" className="mt-1 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
          {SHIFT_SHORTCUT_HELP.map(row => (
            <li key={row.keys} className="contents">
              <span className="font-mono text-cm-faint">{row.keys}</span>
              <span className="text-cm-muted">{row.text}</span>
            </li>
          ))}
        </ul>
        <p className="mt-1 text-xs text-cm-faint">Τα Shift + Sync, Shift + Play και Shift + AUTO LOOP ακολουθούν τον χάρτη του Mixxx και δεν έχουν επιβεβαιωθεί στη συσκευή· αν ένα δεν κάνει τίποτα, δες τα «Μηνύματα χωρίς αντιστοίχιση».</p>
      </div>
      )}
      <div className="px-4 pt-1.5">
        <details className="group/pads min-w-0">
          <summary data-setting-row className="flex cursor-pointer list-none items-center gap-1.5 rounded-md py-1 text-ui text-cm-text focus-visible:outline-2 focus-visible:outline-cm-cyan [&::-webkit-details-marker]:hidden">
            <ChevronDown aria-hidden className="size-3.5 shrink-0 -rotate-90 text-cm-muted transition-transform group-open/pads:rotate-0 motion-reduce:transition-none" />
            Ομάδες pads
          </summary>
          <div className="pb-1 pl-5">
            <p className="mt-1 max-w-prose text-xs leading-relaxed text-cm-muted">
              {card.padIntro}
            </p>
            <ul aria-label="Ομάδες pads" className="mt-2 grid grid-cols-[auto_auto_1fr] gap-x-4 gap-y-1 text-xs">
              {PAD_MODE_HELP.map(row => (
                <li key={row.bank} className="contents">
                  <span className="font-mono text-cm-faint">{buttons[row.bank]}</span>
                  <span className="text-cm-text">{PAD_BANK_LABEL[row.bank]}</span>
                  <span className="text-cm-muted">{row.text}</span>
                </li>
              ))}
            </ul>
            {card.padNote && <p className="mt-2 max-w-prose text-xs leading-relaxed text-cm-muted">{card.padNote}</p>}
          </div>
        </details>
      </div>
      <div className="px-4 pt-1.5">
        <details className="group/midi min-w-0">
          <summary data-setting-row className="flex cursor-pointer list-none items-center gap-1.5 rounded-md py-1 text-ui text-cm-text focus-visible:outline-2 focus-visible:outline-cm-cyan [&::-webkit-details-marker]:hidden">
            <ChevronDown aria-hidden className="size-3.5 shrink-0 -rotate-90 text-cm-muted transition-transform group-open/midi:rotate-0 motion-reduce:transition-none" />
            Μηνύματα χωρίς αντιστοίχιση
            <span className="ml-auto font-mono text-xs tabular-nums text-cm-faint">{entries.length}</span>
          </summary>
          <div className="pb-1 pl-5">
            <p className="mt-1 max-w-prose text-xs leading-relaxed text-cm-muted">
              Κουμπιά και knobs του controller που το CrateMind δεν χρησιμοποιεί ακόμα. Κρατιούνται μόνο όσο είναι ανοιχτή η εφαρμογή.
            </p>
            {entries.length > 0 ? (
              <ol className="mt-2 space-y-0.5 text-xs">
                {entries.map(e => (
                  <li key={`${e.status}-${e.d1}`} className="flex justify-between gap-4">
                    <span className="font-mono tabular-nums text-cm-text">{formatUnhandled(e)}</span>
                    <span className="tabular-nums text-cm-faint">{new Date(e.at).toLocaleTimeString("el-GR")}</span>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="mt-2 text-xs text-cm-faint">Κανένα μήνυμα ακόμα.</p>
            )}
            <Button variant="outline" size="sm" className="mt-2" disabled={entries.length === 0} onClick={clearUnhandledMidi}>
              Καθαρισμός
            </Button>
          </div>
        </details>
      </div>
      <RawMidiLogSection />
      <DeckEventLogSection />
    </SettingsCard>
  );
}

/** Why each deck stopped or started (lib/deckEventLog.ts), newest first: always on, a few dozen lines a set. */
function DeckEventLogSection() {
  const events = useDeckEvents();
  return (
    <div className="px-4">
      <details className="group/decklog min-w-0">
        <summary data-setting-row className="flex cursor-pointer list-none items-center gap-1.5 rounded-md py-1 text-ui text-cm-text focus-visible:outline-2 focus-visible:outline-cm-cyan [&::-webkit-details-marker]:hidden">
          <ChevronDown aria-hidden className="size-3.5 shrink-0 -rotate-90 text-cm-muted transition-transform group-open/decklog:rotate-0 motion-reduce:transition-none" />
          Παύσεις και εκκινήσεις των decks
          <span className="ml-auto font-mono text-xs tabular-nums text-cm-faint">{events.length}</span>
        </summary>
        <div className="pb-1 pl-5">
          <p className="mt-1 max-w-prose text-xs leading-relaxed text-cm-muted">
            Κάθε φορά που ένα deck σταματά ή ξεκινά, μία γραμμή: η θέση στο κομμάτι, η ώρα της εγγραφής αν γράφεις, και το
            τελευταίο που έκανες πριν (κουμπί του controller, πλήκτρο ή κλικ) με το πόσο πριν. Αν ένα deck σταματήσει χωρίς
            να το ζητήσεις, εδώ φαίνεται τι το σταμάτησε. Κρατιούνται οι {DECK_EVENTS_MAX} τελευταίες, μόνο όσο είναι ανοιχτή η
            εφαρμογή· όσες γράφτηκαν μέσα σε μια εγγραφή μπαίνουν και στο αρχείο καταγραφής της εφαρμογής όταν η εγγραφή
            σταματήσει (Ρυθμίσεις › «Γενικά»).
          </p>
          {events.length > 0 ? (
            <ol aria-label="Παύσεις και εκκινήσεις των decks" className="mt-2 max-h-72 space-y-0.5 overflow-y-auto text-xs">
              {[...events].reverse().map(e => (
                <li key={`${e.at}-${e.text}`} className="flex justify-between gap-4">
                  <span className="min-w-0 text-cm-text">{e.text}</span>
                  <span className="shrink-0 font-mono tabular-nums text-cm-faint">{eventWallTime(e.at)}</span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="mt-2 text-xs text-cm-faint">Καμία ακόμα.</p>
          )}
        </div>
      </details>
    </div>
  );
}

/** The raw log (off on every start): each message the controller sends and what CrateMind made of it, newest first. */
function RawMidiLogSection() {
  const { on, entries } = useRawMidiLog();
  return (
    <div className="px-4">
      <details className="group/raw min-w-0">
        <summary data-setting-row className="flex cursor-pointer list-none items-center gap-1.5 rounded-md py-1 text-ui text-cm-text focus-visible:outline-2 focus-visible:outline-cm-cyan [&::-webkit-details-marker]:hidden">
          <ChevronDown aria-hidden className="size-3.5 shrink-0 -rotate-90 text-cm-muted transition-transform group-open/raw:rotate-0 motion-reduce:transition-none" />
          Καταγραφή όλων των μηνυμάτων
          <span className="ml-auto font-mono text-xs tabular-nums text-cm-faint">{on ? `ενεργή · ${entries.length}` : entries.length}</span>
        </summary>
        <div className="pb-1 pl-5">
          <p className="mt-1 max-w-prose text-xs leading-relaxed text-cm-muted">
            Για έλεγχο της αντιστοίχισης: άναψέ τη, πάτα ένα κουμπί ή γύρισε ένα knob, και δες τι έστειλε ο controller και τι έκανε
            το CrateMind. Σβήνει σε κάθε εκκίνηση και κρατιέται μόνο όσο είναι ανοιχτή η εφαρμογή.
          </p>
          <div className="mt-2 flex items-center gap-2 text-xs text-cm-text">
            <Switch size="sm" checked={on} onCheckedChange={setRawMidiLog} aria-label="Καταγραφή όλων των μηνυμάτων" />
            {on ? "Καταγράφει" : "Ανενεργή"}
          </div>
          {entries.length > 0 ? (
            <ol className="mt-2 max-h-72 space-y-0.5 overflow-y-auto text-xs">
              {entries.map((e, i) => (
                <li key={i} className="flex justify-between gap-4">
                  <span className="min-w-0">
                    <span className="font-mono tabular-nums text-cm-text">{formatUnhandled(e)}</span>
                    <span className="ml-2 text-cm-muted">{e.what}</span>
                  </span>
                  <span className="shrink-0 tabular-nums text-cm-faint">{new Date(e.at).toLocaleTimeString("el-GR")}</span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="mt-2 text-xs text-cm-faint">Κανένα μήνυμα ακόμα.</p>
          )}
          <Button variant="outline" size="sm" className="mt-2" disabled={entries.length === 0} onClick={clearRawMidi}>
            Καθαρισμός
          </Button>
        </div>
      </details>
    </div>
  );
}
