// «Μία οθόνη» comes and goes over today's design, so none of its rules may reach outside it: every selector of every sheet under
// src/one/ starts with one of its own marks.
import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { Glob } from "bun";

const root = fileURLToPath(new URL("../src/one/", import.meta.url));

/** Every selector of a sheet, one by one, those inside @media, @supports and @layer too; the steps of an animation are none. */
function selectors(css: string): string[] {
  const found: string[] = [];
  const read = (text: string) => {
    let start = 0;
    for (let at = 0; at < text.length; at++) {
      if (text[at] === ";") start = at + 1;
      if (text[at] !== "{") continue;
      const head = text.slice(start, at).trim();
      let depth = 1, end = at + 1;
      for (; depth > 0 && end < text.length; end++) depth += text[end] === "{" ? 1 : text[end] === "}" ? -1 : 0;
      if (/^@(media|supports|layer|container)\b/.test(head)) read(text.slice(at + 1, end - 1));
      else if (!head.startsWith("@")) found.push(...head.split(/,(?![^(]*\))/).map(one => one.trim()));
      start = end;
      at = end - 1;
    }
  };
  read(css.replace(/\/\*[\s\S]*?\*\//g, ""));
  return found;
}

test("the reader of selectors sees them all", () => {
  expect(selectors(`/* a { } */ [data-one] a, .one-b:is(.c, .d) { x: y; z: w } @media (min-width: 1px) { p { x: y } @layer q { r, s { t: u } } }
    @keyframes one-k { from { x: y } to { x: z } } .last { }`)).toEqual(["[data-one] a", ".one-b:is(.c, .d)", "p", "r", "s", ".last"]);
});

test("every selector under one/ starts with a mark of its own", () => {
  const files = [...new Glob("**/*.css").scanSync(root)];
  expect(files).toContain("one.css");
  const loose = files.flatMap(file => selectors(readFileSync(root + file, "utf8"))
    .filter(one => !/^(\[data-one|\.one-|:root\[data-one-glass)/.test(one)).map(one => `${file}: ${one}`));
  expect(loose).toEqual([]);
});

test("the attributes the parts set are the ones the sheet reads", () => {
  const css = readFileSync(root + "one.css", "utf8");
  for (const mark of ["data-one", "data-one-look", "data-one-pop", "data-one-main", "data-zone", "data-one-head", "data-one-row", "data-cur", "data-sel", "data-live", "data-hover-only"])
    expect(css, mark).toContain(`[${mark}`);
  // No row animates, and a row may be placed by its list: this sheet stands outside Tailwind's layers and would win over a class.
  expect(css.replace(/\/\*[\s\S]*?\*\//g, "")).not.toMatch(/\b(transition|animation)\s*:|\[data-one-row\][^{]*\{[^}]*\bposition\s*:/);
});
