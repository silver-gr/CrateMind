import { useMemo, useState } from "react";
import { api } from "../api";
import type { DeckCommand } from "../midi";
import { shownKey } from "../camelot";
import { appliedKeyShift } from "../keyShift";
import { getMixer, setDeckKeyShift, toggleKeylock } from "../mixer";
import { deckTransportOf, transportOwnerOf } from "../mix/deckTransport";
import { usePlayer, useTwoDeck, type DeckId } from "../player";
import type { Track } from "../types";
import { deckControlReasons, type DeckControls } from "./deckMenu";
import { mapMenu, type MenuSource } from "./entries";
import { detailTrack, useTrackMenu, type TrackMenuSubject } from "./useTrackMenu";

/**
 * A two-deck deck's loop, key lock and key shift as the menu shows them, read when it opens. The entries send what the
 * on-screen controls send (the `cratemind:deck` loop commands, `toggleKeylock`), so the deck needs no code for them.
 */
function deckControls(deck: DeckId, track: Track): DeckControls {
  const transport = deckTransportOf(deck);
  const reasons = deckControlReasons(transport, transportOwnerOf(deck) !== null);
  const fx = getMixer().fx[deck];
  return {
    looping: transport?.engine?.loop != null,
    keylock: getMixer().fx[deck].keylock,
    loopReason: reasons.loop,
    keylockReason: reasons.keylock,
    loop: cmd => { window.dispatchEvent(new CustomEvent<DeckCommand>("cratemind:deck", { detail: { deck, cmd, value: 0 } })); },
    toggleKeylock: () => toggleKeylock(deck),
    // The element fallback plays no transpose, as it cannot key lock: the same reason, and no shift named (it sounds none).
    keyShift: { shift: appliedKeyShift(fx, transport?.onEngine ?? false), key: shownKey(track), reason: reasons.keylock, set: n => setDeckKeyShift(deck, n) },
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
    return mapMenu<true, TrackMenuSubject>(menu, () => ({
      kind: "deck", deck, track: shown, eject: () => eject(deck), controls: twoDeck ? deckControls(deck, shown) : null,
    }));
  }, [menu, deck, track, fresh, eject, twoDeck]);
  return { menu: deckMenu, dialogs };
}
