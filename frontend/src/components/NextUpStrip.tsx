import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { toast } from "sonner";
import { api } from "../lib/api";
import { cn } from "../lib/cn";
import type { EnergyDirection } from "../lib/energyDirection";
import { ArrowRight } from "../lib/icons";
import { getDeckPlayState, subscribeDeckPlayState } from "../lib/lastPlayingDeck";
import { transportOwnerOf } from "../lib/mix/deckTransport";
import { getMixSession } from "../lib/mix/mixSession";
import { detailTrack, useTrackMenu, type TrackMenuSubject } from "../lib/menus/useTrackMenu";
import {
  NEXT_UP_DEBOUNCE_MS, excludedTracks, liveAnchor, loadRefusal, nextUpBody, nextUpKey, resolveAnchor, shownSuggestions,
  type NextUpAnchor,
} from "../lib/nextUp";
import { deckIsPlaying, usePlayer, type DeckId } from "../lib/player";
import { usePref } from "../lib/prefs";
import type { Recommendation } from "../lib/types";
import EnergyDirectionControl from "./EnergyDirectionControl";
import { NextUpCard } from "./NextUpCard";
import { ActionContextMenu } from "./ui/context-menu";

const deckVar = (d: DeckId) => ({ "--deck": d === "A" ? "var(--cm-deck-a)" : "var(--cm-deck-b)" }) as CSSProperties;
const mixRunning = () => {
  const s = getMixSession();
  return s.mode === "set" && s.status !== "idle" && s.status !== "stopping";
};

type Result = { key: string; target: DeckId; recs: Recommendation[]; failed: boolean };
/** The last answer, kept across a remount (the panel folds and comes back, the window is resized past the strip's room), so the same question is not asked again. */
let kept: Result | null = null;

/**
 * «Προτάσεις επόμενου track στα decks» (Prefs.deckNextUp; DeckViewSlot mounts it only while the switch is on): a row under
 * the facts row, laid out as that row is (deck A's half, the 132 px centre, deck B's half). While a deck plays, the half of
 * the OTHER deck holds the recommender's first three suggestions after the playing track (lib/nextUp.ts), and the playing
 * deck's half holds the strip's own «Ενέργεια» (DJ profile; page state, «Ελεύθερα» at every start). A click loads a card
 * onto that deck, paused; a right-click opens the track menu. It asks the backend only when the playing track, the target
 * deck or the direction changes (after NEXT_UP_DEBOUNCE_MS), and never while no deck has played.
 */
