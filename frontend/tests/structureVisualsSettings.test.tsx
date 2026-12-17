// The deck structure visuals' settings (components/WaveformStructureSettings.tsx): the six preferences, the rows in
// Settings › «Εμφάνιση» › «Κυματομορφές» and Decks › «Mixer», the lanes' popover, and the words Settings' search finds.
import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { FactsPartSetting, WaveformStructureSettings } from "../src/components/WaveformStructureSettings";
import { DEFAULT_PREFS, setPref } from "../src/lib/prefs";
import { SETTINGS_SECTIONS } from "../src/lib/settingsSections";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&quot;/g, "\"").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const pressed = (html: string, label: string) => {
  const at = html.indexOf(`>${label}<`);
  const open = html.lastIndexOf("<button", at);
  return /aria-pressed="(true|false)"/.exec(html.slice(open, at))?.[1] ?? null;
};

afterEach(() => {
  for (const key of ["overviewColor", "overviewBlocks", "laneColor", "laneBarNumbers", "factsPartView", "cueSuggestMode", "waveformSections", "waveformFollowEq"] as const) setPref(key, DEFAULT_PREFS[key] as never);
});

describe("the preferences", () => {
  test("every key with its default", () => {
    expect(DEFAULT_PREFS.overviewColor).toBe("sections");
    expect(DEFAULT_PREFS.overviewBlocks).toBe(true);
    expect(DEFAULT_PREFS.laneColor).toBe("frequency");
    expect(DEFAULT_PREFS.laneBarNumbers).toBe("phrase");
    expect(DEFAULT_PREFS.factsPartView).toBe("phrase");
    expect(DEFAULT_PREFS.cueSuggestMode).toBe("mix");
    expect(DEFAULT_PREFS.waveformSections).toBe(true);
  });
});

