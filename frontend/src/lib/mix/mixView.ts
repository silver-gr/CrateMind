import { useSyncExternalStore } from "react";
import { BLOCKS_MISSING_TEXT } from "../../components/PhraseBlockRow";
import type { StripBracket } from "../../components/structure/PartStrip";
import { barsBetween } from "../barsFromPlayhead";
import { partChips, type PartChip } from "../partStrip";
import type { DeckId } from "../player";
import { formatClock, type TrackStructure } from "../trackStructure";
import { PAIR_COPY } from "../transitions/brackets";
import type { Track } from "../types";
import { LIVE_READ_MS, liveMark, liveSession, type LiveDeck } from "./liveBrackets";
import {
  canSkip, getMixSession, inTransitionWindow, otherDeck, subscribeMix, type MixSession, type PlannedWindow,
} from "./mixSession";

export const MIX_VIEW_READ_MS = LIVE_READ_MS;
export const MIX_VIEW_COPY = {
  title: "Προβολή μίξης",
  now: "τώρα",
  mixNow: "Μίξη τώρα",
  mixNowTip: "Μετάβαση στο επόμενο track από την επόμενη μπάρα",
  mixing: "Μίξη σε εξέλιξη",
  cutWhy: "Cut στο τέλος του track: η μίξη δεν ξεκινά νωρίτερα.",
  loading: "Φόρτωση μίξης…",
  noNext: "Δεν υπάρχει επόμενο track.",
  seeking: "Ψάχνω το επόμενο track…",
  loadingNext: "Φορτώνει το επόμενο track…",
  edit: "Επεξεργασία μετάβασης",
  ...PAIR_COPY,
} as const;

export type DeckSnap = LiveDeck;

type DeckSnaps = Record<DeckId, DeckSnap | null>;
type LiveRowContext = { s: MixSession; now: number; decks: DeckSnaps; saving: boolean };
type Pair<T> = { playing: T; next: T };
type RowInput = { track: Track; deck: DeckId; snapshot: DeckSnap | null; duration: number };
type Span = { start: number; end: number };

export type MixViewRow = {
  track: Track;
  deck: DeckId;
  duration: number;
  chips: readonly PartChip[];
  message: string | null;
  positionS: number | null;
  bracket: StripBracket | null;
  band: Span | null;
};

export const showsMixViewSession = liveSession;

/** The strip's height: 4 px over a 48 px box (a 1 px border and 3 px round two 20 px rows). */
export const MIX_STRIP_HEIGHT = 52;

/** The strip shows while a set mix or Automix has, or seeks, a next track; it folds on a set's last track. */
export const mixStripShown = (s: MixSession): boolean => liveSession(s) && (s.queue[s.index + 1] != null || s.endless);
const stripShownNow = () => mixStripShown(getMixSession());
export const useMixStripShown = (): boolean => useSyncExternalStore(subscribeMix, stripShownNow, stripShownNow);

/** A box on the strip's axis: its left edge and width as shares of the axis (either may fall outside 0…1). */
export type AxisBox = { left: number; width: number };
export type MixStripAxis = {
  startS: number;
  endS: number;
  /** The outgoing track, whole, from its 0:00. */
  out: AxisBox;
  /** The incoming track, whole, its `inStartS` on `outStartS`; null while the window is provisional. */
  in: AxisBox | null;
  /** The shared bars; null for a cut or while provisional. */
  overlap: AxisBox | null;
  /** `]` and `[` on the axis, and the times they stand on in their own tracks. */
  exit: number;
  entry: number;
  exitS: number;
  entryS: number;
  /** A time of the outgoing track as a share of the axis. */
  x(t: number): number;
};

/**
 * One time line in the outgoing track's seconds: two spans before the window (at least 30 s each) and one after it,
 * the incoming track scaled by the window's two lengths so its `[` stands under the window's start.
 */
