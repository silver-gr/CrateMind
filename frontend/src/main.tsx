import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./app/App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { PlayerProvider } from "./lib/player";
import { toast } from "sonner";
import { isDesktopRuntime, interceptExternalLinks } from "./lib/desktopRuntime";
import { loadPreferences, preferenceStorage } from "./lib/preferenceStorage";
import { applyTheme, followSystemTheme, getTheme } from "./lib/theme";
import { restoreColorPalette } from "./lib/colorPalette";
import { enableMixCapture } from "./lib/mixCapture";
import { getPref, moveOldDefaultBackground, subscribePrefs } from "./lib/prefs";
import { dropGapBeatsFrom, setDropGapBeats } from "./lib/trackStructure";
import { followLearnedDrops } from "./lib/learnedDrops";
import { initTour } from "./lib/tour";
import { installMidiBridge } from "./lib/midi";
import { createFlx4Decoder } from "./lib/midiFlx4";
import { installDeckEventLog } from "./lib/deckEventLog";
import { setCrossfaderCurve, setStartPitchRange } from "./lib/mixer";
import { setPurePlay } from "./lib/audio/stretchDeck";
import { installScrollFades } from "./lib/scrollFades";
import { installScrollGlow } from "./lib/scrollGlow";
import { installDialogActivation } from "./lib/dialogFocus";
import "./lib/pwa"; // SW registration + early beforeinstallprompt capture
// Local fonts (bundled, no network): IBM Plex Sans for the interface, Literata for titles, JetBrains Mono for search
// tokens and deck readouts (the variable build, so 600 is a real weight), Geist for the Latin wordmark only (no Greek).
import "@fontsource-variable/ibm-plex-sans";
import "@fontsource-variable/literata/opsz.css";
import "@fontsource-variable/jetbrains-mono";
import "@fontsource-variable/geist";
import "./index.css";

function PreferenceWriteNotice() {
  const error = React.useSyncExternalStore(preferenceStorage.subscribe, preferenceStorage.getError);
  return error ? <div role="alert" className="fixed bottom-4 left-4 z-[100] max-w-sm rounded-lg border border-cm-amber bg-cm-panel p-3 text-sm text-cm-text">
    <p>{error}</p><button type="button" className="mt-2 underline" onClick={() => {
      void preferenceStorage.flush().catch(() => {});
    }}>Νέα προσπάθεια αποθήκευσης</button>
  </div> : null;
}

const visualsWindow = new URLSearchParams(location.search).has("visuals-window");
if (!visualsWindow) {
installMidiBridge(createFlx4Decoder()); // the Mixtrack Platinum FX, and the DDJ-FLX4 on its own event
installDeckEventLog();
installScrollFades();
installScrollGlow();
installDialogActivation(document);
}

async function bootstrap() {
  try {
    await loadPreferences();
    restoreColorPalette();
    if (visualsWindow) {
      applyTheme(getTheme());
      followSystemTheme();
      markVisualsWindowMotion();
      (await import("./visualsWindow/boot")).mount(document.getElementById("root")!);
      return;
    }
    moveOldDefaultBackground(preferenceStorage); // before the preferences are first read
    initTour(); // «Τι νέο»: an updated install is offered the next tour once the last one's card was answered; a fresh one stores nothing before the profile question
    applyTheme(getTheme());
    followSystemTheme();
    // In-app «Μειωμένη κίνηση» before the first render, so CSS and layout effects already see it (AppShell keeps it in sync).
    document.documentElement.toggleAttribute("data-reduce-motion", getPref("reduceMotion"));
    setCrossfaderCurve(getPref("crossfaderCurve")); // «Crossfader»
    setStartPitchRange(getPref("pitchRange")); // «Εύρος pitch fader»: the decks start with the chosen span
    setPurePlay(getPref("purePlay")); // «Καθαρή αναπαραγωγή στο 0%»: before any deck engine exists
    // «Drop μετά από παύση μπάσου»: read when a track's names are computed; a change (Settings, a reset) applies from then on.
    setDropGapBeats(dropGapBeatsFrom(getPref("dropGapBars")));
    enableMixCapture(getPref("mixDebrief"));
    subscribePrefs(prefs => {
      setDropGapBeats(dropGapBeatsFrom(prefs.dropGapBars));
      enableMixCapture(prefs.mixDebrief);
    });
    followLearnedDrops();
    if (isDesktopRuntime()) {
      interceptExternalLinks(message => toast.error(message));
      window.addEventListener("pagehide", () => { void preferenceStorage.flush().catch(() => {}); });
    }
    ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {/* Last resort: an error outside a page (the shell, the dock) shows a message with «Επαναφόρτωση», never an empty window. */}
    <ErrorBoundary scope="root">
    <BrowserRouter>
      <PlayerProvider>
        <App />
        <PreferenceWriteNotice />
      </PlayerProvider>
    </BrowserRouter>
    </ErrorBoundary>
  </React.StrictMode>
    );
  } catch (error) {
    const root = document.getElementById("root")!;
    const message = document.createElement("p");
    message.textContent = `Δεν ήταν δυνατή η εκκίνηση. ${(error as Error).message}`;
    message.setAttribute("role", "alert");
    const retry = document.createElement("button");
    retry.textContent = "Νέα προσπάθεια";
    retry.onclick = () => { root.replaceChildren(); void bootstrap(); };
    root.replaceChildren(message, retry);
  }
}

function markVisualsWindowMotion() {
  document.documentElement.toggleAttribute("data-reduce-motion", getPref("reduceMotion"));
}

void bootstrap();
