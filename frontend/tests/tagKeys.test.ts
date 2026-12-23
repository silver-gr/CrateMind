import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  STATUS_PAD_KEYS, THERAPY_STATUS_PAD_KEYS, bandAction, cuePadKeysEnabled, digitFromEvent, isCueJumpKey, letterFromEvent, optionDigitAction, optionKeyName,
  queueShortcuts, ratingBankPad, roleAction, statusBankAction, statusPadKeys, tagBankAction, tagKeyAction, tagRoutePadKey, undoPatch, writeLabel, writeTagAction, type TagWriteIo,
} from "../src/lib/tagKeys";

describe("tagKeyAction (the /tag key table)", () => {
  test("1-5 are the energy bands, Shift + 1-5 the darkness bands, 6-8 the melody bands; Shift + 6-8, 9 and 0 write nothing", () => {
    expect(tagKeyAction("3", false, "dj")).toEqual({ patch: { energy: 6 }, label: "ενέργεια ροή", optimistic: false });
    expect(tagKeyAction("3", true, "dj")).toEqual({ patch: { darkness: 6 }, label: "σκοτεινότητα αρκετό", optimistic: false });
    expect(["1", "2", "3", "4", "5"].map(key => tagKeyAction(key, false, "dj")?.patch.energy)).toEqual([2, 4, 6, 8, 10]);
    expect(["1", "2", "3", "4", "5"].map(key => tagKeyAction(key, true, "dj")?.patch.darkness)).toEqual([2, 4, 6, 8, 10]);
    expect(["6", "7", "8"].map(key => tagKeyAction(key, false, "dj"))).toEqual([1, 2, 3].map(band => bandAction("melody", band, "dj")));
    expect(["6", "7", "8"].map(key => tagKeyAction(key, false, "dj")?.patch.melody)).toEqual([2, 5, 8]);
    for (const key of ["6", "7", "8"]) expect(tagKeyAction(key, true, "dj")).toBeNull();
    for (const key of ["9", "0"]) for (const shift of [false, true]) expect(tagKeyAction(key, shift, "dj")).toBeNull();
    expect(tagKeyAction("3", false)).toEqual(tagKeyAction("3", false, "dj")); // the DJ profile is the default
  });

  test("letters: M and Shift + M melody, O B R L the four roles, W A X the statuses; P is retired", () => {
    expect(tagKeyAction("m", false, "dj")).toEqual({ patch: { melody: 8 }, label: "μελωδία μελωδικό", optimistic: false });
    expect(tagKeyAction("M", true, "dj")).toEqual({ patch: { melody: 2 }, label: "μελωδία υφή", optimistic: false });
    const table: Record<string, [object, string]> = {
      o: [{ set_role: "opener" }, "ρόλος άνοιγμα"], b: [{ set_role: "bridge" }, "ρόλος γέφυρα"], r: [{ set_role: "reset" }, "ρόλος ανάσα"],
      l: [{ set_role: "closer" }, "ρόλος κλείσιμο"],
      w: [{ personal_status: "weapon" }, "BANGER"], a: [{ personal_status: "approved" }, "εγκεκριμένο"], x: [{ personal_status: "avoid" }, "απόφυγε"],
    };
    for (const [key, [patch, label]] of Object.entries(table)) {
      expect(tagKeyAction(key, false, "dj")).toEqual({ patch, label, optimistic: true });
      expect(tagKeyAction(key.toUpperCase(), true, "dj")).toEqual({ patch, label, optimistic: true });
    }
    for (const key of ["o", "b", "r", "l"]) expect(tagKeyAction(key, false, "dj")).toEqual(roleAction(table[key][0] && (table[key][0] as { set_role: string }).set_role));
    for (const key of ["p", "P", "j", "k", "z", "Enter", " ", "ArrowLeft"]) expect(tagKeyAction(key, false, "dj")).toBeNull();
  });

  test("the cue-jump guard: 1-8 without Shift while a deck owns playback keys", () => {
    expect(isCueJumpKey("1", false, true)).toBe(true);
    expect(isCueJumpKey("8", false, true)).toBe(true);
    expect(isCueJumpKey("9", false, true)).toBe(false);
    expect(isCueJumpKey("0", false, true)).toBe(false);
    expect(isCueJumpKey("1", true, true)).toBe(false);
    expect(isCueJumpKey("1", false, false)).toBe(false);
    expect(isCueJumpKey("a", false, true)).toBe(false);
  });
});

