import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { api } from "../../lib/api";
import { WORDMARK_VERSION_PARTS } from "../../lib/appInfo";
import { ANALYSIS_FINISHED, followAnalysisJob } from "../../lib/bpmUpdates";
import { useCapabilities } from "../../lib/capabilities";
import { cn } from "../../lib/cn";
import { isDesktopRuntime } from "../../lib/desktopRuntime";
import { AudioWaveform, Compass, DjController, RefreshCw } from "../../lib/icons";
import { TRACKS_REMOVED } from "../../lib/libraryRemoval";
import { INSTALL_NOW, installNow, updateAnnouncement, updateChipText, useAppUpdate, type UpdateState } from "../../lib/appUpdate";
import { usePref } from "../../lib/prefs";
import { useMidiConnected } from "../../lib/mixer";
import { useControllerDevice } from "../../lib/controllers";
import { controllerStatusName } from "../../lib/controllerUi";
import { useTwoDeck } from "../../lib/player";
import { useOutsideMaster } from "../../lib/recorder";
import type { Job } from "../../lib/types";
import { scanPhase } from "../../lib/analysisRun";
import { DECK_PAUSE, JOB_STARTED, analyzeWaiting, observeJob, setRunningJob, timeLeftText, useRunningJob, waitingText, type AnalysisPending } from "../../lib/jobRun";
import { AutomixBarButton } from "../AutomixBarButton";
import { barChip, TopBarRecord } from "../RecordingControls";
import DecryptedText from "../ui/DecryptedText";
import { StatusMark } from "../ui/StatusMark";
import { ThemeToggle } from "../ui/ThemeToggle";
import { BackgroundSettingsButton, LoudnessBarButton, SearchBarButton, SettingsBarButton, barIcon } from "./AppearanceControls";
import { BarIcon, useIconPlay } from "./BarIcons";
import { isMacPlatform, openSettings } from "../../lib/settingsWindow";
import { hasOpenSurface } from "../../lib/keyboardGuard";
import { visualsOpen } from "../../lib/visuals";
import { RIGHT_PANEL_KEY, SPLIT_KEY, isRightPanelShortcut, isSplitShortcut, pagePanelsSnapshot, panelToggleLabel, togglePagePanel, usePagePanels, type PanelSide } from "../../lib/pagePanels";
import { navBarShortcutText, navBarToggleLabel, toggleNavBar, useNavBarHidden } from "../../lib/navBarState";
import EchoText from "../ui/EchoText";
import { PanelToggle } from "../ui/PanelToggle";
import { Tip } from "../ui/tooltip";

/** The native host's mark: macOS windowed "overlay", macOS full screen "fullscreen", Windows "custom"; the web runner has none. */
const marker = () => (typeof document === "undefined" ? undefined : document.documentElement.dataset.nativeTitlebar);
function subscribeMarker(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-native-titlebar"] });
  return () => observer.disconnect();
}
const useMarker = () => useSyncExternalStore(subscribeMarker, marker, () => undefined);

/** «Ανάλυση 41%»'s number: a BPM / key analysis still pending or running, else null. */
export function analysisPercent(job: Pick<Job, "kind" | "status" | "processed" | "total"> | null): number | null {
  if (job?.kind !== "analyze" || (job.status !== "running" && job.status !== "pending")) return null;
  return job.total ? Math.min(100, Math.floor((job.processed / job.total) * 100)) : 0;
}

/** The job row's message while `analyze_all` holds tracks back because a deck plays (PLAYBACK_PAUSE_MESSAGE in
 * backend/app/services/audio_analysis.py, the line the Settings job card shows). */
export const ANALYSIS_DECK_PAUSE = DECK_PAUSE;

/** The chip's state: its percent, and whether the analysis is waiting for the decks; null while no analysis runs.
 * `left` is the time-left text when one can be given (lib/jobRun.ts `observeJob`), for the tooltip only. */
export type AnalysisState = { percent: number; waiting: boolean; left?: string | null };

export function analysisState(job: Pick<Job, "kind" | "status" | "processed" | "total" | "message"> | null): AnalysisState | null {
  const percent = analysisPercent(job);
  return percent === null ? null : { percent, waiting: job?.message === ANALYSIS_DECK_PAUSE };
}

/** The chip's visible text after «Ανάλυση», and its tooltip. */
export function analysisChipText({ percent, waiting, left }: AnalysisState): { value: string; label: string } {
  return waiting
    ? { value: `${percent}% · παύση`, label: `Η ανάλυση περιμένει όσο παίζουν τα decks (${percent}%). Συνεχίζει μόλις σταματήσουν. Άνοιγμα της ανάλυσης στις Ρυθμίσεις` }
    : { value: `${percent}%`, label: `Ανάλυση σε εξέλιξη: ${percent}%${left ? `, ${left}` : ""}. Άνοιγμα της ανάλυσης στις Ρυθμίσεις` };
}

/**
 * A running scan's chip: while it reads the folders, the files read so far (no total exists, so no percent and no
 * estimate); while it analyses the tracks it added, the percent of that analysis. null while no scan runs.
 */
export type ScanState = { files: number; percent: number | null; waiting: boolean; left?: string | null };

export function scanState(job: Pick<Job, "kind" | "status" | "processed" | "total" | "message"> | null): ScanState | null {
  if (job?.kind !== "scan" || (job.status !== "running" && job.status !== "pending")) return null;
  const analysing = scanPhase(job) === "analysis";
  return {
    files: analysing ? 0 : job.processed,
    percent: analysing ? Math.min(100, Math.floor((job.processed / (job.total as number)) * 100)) : null,
    waiting: job.message === ANALYSIS_DECK_PAUSE,
  };
}

