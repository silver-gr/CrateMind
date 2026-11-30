import { useEffect, useState, useSyncExternalStore } from "react";
import { api } from "../../lib/api";
import { followAnalysisJob } from "../../lib/bpmUpdates";
import { cn } from "../../lib/cn";
import { isDesktopRuntime } from "../../lib/desktopRuntime";
import { Grid3x3 } from "../../lib/icons";
import { useMidiConnected } from "../../lib/mixer";
import { useTwoDeck } from "../../lib/player";
import { useOutsideMaster } from "../../lib/recorder";
import type { Job } from "../../lib/types";
import { barChip, TopBarRecord } from "../RecordingControls";
import { StatusMark } from "../ui/StatusMark";
import { ThemeToggle } from "../ui/ThemeToggle";
import { BackgroundSettingsButton, LoudnessBarButton, barIcon } from "./AppearanceControls";
import { isMacPlatform, openSettings } from "../../lib/settingsWindow";
import { hasOpenSurface } from "../../lib/keyboardGuard";
import { RIGHT_PANEL_KEY, isRightPanelShortcut, pagePanelsSnapshot, panelToggleLabel, togglePagePanel, usePagePanels, type PanelSide } from "../../lib/pagePanels";
import { sidebarShortcutText, sidebarToggleLabel, toggleSidebar, useSidebarCollapsed } from "../../lib/sidebarState";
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
export const ANALYSIS_DECK_PAUSE = "Σε παύση όσο παίζει ένα deck";

/** The chip's state: its percent, and whether the analysis is waiting for the decks; null while no analysis runs. */
export type AnalysisState = { percent: number; waiting: boolean };

export function analysisState(job: Pick<Job, "kind" | "status" | "processed" | "total" | "message"> | null): AnalysisState | null {
  const percent = analysisPercent(job);
  return percent === null ? null : { percent, waiting: job?.message === ANALYSIS_DECK_PAUSE };
}

/** The chip's visible text after «Ανάλυση», and its tooltip. */
export function analysisChipText({ percent, waiting }: AnalysisState): { value: string; label: string } {
  return waiting
    ? { value: `${percent}% · παύση`, label: `Η ανάλυση BPM και key περιμένει όσο παίζουν τα decks (${percent}%). Συνεχίζει μόλις σταματήσουν. Άνοιγμα της ανάλυσης στις Ρυθμίσεις` }
    : { value: `${percent}%`, label: `Ανάλυση BPM και key σε εξέλιξη: ${percent}%. Άνοιγμα της ανάλυσης στις Ρυθμίσεις` };
}

/** «23:14»: 24-hour, as the Greek default. */
export const clockText = (date: Date) => `${date.getHours().toString().padStart(2, "0")}:${date.getMinutes().toString().padStart(2, "0")}`;

const POLL_MS = 3000;

