import { BLOCKS_MISSING_TEXT } from "../../components/PhraseBlockRow";
import type { StripBracket } from "../../components/structure/PartStrip";
import type { BeatGrid } from "../beatGrid";
import { partChips, type PartChip } from "../partStrip";
import type { DeckId } from "../player";
import type { TrackStructure } from "../trackStructure";
import { PAIR_COPY } from "../transitions/brackets";
import type { Track } from "../types";
import { canSkip, inTransitionWindow, otherDeck, type MixSession } from "./mixSession";

export const MIX_VIEW_READ_MS = 250;
export const MIX_VIEW_COPY = {
  title: "Προβολή μίξης",
  now: "τώρα",
  next: "επόμενο",
  mixNow: "Μίξη τώρα",
  mixNowTip: "Μετάβαση στο επόμενο track από την επόμενη μπάρα",
  mixing: "Μίξη σε εξέλιξη",
  cutWhy: "Cut στο τέλος του track: η μίξη δεν ξεκινά νωρίτερα.",
  empty: "Δεν παίζει μίξη. Εδώ φαίνεται ένα set που παίζει ως μίξη ή το Automix.",
  loading: "Φόρτωση μίξης…",
  noNext: "Δεν υπάρχει επόμενο track.",
  seeking: "Ψάχνω το επόμενο track…",
  loadingNext: "Φορτώνει το επόμενο track…",
  edit: "Επεξεργασία μετάβασης",
  setLocked: "Αλλάζει στην «Επεξεργασία μετάβασης» του set.",
  listLocked: "Στην αυτόματη μίξη τα σημεία δεν αλλάζουν.",
  ...PAIR_COPY,
} as const;

export type DeckSnap = {
  trackId: number | null;
  grid: BeatGrid | null;
  duration: number;
  ready: boolean;
  playing: boolean;
  positionS: number;
};

type DeckSnaps = Record<DeckId, DeckSnap | null>;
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

export const showsMixViewSession = (s: MixSession): boolean =>
  s.mode !== "preview" && s.status !== "idle" && s.status !== "stopping";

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
  incoming: boolean, mixing: boolean, window: MixSession["window"], locked: string): MixViewRow {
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
  if (window == null || (incoming && window.provisional)) return row;

  const startS = Math.max(0, Math.min(duration, incoming ? window.inStartS : window.outStartS));
  const endS = Math.max(0, Math.min(duration, incoming ? window.inEndS : window.outEndS));
  if (endS > startS) row.band = { start: startS / duration, end: endS / duration };
  if (chips.every(chip => chip.bars > 0)) {
    row.bracket = incoming
      ? { kind: "start", atS: startS, label: PAIR_COPY.inStart, locked }
      : { kind: "end", atS: endS, label: PAIR_COPY.outEnd, locked };
  }
  return row;
}

export type MixViewModel = ReturnType<typeof mixViewModel>;

export function mixViewModel({ s, now, outPlaying, decks, structures, chips }: {
  s: MixSession;
  now: number;
  outPlaying: boolean;
  decks: DeckSnaps;
  structures: Pair<TrackStructure | null | undefined>;
  chips?: Pair<readonly PartChip[]>;
}) {
  const pair = mixViewPair(s, decks);
  if (!pair.playing) return { state: "empty" as const };

  const mixing = inTransitionWindow(s, now);
  const state = mixing ? "mixing" : s.status === "armed" ? "armed" : s.status === "loading" ? "loading" : "playing";
  const locked = s.setId === null ? MIX_VIEW_COPY.listLocked : MIX_VIEW_COPY.setLocked;
  const window = pair.next ? s.window : null;
  const playing = makeRow(pair.playing, structures.playing, chips?.playing, false, mixing, window, locked);
  const next = pair.next ? makeRow(pair.next, structures.next, chips?.next, true, mixing, window, locked) : null;
  const linkSpan = playing.bracket && next?.bracket
    ? { from: playing.bracket.atS / playing.duration, to: next.bracket.atS / next.duration }
    : null;
  const progress = mixing && window?.kind === "mix" && window.windowAudioS > 0 && s.transitionAt != null
    ? clampShare((now - s.transitionAt) / window.windowAudioS) : null;

  return {
    state, playing, next, linkSpan, progress,
    nextMessage: s.endless ? MIX_VIEW_COPY.seeking : MIX_VIEW_COPY.noNext,
    covers: s.queue.slice(s.index + 1, s.index + 4).map(entry => entry.track),
    canEdit: s.setId !== null && next != null,
    ...mixNowState(s, now, outPlaying),
  } as const;
}