/** The scan chip's visible text after «Σάρωση», and its tooltip. */
export function scanChipText({ files, percent, waiting, left }: ScanState): { value: string; label: string } {
  const open = "Άνοιγμα της σάρωσης στις Ρυθμίσεις, όπου μπορείς και να τη σταματήσεις";
  if (percent === null) {
    const count = files.toLocaleString("el-GR");
    return { value: files > 0 ? count : "…", label: `Σάρωση σε εξέλιξη${files > 0 ? `: ${count} αρχεία ως τώρα` : ""}. ${open}` };
  }
  return waiting
    ? { value: `${percent}% · παύση`, label: `Η ανάλυση των νέων κομματιών περιμένει όσο παίζουν τα decks (${percent}%). Συνεχίζει μόλις σταματήσουν. ${open}` }
    : { value: `${percent}%`, label: `Η σάρωση αναλύει τα νέα κομμάτια: ${percent}%${left ? `, ${left}` : ""}. ${open}` };
}

/** «23:14»: 24-hour, as the Greek default. */
/** The bar's clock: twelve hours with «ΠΜ» / «ΜΜ» (the owner, 2026-12-04), so midnight is «12:04 ΠΜ» and noon «12:00 ΜΜ». */
export const clockText = (date: Date) => `${date.getHours() % 12 || 12}:${date.getMinutes().toString().padStart(2, "0")} ${date.getHours() < 12 ? "ΠΜ" : "ΜΜ"}`;

const POLL_MS = 3000;

type Chips = { analysis: AnalysisState | null; scan: ScanState | null };
const sameChip = (a: AnalysisState | ScanState | null, b: AnalysisState | ScanState | null) =>
  a?.percent === b?.percent && a?.waiting === b?.waiting && a?.left === b?.left && (a as ScanState | null)?.files === (b as ScanState | null)?.files;

/** The running analysis or scan, asked every few seconds while the window is visible, and at once when a page starts a
 * job (JOB_STARTED). The same answer feeds the running-job store and the time-left estimate (lib/jobRun.ts). */
function useRunningJobChips(): Chips {
  const [state, setState] = useState<Chips>({ analysis: null, scan: null });
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = () => {
      api.scanStatus().then(job => {
        if (!alive) return;
        // Every running scan or analysis, wherever it started, ends in ANALYSIS_FINISHED (the Library's cache follows it).
        if (job) followAnalysisJob(job, api.scanStatus);
        setRunningJob(job);
        const left = timeLeftText(observeJob(job));
        const analysis = analysisState(job);
        const scan = scanState(job);
        const next: Chips = { analysis: analysis && { ...analysis, left }, scan: scan && { ...scan, left } };
        setState(now => (sameChip(now.analysis, next.analysis) && sameChip(now.scan, next.scan) ? now : next));
      }, () => {});
    };
    const poll = () => {
      timer = setTimeout(poll, POLL_MS);
      if (document.visibilityState === "visible") ask();
    };
    poll();
    window.addEventListener(JOB_STARTED, ask);
    return () => { alive = false; clearTimeout(timer); window.removeEventListener(JOB_STARTED, ask); };
  }, []);
  return state;
}

/**
 * The tracks «Ανάλυση · μόνο νέα» would take (new files, or an analysis from before an update raised a method), as one
 * sentence; null when none waits and while the count is not known (a failed read is not "none wait"). One count request
 * when the bar mounts and one after each scan, analysis or removal that ends; nothing per page or keystroke.
 */
function useAnalysisWaiting(enabled: boolean): string | null {
  const [pending, setPending] = useState<AnalysisPending | null>(null);
  useEffect(() => {
    if (!enabled) { setPending(null); return; }
    let alive = true;
    const read = () => { api.analysisPending().then(counts => { if (alive) setPending(counts); }, () => { if (alive) setPending(null); }); };
    read();
    window.addEventListener(ANALYSIS_FINISHED, read);
    window.addEventListener(TRACKS_REMOVED, read);
    return () => { alive = false; window.removeEventListener(ANALYSIS_FINISHED, read); window.removeEventListener(TRACKS_REMOVED, read); };
  }, [enabled]);
  return pending && waitingText(pending);
}

function useClock(): string {
  const [now, setNow] = useState(() => clockText(new Date()));
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      const date = new Date();
      setNow(clockText(date));
      timer = setTimeout(tick, 60_000 - date.getSeconds() * 1000 - date.getMilliseconds() + 50);
    };
    tick();
    return () => clearTimeout(timer);
  }, []);
  return now;
}

/**
 * Where the wordmark and the controller status give way. Since 2026-12-04 (the owner's layout) the wordmark is the
 * first thing after the bar's corner and the controller status stands left of the meter, so the two meet in the bar's
 * left half: the left group must end 12 px before the status, which ends 15 px before the meter's chip.
 *
 * Measured in a test page that mounts this bar (headless Chromium, the Mac's 94 px corner, 2026-12-04): the large
 * wordmark 258 px with its padding, the small one 86; a panel button 37.5 with its gap; a running job's chip 134 px
 * with its word and 69 without; the status 154 px for «Κανένα controller», 32 for the icon alone, and by its letters
 * about 175 for the full name and 93 for «Mixtrack»; the meter's chip 290 px, 365 with «MAX». From those, with every
 * button and chip present, the window must be 1,906 px for the large wordmark beside the full name, 1,864 beside
 * «Κανένα controller», 1,620 beside the icon; the small wordmark beside the icon needs 1,146, and the icon alone 959.
 * The classes are container widths: the bar's content box, which on the Mac is the window less 109 px (the corner and
 * the right padding). Each piece gives way once and never comes back in a narrower window. The other hosts have more
 * room on the left and use the same points.
 */
