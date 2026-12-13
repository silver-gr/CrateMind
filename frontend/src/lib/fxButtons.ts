// The controller's six FX buttons as effect pickers («Τα κουμπιά FX διαλέγουν εφέ», on by default: off, they are the
// transition-note buttons), and Shift + BEATS stepping through the effect list. A button and a step both act on ONE
// deck (`stepDeck`: the last playing deck, else the deck whose FX was last turned on, else none), so the other deck's
// effect is never lost to the controller. Both go through the same store call and the same rules as each deck's
// on-screen picker (FxRackPicker): nothing while the rack is unavailable, and a deck whose track has no BPM keeps its
// effect when the new one needs a BPM.
import { toast } from "sonner";
import { getFxRack, selectPreset } from "./fxRack";
import { FX_PRESETS, needsBpm, presetById } from "./fxRack/presets";
import type { DeckId } from "./player";
import { getPref, setPref } from "./prefs";

/** The printed names, in the order of `FX_SELECT_NOTES` in midi.ts (button 0..5). */
export const FX_BUTTON_LABELS = ["HPF", "LPF", "FLANGER", "ECHO", "REVERB", "PHASER"] as const;
/** Each button's effect until the owner stores another: the rack preset that does what its name says. */
export const DEFAULT_FX_BUTTON_PRESETS: readonly string[] = ["highpass", "lowpass", "flanger", "echo", "reverb", "phaser"];

const TOAST_ID = "cm-fx-buttons";

/** The six assignments: saved ids, with an unknown, missing or malformed entry falling back to its default. */
export function fxButtonPresets(saved: unknown = getPref("fxButtonPresets")): string[] {
  const list = Array.isArray(saved) ? saved : [];
  return DEFAULT_FX_BUTTON_PRESETS.map((def, i) => (typeof list[i] === "string" && presetById(list[i]) ? list[i] : def));
}

/** The buttons (0..5, printed order) whose effect is `id`; an effect may sit on several. */
export const buttonsHolding = (presets: readonly string[], id: string): number[] => presets.flatMap((p, i) => (p === id ? [i] : []));

/** Sets `id` on `button` (0..5): Settings, the deck list's «Βάλε στο κουμπί FX» and Shift + button all write here, so
 * every view agrees at once. False, and nothing written, for a button out of range, an unknown id, or the effect it
 * already holds. Another button may hold the same effect. */
export function setFxButtonPreset(button: number, id: string): boolean {
  if (!Number.isInteger(button) || button < 0 || button >= FX_BUTTON_LABELS.length || !presetById(id)) return false;
  const next = fxButtonPresets();
  if (next[button] === id) return false;
  next[button] = id;
  setPref("fxButtonPresets", next);
  return true;
}
/** Back to the effect its printed name says (DEFAULT_FX_BUTTON_PRESETS); false when it already holds it. */
export const resetFxButton = (button: number): boolean => setFxButtonPreset(button, DEFAULT_FX_BUTTON_PRESETS[button] ?? "");

/** What each deck's effect list marks and offers: the six assignments on desktop with «Τα κουμπιά FX διαλέγουν εφέ»
 * on, else null (no controller, or the buttons write transition notes). */
export const pickerFxButtons = (desktop: boolean, pickOn: boolean, saved: unknown): string[] | null =>
  desktop && pickOn ? fxButtonPresets(saved) : null;

/** What a deck's picker would say: "empty" (no track: no picker, any effect is kept for the next track), "bpm" or "none". */
export type DeckTempo = "empty" | "bpm" | "none";
export type DeckTempoOf = (deck: DeckId) => DeckTempo;

/** The picker's rule for one deck: a preset that needs a BPM is disabled on a deck whose track has none. */
export const canTake = (tempo: DeckTempo, id: string) => {
  const p = presetById(id);
  return !!p && !(tempo === "none" && needsBpm(p));
};

/** The last effect the controller chose, and both decks' effects right after: while the decks still show those, stepping
 * goes on from it, so a preset neither deck could take is still a step of its own. */
let cursor: { id: string; A: string; B: string } | null = null;

/** The effect the controller treats as current: the cursor while the decks are as it left them; else the deck that changed
 * since (B only when A did not), else Deck A's. */
export function controllerEffect(): string {
  const { A, B } = getFxRack().decks;
  if (cursor && cursor.A === A.preset && cursor.B === B.preset) return cursor.id;
  if (cursor && cursor.A === A.preset && cursor.B !== B.preset) return B.preset;
  return A.preset;
}

export type PickResult = { id: string; took: DeckId[]; refused: DeckId[] };

/** Sets `id` on `deck` when it can take it, like picking it in that deck's picker; the other deck is never touched.
 * Null while the rack is unavailable or with no deck to act on. */