describe("bank pads", () => {
  test("rating bank (DJ): pads 1-5 energy, 6-8 melody, Shift + 1-5 darkness, Shift + 6-8 the statuses", () => {
    const row = (from: number) => Array.from({ length: 8 }, (_, i) => ratingBankPad(from + i, "dj")!);
    expect(row(0).map(pad => pad.action.patch)).toEqual([
      { energy: 2 }, { energy: 4 }, { energy: 6 }, { energy: 8 }, { energy: 10 }, { melody: 2 }, { melody: 5 }, { melody: 8 },
    ]);
    expect(row(0).map(pad => pad.label)).toEqual(["ηρεμία", "ζέσταμα", "ροή", "ώθηση", "αιχμή", "υφή", "μοτίβα", "μελωδικό"]);
    expect(row(0).map(pad => pad.caption)).toEqual([...Array(5).fill("ενέργεια"), ...Array(3).fill("μελωδία")]);
    expect(row(8).map(pad => pad.action.patch)).toEqual([
      { darkness: 2 }, { darkness: 4 }, { darkness: 6 }, { darkness: 8 }, { darkness: 10 },
      { personal_status: "approved" }, { personal_status: "weapon" }, { personal_status: "avoid" },
    ]);
    expect(row(8).map(pad => pad.label)).toEqual(["καθόλου", "λίγο", "αρκετό", "πολύ", "βαθύ σκοτάδι", "εγκεκριμένο", "BANGER", "απόφυγε"]);
    expect(row(8).map(pad => pad.caption)).toEqual([...Array(5).fill("σκοτεινότητα"), ...Array(3).fill("κατάσταση")]);
    for (let pad = 0; pad < 16; pad++) expect(tagBankAction(pad, "dj")).toEqual(ratingBankPad(pad, "dj")!.action);
    // The pads write what the keys write.
    expect(tagBankAction(4, "dj")).toEqual(tagKeyAction("5", false, "dj"));
    expect(tagBankAction(7, "dj")).toEqual(tagKeyAction("m", false, "dj"));
    expect(tagBankAction(14, "dj")).toEqual(tagKeyAction("w", false, "dj"));
    expect([tagBankAction(-1), tagBankAction(16), tagBankAction(1.5), ratingBankPad(16, "dj")]).toEqual([null, null, null, null]);
  });

  test("status bank: pads 0-6 are a w x b o r l, the same as the /tag keys", () => {
    expect(STATUS_PAD_KEYS).toEqual(["a", "w", "x", "b", "o", "r", "l"]);
    expect(statusPadKeys("dj")).toBe(STATUS_PAD_KEYS);
    STATUS_PAD_KEYS.forEach((key, pad) => expect(statusBankAction(pad, "dj")).toEqual(tagKeyAction(key, false, "dj")));
    expect(STATUS_PAD_KEYS.map((_, pad) => statusBankAction(pad, "dj")?.label)).toEqual(
      ["εγκεκριμένο", "BANGER", "απόφυγε", "ρόλος γέφυρα", "ρόλος άνοιγμα", "ρόλος ανάσα", "ρόλος κλείσιμο"]);
    expect([statusBankAction(7), statusBankAction(-1)]).toEqual([null, null]);
  });
});

