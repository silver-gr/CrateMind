// The Library's «Ταξινόμηση κατά ήχο» state: the seed, the order the server gave for it, and the deck that plays. Page state
// only, never a preference: each visit starts unsorted. The previous order stays on screen until the new answer lands.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { api } from "./api";
import { ANALYSIS_FINISHED } from "./bpmUpdates";
import { getDeckPlayState, lastPlayingDeck, subscribeDeckPlayState } from "./lastPlayingDeck";
import { TRACKS_REMOVED, type TracksRemovedDetail } from "./libraryRemoval";
import { usePlayer, type DeckId } from "./player";
import { SOUND_SORT_FAILED, unsortableText, type SoundOrder, type SoundSeed } from "./soundSort";
import type { Track } from "./types";

export function useSoundSort(): {
  seed: SoundSeed | null;
  order: SoundOrder | null;
  playing: { deck: DeckId | null; track: Track | null };
  sortBy(seed: SoundSeed): void;
  clear(): void;
} {
  const { slots } = usePlayer();
  useSyncExternalStore(subscribeDeckPlayState, getDeckPlayState, getDeckPlayState);
  const deck = lastPlayingDeck();
  // lastPlayingDeck() stays non-null after an eject, hence the track check.
  const playingTrack = deck ? slots[deck].track : null;
  const [seed, setSeed] = useState<SoundSeed | null>(null);
  const [order, setOrder] = useState<SoundOrder | null>(null);
  const [version, setVersion] = useState(0);
  const want = seed === null ? null
    : seed.kind === "track" ? { id: seed.id, label: seed.label, deck: null }
    : playingTrack ? { id: playingTrack.id, label: playingTrack.title || playingTrack.file_name, deck } : null;
  const wantRef = useRef(want);
  wantRef.current = want;
  const seedRef = useRef(seed);
  seedRef.current = seed;
  const orderRef = useRef(order);
  orderRef.current = order;

  useEffect(() => {
    const id = wantRef.current?.id ?? null;
    if (id === null) return;   // a playing seed whose deck was emptied keeps the last order and note
    let live = true;
    api.getSimilarOrder(id).then(answer => {
      if (!live) return;
      const why = unsortableText(answer);
      if (why) {
        toast.info(why.title, { description: why.body });
        setSeed(null);
        setOrder(null);
        return;
      }
      const w = wantRef.current;
      setOrder({ seedId: id, ids: answer.ids, label: w?.label ?? "", deck: w?.deck ?? null });
    }, () => {
      if (!live) return;
      toast.error(SOUND_SORT_FAILED);
      setSeed(null);
      setOrder(null);
    });
    return () => { live = false; };
  }, [want?.id ?? null, want?.deck ?? null, version]);

  useEffect(() => {
    const finished = () => setVersion(v => v + 1);
    const removed = (event: Event) => {
      const gone = new Set((event as CustomEvent<TracksRemovedDetail>).detail?.trackIds ?? []);
      const s = seedRef.current;
      const seedGone = (orderRef.current !== null && gone.has(orderRef.current.seedId)) || (s?.kind === "track" && gone.has(s.id));
      if (seedGone) { setSeed(null); setOrder(null); }
      else setVersion(v => v + 1);   // stale ids go
    };
    window.addEventListener(ANALYSIS_FINISHED, finished);
    window.addEventListener(TRACKS_REMOVED, removed);
    return () => {
      window.removeEventListener(ANALYSIS_FINISHED, finished);
      window.removeEventListener(TRACKS_REMOVED, removed);
    };
  }, []);

  return {
    seed,
    order,
    playing: { deck, track: playingTrack },
    sortBy: setSeed,
    clear: () => { setSeed(null); setOrder(null); },
  };
}
