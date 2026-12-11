// What «Οπτικά» draws (VisualsMode.tsx holds its state): the scene, a new track's line, and the controls that show while
// the pointer moves. No effects and no state of its own (but the time list's open one), so it renders under bun test.
import { useState, type ReactNode, type RefObject } from "react";
import { Button } from "../ui/button";
import { ChoiceSwitch } from "../ui/ChoiceSwitch";
import { Kbd, Keys } from "../ui/KeyboardHint";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import { cn } from "../../lib/cn";
import { AppWindow, Heart, HeartFilled, ListNumbers, Maximize2, Minimize2, Repeat, SettingsIcon, Shuffle, SkipBack, SkipForward, Star, X } from "../../lib/icons";
import { MILKDROP_NOTE_TEXT, secondsChoices, secondsLabel, type MilkdropOrder, type MilkdropStep, type MilkdropView } from "../../lib/projectm";
import { MILKDROP_ORDER_LABEL, TRACK_NAME_MODES, VISUALS_SCENES, VISUALS_WINDOW_LABEL, type VisualsScene, type VisualsTrackName, type VisualsTrackNameMode } from "../../lib/visuals";
import { VisualsShortcuts, VISUALS_CAP, type VisualsShortcutsProps } from "./VisualsShortcuts";

export type VisualsFlash = { text: string; icon?: "star" | "star-filled"; id: number };

export interface VisualsLayerProps {
  rootRef?: RefObject<HTMLDivElement | null>;
  scene: VisualsScene;
  /** The controls and the pointer show. */
  awake: boolean;
  reduce: boolean;
  name: VisualsTrackName | null;
  trackNameMode: VisualsTrackNameMode;
  /** Whether the layer fills the screen; null where the host has no full screen for an element. */
  fullscreen: boolean | null;
  onWake?: () => void;
  onScene: (scene: VisualsScene) => void;
  onTrackNameMode: (mode: VisualsTrackNameMode) => void;
  onFullscreen: () => void;
  onExit: () => void;
  host?: "layer" | "window";
  onMoveOut?: () => void;
  controlNotice?: string | null;
  status?: string;
  /** The MilkDrop scene's preset and state with its switches; null on the other scenes. */
  milkdrop?: MilkdropPanel | null;
  onMilkdropStep?: (dir: 1 | -1, how?: MilkdropStep) => void;
  onMilkdropAuto?: (on: boolean) => void;
  onMilkdropSeconds?: (seconds: number) => void;
  onMilkdropFavourite?: (on: boolean) => void;
  onMilkdropFavouritesOnly?: (on: boolean) => void;
  onMilkdropSettings?: () => void;
  onMilkdropOrder?: () => void;
  onMilkdropName?: (on: boolean) => void;
  onShortcuts: () => void;
  shortcuts?: Pick<VisualsShortcutsProps, "mac" | "closing" | "onClose"> | null;
  flash?: VisualsFlash | null;
  /** The scene's renderer. */
  children?: ReactNode;
}

/** What the MilkDrop panel shows. */
export interface MilkdropPanel extends MilkdropView {
  auto: boolean;
  /** «Χρόνος ανά preset». */
  seconds: number;
  favouritesOnly: boolean;
  order: MilkdropOrder;
  showName: boolean;
  /** The shown preset is a favourite. */
  favourite: boolean;
  /** Favourites that are in the folder. */
  eligibleFavourites: number;
  /** Presets in the folder; null until it was read. */
  available: number | null;
  /** The last star press could not be saved. */
  favouriteFailed: boolean;
}

const NAME_SHADOW = "[text-shadow:0_2px_18px_rgb(0_0_0/0.7)]";
const presetLabel = (name: string) => name.replace(/\.milk$/i, "");

