import { useRef, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { barChip } from "./RecordingControls";
import { BarIcon, useIconPlay } from "./layout/BarIcons";
import { Tip } from "./ui/tooltip";
import { cn } from "../lib/cn";
import { Repeat } from "../lib/icons";
import { lastPlayingDeck } from "../lib/lastPlayingDeck";
import { automixNowState, pressAutomixNow } from "../lib/mix/automixNow";
import { deckTransportOf } from "../lib/mix/deckTransport";
import { getMixSession, subscribeMix } from "../lib/mix/mixSession";
import { AUTOMIX_NOW_TITLE } from "../lib/mix/mixStart";
import { getMixer } from "../lib/mixer";
import { unlockPlaybackAudio } from "../lib/playbackAudio";
import { usePlayer } from "../lib/player";

const readState = () => automixNowState(getMixSession());
const TIP = {
  off: "Αυτόματη μίξη: όταν τελειώνει το κομμάτι που παίζει, η επόμενη πρόταση μπαίνει στο άλλο deck με αυτόματη μετάβαση",
  on: "Αυτόματη μίξη ενεργή · πάτα για διακοπή",
};

export function AutomixBarButton({ className, wordClassName }: { className?: string; wordClassName?: string }) {
  const { slots } = usePlayer();
  const slotsRef = useRef(slots);
  slotsRef.current = slots;
  const state = useSyncExternalStore(subscribeMix, readState, readState);
  const on = state === "on";
  const glyph = useIconPlay();

  function toggle() {
    glyph.play();
    const press = pressAutomixNow({ session: getMixSession, slots: () => slotsRef.current, transport: deckTransportOf,
      lastPlaying: lastPlayingDeck, mixer: getMixer, toast });
    // A single deck can play on its element before the mix engine's shared context has run.
    if (press.kind === "start") void unlockPlaybackAudio().catch(() => {});
  }

  return (
    <Tip side="bottom" text={TIP[state]}>
      <button type="button" aria-pressed={on} aria-label={TIP[state]} onClick={toggle} {...glyph.hover}
        className={cn(barChip, "cursor-pointer", on
          ? "border-cm-cyan/50 bg-cm-cyan/12 text-cm-cyan dark:border-cm-cyan/50"
          : "hover:text-cm-text hover:bg-cm-contrast/10", className)}>
        <BarIcon ref={glyph.icon} icon={Repeat} className="size-[16px]" />
        <span className={wordClassName}>{AUTOMIX_NOW_TITLE}</span>
      </button>
    </Tip>
  );
}
