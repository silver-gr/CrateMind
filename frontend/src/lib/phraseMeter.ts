// «Μετρητής φράσεων» (Settings › Decks › «Mixer», off by default): a panel under the decks' facts row, one row per deck (A
// over B): its «ΦΡΑΣΗ» press and ±1 bar arrows, a ruler of its phrase blocks in their parts' colours round one playhead line
// (lib/phraseRuler.ts), the part it plays and the bar inside it («Εισαγωγή · 9/16»), and beside both rows whether the two decks
// change part together. What the text shows is `buildMeter`; components/PhraseMeterStrip.tsx draws it and the rulers.
import { MAIN_MIN_HEIGHT, TOP_BAR_HEIGHT, deckViewHeight, type DeckViewLayout, type DeckViewMode } from "./deckView";
import { planSync } from "./deckSync";
import type { MixDeck } from "./mixPoint";
import { PHRASE_FALLBACK_BARS, moveBars, phraseAligned, phraseMap, phraseMoveText, phraseSpot, phraseWhyText } from "./phraseSync";
import { liveIo, phraseNudgeWhy, readPhraseSync, type PhraseIo } from "./phraseSyncActions";
import type { DeckId } from "./player";
import type { DeckTransport } from "./mix/deckTransport";
import { keptStructure, type KeptStructure } from "./trackStructureStore";

/** 4 px under the facts row, then a 48 px box: a 1 px border round two 21 px rows 4 px apart. */
export const PHRASE_METER_HEIGHT = 52;
/** Each deck's row inside the box, and the gap between the two. */
export const PHRASE_METER_ROW = 21, PHRASE_METER_GAP = 4;
/** The rulers' cadence while a deck plays (30 draws a second); at rest they are drawn only when something changed. */
export const RULER_DRAW_MS = 33;
/** The panel's text is read this often. */
export const METER_READ_MS = 250;

/** Whether the row fits: only with the lanes or their headers shown, and only when the page keeps its least height. */
export function phraseMeterFits(windowHeight: number, dockHeight: number, mode: DeckViewMode, laneHeight: number, blocks = false, layout: DeckViewLayout = "lanes"): boolean {
  return (mode === "full" || mode === "headers")
    && windowHeight - dockHeight - TOP_BAR_HEIGHT - MAIN_MIN_HEIGHT - deckViewHeight(mode, laneHeight, blocks, layout) >= PHRASE_METER_HEIGHT;
}

export const PHRASE_METER_LABEL = "Μετρητής φράσεων";
export const PHRASE_METER_HELP = `Με δύο decks, ένα πλαίσιο κάτω από τα στοιχεία των decks, μία γραμμή για κάθε deck (το A πάνω από το B). Ο χάρακας κάθε deck δείχνει 32 bars γύρω από μία κοινή γραμμή αναπαραγωγής, στη θέση που έχει και στις μεγάλες κυματομορφές: τις φράσεις του, στο χρώμα του μέρους τους, και μια γραμμή σε κάθε bar. Δίπλα, το μέρος που παίζει και σε ποιο bar του βρίσκεται («Εισαγωγή · 9/16»), και στην άκρη αν τα δύο decks αλλάζουν μέρος μαζί («ΦΡΑΣΗ ✓»). Το «ΦΡΑΣΗ» ενός deck κάνει Sync και το μετακινεί ώστε η αλλαγή μέρους του να πέσει πάνω στου άλλου· τα βέλη το πάνε 1 bar πίσω ή μπροστά. Δουλεύει όταν παίζουν και τα δύο decks ή όταν είναι και τα δύο σε παύση. Όταν το deck παίζει με το fader του ανοιχτό, το άλμα ακούγεται. Το build-up μετριέται μαζί με το μέρος πριν από αυτό, ως το drop, οπότε τα bars μπορεί να διαφέρουν από το «14/16 · Drop» ή το «N bars → μέρος» της γραμμής από πάνω. Όπου η δομή δεν είναι σίγουρη, μετρά φράσεις των ${PHRASE_FALLBACK_BARS} bars και ο χάρακας δείχνει μόνο τα bars. Εμφανίζεται όταν χωράει στο ύψος του παραθύρου· το «Sync φράσης» υπάρχει πάντα στο μενού του deck.`;
export const PHRASE_UNSURE_TIP = `Η δομή δεν είναι σίγουρη: μετρώ φράσεις των ${PHRASE_FALLBACK_BARS} bars`;