export default function NextUpStrip() {
  const { slots, load } = usePlayer();
  const play = useSyncExternalStore(subscribeDeckPlayState, getDeckPlayState, getDeckPlayState);
  const [recentLoads] = usePref("recentDeckLoads");
  const [profile] = usePref("libraryProfile");
  const dj = profile === "dj";
  const [chosen, setChosen] = useState<EnergyDirection>("free");
  const direction: EnergyDirection = dj ? chosen : "free";

  const ids = { A: slots.A.track?.id ?? null, B: slots.B.track?.id ?? null };
  const previous = useRef<NextUpAnchor | null>(null);
  const anchor = resolveAnchor(liveAnchor(play, ids), previous.current, ids);
  useEffect(() => { previous.current = anchor; });
  const key = nextUpKey(anchor, direction);

  const [result, setResultState] = useState<Result | null>(() => kept);
  const setResult = (next: Result) => { if (!next.failed) kept = next; setResultState(next); };
  const anchorRef = useRef(anchor);
  anchorRef.current = anchor;
  useEffect(() => {
    const asked = anchorRef.current;
    if (!key || !asked) return;
    if (kept?.key === key) { setResultState(kept); return; }
    let live = true;
    const timer = window.setTimeout(() => {
      api.recommend(nextUpBody(asked, direction))
        .then(recs => { if (live) setResult({ key, target: asked.target, recs, failed: false }); })
        .catch(() => { if (live) setResult({ key, target: asked.target, recs: [], failed: true }); });
    }, NEXT_UP_DEBOUNCE_MS);
    return () => { live = false; window.clearTimeout(timer); };
    // The key holds the anchor's track, its target and the direction: nothing else asks again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const target = anchor?.target ?? null;
  // Cards for this target only: after a deck change the old ones belong to the other half. Stale ones dim while the new answer comes.
  const own = result && target && result.target === target ? result : null;
  const stale = own !== null && own.key !== key;
  const cards = own ? shownSuggestions(own.recs, excludedTracks(ids, recentLoads, Date.now())) : [];
  const blocked = target !== null && play.playing[target];

  const loadCard = (rec: Recommendation) => {
    if (!target) return;
    const refusal = () => loadRefusal(target, { targetPlaying: deckIsPlaying(target) || getDeckPlayState().playing[target], targetOwned: transportOwnerOf(target) !== null, mixRunning: mixRunning() });
    const first = refusal();
    if (first) { toast.error(first, { id: "next-up" }); return; }
    api.getTrack(rec.track_id).then(d => {
      const again = refusal();
      if (again) { toast.error(again, { id: "next-up" }); return; }
      if (load(target, detailTrack(d), { play: false, ifIdle: true })) toast(`Φορτώθηκε στο Deck ${target}`, { id: "next-up" });
      else toast.error(`Το Deck ${target} παίζει — δεν φορτώθηκε`, { id: "next-up" });
    }).catch(() => toast.error("Δεν ήταν δυνατή η φόρτωση του track", { id: "next-up" }));
  };

  const { menu, dialogs } = useTrackMenu({});

  const note = (text: string) => <span className="truncate px-2 text-2xs text-cm-faint">{text}</span>;
  const cardsHalf = (deck: DeckId) => (
    <div data-next-up-cards={deck} style={deckVar(deck)} className={cn("flex min-w-0 flex-1 items-center gap-1.5", deck === "A" && "flex-row-reverse")}>
      {own?.failed ? note("Δεν ήταν δυνατή η πρόταση tracks")
        : own && !stale && cards.length === 0 ? note("Καμία πρόταση")
        : !own ? note("Ψάχνω προτάσεις…")
        : (
          <ActionContextMenu menu={menu} rowSelector="[data-track-id]" pick={(row): TrackMenuSubject => ({ kind: "ref", id: Number(row.dataset.trackId) })}>
            <div className={cn("flex min-w-0 flex-1 items-center gap-1.5 transition-opacity", deck === "A" && "flex-row-reverse", stale && "opacity-60")} aria-busy={stale || undefined}>
              {cards.map(rec => <NextUpCard key={rec.track_id} rec={rec} target={deck} blocked={blocked} onLoad={loadCard} />)}
            </div>
          </ActionContextMenu>
        )}
    </div>
  );
  const controlHalf = (deck: DeckId) => (
    <div className={cn("flex min-w-0 flex-1 items-center", deck === "A" ? "justify-end pr-2" : "justify-start pl-2")}>
      {dj && <EnergyDirectionControl value={chosen} onChange={setChosen} className="flex-nowrap" />}
    </div>
  );

  return (
    <div data-next-up role="region" aria-label="Προτάσεις επόμενου track" className="h-[46px] shrink-0 pt-1">
      {dialogs}
      <div className="flex h-full items-center rounded-2xl border border-cm-border bg-cm-bg-2/35 px-[10px] backdrop-blur-xl dark:bg-cm-bg-2/50">
      {!anchor ? (
        <>
          <div className="min-w-0 flex-1" />
          <div className="flex w-[132px] shrink-0 justify-center text-2xs font-medium text-cm-muted">Επόμενο</div>
          <div className="flex min-w-0 flex-1 items-center">{note("Οι προτάσεις εμφανίζονται όταν παίζει ένα deck")}</div>
        </>
      ) : (
        <>
          {anchor.target === "A" ? cardsHalf("A") : controlHalf("A")}
          <div className="flex w-[132px] shrink-0 items-center justify-center gap-1 text-2xs font-medium text-cm-muted" style={deckVar(anchor.target)}>
            {anchor.target === "A" && <ArrowRight aria-hidden className="size-3.5 rotate-180 text-[var(--deck)]" />}
            <span>Επόμενο στο Deck <span className="font-bold text-[var(--deck)] light:brightness-[0.62]">{anchor.target}</span></span>
            {anchor.target === "B" && <ArrowRight aria-hidden className="size-3.5 text-[var(--deck)]" />}
          </div>
          {anchor.target === "B" ? cardsHalf("B") : controlHalf("B")}
        </>
      )}
      </div>
    </div>
  );
}
