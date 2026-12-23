// Where a recipe's window sits in each track and how long it is (pure). Rules: .claude/rules/transition-recipes.md.
// S is the outgoing phrase line where its bass stops, I the incoming first bass. Lengths are bars of the outgoing track.
import { barSeconds, timeAfterBars } from "../beatGrid";
import { realDrops, sectionKinds } from "../trackStructure";
import { leadBars, ringLeadBars } from "./curves";
import { entryCueS, exitCueS, tempoMatchRate, type LaneInput } from "./planner";
import { presetFor } from "./presets";
import { EARLY_BAR_S, bassEntryS, firstBarLine, outgoingLines, sectionLine, structureLine } from "./structurePlacement";
import { BARS_MAX, isRecipe, type Recipe, type TransitionParams } from "./types";

export interface RecipeWindow {
  outStartS: number;
  inStartS: number;
  bars: number;
  /** Bars into the window at which the bass (or the cut) changes tracks. */
  swapBar: number;
  reasons: string[];
}

const EPS = 1e-6;
/** A phrase, in a track's own bars. */
const PHRASE = 8;
/** An intro shorter than this is bass from the start. */
const INTRO_MIN = 2;
/** «Ταξίδι»: what a tail after the swap, and a stretch without bass, cost beside one skipped bar of intro. */
const TAILS = [[16, 0], [8, 1], [4, 2]] as const;
const BREATHS = [[8, 4], [16, 0], [24, 2], [32, 6]] as const;

/** The recipe these parameters play: the type itself, or the one «Αυτόματο» was resolved to. */
export function recipeOf(params: TransitionParams): Recipe | null {
  const preset = params.preset === "auto" ? presetFor(params) : params.preset;
  return isRecipe(preset) ? preset : null;
}

/**
 * The recipe's own window, at most `askedBars` long where its length is free («Αλλαγή μπάσου», «Πρίμα πρώτα»). Null when a
 * structure is missing, there is no line for it or nothing fits: then the caller's default window counts.
 */