export const WORDMARK_TIERS = { large: "@max-[1515px]/topbar:hidden", small: "hidden text-base @max-[1515px]/topbar:block", any: "@max-[1040px]/topbar:hidden" } as const;
const CONTROLLER_TIERS = { chip: "@max-[900px]/topbar:hidden", name: "@max-[1765px]/topbar:sr-only", full: "@max-[1805px]/topbar:sr-only" } as const;
/** While the update chip shows, the controller status is its icon alone, and goes under a 1,040 px bar (the plan's rule). */
const CONTROLLER_TIERS_UPDATE = { chip: "@max-[1040px]/topbar:hidden", name: "sr-only", full: "sr-only" } as const;
/** The same beside a job chip on the Mac, where the meter joins the row under 1,135 px (`UPDATE_STATIC.macJob`): the status,
 * which stands left of the meter, goes with it, or it would lie over the chip. */
const CONTROLLER_TIERS_UPDATE_JOB = { chip: "@max-[1135px]/topbar:hidden", name: "sr-only", full: "sr-only" } as const;

/**
 * While «Ανάλυση · μόνο νέα» stands in the job chips' place (tracks wait for an analysis). Its full label is wider than
 * a job chip (WAITING_CHIP_PX against the 134 px the tiers above were measured with), and it is an action where the
 * controller's name is only a status, so while it shows the large wordmark and the controller's name give way earlier,
 * by twice the difference (the left group and the status meet in the bar's left half), and the label itself shortens
 * to «Ανάλυση» and then to its icon in a narrower bar. Container widths, as above.
 */
export const WAITING_TIERS = {
  wordmark: { large: "@max-[1610px]/topbar:hidden", small: "hidden text-base @max-[1610px]/topbar:block", any: "@max-[1040px]/topbar:hidden" },
  controller: { chip: "@max-[900px]/topbar:hidden", name: "@max-[1860px]/topbar:sr-only", full: "@max-[1900px]/topbar:sr-only" },
  /** « · μόνο νέα», then «Ανάλυση». */
  more: "@max-[1270px]/topbar:hidden",
  word: "@max-[1120px]/topbar:hidden",
} as const;

/**
 * Where the update chip shows its full words, per host and with or without a job chip beside it; under these points it
 * shows the short form («v1.0.1», «42%», [⟳ v1.0.1]). Measured on 2026-12-08 in a test page that mounts this bar
 * (headless Chromium, both themes' type, the worst case: both left panel buttons, «MAX», version 1.0.1, «λήψη 100%», and
 * for "job" the widest job chip, a paused analysis «Ανάλυση 100% · παύση», 209 px): the full forms are 222 px (Found),
 * 250 (Downloading) and 396 (Ready with «Εγκατάσταση τώρα»), the short ones 94, 78 and 99 px (wider than the small
 * wordmark's 86, which the plan assumed; no overlap was measured with them). Each point is the narrowest container in
 * which the full form ended 12 px before the controller status or the meter, plus 10 to 15 px. Container widths: the
 * window less 109 px on the Mac, less 165 on Windows. "progress" serves Found and Downloading (Downloading's is wider).
 */
export const UPDATE_TIERS = {
  mac: {
    idle: { progress: { full: "@max-[1155px]/topbar:hidden", short: "hidden @max-[1155px]/topbar:inline" }, ready: { full: "@max-[1525px]/topbar:hidden", short: "hidden @max-[1525px]/topbar:inline" } },
    job: { progress: { full: "@max-[1650px]/topbar:hidden", short: "hidden @max-[1650px]/topbar:inline" }, ready: { full: "@max-[1945px]/topbar:hidden", short: "hidden @max-[1945px]/topbar:inline" } },
  },
  windows: {
    idle: { progress: { full: "@max-[975px]/topbar:hidden", short: "hidden @max-[975px]/topbar:inline" }, ready: { full: "@max-[1385px]/topbar:hidden", short: "hidden @max-[1385px]/topbar:inline" } },
    job: { progress: { full: "@max-[1380px]/topbar:hidden", short: "hidden @max-[1380px]/topbar:inline" }, ready: { full: "@max-[1730px]/topbar:hidden", short: "hidden @max-[1730px]/topbar:inline" } },
  },
} as const;
/** Where the meter leaves the centre and joins the row while the chip shows (875 px without it). On the Mac beside a
 * job chip the short form reached the controller status and the meter up to a 1,121 px container (measured as above).
 * Beside a job chip under a 745 px container the row no longer fits with the chip (REC reached the right group on the Mac,
 * and on Windows with the nav bar on the right), so the chip goes there; Settings still shows the update. */
export const UPDATE_STATIC = { idle: "@max-[960px]/topbar:static @max-[960px]/topbar:ml-1.5", macJob: "@max-[1135px]/topbar:static @max-[1135px]/topbar:ml-1.5" } as const;
export const UPDATE_CHIP_GONE = "@max-[745px]/topbar:hidden";
/** «Automix» keeps its icon and drops its word where the meter narrows. */
export const AUTOMIX_WORD = "@max-[1250px]/topbar:hidden";

