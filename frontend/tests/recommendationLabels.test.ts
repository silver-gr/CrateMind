import { expect, test } from "bun:test";
import { identityAnchorLabel, translateJobMessage, translateRecommendationReason } from "../src/lib/labels";

test("recommendation tempo explanations display whole BPM values", () => {
  expect(translateRecommendationReason("+ BPM close: 180->179.98"))
    .toBe("+ BPM πολύ κοντά: 180->180");
  expect(translateRecommendationReason("+ → into B BPM near: 179.98->185.2"))
    .toBe("+ → προς B BPM κοντά: 180->185");
});

test("rounding tempo does not round unrelated recommendation values", () => {
  expect(translateRecommendationReason("+ energy band on target: 4"))
    .toBe("+ ενέργεια στον στόχο: ώθηση");
  expect(translateRecommendationReason("+ bridge candidate")).toBe("+ υποψήφια γέφυρα");
});

test("a failed new-track analysis reads fully in Greek in the scan message", () => {
  expect(translateJobMessage("added 5, updated 0, unchanged 2, missing 0, skipped duplicates 0 (new-track analysis failed)"))
    .toBe("Προστέθηκαν: 5, Ενημερώθηκαν: 0, Αμετάβλητα: 2, Λείπουν: 0, Παραλείφθηκαν διπλότυπα: 0 (η ανάλυση νέων κομματιών απέτυχε)");
});

test("an identity anchor never shows its raw method key", () => {
  expect(identityAnchorLabel({ method: "existing_exact_metadata" })).toBe("ίδια μεταδεδομένα");
  expect(identityAnchorLabel({ status: "rejected" })).toBe("προηγούμενη απόρριψη");
  expect(identityAnchorLabel({ method: "some_future_method" })).toBe("υπάρχουσα απόφαση");
});

test("merged moved files read in Greek in the scan message", () => {
  expect(translateJobMessage("added 9, updated 0, unchanged 5, missing 9, skipped duplicates 0, merged moved 9, analyzed 9, analysis failed 0"))
    .toBe("Προστέθηκαν: 9, Ενημερώθηκαν: 0, Αμετάβλητα: 5, Λείπουν: 9, Παραλείφθηκαν διπλότυπα: 0, Συγχωνεύτηκαν μετακινημένα: 9, Αναλύθηκαν: 9, Αποτυχίες ανάλυσης: 0");
});

test("new recommender reasons read in Greek", () => {
  expect(translateRecommendationReason("+ style match Hi-Tech")).toBe("+ ίδιο είδος: Hi-Tech");
  expect(translateRecommendationReason("+ style near Darkpsy->Forest")).toBe("+ κοντινό είδος: Darkpsy → Forest");
});

test("bridge tempo path reasons round BPM and draw arrows", () => {
  expect(translateRecommendationReason("+ BPM between A and B: 140->144.3->148"))
    .toBe("+ BPM ανάμεσα σε A και B: 140→144→148");
  expect(translateRecommendationReason("- BPM off the A-B path: 140->160->148"))
    .toBe("- BPM εκτός διαδρομής A→B: 140→160→148");
});

test("bridge-leg reasons keep the into-B prefix", () => {
  expect(translateRecommendationReason("+ → into B style near Darkpsy->Forest"))
    .toBe("+ → προς B κοντινό είδος: Darkpsy → Forest");
});

test("a half or double tempo match and an uncertain key are explained in Greek", () => {
  expect(translateRecommendationReason("+ BPM close at half tempo: 138->276.2"))
    .toBe("+ BPM πολύ κοντά: 138->276 (στο μισό tempo)");
  expect(translateRecommendationReason("+ → into B BPM near at double tempo: 140->71"))
    .toMatch(/BPM κοντά: 140->71 \(στο διπλό tempo\)$/);
  expect(translateRecommendationReason("+ BPM between A and B at half tempo: 138->280->142"))
    .toBe("+ BPM ανάμεσα σε A και B: 138→280→142 (στο μισό tempo)");
  expect(translateRecommendationReason("+ key adjacent 8a->9a (uncertain key)")).toBe("+ γειτονικό key 8A→9A (αβέβαιο key)");
  expect(translateRecommendationReason("+ key match 6a")).toBe("+ ταιριαστό key 6A");
  expect(translateRecommendationReason("- → into B key clash 8a->2b (uncertain key)"))
    .toMatch(/σύγκρουση key 8A→2B \(αβέβαιο key\)$/);
});

