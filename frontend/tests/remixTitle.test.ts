import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { splitRemix } from "../src/lib/remixTitle";

test("a trailing remix bracket moves after the artist; the remixer is kept unless it is the artist", () => {
  expect(splitRemix("Forest Of Equilibrium (KrankZinnig Remix)", "KrankZinnig")).toEqual({ title: "Forest Of Equilibrium", tag: "(Remix)" });
  expect(splitRemix("Forest Of Equilibrium (KrankZinnig Remix)", "Krankzinnig & Friends")).toEqual({ title: "Forest Of Equilibrium", tag: "(Remix)" });
  expect(splitRemix("Forest Of Equilibrium (KrankZinnig Remix)", "Somebody")).toEqual({ title: "Forest Of Equilibrium", tag: "(KrankZinnig Remix)" });
  expect(splitRemix("Track [Remix]", "A")).toEqual({ title: "Track", tag: "(Remix)" });
  expect(splitRemix("Track (X Rmx)", null)).toEqual({ title: "Track", tag: "(X Remix)" });
  // Not a trailing remix bracket, or nothing would be left: unchanged.
  for (const title of ["Track (Original Mix)", "Remix Culture", "(Remix)", "Track (X Remix) Pt. 2", "Track (VIP)"]) expect(splitRemix(title, "A")).toBeNull();
});

test("only the Library's full table uses it, and the full title stays reachable", () => {
  const table = readFileSync(new URL("../src/components/TrackTable.tsx", import.meta.url), "utf8");
  expect(table.match(/splitRemix\(/g)).toHaveLength(1);
  expect(table).toContain('<div className="min-w-0" title={remix ? `${t.title}${t.artist ? ` · ${t.artist}` : ""}` : undefined}>');
  expect(table).toContain('{remix && <span data-remix-tag className="opacity-60"> {remix.tag}</span>}');
});