describe("writeTagAction", () => {
  function io(over: Partial<TagWriteIo> = {}) {
    const log: unknown[][] = [];
    const out: TagWriteIo = {
      track: () => ({ id: 7, title: "Song" }),
      update: async (id, patch) => { log.push(["update", id, patch]); },
      toast: { success: m => log.push(["ok", m]), error: m => log.push(["err", m]) },
      emit: id => log.push(["emit", id]),
      ...over,
    };
    return { out, log };
  }

  test("writes the energy to the track held at the press, confirms with a toast and announces the profile update", async () => {
    const { out, log } = io();
    expect(await writeTagAction(tagBankAction(3, "dj"), out, "dj")).toBe(true);
    expect(log).toEqual([["update", 7, { energy: 8 }], ["ok", "Song: ενέργεια ώθηση"], ["emit", 7]]);
  });

  test("the track is snapshotted before the write: a deck reloaded mid-request still reports the original id", async () => {
    let current = { id: 7, title: "Song" };
    const { out, log } = io({ track: () => current, update: async id => { current = { id: 8, title: "Other" }; log.push(["update", id]); } });
    await writeTagAction(statusBankAction(1), out);
    expect(log).toEqual([["update", 7], ["ok", "Song: BANGER"], ["emit", 7]]);
  });

  test("an empty deck, a missing action or a failed write does nothing / reports the error without announcing", async () => {
    const empty = io({ track: () => null });
    expect(await writeTagAction(tagBankAction(0), empty.out)).toBe(false);
    expect(empty.log).toEqual([]);
    const none = io();
    expect(await writeTagAction(null, none.out)).toBe(false);
    expect(none.log).toEqual([]);
    const failing = io({ update: async () => { throw new Error("offline"); } });
    expect(await writeTagAction(tagBankAction(0), failing.out)).toBe(false);
    expect(failing.log).toEqual([["err", "offline"]]);
  });

  test("therapy: the «A» status pad on a DJ weapon (shown as approved) writes nothing, like the «A» key", async () => {
    const weapon = io({ status: async id => { weapon.log.push(["status", id]); return "weapon"; } });
    expect(await writeTagAction(statusBankAction(0, "therapy"), weapon.out, "therapy")).toBe(false);
    expect(weapon.log).toEqual([["status", 7]]);
    const dj = io({ status: async () => "weapon" });
    expect(await writeTagAction(statusBankAction(0, "dj"), dj.out, "dj")).toBe(true);
    expect(dj.log[0]).toEqual(["update", 7, { personal_status: "approved" }]);
    for (const current of ["approved", "testing", null]) {
      const other = io({ status: async () => current });
      expect(await writeTagAction(statusBankAction(0, "therapy"), other.out, "therapy")).toBe(true);
      expect(other.log[0]).toEqual(["update", 7, { personal_status: "approved" }]);
    }
    const unread = io({ status: async () => { throw new Error("offline"); } });
    expect(await writeTagAction(statusBankAction(0, "therapy"), unread.out, "therapy")).toBe(false);
    expect(unread.log).toEqual([["err", "offline"]]);
  });
});

