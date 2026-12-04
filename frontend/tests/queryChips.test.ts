import { describe, expect, test } from "bun:test";
import { chipParts, parseQueryChips } from "../src/lib/queryChips";

const labels = (query: string, profile: "dj" | "therapy") => parseQueryChips(query, [], profile).map(chip => chip.label);

describe("query chips name the DJ profile's bands", () => {
  const QUERY = "energy:7-8 darkness:9+ melody:0-3 energy:3-8 darkness:6- energy:8-9 energy:8";

  test("a range on band bounds reads as bands; anything else keeps its numbers", () => {
    expect(labels(QUERY, "dj")).toEqual([
      "ενέργεια ώθηση", "σκοτεινότητα βαθύ σκοτάδι", "μελωδία υφή", "ενέργεια ζέσταμα–ώθηση", "σκοτεινότητα έως αρκετό",
      "ενέργεια 8–9", "ενέργεια 8",
    ]);
  });

  test("therapy keeps numbers for the same query", () => {
    expect(labels(QUERY, "therapy")).toEqual([
      "διέγερση 7–8", "σκοτεινότητα ≥ 9", "μελωδία 0–3", "διέγερση 3–8", "σκοτεινότητα ≤ 6", "διέγερση 8–9", "διέγερση 8",
    ]);
  });

  test("the lowest band starts at 0 or 1; open ranges; the ready filters' and the histogram's queries", () => {
    expect(labels("energy:0-2 energy:1-2 darkness:0-2", "dj")).toEqual(["ενέργεια ηρεμία", "ενέργεια ηρεμία", "σκοτεινότητα καθόλου"]);
    expect(labels("energy:7+ energy:9+ energy:2- melody:7+ melody:4-6 darkness:5-8", "dj")).toEqual([
      "ενέργεια ώθηση και πάνω", "ενέργεια αιχμή", "ενέργεια ηρεμία", "μελωδία μελωδικό", "μελωδία μοτίβα", "σκοτεινότητα αρκετό–πολύ",
    ]);
    // Off the bounds, backwards, or not a range of this scale: numbers as before.
    expect(labels("energy:2-3 energy:8+ darkness:8-3 melody:1-2 valence:7-8", "dj")).toEqual([
      "ενέργεια 2–3", "ενέργεια ≥ 8", "σκοτεινότητα 8–3", "μελωδία 1–2", "σθένος 7–8",
    ]);
    expect(labels("-energy:9+", "dj")).toEqual(["όχι ενέργεια αιχμή"]);
  });

  test("role, voice and floor-risk tokens read in Greek", () => {
    expect(labels("role:reset role:opener role:peak", "dj")).toEqual(["ρόλος ανάσα", "ρόλος άνοιγμα", "ρόλος κορύφωση"]);
    expect(labels("vocal:vocal vocal:samples vocal:none vocal:loud", "dj")).toEqual([
      "φωνή: φωνητικό", "φωνή: ομιλία / samples", "φωνή: χωρίς φωνή", "φωνή: loud",
    ]);
    expect(labels("crowd:risky crowd:ok crowd:maybe risky", "dj")).toEqual([
      "ρίσκο για το floor", "χωρίς ρίσκο για το floor", "ρίσκο για το floor: maybe", "ρίσκο για το floor",
    ]);
  });

  test("the measured queue's token reads in Greek, negated too", () => {
    expect(labels("needs_downbeat -needs_downbeat", "dj")).toEqual(["χρειάζεται downbeat", "όχι χρειάζεται downbeat"]);
  });

  test("a typed token of a retired field still shows what it means", () => {
    expect(labels("tolerance:huge dramatic weirdness:7+ break:long", "dj")).toEqual(["ανοχή μεγάλο", "δραματικό", "ιδιορρυθμία ≥ 7", "long break"]);
  });
});

test("a chip says which part of its label is the value, so the search button can set it apart", () => {
  const parts = (query: string) => parseQueryChips(query, [{ key: "character", label: "Χαρακτήρας" } as never], "dj").map(chipParts);
  expect(parts('artist:"KrankZinnig" bpm:148-155 energy:7-8 character:fakeout sort:-bpm')).toEqual([
    ["καλλιτέχνης ", "KrankZinnig", ""], ["", "148–155", " BPM"], ["ενέργεια ", "ώθηση", ""],
    ["Χαρακτήρας: ", "fakeout", ""], ["ταξινόμηση: ", "BPM ↓", ""],
  ]);
  // A chip with no caption is all value; «όχι» is a caption; the «ή» between two terms has no value.
  expect(parts("status:weapon OR -risky")).toEqual([["", "banger", ""], ["ή", "", ""], ["όχι ", "ρίσκο για το floor", ""]]);
});
