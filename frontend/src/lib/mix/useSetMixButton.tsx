import { useRef } from "react";
import { toast } from "sonner";
import { BarIcon, useIconPlay } from "../../components/layout/BarIcons";
import { Play, X } from "../icons";
import { getMixer } from "../mixer";
import { usePlayer } from "../player";
import type { SetEditor } from "../useSetEditor";
import { MIX_COPY } from "../transitions/copy";
import { stopMixSession } from "./mixSession";
import { createSecondPress, shouldRequireSecondPress, startSetMix, useSetMixState } from "./mixStart";

/** The set mix button and the Set Builder menu use the same synchronous click handler. */
export function useSetMixButton({ setId, loadedSetId, rows, savingOrder, transitions }: SetEditor, title: string) {
  const { load, slots, deckIsPlaying } = usePlayer();
  const mixPress = useRef(createSecondPress());
  const glyph = useIconPlay();
  const state = useSetMixState(setId);
  const canStart = setId !== null && loadedSetId === setId && rows.length >= 2 && !savingOrder;
  const disabled = state === "stopping" || (state === "idle" && !canStart);
  const label = state === "idle" ? MIX_COPY.playAsMix : MIX_COPY.stopMix;

  function start(startIndex: number) {
    if (setId === null) return;
    const tracks = rows.map(row => row.track);
    if (shouldRequireSecondPress(slots, deckIsPlaying, new Set(tracks.map(track => track.id))) && !mixPress.current.confirm(Date.now())) {
      toast.info(MIX_COPY.pressAgain);
      return;
    }
    mixPress.current.reset();
    startSetMix({ load, mixer: getMixer }, { setId, setTitle: title, tracks, transitions: Object.values(transitions), startIndex });
  }

  function toggle() {
    if (state === "active") { stopMixSession("user"); return; }
    if (state !== "idle" || !canStart) return;
    start(0);
  }

  /** «Μίξη set από εδώ» on row `i`: why it cannot start now, or false. */
  function fromReason(i: number): string | false {
    if (state !== "idle") return MIX_FROM_REASONS.running;
    if (!canStart) return savingOrder ? MIX_FROM_REASONS.saving : MIX_FROM_REASONS.notLoaded;
    return i + 1 >= rows.length ? MIX_FROM_REASONS.last : false;
  }
  /** Synchronous, like `toggle`: the loads unlock the audio inside the menu's click. */
  function startFrom(i: number) {
    if (fromReason(i) === false) start(i);
  }

  const button = (
    <button type="button" {...glyph.hover} onClick={() => {
      toggle();
      // Starting a mix swaps Play for X. Animate the glyph rendered after the press.
      requestAnimationFrame(glyph.play);
    }} disabled={disabled} aria-label={label} title={label}
      className={`pointer-events-auto flex size-10 items-center justify-center rounded-full border shadow-lg surface-menu transition focus-visible:outline-2 focus-visible:outline-cm-cyan motion-safe:active:scale-95 disabled:cursor-default disabled:opacity-40 ${state === "idle" ? "border-cm-cyan/40 text-cm-cyan enabled:hover:bg-cm-cyan/12" : "border-cm-rose/50 text-cm-rose enabled:hover:bg-cm-rose/12"}`}>
      <BarIcon ref={glyph.icon} icon={state === "idle" ? Play : X} className={state === "idle" ? "ml-0.5 size-4" : "size-4"} />
    </button>
  );
  return { state, disabled, toggle, button, mixFrom: { start: startFrom, reason: fromReason } };
}

/** Why a set row's «Μίξη set από εδώ» is disabled. */
export const MIX_FROM_REASONS = {
  running: "τρέχει μίξη set",
  saving: "αποθηκεύεται η σειρά",
  notLoaded: "το set φορτώνει",
  last: "τελευταίο track του set",
} as const;
