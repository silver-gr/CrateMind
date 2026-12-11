import type { DeckTransport } from "./deckTransport";
import type { DeckId, DeckSlots } from "../player";
import type { Track } from "../types";
import { setMixEndless, stopMixSession, type MixSession } from "./mixSession";
import { startAutomixNow, type PreviewDeps } from "./mixStart";

export type AutomixNowState = "off" | "on";

export function automixNowState(s: MixSession): AutomixNowState {
  return s.mode === "set" && s.setId === null && s.status !== "idle" && s.status !== "stopping" && s.endless ? "on" : "off";
}

export type AutomixPress =
  | { kind: "stop" }
  | { kind: "resume" }
  | { kind: "start"; deck: DeckId; track: Track; play: boolean }
  | { kind: "refuse"; message: string };

type DeckFacts = { track: Track | null; playing: boolean; ended: boolean };

export function automixPress(s: MixSession, decks: Record<DeckId, DeckFacts>, lastPlaying: DeckId | null): AutomixPress {
  if (s.status === "stopping") return { kind: "refuse", message: "Η μίξη σταματά· δοκίμασε ξανά σε λίγο." };
  if (s.status !== "idle") {
    if (s.mode === "preview") return { kind: "refuse", message: "Τρέχει προεπισκόπηση μετάβασης· σταμάτησέ την πρώτα." };
    if (s.setId !== null) return { kind: "refuse", message: "Τρέχει μίξη set· σταμάτησέ την πρώτα." };
    return s.endless ? { kind: "stop" } : { kind: "resume" };
  }

  if (decks.A.playing && decks.B.playing) {
    return { kind: "refuse", message: "Παίζουν και τα δύο decks· η αυτόματη μίξη ξεκινά όταν παίζει ένα." };
  }
  const playingDeck = (["A", "B"] as const).find(d => decks[d].playing && decks[d].track);
  const deck = playingDeck ?? ([lastPlaying, "A", "B"] as const).find(d => d && decks[d].track && !decks[d].ended);
  const track = deck && decks[deck].track;
  if (!deck || !track) return { kind: "refuse", message: "Φόρτωσε ένα κομμάτι σε ένα deck και πάτα ξανά." };
  if (track.missing) return { kind: "refuse", message: "Το αρχείο του κομματιού λείπει." };
  return { kind: "start", deck, track, play: playingDeck === undefined };
}

export interface AutomixNowDeps {
  session(): MixSession;
  slots(): DeckSlots;
  transport(deck: DeckId): DeckTransport | null;
  lastPlaying(): DeckId | null;
  mixer: PreviewDeps["mixer"];
  toast(message: string): void;
}

/** Runs inside the click so starting a paused deck can unlock audio. */
export function pressAutomixNow(deps: AutomixNowDeps): AutomixPress {
  const slots = deps.slots();
  function facts(deck: DeckId): DeckFacts {
    const { track } = slots[deck];
    const transport = deps.transport(deck);
    if (!track || !transport || transport.trackId !== track.id) return { track, playing: false, ended: false };
    return { track, playing: transport.playing, ended: transport.media?.ended ?? false };
  }

  const press = automixPress(deps.session(), { A: facts("A"), B: facts("B") }, deps.lastPlaying());
  switch (press.kind) {
    case "stop": stopMixSession("user"); break;
    case "resume": setMixEndless(true); break;
    case "refuse": deps.toast(press.message); break;
    case "start":
      if (press.play) deps.transport(press.deck)?.play();
      startAutomixNow(deps, press);
      break;
  }
  return press;
}
