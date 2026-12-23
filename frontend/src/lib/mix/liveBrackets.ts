import { useMemo, useSyncExternalStore } from "react";
import { toast } from "sonner";
import type { PartStripProps, StripBracket } from "../../components/structure/PartStrip";
import { api } from "../api";
import type { BeatGrid } from "../beatGrid";
import { partChips, type PartChip } from "../partStrip";
import type { DeckId } from "../player";
import { peekTrackStructure } from "../trackStructureStore";
import { bracketEdges, bracketWindow, PAIR_COPY } from "../transitions/brackets";
import { MIX_COPY } from "../transitions/copy";
import { snapWindow, type WindowState } from "../transitions/dualWaveform";
import { editorReducer, initEditor, savePayload } from "../transitions/editorState";
import { planTransition } from "../transitions/planner";
import { EARLY_BAR_S } from "../transitions/structurePlacement";
import type { SetTransition } from "../transitions/types";
import { deckTransportOf, type DeckTransport } from "./deckTransport";
import {
  dispatchMix, getMixSession, inTransitionWindow, laneOf, mixClock, mixOutPlaying, otherDeck, pairParams,
  useMixSession, type MixSession,
} from "./mixSession";

export const LIVE_EDGE_LEAD_S = 10;
export const LIVE_READ_MS = 250;
const LANDING_S = 0.001;

export type LiveDeck = {
  trackId: number | null;
  grid: BeatGrid | null;
  duration: number;
  ready: boolean;
  playing: boolean;
  positionS: number;
  rate: number;
};

function snapshot(transport: DeckTransport | null): LiveDeck | null {
  if (!transport) return null;
  const { trackId, grid, duration, ready, playing, rate } = transport;
  return { trackId, grid, duration, ready, playing, positionS: transport.position(), rate };
}

export function readLiveDeck(deck: DeckId, read = deckTransportOf): LiveDeck | null {
  return snapshot(read(deck));
}

export const liveSession = (s: MixSession): boolean =>
  s.mode !== "preview" && s.status !== "idle" && s.status !== "stopping";

type LiveDecks = Record<DeckId, LiveDeck | null>;
type LiveSample = { decks: LiveDecks; now: number; outPlaying: boolean };
type BracketKind = StripBracket["kind"];

function sameDeck(a: LiveDeck | null, b: LiveDeck | null): boolean {
  if (!a || !b) return a === b;
  return a.trackId === b.trackId && a.grid === b.grid && a.duration === b.duration && a.ready === b.ready
    && a.playing === b.playing && a.positionS === b.positionS && a.rate === b.rate;
}

const EMPTY_SAMPLE: LiveSample = { decks: { A: null, B: null }, now: 0, outPlaying: false };
let sample = EMPTY_SAMPLE;
let stopSampling: (() => void) | undefined;
const sampleListeners = new Set<() => void>();

function startSampling() {
  let timer: number | undefined;
  const read = () => {
    if (document.hidden) return;
    const decks = { A: readLiveDeck("A"), B: readLiveDeck("B") };
    const now = mixClock();
    const outPlaying = mixOutPlaying();
    if (sample.now === now && sample.outPlaying === outPlaying
      && sameDeck(sample.decks.A, decks.A) && sameDeck(sample.decks.B, decks.B)) return;
    sample = { decks, now, outPlaying };
    sampleListeners.forEach(listener => listener());
  };
  const stop = () => { window.clearInterval(timer); timer = undefined; };
  const onVisibilityChange = () => {
    if (document.hidden) stop();
    else if (timer === undefined) {
      read();
      timer = window.setInterval(read, LIVE_READ_MS);
    }
  };
  onVisibilityChange();
  document.addEventListener("visibilitychange", onVisibilityChange);
  return () => {
    stop();
    document.removeEventListener("visibilitychange", onVisibilityChange);
    sample = EMPTY_SAMPLE;
  };
}

function subscribeSample(listener: () => void) {
  sampleListeners.add(listener);
  if (sampleListeners.size === 1) stopSampling = startSampling();
  return () => {
    sampleListeners.delete(listener);
    if (sampleListeners.size === 0) {
      stopSampling?.();
      stopSampling = undefined;
    }
  };
}

const subscribeInactive = () => () => {};
const emptySample = () => EMPTY_SAMPLE;
const getSample = () => sample;