describe("fast rating writes («ζέσταμα → ροή» and «Αναίρεση»)", () => {
  function io(values?: TagWriteIo extends { track: () => infer T } ? NonNullable<T>["values"] : never) {
    const log: unknown[][] = [];
    const undos: (() => void)[] = [];
    const out: TagWriteIo = {
      track: () => ({ id: 7, title: "Song", values }),
      update: async (id, patch) => { log.push(["update", id, patch]); },
      toast: {
        success: m => log.push(["ok", m]),
        error: m => log.push(["err", m]),
        undo: (m, onUndo) => { log.push(["undo-toast", m]); undos.push(onUndo); },
      },
      emit: (id, patch) => log.push(["emit", id, patch]),
    };
    return { out, log, undos };
  }

  test("a band press stores the band's value and is named by the band; null clears the rating", () => {
    expect(bandAction("energy", 3, "dj")).toEqual({ patch: { energy: 6 }, label: "ενέργεια ροή", optimistic: false });
    expect(bandAction("energy", 5, "dj").patch).toEqual({ energy: 10 });
    expect(bandAction("darkness", 5, "dj")).toEqual({ patch: { darkness: 10 }, label: "σκοτεινότητα βαθύ σκοτάδι", optimistic: false });
    expect(bandAction("melody", 1, "dj")).toEqual({ patch: { melody: 2 }, label: "μελωδία υφή", optimistic: false });
    expect(bandAction("melody", 3, "dj").patch).toEqual({ melody: 8 });
    expect(bandAction("energy", null, "dj")).toEqual({ patch: { energy: null }, label: "ενέργεια χωρίς τιμή", optimistic: false });
    expect(() => bandAction("melody", 4, "dj")).toThrow();
  });

  test("a write over a value names both bands and its undo writes the old value back", async () => {
    const { out, log, undos } = io({ energy: 6, darkness: 3 });
    expect(await writeTagAction(bandAction("energy", 4, "dj"), out, "dj")).toBe(true);
    expect(log).toEqual([["update", 7, { energy: 8 }], ["undo-toast", "Song: ενέργεια ροή → ώθηση"], ["emit", 7, { energy: 8 }]]);
    undos[0]();
    await Bun.sleep(0);
    expect(log.slice(3)).toEqual([["update", 7, { energy: 6 }], ["ok", "Song: αναιρέθηκε"], ["emit", 7, { energy: 6 }]]);
  });

  test("a first write undoes to empty; a status undoes to «unknown», the column's empty value", async () => {
    expect(undoPatch({ energy: 8 }, { energy: null })).toEqual({ energy: null });
    expect(undoPatch({ darkness: 5 }, {})).toEqual({ darkness: null });
    expect(undoPatch({ personal_status: "approved" }, { personal_status: null })).toEqual({ personal_status: "unknown" });
    expect(undoPatch({ personal_status: "unknown" }, { personal_status: "weapon" })).toEqual({ personal_status: "weapon" });
    const { out, log } = io({ energy: null });
    await writeTagAction(bandAction("energy", 5, "dj"), out, "dj");
    expect(log[1]).toEqual(["undo-toast", "Song: ενέργεια αιχμή"]);
    // A clear is undone to the value it removed, whatever it was (an older 7 is put back as 7).
    const cleared = io({ energy: 7 });
    await writeTagAction(bandAction("energy", null, "dj"), cleared.out, "dj");
    expect(cleared.log.slice(0, 2)).toEqual([["update", 7, { energy: null }], ["undo-toast", "Song: ενέργεια χωρίς τιμή"]]);
    cleared.undos[0]();
    await Bun.sleep(0);
    expect(cleared.log[3]).toEqual(["update", 7, { energy: 7 }]);
  });

  test("the label names a replaced band only (a number in therapy); the same value again writes without an undo", async () => {
    expect(writeLabel(bandAction("energy", 3, "dj"), { energy: 4 }, "dj")).toBe("ενέργεια ζέσταμα → ροή");
    expect(writeLabel(bandAction("darkness", 2, "dj"), { darkness: 9 }, "dj")).toBe("σκοτεινότητα βαθύ σκοτάδι → λίγο");
    expect(writeLabel(bandAction("melody", 3, "dj"), { melody: 0 }, "dj")).toBe("μελωδία υφή → μελωδικό");
    // The same band: an older 7 pressed to «ώθηση» stores 8 and reads as the band alone.
    expect(writeLabel(bandAction("energy", 4, "dj"), { energy: 7 }, "dj")).toBe("ενέργεια ώθηση");
    expect(writeLabel(bandAction("darkness", 2, "dj"), { darkness: null }, "dj")).toBe("σκοτεινότητα λίγο");
    expect(writeLabel(bandAction("darkness", 2, "dj"), undefined, "dj")).toBe("σκοτεινότητα λίγο");
    expect(writeLabel(bandAction("energy", null, "dj"), { energy: 6 }, "dj")).toBe("ενέργεια χωρίς τιμή");
    expect(writeLabel(tagKeyAction("a", false)!, { personal_status: "testing" })).toBe("εγκεκριμένο");
    // Therapy keeps its ten steps and its numbers.
    expect(writeLabel({ patch: { energy: 4 }, label: "διέγερση 4", optimistic: false }, { energy: 2 }, "therapy")).toBe("διέγερση 2 → 4");
    expect(writeLabel({ patch: { valence: 8 }, label: "σθένος 8", optimistic: false }, { valence: 6 }, "dj")).toBe("σθένος 6 → 8");
    const { out, log } = io({ energy: 6 });
    await writeTagAction(bandAction("energy", 3, "dj"), out, "dj");
    expect(log[1]).toEqual(["ok", "Song: ενέργεια ροή"]);
  });

  test("without shown values (the pad banks) nothing changes: a plain confirmation and no undo", async () => {
    const { out, log, undos } = io();
    await writeTagAction(tagBankAction(4, "dj"), out, "dj");
    expect(log).toEqual([["update", 7, { energy: 10 }], ["ok", "Song: ενέργεια αιχμή"], ["emit", 7, { energy: 10 }]]);
    expect(undos).toEqual([]);
  });
});

