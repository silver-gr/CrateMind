import { ArrowLeftRight, ChevronLeft, ChevronRight, Disc3, DoubleTempo, Eject, HalfTempo, Hourglass, Lock, MessageQuestion, Music2, Pause, Repeat, RotateCcw, SkipForward, X } from "../icons";
import { KEY_SHIFT_ORDER, keyShiftLabel, keyShiftText, shiftedCode } from "../keyShift";
import type { DropVerdictTarget } from "../learnedDrops";
import { formatClock } from "../trackStructure";
import type { DeckId } from "../player";
import type { Track } from "../types";
import { SEPARATOR, tidy, type MenuEntry } from "./entries";
import { MENU_REASONS, trackMenuEntries, type TrackMenuContext } from "./trackMenu";

/** The trigger's pick for a deck area (`ActionContextMenu`): the whole area is the target. */
export const pickDeck = () => true as const;

/** The loop commands the facts row's buttons and the controller's AUTO LOOP row send (`cratemind:deck`). */
export type DeckLoopCommand = "loop-toggle" | "loop-half" | "loop-double" | "loop-section";

/**
 * A two-deck deck's loop and key lock, read when the menu opens. The single deck has neither: it plays on a plain
 * element at the track's own tempo, so its menu gets no `controls` and shows no entry that would do nothing.
 */
export interface DeckControls {
  looping: boolean;
  keylock: boolean;
  /** Why the loop cannot act now (the entries stay, disabled); null when it can. */
  loopReason: string | null;
  /** Why key lock cannot act now; null when it can. */
  keylockReason: string | null;
  loop(cmd: DeckLoopCommand): void;
  toggleKeylock(): void;
  /** «Τονικότητα» (key shift); left out, the menu has no such entry. */
  keyShift?: KeyShiftControls;
  /** «Loop στο μέρος»: the part at the playhead («Break · 16 bars»); null or left out: there is none. */
  sectionLoop?: string | null;
  /** «Sync φράσης» and the ±1 bar move; left out, the menu has no such entry. */
  phrase?: PhraseControls;
  /** «Στο τέλος του μέρους» («Ενέργειες στο τέλος του μέρους» on); left out, the menu has no such entry. */
  sectionEnd?: SectionEndControls;
  /** «Είναι drop;» («Drops που μαθαίνουν από εσένα» on); left out, the menu has no such entry. */
  dropVerdict?: DropVerdictControls;
}

/**
 * «Είναι drop;»: the main part the deck played when the menu opened (frozen then, so a click answers about the label the
 * owner saw, even if the playhead has moved on); null with its reason when there is none to answer about.
 */
export interface DropVerdictControls {
  target: DropVerdictTarget | null;
  /** Why there is nothing to answer about; null with a target. */
  reason: string | null;
  /** «Ναι» (true), «Όχι» (false) or «Χωρίς απάντηση» (null), for the frozen track and entrance. */
  answer(verdict: boolean | null): void;
}

export const DROP_VERDICT_REASONS = {
  noBass: "Εδώ δεν παίζει μπάσο",
  noStructure: "Το track δεν έχει μετρημένη δομή",
} as const;

export type SectionEndRowId = "pause" | "drop" | "break" | "bass" | "loop";
/** A deck's «Στο τέλος του μέρους» as the menu shows it, read when it opens (lib/preTriggerStore.ts `sectionEndState`). */
export interface SectionEndControls {
  /** Why the submenu cannot act now (it stays, disabled); null when it can. */
  reason: string | null;
  /** How many actions wait. */
  pending: number;
  rows: readonly { id: SectionEndRowId; label: string; checked: boolean; reason: string | null }[];
  run(id: SectionEndRowId): void;
  cancel(): void;
}

/** A deck's «Sync φράσης» as the menu shows it, read when it opens. */
export interface PhraseControls {
  /** Why the press cannot act now (the check stays, disabled); null when it can. */
  reason: string | null;
  /** Why the ±1 bar move cannot act now; null when it can. */
  nudgeReason: string | null;
  /** The two decks change part together and Sync holds this deck. */
  lit: boolean;
  sync(): void;
  nudge(bars: 1 | -1): void;
}

/** A deck's «Μετατόπιση τονικότητας» as the menu shows it: the shift now, the track's own key, and why it cannot act. */
export interface KeyShiftControls {
  /** Semitones, -2..+2. */
  shift: number;
  /** The track's shown key before the shift; null when it has none. */
  key: string | null;
  /** Why the shift cannot act now (the element fallback plays no transpose); null when it can. */
  reason: string | null;
  set(semitones: number): void;
}

