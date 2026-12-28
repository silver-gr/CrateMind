import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { anyTip, tipsOf, TOUR_LISTS, TOUR_TIPS, TOUR_TIPS_1_1, TOUR_TIPS_1_2, tourOfTip } from "../src/lib/tourTips";
import { TOUR_GROUPS, TOUR_ID, TOUR_ORDER, type TourTarget } from "../src/lib/tour";
import { resolveSettingsTarget } from "../src/lib/settingsSections";

// «Τι νέο στην 1.2» (the owner, 2026-12-20: a short guide): its list under the rules tests/tourTips.test.ts holds 1.0's to.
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
const TIPS = TOUR_TIPS_1_2;

describe("the 1.2 list", () => {
  test("six tips, ids unique across the first three tours, in the window's group order, with a list of its own", () => {
    expect(TIPS.map(tip => tip.id)).toEqual(["auto-gain-target", "history-arrows", "excerpts", "mix-from-row", "timed-cue", "youtube-covers"]);
    const all = [...TOUR_TIPS, ...TOUR_TIPS_1_1, ...TIPS].map(tip => tip.id);
    expect(new Set(all).size).toBe(all.length);
    const order = TOUR_GROUPS.map(group => group.id);
    const at = TIPS.map(tip => order.indexOf(tip.group));
    expect(at.every(i => i >= 0)).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(Object.keys(TOUR_LISTS)).toEqual([...TOUR_ORDER]);
    expect((TOUR_ORDER as readonly string[]).indexOf("1.2")).toBe(TOUR_ORDER.indexOf(TOUR_ID as never) - 1);
    expect(tipsOf("1.2")).toBe(TIPS);
    expect(tourOfTip("excerpts")).toBe("1.2");
  });

  test("two tips are ambient, each with a place; the others carry no ambient rules; the DJ-only ones say so", () => {
    expect(TIPS.filter(tip => tip.ambient).map(tip => tip.id)).toEqual(["excerpts", "timed-cue"]);
    expect(TIPS.filter(tip => tip.profile === "dj").map(tip => tip.id)).toEqual(["excerpts", "timed-cue"]);
    for (const tip of TIPS) {
      if (tip.ambient) expect(!!(tip.where || tip.area), tip.id).toBe(true);
      else for (const key of ["when", "area", "needsAnchor"] as const) expect(tip[key], `${tip.id}: ${key}`).toBeUndefined();
    }
  });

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
    expect(quoted.length).toBeGreaterThan(12);
    for (const label of quoted) expect(inSource(label), label).toBe(true);
  });

  test("every anchor's text is in its file, and every target resolves", () => {
    for (const tip of TIPS) {
      if (!tip.anchor) continue;
      const source = read(tip.anchor.file);
      expect(source.includes(tip.anchor.text), `${tip.id}: ${tip.anchor.text}`).toBe(true);
      for (const [, attribute] of tip.anchor.selector.matchAll(/\[([a-z-]+)/g)) expect(source.includes(attribute), `${tip.id}: ${attribute}`).toBe(true);
    }
    expect(TIPS.filter(tip => !tip.show).map(tip => tip.id)).toEqual(["history-arrows"]);
    const targets: [string, TourTarget][] = TIPS.flatMap(tip => [
      ...(tip.show ? [[tip.id, tip.show] as [string, TourTarget]] : []),
      ...(tip.action ? [[tip.id, tip.action.target] as [string, TourTarget]] : []),
    ]);
    for (const [id, target] of targets) {
      if (target.kind === "settings") {
        expect(resolveSettingsTarget(target.target).section, `${id}: ${target.target}`).not.toBeNull();
        for (const row of target.rows ?? []) expect(inSource(row), `${id}: ${row}`).toBe(true);
      }
      if (target.kind === "go") expect(["/library", "/history"], id).toContain(target.path);
    }
  });

  test("the timed cue's tip waits for two loaded decks and shows only while the suggestions are off", () => {
    const facts = { path: "/library", view: "table" as const, profile: "dj" as const, desktop: true, twoDeck: true, recorded: false,
      playing: { A: false, B: false }, has: () => true,
      prefs: { phraseMeter: false, mixPointHelper: false, preTrigger: false, deckNextUp: false, purePlay: false, filterFxA: "none" as const, filterFxB: "none" as const, learnedDrops: false } };
    const cue = anyTip("timed-cue")!;
    expect(cue.when!({ ...facts, loaded: { A: true, B: false } })).toBe(false);
    expect(cue.when!({ ...facts, loaded: { A: true, B: true } })).toBe(true);
    expect(cue.when!({ ...facts, loaded: { A: true, B: true }, prefs: { ...facts.prefs, deckNextUp: true } })).toBe(false);
    expect(cue.action).toEqual({ label: "Στις Ρυθμίσεις", target: { kind: "settings", target: "deck-cues", rows: ["Προτάσεις επόμενου track στα decks"] } });
  });
});