export function mixStripAxis(w: PlannedWindow | null | undefined, outDuration: number, inDuration: number): MixStripAxis | null {
  if (!w || !(outDuration > 0 && Number.isFinite(outDuration))) return null;
  const outSpan = w.outEndS - w.outStartS;
  const inSpan = w.inEndS - w.inStartS;
  const span = Math.max(outSpan, 30);
  const startS = w.outStartS - 2 * span;
  const endS = w.outEndS + span;
  const length = endS - startS;
  const x = (t: number) => (t - startS) / length;
  const box = (fromS: number, seconds: number): AxisBox => ({ left: x(fromS), width: seconds / length });
  const scale = outSpan > 0 && inSpan > 0 ? outSpan / inSpan : 1;
  const incoming = w.provisional || !(inDuration > 0 && Number.isFinite(inDuration))
    ? null : box(w.outStartS - w.inStartS * scale, inDuration * scale);
  const overlap = w.kind === "cut" || w.provisional || !(outSpan > 0) ? null : box(w.outStartS, outSpan);
  return {
    startS, endS, x, out: box(0, outDuration), in: incoming, overlap,
    exit: x(w.outEndS), entry: x(w.outStartS), exitS: w.outEndS, entryS: w.inStartS,
  };
}

export type MixStripCaption = { title: string; detail: string };

/** «Μίξη A → B» over «σε 44 bars · 32 μαζί», from the playing deck's own transport sample. */
function stripCaption(s: MixSession, w: PlannedWindow | null, hasNext: boolean, mixing: boolean,
  snapshot: DeckSnap | null, outPositionS: number | null, nextMessage: string): MixStripCaption {
  const cut = w?.kind === "cut" || s.forceCut;
  const title = mixing ? MIX_VIEW_COPY.mixing : `${cut ? "Cut" : "Μίξη"} ${s.currentDeck} → ${otherDeck(s.currentDeck)}`;
  if (!w) return { title, detail: hasNext ? MIX_VIEW_COPY.loading : nextMessage };
  if (w.provisional) return { title, detail: MIX_VIEW_COPY.loadingNext };
  if (outPositionS == null || !snapshot) return { title, detail: MIX_VIEW_COPY.loading };
  const { grid } = snapshot;
  let when: string;
  if (grid) {
    const bars = barsBetween(grid, outPositionS, w.outStartS);
    const text = bars <= 0 ? MIX_VIEW_COPY.now : `σε ${bars} ${bars === 1 ? "bar" : "bars"}`;
    when = bars > 0 && grid.estimated && !grid.overridden ? `≈ ${text}` : text;
  } else {
    const seconds = (w.outStartS - outPositionS) / (snapshot.rate > 0 ? snapshot.rate : 1);
    when = seconds <= 0 ? MIX_VIEW_COPY.now : `σε ${formatClock(seconds)}`;
  }
  return { title, detail: cut ? when : `${when} · ${w.bars} μαζί` };
}

/** The queue identifies each row. A freed deck can still report the last track after a hand-over. */
export function mixViewPair(s: MixSession, decks: DeckSnaps): Pair<RowInput | null> {
  function row(index: number, deck: DeckId): RowInput | null {
    const entry = s.queue[index];
    if (!entry) return null;
    const snap = decks[deck];
    const snapshot = snap?.trackId === entry.trackId ? snap : null;
    // Until the source is ready the media duration can still belong to the previous source.
    const duration = snapshot?.ready && snapshot.duration > 0 ? snapshot.duration : entry.track.duration ?? 0;
    return { track: entry.track, deck, snapshot, duration };
  }
  if (!showsMixViewSession(s)) return { playing: null, next: null };
  return { playing: row(s.index, s.currentDeck), next: row(s.index + 1, otherDeck(s.currentDeck)) };
}

