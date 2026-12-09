import { getPref, type LibraryProfile } from "./prefs";

/** Profile-dependent copy. The app remounts on a profile switch, so reading the pref per call is enough. */

export function libraryPlaceholder(profile: LibraryProfile = getPref("libraryProfile")): string {
  return profile === "therapy"
    ? "Αναζήτηση τίτλου, καλλιτέχνη ή σκοπού — π.χ. χαλάρωση Χατζιδάκις"
    : "Αναζήτηση — π.χ. energy:7-10 darkness:5-8 role:bridge bpm:148-155 status:approved";
}

export function quickPresets(profile: LibraryProfile = getPref("libraryProfile")): { q: string; label: string }[] {
  return profile === "therapy"
    ? [
      { q: "status:approved,weapon", label: "Εγκεκριμένα" },
      { q: "untagged", label: "Χωρίς χαρακτηρισμό" },
      { q: "never_played", label: "Δεν παίχτηκαν ακόμη" },
      { q: "not_recent:30", label: "Χωρίς play 30η" },
    ]
    : [
      { q: "weapons", label: "Bangers" },
      { q: "approved", label: "Εγκεκριμένα" },
      { q: "untagged", label: "Χωρίς χαρακτηρισμό" },
      { q: "role:bridge", label: "Γέφυρες" },
    ];
}

export type LibraryPreset = { label: string; q: string; flagship?: boolean };

/** The quick-search chips under the Library search box. */
export function libraryPresets(profile: LibraryProfile = getPref("libraryProfile")): LibraryPreset[] {
  return profile === "therapy"
    ? [
      { label: "Όλα", q: "" },
      { label: "Χωρίς χαρακτηρισμό", q: "untagged" },
      // Therapy shows a DJ weapon as approved, so the preset includes weapons.
      { label: "Εγκεκριμένα", q: "status:approved,weapon" },
      { label: "Χωρίς play 30η", q: "not_recent:30" },
      { label: "Δεν παίχτηκαν ακόμη", q: "never_played" },
    ]
    : [
      { label: "Όλα", q: "" },
      { label: "Χωρίς χαρακτηρισμό", q: "untagged" },
      { label: "Εγκεκριμένα", q: "approved" },
      { label: "Bangers", q: "weapons" },
      { label: "Γέφυρα", q: "role:bridge" },
      // An older «κορύφωση» role still counts beside the top energy band.
      { label: "Κορύφωση", q: "energy:9+ OR role:peak" },
      { label: "Ρίσκο", q: "risky" },
      // Ready filters in place of a time-of-day field. 0, not 1: a stored 0 reads «καθόλου» and must be found.
      { label: "Πρωινά", q: "darkness:0-2 melody:7+" },
      { label: "Νυχτερινά", q: "darkness:5-8" },
      { label: "Βαθιά νύχτα", q: "darkness:9+" },
      { label: "Για άνοιγμα", q: "role:opener" },
      { label: "Για κλείσιμο", q: "role:closer" },
      { label: "Χωρίς play 30η", q: "not_recent:30" },
      { label: "Ξεχασμένα εγκεκριμένα", q: "status:approved not_recent:90" },
      // «Κενά συλλογής»'s two lists: exactly its gems (GEM_QUERY in backend/app/services/collection_gaps.py), and the
      // tracks played most lately (plays of all time, any status: near its «Πολυπαιγμένα», not the same list, so not its name).
      { label: "Ξεχασμένα διαμάντια", q: "status:approved,weapon not_recent:90 -missing" },
      { label: "Παίζονται συχνά", q: "played_recently:90 plays:3+ sort:-plays" },
      { label: "Αποσυρμένα για ξανά", q: "status:retired not_recent:180" },
      { label: "Δεν παίχτηκαν ποτέ", q: "never_played" },
      {
        label: "Bangers για γέφυρα κορύφωσης",
        q: "status:approved darkness:7+ energy:7+ bpm:150-160 role:bridge not_recent:30",
        flagship: true,
      },
    ];
}

export function toolsHeading(profile: LibraryProfile = getPref("libraryProfile")): string {
  return profile === "therapy" ? "Εργαλεία" : "Εργαλεία DJ";
}