/**
 * The right group's items (the owner, 2026-12-08: "have them always show, unless they go over vols/rec"): what shows is
 * decided by the room really left between the centre cluster (the meter's button, «LIM» / «MAX», and REC, whose box grows
 * while a set records) and the bar's right end, never by fixed widths. Left to right since 2026-12-11 (the owner's):
 * «Αναζήτηση», the theme, «Επιλογή φόντου», «Ρυθμίσεις», the clock (only while the window fills the screen), then every
 * panel button, at the window's edge: the split's, the right panel's, the nav bar's. They give way in this order: the
 * clock (information, not a control), «Αναζήτηση» and «Ρυθμίσεις» (the nav bar and ⌘K / ⌘, hold both), «Επιλογή φόντου»,
 * then the theme. The panel buttons never go; on Windows the page's two move to the left buttons when even they would
 * reach REC (a press there would arm REC's stop), and stay on the right while they fit. The widths are the bar's own:
 * 28 px icon buttons (30 until 2026-12-10), 7.5 px gaps, the clock's text and its 5 px margin on each side. `room` is
 * the right end less REC's right edge and the 12 px the bar keeps between groups. `clock` 0: no clock is shown.
 */
export const RIGHT_GROUP = { icon: 28, gap: 7.5, clockMargin: 5, clearance: 12 } as const;
/** `split`: the Library's «Ενεργό set δίπλα στα Αρχεία» button, which stands right before the right panel's and moves with it. */
export type RightGroupInput = { room: number; panel: boolean; nav: boolean; clock: number; windows: boolean; split?: boolean };
export type RightGroup = { panelRight: boolean; search: boolean; settings: boolean; background: boolean; theme: boolean; clock: boolean };
export const RIGHT_GROUP_ALL: RightGroup = { panelRight: true, search: true, settings: true, background: true, theme: true, clock: true };
const RIGHT_GROUP_KEYS = ["panelRight", "search", "settings", "background", "theme", "clock"] as const;

export function rightGroupWidth(group: RightGroup, { panel, nav, clock, split }: Omit<RightGroupInput, "room" | "windows">): number {
  const widths = [group.search && RIGHT_GROUP.icon, group.theme && RIGHT_GROUP.icon, group.background && RIGHT_GROUP.icon, group.settings && RIGHT_GROUP.icon,
    group.clock && clock > 0 && clock + 2 * RIGHT_GROUP.clockMargin, split && group.panelRight && RIGHT_GROUP.icon, panel && group.panelRight && RIGHT_GROUP.icon,
    nav && RIGHT_GROUP.icon].filter((w): w is number => typeof w === "number");
  return widths.reduce((sum, w) => sum + w, 0) + Math.max(0, widths.length - 1) * RIGHT_GROUP.gap;
}

export function rightGroup(input: RightGroupInput): RightGroup {
  const steps: RightGroup[] = [RIGHT_GROUP_ALL];
  for (const key of ["clock", "search", "settings", "background", "theme"] as const) steps.push({ ...steps[steps.length - 1], [key]: false });
  if (input.windows && (input.panel || input.split)) steps.push({ ...steps[steps.length - 1], panelRight: false });
  return steps.find(step => rightGroupWidth(step, input) <= input.room) ?? steps[steps.length - 1];
}

/**
 * Measures the room for `rightGroup`: after every render (a job chip or a left panel button moves the centre cluster
 * while it stands in the row, under the static points) and whenever the content box, the meter's box or REC's box changes
 * size (a resize, «MAX», a recording's REC, «Σίγουρα;»); never per frame. The inputs do not depend on the answer: REC's
 * edge is measured, the right group's widths are computed, the clock's text width is kept from when it last showed (and
 * counts only while the window fills the screen, the one time the clock is drawn). The
 * one exception is a Windows right panel button standing on the left while the centre stands in the row (under the static
 * points): it pushes REC right by its own width and gap, so the room is counted as if it stood on the right, and the
 * answer does not hang on which way the window was resized. Before the first measurement everything shows.
 */
function useRightGroup(content: RefObject<HTMLDivElement | null>, centre: RefObject<HTMLDivElement | null>,
  rec: RefObject<HTMLDivElement | null>, clockEl: RefObject<HTMLSpanElement | null>,
  { panel, nav, windows, split, clock }: { panel: boolean; nav: boolean; windows: boolean; split: boolean; clock: boolean }): RightGroup {
  const [group, setGroup] = useState<RightGroup>(RIGHT_GROUP_ALL);
  const clockWidth = useRef(0);
  const measure = useRef(() => {});
  measure.current = () => {
    const box = content.current, recBox = rec.current;
    if (!box || !recBox) return;
    if (clockEl.current && clockEl.current.offsetWidth > 0) clockWidth.current = clockEl.current.offsetWidth;
    const end = box.getBoundingClientRect().right - parseFloat(getComputedStyle(box).paddingRight || "0");
    let room = end - recBox.getBoundingClientRect().right - RIGHT_GROUP.clearance;
    const inRow = centre.current?.parentElement && getComputedStyle(centre.current.parentElement).position === "static";
    if (inRow && windows && panel && !group.panelRight) room += RIGHT_GROUP.icon + RIGHT_GROUP.gap;
    if (inRow && windows && split && !group.panelRight) room += RIGHT_GROUP.icon + RIGHT_GROUP.gap;
    const next = rightGroup({ room, clock: clock ? clockWidth.current : 0, panel, nav, windows, split });
    setGroup(now => (RIGHT_GROUP_KEYS.every(key => now[key] === next[key]) ? now : next));
  };
  useLayoutEffect(() => { measure.current(); });
  useLayoutEffect(() => {
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => measure.current());
    for (const el of [content.current, centre.current, rec.current, clockEl.current]) if (el) observer.observe(el);
    return () => observer.disconnect();
  }, [content, centre, rec, clockEl]);
  return group;
}

