import { useMemo, useState } from "react";
import { api } from "../api";
import type { DeckCommand } from "../midi";
import { shownKey } from "../camelot";
import { appliedKeyShift } from "../keyShift";
import { getMixer, setDeckKeyShift, toggleKeylock } from "../mixer";
import { deckTransportOf, transportOwnerOf } from "../mix/deckTransport";
import { getMixSession } from "../mix/mixSession";
import { sectionLoopOf } from "../sectionLoop";
import { PHRASE_MENU_REASONS } from "../phraseSync";
import { phraseNudgePress, phraseNudgeWhy, phraseSyncPress, readPhraseSync } from "../phraseSyncActions";
import { answerDrop, learnedDropsOn, verdictTarget, type DropVerdictTarget } from "../learnedDrops";
import { getPref } from "../prefs";
import { cancelAll, runSectionEnd, sectionEndState } from "../preTriggerStore";
import { usePlayer, useTwoDeck, type DeckId } from "../player";
import { peekTrackStructure } from "../trackStructureStore";
import type { Track } from "../types";
import { DECK_REASONS, deckControlReasons, DROP_VERDICT_REASONS, type DeckControls, type DropVerdictControls } from "./deckMenu";
import { MENU_REASONS } from "./trackMenu";
import { mapMenu, type MenuSource } from "./entries";
import { detailTrack, useTrackMenu, type TrackMenuSubject } from "./useTrackMenu";

type AnswerDrop = (trackId: number, target: DropVerdictTarget, verdict: boolean | null) => unknown;

// «Είναι drop;» per deck, read when its menu opens and held until it closes: the open menu re-runs `deckControls` on every
// render (`OpenEntries`), and an answer is about the part the label named then, wherever the playhead has gone since.
const heldVerdicts = new Map<DeckId, { trackId: number; controls: DropVerdictControls }>();

/** Reads the main part at the deck's playhead now and holds it for the open menu. */
export function holdDropVerdict(deck: DeckId, trackId: number, answer: AnswerDrop = answerDrop): DropVerdictControls {
  const structure = peekTrackStructure(trackId);
  const target = verdictTarget(structure, deckTransportOf(deck)?.position() ?? Number.NaN);
  const controls: DropVerdictControls = {
    target,
    reason: target ? null : structure ? DROP_VERDICT_REASONS.noBass : DROP_VERDICT_REASONS.noStructure,
    answer: verdict => { if (target) void answer(trackId, target, verdict); },
  };
  heldVerdicts.set(deck, { trackId, controls });
  return controls;
}

export function releaseDropVerdict(deck: DeckId): void {
  heldVerdicts.delete(deck);
}

/** The reading held for this deck's track; one taken now when the menu opened without it. */
export function heldDropVerdict(deck: DeckId, trackId: number): DropVerdictControls {
  const held = heldVerdicts.get(deck);
  return held?.trackId === trackId ? held.controls : holdDropVerdict(deck, trackId);
}

/**
 * A two-deck deck's loop, key lock, key shift and «Sync φράσης» as the menu shows them, read when it opens. The entries send what the
 * on-screen controls send (the `cratemind:deck` loop commands, `toggleKeylock`), so the deck needs no code for them.
 */
export function deckControls(deck: DeckId, track: Track): DeckControls {
  const transport = deckTransportOf(deck);
  const owned = transportOwnerOf(deck) !== null;
  const reasons = deckControlReasons(transport, owned);
  const fx = getMixer().fx[deck];
  // As the facts row's offer: never while a transition or a set mix holds the deck, where a shift (and the key lock it turns
  // on) would change what it is about to play.
  const shiftReason = reasons.keylock ?? (owned ? DECK_REASONS.transition : getMixSession().status !== "idle" ? MENU_REASONS.mix : null);
  const read = readPhraseSync(deck), nudgeWhy = phraseNudgeWhy(deck);
  return {
    looping: transport?.engine?.loop != null,
    keylock: getMixer().fx[deck].keylock,
    loopReason: reasons.loop,
    keylockReason: reasons.keylock,
    loop: cmd => { window.dispatchEvent(new CustomEvent<DeckCommand>("cratemind:deck", { detail: { deck, cmd, value: 0 } })); },
    toggleKeylock: () => toggleKeylock(deck),
    // The element fallback plays no transpose, as it cannot key lock: key lock's reason, and no shift named (it sounds none).
    keyShift: { shift: appliedKeyShift(fx, transport?.onEngine ?? false), key: shownKey(track), reason: shiftReason, set: n => setDeckKeyShift(deck, n) },
    // The part at the playhead when the menu opens; the loop itself is made for the playhead at the click.
    sectionLoop: transport ? sectionLoopOf(track.id, transport.grid, transport.bpm, transport.position(), transport.duration)?.label ?? null : null,
    phrase: {
      reason: read.ok ? null : PHRASE_MENU_REASONS[read.why],
      nudgeReason: nudgeWhy === "no-tempo" ? MENU_REASONS.noBpm : nudgeWhy ? PHRASE_MENU_REASONS[nudgeWhy] : null,
      lit: read.ok && read.aligned && getMixer().syncLock === deck,
      sync: () => phraseSyncPress(deck),
      nudge: bars => phraseNudgePress(deck, bars),
    },
    // «Στο τέλος του μέρους», only with «Ενέργειες στο τέλος του μέρους» on.
    sectionEnd: getPref("preTrigger") ? { ...sectionEndState(deck), run: id => { runSectionEnd(deck, id); }, cancel: () => cancelAll(deck) } : undefined,
    // «Είναι drop;», only with «Drops που μαθαίνουν από εσένα» on.
    dropVerdict: learnedDropsOn() ? heldDropVerdict(deck, track.id) : undefined,
  };
}

/**
 * The right-click menu of one deck (`deckMenuEntries`), for every area that shows its loaded track; none on an empty deck.
 * A status chosen here is read back, since the loaded track is not reloaded for a profile change. With two decks it
 * also holds «Loop», «Key lock» and «Τονικότητα»; the single deck has none of them (it plays at the track's own tempo).
 */
export function useDeckMenu(deck: DeckId, track: Track | null): { menu: MenuSource<true> | undefined; dialogs: React.ReactNode } {
  const { eject } = usePlayer();
  const twoDeck = useTwoDeck();
  const [fresh, setFresh] = useState<{ of: Track; status: Track["personal_status"] } | null>(null);
  const { menu, dialogs } = useTrackMenu({
    onChanged: ids => {
      const of = track;
      if (!of || !ids.includes(of.id)) return;
      api.getTrack(of.id).then(d => setFresh({ of, status: detailTrack(d).personal_status }), () => {});
    },
  });
  const deckMenu = useMemo(() => {
    if (!track) return undefined;
    const shown = fresh?.of === track ? { ...track, personal_status: fresh.status } : track;
    const mapped = mapMenu<true, TrackMenuSubject>(menu, () => ({
      kind: "deck", deck, track: shown, eject: () => eject(deck), controls: twoDeck ? deckControls(deck, shown) : null,
    }));
    return {
      ...mapped,
      onOpenChange: (open: boolean, target: true) => {
        if (open && twoDeck && learnedDropsOn()) holdDropVerdict(deck, shown.id);
        else releaseDropVerdict(deck);
        mapped.onOpenChange?.(open, target);
      },
    };
  }, [menu, deck, track, fresh, eject, twoDeck]);
  return { menu: deckMenu, dialogs };
}
