import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { anyTip, tipsOf, TOUR_LISTS, TOUR_TIPS, TOUR_TIPS_1_1, TOUR_TIPS_1_2, TOUR_TIPS_1_4, tourOfTip } from "../src/lib/tourTips";
import { TOUR_GROUPS, TOUR_ID, TOUR_ORDER, WHATS_NEW_TITLE, whatsNewTitle, type TourTarget } from "../src/lib/tour";
import { resolveSettingsTarget, SETTINGS_SECTIONS } from "../src/lib/settingsSections";

// «Τι νέο στις 1.3 και 1.4» (the owner, 2026-12-28: one guide for both releases): its list under the rules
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
const TIPS = TOUR_TIPS_1_4;

describe("the list of 1.3 and 1.4", () => {
  test("ten tips, ids unique across the tours, in the window's group order, and it is the newest tour under its own title", () => {
    expect(TIPS.map(tip => tip.id)).toEqual([
      "analysis-in-parts", "auto-bass-swap", "settings-seven",
      "lists-beside-set", "file-import", "where-places", "live-lists",
      "psy-types", "better-copy", "mix-debrief",
    ]);
    const all = [...TOUR_TIPS, ...TOUR_TIPS_1_1, ...TOUR_TIPS_1_2, ...TIPS].map(tip => tip.id);
    expect(new Set(all).size).toBe(all.length);
    const order = TOUR_GROUPS.map(group => group.id);
    const at = TIPS.map(tip => order.indexOf(tip.group));
    expect(at.every(i => i >= 0)).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(Object.keys(TOUR_LISTS)).toEqual([...TOUR_ORDER]);
    expect(TOUR_ID).toBe("1.4");
    expect(tipsOf("1.4")).toBe(TIPS);
    expect(tipsOf(undefined)).toBe(TIPS);
    expect(tourOfTip("where-places")).toBe("1.4");
    // One guide for two releases: its name says both, and an older tour keeps the plain form.
    expect(whatsNewTitle("1.4")).toBe("Τι νέο στις 1.3 και 1.4");
    expect(WHATS_NEW_TITLE).toBe("Τι νέο στις 1.3 και 1.4");
    expect(whatsNewTitle("1.2")).toBe("Τι νέο στην 1.2");
    // There is no tour "1.3": a stored one would start over, as any tour this build does not know.
    expect(TOUR_ORDER).not.toContain("1.3");
  });

  test("three tips are ambient, each with a place and an anchor; the others carry no ambient rules; one is for the desktop app", () => {
    expect(TIPS.filter(tip => tip.ambient).map(tip => tip.id)).toEqual(["analysis-in-parts", "lists-beside-set", "psy-types"]);
    expect(TIPS.filter(tip => tip.desktop).map(tip => tip.id)).toEqual(["live-lists"]);
    expect(TIPS.filter(tip => tip.profile).map(tip => tip.id)).toEqual([]);
    for (const tip of TIPS) {
      if (tip.ambient) {
        expect(!!(tip.where || tip.area), tip.id).toBe(true);
        expect(!!tip.anchor, tip.id).toBe(true);
      } else for (const key of ["when", "area", "needsAnchor", "anchor"] as const) expect(tip[key], `${tip.id}: ${key}`).toBeUndefined();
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

  test("every «…» a body or a title quotes is a label of the app, outside the tour's own files and the release history", () => {
    const quoted = TIPS.flatMap(tip => [...`${tip.title} ${tip.body}`.matchAll(/«([^«»]+)»/g)].map(match => match[1]));
    expect(quoted.length).toBeGreaterThan(20);
    for (const label of quoted) expect(inSource(label), label).toBe(true);
  });

  test("every anchor's text is in its file, every target resolves, and every page a step goes to is a route", () => {
    for (const tip of TIPS) {
      if (!tip.anchor) continue;
      const source = read(tip.anchor.file);
      expect(source.includes(tip.anchor.text), `${tip.id}: ${tip.anchor.text}`).toBe(true);
      for (const [, attribute] of tip.anchor.selector.matchAll(/\[([a-z-]+)/g)) expect(source.includes(attribute), `${tip.id}: ${attribute}`).toBe(true);
    }
    // The tabs' label reaches the page as an attribute of the tab list.
    expect(read("components/library/PanelTabs.tsx")).toContain("<TabsList aria-label={ariaLabel}");
    expect(TIPS.filter(tip => !tip.show).map(tip => tip.id)).toEqual(["auto-bass-swap"]);
    const routes = read("app/App.tsx");
    for (const tip of TIPS) {
      const target: TourTarget | undefined = tip.show;
      if (!target) continue;
      if (target.kind === "settings") {
        expect(resolveSettingsTarget(target.target).section, `${tip.id}: ${target.target}`).not.toBeNull();
        for (const row of target.rows ?? []) expect(inSource(row), `${tip.id}: ${row}`).toBe(true);
      }
      if (target.kind === "go") expect(routes.includes(`path="${target.path}"`), `${tip.id}: ${target.path}`).toBe(true);
    }
    expect(anyTip("lists-beside-set")!.show).toEqual({ kind: "go", path: "/library", panel: "lists" });
    expect(anyTip("mix-debrief")!.show).toEqual({ kind: "settings", target: "recording", rows: ["Καταγραφή μίξης"] });
  });

  test("the numbers the steps state are the app's own", () => {
    // Seven sections in Settings, and «Αυτόματο» keeps 48 bars from 125 BPM.
    expect(SETTINGS_SECTIONS).toHaveLength(7);
    expect(anyTip("settings-seven")!.title).toContain("επτά");
    expect(anyTip("auto-bass-swap")!.body).toContain("48 bars");
    // Seven types made for psytrance and progressive.
    expect(anyTip("psy-types")!.title).toContain("Επτά");
  });
});