/** Plain text that ignores the pointer, so it drags the window like the empty strip. */
function ControllerStatus({ update, macJob = false, waiting = false }: { update: boolean; macJob?: boolean; waiting?: boolean }) {
  const name = controllerStatusName(useMidiConnected(), useControllerDevice());
  const connected = name !== null;
  const tiers = update ? (macJob ? CONTROLLER_TIERS_UPDATE_JOB : CONTROLLER_TIERS_UPDATE) : waiting ? WAITING_TIERS.controller : CONTROLLER_TIERS;
  return (
    <div className={cn(barChip, "pointer-events-none border-transparent px-1 dark:border-transparent", tiers.chip)}>
      <DjController aria-hidden className={cn("size-4", connected ? "text-cm-cyan" : "text-cm-faint")} />
      {/* The controller's full name where the bar has the room, «Mixtrack» alone under that, then the icon alone. «DDJ-FLX4» has no short form. */}
      <span className={cn("whitespace-nowrap", tiers.name, connected ? "text-cm-text" : "text-cm-faint")}>
        {name ? <>{name.short}{name.rest && <span className={tiers.full}>{name.rest}</span>}</> : "Κανένα controller"}
      </span>
    </div>
  );
}

/**
 * A 15 px ring with the share done, then «Ανάλυση» (dropped under 1,500 px, as before) and the percent at every
 * width. Waiting for the decks reads calmer: ring and number muted. The ring took the place of the 2 px line only.
 * It unmounts with the job, so it never shows an end state.
 */
export function AnalysisChip({ state }: { state: AnalysisState }) {
  const { value, label } = analysisChipText(state);
  return (
    <Tip side="bottom" text={label}>
    <button type="button" aria-label={label} onClick={() => openSettings("analysis")}
      data-waiting={state.waiting || undefined}
      className={cn(barChip, "hover:text-cm-text")}>
      <StatusMark size={15} status="running" progress={state.percent / 100} srText="" className={state.waiting ? "text-cm-muted" : undefined} />
      <span className="@max-[1500px]/topbar:hidden">Ανάλυση</span>
      <span className={cn("whitespace-nowrap font-mono tabular-nums", state.waiting ? "text-cm-muted" : "text-cm-text")}>{value}</span>
    </button>
    </Tip>
  );
}

export const ANALYZE_NEW = "Ανάλυση · μόνο νέα";

/**
 * Tracks wait for an analysis and no job runs: «Ανάλυση · μόνο νέα» in the job chips' place, with the waveform icon the
 * same button has in Settings (the owner, 2026-12-11: a button in the title bar, where the analysis shows, in place of the
 * line the Library had; the count is its tooltip). A press starts the analysis, whose chip then takes this place.
 */
export function AnalysisWaitingChip({ text }: { text: string }) {
  const [starting, setStarting] = useState(false);
  const glyph = useIconPlay();
  return (
    <Tip side="bottom" text={text}>
      <button type="button" data-tour="analysis-waiting" aria-label={`${ANALYZE_NEW}. ${text}`} disabled={starting} {...glyph.hover}
        onClick={() => { glyph.play(); setStarting(true); void analyzeWaiting().finally(() => setStarting(false)); }}
        className={cn(barChip, "cursor-pointer text-cm-text hover:border-cm-cyan/50 hover:bg-cm-contrast/10 dark:hover:border-cm-cyan/50 disabled:cursor-default disabled:opacity-60")}>
        <BarIcon ref={glyph.icon} icon={AudioWaveform} className="size-4 shrink-0 text-cm-cyan" />
        <span className={cn("whitespace-nowrap", WAITING_TIERS.word)}>Ανάλυση<span className={WAITING_TIERS.more}> · μόνο νέα</span></span>
      </button>
    </Tip>
  );
}

/** A running scan, in the analysis chip's place and shape (only one of the two jobs runs at a time): the ring turns
 * while the folders are read, since a walk has no total, and shows the share done while the new tracks are analysed.
 * It opens the scan in Settings, where «Διακοπή» is. */
export function ScanChip({ state }: { state: ScanState }) {
  const { value, label } = scanChipText(state);
  return (
    <Tip side="bottom" text={label}>
    <button type="button" aria-label={label} onClick={() => openSettings("scan")}
      data-waiting={state.waiting || undefined}
      className={cn(barChip, "hover:text-cm-text")}>
      <StatusMark size={15} status="running" progress={state.percent === null ? null : state.percent / 100} srText="" className={state.waiting ? "text-cm-muted" : undefined} />
      <span className="@max-[1500px]/topbar:hidden">Σάρωση</span>
      <span className={cn("whitespace-nowrap font-mono tabular-nums", state.waiting ? "text-cm-muted" : "text-cm-text")}>{value}</span>
    </button>
    </Tip>
  );
}

/**
 * The app's update, after the job chips (plan .omc/plans/2026-12-08-title-bar-updates.md): «Βρέθηκε ενημέρωση v1.0»,
 * «Ενημέρωση v1.0 · λήψη 42%» with the ring, then «Ενημέρωση v1.0 έτοιμη» with the cyan «Εγκατάσταση τώρα», a sibling of
 * the text button, never inside it. The text opens Settings › «Ενημερώσεις». It appears without a transition. Its live
 * region is the bar's own (`updateAnnouncement`), mounted before the chip, so the first phase is announced too.
 */
