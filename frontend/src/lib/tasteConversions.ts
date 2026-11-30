// Settings › «Metadata» › «Παλιά πεδία»: the words of the three optional conversions (backend
// services/taste_conversions.py) and what the page announces after a write. Pure: no fetch, no React.
import { valueLabel } from "./labels";
import type { Profile, TasteConversion, TasteConversionBatch, TasteConversionChange, TasteConversionKind, TasteConversionPart } from "./types";

/** Where the block lives; `SettingsLink` opens the Settings window on it. */
export const OLD_FIELDS_SETTINGS_HREF = "/settings?section=old-fields";

/** The old fields a conversion reads; «Παλιά πεδία» on a track that holds one points to the block. */
export const CONVERTIBLE_OLD_FIELDS: readonly (keyof Profile)[] = ["intensity", "breakdown_profile", "transition_role"];
/** A pointer, not a promise: the track may hold a value no conversion takes (an «Ένταση» 0, «σύντομο break»). */
export const OLD_FIELDS_LINK = "Μετατροπές παλιών πεδίων, στις Ρυθμίσεις";

export const CARD_TITLE = "Παλιά πεδία";
export const CARD_DESCRIPTION =
  "Πεδία που η εφαρμογή δεν ζητά πια. Οι τιμές τους μένουν αποθηκευμένες, φαίνονται σε κάθε κομμάτι κάτω από «Παλιά πεδία» και βρίσκονται με την αναζήτηση. Τρεις από αυτές μπορείς να τις αντιγράψεις σε νέα πεδία, μία μετατροπή τη φορά: γράφεται μόνο όπου το νέο πεδίο είναι άδειο, και η παλιά τιμή μένει όπως είναι.";

export const COPY_BUTTON = "Αντιγραφή…";
export const UNDO_BUTTON = "Αναίρεση…";
export const NO_TRACKS = "Κανένα κομμάτι";
export const NOTHING_TO_COPY = "Κανένα κομμάτι δεν χρειάζεται πια αντιγραφή.";
export const NOTHING_WRITTEN = "Δεν γράφτηκε τίποτα: κανένα κομμάτι δεν χρειάζεται πια αντιγραφή.";
export const NOTHING_TO_UNDO = "Δεν μένει κάτι να αναιρεθεί: όλες οι τιμές έχουν αλλάξει από τότε.";
export const BATCH_NOTHING_LEFT = "Όλες οι τιμές έχουν αλλάξει από τότε· δεν μένει κάτι να αναιρεθεί.";

const BACKUP = "Πριν από την αλλαγή γίνεται αντίγραφο ασφαλείας της βιβλιοθήκης· αν δεν γίνει, δεν γράφεται τίποτα.";
const UNDO = "Μπορείς να την αναιρέσεις αργότερα από εδώ.";
const DEFAULT_VOCABULARY = "Χαρακτήρας";

export function tracksText(n: number): string {
  return n === 1 ? "1 κομμάτι" : `${n.toLocaleString("el-GR")} κομμάτια`;
}

const has = (n: number) => (n === 1 ? "έχει" : "έχουν");

/** The vocabulary's name as the DJ has it now (he may have renamed it). */
export function vocabularyName(conversion: Pick<TasteConversion, "vocabulary_label"> | null | undefined): string {
  return conversion?.vocabulary_label || DEFAULT_VOCABULARY;
}

export function rowLabel(kind: TasteConversionKind, vocabulary: string = DEFAULT_VOCABULARY): string {
  if (kind === "intensity_energy") return "Ένταση → Ενέργεια";
  if (kind === "break_character") return `Διάλειμμα → ${vocabulary}`;
  return "Ρόλος μετάβασης «γέφυρα» → Ρόλος στο set";
}

