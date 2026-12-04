import { useEffect, useState, useSyncExternalStore } from "react";
import { api } from "../../lib/api";
import { followAnalysisJob } from "../../lib/bpmUpdates";
import { cn } from "../../lib/cn";
import { isDesktopRuntime } from "../../lib/desktopRuntime";
import { Compass, DjController } from "../../lib/icons";
import { usePref } from "../../lib/prefs";
import { useMidiConnected } from "../../lib/mixer";
import { useTwoDeck } from "../../lib/player";
import { useOutsideMaster } from "../../lib/recorder";
import type { Job } from "../../lib/types";
import { scanPhase } from "../../lib/analysisRun";
import { DECK_PAUSE, JOB_STARTED, observeJob, setRunningJob, timeLeftText } from "../../lib/jobRun";
import { barChip, TopBarRecord } from "../RecordingControls";
import { StatusMark } from "../ui/StatusMark";
import { ThemeToggle } from "../ui/ThemeToggle";
import { BackgroundSettingsButton, LoudnessBarButton, barIcon } from "./AppearanceControls";
import { isMacPlatform, openSettings } from "../../lib/settingsWindow";
import { hasOpenSurface } from "../../lib/keyboardGuard";
import { RIGHT_PANEL_KEY, isRightPanelShortcut, pagePanelsSnapshot, panelToggleLabel, togglePagePanel, usePagePanels, type PanelSide } from "../../lib/pagePanels";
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
    ? { value: `${percent}% · παύση`, label: `Η ανάλυση BPM και key περιμένει όσο παίζουν τα decks (${percent}%). Συνεχίζει μόλις σταματήσουν. Άνοιγμα της ανάλυσης στις Ρυθμίσεις` }
    : { value: `${percent}%`, label: `Ανάλυση BPM και key σε εξέλιξη: ${percent}%${left ? `, ${left}` : ""}. Άνοιγμα της ανάλυσης στις Ρυθμίσεις` };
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
    ? { value: `${percent}% · παύση`, label: `Η ανάλυση των νέων tracks περιμένει όσο παίζουν τα decks (${percent}%). Συνεχίζει μόλις σταματήσουν. ${open}` }
    : { value: `${percent}%`, label: `Η σάρωση αναλύει τα νέα tracks: ${percent}%${left ? `, ${left}` : ""}. ${open}` };
}

/** «23:14»: 24-hour, as the Greek default. */
export const clockText = (date: Date) => `${date.getHours().toString().padStart(2, "0")}:${date.getMinutes().toString().padStart(2, "0")}`;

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
 * Where the controller status gives way, in window pixels. It stands right of REC (the owner, 2026-12-03), so it must
 * clear the right group even beside a recording's 285 px REC: from the window's centre line, half the meter (182 px
 * with «MAX»), 15, REC, 15, then the chip (about 180 px with the full name, 100 with «Mixtrack», 30 for the icon),
 * against the right group's left edge (about 190 px from the edge with every button, less as they drop out). Computed,
 * not measured. The nav bar's button on the right adds 37.5 px to the right group (75 here), the Windows caption
 * corner 135 px (270 here).
 */
const CONTROLLER_TIERS = {
  plain: { chip: "@max-[1300px]/topbar:hidden", name: "@max-[1600px]/topbar:sr-only", full: "@max-[1760px]/topbar:sr-only" },
  navRight: { chip: "@max-[1375px]/topbar:hidden", name: "@max-[1675px]/topbar:sr-only", full: "@max-[1835px]/topbar:sr-only" },
  windows: { chip: "@max-[1570px]/topbar:hidden", name: "@max-[1870px]/topbar:sr-only", full: "@max-[2030px]/topbar:sr-only" },
  windowsNavRight: { chip: "@max-[1645px]/topbar:hidden", name: "@max-[1945px]/topbar:sr-only", full: "@max-[2105px]/topbar:sr-only" },
} as const;