describe("deck A's pads on /tag", () => {
  test("for a DJ each pad's key writes what the rating bank's pad writes, all sixteen", () => {
    for (let pad = 0; pad < 16; pad++) {
      const sent = tagRoutePadKey(pad, "dj");
      expect(tagKeyAction(sent.key, sent.shiftKey, "dj")).toEqual(ratingBankPad(pad, "dj")!.action);
    }
    expect(tagRoutePadKey(6, "dj")).toEqual({ key: "7", code: "Digit7", shiftKey: false });
    expect([13, 14, 15].map(pad => tagRoutePadKey(pad, "dj").code)).toEqual(["KeyA", "KeyW", "KeyX"]);
  });

  test("therapy keeps its digits, with Shift for valence", () => {
    for (let pad = 0; pad < 16; pad++) {
      const sent = tagRoutePadKey(pad, "therapy");
      expect(sent).toEqual({ key: String((pad % 8) + 1), code: `Digit${(pad % 8) + 1}`, shiftKey: pad >= 8 });
      expect(tagKeyAction(sent.key, sent.shiftKey, "therapy")).toEqual(ratingBankPad(pad, "therapy")!.action);
    }
  });
});

describe("/tag Option + digit", () => {
  const ev = (over: Partial<Parameters<typeof optionDigitAction>[0]>) =>
    ({ key: "¡", code: "Digit1", altKey: true, ctrlKey: false, metaKey: false, shiftKey: false, ...over });

  test("Option + 1–5 is the energy band from the physical key (the Mac types «¡» for Option + 1), Option + 6–8 the melody band; 9 and 0 write nothing", () => {
    expect(optionDigitAction(ev({}), "dj")?.patch).toEqual({ energy: 2 });
    expect(optionDigitAction(ev({ key: "5", code: "Numpad5" }), "dj")?.label).toBe("ενέργεια αιχμή");
    expect(optionDigitAction(ev({ key: "º", code: "Digit0" }), "dj")).toBeNull();
    expect(optionDigitAction(ev({ key: "8", code: "Numpad8" }), "dj")?.label).toBe("μελωδία μελωδικό");
    expect(optionDigitAction(ev({ key: "9", code: "Digit9" }), "dj")).toBeNull();
    // Therapy keeps its ten steps.
    expect(optionDigitAction(ev({ key: "º", code: "Digit0" }), "therapy")?.patch).toEqual({ energy: 10 });
    expect(optionDigitAction(ev({ key: "8", code: "Numpad8" }), "therapy")?.label).toBe("διέγερση 8");
  });

  test("Ctrl + Alt (AltGr), Cmd, Shift, no Alt or a letter write nothing", () => {
    for (const over of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: false }, { key: "å", code: "KeyA" }]) {
      expect(optionDigitAction(ev(over))).toBeNull();
    }
  });

  test("a plain digit still belongs to the cue pads while a deck owns the keys", () => {
    expect(isCueJumpKey("3", false, true)).toBe(true);
    const queue = readFileSync(new URL("../src/pages/TaggingQueue.tsx", import.meta.url), "utf8");
    // The Alt branch returns before the cue-jump guard, so a plain digit takes the same path as before.
    expect(queue.indexOf("optionDigitAction(e)")).toBeLessThan(queue.indexOf("isCueJumpKey(k, e.shiftKey, hasPlaybackKeyOwner())"));
  });
});

