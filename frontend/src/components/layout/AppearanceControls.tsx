import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api } from "../../lib/api";
import {
  AppWindow, BookOpen, ChevronDown, ChevronLeft, ChevronRight, HelpCircle, Keyboard, Lightbulb, ListTree, Palette, Repeat, Search, SettingsIcon, Signpost, Spiral, Volume2,
} from "../../lib/icons";
import { APP_VERSION, runtimeLabel } from "../../lib/appInfo";
import { isDesktopRuntime } from "../../lib/desktopRuntime";
import { openFirstSteps, openTransitionsGuide, TRANSITIONS_GUIDE_TITLE } from "../../lib/firstSteps";
import { openGlossary } from "../../lib/glossary";
import { SEPARATOR, type MenuEntry } from "../../lib/menus/entries";
import { openShortcuts } from "../../lib/shortcutsWindow";
import { openWhatsNew, TOUR_ID, useTourState, whatsNewTitle } from "../../lib/tour";
import { openVisuals, VISUALS_WINDOW_LABEL, visualsShortcutText } from "../../lib/visuals";
import { openVisualsWindowOrNotify } from "../../lib/visualsWindow";
import { isMacPlatform, openSettings } from "../../lib/settingsWindow";
import { useWindowOpen } from "../../lib/openWindows";
import { ThemeSwitch } from "../ThemeSwitch";
import { Button } from "../ui/button";
import { TipWithKey } from "../ui/KeyboardHint";
import { BarIcon, useIconPlay } from "./BarIcons";
import { usePlayer } from "../../lib/player";
import { usePref } from "../../lib/prefs";
import {
  eligibleFavourites, onMilkdropFolder, pickMilkdrop, readMilkdropFavourites, stepMilkdropTarget,
  useMilkdropFavourites, useMilkdropListed, useMilkdropTarget, type MilkdropOverview,
} from "../../lib/projectm";
import { MAXIMIZER_BUILT } from "../../lib/audio/maximizer";
import { cn } from "../../lib/cn";
import { PlaybackOptions } from "../PlaybackOptions";
import { LAMP, LIM_NOTE, METER_NOTE, MasterMeterBar } from "../MasterMeter";
import { MaximizerControls, MaximizerReductionBar } from "../MaximizerControls";
import { barChip } from "../RecordingControls";
import { GlossaryLink } from "../GlossaryLink";
import BackgroundPicker from "../backgrounds/BackgroundPicker";
import { DropdownMenu, DropdownMenuContent, DropdownMenuEntries, DropdownMenuTrigger } from "../ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";
import { Tip } from "../ui/tooltip";
import {
  ICON_BUTTON, MilkdropFavouritesOnlyButton, MilkdropPresetList, MilkdropPresetOrderButton, MilkdropPresetPlaybackButtons,
} from "../visuals/MilkdropPresetList";

/** What is on, for the button's name, its tooltip and its cyan dot. */
function useProcessing() {
  const [autoGain] = usePref("autoGain");
  const [limiter] = usePref("audioLimiter");
  const [maximizerOn] = usePref("maximizer");
  const maximizer = MAXIMIZER_BUILT && maximizerOn;
  const label = `Ρυθμίσεις έντασης · Auto Gain ${autoGain ? "ενεργό" : "ανενεργό"} · Audio Limiter ${limiter ? "ενεργό" : "ανενεργό"}${MAXIMIZER_BUILT ? ` · Maximizer ${maximizer ? "ενεργό" : "ανενεργό"}` : ""}`;
  return { any: autoGain || limiter || maximizer, maximizer, label, tip: loudnessTip({ autoGain, limiter, maximizer }) };
}

/** The button's tooltip, one short line: what a click opens, and which of its switches are on. */
export function loudnessTip(on: { autoGain: boolean; limiter: boolean; maximizer: boolean }): string {
  const names = [on.autoGain && "Auto Gain", on.limiter && "Audio Limiter", on.maximizer && "Maximizer"].filter(Boolean);
  return `Ρυθμίσεις έντασης · ${names.length ? `ενεργά: ${names.join(", ")}` : "όλα ανενεργά"}`;
}

const activeDot = "absolute rounded-full bg-cm-cyan";

/**
 * «Ένταση ακρόασης»: the master meter with the held peak on top, the switches, and what «LIM» means. Wide and low; the
 * Maximizer's controls (personal builds) are a second column, so it grows sideways, never down.
 */