export function rowHelp(conversion: TasteConversion): string {
  if (conversion.kind === "intensity_energy") {
    return "Η «Ενέργεια» παίρνει τον αριθμό της «Έντασης» όπως είναι, σε κομμάτια χωρίς ενέργεια, και τον διαβάζει στη ζώνη του: ένα 7 είναι «ώθηση». Μια «Ένταση» 0 δεν αντιγράφεται.";
  }
  if (conversion.kind === "break_character") {
    const vocabulary = vocabularyName(conversion);
    const words = conversion.parts.map(part => `«${valueLabel(part.source)}» → «${part.target}»`).join(", ");
    return `Δίνει τιμή στο λεξιλόγιο «${vocabulary}» από το παλιό «Διάλειμμα»: ${words}. Μόνο σε κομμάτια χωρίς καμία τιμή σε αυτό το λεξιλόγιο. Το «χωρίς break» και το «σύντομο break» δεν μεταφέρονται: λένε μόνο πόσο κρατά το break.`;
  }
  return "Ο «Ρόλος στο set» γίνεται «γέφυρα» σε κομμάτια που έχουν «γέφυρα» στο παλιό «Ρόλος μετάβασης» και κανέναν ρόλο στο set.";
}

/** Why the «Διάλειμμα» row offers nothing while the vocabulary is not loaded; null when it is. */
export function blockedNote(conversion: TasteConversion): string | null {
  if (conversion.blocked !== "no_vocabulary") return null;
  const n = conversion.source_count;
  const held = n === 0 ? "Κανένα κομμάτι δεν έχει τέτοιο «Διάλειμμα»."
    : n === 1 ? "1 κομμάτι έχει τέτοιο «Διάλειμμα»."
    : `${tracksText(n)} έχουν τέτοιο «Διάλειμμα».`;
  return `Το λεξιλόγιο «Χαρακτήρας» δεν έχει φορτωθεί σε αυτή τη βιβλιοθήκη, και η μετατροπή γράφει μόνο τιμές που υπάρχουν εκεί. Φόρτωσέ το από τα «Λεξιλόγια», πιο πάνω· μετά θα δεις εδώ πόσα κομμάτια θα πάρουν τιμή. ${held}`;
}

/** One line per vocabulary value that is gone while tracks wait for it. */
export function missingNotes(conversion: TasteConversion): string[] {
  if (conversion.blocked) return [];
  const vocabulary = vocabularyName(conversion);
  return conversion.parts.filter(part => part.missing && part.count > 0).map(part =>
    `Λείπει η τιμή «${part.target}» από το λεξιλόγιο «${vocabulary}», οπότε ${tracksText(part.count)} με «${valueLabel(part.source)}» ${part.count === 1 ? "μένει" : "μένουν"} ως ${has(part.count)}. Η «Φόρτωση λεξιλογίου DJ» την ξαναπροσθέτει.`);
}

/** «Έγινε 30 Νοε 2026, 21:52, σε 12 κομμάτια.» `when` is the date already written out (lib/names.ts answerDate). */
export function batchLine(batch: Pick<TasteConversionBatch, "count">, when: string): string {
  return `Έγινε ${when ? `${when}, ` : ""}σε ${tracksText(batch.count)}.`;
}

export interface ConfirmText { title: string; text: string; button: string }

/** The dialog before a run; `n` and `parts` come from its dry run. */
export function runConfirm(kind: TasteConversionKind, n: number, parts: TasteConversionPart[], vocabulary: string = DEFAULT_VOCABULARY): ConfirmText {
  const button = `Αντιγραφή σε ${tracksText(n)}`;
  if (kind === "intensity_energy") {
    return {
      title: rowLabel(kind),
      text: `Η «Ενέργεια» θα πάρει τον αριθμό της «Έντασης» σε ${tracksText(n)} που δεν ${has(n)} ενέργεια. Καμία ενέργεια που υπάρχει δεν αλλάζει, και η «Ένταση» μένει όπως είναι. ${BACKUP} ${UNDO}`,
      button,
    };
  }
  if (kind === "break_character") {
    const values = parts.filter(part => part.count > 0 && !part.missing).map(part => `«${part.target}» σε ${tracksText(part.count)}`).join(", ");
    return {
      title: rowLabel(kind, vocabulary),
      text: `Το λεξιλόγιο «${vocabulary}» θα πάρει μία τιμή σε ${tracksText(n)} που δεν ${has(n)} ακόμη καμία: ${values}. Καμία τιμή που υπάρχει δεν αλλάζει, και το «Διάλειμμα» μένει όπως είναι. ${BACKUP} ${UNDO}`,
      button,
    };
  }
  return {
    title: "Ρόλος στο set «γέφυρα»",
    text: `Ο «Ρόλος στο set» θα γίνει «γέφυρα» σε ${tracksText(n)} χωρίς ρόλο. Κανένας ρόλος που υπάρχει δεν αλλάζει, και ο παλιός «Ρόλος μετάβασης» μένει όπως είναι. ${BACKUP} ${UNDO}`,
    button,
  };
}

