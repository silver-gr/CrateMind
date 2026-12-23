/**
 * The title bar of «Μία οθόνη»: a layer over the window's own strip, which goes on dragging and zooming the window wherever no button
 * stands. From the left the app, what it is doing now, the controller, Automix, REC and the master. Every place counts from an edge
 * of the window, so nothing moves when something beside it comes, grows or goes.
 */
import { useEffect, useRef, type ReactNode } from "react";
import { AutomixBarButton } from "../../components/AutomixBarButton";
import { helpMenuEntries, LoudnessPanel } from "../../components/layout/AppearanceControls";
import { analysisChipText, scanChipText, useAnalysisWaiting, useClock, useMarker, useRunningJobChips } from "../../components/layout/TopBar";
import { MasterMeterBar } from "../../components/MasterMeter";
import { TopBarRecord } from "../../components/RecordingControls";
import { APP_VERSION, CHANGELOG_TITLE, openAbout, openReleaseHistory, runtimeLabel } from "../../lib/appInfo";
import { updateAnnouncement, updateChipText, upgrade, useAppUpdate } from "../../lib/appUpdate";
import { openAnalysis } from "../../lib/analysisWindow";
import { MAXIMIZER_BUILT } from "../../lib/audio/maximizer";
import { useCapabilities } from "../../lib/capabilities";
import { cn } from "../../lib/cn";
import { useControllerDevice } from "../../lib/controllers";
import { controllerStatusName } from "../../lib/controllerUi";
import { designSwitchEntry, useDesignSwitch } from "../../lib/design";
import { isDesktopRuntime } from "../../lib/desktopRuntime";
import { HistoryIcon, Info, SettingsIcon, Spiral } from "../../lib/icons";
import { useRunningJob } from "../../lib/jobRun";
import { SEPARATOR, tidy } from "../../lib/menus/entries";
import { useMidiConnected } from "../../lib/mixer";
import { setOne, useOne } from "../../lib/onePrefs";
import { useTwoDeck } from "../../lib/player";
import { usePref } from "../../lib/prefs";
import { useOutsideMaster, useRecording } from "../../lib/recorder";
import { isMacPlatform, openSettings } from "../../lib/settingsWindow";
import { provideShortcutSections } from "../../lib/shortcuts";
import { TOUR_ID, useTourState } from "../../lib/tour";
import { openVisuals, visualsShortcutText } from "../../lib/visuals";
import { closePop, opens } from "../blocks/pop";
import { useWholeWidth, Word, WordMenu } from "../blocks/word";
import { activePane } from "../keys";
import { oneShortcutSections } from "../shortcuts";
import { useDecksMode, useOneLayout } from "../useLayout";
import "./bar.css";

/** The widest a recording gets, «1:02:33» with «Σίγουρα;»: it grows to the left inside its place, so the second press lands on the stop. */
const REC_W = 184;
const AUTOMIX_W = 64;
/** The three caption buttons of Windows and today's clear 12 px. */
const CAPTION_W = 150;

/** The one menu of the app, and the way back to today's design. */
function App({ left }: { left: number }) {
  const design = useDesignSwitch();
  const tour = useTourState()?.tour ?? TOUR_ID;
  const entries = () => {
    const mac = isMacPlatform();
    const runtime = runtimeLabel({ desktop: isDesktopRuntime(), nativeHost: document.documentElement.dataset.nativeHost, userAgent: navigator.userAgent });
    const help = helpMenuEntries(tour, mac, `CrateMind ${APP_VERSION} · ${runtime}`);
    return tidy([
      designSwitchEntry(design, true), SEPARATOR,
      { type: "item", icon: Spiral, label: "Οπτικά σε όλο το παράθυρο", shortcut: visualsShortcutText(mac), onSelect: openVisuals }, SEPARATOR,
      ...help.slice(0, -2),
      { type: "item", icon: HistoryIcon, label: CHANGELOG_TITLE, onSelect: () => openReleaseHistory() },
      { type: "item", icon: Info, label: "Σχετικά με το CrateMind", onSelect: openAbout },
      ...help.slice(-2),
    ]);
  };
  return (
    <WordMenu entries={entries} back={activePane}>
      <Word text="CrateMind" className="pointer-events-auto absolute top-1.5" style={{ left }}><span className="cm-wordmark-type block text-base text-cm-text">CrateMind</span></Word>
    </WordMenu>
  );
}

