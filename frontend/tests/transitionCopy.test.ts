import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  CURVE_EDIT_COPY, EDITOR_COPY, EQ_LABELS, FILTER_LABELS, GUIDE_COPY, LOOP_LABELS, MIX_COPY, PRESET_BLURBS, PRESET_GROUP_LABELS, PRESET_LABELS, REASON_LABELS, VOLUME_LABELS,
  STRUCTURE_COPY, describeAuto, loopLabel, presetHeading, presetLabel, reasonLabel, stretchChip, structureHint,
} from "../src/lib/transitions/copy";
import { tempoDeviation, tempoMatchRate } from "../src/lib/transitions/planner";
import { EQ_CURVES, FILTER_CURVES, LOOP_BEATS, PRESET_KEYS, REASON_CODES, VOLUME_CURVES } from "../src/lib/transitions/types";

// English that may stay in the UI: plan Decision 8, plus the DJ terms the app already shows untranslated
// (AGENTS.md: beatgrid; PlayerCues: Entry/Exit/Cue; DjayBeatgridCard: tempo; deck: pitch) and track/beat/grid from the copy table.
const ALLOWED_ENGLISH = [
  "bpm", "eq", "loop", "cut", "fade", "crossfade", "lp", "hp", "bar", "bars", "in", "out",
  "beat", "beatgrid", "grid", "track", "tempo", "pitch", "cue", "entry", "exit",
  // deck/decks and tracks as the rest of the app shows them.
  "deck", "decks", "tracks",
  // The FX rack's effect, as its own button names it.
  "echo",
  // «Ηρεμία και drop»: the DJ word for the moment the next track comes in at full weight.
  "drop",
  // What the owner's DJs call them; each is explained the first time a card uses it.
  "beats", "set", "groove", "intro", "outro", "build", "up", "break",
  // AGENTS.md lists it; the editor's «Αβέβαιο beatgrid» tips send the user to set it on the deck.
  "downbeat",
];
const GREEK = /[Ͱ-Ͽἀ-῿]/;
const stray = (label: string) => (label.match(/[A-Za-z]+/g) ?? []).filter(word => !ALLOWED_ENGLISH.includes(word.toLowerCase()));
const keyLike = /^[a-z]+(_[a-z]+)+$/;

const expectGreek = (labels: Record<string, string>, keys: readonly string[]) => {
  expect(Object.keys(labels).sort()).toEqual([...keys].sort());
  for (const key of keys) {
    const label = labels[key];
    expect(typeof label).toBe("string");
    expect(label.length).toBeGreaterThan(0);
    expect(stray(label)).toEqual([]);
    expect(label).not.toMatch(keyLike);
    expect(label).not.toBe(key);
  }
};