/** Both rows and the drawer share the same visible-page readings. */
export function useLiveSample(active: boolean): LiveSample {
  return useSyncExternalStore(active ? subscribeSample : subscribeInactive, active ? getSample : emptySample, emptySample);
}

export function useStableBrackets(bracket: StripBracket | null): readonly StripBracket[] | undefined {
  const key = bracket && JSON.stringify([bracket.kind, bracket.atS, bracket.locked, bracket.edges?.join(",")]);
  return useMemo(() => bracket ? [bracket] : undefined, [key]);
}

export const LIVE_COPY = {
  soon: "Η μετάβαση ξεκινά σε λίγα δευτερόλεπτα: τα σημεία της δεν αλλάζουν πια.",
  mixing: "Η μίξη είναι σε εξέλιξη.",
  skipped: "Μετά τη «Μίξη τώρα» τα σημεία δεν αλλάζουν.",
  plain: "Στην «Απλή αναπαραγωγή» τα σημεία δεν αλλάζουν.",
  cut: "Cut: δεν υπάρχει παράθυρο μίξης για να μετακινηθεί.",
  loading: "Το επόμενο track δεν είναι ακόμα έτοιμο.",
  listening: "Το επόμενο deck παίζει: τα σημεία δεν αλλάζουν τώρα.",
  paused: "Το deck που παίζει είναι σε παύση ή σε loop: τα σημεία δεν αλλάζουν τώρα.",
  saving: "Αποθήκευση στο set…",
  noRoom: "Η μετάβαση δεν χωράει σε άλλο σημείο.",
  refused: "Η μετάβαση δεν άλλαξε: το σημείο δεν ισχύει πια.",
  saveFailed: "Η μετάβαση άλλαξε για αυτό το παίξιμο, αλλά δεν αποθηκεύτηκε στο set.",
  thisPlay: "Η μετάβαση άλλαξε μόνο για αυτό το παίξιμο.",
} as const;

export type LiveMark = {
  kind: BracketKind;
  atS: number;
  band: { startS: number; endS: number } | null;
  bracket: StripBracket | null;
};

const readyFor = (deck: LiveDeck | null, id: number | undefined): deck is LiveDeck & { grid: BeatGrid } =>
  deck != null && deck.ready && deck.trackId === id && deck.grid != null && deck.duration > 0;
const withinLanding = (a: number, b: number) => Math.abs(a - b) <= LANDING_S;
const safeRate = (rate: number) => rate > 0 ? rate : 1;

export function liveMark({ s, now, deck, trackId, chips, decks, saving }: {
  s: MixSession; now: number; deck: DeckId; trackId: number | null;
  chips: readonly PartChip[]; decks: LiveDecks; saving: boolean;
}): LiveMark | null {
  const w = s.window;
  if (!liveSession(s) || w == null) return null;
  const from = s.queue[s.index]?.trackId;
  const to = s.queue[s.index + 1]?.trackId;
  const incoming = deck !== s.currentDeck;
  if (trackId !== (incoming ? to : from) || (incoming && w.provisional)) return null;

  const kind = incoming ? "start" : "end";
  const startS = incoming ? w.inStartS : w.outStartS;
  const endS = incoming ? w.inEndS : w.outEndS;
  const atS = incoming ? startS : endS;
  const band = endS > startS ? { startS, endS } : null;
  const mark: LiveMark = { kind, atS, band, bracket: null };
  if (!chips.length || chips.some(chip => chip.bars === 0)) return mark;

  const bracket = { kind, atS, label: incoming ? PAIR_COPY.inStart : PAIR_COPY.outEnd } as const;
  const lock = (locked: string): LiveMark => ({ ...mark, bracket: { ...bracket, locked } });
  const out = decks[s.currentDeck];
  const inn = decks[otherDeck(s.currentDeck)];
  if (inTransitionWindow(s, now)) return lock(LIVE_COPY.mixing);
  if (s.skipped) return lock(LIVE_COPY.skipped);
  if (s.plain) return lock(LIVE_COPY.plain);
  if (w.kind === "cut" || s.forceCut) return lock(LIVE_COPY.cut);
  if (w.provisional || !readyFor(out, from) || !readyFor(inn, to)) return lock(LIVE_COPY.loading);
  if (inn.playing) return lock(LIVE_COPY.listening);
  if (!out.playing || s.transitionAt == null) return lock(LIVE_COPY.paused);
  const rate = safeRate(out.rate);
  if (s.status === "armed" || s.transitionAt - now <= LIVE_EDGE_LEAD_S
    || (w.outStartS - out.positionS) / rate <= LIVE_EDGE_LEAD_S) return lock(LIVE_COPY.soon);
  if (saving) return lock(LIVE_COPY.saving);

  const edges = bracketEdges(kind, chips, w, { grid: out.grid, duration: out.duration, rate },
    { grid: inn.grid, duration: inn.duration, rate: w.rateIn ?? 1 }, out.positionS + LIVE_EDGE_LEAD_S * rate);
  // The planner's end can sit a few ulps off its chip edge, or a few ms when the next track's first bar line is just before
  // 0:00 (`recipeWindow`): the slider stands on the edge, so a step or a snap back to where it is moves nothing.
  const on = edges.find(edge => Math.abs(edge - atS) <= EARLY_BAR_S + LANDING_S) ?? atS;
  if (!edges.some(edge => edge !== on)) return lock(LIVE_COPY.noRoom);
  return { ...mark, bracket: { ...bracket, atS: on, edges } };
}

