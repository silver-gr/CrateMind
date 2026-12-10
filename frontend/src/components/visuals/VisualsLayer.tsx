// What «Οπτικά» draws (VisualsMode.tsx holds its state): the scene, a new track's line, and the controls that show while
// the pointer moves. No state and no effects of its own, so it renders under bun test.
import type { ReactNode, RefObject } from "react";
import { Button } from "../ui/button";
import { ChoiceSwitch } from "../ui/ChoiceSwitch";
import { Keys } from "../ui/KeyboardHint";
import { Switch } from "../ui/switch";
import { cn } from "../../lib/cn";
import { Maximize2, Minimize2, SkipBack, SkipForward, X } from "../../lib/icons";
import type { MilkdropView } from "../../lib/milkdrop";
import { VISUALS_SCENES, type VisualsScene } from "../../lib/visuals";

export interface VisualsLayerProps {
  rootRef?: RefObject<HTMLDivElement | null>;
  scene: VisualsScene;
  /** The controls and the pointer show. */
  awake: boolean;
  reduce: boolean;
  /** The new track's line while it shows. */
  name: { text: string; id: number } | null;
  trackNames: boolean;
  /** Whether the layer fills the screen; null where the host has no full screen for an element. */
  fullscreen: boolean | null;
  onWake?: () => void;
  onScene: (scene: VisualsScene) => void;
  onTrackNames: (on: boolean) => void;
  onFullscreen: () => void;
  onExit: () => void;
  /** The MilkDrop scene's preset and state, with its «Αυτόματη αλλαγή»; null on the other scenes. */
  milkdrop?: (MilkdropView & { auto: boolean }) | null;
  onMilkdropStep?: (dir: 1 | -1) => void;
  onMilkdropAuto?: (on: boolean) => void;
  /** The scene's renderer. */
  children?: ReactNode;
}

/** What the mode draws, with no state of its own (render-tested). */
export function VisualsLayer({ rootRef, scene, awake, reduce, name, trackNames, fullscreen, onWake, onScene, onTrackNames, onFullscreen, onExit,
  milkdrop = null, onMilkdropStep, onMilkdropAuto, children }: VisualsLayerProps) {
  return (
    <div ref={rootRef} role="region" aria-label="Οπτικά" tabIndex={-1} data-visuals={scene} data-awake={awake ? "" : undefined}
      onPointerMove={onWake} onPointerDown={onWake} onFocusCapture={onWake}
      /* A key reaches the controls and stops here: the page's own shortcuts under the mode never hear it. */
      onKeyDown={event => event.stopPropagation()}
      /* Above the app's z-50 surfaces: a popover the controller opens (Shift + BEATS peeks a deck's FX list) is portalled
         after the layer and would paint over the picture at the same z-index. */
      className={cn("fixed inset-0 z-[60] overflow-hidden bg-black text-white outline-none", !awake && "cursor-none")}>
      <div aria-hidden className="absolute inset-0">{children}</div>

      {/* One live region that stays, so a screen reader hears each new name; the picture's line is its own, hidden copy. */}
      <span role="status" className="sr-only">{name?.text ?? ""}</span>
      {name && (
        <div key={name.id} aria-hidden data-visuals-track className="cm-visuals-name pointer-events-none absolute bottom-10 left-10 max-w-[70%]">
          <p className="truncate text-3xl font-semibold tracking-tight text-white [text-shadow:0_2px_18px_rgb(0_0_0/0.7)]">{name.text}</p>
        </div>
      )}

      {/* MilkDrop's failure, read out once: outside the picture's hidden wrapper, under the controls, empty until it fails. */}
      {milkdrop && (
        <p role="status" data-visuals-milkdrop-failed
          className="pointer-events-none absolute inset-0 grid place-items-center px-6 text-center text-sm text-white/70">
          {milkdrop.state === "failed" ? "Το MilkDrop δεν λειτουργεί εδώ. Διάλεξε άλλη σκηνή." : ""}
        </p>
      )}

      <div data-visuals-controls
        className={cn("absolute top-4 right-4 flex flex-col items-end gap-2 transition-opacity duration-(--cm-dur-fast)",
          awake ? "opacity-100" : "pointer-events-none opacity-0")}>
        <div className="flex flex-wrap items-center justify-end gap-2 rounded-xl border border-cm-border surface-menu p-2 text-cm-text">
          <ChoiceSwitch<VisualsScene> value={scene} ariaLabel="Σκηνή" size="xs"
            options={VISUALS_SCENES.map(option => ({ value: option.value, label: option.label }))}
            onChange={onScene} />
          <label className="flex items-center gap-2 px-1 text-xs text-cm-muted">
            <Switch size="sm" checked={trackNames} onCheckedChange={onTrackNames} />
            Όνομα νέου track
          </label>
          {fullscreen !== null && (
            <Button type="button" variant="ghost" size="xs" onClick={onFullscreen} data-visuals-fullscreen>
              {fullscreen ? <Minimize2 aria-hidden /> : <Maximize2 aria-hidden />}
              {fullscreen ? "Έξοδος από πλήρη οθόνη" : "Πλήρης οθόνη"}
            </Button>
          )}
          <Button type="button" variant="outline" size="xs" onClick={onExit} aria-label="Έξοδος από τα Οπτικά" data-visuals-exit>
            <X aria-hidden />
            Έξοδος
            <Keys combo="Esc" className="ml-1" />
          </Button>
        </div>
        {milkdrop && milkdrop.state !== "failed" && (
          <div data-visuals-milkdrop className="flex flex-wrap items-center justify-end gap-2 rounded-xl border border-cm-border surface-menu p-2 text-cm-text">
            <div className="flex min-w-0 flex-col px-1">
              <span className="micro-caption text-cm-faint">Preset</span>
              {milkdrop.state === "loading" || !milkdrop.preset
                ? <span className="text-xs text-cm-muted">Φόρτωση…</span>
                : <span className="max-w-[22rem] truncate text-xs" title={milkdrop.preset}>{milkdrop.preset}</span>}
            </div>
            {/* Always enabled: a press during a load waits for it (disabling would drop the focus out of the layer). */}
            <Button type="button" variant="ghost" size="xs" onClick={() => onMilkdropStep?.(-1)} aria-label="Προηγούμενο preset">
              <SkipBack aria-hidden />
              Προηγούμενο
            </Button>
            <Button type="button" variant="ghost" size="xs" onClick={() => onMilkdropStep?.(1)} aria-label="Επόμενο preset">
              <SkipForward aria-hidden />
              Επόμενο
            </Button>
            <label className="flex items-center gap-2 px-1 text-xs text-cm-muted">
              <Switch size="sm" checked={milkdrop.auto} disabled={reduce} onCheckedChange={on => onMilkdropAuto?.(on)} />
              Αυτόματη αλλαγή
            </label>
          </div>
        )}
        {reduce && <p className="rounded-lg surface-menu px-2 py-1 text-2xs text-cm-muted">Μειωμένη κίνηση: η εικόνα μένει ακίνητη.</p>}
      </div>
    </div>
  );
}
