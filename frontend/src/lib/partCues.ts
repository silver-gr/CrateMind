// «Τι προτείνουν τα pads» › «Μέρη του track» (djay Pro 6's Magic Cue Points): each part's start suggested on the empty pads,
// in the part's colour, on top of the saved cues (never a pad bank of their own). `ghostsFor` resolves either suggestion mode.
import { shiftByBeats, type BeatGrid } from "./beatGrid";
import { phraseBlocks, type PhraseBlocks, type PhrasePart } from "./phraseBlocks";
import { DROP_LABEL, cueSuggestions, ghostPads, type CueRules, type CueSuggestion, type TrackStructure } from "./trackStructure";

const BEAT_EPS = 1e-6;

/** How many measured parts are suggested; older preferences keep all eight. */
export const cuePartCountOf = (value: unknown): 2 | 4 | 8 => value === "2" ? 2 : value === "4" ? 4 : 8;

/** What the empty pads suggest: the mix points (pads 5–8) or each part's start. */
export type CueSuggestMode = "mix" | "parts";
/** The stored preference as a mode: anything but "parts" reads as "mix". */
export const cueSuggestModeOf = (value: unknown): CueSuggestMode => (value === "parts" ? "parts" : "mix");

/**
 * Which parts win the free pads when not all fit, lowest first; ties go to the earlier part, and among breaks to the longer.
 * 0 the first part, 1 the first main part, 2 a closing last part, 3 every «Drop», 4 breaks, 5 build-ups, 6 the rest.
 */
function tierOf(part: PhrasePart, parts: readonly PhrasePart[], preferBreak: boolean): number {
  const kind = part.baseKind ?? part.kind;
  if (part.index === 0) return 0;
  if (parts.find(p => (p.baseKind ?? p.kind) === "main") === part) return 1;
  if (kind === "outro" && part === parts[parts.length - 1]) return 2;
  if ((part.baseName ?? part.name) === DROP_LABEL) return preferBreak ? 4 : 3;
  if (kind === "break") return preferBreak ? 3 : 4;
  if (kind === "buildup") return 5;
  return 6;
}

/**
 * One entry per pad: a part's start on each free pad (no cue in `cues` holds the pad's id: a stale id counts as free), in
 * time order and pad order, the parts chosen by `tierOf` when there are more parts than free pads. A part with a saved cue
 * within a beat of its start is left out. None without blocks or with an unsure structure.
 */
export function partCueSuggestions(pb: PhraseBlocks | null, slots: readonly (number | null)[], cues: readonly { id: number; position_ms: number }[], count?: 2 | 4 | 8): (CueSuggestion | null)[] {
  const out: (CueSuggestion | null)[] = slots.map(() => null);
  if (!pb || pb.unsure) return out;
  const free = slots.map((id, pad) => (cues.some(cue => cue.id === id) ? -1 : pad)).filter(pad => pad >= 0);
  if (free.length === 0) return out;
  // The sound subdivisions are display labels, not extra cue points. Restore each measured part's whole length
  // before ranking breaks, so adding a change cannot move a cue or change which break gets a free pad.
  const parts = pb.parts.filter(p => !p.change).map((p, i, all) => ({ ...p,
    endBar: all[i + 1]?.startBar ?? pb.parts[pb.parts.length - 1].endBar,
  }));
  const candidates = parts.filter((_, i) => count !== 2 || i === 0 || i === parts.length - 1)
    .map(part => ({ part, rank: tierOf(part, parts, count === 4), beat_s: shiftByBeats(pb.grid, part.start_s, 1) }))
    .filter(({ part, beat_s }) => !cues.some(cue => Math.abs(cue.position_ms / 1000 - part.start_s) <= beat_s + BEAT_EPS));
  const ranked = [...candidates].sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    if (a.rank === (count === 4 ? 3 : 4)) {
      const longer = (b.part.endBar - b.part.startBar) - (a.part.endBar - a.part.startBar);
      if (longer !== 0) return longer;
    }
    return a.part.index - b.part.index;
  });
  const chosen = ranked.slice(0, Math.min(count ?? free.length, free.length)).sort((a, b) => a.part.index - b.part.index);
  chosen.forEach(({ part, beat_s }, i) => {
    const slot = free[i];
    out[slot] = { slot, label: part.name, time_s: part.start_s, source_s: part.start_s, beat_s, kind: part.kind };
  });
  return out;
}

/** «Προτάσεις στα pads 6-7»: "longest", else "deck" (the default). */
export const cuePadsFollowOf = (value: unknown): "deck" | "longest" => (value === "longest" ? "longest" : "deck");

/** The suggestion each pad shows: mix points (optionally following the deck) or parts' starts. */
export function ghostsFor(mode: CueSuggestMode, structure: TrackStructure, grid: BeatGrid | null, duration: number, rules: CueRules,
  slots: readonly (number | null)[], cues: readonly { id: number; position_ms: number }[], count: 2 | 4 | 8 = 8, from?: number): (CueSuggestion | null)[] {
  if (mode === "parts") return partCueSuggestions(phraseBlocks(structure, grid, duration), slots, cues, count);
  return ghostPads(cueSuggestions(structure, grid, duration, rules, from), slots, cues, from !== undefined);
}
