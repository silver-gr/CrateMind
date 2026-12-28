/** «Μετά το A»: how well each track follows the one that plays, for the list's column and the line between the decks. */
import { useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from "react";
import { api } from "../../lib/api";
import { ANALYSIS_FINISHED, BPM_UPDATED } from "../../lib/bpmUpdates";
import { translateRecommendationReason } from "../../lib/labels";
import { getDeckPlayState, subscribeDeckPlayState } from "../../lib/lastPlayingDeck";
import { METADATA_IMPORTED } from "../../lib/metadataImport";
import { liveAnchor, resolveAnchor, type NextUpAnchor } from "../../lib/nextUp";
import { PLAY_LOGGED } from "../../lib/playHistory";
import { usePlayer, type DeckId } from "../../lib/player";
import { PROFILE_UPDATED } from "../../lib/profileUpdates";
import type { FitScore } from "../../lib/types";

/** The track that counts and its deck: the playing one, of two the one that started last, once it stays; else a loaded one. */
export type Reference = { id: number; deck: DeckId };
/** `ready`: every track of the list has its answer for this reference. */
export interface Fit { scores: ReadonlyMap<number, FitScore>; ready: boolean }

/** A deck that starts beside one that plays counts only once it has played for so long: a tap on CUE is a start too, and every change of
 *  the track that counts asks for the numbers of the whole list. */
const STAYS_MS = 2000;
/** The deck that started beside the other and does not count yet; one answer and one timer for everyone who asks. */
let early: DeckId | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
let leave: (() => void) | undefined;
const readers = new Set<() => void>();
const getEarly = () => early;
function setEarly(deck: DeckId | null): void { early = deck; readers.forEach(read => read()); }
function subscribeEarly(read: () => void): () => void {
  if (readers.size === 0) leave = subscribeDeckPlayState(() => {
    const { playing, lastStarted } = getDeckPlayState();
    clearTimeout(timer);
    setEarly(playing.A && playing.B ? lastStarted : null);
    if (early) timer = setTimeout(() => setEarly(null), STAYS_MS);
  });
  readers.add(read);
  return () => {
    readers.delete(read);
    if (readers.size > 0) return;
    leave?.();
    clearTimeout(timer);
    early = null;
  };
}

/** The deck that played last counts on through a pause, for everyone who asks and as long as its track stays on it. */
let played: NextUpAnchor | null = null;
let reference: Reference | null = null;
function referenceOf(ids: Record<DeckId, number | null>): Reference | null {
  const { playing, lastStarted } = getDeckPlayState();
  played = resolveAnchor(liveAnchor({ playing, lastStarted: early === "A" ? "B" : early === "B" ? "A" : lastStarted }, ids), played, ids);
  const deck = played?.from ?? (ids.A !== null ? "A" : "B"), id = ids[deck];
  if (id === null) reference = null;
  else if (reference?.id !== id || reference.deck !== deck) reference = { id, deck };
  return reference;
}

/** The same object while neither the track nor its deck changes. */
export function useReference(): Reference | null {
  const { slots } = usePlayer();
  useSyncExternalStore(subscribeDeckPlayState, getDeckPlayState, getDeckPlayState);
  useSyncExternalStore(subscribeEarly, getEarly, getEarly);
  return referenceOf({ A: slots.A.track?.id ?? null, B: slots.B.track?.id ?? null });
}
export function resetReferenceForTests(): void { clearTimeout(timer); played = reference = early = null; }

const PAIR_NOTE = "cratemind:pair-note";
/** What moves a number: the tracks written on, or null when the event names none and it may be any. The events of one moment come as one. */
function onNews(hear: (ids: ReadonlySet<number> | null) => void): () => void {
  let ids: Set<number> | null = new Set(), told = true;
  const add = (event: Event) => {
    const id = (event as CustomEvent<{ trackId?: number } | null>).detail?.trackId;
    if (id === undefined) ids = null; else ids?.add(id);
    if (!told) return;
    told = false;
    queueMicrotask(() => { const now = ids; ids = new Set(); told = true; hear(now); });
  };
  const types = [PROFILE_UPDATED, BPM_UPDATED, PAIR_NOTE, ANALYSIS_FINISHED, METADATA_IMPORTED];
  for (const type of types) window.addEventListener(type, add);
  return () => { for (const type of types) window.removeEventListener(type, add); };
}

interface Scores { of: number | null; scores: ReadonlyMap<number, FitScore>; failed: boolean }
const NO_SCORES: Scores = { of: null, scores: new Map(), failed: false };
const sameScore = (a: FitScore | undefined, b: FitScore) => a?.match === b.match && a.score === b.score && a.bpm_delta_pct === b.bpm_delta_pct;

/** The numbers after one reference: one request at a time, only for the tracks that have none or an old one. */
class Scorer {
  private state = NO_SCORES;
  /** Tracks that were asked for; one without a number (the reference itself, its copies, a missing file) is answered too. */
  private answered = new Set<number>();
  private wanted = new Set<number>();
  private out: { request: AbortController; ids: ReadonlySet<number> } | null = null;
  private list: readonly number[] = [];
  private readonly listeners = new Set<() => void>();
  readonly subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  readonly get = () => this.state;
  private publish(next: Partial<Scores>) { this.state = { ...this.state, ...next }; this.listeners.forEach(listener => listener()); }

  knows(ids: readonly number[]): boolean { return ids.every(id => this.answered.has(id)); }

  /** Another reference ends the request of the last one. */
  aim(of: number | null, list: readonly number[]) {
    this.list = list;
    if (of !== this.state.of) {
      this.out?.request.abort();
      this.out = null;
      this.answered = new Set();
      this.wanted = new Set();
      this.publish({ ...NO_SCORES, of });
    }
    for (const id of list) if (!this.answered.has(id) && !this.out?.ids.has(id)) this.wanted.add(id);
    this.ask();
  }

  /** The numbers stay until the new ones are here. */
  again(ids: Iterable<number> | null) {
    if (ids === null) this.wanted = new Set(this.list);
    else for (const id of ids) if (this.answered.has(id) || this.out?.ids.has(id)) this.wanted.add(id);
    this.ask();
  }

  private ask() {
    const { of } = this.state;
    if (this.out || of === null || this.wanted.size === 0) return;
    const ids = this.wanted, request = new AbortController();
    this.wanted = new Set();
    this.out = { request, ids };
    api.scoreTracks(of, [...ids], false, request.signal).then(({ items }) => {
      if (request.signal.aborted) return;
      this.out = null;
      const fresh = new Map(items.map(item => [item.track_id, item])), scores = new Map(this.state.scores);
      let changed = false, first = false;
      for (const id of ids) {
        const item = fresh.get(id);
        if (item ? !sameScore(scores.get(id), item) : scores.has(id)) { changed = true; if (item) scores.set(id, item); else scores.delete(id); }
        if (!this.answered.has(id)) { first = true; this.answered.add(id); }
      }
      if (changed) this.publish({ scores, failed: false });
      else if (first || this.state.failed) this.publish({ failed: false });
      this.ask();
    }, () => {
      if (request.signal.aborted) return;
      this.out = null;
      // Asked again with whatever is asked next, never by itself.
      for (const id of ids) this.wanted.add(id);
      this.publish({ failed: true });
    });
  }
}

/** The numbers of the list's tracks, those of a folded group too. A rating asks for one track, a play for the two on the decks. */
export function useFit(ref: Reference | null, ids: readonly number[]): Fit & { failed: boolean } {
  const { getSlots } = usePlayer();
  const [scorer] = useState(() => new Scorer());
  const state = useSyncExternalStore(scorer.subscribe, scorer.get, scorer.get);
  const of = ref?.id ?? null;
  useLayoutEffect(() => scorer.aim(of, ids), [of, ids]);
  useEffect(() => {
    const off = onNews(now => scorer.again(now?.has(scorer.get().of!) ? null : now));
    const onPlay = () => { const { A, B } = getSlots(); scorer.again([A.track?.id, B.track?.id].filter(id => id !== undefined)); };
    window.addEventListener(PLAY_LOGGED, onPlay);
    return () => { off(); window.removeEventListener(PLAY_LOGGED, onPlay); scorer.aim(null, []); };
  }, []);
  return useMemo(() => {
    const mine = state.of === of;
    return { scores: mine ? state.scores : NO_SCORES.scores, ready: mine && of !== null && scorer.knows(ids), failed: mine && state.failed };
  }, [state, of, ids]);
}

/** J and K run past a row faster than this. */
const PAIR_MS = 300;
type PairFit = { match: number | null; reasons: string[] };
/** One pair, with its reasons in Greek; null until it is known. */
export function usePairFit(from: { id: number } | null, to: { id: number } | null): PairFit | null {
  const a = from?.id ?? null, b = to?.id ?? null;
  const [found, setFound] = useState<{ a: number; b: number; fit: PairFit } | null>(null);
  const [news, setNews] = useState(0);
  useEffect(() => {
    if (a === null || b === null || a === b) return;
    const request = new AbortController();
    const timer = setTimeout(() => {
      api.scoreTracks(a, [b], true, request.signal).then(({ items: [item] }) => {
        if (!request.signal.aborted) setFound({ a, b, fit: { match: item?.match ?? null, reasons: (item?.reasons ?? []).map(translateRecommendationReason) } });
      }, () => {});
    }, PAIR_MS);
    return () => { clearTimeout(timer); request.abort(); };
  }, [a, b, news]);
  useEffect(() => onNews(ids => { if (ids === null || ids.has(a!) || ids.has(b!)) setNews(n => n + 1); }), [a, b]);
  return found?.a === a && found.b === b ? found.fit : null;
}
