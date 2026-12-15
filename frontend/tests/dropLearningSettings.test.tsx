// Settings › Decks › «Drops που μαθαίνουν από εσένα»: the switch, the status lines, «Χρήση», «Επαναφορά» and «Ιστορικό».
import { afterEach, describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { CueRulesSettings } from "../src/components/CueRulesSettings";
import {
  adoptModel, DROP_LEARNING_HELP, DropLearningPanel, DropLearningSettings, historyLine, NO_PREVIOUS, revertModel, statusLines,
  type DropModelIo,
} from "../src/components/DropLearningSettings";
import { GLOSSARY_ALL } from "../src/lib/glossary";
import type { DropLearningRound, DropLearningStatus } from "../src/lib/learnedDrops";
import { DEFAULT_PREFS, setPref } from "../src/lib/prefs";
import { matchSettingsSections, SETTINGS_SECTIONS } from "../src/lib/settingsSections";

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&quot;/g, "\"").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");

const round = (over: Partial<DropLearningRound> = {}): DropLearningRound => ({
  id: 1, created_at: "2026-12-15T12:00:00", trained_through: 50, verdicts: 50, tracks: 31,
  scores: { all: { yes: 20, no: 30 }, new: { yes: 5, no: 20 }, candidate: { yes: 4, no: 18 }, current: { yes: 2, no: 19 } },
  adopted: false, state: "active", reason: null, ...over,
});
const status = (over: Partial<DropLearningStatus> = {}): DropLearningStatus => ({
  verdicts: 0, trainable: 0, waiting: 0, override_only: 0, since_last: 0, every: 25,
  active: null, previous: null, proposed: null, history: [], ...over,
});
const panel = (s: DropLearningStatus | null, failed = false) =>
  renderToString(createElement(DropLearningPanel, { status: s, failed, busy: false, onAdopt: () => {}, onRevert: () => {} }));

afterEach(() => { setPref("learnedDrops", DEFAULT_PREFS.learnedDrops); });

describe("the switch", () => {
  test("off by default, right after «Drop μετά από παύση μπάσου», with its help and no status", () => {
    expect(DEFAULT_PREFS.learnedDrops).toBe(false);
    const t = text(renderToString(createElement(CueRulesSettings)));
    expect(t.indexOf("Drops που μαθαίνουν από εσένα")).toBeGreaterThan(t.indexOf("Drop μετά από παύση μπάσου"));
    expect(t.indexOf("Drops που μαθαίνουν από εσένα")).toBeLessThan(t.indexOf("Cue πριν το drop"));
    const off = renderToString(createElement(DropLearningSettings));
    expect(text(off)).toContain(DROP_LEARNING_HELP);
    expect(off).toContain('aria-checked="false"');
    expect(off).not.toContain("data-drop-learning");
    expect(off).not.toContain("Φόρτωση");
  });

  test("on: the status loads under it", () => {
    setPref("learnedDrops", true);
    const on = renderToString(createElement(DropLearningSettings));
    expect(on).toContain('aria-checked="true"');
    expect(text(on)).toContain("Φόρτωση…");
    expect(text(panel(null, true))).toContain("Η κατάσταση της μάθησης δεν φορτώθηκε.");
  });
});