describe("the Settings rows", () => {
  test("six bare rows (no wrapper), in the requested order, each label and every option, on the defaults", () => {
    const html = renderToStaticMarkup(createElement(WaveformStructureSettings));
    // Each top-level element is a row: SettingsCard draws its hairlines between its direct children.
    expect(html.startsWith("<div data-setting-row")).toBe(true);
    expect(html.split("<div data-setting-row").length - 1).toBe(6);
    const t = text(html);
    for (const label of ["Χρώμα στις μικρές κυματομορφές", "Χρώμα στις μεγάλες κυματομορφές", "Επισήμανση μερών", "Γραμμή φράσεων", "Η κυματομορφή ακολουθεί το EQ", "Αρίθμηση bars"]) expect(t).toContain(label);
    for (const option of ["Συχνότητες", "Μέρη", "Ανά φράση", "Συνεχής"]) expect(t).toContain(option);
    const order = ["Χρώμα στις μικρές κυματομορφές", "Χρώμα στις μεγάλες κυματομορφές", "Επισήμανση μερών", "Γραμμή φράσεων", "Η κυματομορφή ακολουθεί το EQ", "Αρίθμηση bars"].map(label => t.indexOf(label));
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(t).toContain("Παίρνει 22 px ύψος.");
    expect(pressed(html, "Ανά φράση")).toBe("true");
    expect(pressed(html, "Συνεχής")).toBe("false");
    expect(html.match(/role="switch"[^>]*aria-checked="true"/g)?.length).toBe(3);
  });
  test("stored values read defensively: anything but the non-default literal is the default", () => {
    setPref("laneColor", "sections");
    setPref("laneBarNumbers", "continuous");
    const html = renderToStaticMarkup(createElement(WaveformStructureSettings));
    expect(pressed(html, "Συνεχής")).toBe("true");
    setPref("laneBarNumbers", "oops" as never);
    setPref("overviewColor", "oops" as never);
    const odd = renderToStaticMarkup(createElement(WaveformStructureSettings));
    expect(pressed(odd, "Ανά φράση")).toBe("true");
  });
  test("«Ένδειξη μέρους»: one bare row, «14/16 · Drop» by default", () => {
    const html = renderToStaticMarkup(createElement(FactsPartSetting));
    expect(html.split("<div data-setting-row").length - 1).toBe(1);
    expect(html.startsWith("<div data-setting-row")).toBe(true);
    expect(text(html)).toContain("Ένδειξη μέρους");
    expect(pressed(html, "14/16 · Drop")).toBe("true");
    expect(pressed(html, "16 bars → Break")).toBe("false");
    setPref("factsPartView", "countdown");
    expect(pressed(renderToStaticMarkup(createElement(FactsPartSetting)), "16 bars → Break")).toBe("true");
  });
  test("Settings keeps palette and deck position before the six rows, the facts row right before «Μετρητής φράσεων»", () => {
    const settings = read("src/pages/Settings.tsx");
    expect((settings.match(/<ChoiceGroup\b/g) ?? []).length).toBe(15);   // «Θέμα εμφάνισης» is ThemeSwitch since a97efd18
    const at = settings.indexOf("<WaveformStructureSettings />");
    const order = ['label="Χρώματα κυματομορφής"', 'label="Θέση κυματομορφών decks"', "<WaveformStructureSettings />"].map(label => settings.indexOf(label));
    expect(order.every(index => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(at).toBeGreaterThan(settings.indexOf('label="Θέση κυματομορφών decks"'));
    expect(settings).toContain("<FactsPartSetting />\n              <SettingToggle label={PHRASE_METER_LABEL}");
    expect(settings).not.toContain("SECTION_COLOURS_LABEL");
    expect(settings).not.toContain('usePref("waveformSections")');
  });
});

describe("the lanes' popover", () => {
  test("binds the lane colour, the bar numbering and the overlay switch, with the short help", () => {
    const menu = read("src/components/WaveViewMenu.tsx");
    for (const word of ['"laneColor"', '"laneBarNumbers"', '"waveformSections"', "SECTION_COLOURS_LABEL", "SECTION_COLOURS_SHORT"]) expect(menu).toContain(word);
    expect(menu).toContain("Με τα μέρη, οι κυματομορφές δεν ακολουθούν το EQ.");
    expect(menu).not.toContain('"overviewColor"');
    // After «Θέση playhead»: «Χρώμα», «Αρίθμηση bars», then the overlay switch.
    const order = [">Θέση playhead<", ">Χρώμα<", ">Αρίθμηση bars<", "{SECTION_COLOURS_LABEL}</label>"].map(x => menu.indexOf(x));
    expect(order.every(i => i > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  test("the waveform popover follows the shared menu transparency over its dense fallback", () => {
    expect(read("src/components/WaveViewMenu.tsx")).toMatch(/<PopoverContent[^>]*className="cm-dense /);
    expect(read("src/components/ui/popover.tsx")).toMatch(/data-slot="popover-content"[\s\S]*?className=\{cn\(\s*"cm-menu-panel /);
    const css = read("src/index.css");
    expect(css.match(/--cm-overlay-dense: oklch\([^)]*\/ 0\.9\);/g)).toHaveLength(2);
    expect(css).toContain(":root[data-see-through] .cm-dense { background: var(--cm-overlay-dense);");
    expect(css.indexOf(":root[data-see-through] .cm-menu-panel {")).toBeGreaterThan(css.indexOf(":root[data-see-through] .cm-dense {"));
  });
});

describe("Settings' search", () => {
  test("finds the new rows by their words", () => {
    const keywords = (id: string) => SETTINGS_SECTIONS.find(s => s.id === id)!.keywords;
    for (const word of ["φράσεις", "γραμμή φράσεων", "επισήμανση μερών", "αρίθμηση bars", "ανά φράση", "συνεχής", "μέρη του track"]) expect(keywords("appearance")).toContain(word);
    for (const word of ["ένδειξη μέρους", "θέση στη φράση", "τι προτείνουν τα pads", "μέρη του track", "σημεία μίξης"]) expect(keywords("decks")).toContain(word);
  });
});