function Clock() {
  return <span data-one-clock className="absolute top-3 left-3 h-4 w-[74px] font-mono text-xs leading-4 whitespace-nowrap text-cm-muted tabular-nums">{useClock()}</span>;
}

/** One thing the app is doing or asks for; cut where the room ends. */
function Now({ text, title, press }: { text: string; title: string; press(): void }) {
  const words = useRef<HTMLSpanElement>(null);
  useWholeWidth(words, text);
  return (
    <button type="button" title={title} onClick={press}
      className="pointer-events-auto inline-flex h-7 min-w-0 cursor-pointer items-center rounded-sm px-2 text-ui text-cm-muted outline-none hover:bg-(--cm-hover) hover:text-cm-text focus-visible:ring-2 focus-visible:ring-(--cm-focus)">
      <span ref={words} className="min-w-0 truncate tabular-nums">{text}</span>
    </button>
  );
}

/** The running analysis or scan, else what waits for one; and an update, which may stand there for days, beside it. */
function Line() {
  const update = useAppUpdate(), upgradeText = updateChipText(update);
  const { analysis, scan } = useRunningJobChips();
  const waiting = useAnalysisWaiting(useCapabilities().analysis);
  // The store hears a job that a window started before the next question does.
  const running = useRunningJob();
  const job = analysis ? { word: "Ανάλυση", ...analysisChipText(analysis), press: () => openSettings("analysis") }
    : scan && { word: "Σάρωση", ...scanChipText(scan), press: () => openSettings("scan") };
  return (
    <div className="flex min-w-0 flex-1 items-center">
      {job ? <Now text={`${job.word} ${job.value}`} title={job.label} press={job.press} />
        : waiting && !running && <Now text={waiting.replace(/\.$/, "")} title={`Ανάλυση · μόνο νέα. ${waiting}`} press={openAnalysis} />}
      {upgradeText && <Now text={upgradeText.full} title={upgradeText.tip} press={() => { void upgrade(); }} />}
      {/* Always there and empty until something is to be told: a live region that arrives filled is usually not read. */}
      <span role="status" className="sr-only top-0">{updateAnnouncement(update)}</span>
    </div>
  );
}

const HOUR = 3600;
/** Today's button. Its time is as wide as its digits: `data-hours` is one more of them. */
function Rec({ right, outside }: { right: number; outside: boolean }) {
  const state = useRecording();
  const long = "seconds" in state && state.seconds >= HOUR;
  return <div data-one-bar-rec data-hours={long || undefined} className="absolute flex justify-end [--spacing:0.3125rem]" style={{ top: 6, right, width: REC_W }}><TopBarRecord outside={outside} /></div>;
}

/** Which controller there is, and whether the decks keep their buttons beside it; while their size waits for the music to stop, the word
 *  that changes it at once. */