export function mixNowState(s: MixSession, now: number, outPlaying: boolean) {
  const ordinaryCut = s.window?.kind === "cut" && !s.forceCut;
  return {
    canMixNow: !ordinaryCut && canSkip(s, now, outPlaying),
    mixNowTip: ordinaryCut ? MIX_VIEW_COPY.cutWhy : MIX_VIEW_COPY.mixNowTip,
  };
}

const EMPTY_CHIPS: readonly PartChip[] = [];
const clampShare = (value: number) => Math.max(0, Math.min(1, value));

function makeRow(input: RowInput, structure: TrackStructure | null | undefined, prepared: readonly PartChip[] | undefined,
  incoming: boolean, mixing: boolean, live: LiveRowContext | null): MixViewRow {
  const { track, deck, snapshot, duration } = input;
  const row: MixViewRow = { track, deck, duration, chips: EMPTY_CHIPS, message: null, positionS: null, bracket: null, band: null };
  if (!snapshot) return { ...row, message: incoming ? MIX_VIEW_COPY.loadingNext : MIX_VIEW_COPY.loading };
  if (structure === undefined) return row;
  if (structure === null) return { ...row, message: BLOCKS_MISSING_TEXT.structure };
  const { grid } = snapshot;
  if (!grid) return { ...row, message: BLOCKS_MISSING_TEXT.grid };

  const chips = prepared ?? partChips(structure, grid, duration);
  if (!chips.length || !(duration > 0 && Number.isFinite(duration))) return row;
  row.chips = chips;
  if (snapshot.ready && snapshot.playing && (!incoming || mixing)) row.positionS = snapshot.positionS;
  const mark = live && liveMark({ ...live, deck, trackId: track.id, chips });
  row.bracket = mark?.bracket ?? null;
  if (mark?.band) {
    const start = clampShare(mark.band.startS / duration);
    const end = clampShare(mark.band.endS / duration);
    if (end > start) row.band = { start, end };
  }
  return row;
}

export type MixViewModel = ReturnType<typeof mixViewModel>;

export function mixViewModel({ s, now, outPlaying, decks, structures, chips, saving = false }: {
  s: MixSession;
  now: number;
  outPlaying: boolean;
  decks: DeckSnaps;
  structures: Pair<TrackStructure | null | undefined>;
  chips?: Pair<readonly PartChip[]>;
  saving?: boolean;
}) {
  const pair = mixViewPair(s, decks);
  if (!pair.playing) return { state: "empty" as const };

  const mixing = inTransitionWindow(s, now);
  const state = mixing ? "mixing" : s.status === "armed" ? "armed" : s.status === "loading" ? "loading" : "playing";
  const window = pair.next ? s.window : null;
  const live = pair.next ? { s, now, decks, saving } : null;
  const playing = makeRow(pair.playing, structures.playing, chips?.playing, false, mixing, live);
  const next = pair.next ? makeRow(pair.next, structures.next, chips?.next, true, mixing, live) : null;
  const progress = mixing && window?.kind === "mix" && window.windowAudioS > 0 && s.transitionAt != null
    ? clampShare((now - s.transitionAt) / window.windowAudioS) : null;

  const nextMessage = s.endless ? MIX_VIEW_COPY.seeking : MIX_VIEW_COPY.noNext;
  // The strip's line and caption read the playing deck's own sample: a row's position needs its structure too.
  const snapshot = pair.playing.snapshot;
  const outPositionS = snapshot?.ready ? snapshot.positionS : null;

  return {
    state, playing, next, progress, nextMessage,
    canEdit: s.setId !== null && next != null,
    ...mixNowState(s, now, outPlaying),
    pairKey: `${s.id}:${s.queue[s.index]?.trackId}:${s.queue[s.index + 1]?.trackId ?? ""}`,
    axis: mixStripAxis(window, playing.duration, next?.duration ?? 0),
    caption: stripCaption(s, window ?? null, pair.next != null, mixing, snapshot, outPositionS, nextMessage),
    outPositionS,
  } as const;
}
