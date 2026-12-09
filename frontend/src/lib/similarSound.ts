/**
 * «Παρόμοιος ήχος»: the payload of `GET /tracks/{id}/similar` (backend/app/api/tracks.py get_similar,
 * services/sound_similarity.py) and the Greek the panel writes from it.
 */

export interface SimilarSoundItem {
  track_id: number;
  artist?: string | null;
  title?: string | null;
  file_name?: string | null;
  bpm?: number | null;
  key?: string | null;
  /** The key carries the uncertain mark (musical_key.resolve_key), as on a recommendation card. */
  key_uncertain?: boolean;
  style?: string | null;
  personal_status?: string | null;
  /** Cosine of the two sounds (whole vector); only the order uses it. */
  similarity: number;
  /** Share of the library farther from the seed than this track, 0–100. */
  percentile: number;
  /** The same share for the timbre alone and for the groove alone (null: a side has no BPM, so no groove). */
  timbre: number;
  groove: number | null;
}

export interface SimilarSoundResult {
  track_id: number;
  /** False while this track has no sound vector to compare. */
  measured: boolean;
  /** True when the analysis measured the track and found nothing to measure (silence, under 8 s): no run changes it. */
  unmeasurable?: boolean;
  /** True when the track's file is missing: the analysis never reads it, so no run changes it. */
  missing?: boolean;
  /** How many tracks of the library can be compared. */
  library_measured: number;
  items: SimilarSoundItem[];
}

/** A block this near (or nearer) is named on the row (sound_similarity.ALIKE_PERCENTILE). */
export const ALIKE_PERCENTILE = 90;
export const SIMILAR_LIMIT = 12;

export const SIMILAR_TITLE = "Παρόμοιος ήχος";
export const SIMILAR_HINT = "Κομμάτια με παρόμοιο ηχόχρωμα και groove, πέρα από BPM, key και είδος";

/** The parts of the sound the two tracks share, for the row's chips. */
export function similarReasons(item: Pick<SimilarSoundItem, "timbre" | "groove">): string[] {
  const out: string[] = [];
  if (item.timbre >= ALIKE_PERCENTILE) out.push("παρόμοιο ηχόχρωμα");
  if (item.groove != null && item.groove >= ALIKE_PERCENTILE) out.push("παρόμοιο groove");
  return out;
}

/** «Πιο κοντά από το 98% της συλλογής»: never rounds up to a share the track does not reach. */
export function closenessText(percentile: number): string {
  const share = Math.max(0, Math.min(99, Math.floor(percentile)));
  return `Πιο κοντά από το ${share}% της συλλογής`;
}

/** What the panel says when it has no rows; null when it has rows to show. */
export function emptySimilarText(result: SimilarSoundResult): { title: string; body: string } | null {
  if (result.items.length > 0) return null;
  const run = "Τρέξε «BPM + Key · μόνο νέα» στις Ρυθμίσεις › «Ανάλυση»: μετράει και τον ήχο.";
  if (result.unmeasurable) {
    return { title: "Ο ήχος αυτού του κομματιού δεν μετριέται", body: "Το αρχείο είναι σιωπηλό ή πολύ σύντομο, οπότε δεν έχει ήχο για σύγκριση." };
  }
  if (!result.measured && result.missing) {
    return { title: "Το αρχείο αυτού του κομματιού λείπει", body: "Η ανάλυση δεν διαβάζει αρχεία που λείπουν, οπότε δεν μετράει τον ήχο του. Σύνδεσε τον δίσκο του ή φέρε το αρχείο πίσω και κάνε σάρωση." };
  }
  if (result.library_measured < 2) {
    return { title: "Δεν έχει μετρηθεί ακόμη ο ήχος", body: `Η ανάλυση δεν έχει μετρήσει ακόμη τον ήχο των κομματιών. ${run}` };
  }
  if (!result.measured) {
    return { title: "Ο ήχος αυτού του κομματιού δεν έχει μετρηθεί", body: `Η ανάλυση δεν το έχει μετρήσει ακόμη. ${run}` };
  }
  return { title: "Κανένα άλλο κομμάτι", body: "Δεν βρέθηκε άλλο κομμάτι με μετρημένο ήχο για σύγκριση." };
}
