import { describe, expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import { MeasuredFactChipsView } from "../src/components/MeasuredFacts";
import { TooltipProvider } from "../src/components/ui/tooltip";
import { BAR_LINE_GUESS_HINT } from "../src/lib/beatGrid";
import { BREAK_HINT, GATE_HINT, type BreakFact, type MixReadiness } from "../src/lib/measuredFacts";

const html = (readiness: MixReadiness, longest: BreakFact, lufs?: number | null) =>
  renderToString(<TooltipProvider><MeasuredFactChipsView readiness={readiness} longest={longest} lufs={lufs} /></TooltipProvider>);
const esc = (text: string) => text.replace(/'/g, "&#x27;");
const chips = (out: string, fact: string) => out.match(new RegExp(`<span[^>]*data-fact="${fact}"[^>]*>`, "g")) ?? [];

describe("the track card's measured chips", () => {
  test("loading: no chip and no placeholder text, only the two waits", () => {
    const out = html({ state: "loading" }, { state: "loading" });
    expect(out.match(/aria-busy="true"/g)).toHaveLength(2);
    expect(out).not.toContain("—");
    expect(out).not.toContain("άγνωστο");
    expect(out).not.toContain("LUFS");
  });
  test("ready, the break as a bar count with «≈» in mono under its name, and the loudness first when measured", () => {
    const out = html({ state: "ready" }, { state: "bars", bars: 32, start_s: 120 }, -8.26);
    expect(out).toContain("Έτοιμο για mix");
    // Ready is the green success chip with a check (the owner, 2026-12-10).
    const ready = out.slice(out.indexOf('data-fact="mix"'), out.indexOf("Έτοιμο για mix"));
    expect(ready).toContain("text-cm-chartreuse");
    expect(ready).toContain("<svg");
    expect(out).not.toContain("aria-busy");
    expect(out).toMatch(/>Break<\/span><span class="font-mono tabular-nums">≈ 32 bars<\/span>/);
    expect(out).toContain(`data-tip="${esc(BREAK_HINT)}"`);
    const at = ['data-fact="lufs"', 'data-fact="mix"', 'data-fact="break"'].map(part => out.indexOf(part));
    expect(at.every(index => index >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(out).toContain(">-8.3<");
    expect(html({ state: "ready" }, { state: "none" }, null)).not.toContain("LUFS");
  });
  test("each missing thing is its own amber chip, in order, with its own tooltip", () => {
    const out = html({ state: "missing", gates: ["downbeat", "grid", "structure"] }, { state: "none" });
    const at = ["Χρειάζεται downbeat", "Αβέβαιο grid", "Αβέβαιη δομή"].map(text => out.indexOf(text));
    expect(at.every(index => index >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(chips(out, "mix").filter(chip => chip.includes('data-tone="missing"') && chip.includes("text-cm-amber"))).toHaveLength(3);
    for (const hint of [BAR_LINE_GUESS_HINT, GATE_HINT.grid, GATE_HINT.structure]) expect(out).toContain(`data-tip="${hint}"`);
    expect(out).not.toContain("Έτοιμο για mix");
    expect(out).toContain(">κανένα<");
    expect(out).not.toContain("≈");
  });
  test("unknown is «άγνωστο», faint and named, never a guess", () => {
    const out = html({ state: "unknown", reason: "unscored" }, { state: "unknown", reason: "unsure" });
    expect(out.match(/>άγνωστο</g)).toHaveLength(2);
    expect(chips(out, "mix")[0]).toContain("text-cm-faint");
    expect(out).toMatch(/>Mix<\/span><span class="">άγνωστο</);
    expect(out).not.toContain("Έτοιμο για mix");
    expect(out).not.toContain("bars");
  });
});
