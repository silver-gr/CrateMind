import { expect, test } from "bun:test";
import { cn } from "../src/lib/cn";

// The deck's times (`leading-none text-2xl`), the readings between the decks and a suggested cue's label all set a
// line height and then a size. tailwind-merge kept both only in 3.7.1; from 3.7.2 its default drops the line height
// again (Tailwind 3's rule), which no other test here would show.
test("a font size keeps the line height set before it, as Tailwind 4 does", () => {
  expect(cn("leading-none text-2xl")).toBe("leading-none text-2xl");
  expect(cn("leading-tight", "text-[11px]")).toBe("leading-tight text-[11px]");
  expect(cn("leading-none text-ui")).toBe("leading-none text-ui");
});

test("a size that names its own line height still replaces an earlier one", () => {
  // Put together here: Tailwind reads this folder too, and would write a rule for a class the app never uses.
  const sized = ["text-sm", "7"].join("/");
  expect(cn("leading-none", sized)).toBe(sized);
});

test("the later of two sizes wins, and of two line heights", () => {
  expect(cn("text-xs leading-none text-sm")).toBe("leading-none text-sm");
  expect(cn("leading-none text-sm leading-tight")).toBe("text-sm leading-tight");
});
