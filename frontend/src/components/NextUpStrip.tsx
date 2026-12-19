import { useEffect, useReducer, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { toast } from "sonner";
import { api } from "../lib/api";
import { cn } from "../lib/cn";
import type { EnergyDirection } from "../lib/energyDirection";
import { elapsedText } from "../lib/deckFacts";
import { ArrowRight } from "../lib/icons";
import { getDeckPlayState, subscribeDeckPlayState } from "../lib/lastPlayingDeck";
import { transportOwnerOf } from "../lib/mix/deckTransport";
import { getMixSession } from "../lib/mix/mixSession";
import { countdown } from "../lib/mixPoint";
import { detailTrack, useTrackMenu, type TrackMenuSubject } from "../lib/menus/useTrackMenu";
import { TRACKS_REMOVED, type TracksRemovedDetail } from "../lib/libraryRemoval";
import {
  askNextUp, excludedTracks, keepAnchor, keepAnswer, keepDirection, keptAnchor, keptAnswer, keptDirection, liveAnchor, loadRefusal,
  nextUpKey, nextUpView, resolveAnchor, sessionDeckLoads, shownSuggestions, withoutRemoved, type NextUpAnswer,
} from "../lib/nextUp";
import { useNextUpCandidates } from "../lib/nextUpData";
import { applyNextUpEntry, getPublishedNextUpEntry, nextUpPlan, placedNextUpEntry, publishNextUpEntry, readNextUpSource, readNextUpTarget, subscribePublishedNextUpEntry } from "../lib/nextUpPlacement";
import type { NextUpEntry } from "../lib/nextUpEntry";
import { deckIsPlaying, usePlayer, type DeckId } from "../lib/player";
import { getPref, usePref } from "../lib/prefs";
import type { Recommendation } from "../lib/types";
import EnergyDirectionControl from "./EnergyDirectionControl";
import { NextUpCard, nextUpTimingText } from "./NextUpCard";
import { ActionContextMenu } from "./ui/context-menu";
import { Tip } from "./ui/tooltip";

const deckVar = (d: DeckId) => ({ "--deck": d === "A" ? "var(--cm-deck-a)" : "var(--cm-deck-b)" }) as CSSProperties;
const mixRunning = () => {
  const s = getMixSession();
  return s.mode === "set" && s.status !== "idle" && s.status !== "stopping";
};

/** Read the live transport locally even when the separate Mix Point helper is off. */
function useNextUpClock(active: boolean) {
  const [, wake] = useReducer((version: number) => version + 1, 0);
  useEffect(() => {
    if (!active) return;
    let timer: ReturnType<typeof setInterval> | undefined;
    const visibility = () => {
      clearInterval(timer);
      if (!document.hidden) timer = setInterval(wake, 250);
      wake();
    };
    document.addEventListener("visibilitychange", visibility);
    visibility();
    return () => { document.removeEventListener("visibilitychange", visibility); clearInterval(timer); };
  }, [active]);
}

/**
 * «Προτάσεις επόμενου track στα decks» (Prefs.deckNextUp; DeckViewSlot mounts it only while the switch is on): a row under
 * the facts row, laid out as that row is (deck A's half, the 132 px centre, deck B's half). While a deck plays, the half of
 * the OTHER deck holds the recommender's first three suggestions after the playing track (lib/nextUp.ts), and the playing
 * deck's half holds the strip's own «Ενέργεια» (DJ profile; kept in memory for the app's run, «Ελεύθερα» at every start). A click loads a card
 * onto that deck, paused; a right-click opens the track menu. It asks the backend only when the playing track, the target
 * deck, the direction or the library profile changes (after NEXT_UP_DEBOUNCE_MS, `askNextUp`), or when the failure line is
 * clicked, and never while no deck has played.
 */
export default function NextUpStrip() {
  const { slots, getSlots, load } = usePlayer();
  const play = useSyncExternalStore(subscribeDeckPlayState, getDeckPlayState, getDeckPlayState);
  const [recentLoads] = usePref("recentDeckLoads");
  const [profile] = usePref("libraryProfile");
  const [keyFormat] = usePref("keyFormat");
  const dj = profile === "dj";
  const [chosen, setChosenState] = useState<EnergyDirection>(keptDirection);
  const setChosen = (next: EnergyDirection) => { keepDirection(next); setChosenState(next); };
  const direction: EnergyDirection = dj ? chosen : "free";

  const ids = { A: slots.A.track?.id ?? null, B: slots.B.track?.id ?? null };
  // The last anchor lives in lib/nextUp.ts, so a remount while the deck is paused keeps its cards.
  const anchor = resolveAnchor(liveAnchor(play, ids), keptAnchor(), ids);
  useEffect(() => { keepAnchor(anchor); });
  const key = nextUpKey(anchor, direction, profile);

  const [result, setResultState] = useState<NextUpAnswer | null>(keptAnswer);
  const setResult = (next: NextUpAnswer) => { keepAnswer(next); setResultState(next); };
  const anchorRef = useRef(anchor);
  anchorRef.current = anchor;
  // A click on the failure line asks the same question once more (a failed answer is never kept, so it is not reused).
  const [retry, setRetry] = useState(0);
  // The key holds the anchor's track, its target, the direction and the profile: nothing else asks again.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => askNextUp(key, anchorRef.current, direction, api.recommend, setResult), [key, retry]);

  // A removal from the library: its tracks leave the cards (ids are given out again; the kept answer is cleaned by lib/removedTracks.ts).
  useEffect(() => {
    const onRemoved = (e: Event) => {
      const removed = new Set((e as CustomEvent<TracksRemovedDetail>).detail.trackIds);
      setResultState(r => withoutRemoved(r, removed));
    };
    window.addEventListener(TRACKS_REMOVED, onRemoved);
    return () => window.removeEventListener(TRACKS_REMOVED, onRemoved);
  }, []);

  const target = anchor?.target ?? null;
  // Cards for this target only: after a deck change the old ones belong to the other half. Stale ones dim while the new answer comes.
  const own = result && target && result.target === target ? result : null;
  const stale = own !== null && own.key !== key;
  const cards = own ? shownSuggestions(own.recs, excludedTracks(ids, [...recentLoads, ...sessionDeckLoads()], Date.now())) : [];
  const blocked = target !== null && play.playing[target];
  const view = nextUpView(own !== null, stale, own?.failed ?? false, cards.length);

  const placed = useSyncExternalStore(subscribePublishedNextUpEntry, getPublishedNextUpEntry, () => null);
  const timingActive = dj && anchor !== null && play.playing[anchor.from] && !blocked
    && ((!stale && view === "cards") || placed !== null);
  useNextUpClock(timingActive);
  const source = timingActive && anchor && (typeof document === "undefined" || !document.hidden) ? readNextUpSource(anchor) : null;
  const targetBefore = source && anchor ? readNextUpTarget(anchor, slots) : null;
  const idsKey = targetBefore && !stale ? cards.map(rec => rec.track_id).join(",") : "";
  const { candidates, version, invalidate } = useNextUpCandidates(idsKey, dj);
  const renderedVersion = version.current;
  const held = source && placed?.current() && placed.value.anchor.target === target
    ? placedNextUpEntry(placed.value, source, slots) : null;
  useEffect(() => { if (placed && !held && getPublishedNextUpEntry() === placed) publishNextUpEntry(null); }, [placed, held]);
  const shortlist = useRef({ key, idsKey });
  shortlist.current = { key, idsKey };

  // Only the latest click loads, and nothing loads after the strip is gone (switch off, deck ejected, panel folded).
  const loadSeq = useRef(0);
  useEffect(() => () => { loadSeq.current++; }, []);
  const pendingPlacement = useRef<AbortController | null>(null);
  useEffect(() => {
    const hide = () => { if (document.hidden) pendingPlacement.current?.abort(); };
    document.addEventListener("visibilitychange", hide);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      pendingPlacement.current?.abort();
      publishNextUpEntry(null);
    };
  }, []);
  const loadCard = (rec: Recommendation) => {
    if (!target) return;
    const refusal = () => loadRefusal(target, { targetPlaying: deckIsPlaying(target) || getDeckPlayState().playing[target], targetOwned: transportOwnerOf(target) !== null, mixRunning: mixRunning() });
    const first = refusal();
    if (first) { toast.error(first, { id: "next-up" }); return; }
    pendingPlacement.current?.abort();
    const seq = ++loadSeq.current;
    api.getTrack(rec.track_id).then(d => {
      if (seq !== loadSeq.current) return;
      const again = refusal();
      if (again) { toast.error(again, { id: "next-up" }); return; }
      if (load(target, detailTrack(d), { play: false, ifIdle: true })) toast.info(`Φορτώθηκε στο Deck ${target}`, { id: "next-up" });
      else toast.error(`Το Deck ${target} παίζει — δεν φορτώθηκε`, { id: "next-up" });
    }).catch(() => { if (seq === loadSeq.current) toast.error("Δεν ήταν δυνατή η φόρτωση του κομματιού.", { id: "next-up" }); });
  };

  const placeCard = (rec: Recommendation, entry: NextUpEntry) => {
    if (!anchor || !source || !key || !targetBefore) return;
    pendingPlacement.current?.abort();
    const abort = new AbortController();
    pendingPlacement.current = abort;
    const seq = ++loadSeq.current;
    const preDrop = getPref("cuePreDrop");
    const exit = getPref("mixExits")[0];
    const gap = getPref("dropGapBars");
    const current = (beforeLoad: boolean) => {
      if (abort.signal.aborted || seq !== loadSeq.current || version.current !== renderedVersion || document.hidden
        || !getPref("deckNextUp") || getPref("libraryProfile") !== "dj"
        || preDrop !== getPref("cuePreDrop") || exit !== getPref("mixExits")[0] || gap !== getPref("dropGapBars")) return false;
      const live = getSlots();
      const active = liveAnchor(getDeckPlayState(), { A: live.A.track?.id ?? null, B: live.B.track?.id ?? null });
      return nextUpKey(active, keptDirection(), "dj") === key && (!beforeLoad || (shortlist.current.key === key && shortlist.current.idsKey === idsKey));
    };
    const request = { anchor, trackId: rec.track_id, fromToken: slots[anchor.from].token, targetBefore, source, entry };
    void applyNextUpEntry(request, { slots: getSlots, load, current, signal: abort.signal }).then(outcome => {
      if (!current(false)) return;
      if (outcome.kind === "placed") {
        publishNextUpEntry({ value: outcome.value, slots: getSlots, current: () => current(false) });
        toast.info(`Cue στο Deck ${anchor.target} · ${elapsedText(entry.placement.cue)}`, { id: "next-up" });
      } else if (outcome.kind === "loaded") {
        toast.info(`Φορτώθηκε στο Deck ${anchor.target}. Το προτεινόμενο cue δεν εφαρμόστηκε.`, { id: "next-up" });
      } else {
        // A saved cue can change after the card was shown. Retire that offer before another click.
        invalidate();
        toast.info("Η προτεινόμενη είσοδος άλλαξε. Μπορείς να φορτώσεις το κομμάτι κανονικά.", { id: "next-up" });
      }
    });
  };

  const { menu, dialogs } = useTrackMenu({});

  const note = (text: string) => <span className="truncate px-2 text-2xs text-cm-faint">{text}</span>;
  const cardsHalf = (deck: DeckId) => (
    <div data-next-up-cards={deck} style={deckVar(deck)} className={cn("flex min-w-0 flex-1 items-center gap-1.5", deck === "A" && "flex-row-reverse")}>
      {view === "failed" ? (
          <button type="button" data-next-up-retry onClick={() => { setResultState(null); setRetry(n => n + 1); }}
            className="truncate rounded-md px-2 text-2xs text-cm-faint hover:text-cm-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cm-cyan/60">
            Οι προτάσεις δεν ήρθαν · Δοκίμασε ξανά
          </button>
        )
        : view === "none" ? note("Καμία πρόταση")
        : view === "searching" ? note("Ψάχνω προτάσεις…")
        : (
          <ActionContextMenu menu={menu} rowSelector="[data-track-id]" pick={(row): TrackMenuSubject => ({ kind: "ref", id: Number(row.dataset.trackId) })}>
            <div className={cn("flex min-w-0 flex-1 items-center gap-1.5 transition-opacity", deck === "A" && "flex-row-reverse", stale && "opacity-60")} aria-busy={stale || undefined}>
              {cards.map(rec => {
                const candidate = candidates?.get(rec.track_id);
                const entry = candidate && source && targetBefore ? nextUpPlan(source, candidate, deck) : null;
                const replacing = slots[deck].track?.title || slots[deck].track?.file_name;
                return <NextUpCard key={rec.track_id} rec={rec} target={deck} blocked={blocked} onLoad={loadCard} keyFormat={keyFormat}
                  timed={entry ? { entry, replacing, place: () => placeCard(rec, entry) } : undefined} />;
              })}
            </div>
          </ActionContextMenu>
        )}
    </div>
  );
  // One line always: in a narrow half (under 300 px) the «Ενέργεια» caption goes; the switch's own name stays its label.
  const controlHalf = (deck: DeckId) => (
    <div className={cn("@container/next-up flex min-w-0 flex-1 items-center overflow-hidden", deck === "A" ? "justify-end pr-2" : "justify-start pl-2")}>
      {dj && <EnergyDirectionControl value={chosen} onChange={setChosen} className="shrink-0 flex-nowrap" captionClassName="@max-[300px]/next-up:hidden" />}
    </div>
  );

  return (
    <div data-next-up role="region" aria-label="Προτάσεις επόμενου track" className="h-[46px] shrink-0 pt-1">
      {dialogs}
      <div data-next-up-box className="flex h-full items-center rounded-2xl border border-cm-border bg-cm-bg-2/35 px-[10px] backdrop-blur-xl dark:bg-cm-bg-2/50">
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
            {held ? <Tip text={nextUpTimingText(held, anchor.target)}>
              <span tabIndex={0} data-next-up-launch className="flex flex-col items-center whitespace-nowrap font-medium focus-visible:outline-2 focus-visible:outline-cm-cyan">
                <span className="font-semibold text-cm-text">{launchText(held)}</span>
                <span>Deck {anchor.target} · Sync</span>
              </span>
            </Tip> : <span>Επόμενο στο Deck <span className="font-bold text-[var(--deck)] light:brightness-[0.62]">{anchor.target}</span></span>}
            {anchor.target === "B" && <ArrowRight aria-hidden className="size-3.5 text-[var(--deck)]" />}
          </div>
          {anchor.target === "B" ? cardsHalf("B") : controlHalf("B")}
        </>
      )}
      </div>
    </div>
  );
}

function launchText(entry: NextUpEntry): string {
  const launch = countdown(entry.beatsToPress);
  return [launch.lead, launch.count, launch.unit].filter(Boolean).join(" ");
}