export const DECK_REASONS = {
  transition: "σε μετάβαση",
  reload: "φόρτωσε ξανά το track",
  loading: "φορτώνει",
} as const;

/**
 * Why loop and key lock cannot act, by the rules the deck itself applies: a deck a transition owns drops the loop
 * commands, a deck on the element fallback (not on the stretch engine) can neither loop nor key lock (PitchStrip's
 * KEY is disabled then), and a loop waits for the engine to have the track decoded. Key lock is not held back by a
 * transition, as the on-screen KEY is not.
 */
export function deckControlReasons(transport: { onEngine: boolean; ready: boolean } | null, owned: boolean): { loop: string | null; keylock: string | null } {
  const reload = !transport?.onEngine ? DECK_REASONS.reload : null;
  return {
    loop: owned ? DECK_REASONS.transition : reload ?? (transport?.ready ? null : DECK_REASONS.loading),
    keylock: reload,
  };
}

/** «Loop» (on or off, over the part at the playhead, ÷2, ×2) and «Key lock», the facts row's loop group and the pitch strip's
 * KEY, then «Τονικότητα» and «Sync φράσης» when the deck gives them. */
function controlEntries(c: DeckControls): MenuEntry[] {
  return [
    {
      type: "sub", icon: Repeat, label: "Loop", disabled: c.loopReason !== null, reason: c.loopReason ?? undefined,
      entries: [
        { type: "check", icon: Repeat, label: "Loop ενεργό", checked: c.looping, onSelect: () => c.loop("loop-toggle") },
        {
          type: "item", icon: Repeat, label: c.sectionLoop ? `Loop στο μέρος: ${c.sectionLoop}` : "Loop στο μέρος",
          disabled: !c.sectionLoop, reason: c.sectionLoop ? undefined : "χωρίς μετρημένο μέρος εδώ", onSelect: () => c.loop("loop-section"),
        },
        { type: "item", icon: HalfTempo, label: "Μισό μήκος loop (÷2)", onSelect: () => c.loop("loop-half") },
        { type: "item", icon: DoubleTempo, label: "Διπλό μήκος loop (×2)", onSelect: () => c.loop("loop-double") },
      ],
    },
    ...(c.sectionEnd ? [sectionEndEntry(c.sectionEnd)] : []),
    { type: "check", icon: Lock, label: "Key lock", checked: c.keylock, disabled: c.keylockReason !== null, reason: c.keylockReason ?? undefined, onSelect: c.toggleKeylock },
    ...(c.keyShift ? [keyShiftEntry(c.keyShift)] : []),
    ...(c.phrase ? [phraseEntry(c.phrase)] : []),
    ...(c.dropVerdict ? [dropVerdictEntry(c.dropVerdict)] : []),
  ];
}

/**
 * «Είναι drop;»: the entrance and what the lane calls it now («Είσοδος μπάσου 2:31 · τώρα: Drop»), «Ναι, είναι drop» and
 * «Όχι, δεν είναι drop» (the answer given is checked; pressing it again sends nothing), then «Χωρίς απάντηση». With no
 * main part at the playhead it stays, disabled with the reason.
 */
export function dropVerdictEntry(d: DropVerdictControls): MenuEntry {
  const t = d.target;
  const send = (verdict: boolean | null) => () => { if (t && t.verdict !== verdict) d.answer(verdict); };
  return {
    type: "sub", icon: MessageQuestion, label: "Είναι drop;",
    disabled: !t, reason: t ? undefined : d.reason ?? DROP_VERDICT_REASONS.noBass,
    entries: t ? [
      { type: "label", label: `Είσοδος μπάσου ${formatClock(t.start_s)} · τώρα: ${t.called}` },
      { type: "radio", label: "Ναι, είναι drop", checked: t.verdict === true, onSelect: send(true) },
      { type: "radio", label: "Όχι, δεν είναι drop", checked: t.verdict === false, onSelect: send(false) },
      SEPARATOR,
      { type: "item", icon: X, label: "Χωρίς απάντηση", disabled: t.verdict === null, onSelect: send(null) },
    ] : [],
  };
}

const SECTION_END_ICON = { pause: Pause, drop: SkipForward, break: SkipForward, bass: SkipForward, loop: Repeat } as const;

/**
 * «Στο τέλος του μέρους»: a pause, the next drop, the next break, the first bass or a loop over the next part, queued for the
 * end of the part the deck plays (a checked row is queued, and a press takes it back), then «Ακύρωση όλων».
 */
