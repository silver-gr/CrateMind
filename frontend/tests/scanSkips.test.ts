import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  ALREADY_SKIPPED, SKIPS_HELP, SKIP_BEFORE, alreadySkipped, outsideText, replaceSkips, skipFor, withSkip,
} from "../src/lib/scanSkips";

const source = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
const backend = (path: string) => readFileSync(new URL(`../../backend/app/${path}`, import.meta.url), "utf8");

describe("a picked folder as a skip of its music folder", () => {
  test("is stored relative to the music folder, so a folder mapped anew keeps it", () => {
    expect(skipFor("/Volumes/USB/Music", "/Volumes/USB/Music/Downtempo")).toBe("Downtempo");
    expect(skipFor("/Volumes/USB/Music/", "/Volumes/USB/Music/Old/2019")).toBe("Old/2019");
    expect(skipFor("D:\\Music", "d:\\music\\Old\\2019")).toBe("Old/2019");          // Windows: no case, either slash
    expect(skipFor("/Music", "/Music/Cafe\u0301")).toBe("Caf\u00e9");                  // NFC, as the backend stores it
  });

  test("is refused when it is the music folder itself or lies outside it", () => {
    expect(skipFor("/Volumes/USB/Music", "/Volumes/USB/Music")).toBeNull();
    expect(skipFor("/Volumes/USB/Music", "/Volumes/USB/Musicals/x")).toBeNull();
    expect(skipFor("/Volumes/USB/Music", "/Volumes/Other/Music/x")).toBeNull();
    expect(skipFor("/Music", "/Music/a/../b")).toBeNull();
    expect(skipFor("/Music", "/music/a")).toBeNull();                                // a Mac path keeps its case
    expect(outsideText("/Music")).toBe("Διάλεξε έναν υποφάκελο μέσα στο /Music.");
  });
});

describe("the list of one music folder", () => {
  test("a folder already covered is not added again, and one that covers others replaces them", () => {
    expect(alreadySkipped(["Old"], "Old")).toBe(true);
    expect(alreadySkipped(["Old"], "Old/2019")).toBe(true);
    expect(alreadySkipped(["Old"], "Older")).toBe(false);
    expect(withSkip(["Old/2019", "Old/2020", "Live"], "Old")).toEqual(["Live", "Old"]);
    expect(withSkip(["Old"], "Old/2019")).toEqual(["Old"]);
    expect(ALREADY_SKIPPED).toBe("Αυτός ο υποφάκελος παραλείπεται ήδη.");
  });

  test("the whole value changes one folder only, and a folder with none is left out", () => {
    expect(replaceSkips({ a: ["x"], b: ["y"] }, "a", ["x", "z"])).toEqual({ a: ["x", "z"], b: ["y"] });
    expect(replaceSkips({ a: ["x"], b: ["y"] }, "a", [])).toEqual({ b: ["y"] });
  });
});

describe("Settings › «Συλλογή»", () => {
  test("the folder rows save skips on their own, with no restart, and say what happens to the tracks already there", () => {
    const page = source("components/DesktopLibrarySettings.tsx");
    expect(page).toContain("await api.patchScanSkips(replaceSkips(");
    expect(page).toContain("Παράλειψη υποφακέλου…");
    expect(page).toContain("Υποφάκελοι που δεν σαρώνονται");
    expect(page).toContain("{SKIPS_HELP}");
    expect(page).not.toMatch(/saveSkips[^\n]*setRestarting/);
    expect(SKIPS_HELP).toContain("Τα κομμάτια τους που είναι ήδη στη συλλογή μένουν όπως είναι");
    expect(SKIPS_HELP).toContain("«Αφαίρεση από τη συλλογή»");
    expect(SKIPS_HELP).toContain("χωρίς επανεκκίνηση");
    expect(source("lib/api.ts")).toContain('body: JSON.stringify({ scan_skips })');
  });

  test("the card says what a skip leaves before the first one is picked, not only under a list", () => {
    const page = source("components/DesktopLibrarySettings.tsx");
    expect(page).toMatch(/description=\{`[^`]*\$\{SKIP_BEFORE\}`\}/);
    expect(SKIP_BEFORE).toContain("τα κομμάτια του που είναι ήδη στη συλλογή μένουν");
    expect(SKIP_BEFORE).toContain("«Αφαίρεση από τη συλλογή»");
  });

  test("the backend keeps the same key and needs no restart for it", () => {
    expect(backend("services/scan_skips.py")).toContain('KEY = "scan_skips"');
    expect(backend("desktop_runtime/config.py")).toContain('return "library_roots" in patch');
  });
});