describe("the status lines", () => {
  test("no answers, counting towards 25, a batch ready; the base or a model of a day", () => {
    expect(statusLines(status())).toEqual(["Καμία απάντηση ακόμα", "Αρχικό μοντέλο της ανάλυσης"]);
    expect(statusLines(status({ verdicts: 12, trainable: 9, since_last: 9 }))).toEqual(["12 απαντήσεις, 9 για μάθηση · νέα μάθηση στις 25", "Αρχικό μοντέλο της ανάλυσης"]);
    expect(statusLines(status({ verdicts: 30, trainable: 25, since_last: 25 }))[0]).toBe("25 απαντήσεις έτοιμες · η νέα μάθηση γίνεται με την επόμενη απάντηση");
    expect(statusLines(status({ verdicts: 60, trainable: 55, since_last: 5, active: round() }))).toEqual([
      "60 απαντήσεις, 5 για μάθηση · νέα μάθηση στις 25", "Μοντέλο της 15/12, από 50 απαντήσεις",
    ]);
  });

  test("answers that wait for «Ανάλυση · μόνο νέα» and answers for their own track only", () => {
    expect(statusLines(status({ verdicts: 4, waiting: 3, override_only: 1 })).slice(2)).toEqual([
      "3 απαντήσεις περιμένουν «Ανάλυση · μόνο νέα»", "1 απάντηση ισχύει μόνο για το track της",
    ]);
    expect(statusLines(status({ verdicts: 3, waiting: 1, override_only: 2 })).slice(2)).toEqual([
      "1 απάντηση περιμένει «Ανάλυση · μόνο νέα»", "2 απαντήσεις ισχύουν μόνο για το track τους",
    ]);
  });

  test("a proposal shows both models on the newest answers, with «Χρήση»", () => {
    const html = panel(status({ verdicts: 50, trainable: 50, proposed: round({ id: 7, state: "proposed" }) }));
    expect(text(html)).toContain("Νέο μοντέλο από 50 απαντήσεις σε 31 tracks. Στις 25 νεότερες απαντήσεις σου βρίσκει 4/5 «ναι» και 18/20 «όχι»· το τρέχον 2/5 και 19/20.");
    expect(html).toContain("data-drop-learning-proposal");
    expect(text(html)).toContain("Χρήση");
    expect(panel(status())).not.toContain("data-drop-learning-proposal");
  });

  test("«Επαναφορά προηγούμενου» says why it is off when there is nothing to go back to", () => {
    const none = panel(status());
    expect(text(none)).toContain("Επαναφορά προηγούμενου");
    expect(none).toMatch(new RegExp(`<button[^>]*disabled=""[^>]*title="${NO_PREVIOUS}"`));
    expect(panel(status({ active: round() }))).not.toContain(`title="${NO_PREVIOUS}"`);
    expect(panel(status({ previous: round({ state: "previous" }) }))).not.toContain(`title="${NO_PREVIOUS}"`);
  });

  test("«Ιστορικό»: one line per round, newest first, the last 10, every reason in Greek", () => {
    expect(historyLine(round())).toBe("15/12 · 50 απαντήσεις · στις 25 νεότερες: νέο 4/5 ναι, 18/20 όχι · τρέχον 2/5, 19/20 · σε χρήση");
    const words = (r: Partial<DropLearningRound>) => historyLine(round({ scores: null, ...r })).split(" · ").at(-1);
    expect(words({ state: "not_adopted", reason: "few_tracks" })).toBe("λίγα tracks");
    expect(words({ state: "not_adopted", reason: "one_sided" })).toBe("μόνο ναι ή μόνο όχι");
    expect(words({ state: "not_adopted", reason: "guard" })).toBe("χειρότερο");
    expect(words({ state: "not_adopted", reason: "no_fit" })).toBe("δεν ολοκληρώθηκε");
    expect(words({ state: "not_adopted", reason: "superseded" })).toBe("αντικαταστάθηκε");
    expect(words({ state: "proposed" })).toBe("προτείνεται");
    expect(words({ state: "previous" })).toBe("προηγούμενο");
    expect(words({ state: "old" })).toBe("παλιό");
    expect(historyLine(round({ scores: null, state: "not_adopted", reason: "few_tracks" }))).toBe("15/12 · 50 απαντήσεις · λίγα tracks");
    const history = Array.from({ length: 12 }, (_, i) => round({ id: 20 - i, state: "not_adopted", reason: "guard" }));
    const html = panel(status({ verdicts: 300, history }));
    expect(text(html)).toContain("Ιστορικό");
    expect(html.match(/<li>15\/12 · 50 απαντήσεις/g)?.length).toBe(10);
    expect(panel(status())).not.toContain("Ιστορικό");
  });

  test("no English key reaches the screen", () => {
    const html = panel(status({
      verdicts: 60, trainable: 50, waiting: 2, override_only: 3, since_last: 30, active: round(), previous: round({ id: 2, state: "previous" }),
      proposed: round({ id: 3, state: "proposed" }),
      history: (["few_tracks", "one_sided", "guard", "no_fit", "superseded"] as const).map((reason, i) => round({ id: 10 + i, state: "not_adopted", reason })),
    }));
    for (const key of ["few_tracks", "one_sided", "guard", "no_fit", "superseded", "not_adopted", "proposed", "active", "previous", "override_only", "since_last", "null", "undefined"]) {
      expect(text(html)).not.toContain(key);
    }
  });
});

describe("«Χρήση» and «Επαναφορά»", () => {
  const io = (fail?: Error) => {
    const calls: { name: string; args: unknown[] }[] = [];
    const errors: string[] = [];
    const value: DropModelIo = {
      api: {
        adoptDropModel: async id => { calls.push({ name: "adopt", args: [id] }); if (fail) throw fail; return status({ active: round() }); },
        revertDropModel: async () => { calls.push({ name: "revert", args: [] }); if (fail) throw fail; return status(); },
      },
      refreshStructures: (...args) => { calls.push({ name: "refresh", args }); },
      toast: { error: message => { errors.push(message); } },
    };
    return { value, calls, errors };
  };

  test("each asks every cached structure for its names again, never empties the cache", async () => {
    const adopt = io();
    expect((await adoptModel(7, adopt.value))?.active?.id).toBe(1);
    expect(adopt.calls).toEqual([{ name: "adopt", args: [7] }, { name: "refresh", args: [] }]);
    const revert = io();
    expect(await revertModel(revert.value)).toEqual(status());
    expect(revert.calls).toEqual([{ name: "revert", args: [] }, { name: "refresh", args: [] }]);
  });

  test("a refusal says the backend's Greek words and changes nothing", async () => {
    const refused = Object.assign(new Error("Υπάρχει νεότερη μάθηση."), { status: 409 });
    const adopt = io(refused);
    expect(await adoptModel(7, adopt.value)).toBeNull();
    expect(adopt.calls.map(c => c.name)).toEqual(["adopt"]);
    expect(adopt.errors).toEqual(["Υπάρχει νεότερη μάθηση."]);
    const offline = io(new TypeError("Failed to fetch"));
    expect(await revertModel(offline.value)).toBeNull();
    expect(offline.errors).toEqual(["Το μοντέλο δεν άλλαξε."]);
  });
});

describe("finding it", () => {
  test("the Settings search finds «Decks» for the switch's words", () => {
    for (const query of ["drops που μαθαίνουν", "μάθηση", "είναι drop", "μοντέλο drops"]) {
      expect(matchSettingsSections(SETTINGS_SECTIONS, query).map(s => s.id)).toContain("decks");
    }
  });

  test("the structure entry of the glossary names the deck's «Είναι drop;»", () => {
    const phrase = GLOSSARY_ALL.find(entry => entry.id === "phrase");
    expect(phrase?.act).toContain("«Drops που μαθαίνουν από εσένα»");
    expect(phrase?.act).toContain("«Είναι drop;»");
  });
});
