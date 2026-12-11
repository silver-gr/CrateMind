import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { TABLE_VIEW_LABEL, libraryViews } from "../src/lib/libraryViews";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
// The palette's list is read from its source: the module itself loads only beside the whole app (as tests/profileRoutes).
const palette = read("../src/components/CommandPalette.tsx");
const NAV = [...palette.slice(palette.indexOf("export const NAV = ["), palette.indexOf("const PRESET_ICONS")).matchAll(/\{ to: "([^"]+)", label: "([^"]+)"[^\n]*?(?:keywords: \[([^\]]*)\])? \},/g)]
  .map(m => ({ to: m[1], label: m[2], keywords: (m[3] ?? "").split(",").map(word => word.trim().replace(/^"|"$/g, "")).filter(Boolean) }));
const entry = (to: string) => NAV.find(item => item.to === to)!;
const words = (to: string) => entry(to).keywords;

// The owner's names of 2026-12-06: Greek on screen, the English name still a search word of the command palette.
const SCREENS = [
  { to: "/energy-maps", label: "Χάρτες ενέργειας", short: "Ενέργεια", english: "energy maps" },
  { to: "/key-harmony", label: "Αρμονία", short: "Αρμονία", english: "key & harmony" },
  { to: "/tag-cloud", label: "Ετικέτες", short: "Ετικέτες", english: "tag cloud" },
  { to: "/phrase-finder", label: "Δομή και φράσεις", short: "Δομή", english: "phrase finder" },
  { to: "/sound-families", label: "Οικογένειες ήχου", short: "Ήχος", english: "sound families" },
];

describe("screen names", () => {
  test("the palette's list was read", () => {
    expect(NAV.length).toBeGreaterThanOrEqual(13);
  });

  test("the five views carry their Greek name in the palette, and their English name finds them", () => {
    for (const screen of SCREENS) {
      expect(entry(screen.to).label).toBe(screen.label);
      expect(words(screen.to)).toContain(screen.english);
    }
    expect(entry("/sets").label).toBe("Χτίσιμο set");
    expect(words("/sets")).toContain("set builder");
    expect(entry("/library?tab=sets").label).toBe("Sets");
    expect(words("/library?tab=sets")).toContain("playlists");
    expect(entry("/library?tab=crates").label).toBe("Crates");
    expect(words("/library?tab=crates")).toContain("memory crates");
    // The owner's answer of 2026-12-07: the nav caption is «Αξιολόγηση»; the page keeps its name and «Tagging» still finds it.
    expect(entry("/tag").label).toBe("Χαρακτηρισμός tracks");
    expect(words("/tag")).toEqual(["αξιολόγηση", "tagging"]);
    expect(read("../src/components/layout/Sidebar.tsx")).toContain('{ to: "/tag", label: "Χαρακτηρισμός tracks", short: "Αξιολόγηση",');
  });

  test("the palette, the switcher and the Mac menu read one name per view", () => {
    const views = [...libraryViews("dj"), ...libraryViews("therapy")];
    for (const screen of SCREENS) {
      const view = views.find(item => item.route === screen.to)!;
      expect(view.label).toBe(screen.label);
      expect(view.short).toBe(screen.short);
    }
    expect(TABLE_VIEW_LABEL).toBe("Tracks");
  });

  test("no shown string keeps an English screen name", () => {
    const shown = ["pages/KeyHarmony.tsx", "pages/PhraseFinder.tsx", "pages/TagCloud.tsx", "components/library/StatusPanel.tsx", "components/library/ContinuePanel.tsx", "lib/glossary.ts",
      "lib/menus/trackMenu.ts", "lib/menus/setMenu.ts", "components/library/ActiveSetPanel.tsx", "components/library/SetSplitColumn.tsx",
      "lib/libraryViews.ts", "lib/energyMapAxes.ts"];
    const old = [/title="(Key & Harmony|Phrase Finder|Tag Cloud|Flow Finder)"/, /label: "(Energy Maps|Key & Harmony|Tag Cloud|Phrase Finder|Flow Finder[^"]*)"/,
      /στο Set Builder/, /Memory Crates\n/, /"Energy Maps"/];
    for (const file of shown) for (const pattern of old) expect(read(`../src/${file}`)).not.toMatch(pattern);
    expect(read("../src/pages/Library.tsx")).toContain('title="Προτάσεις"');
  });
});
