import { useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { openAnalysis } from "../../lib/analysisWindow";
import { openReleaseHistory } from "../../lib/appInfo";
import { useCapabilities } from "../../lib/capabilities";
import { designSwitchEntry, useDesignSwitch } from "../../lib/design";
import { openLogsFolder } from "../../lib/desktopRuntime";
import { openExportFolder } from "../../lib/exportDone";
import { openFirstSteps } from "../../lib/firstSteps";
import { openGlossary } from "../../lib/glossary";
import { scanForNewMusic } from "../../lib/jobRun";
import { deckBarMenu, fileMenu, helpMenu, screensMenu, viewMenu, type DeckBarContext } from "../../lib/menus/appMenus";
import { deckControlReasons, DECK_REASONS } from "../../lib/menus/deckMenu";
import { useDeckMenu } from "../../lib/menus/useDeckMenu";
import type { DeckCommand } from "../../lib/midi";
import { getMixer } from "../../lib/mixer";
import { deckTransportOf, transportOwnerOf } from "../../lib/mix/deckTransport";
import { currentMenuScreens, installNativeMenu, type PageMenus } from "../../lib/nativeMenu";
import { usePagePlace } from "../../lib/pageHistory";
import { togglePagePanel, usePagePanels } from "../../lib/pagePanels";
import { unlockPlaybackAudio } from "../../lib/playbackAudio";
import { ownsPlaybackKeys, usePlayer, useTwoDeck, type DeckId } from "../../lib/player";
import { getPref, setPref } from "../../lib/prefs";
import { PREP_DEFAULT_QUERY } from "../../lib/prepQueue";
import { openPrep } from "../../lib/prepWindow";
import { playsOutsideMaster, startRecording, stopRecording, useRecording } from "../../lib/recorder";
import { openSettings, requestNavigation, toggleSettings } from "../../lib/settingsWindow";
import { openSetVideo } from "../../lib/setVideo";
import { openShortcuts } from "../../lib/shortcutsWindow";
import { getThemeChoice, setThemeChoice } from "../../lib/theme";
import { openWhatsNew } from "../../lib/tour";
import { closeVisuals, openVisuals } from "../../lib/visuals";
import { openVisualsWindowOrNotify } from "../../lib/visualsWindow";
import { CUE_KIND_LABELS, formatCueTime } from "../PlayerCues";

const command = (deck: DeckId, cmd: DeckCommand["cmd"], value = 0) => {
  window.dispatchEvent(new CustomEvent<DeckCommand>("cratemind:deck", { detail: { deck, cmd, value } }));
};

/** Opens an app window from the bar: «Οπτικά» would cover it, so it closes first, as it does for «Ρυθμίσεις» and «Σχετικά». */
const inFront = (open: () => void) => () => { closeVisuals(); open(); };

/** What the Mac menu bar shows and does (lib/nativeMenu.ts). Mounted once in AppShell, on the Mac app only; draws nothing but
 *  the dialogs its deck menus open. Everything is read when a menu opens, so a playing deck never renders this. */
export default function NativeMenu() {
  const navigate = useNavigate();
  const design = useDesignSwitch();
  const one = design.design === "one";
  const place = usePagePlace(one);
  const panels = usePagePanels();
  const recording = useRecording();
  const { analysis } = useCapabilities();
  const twoDeck = useTwoDeck();
  const { slots } = usePlayer();
  const menuA = useDeckMenu("A", slots.A.track);
  const menuB = useDeckMenu("B", slots.B.track);

  function deckMenu(deck: DeckId, opening: boolean) {
    const track = slots[deck].track;
    const { menu } = deck === "A" ? menuA : menuB;
    const other: DeckId = deck === "A" ? "B" : "A";
    if (opening) menu?.onOpenChange?.(true, true);
    const transport = deckTransportOf(deck);
    const owned = transportOwnerOf(deck) !== null;
    const syncOn = getMixer().syncLock === deck;
    const reason = !track ? `το Deck ${deck} είναι άδειο` : owned ? DECK_REASONS.transition : transport?.ready ? null : DECK_REASONS.loading;
    const context: DeckBarContext = {
      reason,
      playing: transport?.playing ?? false,
      keys: !!track && !!transport?.media && ownsPlaybackKeys(transport.media, deck === "A"),
      sync: twoDeck ? {
        on: syncOn,
        // Letting go always works, as the deck's own button does.
        reason: syncOn ? null : reason ?? deckControlReasons(transport, owned).keylock ?? (slots[other].track ? null : `το Deck ${other} είναι άδειο`),
        quantize: getPref("quantize"),
        toggle: () => command(deck, "sync"),
        toggleQuantize: () => setPref("quantize", !getPref("quantize")),
      } : null,
      cues: (transport?.cues ?? []).map(cue => ({
        seconds: cue.position_ms / 1000,
        label: `${formatCueTime(cue.position_ms).split(".")[0]} · ${CUE_KIND_LABELS[cue.kind]}${cue.label ? ` · ${cue.label}` : ""}`,
      })),
      toggle: () => command(deck, "toggle"),
      seek: by => {
        const now = deckTransportOf(deck);
        if (now && transportOwnerOf(deck) === null) now.seekTo(by === null ? 0 : Math.max(0, Math.min(now.duration, now.position() + by)));
      },
      mark: kind => command(deck, "mark", kind),
      jump: seconds => command(deck, "jump", seconds),
      own: menu?.entries(true) ?? [],
    };
    return deckBarMenu(deck, context);
  }

  const build = (opening: boolean): PageMenus => ({
    file: fileMenu({
      recording: recording.status,
      outsideMaster: playsOutsideMaster(twoDeck, deckTransportOf("A")),
      analysis,
      record: () => { void unlockPlaybackAudio(); void startRecording({ twoDeck }); },
      stop: () => void stopRecording(),
      setVideo: inFront(() => openSetVideo()),
      exports: openExportFolder,
      scan: () => void scanForNewMusic(),
      analyse: inFront(openAnalysis),
      prep: inFront(() => openPrep({ kind: "query", q: PREP_DEFAULT_QUERY })),
    }),
    view: viewMenu({
      back: place.at > 0, forward: place.at < place.last, step: by => void navigate(by),
      palette: inFront(() => { window.dispatchEvent(new Event("cm:palette")); }),
      panels, togglePanel: togglePagePanel,
      twoDeck, decksOnTop: getPref("decksOnTop"), decksShown: !getPref("dockCollapsed"), deckRating: getPref("deckRating"),
      set: (what, on) => { if (what === "decksShown") setPref("dockCollapsed", !on); else setPref(what, on); },
      theme: getThemeChoice(), setTheme: setThemeChoice,
      background: () => openSettings("appearance"),
      visuals: openVisuals, visualsWindow: openVisualsWindowOrNotify,
      design: { one, entry: designSwitchEntry(design, false) },
    }),
    screens: screensMenu(currentMenuScreens(), route => { if (route === "settings") toggleSettings(); else requestNavigation(`/${route}`); }),
    "deck-a": deckMenu("A", opening),
    "deck-b": deckMenu("B", opening),
    help: helpMenu({
      firstSteps: openFirstSteps, shortcuts: inFront(openShortcuts), glossary: inFront(() => openGlossary()), whatsNew: inFront(() => openWhatsNew()),
      releases: inFront(() => openReleaseHistory()),
      logs: () => void openLogsFolder().catch(error => toast.error((error as Error).message)),
    }),
  });
  const latest = useRef(build);
  latest.current = build;
  useEffect(() => installNativeMenu(opening => latest.current(opening)), []);

  return <>{menuA.dialogs}{menuB.dialogs}</>;
}
