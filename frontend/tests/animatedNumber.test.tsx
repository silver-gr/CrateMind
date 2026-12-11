import { afterEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { AnimatedNumber, COUNT_CHANGE_S, COUNT_UP_S, countStart, forgetShownNumbers } from "../src/components/ui/AnimatedNumber";

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
afterEach(() => forgetShownNumbers());

test("a remembered number starts from what it showed last; one without an id still counts from 0", () => {
  expect(countStart("library:count")).toBe(0);
  expect(countStart(undefined)).toBe(0);
  const numbers = read("components/ui/AnimatedNumber.tsx");
  expect(numbers).toContain("const shown = useRef(countStart(id));");
  expect(numbers).toContain("if (id !== undefined) lastShown.set(id, shown.current);");
  expect(numbers).toContain("duration: id !== undefined ? COUNT_CHANGE_S : COUNT_UP_S,");
  expect(COUNT_CHANGE_S).toBe(0.5);
  expect(COUNT_UP_S).toBe(0.8);
  expect(renderToStaticMarkup(<AnimatedNumber value={12} id="x" />)).toBe('<span class="tabular-nums"></span>');
  // The About window's numbers keep the plain count-up.
  expect(read("components/AboutDialog.tsx")).toContain("<AnimatedNumber value={value} />");
});