/** Plain text that ignores the pointer, so it drags the window like the empty strip. */
function ControllerStatus({ tiers }: { tiers: (typeof CONTROLLER_TIERS)[keyof typeof CONTROLLER_TIERS] }) {
  const connected = useMidiConnected();
  return (
    <div className={cn(barChip, "pointer-events-none border-transparent px-1 dark:border-transparent", tiers.chip)}>
      <DjController aria-hidden className={cn("size-4", connected ? "text-cm-cyan" : "text-cm-faint")} />
      {/* The controller's full name where the bar has the room, «Mixtrack» alone under that, then the icon alone. */}
      <span className={cn("whitespace-nowrap", tiers.name, connected ? "text-cm-text" : "text-cm-faint")}>
        {connected ? <>Mixtrack<span className={tiers.full}> Platinum FX</span></> : "Κανένα controller"}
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
    shortcut={side === "right" ? RIGHT_PANEL_KEY : undefined}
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
      if (event.defaultPrevented || !isRightPanelShortcut(event, mac) || hasOpenSurface() || !pagePanelsSnapshot().right) return;
      event.preventDefault();
      togglePagePanel("right");
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
}

/**
 * The top bar, in every host: a layer drawn over the 40 px title strip, which stays bare, drag-only and hidden from assistive
 * tech. The layer ignores the pointer except on its buttons, so every empty stretch still drags the window and a double-click
 * still zooms it. Left: the nav bar's show/hide button and, on a page with a left panel, that panel's; then a running analysis
 * or scan. Centre, on the window's centre line: «Ένταση ακρόασης» with the master meter, the wordmark to its left, and
 * REC to its right with the controller status after it. Right: the page's right panel button (on a page with one; on Windows under
 * 1,650 px it stands after the left buttons, clear of a recording's REC), the background and theme buttons, then the clock. The
 * three panel buttons never drop out as the window narrows: a hidden panel takes no room, so they are how it comes back. The corners stay clear for the macOS traffic lights (windowed) and
 * the Windows caption buttons; macOS full screen and the web runner have neither, so the bar starts 15 px in. Every item is
 * centred in the 40 px strip (20 px down); on windowed macOS the shell moves the traffic lights down to that line too
 * (`traffic_light_position` in native/src-tauri/src/lib.rs).
 */
export default function TopBar() {
  useRightPanelShortcut();
  const host = useMarker();
  const mac = host === "overlay";
  const windows = host === "custom";
  const desktop = isDesktopRuntime();
  const twoDeck = useTwoDeck();
  const outside = useOutsideMaster(twoDeck);
  const { analysis, scan } = useRunningJobChips();
  const clock = useClock();
  // The bar's button stands at the bar's end of the top bar. On the right it adds 37.5 px to the right group, so that
  // group's drop points move out by 75 px (computed from the measured ones, not measured again).
  const [navPosition] = usePref("navBarPosition");
  const [reduceMotion] = usePref("reduceMotion");
  const navRight = navPosition === "right";
  return (
    <div data-top-bar className="pointer-events-none fixed inset-x-0 top-0 z-50 h-[var(--cm-titlebar-height)] select-none">
      {/* The bar's content is laid out at its real size: 1.25 times the old 32 px strip's, through Tailwind's spacing unit
          (`--spacing` is 5 px here, 4 px elsewhere), with the px sizes below written at their final value. No transform: a scale
          put every edge at 1.25 px per px, which softened the text and the borders and made the meter's 1 px gaps uneven
          (fixed 2026-12-02). This box is the size container; its width is the window's less the padding, so every breakpoint
          below is in window pixels. The corner paddings are the macOS traffic lights (94) and the Windows caption buttons (150). */}
      <div data-top-bar-content className={cn("@container/topbar relative flex h-full w-full items-center gap-1.5 [--spacing:0.3125rem]", mac ? "pl-[94px] pr-3" : host === "custom" ? "pl-3 pr-[150px]" : "px-3")}>
        {!navRight && <NavBarToggle side="left" />}
        <PagePanelBarToggle side="left" />
        {/* Windows under 1,650 px: the right panel's button stands here, because between the 150 px caption corner and a
            recording's REC there is no room for it on the right (and a press there would arm REC's stop). */}
        {windows && <PagePanelBarToggle side="right" className={navRight ? "hidden @max-[1725px]/topbar:flex" : "hidden @max-[1650px]/topbar:flex"} />}
        {analysis !== null && <AnalysisChip state={analysis} />}
        {scan !== null && <ScanChip state={scan} />}
        <div className="absolute inset-0 flex items-center justify-center @max-[875px]/topbar:static @max-[875px]/topbar:ml-1.5">
          <div className="relative flex items-center">
            {/* The wordmark, left of the meter (the owner, 2026-12-03): the app's name in Geist on the brand's
                cyan-to-violet, with a glint that crosses it now and then (index.css `.cm-wordmark`; still under reduced
                motion). Since 2026-12-04 it has echoes (React Bits EchoText, the owner's ask for something showier):
                they fold into the word when the bar appears and trail out to the left, cyan to violet, as the pointer
                comes near, with no frame drawn while nothing moves. Decoration that drags the window (nothing in it
                takes the pointer). It is set large (the owner, later that day: bold enough to reach the bar's top and
                bottom, so the gradient and the glint read): 50 px in the 40 px bar (`cm-wordmark-big`, index.css), 2 px
                down so its letters sit in the bar's middle. Under 1,750 px, where that width would run into the bar's
                left group, the 16 px wordmark stands in, and under 1,350 px there is none. Each size is its own
                EchoText, since the echoes' reach is in pixels; the hidden one has no box and does nothing. */}
            <div aria-hidden data-top-bar-wordmark className="pointer-events-none absolute inset-y-0 right-full mr-3 flex items-center px-1 @max-[1350px]/topbar:hidden">
              <span data-wordmark-size="large" className="cm-wordmark-big @max-[1750px]/topbar:hidden">
                <EchoText text="CrateMind" pinned still={reduceMotion} mode="both" direction="left" echoes={6} offset={9} lag={0.24} fade={0.7} blur={4}
                  cursorRadius={280} duration={900} clickBurst={false} echoColors={["var(--cm-cyan)", "var(--cm-violet)"]}
                  fontSize="inherit" fontWeight="inherit" className="cm-wordmark-type leading-none" faceClassName="cm-wordmark" style={{ top: 2 }} />
              </span>
              <span data-wordmark-size="small" className="hidden text-base @max-[1750px]/topbar:block">
                <EchoText text="CrateMind" pinned still={reduceMotion} mode="both" direction="left" echoes={6} offset={4.5} lag={0.24} fade={0.7} blur={2}
                  cursorRadius={180} duration={900} clickBurst={false} echoColors={["var(--cm-cyan)", "var(--cm-violet)"]}
                  fontSize="inherit" fontWeight="inherit" className="cm-wordmark-type leading-none" faceClassName="cm-wordmark" />
              </span>
            </div>
            <LoudnessBarButton outside={outside} />
            {/* REC grows to the right, so the meter never moves; the controller status stands after it. */}
            <div className="absolute inset-y-0 left-full ml-3 flex items-center gap-3">
              <TopBarRecord outside={outside} />
              {desktop && <ControllerStatus tiers={CONTROLLER_TIERS[windows ? (navRight ? "windowsNavRight" : "windows") : (navRight ? "navRight" : "plain")]} />}
            </div>
          </div>
        </div>
        {/* Right: the page's right panel button (never dropped; on Windows under 1,650 px it stands with the left buttons), then the background, the theme and the clock, dropping out in
            that order as the window narrows. The clock goes under 1,050 px (1,000 before the panel button): with the button's
            37.5 px beside it, a recording's 285 px REC would reach it in a window under 1,015 px; on Windows, whose 150 px corner
            pushes it inwards, under 1,375 px. Settings and the palette keep the background and the theme. */}
        <div className="ml-auto flex items-center gap-1.5">
          <PagePanelBarToggle side="right" className={windows ? (navRight ? "@max-[1725px]/topbar:hidden" : "@max-[1650px]/topbar:hidden") : undefined} />
          <BackgroundSettingsButton className={navRight ? "@max-[1625px]/topbar:hidden" : "@max-[1550px]/topbar:hidden"} />
          <ThemeToggle tooltipSide="bottom" className={cn(barIcon, navRight ? "@max-[1550px]/topbar:hidden" : "@max-[1475px]/topbar:hidden")} />
          <span className={cn("ml-1 font-mono text-[15px] font-medium tabular-nums text-cm-muted",
            windows ? (navRight ? "@max-[1450px]/topbar:hidden" : "@max-[1375px]/topbar:hidden") : (navRight ? "@max-[1125px]/topbar:hidden" : "@max-[1050px]/topbar:hidden"))}>{clock}</span>
          {navRight && <NavBarToggle side="right" />}
        </div>
      </div>
    </div>
  );
}