/** What the mode draws, with no state of its own (render-tested). */
export function VisualsLayer({ rootRef, scene, awake, reduce, name, trackNameMode, fullscreen, onWake, onScene, onTrackNameMode, onFullscreen, onExit,
  host = "layer", onMoveOut, controlNotice, status,
  milkdrop = null, onMilkdropStep, onMilkdropAuto, onMilkdropSeconds, onMilkdropFavourite, onMilkdropFavouritesOnly, onMilkdropSettings,
  onMilkdropOrder, onMilkdropName, onShortcuts, shortcuts, flash, children }: VisualsLayerProps) {
  return (
    <div ref={rootRef} role="region" aria-label="Οπτικά" tabIndex={-1} data-visuals={scene} data-awake={awake ? "" : undefined}
      onPointerMove={onWake} onPointerDown={onWake} onFocusCapture={onWake}
      /* A key reaches the controls and stops here: the page's own shortcuts under the mode never hear it. */
      onKeyDown={event => event.stopPropagation()}
      /* Above the app's z-50 surfaces: a popover the controller opens (Shift + BEATS peeks a deck's FX list) is portalled
         after the layer and would paint over the picture at the same z-index. */
      className={cn("fixed inset-0 z-[60] overflow-hidden bg-black text-white outline-none", !awake && "cursor-none")}>
      {/* isolate: MilkDrop stacks its two canvases by z-index, which must stay inside the picture: without it they covered the
          controls and took every click (seen in WebKit, 2026-12-10). */}
      <div aria-hidden className="absolute inset-0 isolate"
        onContextMenu={event => {
          event.preventDefault();
          if (scene === "milkdrop") onMilkdropStep?.(1);
        }}
        onDoubleClick={fullscreen !== null ? onFullscreen : undefined}>
        {children}
      </div>

      {/* One live region that stays, so a screen reader hears each new name; the picture's line is its own, hidden copy. */}
      <span role="status" className="sr-only">{name?.text ?? ""}</span>
      {name && (
        <div key={name.id} data-visuals-track
          className={cn("pointer-events-none absolute top-10 left-10 flex max-w-[70%] items-center gap-3", name.fades && "cm-visuals-name")}>
          <p aria-hidden className={cn("min-w-0 truncate text-3xl font-semibold tracking-tight text-white", NAME_SHADOW)}>{name.text}</p>
          {awake && <HideButton label="Απόκρυψη ονόματος track" onClick={() => onTrackNameMode("off")} />}
        </div>
      )}
      {/* The preset's name, on the corner notes' dark pill; T brings it back after its X. */}
      {milkdrop?.showName && milkdrop.preset && (
        <div data-visuals-preset-name className={cn(CORNER, "pointer-events-none absolute top-6 right-6 flex max-w-[70%] items-center gap-2")}>
          <span className="min-w-0 truncate">{presetLabel(milkdrop.preset)}</span>
          {awake && <HideButton label="Απόκρυψη ονόματος preset" onClick={() => onMilkdropName?.(false)} />}
        </div>
      )}

      {/* MilkDrop's failure, read out once: outside the picture's hidden wrapper, under the controls, empty until it fails. */}
      {milkdrop && (
        <p role="status" data-visuals-milkdrop-failed
          className="pointer-events-none absolute inset-0 grid place-items-center px-6 text-center text-sm text-white/70">
          {milkdrop.state === "failed" ? "Το MilkDrop δεν λειτουργεί εδώ. Διάλεξε άλλη σκηνή." : ""}
        </p>
      )}

      {flash && !awake && (
        <p key={flash.id} role="status" data-visuals-flash
          className="pointer-events-none absolute inset-x-0 bottom-8 flex items-center justify-center gap-2 text-sm text-white [text-shadow:0_1px_8px_rgb(0_0_0/0.9)]">
          {flash.icon && <Star aria-hidden className={cn("size-4", flash.icon === "star-filled" && "fill-amber-400 text-amber-400")} />}
          {flash.text}
        </p>
      )}

      <div data-visuals-controls
        className={cn("absolute inset-x-6 bottom-4 flex flex-col items-center gap-2 transition-opacity duration-(--cm-dur-fast)",
          awake ? "opacity-100" : "pointer-events-none opacity-0")}>
        {/* The first box and, beside it, the key hints, centred on its height (the owner, 2026-12-11). */}
        <div className="flex flex-wrap items-center justify-center gap-3">
        <div className="flex flex-wrap items-center justify-center gap-2 rounded-xl border border-cm-border surface-menu p-2 text-cm-text">
          <ChoiceSwitch<VisualsScene> value={scene} ariaLabel="Σκηνή" size="xs"
            options={VISUALS_SCENES.map(option => ({ value: option.value, label: option.label }))}
            onChange={onScene} />
          <div className="flex items-center gap-2 px-1 text-xs text-cm-muted">
            Όνομα track
            <ChoiceSwitch value={trackNameMode} onChange={onTrackNameMode} ariaLabel="Όνομα track" size="xs" options={TRACK_NAME_MODES} />
          </div>
          {fullscreen !== null && (
            <Button type="button" variant="ghost" size="xs" onClick={onFullscreen} data-visuals-fullscreen>
              {fullscreen ? <Minimize2 aria-hidden /> : <Maximize2 aria-hidden />}
              {fullscreen ? "Έξοδος από πλήρη οθόνη" : "Πλήρης οθόνη"}
            </Button>
          )}
          {onMoveOut && <Button type="button" variant="outline" size="xs" onClick={onMoveOut}>
            <AppWindow aria-hidden />
            {VISUALS_WINDOW_LABEL}
            <Keys combo="W" className="ml-1" />
          </Button>}
          {/* The separate window has no close button of its own: its title bar closes it, and the hints name Esc. */}
          {host !== "window" && (
            <Button type="button" variant="outline" size="xs" onClick={onExit} aria-label="Έξοδος από τα Οπτικά" data-visuals-exit>
              <X aria-hidden />
              Έξοδος
              <Keys combo="Esc" className="ml-1" />
            </Button>
          )}
        </div>
        <div data-visuals-notes className={cn(CORNER, "flex flex-wrap items-center gap-2")}>
          {scene === "milkdrop" && (
            <>
              <span className="inline-flex items-center gap-1.5"><Kbd className={CORNER_CAP}>←</Kbd><Kbd className={CORNER_CAP}>→</Kbd> άλλο preset</span>
              <span aria-hidden>·</span>
              <span className="inline-flex items-center gap-1.5"><Kbd className={CORNER_CAP}>F</Kbd> αγαπημένο</span>
              <span aria-hidden>·</span>
            </>
          )}
          <span className="inline-flex items-center gap-1.5"><Kbd className={CORNER_CAP}>Esc</Kbd> κλείσιμο</span>
          <span aria-hidden>·</span>
          <button type="button" onClick={onShortcuts} data-visuals-shortcuts-trigger
            aria-expanded={Boolean(shortcuts && !shortcuts.closing)}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md text-white/85 hover:text-white focus-visible:ring-2 focus-visible:ring-white/60 focus-visible:outline-none">
            <Kbd className={CORNER_CAP}>?</Kbd> Συντομεύσεις
          </button>
        </div>
        </div>
        {controlNotice && <p role="status" className="rounded-lg surface-menu px-2 py-1 text-xs text-cm-muted">{controlNotice}</p>}
        {milkdrop && milkdrop.state !== "failed" && (
          <MilkdropControls view={milkdrop} reduce={reduce} onStep={onMilkdropStep} onAuto={onMilkdropAuto}
            onSeconds={onMilkdropSeconds} layer={rootRef}
            onFavourite={onMilkdropFavourite} onFavouritesOnly={onMilkdropFavouritesOnly} onSettings={onMilkdropSettings}
            onOrder={onMilkdropOrder} />
        )}
        {/* A box of its own under the two (the owner, 2026-12-11), with the panel's one-line messages before the warning:
            the panel above never changes height under the pointer. */}
        {milkdrop && milkdrop.state !== "failed" && milkdrop.state !== "empty" && (
          <p data-milkdrop-warning className="max-w-full truncate rounded-lg border border-cm-border surface-menu px-2.5 py-1 text-2xs text-cm-muted">
            {milkdrop.favouriteFailed ? <span data-milkdrop-favourite-failed>Δεν αποθηκεύτηκε το αγαπημένο. </span>
              : milkdrop.note ? <span data-milkdrop-note>{MILKDROP_NOTE_TEXT[milkdrop.note]} </span>
                : !milkdrop.favouritesOnly && milkdrop.eligibleFavourites === 0 ? <span>Δεν υπάρχουν αγαπημένα presets ακόμη. </span> : null}
            Τα presets δεν έχουν ελεγχθεί για αναλαμπές.
          </p>
        )}
        {reduce && <p className="rounded-lg surface-menu px-2 py-1 text-2xs text-cm-muted">Μειωμένη κίνηση: η εικόνα μένει ακίνητη.</p>}
        {milkdrop?.available && milkdrop.state !== "failed" ? (
          <div className="flex w-full"><span data-visuals-count className={CORNER}>{presetsAvailable(milkdrop.available)}</span></div>
        ) : null}
      </div>
      {status && <p role="status" className={cn("pointer-events-none absolute inset-x-6 text-center text-xs text-white/80", awake ? "top-6" : "bottom-4")}>
        <span className="rounded-md bg-black/70 px-2 py-1">{status}</span>
      </p>}
      {shortcuts && <VisualsShortcuts {...shortcuts} scene={scene} host={host} fullscreenKnown={fullscreen !== null} />}
    </div>
  );
}