describe("transition copy", () => {
  test("every preset, curve and reason key has a Greek label", () => {
    expectGreek(PRESET_LABELS, PRESET_KEYS);
    expectGreek(VOLUME_LABELS, VOLUME_CURVES);
    expectGreek(EQ_LABELS, EQ_CURVES);
    expectGreek(FILTER_LABELS, FILTER_CURVES);
    expectGreek(REASON_LABELS, REASON_CODES);
  });

  test("the picker has Greek blurbs for its cells and a caption for each group", () => {
    expectGreek(PRESET_BLURBS, PRESET_KEYS.filter(k => k !== "custom"));
    for (const blurb of Object.values(PRESET_BLURBS)) expect(blurb).toMatch(GREEK);
    expectGreek(PRESET_GROUP_LABELS, ["general", "flow", "drops", "rescue", "simple"]);
    expect(PRESET_GROUP_LABELS).toEqual({
      general: "Γενικά", flow: "Ροή", drops: "Πάνω σε drop", rescue: "Δύσκολο ζευγάρι", simple: "Απλές",
    });
  });

  test("every reason code the backend's Auto can answer with is a frontend code, so it has its Greek", () => {
    // The backend's list (services/set_transitions.py REASON_CODES), read from the Python file.
    const path = fileURLToPath(new URL("../../backend/app/services/set_transitions.py", import.meta.url));
    if (!existsSync(path)) throw new Error(`UNKNOWN: ${path} is missing; the two reason lists cannot be compared`);
    const tuple = readFileSync(path, "utf8").match(/^REASON_CODES = \(([^)]*)\)/m)?.[1];
    if (!tuple) throw new Error("UNKNOWN: REASON_CODES was not found in set_transitions.py");
    const backend = [...tuple.matchAll(/"([a-z_]+)"/g)].map(match => match[1]);
    expect(backend.length).toBeGreaterThanOrEqual(10);
    expect(backend).toContain("texture_pair");
    for (const code of backend) expect(REASON_CODES as readonly string[]).toContain(code);
    // the frontend's list starts with the backend's, in its order, then holds the planner's own
    expect(REASON_CODES.slice(0, backend.length) as readonly string[]).toEqual(backend);
  });

  test("the «υφή» reason reads between the key and the tempo", () => {
    expect(describeAuto(["key_clash", "texture_pair", "bpm_close"])).toBe("ασύμβατα κλειδιά · και τα δύο «υφή» · κοντινό BPM");
    expect(describeAuto(["key_unknown", "texture_pair", "bpm_far"])).toBe("άγνωστο κλειδί · και τα δύο «υφή» · μακρινό BPM");
  });

  test("preset names are Greek words, not English with a Greek accent", () => {
    for (const key of PRESET_KEYS) expect(PRESET_LABELS[key]).toMatch(GREEK);
    expect(PRESET_LABELS.slam).toBe("Κόψιμο");
    expect(PRESET_LABELS.none).toBe("Χωρίς μετάβαση");
  });

  test("loop labels", () => {
    expect(LOOP_BEATS.map(loopLabel)).toEqual(["1 beat loop", "2 beat loop", "4 beat loop", "8 beat loop", "16 beat loop"]);
    expect(loopLabel(null)).toBe("Χωρίς loop");
    expect(LOOP_BEATS.map(b => LOOP_LABELS[b])).toEqual(LOOP_BEATS.map(loopLabel));
    expect(LOOP_LABELS.none).toBe("Χωρίς loop");
  });

  test("describeAuto joins the Greek reasons and drops unknown codes", () => {
    const text = describeAuto(["same_key", "bpm_close"]);
    expect(text).toContain("ίδιο κλειδί");
    expect(text).toContain("κοντινό BPM");
    expect(describeAuto(["same_key", "made_up_code"])).toBe("ίδιο κλειδί");
    expect(describeAuto([])).toBe("");
    expect(reasonLabel("made_up_code")).toBeNull();
  });

  test("the pill label names the resolved preset under Auto", () => {
    expect(presetLabel("auto", "blend")).toBe("Αυτόματο · Ανάμειξη");
    expect(presetLabel("auto", null)).toBe("Αυτόματο");
    expect(presetLabel("wave", null)).toBe("Κύμα");
  });

  test("the picker's heading: Auto with and without a resolved type, custom, a named type", () => {
    expect(presetHeading("auto", "blend")).toEqual({ name: "Αυτόματο → Ανάμειξη", blurb: PRESET_BLURBS.auto });
    expect(presetHeading("auto", null)).toEqual({ name: "Αυτόματο", blurb: PRESET_BLURBS.auto });
    expect(presetHeading("custom", "blend")).toEqual({ name: "Προσαρμογή", blurb: "Ρυθμίσεις ή καμπύλες αλλαγμένες με το χέρι" });
    expect(presetHeading("wave", "blend")).toEqual({ name: "Κύμα", blurb: PRESET_BLURBS.wave });
  });

  test("the unsure-grid chip and its three tips, one per side", () => {
    const tail = " είναι εκτίμηση ή δεν είναι σίγουρο πού αρχίζει το bar: οι αριθμοί των bars μπορεί να απέχουν ένα beat. Όρισε το downbeat στο deck για να το διορθώσεις.";
    expect(EDITOR_COPY.gridChip).toBe("Αβέβαιο beatgrid");
    expect(EDITOR_COPY.gridTipOut).toBe(`Το beatgrid του κομματιού που φεύγει${tail}`);
    expect(EDITOR_COPY.gridTipIn).toBe(`Το beatgrid του κομματιού που μπαίνει${tail}`);
    expect(EDITOR_COPY.gridTipBoth).toBe(`Το beatgrid και των δύο κομματιών${tail}`);
  });

  test("strip, pill and editor strings are Greek-only", () => {
    for (const label of Object.values(MIX_COPY)) expect(stray(label)).toEqual([]);
    for (const label of Object.values(EDITOR_COPY)) {
      expect(stray(label)).toEqual([]);
      expect(label).toMatch(GREEK);
    }
    expect(MIX_COPY.unmixable).toBe("χωρίς μίξη");
    expect(MIX_COPY.editorTitle).toBe("Επεξεργασία μετάβασης");
  });

  test("the words for shaping a curve by hand are Greek-only", () => {
    for (const label of Object.values(CURVE_EDIT_COPY)) {
      expect(stray(label)).toEqual([]);
      expect(label).toMatch(GREEK);
    }
    expect(CURVE_EDIT_COPY.notPlayable).toBe("Το παράθυρο δεν χωράει με αυτή τη διάρκεια: άλλαξε τη διάρκεια για να σχεδιάσεις.");
  });

  test("the guidance is Greek, and each sentence ends", () => {
    const { title, verdict, listenFor, avoidWhen, place, why, unknown, ...rest } = GUIDE_COPY;
    const plain = [...Object.values(rest), ...Object.values(title), ...Object.values(verdict)];
    const made = (table: Record<string, string | ((...args: never[]) => string)>, args: unknown[]) =>
      Object.values(table).map(text => (typeof text === "string" ? text : (text as (...a: unknown[]) => string)(...args)));
    const parts = made(Object.fromEntries(Object.entries(place).filter(([key]) => key.endsWith("Stop"))), [8]);
    // One stand-in for every first argument: an intro, and printed where a sentence takes the keys or a number.
    const intro = { bars: 12, outBars: 6, end: "drop", cue: true, toString: () => "12" };
    const sentences = [...Object.values(listenFor), ...Object.values(avoidWhen), ...made(why, [intro, 24, 8]), ...made(unknown, ["both"]),
      ...made(Object.fromEntries(Object.entries(place).filter(([key]) => !key.endsWith("Stop"))), ["5:06", ""])];
    for (const text of [...plain, ...parts, ...sentences]) {
      expect(stray(text)).toEqual([]);
      expect(text).toMatch(GREEK);
    }
    for (const text of sentences) expect(text).toMatch(/[.;]$/);
  });

  test("a count of 1 is «1 bar»", () => {
    const { why, place } = GUIDE_COPY;
    expect(why.journeyTail(1)).toBe("Αυτό που φεύγει έχει μόνο 1 bar κλείσιμο: δεν μένει κάτι να σβήσει.");
    expect([why.fadeGood(1), why.fadeOk(1), why.fadeAvoid(1)].map(text => text.match(/στ\S+ \d+ bars? της αλλαγής/)?.[0])).toEqual(Array(3).fill("στο 1 bar της αλλαγής"));
    expect(why.fadeGood(4)).toContain("στα 4 bars της αλλαγής");
    expect([place.beforeStop(1), place.afterStop(1), place.journey("5:06", 1)].join()).not.toContain("1 bars");
  });

  test("the right-click menu on a curve names its entries in Greek", () => {
    expect(CURVE_EDIT_COPY.removePoint).toBe("Αφαίρεση σημείου");
    expect(CURVE_EDIT_COPY.insertShape).toBe("Εισαγωγή σχήματος");
    expect([CURVE_EDIT_COPY.triangle, CURVE_EDIT_COPY.rampUp, CURVE_EDIT_COPY.rampDown, CURVE_EDIT_COPY.square])
      .toEqual(["Τρίγωνο", "Ράμπα προς τα πάνω", "Ράμπα προς τα κάτω", "Τετράγωνο"]);
  });
});