/** The running analysis, asked every few seconds while the window is visible. */
function useRunningAnalysis(): AnalysisState | null {
  const [state, setState] = useState<AnalysisState | null>(null);
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = () => {
      timer = setTimeout(poll, POLL_MS);
      if (document.visibilityState !== "visible") return;
      api.scanStatus().then(job => {
        if (!alive) return;
        // Every running scan or analysis, wherever it started, ends in ANALYSIS_FINISHED (the Library's cache follows it).
        if (job) followAnalysisJob(job, api.scanStatus);
        const next = analysisState(job);
        setState(now => (now?.percent === next?.percent && now?.waiting === next?.waiting ? now : next));
      }, () => {});
    };
    poll();
    return () => { alive = false; clearTimeout(timer); };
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

/** Plain text that ignores the pointer, so it drags the window like the empty strip. */
function ControllerStatus() {
  const connected = useMidiConnected();
  return (
    <div className={cn(barChip, "pointer-events-none border-transparent px-1 dark:border-transparent")}>
      <Grid3x3 aria-hidden className={cn("size-3.5", connected ? "text-cm-cyan" : "text-cm-faint")} />
      <span className={cn("whitespace-nowrap @max-[1000px]/topbar:sr-only", connected ? "text-cm-text" : "text-cm-faint")}>
        {connected ? "Mixtrack" : "Κανένα controller"}
      </span>
    </div>
  );
}

/**
 * A 12 px ring with the share done, then the percent; under 1,200 px the ring alone (the tooltip and the name keep the
 * number). Waiting for the decks reads calmer: ring and number muted. The ring took the place of the word «Ανάλυση»
 * and of the 2 px line, so the chip is narrower than it was in both tiers: keep it so (the bar's items are measured).
 * It unmounts with the job, so it never shows an end state.
 */
export function AnalysisChip({ state }: { state: AnalysisState }) {
  const { value, label } = analysisChipText(state);
  return (
    <Tip side="bottom" text={label}>
    <button type="button" aria-label={label} onClick={() => openSettings("analysis")}
      data-waiting={state.waiting || undefined}
      className={cn(barChip, "hover:text-cm-text")}>
      <StatusMark size={12} status="running" progress={state.percent / 100} srText="" className={state.waiting ? "text-cm-muted" : undefined} />
      <span className={cn("whitespace-nowrap font-mono tabular-nums @max-[1200px]/topbar:hidden", state.waiting ? "text-cm-muted" : "text-cm-text")}>{value}</span>
    </button>
    </Tip>
  );
}

/** The app sidebar's button: always there, first after the corner. Pressed while the sidebar shows; the same toggle as Cmd+B. */
function SidebarBarToggle() {
  const collapsed = useSidebarCollapsed();
  return <PanelToggle side="left" title="Πλαϊνή μπάρα" label={sidebarToggleLabel(collapsed)} pressed={!collapsed}
    shortcut={sidebarShortcutText(isMacPlatform())} onToggle={toggleSidebar} className="pointer-events-auto" />;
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
 * The top bar, in every host: a layer drawn over the 32 px title strip, which stays bare, drag-only and hidden from assistive
 * tech. The layer ignores the pointer except on its buttons, so every empty stretch still drags the window and a double-click
 * still zooms it. Left: the sidebar's show/hide button and, on a page with a left panel, that panel's; then controller status and
 * a running analysis. Centre, on the window's centre line: «Ένταση ακρόασης» with
 * the master meter, and REC to its right. Right: the page's right panel button (on a page with one; on Windows under
 * 1,320 px it stands after the left buttons, clear of a recording's REC), the background and theme buttons, then the clock. The
 * three panel buttons never drop out as the window narrows: a hidden panel takes no room, so they are how it comes back. The corners stay clear for the macOS traffic lights (windowed) and
 * the Windows caption buttons; macOS full screen and the web runner have neither, so the bar starts 12 px in. Every item is
 * centred in the 32 px strip (16 px down); on windowed macOS the shell moves the traffic lights down to that line too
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
  const analysis = useRunningAnalysis();
  const clock = useClock();
  return (
    <div data-top-bar className="@container/topbar pointer-events-none fixed inset-x-0 top-0 z-50 h-[var(--cm-titlebar-height)] select-none">
      <div className={cn("relative flex h-full items-center gap-1.5", mac ? "pl-[88px] pr-3" : host === "custom" ? "pl-3 pr-[150px]" : "px-3")}>
        <SidebarBarToggle />
        <PagePanelBarToggle side="left" />
        {/* Windows under 1,320 px: the right panel's button stands here, because between the 150 px caption corner and a
            recording's REC there is no room for it on the right (and a press there would arm REC's stop). */}
        {windows && <PagePanelBarToggle side="right" className="hidden @max-[1320px]/topbar:flex" />}
        {desktop && <ControllerStatus />}
        {analysis !== null && <AnalysisChip state={analysis} />}
        <div className="absolute inset-y-0 left-1/2 flex -translate-x-1/2 items-center @max-[700px]/topbar:static @max-[700px]/topbar:ml-1.5 @max-[700px]/topbar:translate-x-0">
          <div className="relative flex items-center">
            <LoudnessBarButton outside={outside} />
            {/* Grows to the right, so the meter never moves. */}
            <div className="absolute left-full top-1/2 ml-3 -translate-y-1/2"><TopBarRecord outside={outside} /></div>
          </div>
        </div>
        {/* Right: the page's right panel button (never dropped; on Windows under 1,320 px it stands with the left buttons), then the background, the theme and the clock, dropping out in
            that order as the window narrows. The clock goes under 840 px (800 before the panel button): with the button's
            30 px beside it, a recording's 228 px REC would reach it in a window under 812 px; on Windows, whose 150 px corner
            pushes it inwards, under 1,100 px. Settings and the palette keep the background and the theme. */}
        <div className="ml-auto flex items-center gap-1.5">
          <PagePanelBarToggle side="right" className={windows ? "@max-[1320px]/topbar:hidden" : undefined} />
          <BackgroundSettingsButton className="@max-[1240px]/topbar:hidden" />
          <ThemeToggle tooltipSide="bottom" className={cn(barIcon, "@max-[1180px]/topbar:hidden")} />
          <span className={cn("ml-1 font-mono text-xs font-medium tabular-nums text-cm-muted", windows ? "@max-[1100px]/topbar:hidden" : "@max-[840px]/topbar:hidden")}>{clock}</span>
        </div>
      </div>
    </div>
  );
}
