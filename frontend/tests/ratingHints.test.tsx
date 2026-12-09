import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { BandMeter, hintPercent, hintText, meterCaption, shownHint } from "../src/components/ui/BandMeter";
import { TooltipProvider } from "../src/components/ui/tooltip";
import { DEFAULT_PREFS } from "../src/lib/prefs";
import { RATING_HINTS_HELP, parseHints } from "../src/lib/ratingHints";

const root = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

const meter = (value: number | null, hint = { band: 2, confidence: 0.746 }) => renderToString(
  <TooltipProvider>
    <BandMeter scale="darkness" layout="labelled" label="Σκοτεινότητα" value={value} hint={hint} onChange={() => {}} />
  </TooltipProvider>,
);

describe("«Προτάσεις από τον ήχο»", () => {
  test("an empty meter draws the suggested band dashed and names it; a stored value hides it", () => {
    const html = meter(null);
    expect(html.match(/data-hint=""/g)?.length).toBe(1);
    expect(html).toContain("outline-dashed");
    expect(html).toContain('aria-label="Σκοτεινότητα: λίγο (πρόταση)"');
    const stored = meter(8);
    expect(stored).not.toContain("data-hint");
    expect(stored).not.toContain("(πρόταση)");
    // The single-row meter (decks, Set Builder) never shows one.
    const row = renderToString(<TooltipProvider><BandMeter scale="darkness" value={null} label="Σκοτεινότητα" hint={{ band: 2, confidence: 1 }} /></TooltipProvider>);
    expect(row).not.toContain("data-hint");
  });

  test("the words: a floored share, the band, and that only a press writes", () => {
    const hint = { band: 2, confidence: 0.749 };
    expect(hintPercent(hint)).toBe("Πρόταση · 74%");
    expect(hintText("darkness", hint)).toStartWith("Πρόταση · 74%: λίγο.");
    expect(hintText("darkness", hint)).toContain("Δεν γράφεται μόνη της");
    expect(hintText("darkness", hint)).toContain("Το 74% λέει πόσο συμφωνούν");   // agreement, not a measured chance
    expect(meterCaption("darkness", null, hint)).toBe("πρόταση: λίγο");
    expect(meterCaption("darkness", 4, hint)).toBe("λίγο");
    expect(meterCaption("darkness", null, null)).toBe("—");
    expect(shownHint("melody", null, { band: 4, confidence: 1 })).toBeNull();   // melody has three bands
    expect(shownHint("darkness", 0, hint)).toBeNull();                          // a stored 0 is a rating
  });

  test("the payload is read strictly: a malformed hint is dropped, never shown", () => {
    expect(parseHints(null)).toBeNull();
    expect(parseHints({ hints: {} })).toBeNull();
    const parsed = parseHints({ track_id: 3, hints: { darkness: { band: 2, confidence: 0.6 }, energy: { band: "x", confidence: 2 }, other: {} } });
    expect(parsed).toEqual({ track_id: 3, hints: { darkness: { band: 2, confidence: 0.6 } } });
  });

  test("a rating write keeps the shown hint until the new answer lands, and another track's never shows", () => {
    // renderToString runs no effects, so the hook is read as text: no clearing before the refetch, a track check last.
    const src = root("frontend/src/lib/ratingHints.ts");
    const effect = src.slice(src.indexOf("const kept = cache.get(trackId);"), src.indexOf("}, [trackId, enabled, version]);"));
    expect(effect).not.toContain("setState(null);\n    let live");
    expect(src).toContain("return enabled && state?.track_id === trackId ? state : null;");
  });

  test("on by default, since it writes nothing", () => {
    expect(DEFAULT_PREFS.ratingHints).toBe(true);
  });

  test("the help names exactly the kinds the backend turns on (rating_hints.KINDS)", () => {
    const py = root("backend/app/services/rating_hints.py");
    const kinds = [...py.matchAll(/"(\w+)": \{"on": (True|False)/g)].map(m => [m[1], m[2] === "True"] as const);
    expect(kinds.length).toBe(3);
    const greek: Record<string, string> = { darkness: "«Σκοτεινότητα»", energy: "ενέργεια", melody: "μελωδία" };
    for (const [kind, on] of kinds) {
      const [first, rest] = RATING_HINTS_HELP.split("Η ενέργεια");
      if (on) expect(first).toContain(greek[kind]);
      else expect(`Η ενέργεια${rest}`.toLowerCase()).toContain(greek[kind]);
    }
  });
});