describe("«Χρονισμός από τη δομή»: the per-pair hint", () => {
  test("one part per side, from the planner's reasons", () => {
    expect(structureHint(["structure_out", "structure_in"], false)).toBe("Έξοδος: σε γραμμή φράσης · Είσοδος: το πρώτο μπάσο στην εναλλαγή");
    expect(structureHint(["structure_out"], false)).toBe("Έξοδος: σε γραμμή φράσης · Είσοδος: όπως πριν");
    expect(structureHint(["entry_cue", "structure_in", "bpm_out_of_range"], false)).toBe("Έξοδος: όπως πριν · Είσοδος: το πρώτο μπάσο στην εναλλαγή");
    expect(structureHint([], false)).toBe("Έξοδος: όπως πριν · Είσοδος: όπως πριν");
  });
  test("a draft that holds both anchors says so instead", () => {
    expect(structureHint(["structure_out", "structure_in"], true)).toBe(STRUCTURE_COPY.anchored);
    expect(STRUCTURE_COPY.anchored).toBe("Η μετάβαση έχει δικό της παράθυρο");
  });
  test("a placed intro names its actual incoming bars, while a skipped intro keeps the truthful entry line", () => {
    expect(reasonLabel("structure_intro")).toBe("με εισαγωγή πριν το μπάσο");
    expect(reasonLabel("intro_skipped")).toBe("χωρίς εισαγωγή");
    expect(structureHint(["structure_out", "structure_in", "structure_intro"], false, 10)).toBe("Έξοδος: σε γραμμή φράσης · Είσοδος: το πρώτο μπάσο στην εναλλαγή αλλά με 10 μπάρες εισαγωγή πριν το μπάσο");
    expect(structureHint(["intro_skipped"], false)).toBe("Έξοδος: όπως πριν · Είσοδος: όπως πριν · χωρίς εισαγωγή");
    expect(structureHint(["structure_intro"], false, 16)).toBe("Έξοδος: όπως πριν · Είσοδος: όπως πριν");
    expect(structureHint(["structure_in", "intro_skipped"], false)).toBe("Έξοδος: όπως πριν · Είσοδος: το πρώτο μπάσο στην εναλλαγή · χωρίς εισαγωγή");
    expect(structureHint(["structure_intro", "structure_in"], true, 16)).toBe(STRUCTURE_COPY.anchored);
  });
});