describe("therapy profile keys", () => {
  test("digits set arousal, Shift + digit sets valence, role and weapon keys are off", () => {
    expect(tagKeyAction("3", false, "therapy")).toEqual({ patch: { energy: 3 }, label: "διέγερση 3", optimistic: false });
    expect(tagKeyAction("3", true, "therapy")).toEqual({ patch: { valence: 3 }, label: "συναισθηματικό σθένος 3", optimistic: false });
    expect(tagKeyAction("0", false, "therapy")?.patch).toEqual({ energy: 10 });
    expect(tagKeyAction("0", true, "therapy")?.patch).toEqual({ valence: 10 });
    for (const key of ["b", "l", "o", "p", "r", "w"]) expect(tagKeyAction(key, false, "therapy")).toBeNull();
    for (const key of ["a", "x"]) expect(tagKeyAction(key, false, "therapy")).toEqual(tagKeyAction(key, false, "dj"));
    for (const shift of [false, true]) expect(tagKeyAction("m", shift, "therapy")).toEqual({ patch: { melody: 8 }, label: "μελωδικό", optimistic: false });
  });

  test("pad banks follow the profile", () => {
    expect(tagBankAction(8, "therapy")?.patch).toEqual({ valence: 1 });
    expect(tagBankAction(0, "therapy")?.patch).toEqual({ energy: 1 });
    for (let pad = 0; pad < 8; pad++) {
      expect(tagBankAction(pad, "therapy")?.patch).toEqual({ energy: pad + 1 });
      expect(tagBankAction(pad + 8, "therapy")?.patch).toEqual({ valence: pad + 1 });
      expect(ratingBankPad(pad, "therapy")).toMatchObject({ label: String(pad + 1), caption: "διέγερση" });
    }
    expect(THERAPY_STATUS_PAD_KEYS).toEqual(["a", "w", "x", "b", "p", "r", "m"]);
    expect(statusPadKeys("therapy")).toBe(THERAPY_STATUS_PAD_KEYS);
    THERAPY_STATUS_PAD_KEYS.forEach((key, pad) => expect(statusBankAction(pad, "therapy")).toEqual(tagKeyAction(key, false, "therapy")));
    expect(THERAPY_STATUS_PAD_KEYS.map((_, pad) => statusBankAction(pad, "therapy")?.label ?? null)).toEqual(["εγκεκριμένο", null, "απόφυγε", null, null, null, "μελωδικό"]);
  });

  test("cue-jump digits are off in therapy", () => {
    expect(isCueJumpKey("3", false, true, "therapy")).toBe(false);
    expect(isCueJumpKey("3", false, true, "dj")).toBe(true);
    expect(cuePadKeysEnabled("therapy")).toBe(false);
    expect(cuePadKeysEnabled("dj")).toBe(true);
  });

  test("digitFromEvent reads the physical digit, so Shift + digit reaches the key table", () => {
    expect(digitFromEvent({ key: "#", code: "Digit3" })).toBe("3");
    expect(digitFromEvent({ key: "3", code: "Numpad3" })).toBe("3");
    expect(digitFromEvent({ key: "3" })).toBe("3");
    expect(digitFromEvent({ key: "γ", code: "KeyG" })).toBeNull();
  });

  test("letterFromEvent: a Latin letter as typed, a Greek one by its physical key, a sign never", () => {
    for (const [key, code] of [["ξ", "KeyJ"], ["κ", "KeyK"], ["α", "KeyA"], ["ς", "KeyW"], ["χ", "KeyX"], ["ο", "KeyO"], ["β", "KeyB"], ["ρ", "KeyR"], ["λ", "KeyL"], ["μ", "KeyM"]]) {
      expect(letterFromEvent({ key, code })).toBe(code.slice(3).toLowerCase());
      expect(letterFromEvent({ key: key === "ς" ? "Σ" : key.toUpperCase(), code })).toBe(code.slice(3).toLowerCase());
    }
    expect(letterFromEvent({ key: "k", code: "KeyK" })).toBe("k");
    expect(letterFromEvent({ key: "K" })).toBe("k");
    expect(letterFromEvent({ key: "a", code: "KeyQ" })).toBe("a"); // AZERTY: the letter on the cap
    expect(letterFromEvent({ key: ",", code: "KeyM" })).toBeNull(); // AZERTY: a comma is no M
    expect(letterFromEvent({ key: "κ" })).toBeNull();
    for (const [key, code] of [["3", "Digit3"], ["Dead", "Semicolon"], ["Enter", "Enter"], [" ", "Space"], ["ArrowUp", "ArrowUp"]]) expect(letterFromEvent({ key, code })).toBeNull();
  });
});

