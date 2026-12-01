// The macOS «Οθόνες» menu lists the pages this install and profile have (v1.0 audit, should 20).
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { menuScreens } from "../src/lib/nativeMenu";

const source = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");

describe("native «Οθόνες» menu", () => {
  const groups = [
    { items: [{ to: "/dashboard", label: "Πίνακας" }] },
    { items: [{ to: "/library", label: "Βιβλιοθήκη" }] },
    { items: [{ to: "/tag", label: "Χαρακτηρισμός tracks" }, { to: "/energy-maps", label: "Χάρτης συναισθήματος" }] },
    { items: [{ to: "/duplicates", label: "Διπλότυπα" }, { to: "/settings", label: "Ρυθμίσεις" }] },
  ];

  test("it lists what the sidebar shows, then the pages every install has outside it, settings last", () => {
    expect(menuScreens(groups)).toEqual([
      { route: "dashboard", label: "Πίνακας" },
      { route: "library", label: "Βιβλιοθήκη" },
      { route: "tag", label: "Χαρακτηρισμός tracks" },
      { route: "energy-maps", label: "Χάρτης συναισθήματος" },
      { route: "duplicates", label: "Διπλότυπα" },
      { route: "artists", label: "Καλλιτέχνες" },
      { route: "history", label: "Ιστορικό" },
      { route: "glossary", label: "Λεξικό όρων" },
      { route: "settings", label: "Ρυθμίσεις" },
    ]);
  });

  test("sub-items follow their parent, and a page the install lacks is simply not there", () => {
    const withCollections = [{ items: [{ to: "/collections", label: "Συλλογές", subItems: [{ to: "/provenance", label: "Προέλευση συλλογών" }] }] }];
    expect(menuScreens(withCollections).slice(0, 2).map(s => s.route)).toEqual(["collections", "provenance"]);
    expect(menuScreens([]).map(s => s.route)).toEqual(["artists", "history", "glossary"]);
  });

  test("the sidebar sends its own filtered list, and every route is one the menu may navigate to", () => {
    expect(source("components/layout/Sidebar.tsx")).toContain("useNativeMenuScreens(menuScreens(groups));");
    for (const screen of menuScreens(groups)) expect(screen.route).toMatch(/^[a-z0-9-]{1,32}$/);
  });
});
