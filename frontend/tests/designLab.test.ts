import { expect, test } from "bun:test";
import { tracks } from "../design-lab/fixtures";
import { preferenceStorage as labPreferences } from "../design-lab/memory";
import { crates, presets, results } from "../design-lab/search";
import { deckMatchTerms, toggleTerms } from "../src/lib/libraryExtras";
import { toggleBand, toggleValue } from "../src/lib/tasteFilters";
import { ROLE_VALUES } from "../src/lib/tasteProfile";
import { readFileSync } from "node:fs";
import { screens } from "../design-lab/studio";
import { previewOrder } from "../design-lab/screens/Plans";
import { libraryViews } from "../src/lib/libraryViews";
import { DEFAULT_REORDER } from "../src/lib/setReorder";

test("the lab can read and write preferences on first render without a desktop load", () => {
  expect(labPreferences.isLoaded()).toBe(true);
  const key = "cm:lab-startup-test";
  expect(labPreferences.getItem(key)).toBeNull();
  labPreferences.setItem(key, "compact");
  expect(labPreferences.getItem(key)).toBe("compact");
  labPreferences.removeItem(key);
  expect(labPreferences.getItem(key)).toBeNull();
});

test("every lab preset and pinned crate finds fixture tracks", () => {
  expect(results("")).toEqual(tracks);
  expect(results("ληδα")).toEqual([tracks[12]]);
  for (const { q } of presets) expect(results(q).length).toBeGreaterThan(0);
  for (const c of crates) expect(results(c.query).length).toBe(c.count);
});

test("Library's role alternatives stay combined with the selected status and band", () => {
  const query = toggleValue("status:approved role:opener", "role", "bridge", ROLE_VALUES);
  expect(results(query).map(t => t.id)).toEqual([1, 4, 19]);
  expect(results(toggleBand(query, "energy", 4)).map(t => t.id)).toEqual([4]);
});

test("the fixture deck match uses tempo and key and can be removed without losing text", () => {
  const terms = deckMatchTerms(tracks[2]);
  const query = toggleTerms("Vela", terms);
  expect(results(query).map(t => t.id)).toEqual([3, 10]);
  expect(toggleTerms(query, terms)).toBe("Vela");
});

test("the lab covers every app destination and Library view without duplicate screen IDs", () => {
  const ids = new Set(screens.map(s => s.id));
  expect(ids.size).toBe(screens.length);
  const routes = readFileSync(new URL("../src/app/App.tsx", import.meta.url), "utf8");
  const direct = [...routes.matchAll(/<Route path="\/([\w-]+)" element=\{<(?!Navigate|ViewAlias)/g)].map(m => m[1]);
  expect(direct).toContain("artists");
  for (const id of [...direct, "changelog", "prep", "status", "playlists", "crates"]) expect(ids.has(id)).toBe(true);
  for (const view of [...libraryViews("dj"), ...libraryViews("therapy")]) expect(ids.has(view.id)).toBe(true);
});

test("discovery drill-down and ratings share the session's list without altering the fixtures", () => {
  const source = tracks.map(t => t.id === 8 ? {...t, personal_status: "approved"} : t);
  expect(results("id:3,8,17 status:approved", source).map(t => t.id)).toEqual([8]);
  expect(results("id:3,8,17 status:approved")).toHaveLength(0);
  expect(results("status:approved not_recent:90").map(t => t.id)).toEqual([19]);
  expect(results("plays:6+").map(t => t.id)).toEqual([6,13,20]);
});

test("demo order preserves pins, boundaries, and all track identities", () => {
  const proposal = previewOrder(tracks, { ...DEFAULT_REORDER, pinned: [4, 8], shift: "4" });
  expect([...proposal.order].sort((a,b) => a-b)).toEqual(tracks.map((_,i)=>i));
  for (const index of [0,4,8,tracks.length-1]) expect(proposal.order[index]).toBe(index);
  expect(proposal.after.max_shift).toBeLessThanOrEqual(4);
  expect(proposal.after.score).toBeGreaterThanOrEqual(proposal.before.score);
});