export function LoudnessPanel({ onGlossary }: { onGlossary: () => void }) {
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
      <p data-meter-note className="text-2xs leading-snug text-cm-muted">{METER_NOTE}</p>
      <PlaybackOptions status={processingStatus} wide />
      <p data-lim-note className="text-2xs leading-snug text-cm-muted">
        <b className="font-mono font-bold text-cm-text">LIM</b>: {LIM_NOTE}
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
 * master meter with «LIM», and «MAX» with its reduction while the Maximizer runs. It opens the «Ένταση ακρόασης» panel, and
 * says so (the owner, 2026-12-11: "have it show that it can be clicked and a popup will open"): a chevron after the
 * speaker, the sign of a button that opens a list or a panel, which turns over while the panel is open; the pointer's hand;
 * speaker, chevron and outline in cyan under the pointer and while open. Its tooltip names what a click opens and what is
 * on, in one line; what the meter and «LIM» mean is written in the panel. The chevron's 12 px came off the meter (188 px,
 * 200 before), so the chip is as wide as the one the bar's tiers were measured with.
 */
/** «MAX» while the Maximizer runs: the filled lamp in the app's cyan, its reduction bar on a dark track. */
// An outline (the owner, 2026-12-12: the filled lamp read too strong beside the meter); «LIM» stays filled while it works.
export const MAX_LAMP = `${LAMP} w-[70px] gap-[5px] border border-cm-cyan/70 text-cm-cyan light:text-cm-cyan`;

