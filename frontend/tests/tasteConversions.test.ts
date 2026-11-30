import { describe, expect, test } from "bun:test";
import {
  BATCH_NOTHING_LEFT,
  CARD_DESCRIPTION,
  CARD_TITLE,
  NOTHING_TO_COPY,
  NOTHING_TO_UNDO,
  NOTHING_WRITTEN,
  backupLine,
  batchLine,
  blockedNote,
  conversionPatches,
  missingNotes,
  rowHelp,
  rowLabel,
  runConfirm,
  runTitle,
  tracksText,
  undoConfirm,
  undoTitle,
  vocabularyName,
} from "../src/lib/tasteConversions";
import type { TasteConversion, TasteConversionKind, TasteConversionPart } from "../src/lib/types";

const KINDS: TasteConversionKind[] = ["intensity_energy", "break_character", "bridge_role"];

const PARTS: TasteConversionPart[] = [
  { source: "long melodic break", target: "μελωδικό break", count: 3, missing: false },
  { source: "cinematic", target: "κινηματογραφικό break", count: 1, missing: false },
  { source: "fakeout", target: "fakeout", count: 0, missing: false },
];

function conversion(kind: TasteConversionKind, patch: Partial<TasteConversion> = {}): TasteConversion {
  return {
    kind, count: 4, blocked: null, source_count: 4,
    vocabulary_label: kind === "break_character" ? "Χαρακτήρας" : null,
    parts: kind === "break_character" ? PARTS : [],
    ...patch,
  };
}