/** The corner notes (the presets' count, the key hints, the preset's name): 16 px on a dark pill, caps to match (12 px and
 *  11 px caps until 2026-12-11, the owner's: "increase text size by 4px in corner items and adjust everything"). */
const CORNER = "rounded-lg bg-black/45 px-3 py-1.5 text-base text-white/85";
const CORNER_CAP = `${VISUALS_CAP} min-w-[1.9rem] rounded-md px-2 py-1 text-sm`;

/** The X at the end of a name on the picture; shown with the controls, so a resting picture carries no button. */
function HideButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick}
      className="pointer-events-auto inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md bg-black/45 text-white/70 hover:bg-black/70 hover:text-white focus-visible:ring-2 focus-visible:ring-white/60 focus-visible:outline-none">
      <X aria-hidden className="size-4" />
    </button>
  );
}

/** The panel's icon buttons, in the make of the top bar's outlined chips («Automix», REC); a toggle that is on takes its
 *  tone: outline, tint and ink. */
const ICON_BUTTON = "inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md border border-cm-line/20 text-cm-muted transition hover:bg-cm-contrast/10 hover:text-cm-text focus-visible:outline-2 focus-visible:outline-cm-cyan disabled:cursor-not-allowed disabled:opacity-40 dark:border-white/10 [&_svg]:size-4";
const TONE = {
  cyan: "border-cm-cyan/50 bg-cm-cyan/12 text-cm-cyan hover:bg-cm-cyan/20 hover:text-cm-cyan dark:border-cm-cyan/50",
  rose: "border-cm-rose/50 bg-cm-rose/12 text-cm-rose hover:bg-cm-rose/20 hover:text-cm-rose dark:border-cm-rose/50",
  amber: "border-cm-amber/50 bg-cm-amber/12 text-cm-amber hover:bg-cm-amber/20 hover:text-cm-amber dark:border-cm-amber/50",
  violet: "border-cm-violet/50 bg-cm-violet/12 text-cm-violet hover:bg-cm-violet/20 hover:text-cm-violet dark:border-cm-violet/50",
  chartreuse: "border-cm-chartreuse/50 bg-cm-chartreuse/12 text-cm-chartreuse hover:bg-cm-chartreuse/20 hover:text-cm-chartreuse dark:border-cm-chartreuse/50",
} as const;