export function sectionEndEntry(c: SectionEndControls): MenuEntry {
  return {
    type: "sub", icon: Hourglass, label: "Στο τέλος του μέρους", disabled: c.reason !== null, reason: c.reason ?? undefined,
    entries: [
      ...c.rows.map((r): MenuEntry => ({
        type: "check", icon: SECTION_END_ICON[r.id], label: r.label, checked: r.checked,
        disabled: r.reason !== null && !r.checked, reason: r.reason ?? undefined, onSelect: () => c.run(r.id),
      })),
      SEPARATOR,
      { type: "item", icon: X, label: "Ακύρωση όλων", disabled: c.pending === 0, onSelect: c.cancel },
    ],
  };
}

/**
 * «Τονικότητα»: +1, −1, +2, −2 semitones (each with the key it gives, «+1 ημιτόνιο → 3A»), then «Επαναφορά» back to the
 * track's own key. A shift turns key lock on (lib/mixer.ts). On the element fallback it stays, disabled with the reason.
 */
export function keyShiftEntry(k: KeyShiftControls): MenuEntry {
  const own = shiftedCode(k.key, 0);
  return {
    type: "sub", icon: Music2, label: k.shift ? `Τονικότητα (${keyShiftText(k.shift)})` : "Τονικότητα",
    disabled: k.reason !== null, reason: k.reason ?? undefined,
    entries: [
      ...KEY_SHIFT_ORDER.map((n): MenuEntry => {
        const to = shiftedCode(k.key, n);
        return { type: "radio", label: to ? `${keyShiftLabel(n)} → ${to}` : keyShiftLabel(n), checked: k.shift === n, onSelect: () => k.set(n) };
      }),
      SEPARATOR,
      { type: "item", icon: RotateCcw, label: own ? `Επαναφορά (${own})` : "Επαναφορά", disabled: k.shift === 0, onSelect: () => k.set(0) },
    ],
  };
}

/**
 * «Sync φράσης»: the press (Sync, then the move that puts this deck's part change on the other deck's), then 1 bar back or
 * forward. The submenu itself is never disabled; each entry carries its own reason.
 */
export function phraseEntry(p: PhraseControls): MenuEntry {
  return {
    type: "sub", icon: ArrowLeftRight, label: "Sync φράσης",
    entries: [
      { type: "check", icon: ArrowLeftRight, label: "Sync φράσης", checked: p.lit, disabled: p.reason !== null, reason: p.reason ?? undefined, onSelect: p.sync },
      { type: "item", icon: ChevronLeft, label: "1 bar πίσω", disabled: p.nudgeReason !== null, reason: p.nudgeReason ?? undefined, onSelect: () => p.nudge(-1) },
      { type: "item", icon: ChevronRight, label: "1 bar μπροστά", disabled: p.nudgeReason !== null, reason: p.nudgeReason ?? undefined, onSelect: () => p.nudge(1) },
    ],
  };
}

/**
 * The menu of a deck with a track loaded: eject, the same track on the other deck, then (two decks only) «Loop»,
 * «Key lock» and «Τονικότητα», then the track menu's «Προσθήκη σε set» · «Πληροφορίες & προφίλ» · «Κατάσταση» · «BPM» and
 * «Tracks του καλλιτέχνη» · «Εμφάνιση στη συλλογή» · «Εμφάνιση στον φάκελο» · «Αντιγραφή» (the owner, 2026-12-12: the
 * editor and the Library entry). Play, loads onto either deck, the place's own set, the analysis and «Προτάσεις» stay out.
 */
export function deckMenuEntries(deck: DeckId, track: Track, ctx: TrackMenuContext, eject: () => void, controls?: DeckControls | null): MenuEntry[] {
  const other: DeckId = deck === "A" ? "B" : "A";
  const { load } = ctx;
  const trackItems = trackMenuEntries(track, {
    ...ctx, play: undefined, load: undefined, addToOwnSet: undefined, analyze: undefined, flowFinder: undefined,
    remove: undefined, // a loaded track cannot be removed from the library
  });
  const reason = (track.missing && MENU_REASONS.missing) || (ctx.mixRunning && MENU_REASONS.mix) || (ctx.deckPlaying[other] && MENU_REASONS.playing) || undefined;
  return tidy([
    { type: "label", label: `Deck ${deck}` },
    { type: "item", icon: Eject, label: "Αφαίρεση από το Deck", onSelect: eject },
    load && { type: "item", icon: Disc3, label: `Φόρτωση και στο Deck ${other}`, disabled: !!reason, reason, warn: track.missing, onSelect: () => load(other, track) },
    SEPARATOR,
    ...(controls ? [...controlEntries(controls), SEPARATOR] : []),
    ...trackItems,
  ]);
}
