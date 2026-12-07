import { Disc3, DoubleTempo, Eject, HalfTempo, Lock, Repeat } from "../icons";
import type { DeckId } from "../player";
import type { Track } from "../types";
import { SEPARATOR, tidy, type MenuEntry } from "./entries";
import { MENU_REASONS, trackMenuEntries, type TrackMenuContext } from "./trackMenu";

/** The trigger's pick for a deck area (`ActionContextMenu`): the whole area is the target. */
export const pickDeck = () => true as const;

/** The loop commands the facts row's buttons and the controller's AUTO LOOP row send (`cratemind:deck`). */
export type DeckLoopCommand = "loop-toggle" | "loop-half" | "loop-double";

/**
 * A two-deck deck's loop and key lock, read when the menu opens. The single deck has neither: it plays on a plain
 * element at the track's own tempo, so its menu gets no `controls` and shows no entry that would do nothing.
 */
export interface DeckControls {
  looping: boolean;
  keylock: boolean;
  /** Why the loop cannot act now (the entries stay, disabled); null when it can. */
  loopReason: string | null;
  /** Why key lock cannot act now; null when it can. */
  keylockReason: string | null;
  loop(cmd: DeckLoopCommand): void;
  toggleKeylock(): void;
}

export const DECK_REASONS = {
  transition: "σε μετάβαση",
  reload: "φόρτωσε ξανά το track",
  loading: "φορτώνει",
} as const;

/**
 * Why loop and key lock cannot act, by the rules the deck itself applies: a deck a transition owns drops the loop
 * commands, a deck on the element fallback (not on the stretch engine) can neither loop nor key lock (PitchStrip's
 * KEY is disabled then), and a loop waits for the engine to have the track decoded. Key lock is not held back by a
 * transition, as the on-screen KEY is not.
 */
export function deckControlReasons(transport: { onEngine: boolean; ready: boolean } | null, owned: boolean): { loop: string | null; keylock: string | null } {
  const reload = !transport?.onEngine ? DECK_REASONS.reload : null;
  return {
    loop: owned ? DECK_REASONS.transition : reload ?? (transport?.ready ? null : DECK_REASONS.loading),
    keylock: reload,
  };
}

/** «Loop» (on or off, ÷2, ×2) and «Key lock», the facts row's loop group and the pitch strip's KEY. */
function controlEntries(c: DeckControls): MenuEntry[] {
  return [
    {
      type: "sub", icon: Repeat, label: "Loop", disabled: c.loopReason !== null, reason: c.loopReason ?? undefined,
      entries: [
        { type: "check", icon: Repeat, label: "Loop ενεργό", checked: c.looping, onSelect: () => c.loop("loop-toggle") },
        { type: "item", icon: HalfTempo, label: "Μισό μήκος loop (÷2)", onSelect: () => c.loop("loop-half") },
        { type: "item", icon: DoubleTempo, label: "Διπλό μήκος loop (×2)", onSelect: () => c.loop("loop-double") },
      ],
    },
    { type: "check", icon: Lock, label: "Key lock", checked: c.keylock, disabled: c.keylockReason !== null, reason: c.keylockReason ?? undefined, onSelect: c.toggleKeylock },
  ];
}

/**
 * The menu of a deck with a track loaded: eject, the same track on the other deck, then (two decks only) «Loop» and
 * «Key lock», then the track menu's «Προσθήκη σε set» · «Κατάσταση» · «BPM» and «Tracks του καλλιτέχνη» ·
 * «Εμφάνιση στον φάκελο» · «Αντιγραφή». Play, loads onto either deck, the place's own set, the profile editor, the
 * analysis and «Προτάσεις» stay out.
 */
export function deckMenuEntries(deck: DeckId, track: Track, ctx: TrackMenuContext, eject: () => void, controls?: DeckControls | null): MenuEntry[] {
  const other: DeckId = deck === "A" ? "B" : "A";
  const { load } = ctx;
  const trackItems = trackMenuEntries(track, {
    ...ctx, play: undefined, load: undefined, addToOwnSet: undefined, edit: undefined, analyze: undefined, flowFinder: undefined,
    remove: undefined, // a loaded track cannot be removed from the library
  });
  const reason = (track.missing && MENU_REASONS.missing) || (ctx.mixRunning && MENU_REASONS.mix) || (ctx.deckPlaying[other] && MENU_REASONS.playing) || undefined;
  return tidy([
    { type: "label", label: `Deck ${deck}` },
    { type: "item", icon: Eject, label: "Αφαίρεση από το Deck", onSelect: eject },
    load && { type: "item", icon: Disc3, label: `Φόρτωση και στο Deck ${other}`, disabled: !!reason, reason, onSelect: () => load(other, track) },
    SEPARATOR,
    ...(controls ? [...controlEntries(controls), SEPARATOR] : []),
    ...trackItems,
  ]);
}
