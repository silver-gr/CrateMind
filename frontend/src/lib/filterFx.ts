// «FILTER με εφέ» (Settings › Decks › «Mixer»): a deck's FILTER knob also brings in Echo or Reverb. The host is lib/fxRackHost.ts.
import { filterParams } from "./mixer";
import type { Prefs } from "./prefs";

export type FilterFxChoice = Prefs["filterFxA"];
export const FILTER_FX_CHOICES: readonly FilterFxChoice[] = ["none", "echo", "reverb"];
/** A stored value read safely: anything unknown is "none". */
export const filterFxChoice = (raw: unknown): FilterFxChoice =>
  FILTER_FX_CHOICES.includes(raw as FilterFxChoice) ? (raw as FilterFxChoice) : "none";
/** The rack preset each choice plays (lib/fxRack/presets.ts): tempo presets, release T, no insert, generator or exit. */
export const FILTER_FX_PRESET: Record<Exclude<FilterFxChoice, "none">, string> = { echo: "echo", reverb: "reverb" };
/** The effect's amount with the knob fully turned: a starting point for the owner's ear. */
export const FILTER_FX_MAX = 0.7;
/** Twin of mixer.ts FILTER_DEAD_ZONE (tests/filterFx.test.tsx compares the two through filterParams). */
const DEAD_ZONE = 0.03;
/** The effect's amount (0..FILTER_FX_MAX) for a FILTER knob value (-1..1): 0 in the filter's dead zone, then linear, the same both ways. */
export function filterFxAmount(filter: number): number {
  if (!Number.isFinite(filter) || filterParams(filter, 48000).neutral) return 0;
  return FILTER_FX_MAX * ((Math.min(1, Math.abs(filter)) - DEAD_ZONE) / (1 - DEAD_ZONE));
}
export const FILTER_FX_LABEL = "FILTER με εφέ";
export const FILTER_FX_OPTIONS: readonly { value: FilterFxChoice; label: string }[] = [
  { value: "none", label: "Μόνο φίλτρο" }, { value: "echo", label: "+ Echo" }, { value: "reverb", label: "+ Reverb" },
];
/** The knob's name in the mixer's 46 px column: six characters at most. */
export const FILTER_FX_KNOB: Record<FilterFxChoice, string> = { none: "FILTER", echo: "F+ECHO", reverb: "F+VERB" };
/** The knob's accessible name when its visible name is the short form. */
export const FILTER_FX_ARIA: Record<FilterFxChoice, string | undefined> = { none: undefined, echo: "FILTER με Echo", reverb: "FILTER με Reverb" };
export const FILTER_FX_HELP = "Όταν γυρίζεις το FILTER ενός deck, μπαίνει μαζί του ηχώ ή αντήχηση, τόσο πιο δυνατά όσο πιο πολύ το γυρίζεις. Στη μέση το εφέ κλείνει και η ουρά του σβήνει μόνη της. Το knob γράφει τότε F+ECHO ή F+VERB. Δουλεύει με δύο decks και μόνο σε κομμάτι με BPM· αλλιώς το FILTER δουλεύει μόνο του. Το μήκος του εφέ είναι το BEATS που έχεις διαλέξει για το Echo ή το Reverb στα εφέ εκείνου του deck.";