test("the «υφή» note on a key reason reads in Greek, alone and after an uncertain key", () => {
  expect(translateRecommendationReason("- key clash 8a->2b (texture: both)"))
    .toBe("- σύγκρουση key 8A→2B (και τα δύο «υφή»: το key μετρά λίγο)");
  expect(translateRecommendationReason("+ key match 8a (texture: one)"))
    .toBe("+ ταιριαστό key 8A (το ένα «υφή»: το key μετρά λιγότερο)");
  expect(translateRecommendationReason("+ key match 8a (uncertain key) (texture: both)"))
    .toBe("+ ταιριαστό key 8A (αβέβαιο key) (και τα δύο «υφή»: το key μετρά λίγο)");
  expect(translateRecommendationReason("- → into B key clash 8a->2b (texture: one)"))
    .toBe("- → προς B σύγκρουση key 8A→2B (το ένα «υφή»: το key μετρά λιγότερο)");
  expect(translateRecommendationReason("+ key adjacent 8a->9a (uncertain key) (texture: one)"))
    .toBe("+ γειτονικό key 8A→9A (αβέβαιο key) (το ένα «υφή»: το key μετρά λιγότερο)");
  // every line the scorer can write is fully Greek: no English word is left
  for (const fit of ["match 8a", "adjacent 8a->9a", "relative 8a->8b", "clash 8a->2b"]) {
    for (const suffix of ["", " (uncertain key)", " (texture: both)", " (texture: one)", " (uncertain key) (texture: both)", " (uncertain key) (texture: one)"]) {
      expect(translateRecommendationReason(`+ key ${fit}${suffix}`)).not.toMatch(/texture|uncertain|match|adjacent|relative|clash/);
    }
  }
});

test("a darkness step names its two bands in Greek", () => {
  expect(translateRecommendationReason("- darkness step 2->4")).toBe("- άλμα σκοτεινότητας: λίγο → πολύ");
  expect(translateRecommendationReason("- darkness step 5->1")).toBe("- άλμα σκοτεινότητας: βαθύ σκοτάδι → καθόλου");
  expect(translateRecommendationReason("- → into B darkness step 1->3")).toBe("- → προς B άλμα σκοτεινότητας: καθόλου → αρκετό");
  for (let from = 1; from <= 5; from++) {
    for (let to = 1; to <= 5; to++) {
      expect(translateRecommendationReason(`- darkness step ${from}->${to}`)).not.toMatch(/darkness|step|->|\d/);
    }
  }
});

test("the breather role's reason reads in Greek", () => {
  expect(translateRecommendationReason("+ breather role")).toBe("+ ρόλος «ανάσα»");
});

test("the energy fit names its bands in Greek", () => {
  expect(translateRecommendationReason("+ energy band on target: 4")).toBe("+ ενέργεια στον στόχο: ώθηση");
  expect(translateRecommendationReason("+ energy band near: 3 vs 4")).toBe("+ ενέργεια κοντά: ροή (στόχος ώθηση)");
  expect(translateRecommendationReason("+ energy band ok: 2 vs 4")).toBe("+ ενέργεια οκ: ζέσταμα (στόχος ώθηση)");
  expect(translateRecommendationReason("- energy band off: 1 vs 5")).toBe("- ενέργεια εκτός: ηρεμία (στόχος αιχμή)");
  for (const fit of ["near", "ok", "off"]) {
    for (let band = 1; band <= 5; band++) {
      expect(translateRecommendationReason(`+ energy band ${fit}: ${band} vs 3`)).not.toMatch(/energy|band|vs|\d/);
      expect(translateRecommendationReason(`+ energy band on target: ${band}`)).not.toMatch(/energy|band|target|\d/);
    }
  }
});