/** The dialog before an undo; `n` values are still as the run wrote them and `kept` have changed since. */
export function undoConfirm(kind: TasteConversionKind, n: number, kept: number, vocabulary: string = DEFAULT_VOCABULARY): ConfirmText {
  let text: string;
  if (kind === "intensity_energy") {
    text = `Η «Ενέργεια» θα αδειάσει σε ${tracksText(n)}, όπου έχει ακόμη τον αριθμό που έγραψε η μετατροπή.`
      + (kept ? ` Σε ${tracksText(kept)} η ενέργεια άλλαξε από τότε και μένει όπως είναι.` : "")
      + ` Η «Ένταση» δεν αλλάζει. ${BACKUP}`;
  } else if (kind === "break_character") {
    text = `Η τιμή που έδωσε η μετατροπή φεύγει από ${tracksText(n)}.`
      + (kept ? ` Σε ${tracksText(kept)} έχει ήδη φύγει.` : "")
      + ` Το «Διάλειμμα» δεν αλλάζει. ${BACKUP}`;
  } else {
    text = `Ο «Ρόλος στο set» γυρίζει σε ό,τι ήταν πριν (χωρίς ρόλο) σε ${tracksText(n)}, όπου είναι ακόμη «γέφυρα».`
      + (kept ? ` Σε ${tracksText(kept)} ο ρόλος άλλαξε από τότε και μένει όπως είναι.` : "")
      + ` Ο «Ρόλος μετάβασης» δεν αλλάζει. ${BACKUP}`;
  }
  return { title: `Αναίρεση: ${rowLabel(kind, vocabulary)}`, text, button: `Αναίρεση σε ${tracksText(n)}` };
}

export function runTitle(n: number): string {
  return n === 1 ? "Γράφτηκε 1 κομμάτι" : `Γράφτηκαν ${tracksText(n)}`;
}

export function undoTitle(n: number, kept: number): string {
  const rest = kept === 0 ? "" : kept === 1 ? " · 1 κομμάτι έμεινε όπως ήταν" : ` · ${tracksText(kept)} έμειναν όπως ήταν`;
  return `Αναιρέθηκε σε ${tracksText(n)}${rest}`;
}

/** Where the bundle taken before the write is, and how long it stays. */
export function backupLine(path: string): string {
  return `Αντίγραφο ασφαλείας της βιβλιοθήκης από πριν: ${path}. Κρατιέται όσο και τα αντίγραφα που κάνει η εφαρμογή όταν ανοίγει.`;
}

/**
 * What the page announces after a write or an undo so the Library, the decks, Set Builder and /tag follow: one profile
 * patch per track for a profile field, or "facets" when vocabulary values changed (facet lists, counts, the list cache;
 * `tagTrackIds` then names the tracks whose tags an open inspector reads again).
 */
export function conversionPatches(result: { field: "energy" | "set_role" | null; changes: TasteConversionChange[] }):
  { trackId: number; patch: Partial<Profile> }[] | "facets" {
  const field = result.field;
  if (field === null) return "facets";
  return result.changes.map(change => ({ trackId: change.track_id, patch: { [field]: change.value } as Partial<Profile> }));
}

/** The tracks whose vocabulary values a run or an undo changed; none for a profile field (its patches say it all). */
export function tagTrackIds(result: { field: "energy" | "set_role" | null; changes: TasteConversionChange[] }): number[] {
  return result.field === null ? result.changes.map(change => change.track_id) : [];
}
