// What «Οπτικά» draws (VisualsMode.tsx holds its state): the scene, a new track's line, and the controls that show while
// the pointer moves. No effects and no state of its own (but the time list's open one), so it renders under bun test.
import { useState, type ReactNode, type RefObject } from "react";
import { Button } from "../ui/button";
import { ChoiceSwitch } from "../ui/ChoiceSwitch";
import { Kbd, Keys } from "../ui/KeyboardHint";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { cn } from "../../lib/cn";
import { AppWindow, Maximize2, Minimize2, SettingsIcon, SkipBack, SkipForward, Star, X } from "../../lib/icons";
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
        <div key={name.id} aria-hidden data-visuals-track
          className={cn("pointer-events-none absolute top-10 left-10 max-w-[70%]", name.fades && "cm-visuals-name")}>
          <p className={cn("truncate text-3xl font-semibold tracking-tight text-white", NAME_SHADOW)}>{name.text}</p>
        </div>
      )}
      {!awake && milkdrop?.showName && milkdrop.preset && (
        <p data-visuals-preset-name className={cn("pointer-events-none absolute top-6 right-6 max-w-[70%] truncate text-xs text-white", NAME_SHADOW)}>
          {presetLabel(milkdrop.preset)}
        </p>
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
          <Button type="button" variant="outline" size="xs" onClick={onExit}
            aria-label={host === "window" ? "Κλείσιμο παραθύρου" : "Έξοδος από τα Οπτικά"} data-visuals-exit>
            <X aria-hidden />
            {host === "window" ? "Κλείσιμο παραθύρου" : "Έξοδος"}
            <Keys combo="Esc" className="ml-1" />
          </Button>
        </div>
        {controlNotice && <p role="status" className="rounded-lg surface-menu px-2 py-1 text-xs text-cm-muted">{controlNotice}</p>}
        {milkdrop && milkdrop.state !== "failed" && (
          <MilkdropControls view={milkdrop} reduce={reduce} onStep={onMilkdropStep} onAuto={onMilkdropAuto}
            onSeconds={onMilkdropSeconds} layer={rootRef}
            onFavourite={onMilkdropFavourite} onFavouritesOnly={onMilkdropFavouritesOnly} onSettings={onMilkdropSettings}
            onOrder={onMilkdropOrder} onName={onMilkdropName} />
        )}
        {reduce && <p className="rounded-lg surface-menu px-2 py-1 text-2xs text-cm-muted">Μειωμένη κίνηση: η εικόνα μένει ακίνητη.</p>}
        <div data-visuals-notes className="flex w-full flex-wrap items-center justify-between gap-x-6 gap-y-1 text-xs text-white/80">
          {milkdrop?.available && milkdrop.state !== "failed" ? (
            <span className="rounded-md bg-black/45 px-2 py-1">{presetsAvailable(milkdrop.available)}</span>
          ) : null}
          <div className="ml-auto flex flex-wrap items-center gap-1.5 rounded-md bg-black/45 px-2 py-1">
            {scene === "milkdrop" && (
              <>
                <span className="inline-flex items-center gap-1"><Kbd className={VISUALS_CAP}>←</Kbd><Kbd className={VISUALS_CAP}>→</Kbd> άλλο preset</span>
                <span aria-hidden>·</span>
                <span className="inline-flex items-center gap-1"><Kbd className={VISUALS_CAP}>F</Kbd> αγαπημένο</span>
                <span aria-hidden>·</span>
              </>
            )}
            <span className="inline-flex items-center gap-1"><Kbd className={VISUALS_CAP}>Esc</Kbd> κλείσιμο</span>
            <span aria-hidden>·</span>
            <button type="button" onClick={onShortcuts} data-visuals-shortcuts-trigger
              aria-expanded={Boolean(shortcuts && !shortcuts.closing)}
              className="inline-flex cursor-pointer items-center gap-1 rounded-md text-white/80 hover:text-white focus-visible:ring-2 focus-visible:ring-white/60 focus-visible:outline-none">
              <Kbd className={VISUALS_CAP}>?</Kbd> Συντομεύσεις
            </button>
          </div>
        </div>
      </div>
      {status && <p role="status" className={cn("pointer-events-none absolute inset-x-6 text-center text-xs text-white/80", awake ? "top-6" : "bottom-4")}>
        <span className="rounded-md bg-black/70 px-2 py-1">{status}</span>
      </p>}
      {shortcuts && <VisualsShortcuts {...shortcuts} scene={scene} host={host} fullscreenKnown={fullscreen !== null} />}
    </div>
  );
}