export function pickEffect(id: string, tempoOf: DeckTempoOf, deck: DeckId | null): PickResult | null {
  if (!getFxRack().available || !presetById(id) || !deck) return null;
  const takes = canTake(tempoOf(deck), id);
  if (takes) selectPreset(deck, id);
  const { A, B } = getFxRack().decks;
  stepCursor = { deck, id, preset: getFxRack().decks[deck].preset };
  cursor = { id, A: A.preset, B: B.preset };
  return { id, took: takes ? [deck] : [], refused: takes ? [] : [deck] };
}

/** The one deck an FX button or a Shift + BEATS step acts on: the last playing deck; with none, the deck whose FX was last turned on; else none. */
export const stepDeck = (lastPlaying: DeckId | null, lastFx: DeckId | null): DeckId | null => lastPlaying ?? lastFx;

/** The controller's last choice on a deck (a step or a button): while that deck still shows `preset`, the next step goes
 * on from `id`, so a preset the deck could not take (it needs a BPM) is still a step of its own. */
let stepCursor: { deck: DeckId; id: string; preset: string } | null = null;

/** The effect the controller treats as `deck`'s current one. */
function effectOn(deck: DeckId): string {
  const shown = getFxRack().decks[deck].preset;
  return stepCursor && stepCursor.deck === deck && stepCursor.preset === shown ? stepCursor.id : shown;
}

/** One step on `deck` through the whole list in the picker's family order (FX_PRESETS), stopping at the ends: "start" /
 * "end". The other deck is never touched. Null while the rack is unavailable or with no deck to act on. */
export function stepEffect(dir: -1 | 1, tempoOf: DeckTempoOf, deck: DeckId | null): PickResult | "start" | "end" | null {
  if (!getFxRack().available || !deck) return null;
  const i = FX_PRESETS.findIndex(p => p.id === effectOn(deck)) + dir;
  if (i < 0) return "start";
  if (i >= FX_PRESETS.length) return "end";
  const id = FX_PRESETS[i].id;
  const takes = canTake(tempoOf(deck), id);
  if (takes) selectPreset(deck, id);
  const { A, B } = getFxRack().decks;
  stepCursor = { deck, id, preset: getFxRack().decks[deck].preset };
  cursor = { id, A: A.preset, B: B.preset };
  return { id, took: takes ? [deck] : [], refused: takes ? [] : [deck] };
}

/** Shift + button: stores on that button the current effect of `deck` (the buttons' one deck; with none, the effect the
 * controller last chose); returns the effect's id. */
export function storeOnButton(button: number, deck: DeckId | null = null): string | null {
  if (!Number.isInteger(button) || button < 0 || button >= FX_BUTTON_LABELS.length) return null;
  const id = deck ? effectOn(deck) : controllerEffect();
  setFxButtonPreset(button, id);
  return id;
}

const nameOf = (id: string) => presetById(id)?.name ?? id;

function notePick(r: PickResult | null) {
  if (!r || r.refused.length === 0) return;
  const where = r.refused.length === 2 ? "και στα δύο decks" : `στο Deck ${r.refused[0]}`;
  toast.warning(`Το «${nameOf(r.id)}» χρειάζεται BPM ${where}· εκεί μένει το εφέ που είχε.`, { id: TOAST_ID });
}

/** Controller entry points (lib/midi.ts): the store call plus a short Greek toast where the screen alone would not say why. */
export function controllerPick(button: number, tempoOf: DeckTempoOf, deck: DeckId | null) {
  const id = fxButtonPresets()[button];
  if (!id) return;
  if (!deck) {
    if (getFxRack().available) toast.info("Κουμπιά FX: παίξε πρώτα ένα deck ή άναψε το FX του.", { id: TOAST_ID });
    return;
  }
  notePick(pickEffect(id, tempoOf, deck));
}
export function controllerStore(button: number, deck: DeckId | null) {
  const id = storeOnButton(button, deck);
  if (id) toast.success(`Το κουμπί ${FX_BUTTON_LABELS[button]} βάζει τώρα το «${nameOf(id)}».`, { id: TOAST_ID });
}
/** Returns the deck the step acted on (its picker then shows the list), or null when it did nothing. */
export function controllerStep(dir: -1 | 1, tempoOf: DeckTempoOf, deck: DeckId | null): DeckId | null {
  if (!deck) {
    if (getFxRack().available) toast.info("Shift + BEATS: παίξε πρώτα ένα deck ή άναψε το FX του.", { id: TOAST_ID });
    return null;
  }
  const r = stepEffect(dir, tempoOf, deck);
  if (r === "start" || r === "end") toast.info(r === "start" ? "Πρώτο εφέ της λίστας." : "Τελευταίο εφέ της λίστας.", { id: TOAST_ID });
  else notePick(r);
  return r === null ? null : deck;
}

/** Test hook. */
export function resetFxButtons() {
  cursor = null;
  stepCursor = null;
}