export type MeterSide = {
  spot: { name: string; bar: number; bars: number; level: "sections" | "phrases"; nextName: string } | null;
  press: { ok: true; bars: number; title: string } | { ok: false; title: string };
  nudgeOff: boolean;
  lit: boolean;
};
export type MeterView = { A: MeterSide | null; B: MeterSide | null; centre: "yes" | "no" | null };

const otherOf = (deck: DeckId): DeckId => (deck === "A" ? "B" : "A");
const loaded = (t: DeckTransport | null): t is DeckTransport & { trackId: number } => t != null && t.trackId !== null;
/** One deck as the phrase maths reads it, at its playhead now. */
const mixDeck = (t: DeckTransport & { trackId: number }, io: PhraseIo): MixDeck =>
  ({ grid: t.grid, bpm: t.bpm, position: t.position(), duration: t.duration, structure: io.structure(t.trackId) });

function side(deck: DeckId, io: PhraseIo): MeterSide | null {
  const t = io.transport(deck);
  if (!loaded(t)) return null;
  const other = otherOf(deck);
  const d = mixDeck(t, io);
  const map = phraseMap(d);
  const at = typeof map === "string" ? "end" : phraseSpot(map, d.position);
  const spot = at === "end" ? null
    : { name: at.name, bar: at.bar, bars: at.bars, level: at.level, nextName: at.nextName };
  const r = readPhraseSync(deck, io);
  const press: MeterSide["press"] = r.ok
    ? { ok: true, bars: moveBars(r.move, r.fold), title: r.aligned ? phraseWhyText("aligned", deck, other) : phraseMoveText(r.move, r.fold, deck, other) }
    : { ok: false, title: phraseWhyText(r.why, deck, other, r) };
  return { spot, press, nudgeOff: phraseNudgeWhy(deck, io) !== null, lit: r.ok && r.aligned && io.locked() === deck };
}

/** What the row shows now. The centre: whether the decks change part together, when both are loaded and both play or both are paused. */
export function buildMeter(io: PhraseIo = liveIo): MeterView {
  const view: MeterView = { A: side("A", io), B: side("B", io), centre: null };
  const a = io.transport("A"), b = io.transport("B");
  if (!loaded(a) || !loaded(b) || a.playing !== b.playing) return view;
  const own: DeckId = io.locked() ?? "B", ref = otherOf(own);
  const ownSource = io.source(own), refSource = io.source(ref);
  if (!ownSource || !refSource) return view;
  const plan = planSync(ownSource, refSource);
  if (!plan.ok) return view;
  const decks = { A: mixDeck(a, io), B: mixDeck(b, io) };
  const aligned = phraseAligned(decks[own], decks[ref], plan.fold);
  view.centre = aligned === null ? null : aligned ? "yes" : "no";
  return view;
}

/** Two equal views give one key: the strip draws only when the key changes. */
export const meterKey = (view: MeterView) => JSON.stringify(view);

/**
 * The panel's io: `base` with each deck's structure kept as the decks keep it (`keptStructure`): while the store asks again
 * for a track on a deck (an analysis ended), its last structure stays; a track no longer on a deck is forgotten by `prune`
 * (each read), so a new track never shows an old structure.
 */
export function keptStructureIo(base: PhraseIo = liveIo): PhraseIo & { prune(): void } {
  const kept = new Map<number, KeptStructure>();
  return {
    ...base,
    structure(trackId) {
      const next = keptStructure(kept.get(trackId) ?? null, trackId, base.structure(trackId));
      if (next.kept) kept.set(trackId, next.kept); else kept.delete(trackId);
      return next.value;
    },
    prune() {
      const on = new Set((["A", "B"] as const).map(d => base.transport(d)?.trackId ?? null));
      for (const id of [...kept.keys()]) if (!on.has(id)) kept.delete(id);
    },
  };
}

/**
 * The rulers' clock while a deck plays: a RULER_DRAW_MS interval runs only while `playing()` (checked whenever the play
 * state changes), and each beat draws unless the page is hidden. No animation frames.
 */
export function rulerClock(deps: {
  playing(): boolean; subscribe(listener: () => void): () => void; hidden(): boolean; draw(): void;
  setInterval(fn: () => void, ms: number): unknown; clearInterval(handle: unknown): void;
}): () => void {
  let timer: unknown = null;
  const follow = () => {
    if (deps.playing()) {
      if (timer === null) timer = deps.setInterval(() => { if (!deps.hidden()) deps.draw(); }, RULER_DRAW_MS);
    } else if (timer !== null) {
      deps.clearInterval(timer);
      timer = null;
    }
  };
  const unsubscribe = deps.subscribe(follow);
  follow();
  return () => {
    unsubscribe();
    if (timer !== null) deps.clearInterval(timer);
    timer = null;
  };
}
