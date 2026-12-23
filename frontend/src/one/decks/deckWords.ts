/** What the three words of a deck open, asked when the menu opens. */
import { changeBpm } from "../../components/BpmOctaveButtons";
import { DoubleTempo, Gauge, HalfTempo, Lock, RotateCcw } from "../../lib/icons";
import { DECK_REASONS, keyShiftEntry, phraseEntry, sectionEndEntry } from "../../lib/menus/deckMenu";
import { SEPARATOR, tidy, type MenuEntry } from "../../lib/menus/entries";
import { MENU_REASONS } from "../../lib/menus/trackMenu";
import { deckControls } from "../../lib/menus/useDeckMenu";
import { getMixer } from "../../lib/mixer";
import type { DeckId } from "../../lib/player";
import { effectiveBpm } from "../../lib/tempo";
import type { Track } from "../../lib/types";
import { held, pitchDeck, pitchOff, sendDeck } from "./playback";

const inside = (entry: MenuEntry): MenuEntry[] => (entry.type === "sub" ? entry.entries : []);

export function bpmEntries(deck: DeckId, track: Track): MenuEntry[] {
  const why = pitchOff(deck), pitch = { disabled: why !== null, reason: why ?? undefined };
  const bpm = effectiveBpm(track) == null ? { disabled: true, reason: MENU_REASONS.noBpm } : {};
  return tidy([
    { type: "item", icon: RotateCcw, label: "Στο 0 %", ...pitch, onSelect: () => pitchDeck(deck, 0) },
    { type: "item", icon: Gauge, label: `Επόμενο εύρος (τώρα ±${Math.round(getMixer().fx[deck].range * 100)} %)`, ...pitch, onSelect: () => sendDeck(deck, "range") },
    SEPARATOR,
    { type: "item", icon: HalfTempo, label: "Μισό BPM (×½)", ...bpm, onSelect: () => changeBpm(track, 0.5) },
    { type: "item", icon: DoubleTempo, label: "Διπλό BPM (×2)", ...bpm, onSelect: () => changeBpm(track, 2) },
    !!track.bpm_consensus_sources?.startsWith("manual:") && { type: "item", icon: RotateCcw, label: "Επαναφορά αυτόματου BPM", onSelect: () => changeBpm(track, "reset") },
  ]);
}

export function keyEntries(deck: DeckId, track: Track): MenuEntry[] {
  // A transition may take the deck while the menu stands open.
  const free = (act: () => void) => () => { if (!held(deck)) act(); };
  const { keylock, keylockReason, toggleKeylock, keyShift } = deckControls(deck, track);
  const why = keylockReason ?? (held(deck) ? DECK_REASONS.transition : null);
  const shift = keyShiftEntry({ ...keyShift!, set: n => free(() => keyShift!.set(n))() });
  return [
    { type: "check", icon: Lock, label: "Key lock", checked: keylock, disabled: why !== null, reason: why ?? undefined, onSelect: free(toggleKeylock) },
    SEPARATOR,
    // Only the line itself carries the reason.
    ...(keyShift!.reason === null ? inside(shift) : [shift]),
  ];
}

export function phraseEntries(deck: DeckId, track: Track): MenuEntry[] {
  const { phrase, sectionEnd } = deckControls(deck, track);
  return tidy([...inside(phraseEntry(phrase!)), SEPARATOR, sectionEnd && sectionEndEntry(sectionEnd)]);
}
