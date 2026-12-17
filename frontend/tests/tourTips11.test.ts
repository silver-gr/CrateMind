import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { anyTip, tipsOf, TOUR_LISTS, TOUR_TIPS, TOUR_TIPS_1_1, tourOfTip } from "../src/lib/tourTips";
import { TOUR_GROUPS, TOUR_ID, TOUR_ORDER, type TourTarget } from "../src/lib/tour";
import { isLibraryPanelTab } from "../src/lib/prefs";
import { resolveSettingsTarget } from "../src/lib/settingsSections";

// «Τι νέο στην 1.1» (the owner, 2026-12-17: "follow same format, as v.1.0 guide"): its list under the rules
// tests/tourTips.test.ts holds 1.0's to.
const SRC = join(import.meta.dir, "..", "src");
const read = (file: string) => readFileSync(join(SRC, file), "utf8");
const TOUR_FILES = new Set(["lib/tourTips.ts", "lib/tour.ts", "components/TourCoach.tsx", "components/TourBubble.tsx", "components/WhatsNewDialog.tsx"]);
function sourceFiles(dir = SRC, prefix = ""): string[] {
  return readdirSync(dir).flatMap(name => {
    const full = join(dir, name), rel = prefix ? `${prefix}/${name}` : name;
    if (statSync(full).isDirectory()) return sourceFiles(full, rel);
    return /\.(ts|tsx|js)$/.test(name) && !TOUR_FILES.has(rel) && rel !== "lib/releaseHistory.ts" ? [rel] : [];
  });
}
const SOURCES = sourceFiles().map(read);
const inSource = (text: string) => SOURCES.some(source => source.includes(text));
const TIPS = TOUR_TIPS_1_1;

describe("the 1.1 list", () => {
  test("ten tips, ids unique across both tours, in the window's group order", () => {
    expect(TIPS.map(tip => tip.id)).toEqual([
      "rerun-analysis", "palettes", "update-chip", "artists-multi", "set-picker", "pair-verdicts", "shaped-curves",
      "whole-tracks", "mix-strip", "learned-drops",
    ]);
    const all = [...TOUR_TIPS, ...TIPS].map(tip => tip.id);
    expect(new Set(all).size).toBe(all.length);
    const order = TOUR_GROUPS.map(group => group.id);
    const at = TIPS.map(tip => order.indexOf(tip.group));
    expect(at.every(i => i >= 0)).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });

  test("each tour has its list, and a tip is found in its own tour", () => {
    expect(Object.keys(TOUR_LISTS)).toEqual([...TOUR_ORDER]);
    expect(tipsOf("1.0")).toBe(TOUR_TIPS);
    expect(tipsOf("1.1")).toBe(TIPS);
    expect(tipsOf(undefined)).toBe(TOUR_LISTS[TOUR_ID]);
    expect(tipsOf("9.9")).toBe(TOUR_LISTS[TOUR_ID]);
    expect(tourOfTip("analysis")).toBe("1.0");
    expect(tourOfTip("whole-tracks")).toBe("1.1");
    expect(tourOfTip("nope")).toBeNull();
    expect(anyTip("learned-drops")?.group).toBe("decks");
  });

  test("the window-only tips are palettes, update-chip and mix-strip; ambient tips have a place, the others no rules", () => {
    expect(TIPS.filter(tip => !tip.ambient).map(tip => tip.id)).toEqual(["palettes", "update-chip", "mix-strip"]);
    expect(TIPS.filter(tip => tip.desktop).map(tip => tip.id)).toEqual(["update-chip"]);
    for (const tip of TIPS) {
      if (tip.ambient) expect(!!(tip.where || tip.area), tip.id).toBe(true);
      else for (const key of ["when", "area", "needsAnchor"] as const) expect(tip[key], `${tip.id}: ${key}`).toBeUndefined();
    }
  });
});

