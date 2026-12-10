import { useRef, type MouseEvent, type PointerEvent } from "react";
import { CLIP_ADVICE, pressStop, startRecording, useRecording, type RecordingState } from "../lib/recorder";
import { Hint, Tip } from "./ui/tooltip";
import { formatElapsed } from "../lib/recordingCore";
import { unlockPlaybackAudio } from "../lib/playbackAudio";
import { useTwoDeck } from "../lib/player";
import { usePref } from "../lib/prefs";
import { cn } from "../lib/cn";
import { Loader2, StopSquare, TriangleAlert } from "../lib/icons";

const FORMAT_LABELS = { wav: "WAV", aac256: "AAC 256 kbps", aac128: "AAC 128 kbps" } as const;

const dot = (live: boolean) => <span aria-hidden className={`size-1.5 shrink-0 rounded-full bg-cm-rose ${live ? "motion-safe:animate-pulse" : "opacity-70"}`} />;

function stopLabel(state: RecordingState) {
  if (state.status === "stopping") return "Αποθήκευση…";
  return state.status === "on" && state.armed ? "Πάτα ξανά για διακοπή" : "Διακοπή εγγραφής";
}

function startLabel(state: RecordingState, format: keyof typeof FORMAT_LABELS) {
  return state.status === "starting" ? "Η εγγραφή ξεκινά…"
    : `Εγγραφή set (${FORMAT_LABELS[format] ?? "WAV"} στον φάκελο export· η μορφή αλλάζει στις Ρυθμίσεις)`;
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

/** REC and the volume button in the top bar: 8 px shorter than the other chips (22 px against 30), still centred, with
 *  smaller words (the owner, 2026-12-10). The controller status and the job chips keep the full height. */
export const BAR_CHIP_SHORT = "h-[22px] text-[12.5px]";
export const barChip = "pointer-events-auto flex h-6 shrink-0 items-center gap-1.5 rounded-md border border-cm-line/20 px-2 text-[13.75px] font-semibold text-cm-muted transition dark:border-white/10 focus-visible:outline-2 focus-visible:outline-cm-cyan";

/**
 * REC in the top bar, right of the meter. Idle: «● REC». Recording: «● 12:04», an amber warning mark on clipping and
 * the stop button: a stop square, then «Σίγουρα;» (the second press stops), then a turning mark while the file is saved.
 * The box is as wide as its words and a 64 px slot, the width of «Σίγουρα;» (the owner, 2026-12-04: "as much as the
 * confirmation button short"; a fixed 205 px for some hours, 285 with the word «Διακοπή» before): the button stands at
 * the slot's right end and widens to the left inside it, so the pointer that pressed the square is on the confirm
 * button too, and nothing else moves. The clipping mark stands in the slot's free part and gives way while the stop is
 * armed. The time starts as «00:01», so the box changes width only once, at the hour, and grows to the right, so the
 * meter never moves. Dim while a single deck plays outside the master bus: a press refuses.
 */
export function TopBarRecord({ outside }: { outside: boolean }) {
  const state = useRecording();
  const [format] = usePref("recordingFormat");
  const twoDeck = useTwoDeck();
  const live = state.status === "on" || state.status === "stopping";
  const startClick = useStillClick(() => start(twoDeck));
  const stopClick = useStillClick(pressStop);
  if (!live) {
    const label = outside ? "Εγγραφή set: δεν ξεκινά όσο το κομμάτι παίζει εκτός master" : startLabel(state, format);
    return (
      <Tip side="bottom" text={label}>
        <button type="button" aria-label={label} disabled={state.status === "starting"} {...startClick}
          className={cn(barChip, BAR_CHIP_SHORT, "font-bold tracking-wider hover:text-cm-text disabled:opacity-60", outside && "opacity-45")}>
          {dot(false)}REC
        </button>
      </Tip>
    );
  }
  const label = stopLabel(state);
  return (
    <div role="status" aria-live="off"
      className={cn(barChip, BAR_CHIP_SHORT, "pointer-events-none border-cm-rose/60 bg-cm-rose/10 pr-0.5 font-bold text-cm-rose tabular-nums shadow-[0_0_8px_-3px_var(--color-cm-rose)] dark:border-cm-rose/60")}>
      {dot(true)}
      {/* The red dot and the time alone, with no «REC» word (the owner, 2026-12-04: shorter still). Two minute digits
          from the start («00:01»), so the box keeps its width until the hour. */}
      <span data-rec-time className="whitespace-nowrap tracking-wider">{formatElapsed(state.seconds).padStart(5, "0")}</span>
      <span data-rec-stop-slot className="flex w-[64px] shrink-0 items-center justify-end gap-1.5">
      {state.clipped > 0 && !state.armed && (
        <Hint side="bottom" text={`Κάποια σημεία ψαλιδίστηκαν· ${CLIP_ADVICE}`}>
          <span role="img" aria-label="Ψαλίδισμα" data-rec-clipped className="pointer-events-auto flex shrink-0 text-cm-amber"><TriangleAlert aria-hidden className="size-4" /></span>
        </Hint>
      )}
      <Tip side="bottom" text={label}>
        <button type="button" disabled={state.status === "stopping"} aria-label={label} {...stopClick}
          data-rec-stop={state.status === "stopping" ? "saving" : state.armed ? "armed" : "idle"}
          className={cn("pointer-events-auto flex h-[16px] shrink-0 items-center justify-center rounded-[4px] text-[11px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-cm-cyan disabled:opacity-60",
            state.armed && state.status !== "stopping" ? "w-[64px] bg-cm-rose text-white" : "w-[20px] bg-cm-contrast/8 text-cm-rose hover:bg-cm-rose/20")}>
          {state.status === "stopping" ? <Loader2 aria-hidden className="size-[12px] motion-safe:animate-spin" />
            : state.armed ? "Σίγουρα;" : <StopSquare aria-hidden className="size-[11px]" />}
        </button>
      </Tip>
      </span>
    </div>
  );
}