describe("the rating page's own keys", () => {
  /** `onKey` as it stands in pages/TaggingQueue.tsx, with what it writes noted down. */
  function taggingKeys({ deckLoaded = false } = {}) {
    const page = readFileSync(new URL("../src/pages/TaggingQueue.tsx", import.meta.url), "utf8");
    const from = page.indexOf("function onKey(e: KeyboardEvent) {");
    const code = new Bun.Transpiler({ loader: "ts" }).transformSync(page.slice(from, page.indexOf('window.addEventListener("keydown", onKey);', from)));
    const did: string[] = [];
    const onKey = new Function("scope", `
      const { digitFromEvent, letterFromEvent, isCueJumpKey, optionDigitAction, tagKeyAction, did, deckLoaded } = scope;
      const window = { location: { pathname: "/tag" } }, profile = null, current = { id: 1, personal_status: "unknown" };
      const isTaggingScreen = () => true, isTypingTarget = () => false, writesOnlyShownStatus = () => false, hasPlaybackKeyOwner = () => deckLoaded;
      const rate = (_patch, label) => did.push(label), apply = rate, move = step => did.push(step > 0 ? "next" : "previous");
      ${code}
      return onKey;
    `)({ digitFromEvent, letterFromEvent, isCueJumpKey, optionDigitAction, tagKeyAction, did, deckLoaded }) as (e: object) => void;
    return (key: string, code: string, shiftKey = false) => {
      did.length = 0;
      onKey({ key, code, shiftKey, target: null, preventDefault: () => {} });
      return did[0] ?? null;
    };
  }
  const LETTERS: [string, string, string, string][] = [
    ["KeyJ", "j", "ξ", "next"], ["KeyK", "k", "κ", "previous"],
    ["KeyA", "a", "α", "εγκεκριμένο"], ["KeyW", "w", "ς", "BANGER"], ["KeyX", "x", "χ", "απόφυγε"],
    ["KeyO", "o", "ο", "ρόλος άνοιγμα"], ["KeyB", "b", "β", "ρόλος γέφυρα"], ["KeyR", "r", "ρ", "ρόλος ανάσα"], ["KeyL", "l", "λ", "ρόλος κλείσιμο"],
    ["KeyM", "m", "μ", "μελωδία μελωδικό"],
  ];

  test("every letter does the same with a Latin and with a Greek keyboard layout", () => {
    for (const deckLoaded of [false, true]) {
      const press = taggingKeys({ deckLoaded });
      for (const [code, latin, greek, does] of LETTERS) {
        expect(press(latin, code)).toBe(does);
        expect(press(greek, code)).toBe(does);
      }
      expect(press("M", "KeyM", true)).toBe("μελωδία υφή");
      expect(press("Μ", "KeyM", true)).toBe("μελωδία υφή");
    }
  });

  test("a letter with no action writes nothing, and a loaded deck keeps the plain digits", () => {
    const press = taggingKeys();
    for (const [key, code] of [["δ", "KeyD"], ["d", "KeyD"], [";", "KeyQ"], [",", "KeyM"]]) expect(press(key, code)).toBeNull();
    expect(press("3", "Digit3")).toBe("ενέργεια ροή");
    expect(taggingKeys({ deckLoaded: true })("3", "Digit3")).toBeNull();
  });
});