describe("the words of the old-field conversions", () => {
  test("tracksText: singular, plural, and the Greek thousands dot", () => {
    expect(tracksText(0)).toBe("0 κομμάτια");
    expect(tracksText(1)).toBe("1 κομμάτι");
    expect(tracksText(1234)).toBe("1.234 κομμάτια");
  });

  test("each row says what is copied, where to, and what stays", () => {
    expect(rowLabel("intensity_energy")).toBe("Ένταση → Ενέργεια");
    expect(rowLabel("break_character", "Ύφος")).toBe("Διάλειμμα → Ύφος");
    expect(rowLabel("bridge_role")).toBe("Ρόλος μετάβασης «γέφυρα» → Ρόλος στο set");
    expect(rowHelp(conversion("intensity_energy"))).toContain("Μια «Ένταση» 0 δεν αντιγράφεται.");
    const help = rowHelp(conversion("break_character", { vocabulary_label: "Ύφος" }));
    expect(help).toContain("στο λεξιλόγιο «Ύφος»");
    expect(help).toContain("«μεγάλο μελωδικό break» → «μελωδικό break», «κινηματογραφικό» → «κινηματογραφικό break», «fakeout» → «fakeout»");
    expect(help).toContain("Το «χωρίς break» και το «σύντομο break» δεν μεταφέρονται");
    expect(rowHelp(conversion("bridge_role"))).toContain("κανέναν ρόλο στο set");
    expect(vocabularyName(conversion("break_character", { vocabulary_label: null }))).toBe("Χαρακτήρας");
    expect(vocabularyName(undefined)).toBe("Χαρακτήρας");
    expect(CARD_TITLE).toBe("Παλιά πεδία");
    expect(CARD_DESCRIPTION).toContain("γράφεται μόνο όπου το νέο πεδίο είναι άδειο, και η παλιά τιμή μένει όπως είναι");
  });

  test("the blocked note says what to do and how many tracks wait", () => {
    expect(blockedNote(conversion("break_character"))).toBeNull();
    const note = (n: number) => blockedNote(conversion("break_character", { blocked: "no_vocabulary", count: 0, source_count: n }))!;
    expect(note(0)).toContain("Φόρτωσέ το από τα «Λεξιλόγια», πιο πάνω");
    expect(note(0)).toEndWith("Κανένα κομμάτι δεν έχει τέτοιο «Διάλειμμα».");
    expect(note(1)).toEndWith("1 κομμάτι έχει τέτοιο «Διάλειμμα».");
    expect(note(12)).toEndWith("12 κομμάτια έχουν τέτοιο «Διάλειμμα».");
  });

  test("a missing vocabulary value is named with the tracks that wait for it", () => {
    expect(missingNotes(conversion("break_character"))).toEqual([]);
    const parts = [
      { ...PARTS[0], missing: true, count: 1 }, { ...PARTS[1], missing: true, count: 5 }, { ...PARTS[2], missing: true, count: 0 },
    ];
    const notes = missingNotes(conversion("break_character", { parts, vocabulary_label: "Ύφος" }));
    expect(notes).toEqual([
      "Λείπει η τιμή «μελωδικό break» από το λεξιλόγιο «Ύφος», οπότε 1 κομμάτι με «μεγάλο μελωδικό break» μένει ως έχει. Η «Φόρτωση λεξιλογίου DJ» την ξαναπροσθέτει.",
      "Λείπει η τιμή «κινηματογραφικό break» από το λεξιλόγιο «Ύφος», οπότε 5 κομμάτια με «κινηματογραφικό» μένουν ως έχουν. Η «Φόρτωση λεξιλογίου DJ» την ξαναπροσθέτει.",
    ]);
    expect(missingNotes(conversion("break_character", { parts, blocked: "no_vocabulary" }))).toEqual([]);
  });

  test("the run dialog names the count, that nothing is overwritten, the backup and the undo", () => {
    const one = runConfirm("intensity_energy", 1, []);
    expect(one.title).toBe("Ένταση → Ενέργεια");
    expect(one.button).toBe("Αντιγραφή σε 1 κομμάτι");
    expect(one.text).toStartWith("Η «Ενέργεια» θα πάρει τον αριθμό της «Έντασης» σε 1 κομμάτι που δεν έχει ενέργεια.");
    const many = runConfirm("intensity_energy", 12, []);
    expect(many.text).toContain("σε 12 κομμάτια που δεν έχουν ενέργεια. Καμία ενέργεια που υπάρχει δεν αλλάζει, και η «Ένταση» μένει όπως είναι.");
    expect(many.button).toBe("Αντιγραφή σε 12 κομμάτια");

    const broken = [...PARTS.slice(0, 2), { ...PARTS[2], count: 7, missing: true }];
    const breaks = runConfirm("break_character", 4, broken, "Ύφος");
    expect(breaks.title).toBe("Διάλειμμα → Ύφος");
    // Only values that will be written are listed: a missing one and an empty one are left out.
    expect(breaks.text).toContain("Το λεξιλόγιο «Ύφος» θα πάρει μία τιμή σε 4 κομμάτια που δεν έχουν ακόμη καμία: «μελωδικό break» σε 3 κομμάτια, «κινηματογραφικό break» σε 1 κομμάτι. Καμία τιμή");
    expect(breaks.text).toContain("το «Διάλειμμα» μένει όπως είναι");

    const bridge = runConfirm("bridge_role", 2, []);
    expect(bridge.title).toBe("Ρόλος στο set «γέφυρα»");
    expect(bridge.text).toStartWith("Ο «Ρόλος στο set» θα γίνει «γέφυρα» σε 2 κομμάτια χωρίς ρόλο. Κανένας ρόλος που υπάρχει δεν αλλάζει");
    for (const text of [one.text, many.text, breaks.text, bridge.text]) {
      expect(text).toContain("Πριν από την αλλαγή γίνεται αντίγραφο ασφαλείας της βιβλιοθήκης· αν δεν γίνει, δεν γράφεται τίποτα.");
      expect(text).toEndWith("Μπορείς να την αναιρέσεις αργότερα από εδώ.");
    }
  });

  test("the undo dialog counts what goes back and what stays", () => {
    const energy = undoConfirm("intensity_energy", 3, 0);
    expect(energy.title).toBe("Αναίρεση: Ένταση → Ενέργεια");
    expect(energy.button).toBe("Αναίρεση σε 3 κομμάτια");
    expect(energy.text).toBe("Η «Ενέργεια» θα αδειάσει σε 3 κομμάτια, όπου έχει ακόμη τον αριθμό που έγραψε η μετατροπή. Η «Ένταση» δεν αλλάζει. Πριν από την αλλαγή γίνεται αντίγραφο ασφαλείας της βιβλιοθήκης· αν δεν γίνει, δεν γράφεται τίποτα.");
    expect(undoConfirm("intensity_energy", 1, 2).text).toContain("σε 1 κομμάτι, όπου έχει ακόμη τον αριθμό που έγραψε η μετατροπή. Σε 2 κομμάτια η ενέργεια άλλαξε από τότε και μένει όπως είναι.");
    const breaks = undoConfirm("break_character", 2, 1, "Ύφος");
    expect(breaks.title).toBe("Αναίρεση: Διάλειμμα → Ύφος");
    expect(breaks.text).toStartWith("Η τιμή που έδωσε η μετατροπή φεύγει από 2 κομμάτια. Σε 1 κομμάτι έχει ήδη φύγει. Το «Διάλειμμα» δεν αλλάζει.");
    expect(undoConfirm("break_character", 2, 0).text).not.toContain("έχει ήδη φύγει");
    const bridge = undoConfirm("bridge_role", 1, 1);
    expect(bridge.text).toStartWith("Ο «Ρόλος στο set» γυρίζει σε ό,τι ήταν πριν (χωρίς ρόλο) σε 1 κομμάτι, όπου είναι ακόμη «γέφυρα». Σε 1 κομμάτι ο ρόλος άλλαξε από τότε και μένει όπως είναι. Ο «Ρόλος μετάβασης» δεν αλλάζει.");
    expect(undoConfirm("bridge_role", 4, 0).text).not.toContain("άλλαξε από τότε");
  });

  test("results, the batch line and the backup line", () => {
    expect(runTitle(1)).toBe("Γράφτηκε 1 κομμάτι");
    expect(runTitle(1234)).toBe("Γράφτηκαν 1.234 κομμάτια");
    expect(undoTitle(3, 0)).toBe("Αναιρέθηκε σε 3 κομμάτια");
    expect(undoTitle(3, 1)).toBe("Αναιρέθηκε σε 3 κομμάτια · 1 κομμάτι έμεινε όπως ήταν");
    expect(undoTitle(1, 4)).toBe("Αναιρέθηκε σε 1 κομμάτι · 4 κομμάτια έμειναν όπως ήταν");
    expect(batchLine({ count: 12 }, "30 Νοε 2026, 21:52")).toBe("Έγινε 30 Νοε 2026, 21:52, σε 12 κομμάτια.");
    expect(batchLine({ count: 1 }, "")).toBe("Έγινε σε 1 κομμάτι.");
    expect(backupLine("/lib/backups/cratemind-1")).toBe(
      "Αντίγραφο ασφαλείας της βιβλιοθήκης από πριν: /lib/backups/cratemind-1. Κρατιέται όσο και τα αντίγραφα που κάνει η εφαρμογή όταν ανοίγει.");
  });

  test("conversionPatches: one profile patch per written track, or the facets event for the vocabulary", () => {
    expect(conversionPatches({ field: "energy", changes: [{ track_id: 4, value: 7 }, { track_id: 9, value: null }] })).toEqual([
      { trackId: 4, patch: { energy: 7 } }, { trackId: 9, patch: { energy: null } },
    ]);
    expect(conversionPatches({ field: "set_role", changes: [{ track_id: 2, value: "bridge" }, { track_id: 3, value: "" }] })).toEqual([
      { trackId: 2, patch: { set_role: "bridge" } }, { trackId: 3, patch: { set_role: "" } },
    ]);
    expect(conversionPatches({ field: "energy", changes: [] })).toEqual([]);
    expect(conversionPatches({ field: null, changes: [] })).toBe("facets");
  });

  test("no text shows an internal key or a stored English word", () => {
    const texts = [CARD_TITLE, CARD_DESCRIPTION, NOTHING_TO_COPY, NOTHING_TO_UNDO, NOTHING_WRITTEN, BATCH_NOTHING_LEFT];
    for (const kind of KINDS) {
      texts.push(rowLabel(kind), rowHelp(conversion(kind)), undoConfirm(kind, 1, 0).text, undoConfirm(kind, 5, 2).text);
      for (const n of [1, 7]) {
        const confirm = runConfirm(kind, n, PARTS);
        texts.push(confirm.title, confirm.text, confirm.button);
      }
    }
    texts.push(blockedNote(conversion("break_character", { blocked: "no_vocabulary" }))!);
    texts.push(...missingNotes(conversion("break_character", { parts: PARTS.map(part => ({ ...part, missing: true, count: 2 })) })));
    const all = texts.join(" | ");
    for (const key of ["intensity_energy", "break_character", "bridge_role", "long melodic break", "cinematic", "no_vocabulary",
      "set_role", "transition_role", "breakdown_profile", "intensity", "undefined", "null"]) {
      expect(all, key).not.toContain(key);
    }
  });
});
