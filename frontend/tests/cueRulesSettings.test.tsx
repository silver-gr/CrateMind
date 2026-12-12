// Settings › Decks: suggestion controls and their live example track.
import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { CueRulesSettings } from "../src/components/CueRulesSettings";
import { DEFAULT_PREFS, setPref } from "../src/lib/prefs";

const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const render = () => renderToString(createElement(CueRulesSettings));
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&quot;/g, "\"").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const flags = (html: string) => [...html.matchAll(/data-cue-preview-flag="(\d+)" data-time="([^"]+)"/g)].map(m => ({ pad: Number(m[1]), time: Number(m[2]) }));
// The `aria-pressed` of the chip whose text is `label`.
const pressed = (html: string, label: string) => {
  const at = html.indexOf(label);
  const open = html.lastIndexOf("<button", at);
  return /aria-pressed="(true|false)"/.exec(html.slice(open, at))?.[1] ?? null;
};

afterEach(() => {
  setPref("cuePointsOff", DEFAULT_PREFS.cuePointsOff);
  setPref("cuePreDrop", DEFAULT_PREFS.cuePreDrop);
  setPref("cuePadsFollow", DEFAULT_PREFS.cuePadsFollow);
  setPref("cueSuggestMode", DEFAULT_PREFS.cueSuggestMode);
  setPref("cuePartCount", DEFAULT_PREFS.cuePartCount);
});

describe("the cue placement rows", () => {
  test("both rows with their help, four lit chips and the four choices", () => {
    const html = render();
    const t = text(html);
    expect(t).toContain("Σημεία που προτείνονται");
    expect(t).toContain("Τα cues που έχεις ήδη κρατήσει μένουν.");
    expect(t).toContain("Ένα σημείο που σβήνεις δεν προτείνεται στα pads και δεν κρατιέται στη «Γρήγορη προετοιμασία».");
    expect(t).toContain("Cue πριν το drop");
    expect(t).toContain("Πόσα bars πριν επιστρέψει το μπάσο μπαίνει το pad 7. Αν το break δεν είναι μακρύτερο, το pad μένει άδειο.");
    for (const chip of ["Πρώτο μπάσο · pad 5", "Break · pad 6", "Πριν το drop · pad 7", "Τέλος μπάσου · pad 8"]) expect(pressed(html, chip)).toBe("true");
    for (const choice of ["Στο drop", "4 bars", "8 bars", "16 bars"]) expect(t).toContain(choice);
    expect(html).not.toMatch(/ disabled=""| aria-disabled=/);
  });
  test("«Τι προτείνουν τα pads» comes first, on «Σημεία μίξης» by default; the two rule rows say whom they apply to", () => {
    expect(DEFAULT_PREFS.cueSuggestMode).toBe("mix");
    const html = render();
    const t = text(html);
    expect(t.indexOf("Τι προτείνουν τα pads")).toBeLessThan(t.indexOf("Σημεία που προτείνονται"));
    expect(t).toContain("Τα αποθηκευμένα cues έχουν πάντα προτεραιότητα.");
    expect(t).toContain("Η «Γρήγορη προετοιμασία» προτείνει πάντα τα σημεία μίξης.");
    expect(pressed(html, "Σημεία μίξης")).toBe("true");
    expect(pressed(html, "Μέρη του track")).toBe("false");
    expect(t).toContain("Για τα «Σημεία μίξης» και τη «Γρήγορη προετοιμασία».");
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
  test("the deck-following choice defaults on and the example stays whole-track", () => {
    const html = render();
    const t = text(html);
    expect(t).toContain("Προτάσεις στα pads 6-7");
    expect(t).toContain("οι προτάσεις για τα pads 6 και 7 αλλάζουν ανάλογα με τη θέση του deck");
    expect(t).toContain("Αν ένα από τα δύο έχει ήδη cue, η πρόταση πάει στο πρώτο ελεύθερο pad από το 1 ως το 4.");
    expect(pressed(html, "Ακολουθούν το deck")).toBe("true");
    expect(pressed(html, "Το μεγαλύτερο break")).toBe("false");
    setPref("cuePadsFollow", "longest");
    const longest = render();
    expect(pressed(longest, "Το μεγαλύτερο break")).toBe("true");
    expect(flags(longest)).toEqual(flags(html));
  });
  test("«Στο drop» names the third chip «Drop»", () => {
    setPref("cuePreDrop", "0");
    const t = text(render());
    expect(t).toContain("Drop · pad 7");
    expect(t).not.toContain("Πριν το drop · pad 7");
  });
  test("the rows are a fragment, mounted right after the suggestions switch", () => {
    expect(render()).toContain("<figure");
    expect(render()).toContain("<details");
    const settings = source("src/pages/Settings.tsx");
    const at = settings.indexOf("<CueRulesSettings />");
    expect(at).toBeGreaterThan(settings.indexOf('label="Προτεινόμενα cues από τη δομή"'));
    expect(at).toBeLessThan(settings.indexOf('label="Γρήγορη βαθμολογία στα decks"'));
  });
});

describe("the live example track", () => {
  test("mix flags follow the selected points and pre-drop timing", () => {
    expect(flags(render())).toEqual([{ pad: 5, time: 32 }, { pad: 6, time: 96 }, { pad: 7, time: 144 }, { pad: 8, time: 208 }]);
    setPref("cuePreDrop", "4");
    expect(flags(render()).find(f => f.pad === 7)?.time).toBe(152);
    setPref("cuePreDrop", "0");
    expect(flags(render()).find(f => f.pad === 7)?.time).toBe(160);
    setPref("cuePointsOff", ["break", "pre-drop"]);
    expect(flags(render()).map(f => f.pad)).toEqual([5, 8]);
    setPref("cuePointsOff", ["first-bass", "break", "pre-drop", "last-bass"]);
    expect(flags(render())).toEqual([]);
    expect(text(render())).toContain("0 σημεία μίξης");
  });
  test("part mode shows 2/4/8 choices and previews the chosen number, independently of mix rules", () => {
    expect(DEFAULT_PREFS.cuePartCount).toBe("8");
    expect(text(render())).not.toContain("Πλήθος προτεινόμενων cues");
    setPref("cueSuggestMode", "parts");
    setPref("cuePointsOff", ["first-bass", "break", "pre-drop", "last-bass"]);
    for (const count of ["2", "4", "8"] as const) {
      setPref("cuePartCount", count);
      const html = render();
      expect(pressed(html, `${count} cues`)).toBe("true");
      expect(flags(html)).toHaveLength(Number(count));
      if (count === "2") {
        expect(flags(html).map(f => f.time)).toEqual([0, 208]);
        expect(text(html)).toContain("Αρχή και κλείσιμο του track, στα ελεύθερα pads.");
      }
      if (count === "4") {
        expect(flags(html).map(f => f.time)).toEqual([0, 32, 96, 208]);
        expect(text(html)).toContain("Αρχή, πρώτο μπάσο, κλείσιμο και το μεγαλύτερο break, όταν υπάρχουν.");
      }
      expect(text(html)).toContain(`${count} μέρη του track`);
    }
    const html = render();
    for (const kind of ["intro", "groove", "breakdown", "break", "buildup", "drop", "outro"]) expect(html).toContain(`data-cue-preview-section="${kind}"`);
    setPref("cuePartCount", "bad" as never);
    expect(flags(render())).toHaveLength(8);
  });
});
