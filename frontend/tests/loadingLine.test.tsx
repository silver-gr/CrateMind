import { expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { LoadingLine } from "../src/components/ui/LoadingLine";

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");

test("the loading line waits 200 ms, then fades in; its spinner rests under reduced motion", () => {
  const html = renderToStaticMarkup(<LoadingLine label="Φόρτωση ιστορικού…" />);
  expect(html).toContain('role="status"');
  expect(html).toContain("Φόρτωση ιστορικού…");
  // Backwards fill keeps it invisible through the delay; the fade is not behind motion-safe on purpose.
  expect(html).toContain("animate-in fade-in-0 duration-150 delay-200 fill-mode-backwards");
  expect(html).not.toContain("motion-safe:animate-in");
  expect(html).toContain("motion-safe:animate-spin");
  expect(renderToStaticMarkup(<LoadingLine />)).toContain("Φόρτωση…");
});

test("pages and panels wait with the loading line, each with its own label", () => {
  for (const [file, label] of [
    ["pages/Collections.tsx", '<LoadingLine label="Φόρτωση συλλογών…" />'],
    ["pages/Collections.tsx", '<LoadingLine label="Φόρτωση συλλογής…" />'],
    ["pages/Artists.tsx", '<LoadingLine label="Φόρτωση καλλιτεχνών…"'],
    ["components/TagCloudBody.tsx", '<LoadingLine label="Φόρτωση ετικετών…"'],
    ["pages/PhraseFinder.tsx", '<LoadingLine label="Φόρτωση κομματιών…"'],
    ["pages/PhraseFinder.tsx", '<LoadingLine label="Φόρτωση δομής…"'],
    ["pages/PlayHistory.tsx", '<LoadingLine label="Φόρτωση ιστορικού…"'],
    ["pages/Names.tsx", "<LoadingLine />"],
    // The two Settings blocks show no one-line card first, so the window grows once.
    ["components/NamesSettings.tsx", "if (!status) return <LoadingLine />;"],
    ["components/LlmSettings.tsx", "if (!view || !form) return <LoadingLine />;"],
    ["pages/KeyHarmony.tsx", '<LoadingLine label="Φόρτωση κατανομής keys…" />'],
    ["components/ManageSetsDialog.tsx", '<LoadingLine label="Φόρτωση sets…"'],
    ["components/TrackTable.tsx", '<LoadingLine label="Φόρτωση tracks…" />'],
  ]) expect(read(file)).toContain(label);
});

test("the turntable is the Library table's cold load only, and nothing in it moves under reduced motion", () => {
  const users = (dir: string): string[] => readdirSync(new URL(`../src/${dir}`, import.meta.url), { withFileTypes: true })
    .flatMap(entry => entry.isDirectory() ? users(`${dir}/${entry.name}`)
      : /\.tsx$/.test(entry.name) && read(`${dir}/${entry.name}`).includes("<CatalogLoading") ? [`${dir}/${entry.name}`] : []);
  expect(users(".").map(path => path.replace(/^\.\//, ""))).toEqual(["components/TrackTable.tsx"]);
  const turntable = read("components/ui/CatalogLoading.tsx");
  expect(turntable.match(/(?<!motion-safe:)animate-pulse/g)).toBeNull();
  for (const spin of turntable.match(/[\w:-]*animate-spin[^"]*/g) ?? []) expect(spin).toMatch(/^motion-safe:|motion-reduce:animate-none/);
});