const presetsAvailable = (count: number) =>
  count === 1 ? "1 διαθέσιμο preset MilkDrop" : `${count.toLocaleString("el-GR")} διαθέσιμα presets MilkDrop`;

const PANEL = "flex flex-col items-center gap-1.5 rounded-xl border border-cm-border surface-menu p-2 text-cm-text";
const LINE = "px-1 text-2xs text-cm-muted";

/** The MilkDrop panel. Inline lines only: a tooltip would portal under the layer, and toasts are hidden under the mode. */
function MilkdropControls({ view, reduce, layer, onStep, onAuto, onSeconds, onFavourite, onFavouritesOnly, onSettings, onOrder, onName }: {
  view: MilkdropPanel; reduce: boolean; layer?: RefObject<HTMLDivElement | null>;
  onStep?: (dir: 1 | -1) => void; onAuto?: (on: boolean) => void; onSeconds?: (seconds: number) => void; onFavourite?: (on: boolean) => void;
  onFavouritesOnly?: (on: boolean) => void; onSettings?: () => void; onOrder?: () => void; onName?: (on: boolean) => void;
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
        {view.preset && (
          <Button type="button" variant="ghost" size="xs" aria-label="Αγαπημένο" aria-pressed={view.favourite}
            title={view.favourite ? "Αφαίρεση από τα αγαπημένα (F)" : "Προσθήκη στα αγαπημένα (F)"}
            onClick={() => onFavourite?.(!view.favourite)} data-milkdrop-favourite>
            <Star aria-hidden className={view.favourite ? "fill-cm-amber text-cm-amber" : undefined} />
          </Button>
        )}
        {/* Always enabled: a press during a load waits for it (disabling would drop the focus out of the layer). */}
        <Button type="button" variant="ghost" size="xs" onClick={() => onStep?.(-1)} aria-label="Προηγούμενο preset">
          <SkipBack aria-hidden />
          Προηγούμενο
        </Button>
        <Button type="button" variant="ghost" size="xs" onClick={() => onStep?.(1)} aria-label="Επόμενο preset">
          <SkipForward aria-hidden />
          Επόμενο
        </Button>
        <label className="flex items-center gap-2 px-1 text-xs text-cm-muted">
          <Switch size="sm" checked={view.auto} disabled={reduce} onCheckedChange={on => onAuto?.(on)} />
          Αυτόματη αλλαγή
        </label>
        <SecondsSelect seconds={view.seconds} disabled={reduce || !view.auto} layer={layer} onSeconds={onSeconds} />
        <label className="flex items-center gap-2 px-1 text-xs text-cm-muted" data-milkdrop-favourites-only>
          <Switch size="sm" checked={view.favouritesOnly} disabled={onlyLocked} onCheckedChange={on => onFavouritesOnly?.(on)} />
          Μόνο αγαπημένα
        </label>
        <Button type="button" variant="ghost" size="xs" onClick={onOrder} title="Αλλαγή σειράς presets (R)">
          {MILKDROP_ORDER_LABEL[view.order]}
        </Button>
        <label className="flex items-center gap-2 px-1 text-xs text-cm-muted">
          <Switch size="sm" checked={view.showName} onCheckedChange={onName} />
          Όνομα preset
        </label>
      </div>
      {/* One line, whatever it says: the panel stands on the window's bottom, so a second line would lift the buttons away
          from the pointer (a press on the first star did). */}
      <p className={cn(LINE, "truncate")}>
        {view.favouriteFailed ? <span data-milkdrop-favourite-failed>Δεν αποθηκεύτηκε το αγαπημένο. </span>
          : view.note ? <span data-milkdrop-note>{MILKDROP_NOTE_TEXT[view.note]} </span>
            : onlyLocked ? <span>Δεν υπάρχουν αγαπημένα presets ακόμη. </span> : null}
        Τα presets δεν έχουν ελεγχθεί για αναλαμπές.
      </p>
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