const presetsAvailable = (count: number) =>
  count === 1 ? "1 διαθέσιμο preset MilkDrop" : `${count.toLocaleString("el-GR")} διαθέσιμα presets MilkDrop`;

const PANEL = "flex flex-col items-center gap-1.5 rounded-xl border border-cm-border surface-menu p-2 text-cm-text";

/** The MilkDrop panel. Inline lines only: a tooltip would portal under the layer, and toasts are hidden under the mode. */
function MilkdropControls({ view, reduce, layer, onStep, onAuto, onSeconds, onFavourite, onFavouritesOnly, onSettings, onOrder }: {
  view: MilkdropPanel; reduce: boolean; layer?: RefObject<HTMLDivElement | null>;
  onStep?: (dir: 1 | -1) => void; onAuto?: (on: boolean) => void; onSeconds?: (seconds: number) => void; onFavourite?: (on: boolean) => void;
  onFavouritesOnly?: (on: boolean) => void; onSettings?: () => void; onOrder?: () => void;
}) {
  if (view.state === "empty") {
    return (
      <div data-visuals-milkdrop data-milkdrop-empty className={PANEL}>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <span className="px-1 text-xs text-cm-muted">Δεν υπάρχουν presets ακόμη.</span>
          <Button type="button" variant="outline" size="xs" onClick={onSettings} data-milkdrop-settings>
            <SettingsIcon aria-hidden />
            Ρυθμίσεις MilkDrop
          </Button>
        </div>
      </div>
    );
  }
  // The switch can always be turned off; on only with a favourite in the folder.
  const onlyLocked = !view.favouritesOnly && view.eligibleFavourites === 0;
  return (
    <div data-visuals-milkdrop className={PANEL}>
      <div className="flex flex-wrap items-center justify-center gap-2">
        {/* One width for every name: the panel is centred, and the buttons must not move under the pointer at each preset. */}
        <div className="flex w-72 min-w-0 flex-col px-1">
          <span className="micro-caption text-cm-faint">Preset</span>
          {view.preset
            ? <span className="truncate text-xs" title={view.preset}>{presetLabel(view.preset)}</span>
            : <span className="text-xs text-cm-muted">{view.state === "loading" ? "Φόρτωση…" : "—"}</span>}
        </div>
        {/* Icons only, each with its name as a native title (a tooltip would open under the layer). A toggle that is on
            takes its tone; the order is always one of two, each in its own colour. */}
        {view.preset && (
          <button type="button" aria-label="Αγαπημένο" aria-pressed={view.favourite} data-milkdrop-favourite
            title={view.favourite ? "Αφαίρεση από τα αγαπημένα (F)" : "Προσθήκη στα αγαπημένα (F)"}
            onClick={() => onFavourite?.(!view.favourite)} className={cn(ICON_BUTTON, view.favourite && TONE.amber)}>
            <Star aria-hidden className={view.favourite ? "fill-current" : undefined} />
          </button>
        )}
        {/* Always enabled: a press during a load waits for it (disabling would drop the focus out of the layer). */}
        <button type="button" onClick={() => onStep?.(-1)} aria-label="Προηγούμενο preset" title="Προηγούμενο preset (←)" className={ICON_BUTTON}>
          <SkipBack aria-hidden />
        </button>
        <button type="button" onClick={() => onStep?.(1)} aria-label="Επόμενο preset" title="Επόμενο preset (→)" className={ICON_BUTTON}>
          <SkipForward aria-hidden />
        </button>
        <button type="button" aria-label="Αυτόματη αλλαγή" aria-pressed={view.auto} disabled={reduce} data-milkdrop-auto
          title={view.auto ? "Αυτόματη αλλαγή: ενεργή (L)" : "Αυτόματη αλλαγή: το preset κρατιέται (L)"}
          onClick={() => onAuto?.(!view.auto)} className={cn(ICON_BUTTON, view.auto && TONE.cyan)}>
          <Repeat aria-hidden />
        </button>
        {/* The time between changes only while they happen. */}
        {view.auto && !reduce && <SecondsSelect seconds={view.seconds} disabled={false} layer={layer} onSeconds={onSeconds} />}
        <button type="button" aria-label="Μόνο αγαπημένα" aria-pressed={view.favouritesOnly} disabled={onlyLocked} data-milkdrop-favourites-only
          title={view.favouritesOnly ? "Μόνο αγαπημένα: ενεργό" : "Μόνο αγαπημένα"}
          onClick={() => onFavouritesOnly?.(!view.favouritesOnly)} className={cn(ICON_BUTTON, view.favouritesOnly && TONE.rose)}>
          {view.favouritesOnly ? <HeartFilled aria-hidden /> : <Heart aria-hidden />}
        </button>
        <button type="button" aria-label={`Σειρά presets: ${MILKDROP_ORDER_LABEL[view.order]}`} data-milkdrop-order={view.order}
          title={`${MILKDROP_ORDER_LABEL[view.order]} · πάτα για ${view.order === "random" ? MILKDROP_ORDER_LABEL.folder.toLowerCase() : MILKDROP_ORDER_LABEL.random.toLowerCase()} (R)`}
          onClick={onOrder} className={cn(ICON_BUTTON, view.order === "random" ? TONE.violet : TONE.chartreuse)}>
          {view.order === "random" ? <Shuffle aria-hidden /> : <ListNumbers aria-hidden />}
        </button>
      </div>
    </div>
  );
}

/** «Χρόνος ανά preset» without leaving the picture. The list is drawn inside the layer: on the body it would lie under it,
 *  and outside the element that fills the screen. Its own component, so that opening it reads the layer once that exists. */
function SecondsSelect({ seconds, disabled, layer, onSeconds }: {
  seconds: number; disabled: boolean; layer?: RefObject<HTMLDivElement | null>; onSeconds?: (seconds: number) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Select open={open} onOpenChange={setOpen} value={String(seconds)} disabled={disabled} onValueChange={value => onSeconds?.(Number(value))}>
      <SelectTrigger size="sm" aria-label="Χρόνος ανά preset" title="Κάθε πόσο αλλάζει το preset" data-milkdrop-seconds
        className="w-26 px-2 py-0 text-xs data-[size=sm]:h-6">
        <SelectValue>{secondsLabel(seconds)}</SelectValue>
      </SelectTrigger>
      <SelectContent side="top" container={layer?.current} className="z-10">
        {secondsChoices(seconds).map(choice => <SelectItem key={choice} value={String(choice)} className="text-xs">{secondsLabel(choice)}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}
