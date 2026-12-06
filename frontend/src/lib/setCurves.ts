import type { LibraryProfile } from "./prefs";
import type { SetAnalysis } from "./types";

/** Set Builder's curves card per profile. The DJ rates energy and darkness; therapy rates arousal («Διέγερση») and
 *  valence and has no darkness control, so its second small line is the valence the set's tracks hold. */
export interface SetCurveCopy {
  heading: string;
  second: { label: string; field: "darkness_curve" | "valence_curve" };
}

export function setCurveCopy(profile: LibraryProfile): SetCurveCopy {
  return profile === "therapy"
    ? { heading: "Καμπύλη διέγερσης", second: { label: "Σθένος", field: "valence_curve" } }
    : { heading: "Καμπύλη ενέργειας", second: { label: "Σκοτεινότητα", field: "darkness_curve" } };
}

/** The second small line's raw values (a backend from before the valence line sends none). */
export function secondCurve(analysis: SetAnalysis, profile: LibraryProfile): (number | null)[] {
  return analysis[setCurveCopy(profile).second.field] ?? [];
}
