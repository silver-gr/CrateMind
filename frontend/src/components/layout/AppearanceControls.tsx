import { useRef, useState } from "react";
import { ImageIcon, Spiral, Volume2 } from "../../lib/icons";
import { openVisuals, visualsShortcutText } from "../../lib/visuals";
import { isMacPlatform } from "../../lib/settingsWindow";
import { Button } from "../ui/button";
import { Keys } from "../ui/KeyboardHint";
import { usePlayer } from "../../lib/player";
import { usePref } from "../../lib/prefs";
import { MAXIMIZER_BUILT } from "../../lib/audio/maximizer";
import { cn } from "../../lib/cn";
import { PlaybackOptions } from "../PlaybackOptions";
import { LAMP, MasterMeterBar } from "../MasterMeter";
import { MaximizerControls, MaximizerReductionBar } from "../MaximizerControls";
import { BAR_CHIP_SHORT, barChip } from "../RecordingControls";
import { GlossaryLink } from "../GlossaryLink";
import BackgroundPicker from "../backgrounds/BackgroundPicker";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";
import { Tip } from "../ui/tooltip";

/** What is on, for the button's name and its cyan dot. */
function useProcessing() {
  const [autoGain] = usePref("autoGain");
  const [limiter] = usePref("audioLimiter");
  const [maximizerOn] = usePref("maximizer");
  const maximizer = MAXIMIZER_BUILT && maximizerOn;
  const label = `Ρυθμίσεις έντασης ήχου · Auto Gain ${autoGain ? "ενεργό" : "ανενεργό"} · Audio Limiter ${limiter ? "ενεργό" : "ανενεργό"}${MAXIMIZER_BUILT ? ` · Maximizer ${maximizer ? "ενεργό" : "ανενεργό"}` : ""}`;
  return { any: autoGain || limiter || maximizer, maximizer, label };
}

const activeDot = "absolute rounded-full bg-cm-cyan";

/**
 * «Ένταση ακρόασης»: the master meter with the held peak on top, the switches, and what «LIM» means. Wide and low; the
 * Maximizer's controls (personal builds) are a second column, so it grows sideways, never down.
 */
function LoudnessPanel({ onGlossary }: { onGlossary: () => void }) {
  const { processingStatus } = usePlayer();
  const peak = useRef<HTMLSpanElement>(null);
  const main = (
    <div className="flex min-w-0 flex-col gap-2.5">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold">Ένταση ακρόασης</h2>
        <span className="ml-auto font-mono text-2xs tabular-nums text-cm-muted" ref={peak} />
        <GlossaryLink id="auto-gain" onClick={onGlossary} />
      </div>
      <MasterMeterBar live lamp={false} row={10} segment={6} scale className="w-full" peak={peak} />
      <PlaybackOptions status={processingStatus} wide />
      <p className="text-2xs leading-snug text-cm-muted">
        <b className="font-mono font-bold text-cm-text">LIM</b>: ο limiter ασφαλείας του master, πάντα ενεργός· ξεχωριστός από τον Audio Limiter.
      </p>
    </div>
  );
  if (!MAXIMIZER_BUILT) return main;
  return (
    <div className="grid grid-cols-[16rem_1fr] gap-4">
      <div className="border-r border-cm-line/15 pr-4 dark:border-white/8"><MaximizerControls /></div>
      {main}
    </div>
  );
}

/**
 * The top bar's centre: one button holding the speaker (cyan dot while Auto Gain, the Limiter or the Maximizer is on), the
 * master meter with «LIM», and «MAX» with its reduction while the Maximizer runs (personal builds). Its popover hangs to the
 * left of the button and below the bar, wide and low, so it never covers the playhead at the window's centre.
 */
/** «MAX» while the Maximizer runs: the filled lamp in the app's cyan, its reduction bar on a dark track. */
export const MAX_LAMP = `${LAMP} w-[70px] gap-[5px] bg-cm-cyan`;

export function LoudnessBarButton({ outside }: { outside: boolean }) {
  const { any, maximizer, label } = useProcessing();
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tip side="bottom" text="Ένταση ακρόασης" off={open}>
      <PopoverTrigger asChild>
        <button type="button" aria-label={`Ένταση ακρόασης · ${label}`}
          className={cn(barChip, BAR_CHIP_SHORT, "gap-[10px] bg-cm-contrast/5 px-[7px] hover:bg-cm-contrast/10 aria-expanded:border-cm-cyan/40")}>
          <span className="relative flex size-4 shrink-0 items-center justify-center text-cm-text">
            <Volume2 className="size-3.5" />
            {any && <span aria-hidden className={cn(activeDot, "-right-0.5 -top-0.5 size-1.5")} />}
          </span>
          <MasterMeterBar live outside={outside} row={6} segment={4} className="w-40 @max-[1250px]/topbar:w-24" />
          {maximizer && (
            <span className={MAX_LAMP}>
              MAX<MaximizerReductionBar className="w-6 bg-black/30!" />
            </span>
          )}
        </button>
      </PopoverTrigger>
      </Tip>
      {/* Centred under the meter's button (the owner, 2026-12-04; it hung to the button's left before, clear of the
          lanes' playhead): it may cover the lanes while open. */}
      <PopoverContent side="bottom" align="center" sideOffset={2} collisionPadding={8}
        className={cn("max-w-[calc(100vw-1rem)] p-3", MAXIMIZER_BUILT ? "w-[780px]" : "w-[500px]")}>
        <LoudnessPanel onGlossary={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}

/**
 * The top bar's icon buttons (theme, background): as tall as its chips, a lit square while their popover is open. The open
 * look reads `aria-expanded`: inside `Tip` the tooltip's `data-state` replaces the popover's on the button.
 */
export const barIcon = "pointer-events-auto flex size-[28px] shrink-0 items-center justify-center rounded-md text-cm-muted transition hover:bg-cm-contrast/10 hover:text-cm-text motion-safe:active:scale-[0.94] focus-visible:outline-2 focus-visible:outline-cm-cyan aria-expanded:bg-cm-cyan/12 aria-expanded:text-cm-cyan [&_svg]:size-[18px]";

/** «Επιλογή φόντου» in the top bar, right of the centre: the popover hangs under the bar from the button's right edge. */
export function BackgroundSettingsButton({ className }: { className?: string }) {
  // Controlled, so «Οπτικά» can close it: an open popover is an open surface, which would hold back the mode's Escape.
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tip side="bottom" text="Επιλογή φόντου" off={open}>
        <PopoverTrigger asChild>
          <button type="button" aria-label="Επιλογή φόντου" className={cn(barIcon, className)}>
            <ImageIcon aria-hidden />
          </button>
        </PopoverTrigger>
      </Tip>
      <PopoverContent side="bottom" align="end" sideOffset={2} collisionPadding={8} className="w-72 max-w-[calc(100vw-1rem)]">
        <BackgroundPicker />
        <p className="mt-2 text-2xs text-cm-muted">Προσαρμόζεται στο θέμα της εφαρμογής. Η μειωμένη κίνηση κρατά το φόντο στατικό.</p>
        <Button type="button" variant="outline" size="sm" className="mt-3 w-full justify-start" data-visuals-open
          onClick={() => { setOpen(false); openVisuals(); }}>
          <Spiral aria-hidden />
          Οπτικά
          <Keys combo={visualsShortcutText(isMacPlatform())} className="ml-auto" />
        </Button>
        <p className="mt-1.5 text-2xs text-cm-muted">Μία εικόνα σε όλο το παράθυρο που ακολουθεί τη μουσική, για προβολέα ή stream.</p>
      </PopoverContent>
    </Popover>
  );
}