export function UpdateChip({ state, windows = false, job = false }: { state: UpdateState; windows?: boolean; job?: boolean }) {
  const text = updateChipText(state);
  if (!text) return null;
  const ready = state.phase === "ready";
  const tiers = UPDATE_TIERS[windows ? "windows" : "mac"][job ? "job" : "idle"][ready ? "ready" : "progress"];
  const mark = state.phase === "found" ? "pending" : state.phase === "downloading" ? "running" : "done";
  return (
    <div data-update-chip={state.phase} className={cn("flex shrink-0 items-center gap-1.5", job && UPDATE_CHIP_GONE)}>
      <Tip side="bottom" text={text.label}>
        {/* Ready's short form is the install button alone. */}
        <button type="button" aria-label={text.label} onClick={() => openSettings("updates")}
          className={cn(barChip, "hover:text-cm-text", ready && tiers.full)}>
          <StatusMark size={15} status={mark} progress={state.phase === "downloading" && state.percent !== null ? state.percent / 100 : null} srText="" />
          <span className={cn("whitespace-nowrap", tiers.full)}>{text.full}</span>
          {!ready && <span className={cn("whitespace-nowrap font-mono tabular-nums text-cm-text", tiers.short)}>{text.short}</span>}
        </button>
      </Tip>
      {ready && (
        <Tip side="bottom" text={text.install ?? INSTALL_NOW}>
          <button type="button" aria-label={text.install} onClick={() => { void installNow(); }} data-update-install
            className={cn(barChip, "h-[23px] border-primary bg-primary text-primary-foreground hover:bg-primary/90 dark:border-primary focus-visible:outline-offset-2 focus-visible:outline-cm-text")}>
            <RefreshCw aria-hidden className="size-4" />
            <span className={cn("whitespace-nowrap", tiers.full)}>{INSTALL_NOW}</span>
            <span className={cn("whitespace-nowrap font-mono tabular-nums", tiers.short)}>{text.short}</span>
          </button>
        </Tip>
      )}
    </div>
  );
}

/**
 * The nav bar's button: always there, at the bar's own end of the top bar (first after the corner, or last on the right
 * while the bar stands on the right). Pressed while the bar shows; the same toggle as Cmd+B. Its glyph is its own (a
 * compass), since the side's panel glyph beside a page panel's button reads as the same button twice.
 */
function NavBarToggle({ side }: { side: "left" | "right" }) {
  const hidden = useNavBarHidden();
  return <PanelToggle side={side} icon={Compass} title="Μπάρα πλοήγησης" label={navBarToggleLabel(hidden)} pressed={!hidden}
    shortcut={navBarShortcutText(isMacPlatform())} onToggle={toggleNavBar} className="pointer-events-auto" />;
}

/** The open page's panel on that side: nothing on a page without one. */
function PagePanelBarToggle({ side, className }: { side: PanelSide; className?: string }) {
  const panel = usePagePanels()[side];
  if (!panel) return null;
  return <PanelToggle side={side} icon={panel.icon} title={panel.title} label={panelToggleLabel(panel.name, panel.shown)} pressed={panel.shown}
    shortcut={side === "right" ? RIGHT_PANEL_KEY : side === "split" ? SPLIT_KEY : undefined}
    onToggle={() => togglePagePanel(side)} className={cn("pointer-events-auto", className)} />;
}

/**
 * Cmd+. (Mac) / Ctrl+. shows and hides the open page's right panel, in text fields too. On a page without one the key is
 * left alone, and so it is while a dialog or menu is open (as Cmd+B). Handled in the page in every host: no native menu
 * item owns it.
 */