let liveSaving = false;
const savingListeners = new Set<() => void>();
function subscribeSaving(listener: () => void) {
  savingListeners.add(listener);
  return () => { savingListeners.delete(listener); };
}
const getSaving = () => liveSaving;
function setSaving(saving: boolean) {
  liveSaving = saving;
  savingListeners.forEach(listener => listener());
}

export const useLiveSaving = (): boolean => useSyncExternalStore(subscribeSaving, getSaving, getSaving);

type LiveIO = {
  session: typeof getMixSession;
  now: typeof mixClock;
  transport: typeof deckTransportOf;
  structure: typeof peekTrackStructure;
  dispatch: typeof dispatchMix;
  read: typeof api.getSetTransitions;
  save: typeof api.saveSetTransition;
  toast: Pick<typeof toast, "info" | "success" | "error">;
  emitRow: (row: SetTransition) => void;
};

const LIVE_IO: LiveIO = {
  session: getMixSession, now: mixClock, transport: deckTransportOf, structure: peekTrackStructure,
  dispatch: dispatchMix, read: api.getSetTransitions, save: api.saveSetTransition, toast,
  emitRow: row => window.dispatchEvent(new CustomEvent("cratemind:set-transition-row", { detail: row })),
};

export async function saveLiveWindow(setId: number, row: SetTransition, w: WindowState, io: LiveIO): Promise<void> {
  try {
    // Start from the server's row: the queue's copy lags an editor save whose reload never reached the mix, and
    // writing it back would undo that save's preset and curves.
    const fresh = await io.read(setId).then(
      list => list.find(t => t.from_track_id === row.from_track_id && t.to_track_id === row.to_track_id),
      () => undefined);
    // The planner's length is frozen first, as the editor does: a bracket never changes it, so «Αυτόματο» stays «Αυτόματο».
    const frozen = editorReducer(initEditor(fresh ?? row), { type: "setAnchors", outStartS: w.outStartS, inStartS: w.inStartS, bars: w.bars });
    const draft = editorReducer(frozen, { type: "window", outStartS: w.outStartS, bars: w.bars, inStartS: w.inStartS });
    const transition = await io.save(setId, savePayload(draft));
    io.dispatch({ type: "pairSaved", transition });
    io.emitRow(transition);
    io.toast.success(MIX_COPY.saved);
  } catch {
    io.toast.error(LIVE_COPY.saveFailed);
  } finally {
    setSaving(false);
  }
}

type SeenPair = { session: number; from: number; to: number };

