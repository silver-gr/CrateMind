import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { cn } from "../../lib/cn";
import { isDesktopRuntime } from "../../lib/desktopRuntime";
import { ChevronLeft, ChevronRight, type AppIcon } from "../../lib/icons";
import { hasOpenSurface } from "../../lib/keyboardGuard";
import { HISTORY_KEYS, HISTORY_LABELS, historyStep, usePagePlace } from "../../lib/pageHistory";
import { isMacPlatform } from "../../lib/settingsWindow";
import { visualsOpen } from "../../lib/visuals";
import { TipWithKey } from "../ui/KeyboardHint";
import { Tip } from "../ui/tooltip";
import { barIcon } from "./AppearanceControls";
import { BarIcon, useIconPlay } from "./BarIcons";

function HistoryButton({ label, shortcut, keys, icon, nudge, disabled, onStep }: {
  label: string; shortcut: string; keys: string; icon: AppIcon; nudge: -1 | 1; disabled: boolean; onStep: () => void;
}) {
  const glyph = useIconPlay();
  return (
    <Tip side="bottom" text={<TipWithKey shortcut={shortcut}>{label}</TipWithKey>}>
      {/* Disabled it still takes the pointer: a press too many must not reach the title strip, where a double click zooms the window. */}
      <button type="button" aria-label={label} aria-keyshortcuts={keys} disabled={disabled} {...glyph.hover}
        onClick={() => { glyph.play(); onStep(); }}
        className={cn(barIcon, "disabled:scale-100 disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-cm-muted")}>
        <BarIcon ref={glyph.icon} icon={icon} nudge={nudge} />
      </button>
    </Tip>
  );
}

/**
 * Back and forward through the screens, as in a browser (the owner, 2026-12-20). First in the top bar and on every page, so
 * a second press lands on the same button whatever panels the new page has. They end at the app's own first and last entry.
 * Under a 740 px bar (a window near its smallest) they give their room to a recording's «Σίγουρα;»; the keys still work.
 */
export function HistoryButtons() {
  const navigate = useNavigate();
  const { at, last } = usePagePlace();
  const back = at > 0;
  const forward = at < last;
  const mac = isMacPlatform();
  const keys = HISTORY_KEYS(mac);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const step = historyStep(event, mac);
      if (step === 0 || event.defaultPrevented) return;
      const blocked = event.repeat || hasOpenSurface() || visualsOpen() || !(step < 0 ? back : forward);
      // WebView2 steps on Alt+← by itself, also over an editor with unsaved changes: in the desktop app the key is only ours.
      if (!blocked || isDesktopRuntime()) event.preventDefault();
      if (!blocked) void navigate(step);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [navigate, mac, back, forward]);
  return (
    <div role="group" aria-label="Πλοήγηση οθονών" data-history-buttons className="flex shrink-0 items-center @max-[740px]/topbar:hidden">
      <HistoryButton label={HISTORY_LABELS.back} shortcut={keys.back} keys={mac ? "Meta+[" : "Alt+ArrowLeft"} icon={ChevronLeft} nudge={-1}
        disabled={!back} onStep={() => { void navigate(-1); }} />
      <HistoryButton label={HISTORY_LABELS.forward} shortcut={keys.forward} keys={mac ? "Meta+]" : "Alt+ArrowRight"} icon={ChevronRight} nudge={1}
        disabled={!forward} onStep={() => { void navigate(1); }} />
    </div>
  );
}