function useRightPanelShortcut() {
  useEffect(() => {
    const mac = isMacPlatform();
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !isRightPanelShortcut(event, mac) || hasOpenSurface() || visualsOpen() || !pagePanelsSnapshot().right) return;
      event.preventDefault();
      togglePagePanel("right");
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
}

/**
 * Cmd+\ (Mac) / Ctrl+\ shows and hides the active set beside the Library's table, in text fields too: only on a page that
 * registered the split (the Library), never while a dialog or menu is open, as Cmd+. is.
 */
function useSplitShortcut() {
  useEffect(() => {
    const mac = isMacPlatform();
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !isSplitShortcut(event, mac) || hasOpenSurface() || visualsOpen() || !pagePanelsSnapshot().split) return;
      event.preventDefault();
      togglePagePanel("split");
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
}

/**
 * The top bar, in every host: a layer drawn over the 40 px title strip, which stays bare, drag-only and hidden from assistive
 * tech. The layer ignores the pointer except on its buttons, so every empty stretch still drags the window and a double-click
 * still zooms it. Left: the nav bar's show/hide button and, on a page with a left panel, that panel's; then the wordmark (or
 * the update chip) and a running analysis or scan, or «Ανάλυση · μόνο νέα» while tracks wait for one. Centre, on the window's centre line: «Ένταση ακρόασης» with the master
 * meter, the controller status to its left, and REC to its right. Right: «Αναζήτηση», the theme, «Επιλογή φόντου», «Ρυθμίσεις», the clock
 * in full screen, then the page's panel buttons (on Windows they stand after the left buttons when they would reach REC, `rightGroup`). The
 * three panel buttons never drop out as the window narrows: a hidden panel takes no room, so they are how it comes back. The corners stay clear for the macOS traffic lights (windowed) and
 * the Windows caption buttons; macOS full screen and the web runner have neither, so the bar starts 15 px in. Every item is
 * centred in the 40 px strip (20 px down); on windowed macOS the shell moves the traffic lights down to that line too
 * (`traffic_light_position` in native/src-tauri/src/lib.rs).
 */
export default function TopBar() {
  useRightPanelShortcut();
  useSplitShortcut();
  const host = useMarker();
  // WebKit keeps a size container's queries as they were when only the container's own padding changes, until the
  // window is resized (measured in a bare WKWebView on 2026-12-07). The corner padding changes alone when the Mac app
  // enters or leaves full screen, so the bar kept the other mode's breakpoints. Taking the container off for one style
  // pass makes WebKit measure it again; other engines lose nothing.
  const content = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = content.current;
    if (!el) return;
    el.style.containerType = "normal";
    void el.offsetWidth;
    el.style.containerType = "";
  }, [host]);
  const mac = host === "overlay";
  const windows = host === "custom";
  const desktop = isDesktopRuntime();
  const twoDeck = useTwoDeck();
  const outside = useOutsideMaster(twoDeck);
  const { analysis, scan } = useRunningJobChips();
  const update = useAppUpdate();
  // While the update chip shows, it takes the wordmark's place (and its version).
  const updating = updateChipText(update) !== null;
  // «Ανάλυση · μόνο νέα»: only while no job runs (the store hears a job this page started before the poll does).
  const pendingText = useAnalysisWaiting(useCapabilities().analysis);
  const runningJob = useRunningJob();
  const waiting = analysis === null && scan === null && runningJob === null ? pendingText : null;
  // A chip stands in the job chips' place: the update chip's tiers were measured beside the widest of them.
  const job = analysis !== null || scan !== null || waiting !== null;
  const wordmark = waiting !== null ? WAITING_TIERS.wordmark : WORDMARK_TIERS;
  const clock = useClock();
  // The bar's button stands at the bar's end of the top bar; on the right it is one more fixed item of the right group.
  const [navPosition] = usePref("navBarPosition");
  const [reduceMotion] = usePref("reduceMotion");
  const navRight = navPosition === "right";
  const centre = useRef<HTMLDivElement>(null);
  const rec = useRef<HTMLDivElement>(null);
  const clockEl = useRef<HTMLSpanElement>(null);
  const pagePanels = usePagePanels();
  const rightPanel = Boolean(pagePanels.right);
  const splitPanel = Boolean(pagePanels.split);
  // The clock only while the window fills the screen (the owner, 2026-12-11: "only show it when window is full-screened"),
  // where the system's own clock is out of sight. The Mac shell marks that; Windows and the web runner have no mark.
  const fullscreen = host === "fullscreen";
  const right = useRightGroup(content, centre, rec, clockEl, { panel: rightPanel, nav: navRight, windows, split: splitPanel, clock: fullscreen });
  return (
    <div data-top-bar className="pointer-events-none fixed inset-x-0 top-0 z-50 h-[var(--cm-titlebar-height)] select-none">
      {/* The bar's content is laid out at its real size: 1.25 times the old 32 px strip's, through Tailwind's spacing unit
          (`--spacing` is 5 px here, 4 px elsewhere), with the px sizes below written at their final value. No transform: a scale
          put every edge at 1.25 px per px, which softened the text and the borders and made the meter's 1 px gaps uneven
          (fixed 2026-12-02). This box is the size container; its width is the window's less the padding, so every breakpoint
          below is in window pixels. The corner paddings are the macOS traffic lights (94) and the Windows caption buttons (150). */}
      <div data-top-bar-content className={cn("@container/topbar relative flex h-full w-full items-center gap-1.5 [--spacing:0.3125rem]", mac ? "pl-[94px] pr-3" : host === "custom" ? "pl-3 pr-[150px]" : "px-3")} ref={content}>
        {!navRight && <NavBarToggle side="left" />}
        <PagePanelBarToggle side="left" />
        {/* Windows, when the right panel's button would reach REC on the right (between the 150 px caption corner and the
            centre; a press there would arm REC's stop): it stands here instead (`rightGroup`). */}
        {windows && !right.panelRight && <PagePanelBarToggle side="split" />}
        {windows && !right.panelRight && <PagePanelBarToggle side="right" />}
        {/* The wordmark, after the panel buttons, which stand beside the Mac's traffic lights (the owner, 2026-12-04: the
            wordmark first, between the lights and the buttons, "does not look good"): the app's name in Geist on the brand's cyan-to-violet, with a glint that crosses it
            now and then (index.css `.cm-wordmark`; still under reduced motion) and echoes (React Bits EchoText) that
            fold into the word when the bar appears and trail out to the right, away from the buttons, as the pointer comes near, with no frame
            drawn while nothing moves. Decoration that drags the window: nothing in it takes the pointer. Large, it is
            36 px in the 40 px bar (`cm-wordmark-big`; 50 px and cut by the window's top edge until 2026-12-05, the
            owner's: "it should not touch the top title bar edge"), with about 7 px of bar above and under its letters.
            The tiers below were measured for the wider 50 px word and are kept: the smaller word only leaves more room. Each
            size is its own EchoText, since the echoes' reach is in pixels; the hidden one has no box and does nothing. */}
        <div aria-hidden data-top-bar-wordmark className={cn("pointer-events-none flex shrink-0 items-center px-0.5", updating ? "hidden" : wordmark.any)}>
          <span data-wordmark-size="large" className={cn("cm-wordmark-big inline-flex items-center gap-[8px]", wordmark.large)}>
            <EchoText text="CrateMind" pinned still={reduceMotion} mode="both" direction="right" echoes={6} offset={9} lag={0.24} fade={0.7} blur={4}
              cursorRadius={280} duration={900} clickBurst={false} echoColors={["var(--cm-cyan)", "var(--cm-violet)"]}
              fontSize="inherit" fontWeight="inherit" className="cm-wordmark-type leading-none" faceClassName="cm-wordmark" />
            {/* The version (the owner, 2026-12-07 evening: like the splash's and the About window's version, but bold like
                the word, a little less, in one colour, with no outline, and «v1.0» set apart from «-rc.1»): «v1.0» in the
                readouts' mono at 700 on the word's baseline, in the violet the word's gradient ends on, and the
                pre-release tag («RC1») small, fainter and raised to the caps' top, in the same violet (index.css
                `.cm-wordmark-version`). Each part rolls in once like a split-flap board when the bar first shows it (React
                Bits DecryptedText, effect "flip"; nothing runs afterwards, and nothing under reduced motion). Above the
                echoes that trail under it; only beside the large word, whose tiers were measured with more room. */}
            {WORDMARK_VERSION_PARTS.base && (
              <span data-wordmark-version className="cm-wordmark-version">
                <DecryptedText text={WORDMARK_VERSION_PARTS.base} animateOn="view" effect="flip" sequential speed={70} characters="0123456789" still={reduceMotion} />
                {WORDMARK_VERSION_PARTS.tag && (
                  <DecryptedText text={WORDMARK_VERSION_PARTS.tag} animateOn="view" effect="flip" sequential speed={70} characters="ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789" still={reduceMotion} parentClassName="cm-wordmark-version-tag" />
                )}
              </span>
            )}
          </span>
          <span data-wordmark-size="small" className={wordmark.small}>
            <EchoText text="CrateMind" pinned still={reduceMotion} mode="both" direction="right" echoes={6} offset={4.5} lag={0.24} fade={0.7} blur={2}
              cursorRadius={180} duration={900} clickBurst={false} echoColors={["var(--cm-cyan)", "var(--cm-violet)"]}
              fontSize="inherit" fontWeight="inherit" className="cm-wordmark-type leading-none" faceClassName="cm-wordmark" />
          </span>
        </div>
        {waiting !== null && <AnalysisWaitingChip text={waiting} />}
        {analysis !== null && <AnalysisChip state={analysis} />}
        {scan !== null && <ScanChip state={scan} />}
        {/* Always mounted and empty until a phase shows: a live region that arrives filled is usually not announced. */}
        <span role="status" data-update-announce className="sr-only">{updateAnnouncement(update)}</span>
        {updating && update && <UpdateChip state={update} windows={windows} job={job} />}
        <div className={cn("absolute inset-0 flex items-center justify-center", updating ? (!windows && job ? UPDATE_STATIC.macJob : UPDATE_STATIC.idle) : "@max-[875px]/topbar:static @max-[875px]/topbar:ml-1.5")}>
          <div ref={centre} className="relative flex items-center">
            {/* The controller status, left of the meter (the owner, 2026-12-04; right of REC before): both are placed
                beside the meter's box, so the meter stays on the centre line whatever their widths. */}
            <div className="absolute inset-y-0 right-full mr-3 flex items-center">
              {desktop && <ControllerStatus update={updating} macJob={!windows && job} waiting={waiting !== null} />}
            </div>
            <LoudnessBarButton outside={outside} />
            {/* «Automix» (a fixed width), then REC, which grows to the right, so neither the meter nor «Automix» moves.
                Both stand in the box `useRightGroup` measures, so the right group gives way to them. */}
            {/* 6 px after the meter and between Automix and REC (the owner, 2026-12-12; 15 px before). */}
            <div ref={rec} className="absolute inset-y-0 left-full ml-[6px] flex items-center gap-[6px]">
              <AutomixBarButton wordClassName={AUTOMIX_WORD} />
              <TopBarRecord outside={outside} />
            </div>
          </div>
        </div>
        {/* Right (the owner's order, 2026-12-11), ending at the window's edge: «Αναζήτηση», the theme, «Επιλογή φόντου»,
            «Ρυθμίσεις», the clock in full screen, then the panel buttons (the split's, the right panel's, the nav bar's;
            never dropped; on Windows the page's two move to the left buttons when they would reach REC). They show
            whenever they fit beside what the centre really holds (the meter, «MAX», REC idle or recording, «Σίγουρα;»),
            measured by `useRightGroup`; when they do not, the clock goes first, then the search, the settings, the
            background and the theme. The nav bar, the palette and Settings keep all four. */}
        <div className="ml-auto flex items-center gap-1.5">
          <SearchBarButton className={right.search ? undefined : "hidden"} />
          <ThemeToggle tooltipSide="bottom" className={cn(barIcon, !right.theme && "hidden")} />
          <BackgroundSettingsButton className={right.background ? undefined : "hidden"} />
          <SettingsBarButton className={right.settings ? undefined : "hidden"} />
          {fullscreen && <span ref={clockEl} data-top-bar-clock className={cn("mx-1 whitespace-nowrap font-mono text-xs font-medium tabular-nums text-cm-muted", !right.clock && "hidden")}>{clock}</span>}
          {right.panelRight && <PagePanelBarToggle side="split" />}
          {right.panelRight && <PagePanelBarToggle side="right" />}
          {navRight && <NavBarToggle side="right" />}
        </div>
      </div>
    </div>
  );
}
