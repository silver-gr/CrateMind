import { describe, expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import { MeasuredFactRowsView } from "../src/components/MeasuredFacts";
import { TooltipProvider } from "../src/components/ui/tooltip";
import { BAR_LINE_GUESS_HINT } from "../src/lib/beatGrid";
import { BREAK_HINT, GATE_HINT, type BreakFact, type MixReadiness } from "../src/lib/measuredFacts";

const html = (readiness: MixReadiness, longest: BreakFact) =>
  renderToString(<TooltipProvider><dl><MeasuredFactRowsView readiness={readiness} longest={longest} /></dl></TooltipProvider>);
const esc = (text: string) => text.replace(/'/g, "&#x27;");

describe("the inspector's measured rows", () => {
  test("loading: both cells are empty and busy, with no placeholder text", () => {
    const out = html({ state: "loading" }, { state: "loading" });
    expect(out.match(/aria-busy="true"/g)).toHaveLength(2);
    expect(out).toContain(">Mix<");
    expect(out).toContain(">Μεγαλύτερο break<");
    expect(out).not.toContain("—");
    expect(out).not.toContain("άγνωστο");
  });
  test("ready, and the break as a bar count with «≈» in mono", () => {
    const out = html({ state: "ready" }, { state: "bars", bars: 32, start_s: 120 });
    expect(out).toContain("Έτοιμο για mix");
    expect(out).not.toContain("aria-busy");
    expect(out).toMatch(/<span[^>]*class="text-cm-text font-mono tabular-nums"[^>]*>≈ 32 bars<\/span>/);
    expect(out).toContain(`data-tip="${esc(BREAK_HINT)}"`);
  });
  test("each missing line in order, amber, with its own tooltip", () => {
    const out = html({ state: "missing", gates: ["downbeat", "grid", "structure"] }, { state: "none" });
    const at = ["Χρειάζεται downbeat", "Αβέβαιο grid", "Αβέβαιη δομή"].map(text => out.indexOf(text));
    expect(at.every(index => index >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(out.match(/class="text-cm-amber"/g)).toHaveLength(3);
    for (const hint of [BAR_LINE_GUESS_HINT, GATE_HINT.grid, GATE_HINT.structure]) expect(out).toContain(`data-tip="${hint}"`);
    expect(out).not.toContain("Έτοιμο για mix");
    expect(out).toContain(">κανένα<");
    expect(out).not.toContain("≈");
  });
  test("unknown is «άγνωστο», faint, never a guess", () => {
    const out = html({ state: "unknown", reason: "unscored" }, { state: "unknown", reason: "unsure" });
    expect(out.match(/<span[^>]*class="text-cm-faint"[^>]*>άγνωστο<\/span>/g)).toHaveLength(2);
    expect(out).not.toContain("Έτοιμο για mix");
    expect(out).not.toContain("bars");
  });
});
