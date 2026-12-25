import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("useResizable's `limit` acts only through `cap`, and keeps today's behaviour without it", () => {
  const src = read("../src/lib/useResizable.ts");
  expect(src).toContain("const cap = limit === undefined ? max : Math.max(min, Math.min(max, limit));");
  expect(src.match(/\blimit\b/g)?.length).toBe(4); // the option's doc line names it too: type, destructure, cap
  expect(src).toContain("const startSize = Math.min(cap, sizeRef.current);");
  expect(src).toContain("let latestSize = sizeRef.current;");
  expect(src).toContain("Math.round(Math.max(min, Math.min(cap, startSize + delta)))");
  expect(src).toContain("next = Math.min(cap, sizeRef.current) + ((e.key === grow) !== reverse ? 16 : -16);");
  expect(src).toContain('else if (e.key === "End") next = cap;');
  expect(src).toContain('else if (e.key === "Enter") next = initial;');
  expect(src).toContain('next = e.key === "Enter" ? Math.max(min, Math.min(max, next)) : Math.max(min, Math.min(cap, next));');
  expect(src).toContain("const visibleSize = controlled && !isDragging ? controlled.size : size;");
  expect(src).toContain('"aria-valuenow": Math.min(cap, visibleSize),');
  expect(src).toContain('"aria-valuemax": cap,');
  // The stored value is still checked against `max`, so a wider stored width survives a narrow window.
  expect(src).toContain("parsed >= min && parsed <= max");
});

test("only the Library's split host passes `limit`", () => {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.tsx?$/.test(name)) files.push(path);
    }
  };
  walk(fileURLToPath(new URL("../src", import.meta.url)));
  const callers = files.filter(file => readFileSync(file, "utf8").includes("useResizable({"));
  expect(callers.length).toBeGreaterThan(5);
  const limited = callers.filter(file => /useResizable\(\{[^}]*\blimit:/.test(readFileSync(file, "utf8")));
  expect(limited.map(file => file.split("/src/")[1])).toEqual(["components/library/LibrarySplitColumn.tsx"]);
});