export function moveLiveBracket(kind: BracketKind, atS: number, seen: SeenPair, io = LIVE_IO): string | null {
  // 1. Start over with the current pair, transports and structure.
  const s = io.session();
  const { from, to } = seen;
  const entry = s.queue[s.index];
  if (s.id !== seen.session || entry?.trackId !== from || s.queue[s.index + 1]?.trackId !== to) return LIVE_COPY.refused;
  const outDeck = s.currentDeck, inDeck = otherDeck(outDeck);
  const out = io.transport(outDeck), inn = io.transport(inDeck);
  const outgoing = snapshot(out), incoming = snapshot(inn);
  const decks = outDeck === "A" ? { A: outgoing, B: incoming } : { A: incoming, B: outgoing };
  const deck = kind === "end" ? outDeck : inDeck;
  const trackId = kind === "end" ? from : to;
  const structure = io.structure(trackId);
  if (structure === undefined) return LIVE_COPY.loading;
  const chips = partChips(structure, decks[deck]?.grid, decks[deck]?.duration ?? 0);
  const now = io.now();
  const bracket = liveMark({ s, now, deck, trackId, chips, decks, saving: liveSaving })?.bracket;
  const w = s.window;
  if (!bracket || w == null) return LIVE_COPY.refused;
  if (bracket.locked != null) return bracket.locked;

  // 2. Read the actual engine deadline for the current start.
  if (!out?.onEngine || !out.engine || !inn?.onEngine || !inn.engine) return LIVE_COPY.soon;
  const tCur = out.engine.timeOf(w.outStartS);
  // No time at all: a loop holds the playhead short of the start.
  if (tCur == null) return LIVE_COPY.paused;
  if (!(tCur - now > LIVE_EDGE_LEAD_S)) return LIVE_COPY.soon;

  // 3. Use a fresh edge, never the number the drag remembered; the edge the bracket stands on moves nothing.
  const edge = bracket.edges?.find(e => withinLanding(e, atS));
  if (edge === undefined) return LIVE_COPY.refused;
  if (withinLanding(edge, bracket.atS)) return null;

  // 4. Snap with the same bounds and unit that offered the edge.
  if (!out.grid || !inn.grid) return LIVE_COPY.refused;
  const outB = { grid: out.grid, duration: out.duration, rate: safeRate(out.rate) };
  const inB = { grid: inn.grid, duration: inn.duration, rate: w.rateIn ?? 1 };
  const snapped = snapWindow(bracketWindow(kind, edge, w, outB.grid), outB, inB, kind === "end" ? "bar" : "beat");

  // 5. The conductor's planner must keep both anchors, the landing edge and the length.
  const plan = planTransition(laneOf(out), laneOf(inn), {
    ...pairParams(s), out_anchor_s: snapped.outStartS, in_anchor_s: snapped.inStartS, bars: snapped.bars,
  });
  if (plan.kind !== "mix" || plan.bars !== snapped.bars || !withinLanding(plan.outStartS, snapped.outStartS)
    || !withinLanding(plan.inStartS, snapped.inStartS) || !withinLanding(kind === "end" ? plan.outEndS : plan.inStartS, edge)) {
    return LIVE_COPY.refused;
  }

  // 6. Check the real deadline for the newly planned start too, and that a loop does not hold back its end (the
  // conductor cannot arm a window whose end it cannot time).
  const tNew = out.engine.timeOf(plan.outStartS);
  if (tNew == null || out.engine.timeOf(plan.outEndS) == null) return LIVE_COPY.paused;
  if (!(tNew - now >= LIVE_EDGE_LEAD_S)) return LIVE_COPY.soon;

  // 7. Only persist an override the reducer accepted.
  const { outStartS, inStartS, bars } = plan;
  io.dispatch({ type: "override", session: s.id, now, from, to, outStartS, inStartS, bars });
  const accepted = io.session().override;
  if (accepted == null || accepted.from !== from || accepted.to !== to || accepted.outStartS !== outStartS
    || accepted.inStartS !== inStartS || accepted.bars !== bars) return LIVE_COPY.refused;
  if (s.setId === null) return null;
  if (entry.transition == null) return LIVE_COPY.thisPlay;
  setSaving(true);
  void saveLiveWindow(s.setId, entry.transition, plan, io);
  return null;
}

export function useLiveMark(deck: DeckId, trackId: number | null, chips: readonly PartChip[]): {
  mark: LiveMark | null; brackets: readonly StripBracket[] | undefined; onBracket: PartStripProps["onBracket"];
} {
  const s = useMixSession();
  const { decks, now } = useLiveSample(liveSession(s));
  const saving = useLiveSaving();
  const mark = liveMark({ s, now, deck, trackId, chips, decks, saving });
  const brackets = useStableBrackets(mark?.bracket ?? null);
  const from = s.queue[s.index]?.trackId, to = s.queue[s.index + 1]?.trackId;
  // Offered while locked too, so the strip keeps one focusable slider through a lock (a slider swapped for a mark
  // drops the focus to the page, where ←/→ seek the playing deck).
  const onBracket: PartStripProps["onBracket"] = mark?.bracket && from != null && to != null ? (kind, atS) => {
    const message = moveLiveBracket(kind, atS, { session: s.id, from, to });
    if (message !== null) LIVE_IO.toast.info(message);
  } : undefined;
  return { mark, brackets, onBracket };
}