export function LoudnessBarButton({ outside }: { outside: boolean }) {
  const { any, maximizer, label, tip } = useProcessing();
  const [open, setOpen] = useState(false);
  const glyph = useIconPlay();
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tip side="bottom" text={tip} off={open}>
      <PopoverTrigger asChild>
        <button type="button" aria-label={`Ένταση ακρόασης · ${label}`} data-loudness-button onClick={glyph.play} {...glyph.hover}
          className={cn(barChip, "group/vol cursor-pointer gap-[10px] bg-cm-contrast/5 px-[7px] hover:border-cm-cyan/50 hover:bg-cm-contrast/10 dark:hover:border-cm-cyan/50 aria-expanded:border-cm-cyan/60 aria-expanded:bg-cm-cyan/10 dark:aria-expanded:border-cm-cyan/60")}>
          <span className="flex shrink-0 items-center gap-[2px] text-cm-text transition-colors group-hover/vol:text-cm-cyan group-aria-expanded/vol:text-cm-cyan">
            <span className="relative flex size-4 items-center justify-center">
              <BarIcon ref={glyph.icon} icon={Volume2} className="size-4" />
              {any && <span aria-hidden className={cn(activeDot, "-right-0.5 -top-0.5 size-1.5")} />}
            </span>
            <ChevronDown aria-hidden className="size-[10px] transition-transform duration-200 group-aria-expanded/vol:rotate-180 motion-reduce:transition-none" />
          </span>
          <MasterMeterBar live outside={outside} row={6} segment={4} className="w-[188px] @max-[1250px]/topbar:w-[108px]" />
          {maximizer && (
            <span className={MAX_LAMP}>
              MAX<MaximizerReductionBar className="w-6" />
            </span>
          )}
        </button>
      </PopoverTrigger>
      </Tip>
      {/* Centred under the meter's button (the owner, 2026-12-04; it hung to the button's left before, clear of the
          lanes' playhead): it may cover the lanes while open. */}
      <PopoverContent side="bottom" align="center" sideOffset={2} collisionPadding={8}
        className={cn("cm-dense max-w-[calc(100vw-1rem)] p-3", MAXIMIZER_BUILT ? "w-[780px]" : "w-[500px]")}>
        <LoudnessPanel onGlossary={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}

/**
 * The top bar's icon buttons (search, help, background): as tall as its chips, a lit square while their popover is open. The open
 * look reads `aria-expanded`: inside `Tip` the tooltip's `data-state` replaces the popover's on the button.
 */
export const barIcon = "pointer-events-auto flex size-[28px] shrink-0 items-center justify-center rounded-md text-cm-muted transition hover:bg-cm-contrast/10 hover:text-cm-text motion-safe:active:scale-[0.94] focus-visible:outline-2 focus-visible:outline-cm-cyan aria-expanded:bg-cm-cyan/12 aria-expanded:text-cm-cyan [&_svg]:size-[18px]";

let backgroundPage: "background" | "presets" = "background";

export function BackgroundMilkdropControls() {
  const target = useMilkdropTarget();
  const listed = useMilkdropListed();
  const favourites = useMilkdropFavourites();
  const [overview, setOverview] = useState<Partial<Pick<MilkdropOverview, "favourites" | "eligible_favourite_count">>>({});
  const overviewMatches = overview.favourites !== undefined && overview.favourites.length === favourites.size
    && overview.favourites.every(name => favourites.has(name));

  useEffect(() => {
    // The local renderer already has the list. The overview covers remote and inactive playback.
    if (listed !== null) return;
    let active = true;
    const offFolder = onMilkdropFolder(() => {
      active = false;
      setOverview({});
    });
    if (!overviewMatches) {
      void readMilkdropFavourites(async () => {
        const { favourites, eligible_favourite_count } = await api.milkdrop();
        if (!active) throw new DOMException("", "AbortError");
        setOverview({ favourites, eligible_favourite_count });
        return favourites;
      });
    }
    return () => {
      active = false;
      offFolder();
    };
  }, [listed, favourites, overview, overviewMatches]);

  const eligible = useMemo(() => listed !== null
    ? favourites.size > 0 && eligibleFavourites(listed, favourites).length > 0
    : overviewMatches && (overview.eligible_favourite_count ?? 0) > 0,
  [listed, favourites, overview, overviewMatches]);

  return (
    <div data-background-milkdrop-controls role="group" aria-label="Χειριστήρια MilkDrop" className="mt-1.5 flex flex-wrap items-center gap-1.5">
      <MilkdropPresetOrderButton />
      <MilkdropPresetPlaybackButtons canStep={target.kind !== "none"} onStep={stepMilkdropTarget} />
      <MilkdropFavouritesOnlyButton eligible={eligible} />
    </div>
  );
}

function BackgroundPresets({ onBack, onSettings }: { onBack(): void; onSettings(): void }) {
  const target = useMilkdropTarget();
  const [starting, setStarting] = usePref("visualsMilkdropPreset");
  const where = {
    window: "Στο ξεχωριστό παράθυρο",
    here: "Στο φόντο",
    none: "Το MilkDrop δεν παίζει τώρα. Το preset που διαλέγεις θα ξεκινήσει πρώτο.",
  }[target.kind];
  return (
    <MilkdropPresetList current={target.preset} starting={target.kind === "none" ? starting : undefined}
      onPick={name => { if (pickMilkdrop(name) === "none") setStarting(name); }}
      onSettings={onSettings}
      popup={{ where, canStep: target.kind !== "none", onStep: stepMilkdropTarget }}
      backButton={<button type="button" className={ICON_BUTTON} aria-label="Πίσω στην επιλογή φόντου"
        data-background-back onClick={onBack}><ChevronLeft aria-hidden /></button>} />
  );
}

/** «Επιλογή φόντου» in the top bar, right of the centre: the popover hangs under the bar from the button's right edge. */
export function BackgroundSettingsButton({ className }: { className?: string }) {
  // Controlled, so «Οπτικά» can close it: an open popover is an open surface, which would hold back the mode's Escape.
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(() => backgroundPage);
  const content = useRef<HTMLDivElement>(null);
  const nextFocus = useRef<string | null>(null);
  const glyph = useIconPlay();
  function changePage(next: typeof backgroundPage) {
    backgroundPage = next;
    nextFocus.current = next === "presets" ? "[data-background-back]" : "[data-background-presets]";
    setPage(next);
  }
  useLayoutEffect(() => {
    if (!nextFocus.current) return;
    content.current?.querySelector<HTMLButtonElement>(nextFocus.current)?.focus({ preventScroll: page === "presets" });
    nextFocus.current = null;
  }, [page]);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tip side="bottom" text="Επιλογή φόντου" off={open}>
        <PopoverTrigger asChild>
          {/* A palette (the owner, 2026-12-11: "a different icon for the background change button"; a photo before). */}
          <button type="button" aria-label="Επιλογή φόντου" onClick={glyph.play} {...glyph.hover} className={cn(barIcon, className)}>
            <BarIcon ref={glyph.icon} icon={Palette} />
          </button>
        </PopoverTrigger>
      </Tip>
      <PopoverContent ref={content} side="bottom" align="end" sideOffset={2} collisionPadding={8}
        className={cn("cm-dense max-w-[calc(100vw-1rem)]", page === "presets"
          ? "flex max-h-[min(560px,calc(100vh-140px))] w-[440px] flex-col overflow-y-auto"
          : "cm-no-scrollbar max-h-(--radix-popover-content-available-height) w-72 overflow-y-auto overscroll-contain")}>
        {page === "presets" ? (open && <BackgroundPresets onBack={() => changePage("background")}
          onSettings={() => { setOpen(false); openSettings("milkdrop"); }} />) : (
          <>
            <BackgroundPicker />
            <p className="mt-2 text-2xs text-cm-muted">Προσαρμόζεται στο θέμα της εφαρμογής. Η μειωμένη κίνηση κρατά το φόντο στατικό.</p>
            <Button type="button" variant="outline" size="sm" className="mt-3 w-full justify-start" data-visuals-open
              onClick={() => { setOpen(false); openVisuals(); }}>
              <Spiral aria-hidden />
              <TipWithKey shortcut={visualsShortcutText(isMacPlatform())}>Οπτικά</TipWithKey>
            </Button>
            <Button type="button" variant="outline" size="sm" className="mt-1.5 w-full justify-start"
              onClick={() => { setOpen(false); openVisualsWindowOrNotify(); }}>
              <AppWindow aria-hidden />
              {VISUALS_WINDOW_LABEL}
            </Button>
            <p className="mt-1.5 text-2xs text-cm-muted">Μία εικόνα σε όλο το παράθυρο που ακολουθεί τη μουσική, για προβολέα ή stream.</p>
            <Button type="button" variant="outline" size="sm" className="mt-1.5 w-full justify-start" data-background-presets
              onClick={() => changePage("presets")}>
              <ListTree aria-hidden />
              Presets MilkDrop
              <ChevronRight aria-hidden className="ml-auto" />
            </Button>
            {open && <BackgroundMilkdropControls />}
            {/* The theme, as the popup's last row under a hairline that keeps the popup's own margins (the owner, 2026-12-12). */}
            <div data-popup-theme className="mt-3 flex items-center justify-between border-t border-cm-border pt-2 pl-1">
              <span className="text-ui text-cm-muted">Θέμα</span>
              <ThemeSwitch />
            </div>
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** «Αναζήτηση» in the top bar: the command palette (the nav bar's «Αναζήτηση», ⌘K), lit while it is open. */
export function SearchBarButton({ className }: { className?: string }) {
  const open = useWindowOpen("palette");
  const glyph = useIconPlay();
  return (
    <Tip side="bottom" text={<TipWithKey shortcut={isMacPlatform() ? "⌘K" : "Ctrl+K"}>Αναζήτηση</TipWithKey>} off={open}>
      <button type="button" aria-label="Αναζήτηση" aria-haspopup="dialog" aria-expanded={open} data-top-bar-search {...glyph.hover}
        onClick={() => { glyph.play(); window.dispatchEvent(new Event("cm:palette")); }} className={cn(barIcon, className)}>
        <BarIcon ref={glyph.icon} icon={Search} />
      </button>
    </Tip>
  );
}

/** What «Βοήθεια και Ρυθμίσεις» lists, in order; `tour` is the version «Τι νέο» opens on. */
export function helpMenuEntries(tour: string, mac: boolean, about: string): MenuEntry[] {
  return [
    { type: "item", icon: SettingsIcon, label: "Ρυθμίσεις", shortcut: mac ? "⌘," : "Ctrl+,", onSelect: () => openSettings() },
    SEPARATOR,
    { type: "item", icon: Keyboard, label: "Συντομεύσεις πληκτρολογίου", shortcut: "?", onSelect: openShortcuts },
    { type: "item", icon: Lightbulb, label: whatsNewTitle(tour), onSelect: () => openWhatsNew(tour) },
    { type: "item", icon: Signpost, label: "Πρώτα βήματα", onSelect: openFirstSteps },
    { type: "item", icon: Repeat, label: TRANSITIONS_GUIDE_TITLE, onSelect: openTransitionsGuide },
    { type: "item", icon: BookOpen, label: "Λεξικό όρων", onSelect: () => openGlossary() },
    SEPARATOR,
    { type: "label", label: about },
  ];
}

/**
 * «Βοήθεια και Ρυθμίσεις» in the top bar (the owner, 2026-12-18): one menu in the place of the theme button, holding the
 * settings button's entry too. The last line says which version this is and where it runs.
 */
export function HelpBarButton({ className }: { className?: string }) {
  const [open, setOpen] = useState(false);
  const glyph = useIconPlay();
  const tour = useTourState()?.tour ?? TOUR_ID;
  const runtime = runtimeLabel({ desktop: isDesktopRuntime(), nativeHost: document.documentElement.dataset.nativeHost, userAgent: navigator.userAgent });
  return (
    <DropdownMenu open={open} onOpenChange={next => { setOpen(next); if (next) glyph.play(); }}>
      <Tip side="bottom" text="Βοήθεια και Ρυθμίσεις" off={open}>
        <DropdownMenuTrigger asChild>
          <button type="button" aria-label="Βοήθεια και Ρυθμίσεις" data-top-bar-help {...glyph.hover} className={cn(barIcon, className)}>
            <BarIcon ref={glyph.icon} icon={HelpCircle} />
          </button>
        </DropdownMenuTrigger>
      </Tip>
      <DropdownMenuContent side="bottom" align="end" sideOffset={2} className="cm-dense">
        <DropdownMenuEntries entries={helpMenuEntries(tour, isMacPlatform(), `CrateMind ${APP_VERSION} · ${runtime}`)} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