describe("the texts", () => {
  test("titles of at most five words, bodies of at most two sentences and 300 characters, in Greek", () => {
    for (const tip of TIPS) {
      expect(tip.title.trim().split(/\s+/).length, tip.id).toBeLessThanOrEqual(5);
      expect(tip.body.length, tip.id).toBeLessThanOrEqual(300);
      expect(tip.body.split(/(?<=[.!;])\s+/).length, tip.id).toBeLessThanOrEqual(2);
      expect(tip.title, tip.id).toMatch(/[Ͱ-Ͽ]/);
      expect(tip.body, tip.id).toMatch(/[Ͱ-Ͽ]/);
    }
  });

  test("every «…» a body quotes is a label of the app, outside the tour's own files and the release history", () => {
    const quoted = TIPS.flatMap(tip => [...tip.body.matchAll(/«([^«»]+)»/g)].map(match => match[1]));
    expect(quoted.length).toBeGreaterThan(15);
    for (const label of quoted) expect(inSource(label), label).toBe(true);
  });
});

describe("anchors and targets", () => {
  test("every anchor's text is in its file, with the attribute its selector names", () => {
    const anchors = TIPS.flatMap(tip => (tip.anchor ? [[tip.id, tip.anchor] as const] : []));
    expect(anchors.length).toBe(7);
    for (const [id, anchor] of anchors) {
      const source = read(anchor.file);
      expect(source.includes(anchor.text), `${id}: ${anchor.text}`).toBe(true);
      for (const [, attribute] of anchor.selector.matchAll(/\[([a-z-]+)/g)) expect(source.includes(attribute), `${id}: ${attribute}`).toBe(true);
    }
  });

  test("every target resolves: Settings sections and their rows, Library panels, and only mix-strip has no «Δείξε μου»", () => {
    expect(TIPS.filter(tip => !tip.show).map(tip => tip.id)).toEqual(["mix-strip"]);
    const targets: [string, TourTarget][] = TIPS.flatMap(tip => [
      ...(tip.show ? [[tip.id, tip.show] as [string, TourTarget]] : []),
      ...(tip.action ? [[tip.id, tip.action.target] as [string, TourTarget]] : []),
    ]);
    for (const [id, target] of targets) {
      if (target.kind === "settings") {
        expect(resolveSettingsTarget(target.target).section, `${id}: ${target.target}`).not.toBeNull();
        for (const row of target.rows ?? []) expect(inSource(row), `${id}: ${row}`).toBe(true);
      }
      if (target.kind === "go") {
        expect(target.path, id).toBe("/library");
        if (target.panel) expect(isLibraryPanelTab(target.panel), id).toBe(true);
      }
    }
    // The one switch that is off by default leads to its own row, from the bubble too.
    expect(anyTip("learned-drops")?.action).toEqual({ label: "Στις Ρυθμίσεις", target: { kind: "settings", target: "deck-cues", rows: ["Drops που μαθαίνουν από εσένα"] } });
  });

  test("the decks' tips wait for two loaded decks; learned drops only while they are off", () => {
    const decks = { path: "/library", view: "table" as const, profile: "dj" as const, desktop: true, twoDeck: true, recorded: false,
      playing: { A: false, B: false }, has: () => true,
      prefs: { phraseMeter: false, mixPointHelper: false, preTrigger: false, deckNextUp: false, purePlay: false, filterFxA: "none" as const, filterFxB: "none" as const, learnedDrops: false } };
    const whole = anyTip("whole-tracks")!, drops = anyTip("learned-drops")!;
    expect(whole.when!({ ...decks, loaded: { A: true, B: false } })).toBe(false);
    expect(whole.when!({ ...decks, loaded: { A: true, B: true } })).toBe(true);
    expect(drops.when!({ ...decks, loaded: { A: true, B: true } })).toBe(true);
    expect(drops.when!({ ...decks, loaded: { A: true, B: true }, prefs: { ...decks.prefs, learnedDrops: true } })).toBe(false);
  });
});
