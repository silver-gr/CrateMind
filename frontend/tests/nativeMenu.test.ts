// The macOS «Οθόνες» menu lists the pages this install and profile have (v1.0 audit, should 20).
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { menuScreens } from "../src/lib/nativeMenu";
import { libraryViews } from "../src/lib/libraryViews";

const source = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");

describe("native «Οθόνες» menu", () => {
  const groups = [
    { items: [{ to: "/dashboard", label: "Πίνακας" }] },
    { items: [{ to: "/library", label: "Αρχεία" }] },
    { items: [{ to: "/tag", label: "Χαρακτηρισμός tracks" }, { to: "/sets", label: "Χτίσιμο set" }] },
    { items: [{ to: "/settings", label: "Ρυθμίσεις" }] },
  ];

  test("it lists what the sidebar shows, then the pages every install has outside it, settings last", () => {
    expect(menuScreens(groups)).toEqual([
      { route: "dashboard", label: "Πίνακας" },
      { route: "library", label: "Αρχεία" },
      { route: "tag", label: "Χαρακτηρισμός tracks" },
      { route: "sets", label: "Χτίσιμο set" },
      { route: "artists", label: "Καλλιτέχνες" },
      { route: "history", label: "Ιστορικό" },
      { route: "glossary", label: "Λεξικό όρων" },
      { route: "settings", label: "Ρυθμίσεις" },
    ]);
  });

  test("sub-items follow their parent, and a page the install lacks is simply not there", () => {
    const withCollections = [{ items: [{ to: "/collections", label: "Πηγές", subItems: [{ to: "/provenance", label: "Προέλευση λιστών" }] }] }];
    expect(menuScreens(withCollections).slice(0, 2).map(s => s.route)).toEqual(["collections", "provenance"]);
    expect(menuScreens([]).map(s => s.route)).toEqual(["artists", "history", "glossary"]);
  });

  test("the profile's views of «Αρχεία» follow «Αρχεία», by their old addresses and full names", () => {
    expect(menuScreens(groups, libraryViews("dj")).slice(1, 11)).toEqual([
      { route: "library", label: "Αρχεία" },
      { route: "energy-maps", label: "Χάρτες ενέργειας" },
      { route: "key-harmony", label: "Αρμονία" },
      { route: "collection-gaps", label: "Κενά συλλογής" },
      { route: "phrase-finder", label: "Δομή και φράσεις" },
      { route: "sound-families", label: "Οικογένειες ήχου" },
      { route: "dj-stats", label: "Στατιστικά DJ" },
      { route: "names", label: "Καθαρισμός ονομάτων" },
      { route: "duplicates", label: "Διπλότυπα" },
      { route: "replace-list", label: "Λίστα αντικατάστασης" },
    ]);
    expect(menuScreens(groups, libraryViews("therapy")).slice(1, 8)).toEqual([
      { route: "library", label: "Αρχεία" },
      { route: "energy-maps", label: "Χάρτης συναισθήματος" },
      { route: "tag-cloud", label: "Ετικέτες" },
      { route: "sound-families", label: "Οικογένειες ήχου" },
      { route: "names", label: "Καθαρισμός ονομάτων" },
      { route: "duplicates", label: "Διπλότυπα" },
      { route: "replace-list", label: "Λίστα αντικατάστασης" },
    ]);
    // Without «Αρχεία» in the list there is nothing for them to follow.
    expect(menuScreens([], libraryViews("dj")).map(s => s.route)).toEqual(["artists", "history", "glossary"]);
  });

  test("the sidebar sends its own filtered list with the profile's views, and every route is one the menu may navigate to", () => {
    expect(source("components/layout/Sidebar.tsx")).toContain("useNativeMenuScreens(menuScreens(groups, libraryViews(profile)));");
    for (const profile of ["dj", "therapy"] as const) {
      const screens = menuScreens(groups, libraryViews(profile));
      expect(screens.length).toBeLessThanOrEqual(40);
      for (const screen of screens) expect(screen.route).toMatch(/^[a-z0-9-]{1,32}$/);
    }
  });
});
