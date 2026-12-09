/**
 * What the command palette's rows do when chosen, over an injected I/O (tests/paletteCommands.test.ts drives it with
 * fakes). The world is read again at the press, so a guard reflects the decks at that moment, not when the row drew.
 * Every write goes through the app's own paths: a rating through `writeRating` (toast, «Αναίρεση», the profile
 * announcement), sync and loop as the `cratemind:deck` commands the controller sends, loads and ejects through the
 * player.
 */
import {
  addSetReason, alreadyHolds, commandAction, deckReason, loadReason, nextInSet, nextPlan, ratingTarget, shownValues, trackLine,
  type DeckId, type PaletteCommand, type PaletteWorld,
} from "./paletteCommands";
import type { TagKeyAction } from "./tagKeys";
import type { Profile, Track } from "./types";

export interface PaletteIo {
  /** The player's load with `ifIdle`, cued (never started); false when the deck plays. */
  load(deck: DeckId, track: Track): boolean;
  eject(deck: DeckId): void;
  deckCommand(deck: DeckId, cmd: "sync" | "loop-toggle"): void;
  write(action: TagKeyAction, track: { id: number; title: string }, values: Partial<Profile> | undefined): Promise<boolean>;
  /** The set's title and its rows' tracks, in order. */
  readSet(id: number): Promise<{ title: string; tracks: Track[] }>;
  addSetTrack(setId: number, trackId: number): Promise<unknown>;
  toast: { success(message: string): void; info(message: string): void; error(message: string): void };
}

const titleOf = (track: Pick<Track, "title" | "file_name">) => track.title || track.file_name;

/** Loads `track` on `deck`, cued, unless the deck plays, a transition owns it or a set mix runs. */
export function runLoad(deck: DeckId, track: Track, world: PaletteWorld, io: PaletteIo): boolean {
  const reason = loadReason(world, deck, track);
  if (reason) { io.toast.info(`Deck ${deck}: ${reason} — δεν φορτώθηκε`); return false; }
  if (!io.load(deck, track)) { io.toast.info(`Το Deck ${deck} παίζει — δεν φορτώθηκε`); return false; }
  io.toast.success(`Deck ${deck}: ${trackLine(track)}`);
  return true;
}

/** Runs a command in `world`; false (with a toast saying why) when it cannot act now. */
export async function runCommand(command: PaletteCommand, world: PaletteWorld, io: PaletteIo): Promise<boolean> {
  if (command.kind === "rate" || command.kind === "status" || command.kind === "role") {
    const target = ratingTarget(world, command.deck);
    if ("reason" in target) { io.toast.info(`Δεν γράφτηκε τίποτα: ${target.reason}.`); return false; }
    if (alreadyHolds(command, target.track, world.profile)) { io.toast.info(`Το «${titleOf(target.track)}» το έχει ήδη. Δεν γράφτηκε τίποτα.`); return false; }
    const action = commandAction(command, world.profile)!;
    return io.write(action, { id: target.track.id, title: titleOf(target.track) }, shownValues(target.track, action));
  }
  if (command.kind === "next") return runNext(world, io);
  const reason = deckReason(world, command.kind, command.deck);
  if (reason) { io.toast.info(`Deck ${command.deck}: ${reason}.`); return false; }
  if (command.kind === "eject") io.eject(command.deck);
  else io.deckCommand(command.deck, command.kind === "sync" ? "sync" : "loop-toggle");
  return true;
}

/** «Επόμενο track από το set»: the row after the track the decks continue from, cued on the other deck. */
export async function runNext(world: PaletteWorld, io: PaletteIo): Promise<boolean> {
  if (world.mixRunning) { io.toast.info("Τρέχει μίξη set: το επόμενο track το φορτώνει η ίδια."); return false; }
  if (!world.set) { io.toast.info("Διάλεξε πρώτα «Ενεργό set» στα Αρχεία ή άνοιξε ένα set στο «Χτίσιμο set»."); return false; }
  const plan = nextPlan(world);
  if ("reason" in plan) { io.toast.info(`Επόμενο από το set: ${plan.reason}.`); return false; }
  let set: { title: string; tracks: Track[] };
  try {
    set = await io.readSet(world.set.id);
  } catch {
    io.toast.error("Δεν ήταν δυνατή η ανάγνωση του set.");
    return false;
  }
  const next = nextInSet(set.tracks.map(track => track.id), plan.after?.id ?? null);
  if (next === "absent") { io.toast.info(`Το «${titleOf(plan.after!)}» δεν είναι στο «${set.title}».`); return false; }
  if (next === null) { io.toast.info(plan.after ? `Το «${set.title}» τελειώνει εδώ.` : `Το «${set.title}» είναι άδειο.`); return false; }
  const track = set.tracks.find(row => row.id === next)!;
  return runLoad(plan.deck, track, world, io);
}

/** Adds `track` to the end of the Library's «Ενεργό set», unless it is already in it (Shift + pad 6's rule). */
export async function runAddToSet(track: Track, world: PaletteWorld, io: PaletteIo): Promise<boolean> {
  if (addSetReason(world) || !world.set) { io.toast.info("Διάλεξε πρώτα «Ενεργό set» στα Αρχεία. Δεν γράφτηκε τίποτα."); return false; }
  try {
    const set = await io.readSet(world.set.id);
    if (set.tracks.some(row => row.id === track.id)) { io.toast.info(`Το «${titleOf(track)}» υπάρχει ήδη στο «${set.title}». Δεν προστέθηκε ξανά.`); return false; }
    await io.addSetTrack(world.set.id, track.id);
    io.toast.success(`Το «${titleOf(track)}» προστέθηκε στο τέλος του «${set.title}»`);
    return true;
  } catch {
    io.toast.error("Δεν ήταν δυνατή η προσθήκη στο set");
    return false;
  }
}
