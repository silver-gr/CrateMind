import { useRef, type MouseEvent, type PointerEvent } from "react";
import { CLIP_ADVICE, pressStop, startRecording, useRecording, type RecordingState } from "../lib/recorder";
import { Hint, Tip } from "./ui/tooltip";
import { formatElapsed, RECORDING_FORMAT_LABELS, type RecordingFormatPref } from "../lib/recordingCore";
import { unlockPlaybackAudio } from "../lib/playbackAudio";
import { useTwoDeck } from "../lib/player";
import { usePref } from "../lib/prefs";
import { cn } from "../lib/cn";
import { Loader2, StopSquare, TriangleAlert } from "../lib/icons";
import { RecDot, useIconPlay } from "./layout/BarIcons";

function stopLabel(state: RecordingState) {
  if (state.status === "stopping") return "Αποθήκευση…";
  return state.status === "on" && state.armed ? "Σίγουρα; Διακοπή εγγραφής" : "Διακοπή εγγραφής";
}

function startLabel(state: RecordingState, format: RecordingFormatPref) {
  return state.status === "starting" ? "Η εγγραφή ξεκινά…"
    : `Εγγραφή set (${RECORDING_FORMAT_LABELS[format] ?? "WAV"} στον φάκελο export· η μορφή αλλάζει στις Ρυθμίσεις)`;
}

function start(twoDeck: boolean) {
  void unlockPlaybackAudio();
  void startRecording({ twoDeck });
}

/** A press that moved this far before the release was a drag, not a click. */
const DRAG_SLOP_PX = 4;

/** Clicks that did not start as a drag: a short drag that starts on the control does nothing. */
function useStillClick(action: () => void) {
  const down = useRef<{ x: number; y: number } | null>(null);
  return {
    onPointerDown: (e: PointerEvent) => { down.current = { x: e.clientX, y: e.clientY }; },
    onClick: (e: MouseEvent) => {
      const from = down.current;
      down.current = null;
      if (from && e.detail > 0 && Math.hypot(e.clientX - from.x, e.clientY - from.y) > DRAG_SLOP_PX) return;
      action();
    },
  };
}

/** The top bar's chips: 27 px tall with one text size for all of them (the owner, 2026-12-11: REC and «Automix» "match
 *  analysis button size text size … (at all) 27px"; from 2026-12-10 to then REC and the volume button were 22 px with
 *  smaller words beside 30 px job chips). */
export const barChip = "pointer-events-auto flex h-[27px] shrink-0 items-center gap-1.5 rounded-md border border-cm-line/20 px-2 text-[13.75px] font-semibold text-cm-muted transition dark:border-white/10 focus-visible:outline-2 focus-visible:outline-cm-cyan";

/** REC sits to the right of the meter. The stop button keeps focus as it expands beside the timer to confirm. */
export function TopBarRecord({ outside }: { outside: boolean }) {
  const state = useRecording();
  const [format] = usePref("recordingFormat");
  const twoDeck = useTwoDeck();
  const live = state.status === "on" || state.status === "stopping";
  const startClick = useStillClick(() => start(twoDeck));
  const stopClick = useStillClick(pressStop);
  const glyph = useIconPlay();
  if (!live) {
    const label = outside ? "Εγγραφή set: δεν ξεκινά όσο το κομμάτι παίζει εκτός master" : startLabel(state, format);
    return (
      <Tip side="bottom" text={label}>
        <button type="button" aria-label={label} disabled={state.status === "starting"} {...startClick} {...glyph.hover}
          className={cn(barChip, "cursor-pointer font-bold tracking-wider hover:bg-cm-contrast/10 hover:text-cm-text disabled:opacity-60", outside && "opacity-45")}>
          <RecDot ref={glyph.icon} />REC
        </button>
      </Tip>
    );
  }
  const label = stopLabel(state);
  const saving = state.status === "stopping";
  const armed = !saving && state.armed;
  return (
    <div role="status" aria-live="off"
      className={cn(barChip, "pointer-events-none border-cm-rose/60 bg-cm-rose/10 pr-0 font-bold text-cm-rose tabular-nums shadow-[0_0_8px_-3px_var(--color-cm-rose)] dark:border-cm-rose/60")}>
      <span aria-hidden className="size-[8px] shrink-0 rounded-full bg-cm-rose motion-safe:animate-pulse" />
      {/* The red dot and the time alone, with no «REC» word (the owner, 2026-12-04: shorter still). Two minute digits
          from the start («00:01»), so the box keeps its width until the hour. */}
      <span data-rec-time className="whitespace-nowrap tracking-wider">{formatElapsed(state.seconds).padStart(5, "0")}</span>
      {!armed && state.clipped > 0 && (
        <Hint side="bottom" text={`Κάποια σημεία ψαλιδίστηκαν· ${CLIP_ADVICE}`}>
          <span role="img" aria-label="Ψαλίδισμα" data-rec-clipped className="pointer-events-auto flex shrink-0 text-cm-amber"><TriangleAlert aria-hidden className="size-4" /></span>
        </Hint>
      )}
      {/* Keep the old square under the pointer when the clipping mark (20 px plus a 7.5 px gap) gives way. */}
      <Tip side="bottom" text={label}>
        <button type="button" disabled={saving} aria-label={label} {...stopClick}
          data-rec-stop={saving ? "saving" : armed ? "armed" : "idle"}
          className={cn("pointer-events-auto mr-[2px] flex shrink-0 items-center justify-center rounded-[5px] transition-colors focus-visible:outline-2 focus-visible:outline-cm-cyan disabled:opacity-60",
            armed
              ? "h-[21px] min-w-[49px] gap-1.5 whitespace-nowrap bg-cm-rose px-[6px] text-[12.5px] font-semibold text-white"
              : "size-[21px] bg-cm-contrast/8 text-cm-rose hover:bg-cm-rose/20")}>
          {saving ? <Loader2 aria-hidden className="size-[12px] motion-safe:animate-spin" /> : <StopSquare aria-hidden className="size-[11px]" />}
          {armed && "Σίγουρα;"}
        </button>
      </Tip>
    </div>
  );
}

