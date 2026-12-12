import { expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { LIST_MOTION } from "../src/lib/useListMotion";

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
const sources = (dir: string): string[] => readdirSync(new URL(`../src/${dir}`, import.meta.url), { withFileTypes: true })
  .flatMap(entry => entry.isDirectory() ? sources(`${dir}/${entry.name}`) : /\.tsx?$/.test(entry.name) ? [`${dir}/${entry.name}`] : []);

test("list motion is 180 ms on the app's own ease-out curve", () => {
  expect(LIST_MOTION.duration).toBe(180);
  const token = read("index.css").match(/--ease-out:\s*([^;]+);/)?.[1].trim();
  expect(token).toBeDefined();
  expect(LIST_MOTION.easing).toBe(token!);
});

test("every animated list goes through useListMotion, which also rests under the in-app «Μειωμένη κίνηση»", () => {
  const direct = sources(".").filter(path => read(path).includes("@formkit/auto-animate")).map(path => path.replace(/^\.\//, ""));
  expect(direct).toEqual(["lib/useListMotion.ts"]);
  const hook = read("lib/useListMotion.ts");
  expect(hook).toContain('usePref("reduceMotion")');
  expect(hook).toContain("setEnabled(!reduce)");
  expect(hook).toContain("useAutoAnimate<T>(LIST_MOTION)");
});

test("the lists where one action moves a row animate it; the virtualized table and the set timeline never do", () => {
  for (const file of ["components/library/LibraryCrates.tsx", "pages/SetBuilder.tsx",
    "pages/Duplicates.tsx", "pages/Names.tsx", "components/names/AnswersList.tsx", "components/ManageSetsList.tsx", "pages/PlayHistory.tsx"]) {
    expect(read(file)).toMatch(/= useListMotion<HTML\w+Element>\(\);/);
  }
  for (const file of ["components/TrackTable.tsx", "components/SetTimeline.tsx", "pages/Artists.tsx", "components/library/LibraryArtists.tsx"]) {
    expect(read(file)).not.toContain("useListMotion");
  }
  // A pager flip or a new filter swaps the whole list: a key makes that a remount, not one move per row.
  expect(read("pages/Names.tsx")).toContain('<div key={start} ref={cards} className="space-y-3">');
  expect(read("components/names/AnswersList.tsx")).toContain("<ul key={start} ref={setList}");
  const sets = read("components/ManageSetsList.tsx");
  expect(sets).toContain("<ul key={listRevision} ref={rows}");
  expect(sets).toMatch(/if \(!listScroll.current\?\.querySelector\("\[data-set-rename-field\]"\)\) setListRevision/);
  expect(sets).toMatch(/resetListMotion\(\);\s*setSort\(current => nextSetSort/);
  expect(sets).toMatch(/resetListMotion\(\);\s*setFilter\(next\)/);
});

test("the left panel's crates have no entrance animation of their own", () => {
  expect(read("components/library/LibraryCrates.tsx")).not.toMatch(/cm-stagger|entered/);
  expect(read("styles/pages.css")).not.toMatch(/cm-stagger|cm-rise/);
});