export function recipeWindow(out: LaneInput, inn: LaneInput, recipe: Recipe, askedBars: number, params: TransitionParams): RecipeWindow | null {
  const outGrid = out.grid, inGrid = inn.grid;
  if (!outGrid?.phrases?.length || !inGrid?.phrases?.length || !out.structure || !inn.structure) return null;
  const firstBar = firstBarLine(inGrid);
  // Bass from the first section is no intro at all, and not a missing one; a teaser there gives way to its drop, as anywhere.
  const bass = bassEntryS(inn.structure, inGrid, inn.duration) ?? (sectionKinds(inn.structure.sections)[0] === "main"
    ? Math.max(firstBar, structureLine(inGrid, inn.structure.sections[0].start_s)) : null);
  if (bass == null) return null;
  const soundEndS = out.soundEndS != null && out.soundEndS < out.duration ? out.soundEndS : out.duration;
  // A cue keeps its side: the window starts on the exit cue, and only a window that starts on the entry cue counts.
  const exit = exitCueS(out, outGrid), entry = entryCueS(inn, inGrid);
  const lines = exit != null ? [exit] : outgoingLines(outGrid, out.duration, out.structure).filter(t => t <= soundEndS + EPS);
  if (!lines.length) return null;

  const rateAt = (outS: number, inS: number) => (params.tempo_match
    ? tempoMatchRate(240 / barSeconds(outGrid, outS), out.rate, 240 / barSeconds(inGrid, inS)) : null) ?? 1;
  const barAudioS = barSeconds(outGrid, lines[0]) / out.rate, bassRate = rateAt(lines[0], bass);
  const intro = (bass - firstBar) / bassRate / barAudioS;
  const phrase = (PHRASE * barSeconds(inGrid, bass)) / bassRate / barAudioS;

  /** The window with its swap `lead` bars in on `line`, and the incoming `atS` (its bass) heard `hear` bars in. */
  function place(line: number, bars: number, lead: number, hear = lead, atS = bass!): RecipeWindow | null {
    const outStartS = exit ?? timeAfterBars(outGrid!, line, -lead);
    const spanS = timeAfterBars(outGrid!, outStartS, bars) - outStartS;
    if (outStartS < Math.max(0, out.notBeforeS ?? 0) - EPS || outStartS + spanS > out.duration + EPS) return null;
    const hearS = (timeAfterBars(outGrid!, outStartS, hear) - outStartS) / out.rate;
    // Back from the bass, so it keeps its beat. The planner reads the rate at the start itself: settle on that one.
    let inStartS = atS, rate = bassRate;
    for (let i = 0; i < 3; i++) {
      inStartS = atS - hearS * rate;
      rate = rateAt(outStartS, inStartS);
    }
    if (inStartS < -EARLY_BAR_S - EPS || inStartS + (spanS / out.rate) * rate > inn.duration + EPS) return null;
    if (entry != null && Math.abs(inStartS - entry) > barSeconds(inGrid!, entry) / 4) return null;
    const reasons = [exit != null ? "exit_cue" : "structure_out", ...(hear > 0 && entry == null ? ["structure_in"] : [])];
    // A first bar line a few ms before 0:00: the track starts on 0:00 and the window as much later, so the beats stay together.
    const late = Math.max(0, -inStartS);
    return { outStartS: outStartS + (late / rate) * out.rate, inStartS: inStartS + late, bars, swapBar: lead, reasons };
  }
  /** The tries in order (a length and which line, 0 = S), then `shortest` on every line from the last one back. */
  function first(tries: [bars: number, line: number][], shortest: number, at: (line: number, bars: number) => RecipeWindow | null): RecipeWindow | null {
    for (const [bars, i] of [...tries, ...lines.map((_, i): [number, number] => [shortest, i])]) {
      const window = i < lines.length ? at(lines[i], bars) : null;
      if (window) return window;
    }
    return null;
  }
  const onBoth = (lengths: number[]) => lengths.flatMap((bars): [number, number][] => [[bars, 0], [bars, 1]]);

  function bassSwap(asked: number): RecipeWindow | null {
    const upTo = (lengths: number[]) => lengths.filter(bars => bars <= asked);
    // Bass from the start, held by the EQ until the swap: the window starts on it when the swap then falls on the next track's own
    // 8-bar count, and with a lead under one phrase that much further in, so that it still does.
    if (intro < INTRO_MIN - EPS) return first(onBoth(upTo([Math.min(asked, 24), 16, 8, 4])), Math.min(asked, 4),
      (line, bars) => (leadBars(bars) < phrase - 0.5 ? silent(line, bars, leadBars(bars)) : place(line, bars, leadBars(bars), 0)));
    return first([...onBoth(upTo([asked, 48, 32, 24, 16])), ...upTo([8, 4]).map((bars): [number, number] => [bars, 0])], Math.min(asked, 4),
      (line, bars) => (leadBars(bars) <= intro + EPS ? place(line, bars, leadBars(bars)) : null));
  }

  /** The swap on the line, then the rest of the intro without any bass (`breath`), then the incoming bass. */
  function journey(): RecipeWindow | null {
    for (const line of lines.slice(0, 2)) for (let left = intro; left > 0; left -= phrase) {
      let best: RecipeWindow | null = null, least = Infinity;
      for (const [tail, tailCost] of TAILS) for (const [breath, breathCost] of BREATHS) {
        for (let lead = Math.floor(left - breath + EPS); lead >= 1 && left - breath - lead < PHRASE; lead--) {
          const bars = lead + tail, skip = left - breath - lead;
          if (bars > BARS_MAX || ringLeadBars(bars) !== lead) continue;
          // The outro has to be heard: a file's silent end is none. A bar's grace, since the last hit dies away inside its bar.
          if (timeAfterBars(outGrid!, exit != null ? timeAfterBars(outGrid!, exit, lead) : line, tail - 1) > soundEndS + EPS) continue;
          // Costs are at least a bar apart, so the fractions only settle ties: less skipped, then the longer tail, then the shorter breath.
          const cost = skip + breathCost + tailCost + (lead < 4 ? 2 : 0) + skip / 1e2 - tail / 1e4 + breath / 1e7;
          const window = cost < least - 1e-9 ? place(line, bars, lead, lead + breath) : null;
          if (window) { best = window; least = cost; }
        }
      }
      if (best) return best;
    }
    const short = bassSwap(16);
    return short && { ...short, reasons: [...short.reasons, "no_intro"] };
  }

  function topFirst(): RecipeWindow | null {
    const inside = [16, 8, 4].filter(bars => bars <= intro + EPS && bars <= Math.max(4, askedBars));
    if (!inside.length) return first(onBoth([PHRASE]), PHRASE, (line, bars) => place(line, bars, bars, 0));
    return first(onBoth(inside), 4, (line, bars) => place(line, bars, bars));
  }

  /** The incoming track, or its bass, is not heard before the swap: a bass with no room before it moves on by whole phrases of its own. */
  function silent(line: number, bars: number, lead: number): RecipeWindow | null {
    for (let atS = bass!; atS < inn.duration; atS = timeAfterBars(inGrid!, atS, PHRASE)) {
      const window = place(line, bars, lead, lead, atS);
      if (window) return window;
    }
    return null;
  }

  function borrowedDrop(): RecipeWindow | null {
    const usual = () => first([], PHRASE, (line, bars) => silent(line, bars, bars));
    if (exit != null) return usual();
    const sections = out.structure!.sections, drops = realDrops(sections);
    for (let i = sections.length - 1; i >= 0; i--) {
      const line = drops[i] ? sectionLine(outGrid!, sections[i].start_s) : 0;
      const window = drops[i] && line >= out.duration / 2 - EPS ? silent(line, PHRASE, PHRASE) : null;
      if (window) return window;
    }
    const window = usual();
    return window && { ...window, reasons: [...window.reasons, "no_drop"] };
  }

  switch (recipe) {
    case "bass_swap": return bassSwap(askedBars);
    case "journey": return journey();
    case "top_first": return topFirst();
    case "borrowed_drop": return borrowedDrop();
    case "cut_on_one": return first([], 2, (line, bars) => silent(line, bars, bars));
    case "short_lull": return first([], 4, (line, bars) => silent(line, bars, bars));
    case "echo_tail": return first([[8, 0], [4, 0], [8, 1]], 4, (line, bars) => silent(line, bars, bars / 2));
  }
}
