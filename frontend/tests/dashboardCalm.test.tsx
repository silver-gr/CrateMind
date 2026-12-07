import { afterEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { AnimatedNumber, COUNT_CHANGE_S, COUNT_UP_S, countStart, forgetShownNumbers } from "../src/components/ui/AnimatedNumber";
import { Shiny } from "../src/components/ui/Shiny";

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
const page = read("pages/Dashboard.tsx");

afterEach(() => forgetShownNumbers());

test("the header has no slogan under its title (the owner's answer of 2026-12-07)", () => {
  expect(page).not.toContain("πριν χαθεί η στιγμή");
  const header = page.slice(page.indexOf("<PageHeader"), page.indexOf("actions=", page.indexOf("<PageHeader")));
  expect(header).toContain('title="Πίνακας"');
  expect(header).not.toContain("subtitle=");
});

test("the stat tiles are plain toned numbers: no sheen, and each remembers its number", () => {
  expect(page).not.toMatch(/t\.key === "tracks" \|\| t\.key === "weapons"/);
  expect(page).toContain("value={t.value}");
  expect(page).toContain("countId={`dashboard:tile:${t.key}`}");
});

test("the hero's label and name shine once and then rest; nothing on the page shines without end", () => {
  const shinies = page.match(/<Shiny\b[^>]*>/gs) ?? [];
  expect(shinies).toHaveLength(2);
  for (const tag of shinies) expect(tag).toMatch(/<Shiny\s+once\b/);
  const shiny = read("components/ui/Shiny.tsx");
  expect(shiny).toContain("window.setTimeout(() => setRested(true), (speed ?? 2) * 1000)");
  expect(shiny).toContain("if (osReduce || prefReduce || (once && rested))");
  // Until it rests the text is there from the first paint.
  expect(renderToStaticMarkup(<Shiny once text="Κύριο crate" />)).toContain("Κύριο crate");
});

test("the hero's electric frame draws only under the pointer or keyboard focus, at the decks' 30 fps", () => {
  expect(page).toContain("<ElectricFrame maxFps={30} active={hovered || focused}>{children}</ElectricFrame>");
  expect(page.match(/<ElectricFrame\b/g)).toHaveLength(1);
  expect(read("components/DeckElectricEdge.tsx")).toMatch(/maxFps=\{30\}/);
  // Inactive, the border's loop never starts and stops once the fade is over.
  expect(read("components/ElectricBorder.tsx")).toContain("if (animationRef.current || !visible || !activeRef.current) return;");
});

test("a remembered number starts from what it showed last; one without an id still counts from 0", () => {
  expect(countStart("dashboard:tile:tracks")).toBe(0);
  expect(countStart(undefined)).toBe(0);
  const numbers = read("components/ui/AnimatedNumber.tsx");
  expect(numbers).toContain("const shown = useRef(countStart(id));");
  expect(numbers).toContain("if (id !== undefined) lastShown.set(id, shown.current);");
  expect(numbers).toContain("duration: id !== undefined ? COUNT_CHANGE_S : COUNT_UP_S,");
  expect(COUNT_CHANGE_S).toBe(0.5);
  expect(COUNT_UP_S).toBe(0.8);
  expect(renderToStaticMarkup(<AnimatedNumber value={12} id="x" />)).toBe('<span class="tabular-nums"></span>');
  for (const id of ["dashboard:crate:${hero.id ?? \"hero\"}", "dashboard:crate:${c.id}", "dashboard:artists:${card.key}"]) expect(page).toContain("id={`" + id + "`}");
  // The About window's numbers keep the plain count-up.
  expect(read("components/AboutDialog.tsx")).toContain("<AnimatedNumber value={value} />");
});

test("the crate cards' buttons are the Library's: 32 px, a soft fill on hover, a cyan focus ring, amber when on", () => {
  expect(page).toMatch(/const CRATE_BUTTON = "grid size-8 [^"]*rounded-lg [^"]*focus-visible:ring-2 focus-visible:ring-cm-cyan\/60"/);
  expect(page).toContain('const CRATE_BUTTON_IDLE = "text-cm-faint hover:bg-cm-contrast/8 hover:text-cm-text"');
  expect(page).toContain('const CRATE_BUTTON_ON = "bg-cm-amber/12 text-cm-amber hover:bg-cm-amber/20 hover:text-cm-amber"');
  // Pin, main and unpin; the delete is a HoldButton in the same 32 px box (tests/firstRun.test.tsx).
  expect(page.match(/className=\{cn\(\s*CRATE_BUTTON\b/g)).toHaveLength(3);
  expect(page).not.toContain("grid h-6 w-6");
});

test("a crate card deletes only after a held press, as the Library's crate cards do, for the default second", () => {
  const at = page.indexOf("<HoldButton");
  const tag = at < 0 ? "" : page.slice(at, page.indexOf(">\n", at) + 1);
  expect(page.match(/<HoldButton\b/g)).toHaveLength(1);
  expect(tag).toContain('size="icon-sm"');
  expect(tag).toContain("onConfirm={() => handleDeleteCrate(c.id)}");
  expect(tag).toContain("hint={CRATE_DELETE_HINT}");
  expect(tag).toContain('armedText="Πάτησε ξανά για διαγραφή του crate"');
  expect(tag).not.toContain("holdMs");
  // No one-click delete is left on a card (the right-click menu's «Διαγραφή» is another matter).
  expect(page).not.toContain("onClick={(e) => handleDeleteCrate(");
  // The hint is the Library card's own constant, not a second copy.
  expect(page).toContain('import { CRATE_DELETE_HINT } from "../components/library/LibraryCrates";');
  expect(page).not.toContain("const CRATE_DELETE_HINT");
  // The held button's own click must not reach the card, which opens the crate.
  const before = page.slice(0, at);
  expect(before.slice(before.lastIndexOf("<span"))).toContain('<span className="contents" onClick={(e) => e.stopPropagation()}>');
});
