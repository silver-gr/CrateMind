import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { SmartChip } from "../src/components/ui/SmartChip";
import { StatusBadge } from "../src/components/ui/StatusBadge";

const classOf = (html: string) => html.match(/class="([^"]*)"/)![1].split(" ");
const src = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");

test("a chosen muted chip turns cyan on the cyan tint, with a ring and no glow", () => {
  const off = classOf(renderToStaticMarkup(<SmartChip onClick={() => {}} active={false}>Όλοι</SmartChip>));
  const on = classOf(renderToStaticMarkup(<SmartChip onClick={() => {}} active>Όλοι</SmartChip>));
  expect(off).toContain("text-cm-muted");
  expect(off).not.toContain("ring-1");
  for (const c of ["text-cm-cyan", "bg-cm-cyan/15", "border-cm-cyan/50", "ring-1", "ring-current/45"]) expect(on).toContain(c);
  expect(on).not.toContain("text-cm-muted");
  expect(on.some(c => c.startsWith("shadow-"))).toBe(false);
});

test("a chosen coloured chip keeps its colour and fills deeper", () => {
  const off = classOf(renderToStaticMarkup(<SmartChip tone="chartreuse" onClick={() => {}}>Όπλα</SmartChip>));
  const on = classOf(renderToStaticMarkup(<SmartChip tone="chartreuse" onClick={() => {}} active>Όπλα</SmartChip>));
  expect(off).toContain("bg-cm-chartreuse/12");
  for (const c of ["text-cm-chartreuse", "bg-current/20", "border-current/50", "ring-1"]) expect(on).toContain(c);
  expect(on).not.toContain("bg-cm-chartreuse/12");
  expect(on.some(c => c.startsWith("shadow-") || c.startsWith("glow-"))).toBe(false);
});

test("a chip that can be on says so to assistive tech, unless the caller says otherwise", () => {
  expect(renderToStaticMarkup(<SmartChip onClick={() => {}} active>x</SmartChip>)).toContain('aria-pressed="true"');
  expect(renderToStaticMarkup(<SmartChip onClick={() => {}} active={false}>x</SmartChip>)).toContain('aria-pressed="false"');
  expect(renderToStaticMarkup(<SmartChip onClick={() => {}} active pressed={false}>x</SmartChip>)).toContain('aria-pressed="false"');
  expect(renderToStaticMarkup(<SmartChip onClick={() => {}}>x</SmartChip>)).not.toContain("aria-pressed");
});

test("things that are merely on carry no resting glow", () => {
  expect(renderToStaticMarkup(<StatusBadge status="weapon" />)).not.toMatch(/glow-|shadow-\[/);
  expect(src("components/ui/switch.tsx")).not.toContain("data-[state=checked]:shadow-");
  expect(src("pages/Library.tsx")).not.toContain("glow-chartreuse");
  expect(src("components/library/StatusPanel.tsx")).not.toContain("glow-chartreuse");
  // The «Q» button and Set Builder's play button on hover; a playing row keeps its glow (a live state).
  expect(src("components/DeckDock.tsx")).not.toMatch(/text-cm-cyan shadow-\[/);
  expect(src("components/SetTimeline.tsx")).not.toContain("hover:shadow-[");
  // Since 2026-12-05 that button lies over the row's cover, as in the Library's table.
  expect(src("components/SetTimeline.tsx")).toContain('playing ? "bg-black/45 text-cm-cyan opacity-100 shadow-[0_0_12px_var(--color-cm-cyan)]" : "bg-black/55 text-white opacity-0 group-hover/row:opacity-100"');
  expect(src("components/SetTimeline.tsx")).toContain('<div data-row-cover className="relative size-9 shrink-0">');
});

test("the Artists presets rest muted, so only the chosen one is cyan", () => {
  expect(src("pages/Artists.tsx")).toMatch(/<SmartChip\s+key=\{preset\.label\}\s+tone="muted"\s+active=\{view === preset\.view\}/);
});
