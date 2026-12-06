import { describe, expect, test } from "bun:test";
import { renderToString as renderMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import type { ReactElement } from "react";
import { OldProfileFields } from "../src/components/OldProfileFields";
import { clearOldField, oldProfileFields } from "../src/lib/oldProfileFields";
import type { Profile } from "../src/lib/types";

// The box links into Settings, so it renders inside a router, as it does in the app.
const renderToString = (element: ReactElement) => renderMarkup(<MemoryRouter>{element}</MemoryRouter>);

const EVERY: Partial<Profile> = {
  intensity: 6, chaos_level: 3, mixability: 4, confidence: 5, weirdness: 8, breakdown_profile: "long melodic break",
  bpm_jump_tolerance: "huge", dramatic_transition_candidate: true, can_cut_into: true, can_cut_out_of: false,
  transition_role: "safe_blend", tempo_bridge_score: 3, groove_type: "rolling", drop_profile: "slow", bassline_type: "galloping",
  lead_character: "acid", festival_time: "night", ritual_factor: "high", vocal_density: "loud", crowd_risk: "maybe",
};

describe("oldProfileFields", () => {
  test("every retired field with a value, in a fixed order, with Greek labels and no raw key", () => {
    const fields = oldProfileFields(EVERY);
    expect(fields.map(field => field.label)).toEqual([
      "Ένταση", "Χάος", "Mixability", "Σιγουριά", "Ιδιορρυθμία", "Διάλειμμα", "Ανοχή σε άλμα BPM", "Δραματικό",
      "Δέχεται cut-in", "Βγαίνει με cut-out", "Ρόλος μετάβασης", "Γέφυρα tempo", "Groove", "Drop", "Bassline", "Lead",
      "Ώρα festival", "Τελετουργικό", "Φωνή (παλιά τιμή)", "Ρίσκο για το floor (παλιά τιμή)",
    ]);
    const shown = fields.map(field => `${field.label} ${field.value}`).join(" | ");
    for (const key of Object.keys(EVERY)) expect(shown).not.toContain(key);
    const value = (label: string) => fields.find(field => field.label === label)?.value;
    expect(value("Διάλειμμα")).toBe("μεγάλο μελωδικό break");
    expect(value("Ανοχή σε άλμα BPM")).toBe("μεγάλο");
    expect(value("Δραματικό")).toBe("ναι");
    expect(value("Βγαίνει με cut-out")).toBe("όχι");
    expect(value("Ρόλος μετάβασης")).toBe("ασφαλές blend");
    expect(value("Ένταση")).toBe("6");
  });

  test("an empty profile, empty strings and the fields the new controls show are not listed", () => {
    expect(oldProfileFields(null)).toEqual([]);
    expect(oldProfileFields({})).toEqual([]);
    expect(oldProfileFields({ intensity: null, groove_type: "", energy: 8, darkness: 4, melody: 5, valence: 6, set_role: "peak",
      personal_status: "approved", psy_substyle: "forest", notes: "x", human_confirmed: true })).toEqual([]);
    expect(oldProfileFields({ vocal_density: "vocal", crowd_risk: "risky" })).toEqual([]);
    expect(oldProfileFields({ vocal_density: "none", crowd_risk: "ok" })).toEqual([]);
    expect(oldProfileFields({ vocal_density: "loud" }).map(field => field.label)).toEqual(["Φωνή (παλιά τιμή)"]);
  });

  test("«Καθάρισμα» is offered exactly on the values that still change a result", () => {
    const counts = (profile: Partial<Profile>, key: keyof Profile) => oldProfileFields(profile).find(field => field.key === key)?.counts;
    // Ιδιορρυθμία: only as the floor-risk rule reads it (7 or more, and the switch never set).
    expect(counts({ weirdness: 8 }, "weirdness")).toBe("μετρά ως ρίσκο για το floor");
    expect(counts({ weirdness: 7 }, "weirdness")).toBe("μετρά ως ρίσκο για το floor");
    expect(counts({ weirdness: 8, crowd_risk: "ok" }, "weirdness")).toBeNull();
    expect(counts({ weirdness: 8, crowd_risk: "risky" }, "weirdness")).toBeNull();
    expect(counts({ weirdness: 5 }, "weirdness")).toBeNull();
    // Ρόλος μετάβασης: only a bridge, and only while the track has no role (the recommender's rule). Auto no longer
    // reads safe_blend / dramatic_cut, so they show as old values without «Καθάρισμα».
    expect(counts({ transition_role: "safe_blend" }, "transition_role")).toBeNull();
    expect(counts({ transition_role: "DRAMATIC_CUT" }, "transition_role")).toBeNull();
    expect(oldProfileFields({ transition_role: "safe_blend" }).map(field => field.value)).toEqual(["ασφαλές blend"]);
    expect(counts({ transition_role: "bridge" }, "transition_role")).toBe("μετρά ως «γέφυρα» στις προτάσεις, όσο το κομμάτι δεν έχει ρόλο");
    expect(counts({ transition_role: "Bridge", set_role: "" }, "transition_role")).toBe("μετρά ως «γέφυρα» στις προτάσεις, όσο το κομμάτι δεν έχει ρόλο");
    expect(counts({ transition_role: "bridge", set_role: "closer" }, "transition_role")).toBeNull();
    expect(counts({ transition_role: "bridge", set_role: "peak" }, "transition_role")).toBeNull();
    expect(counts({ transition_role: "bridge, safe_blend" }, "transition_role")).toBe("μετρά ως «γέφυρα» στις προτάσεις, όσο το κομμάτι δεν έχει ρόλο");
    expect(counts({ transition_role: "bridge,safe_blend", set_role: "reset" }, "transition_role")).toBeNull();
    expect(counts({ transition_role: "tempo_bridge" }, "transition_role")).toBeNull();
    expect(counts({ can_cut_into: true }, "can_cut_into")).toContain("το προφίλ επιτρέπει cut");
    expect(counts({ can_cut_into: false }, "can_cut_into")).toBeNull();
    expect(counts({ can_cut_out_of: true }, "can_cut_out_of")).toContain("το προφίλ επιτρέπει cut");
    // Γέφυρα tempo: nothing reads the number any more, so the row stays and offers no «Καθάρισμα».
    expect(counts({ tempo_bridge_score: 2 }, "tempo_bridge_score")).toBeNull();
    expect(counts({ tempo_bridge_score: 0 }, "tempo_bridge_score")).toBeNull();
    expect(oldProfileFields({ tempo_bridge_score: 2 }).map(field => field.label)).toEqual(["Γέφυρα tempo"]);
    const counting = oldProfileFields(EVERY).filter(field => field.counts).map(field => field.key);
    expect(counting).toEqual(["weirdness", "can_cut_into"]);
    expect(oldProfileFields({ ...EVERY, transition_role: "bridge" }).filter(field => field.counts).map(field => field.key))
      .toEqual(["weirdness", "can_cut_into", "transition_role"]);
  });

  test("a clear writes that one field to empty, never to «όχι»", () => {
    expect(clearOldField({ key: "can_cut_into", label: "Δέχεται cut-in" }))
      .toEqual({ patch: { can_cut_into: null }, label: "δέχεται cut-in καθαρίστηκε", optimistic: false });
    expect(clearOldField({ key: "weirdness", label: "Ιδιορρυθμία" }).patch).toEqual({ weirdness: null });
  });
});

describe("the «Παλιά πεδία» box", () => {
  test("nothing for a track without old values", () => {
    expect(renderToString(<OldProfileFields profile={{ energy: 6 }} onWrite={() => {}} />)).toBe("");
    expect(renderToString(<OldProfileFields profile={null} onWrite={() => {}} />)).toBe("");
  });

  test("one bordered box, a row per field, «Καθάρισμα» only on the rows that count", () => {
    const html = renderToString(<OldProfileFields profile={EVERY} onWrite={() => {}} />);
    expect(html).toContain("Παλιά πεδία");
    expect(html).toContain("Μένουν αποθηκευμένες και βρίσκονται με την αναζήτηση.");
    expect(html.match(/divide-y divide-cm-border rounded-lg border border-cm-border/g)).toHaveLength(1);
    expect(html.match(/<li /g)).toHaveLength(20);
    expect(html.match(/aria-label="Καθάρισμα: ([^"]+)"/g)).toEqual([
      'aria-label="Καθάρισμα: Ιδιορρυθμία"', 'aria-label="Καθάρισμα: Δέχεται cut-in"',
    ]);
    const bridge = renderToString(<OldProfileFields profile={{ ...EVERY, transition_role: "bridge" }} onWrite={() => {}} />);
    expect(bridge.match(/aria-label="Καθάρισμα: ([^"]+)"/g)).toEqual([
      'aria-label="Καθάρισμα: Ιδιορρυθμία"', 'aria-label="Καθάρισμα: Δέχεται cut-in"', 'aria-label="Καθάρισμα: Ρόλος μετάβασης"',
    ]);
    for (const key of Object.keys(EVERY)) expect(html).not.toContain(key);
  });

  test("a track that holds a field a conversion reads points to the conversions in Settings", () => {
    const link = "Μετατροπές παλιών πεδίων, στις Ρυθμίσεις";
    for (const profile of [{ intensity: 6 }, { breakdown_profile: "cinematic" }, { transition_role: "bridge" }] as Partial<Profile>[]) {
      const html = renderToString(<OldProfileFields profile={profile} onWrite={() => {}} />);
      expect(html.split(link)).toHaveLength(2);
      expect(html).toContain('href="/settings?section=old-fields"');
    }
    const other = renderToString(<OldProfileFields profile={{ chaos_level: 3, weirdness: 8 }} onWrite={() => {}} />);
    expect(other).toContain("Χάος");
    expect(other).not.toContain(link);
    expect(other).not.toContain("section=old-fields");
  });
});