describe("queueShortcuts", () => {
  const DJ = [
    { section: "Ακρόαση", rows: [
      { keys: ["Space"], label: "αναπαραγωγή / παύση" },
      { keys: ["1–8"], label: "μετάβαση στα cue pads, όσο ένα deck έχει κομμάτι" },
    ] },
    { section: "Βαθμολογία", rows: [
      { keys: ["1–5"], label: "ενέργεια: ηρεμία, ζέσταμα, ροή, ώθηση, αιχμή (μόνο όσο κανένα deck δεν έχει κομμάτι)" },
      { keys: ["6–8"], label: "μελωδία: υφή, μοτίβα, μελωδικό (μόνο όσο κανένα deck δεν έχει κομμάτι)" },
      { keys: ["Option", "1–8"], label: "ενέργεια ή μελωδία, και με κομμάτι σε deck" },
      { keys: ["Shift", "1–5"], label: "σκοτεινότητα: καθόλου, λίγο, αρκετό, πολύ, βαθύ σκοτάδι" },
      { keys: ["M"], label: "μελωδία: μελωδικό" },
      { keys: ["Shift", "M"], label: "μελωδία: υφή" },
    ] },
    { section: "Κατάσταση", rows: [
      { keys: ["W"], label: "banger" },
      { keys: ["A"], label: "εγκεκριμένο" },
      { keys: ["X"], label: "απόφυγε" },
    ] },
    { section: "Ρόλος", rows: [
      { keys: ["O"], label: "άνοιγμα" },
      { keys: ["B"], label: "γέφυρα" },
      { keys: ["R"], label: "ανάσα" },
      { keys: ["L"], label: "κλείσιμο" },
    ] },
    { section: "Πλοήγηση", rows: [
      { keys: ["J"], label: "επόμενο" },
      { keys: ["K"], label: "προηγούμενο" },
    ] },
  ];

  test("the DJ table, with Option + 1–8 and the four role keys; «Alt» outside a Mac", () => {
    expect(queueShortcuts("dj", "Option")).toEqual(DJ);
    expect(optionKeyName("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)")).toBe("Option");
    expect(optionKeyName("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe("Alt");
    expect(queueShortcuts("dj", "Alt").flatMap(s => s.rows).some(r => r.keys[0] === "Alt")).toBe(true);
  });

  test("the therapy table has no roles, no cue pads, arousal/valence ratings and only A and X statuses", () => {
    const table = queueShortcuts("therapy");
    expect(table.map(s => s.section)).not.toContain("Ρόλος");
    expect(table.flatMap(s => s.rows).some(r => r.label.includes("cue pads"))).toBe(false);
    const ratings = table.find(s => s.section === "Βαθμολογία")!.rows.map(r => r.label);
    expect(ratings).toContain("διέγερση 1–10");
    expect(ratings).toContain("συναισθηματικό σθένος 1–10");
    expect(table.find(s => s.section === "Κατάσταση")!.rows.map(r => r.keys)).toEqual([["A"], ["X"]]);
  });
});

describe("source contracts", () => {
  const source = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");

  test("MiniPlayer gates cue-pad keys on the profile with one condition", () => {
    const mini = source("components/MiniPlayer.tsx");
    expect(mini).toContain("if (padIndex !== null && !e.shiftKey && cuePadKeysEnabled()) {");
    expect(mini).toMatch(/import \{[^}]*cuePadKeysEnabled[^}]*\} from "\.\.\/lib\/tagKeys";/);
  });

  test("the shortcuts dialog builds its tagging rows from queueShortcuts", () => {
    expect(source("lib/shortcuts.ts")).toContain("queueShortcuts(profile, option)");
    expect(source("components/ShortcutsDialog.tsx")).toContain("sections={shortcutSections({");
  });
});