describe("stretch chips", () => {
  const on = { preset: "auto", tempo_match: true } as const, off = { preset: "auto", tempo_match: false } as const;
  test("8.0 % none, 8.1 % amber, 16.0 % amber, 16.1 % rose", () => {
    expect(stretchChip(0.08, on)).toBeNull();
    expect(stretchChip(0.081, on)).toMatchObject({ tone: "amber", label: "Stretch 8%" });
    expect(stretchChip(0.12, on)).toMatchObject({ tone: "amber", label: "Stretch 12%" });
    expect(stretchChip(0.16, on)).toMatchObject({ tone: "amber", label: "Stretch 16%" });
    expect(stretchChip(0.161, on)).toMatchObject({ tone: "rose", label: "Χωρίς ταίριασμα tempo" });
    expect(stretchChip(null, on)).toBeNull();
  });
  test("tempo match off: none at 12 %, rose at 20 %; «Χωρίς μετάβαση» never", () => {
    expect(stretchChip(0.12, off)).toBeNull();
    expect(stretchChip(0.2, off)?.tone).toBe("rose");
    expect(stretchChip(0.2, { preset: "none", tempo_match: true })).toBeNull();
    expect(stretchChip(0.12, { preset: "none", tempo_match: true })).toBeNull();
  });
  test("tempoDeviation folds octaves and is not capped", () => {
    expect(tempoDeviation(75, 150)).toBe(0);
    expect(tempoDeviation(140, 147)!).toBeCloseTo(0.0476, 4);
    expect(tempoDeviation(98, 160)!).toBeCloseTo(0.225, 9);
    expect(tempoDeviation(0, 120)).toBeNull();
    expect(stretchChip(tempoDeviation(75, 150), on)).toBeNull();
    expect(stretchChip(tempoDeviation(66, 150), on)).toMatchObject({ tone: "amber", label: "Stretch 12%" });   // a folded pair
  });
  test("tempoMatchRate is null exactly when tempoDeviation is over 16 %", () => {
    for (let out = 60; out <= 200; out += 0.7) for (const inn of [75, 98, 120, 126.3, 140, 145, 160, 174]) {
      expect(tempoMatchRate(out, 1, inn) == null).toBe(tempoDeviation(out, inn)! > 0.16);
    }
  });
  test("every label and tooltip is Greek text", () => {
    for (const chip of [stretchChip(0.12, on)!, stretchChip(0.2, on)!]) {
      expect(chip.title).toMatch(/[Ͱ-Ͽ]/);
      expect(chip.title).toContain("%");
    }
  });
});
