// Settings › Decks: the two rows of the suggested cues' placement rules (components/CueRulesSettings.tsx).
import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { CueRulesSettings } from "../src/components/CueRulesSettings";
import { DEFAULT_PREFS, setPref } from "../src/lib/prefs";

const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const render = () => renderToString(createElement(CueRulesSettings));
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&quot;/g, "\"").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
// The `aria-pressed` of the chip whose text is `label`.
const pressed = (html: string, label: string) => {
  const at = html.indexOf(label);
  const open = html.lastIndexOf("<button", at);
  return /aria-pressed="(true|false)"/.exec(html.slice(open, at))?.[1] ?? null;
};

afterEach(() => {
  setPref("cuePointsOff", DEFAULT_PREFS.cuePointsOff);
  setPref("cuePreDrop", DEFAULT_PREFS.cuePreDrop);
  setPref("cueSuggestMode", DEFAULT_PREFS.cueSuggestMode);
});

describe("the cue placement rows", () => {
  test("both rows with their help, four lit chips and the four choices", () => {
    const html = render();
    const t = text(html);
    expect(t).toContain("Σημεία που προτείνονται");
    expect(t).toContain("Ένα σημείο που σβήνεις δεν προτείνεται στα pads και δεν κρατιέται στη «Γρήγορη προετοιμασία». Τα cues που έχεις ήδη κρατήσει μένουν.");
    expect(t).toContain("Cue πριν το drop");
    expect(t).toContain("Πόσα bars πριν επιστρέψει το μπάσο μπαίνει το cue του pad 7· «Στο drop»: ακριβώς εκεί που επιστρέφει. Σε break που δεν είναι μακρύτερο από αυτά τα bars, το pad 7 μένει άδειο.");
    for (const chip of ["Πρώτο μπάσο · pad 5", "Break · pad 6", "Πριν το drop · pad 7", "Τέλος μπάσου · pad 8"]) expect(pressed(html, chip)).toBe("true");
    for (const choice of ["Στο drop", "4 bars", "8 bars", "16 bars"]) expect(t).toContain(choice);
    expect(html).not.toMatch(/ disabled=""| aria-disabled=/);
  });
  test("«Τι προτείνουν τα pads» comes first, on «Σημεία μίξης» by default; the two rule rows say whom they apply to", () => {
    expect(DEFAULT_PREFS.cueSuggestMode).toBe("mix");
    const html = render();
    const t = text(html);
    expect(t.indexOf("Τι προτείνουν τα pads")).toBeLessThan(t.indexOf("Σημεία που προτείνονται"));
    expect(t).toContain("Σημεία μίξης: τα pads 5–8 (πρώτο μπάσο, break, πριν το drop, τέλος μπάσου), σε κομμάτια με καθαρή δομή. Μέρη του track: η αρχή κάθε μέρους (εισαγωγή, build-up, drop, break, κλείσιμο) στα άδεια pads, στο χρώμα του μέρους· όταν δεν χωράνε όλα, προηγούνται η αρχή, το πρώτο μπάσο, το κλείσιμο και τα drops. Ένα cue που κρατάς παίρνει το χρώμα του pad του. Η «Γρήγορη προετοιμασία» προτείνει πάντα τα σημεία μίξης.");
    expect(pressed(html, "Σημεία μίξης")).toBe("true");
    expect(pressed(html, "Μέρη του track")).toBe("false");
    expect(t.split("Ισχύει για τα «Σημεία μίξης» και για τη «Γρήγορη προετοιμασία».").length - 1).toBe(2);
    setPref("cueSuggestMode", "parts");
    expect(pressed(render(), "Μέρη του track")).toBe("true");
    // Anything else stored reads as the default.
    setPref("cueSuggestMode", "nope" as never);
    expect(pressed(render(), "Σημεία μίξης")).toBe("true");
  });
  test("a point switched off is a chip that is not pressed", () => {
    setPref("cuePointsOff", ["break"]);
    const html = render();
    expect(pressed(html, "Break · pad 6")).toBe("false");
    expect(pressed(html, "Πρώτο μπάσο · pad 5")).toBe("true");
  });
  test("«Στο drop» names the third chip «Drop»", () => {
    setPref("cuePreDrop", "0");
    const t = text(render());
    expect(t).toContain("Drop · pad 7");
    expect(t).not.toContain("Πριν το drop · pad 7");
  });
  test("the rows are a fragment, mounted right after the suggestions switch", () => {
    expect(source("src/components/CueRulesSettings.tsx")).not.toContain("<div");
    const settings = source("src/pages/Settings.tsx");
    const at = settings.indexOf("<CueRulesSettings />");
    expect(at).toBeGreaterThan(settings.indexOf('label="Προτεινόμενα cues από τη δομή"'));
    expect(at).toBeLessThan(settings.indexOf('label="Γρήγορη βαθμολογία στα decks"'));
  });
});