function Controller() {
  const { waits, apply } = useDecksMode(), { controls } = useOne();
  const name = controllerStatusName(useMidiConnected(), useControllerDevice());
  if (waits) {
    const text = waits === "mouse" ? "Δείξε τα χειριστήρια" : "Κρύψε τα χειριστήρια";
    return <Word text={text} title={waits === "mouse" ? "Ο controller αποσυνδέθηκε" : "Ο controller συνδέθηκε"} onClick={apply} className="pointer-events-auto text-cm-amber enabled:hover:text-cm-amber">{text}</Word>;
  }
  if (!isDesktopRuntime()) return null;
  const settings = () => openSettings("controller");
  if (!name) return <Word text="Χωρίς controller" onClick={settings} className="pointer-events-auto">Χωρίς controller</Word>;
  const text = name.short + name.rest, choice = (label: string, value: typeof controls) => ({ type: "radio", label, checked: controls === value, onSelect: () => setOne({ controls: value }) }) as const;
  return (
    <WordMenu back={activePane} entries={() => [
      { type: "label", label: "Decks και mixer στην οθόνη" }, choice("Μόνο ενδείξεις", "auto"), choice("Όλα τα κουμπιά", "always"), SEPARATOR,
      { type: "item", icon: SettingsIcon, label: "Ρυθμίσεις controller", onSelect: settings },
    ]}>
      <Word text={text} className="pointer-events-auto text-cm-text">{text}</Word>
    </WordMenu>
  );
}

const Loudness = () => <div className="cm-dense p-3"><LoudnessPanel onGlossary={closePop} /></div>;

/** The master's level over the mixer; its press opens the loudness settings, and the keys go on meanwhile. */
function Master({ right, width, big, outside }: { right: number; width: number; big: boolean; outside: boolean }) {
  const [maximizer] = usePref("maximizer");
  return (
    <button type="button" aria-label="Master: ένταση ακρόασης" title={outside ? "Το κομμάτι παίζει εκτός master" : undefined}
      {...opens("master", () => ({ w: MAXIMIZER_BUILT ? 780 : 500, label: "Ένταση ακρόασης", back: activePane, Body: Loudness }))}
      className="pointer-events-auto absolute top-1.5 flex h-7 cursor-pointer items-center overflow-hidden rounded-sm pl-3 text-left text-xs leading-4 text-cm-muted outline-none hover:bg-(--cm-hover) hover:text-cm-text focus-visible:ring-2 focus-visible:ring-(--cm-focus)"
      style={{ right, width }}>
      <span className="w-12 shrink-0">Master</span>
      <MasterMeterBar live outside={outside} row={5} segment={4} className={big ? "w-[124px]" : "w-[88px]"} />
      {big && MAXIMIZER_BUILT && maximizer && <span className="ml-2.5 w-7 shrink-0 font-mono font-semibold text-cm-cyan">MAX</span>}
    </button>
  );
}

/** `look`: the word that opens «Φόντο», with the see-through. */
export function OneBar({ look }: { look?: ReactNode }) {
  const g = useOneLayout();
  const host = useMarker();
  const outside = useOutsideMaster(useTwoDeck());
  const mac = host === "overlay" || host === "fullscreen";
  const edge = host === "custom" ? CAPTION_W : 0;
  const masterW = g.big ? 272 : 200;
  const recAt = edge + masterW, automixAt = recAt + REC_W + 6;
  useEffect(() => provideShortcutSections(oneShortcutSections), []);
  return (
    <div data-one-bar data-zone="title" className="pointer-events-none fixed inset-x-0 top-0 z-50 h-(--cm-titlebar-height) select-none">
      {host === "fullscreen" && <Clock />}
      {/* Clear of the Mac's three lights: the word itself begins at 94 px. */}
      <App left={mac ? 86 : 4} />
      <div className="absolute top-1.5 flex h-7 items-center gap-1" style={{ left: g.LC + 8, right: automixAt + AUTOMIX_W + 2 }}>
        <Line />
        {look}
        <Controller />
      </div>
      {/* Today's two buttons, with the spacing they were drawn for; bar.css makes them words. */}
      <div data-one-bar-automix className="absolute flex [--spacing:0.3125rem]" style={{ top: 6, right: automixAt, width: AUTOMIX_W }}><AutomixBarButton /></div>
      <Rec right={recAt} outside={outside} />
      <Master right={edge} width={masterW} big={g.big} outside={outside} />
    </div>
  );
}
