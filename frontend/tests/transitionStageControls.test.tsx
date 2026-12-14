import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { DurationPicker, EntryNudges, IntroLead, TempoMatch, TransitionWarnings, WindowNudges, formatRate } from "../src/components/transitions/TransitionLength";
import { CONTROL_COPY, stretchChip } from "../src/lib/transitions/copy";

const noop = () => {};
const greek = /[Ͱ-Ͽἀ-῿]/;


const attr = (html: string, label: string) => {
  const at = html.indexOf(`aria-label="${label}"`);
  if (at < 0) return null;
  const start = html.lastIndexOf("<", at);
  return html.slice(start, html.indexOf(">", at) + 1);
};

/** Inspect the controls' public element props without mounting Radix or introducing a DOM test dependency. */
interface ControlProps {
  onClick?: () => void; onValueChange?: (value: string) => void; value?: string; label?: string; children?: ReactNode;
}
function elements(node: ReactNode): ReactElement<ControlProps>[] {
  return Children.toArray(node).flatMap(child => isValidElement<ControlProps>(child)
    ? [child, ...elements(child.props.children)] : []);
}

describe("the stage's controls", () => {
  // The length field itself (it replaced the list of bar presets) is pinned in tests/scrubSites.test.tsx.
  test("the rate reads as Greek percent text", () => {
    expect(formatRate(0.9524)).toBe("95,2 %");
    expect(formatRate(1)).toBe("100,0 %");
    expect(formatRate(null)).toBe("—");
  });

  const render = (bars: number) => renderToStaticMarkup(
    <>
      <DurationPicker bars={bars} onBars={noop} />
      <WindowNudges onNudge={noop} />
      <EntryNudges onNudge={noop} />
    </>,
  );

  test("DurationPicker, WindowNudges, EntryNudges: ten Greek-labelled buttons; −1 bar disabled at 1, +1 bar at 32", () => {
    const labels = [
      CONTROL_COPY.barsLess, CONTROL_COPY.barsMore,
      CONTROL_COPY.windowBarBack, CONTROL_COPY.windowBeatBack, CONTROL_COPY.windowBeatFwd, CONTROL_COPY.windowBarFwd,
      CONTROL_COPY.inBarBack, CONTROL_COPY.inBeatBack, CONTROL_COPY.inBeatFwd, CONTROL_COPY.inBarFwd,
    ];
    expect(new Set(labels).size).toBe(10);
    const mid = render(8);
    for (const label of labels) {
      expect(label).toMatch(greek);
      expect(attr(mid, label)).not.toBeNull();
      expect(attr(mid, label)).not.toContain('disabled=""');
    }
    expect(attr(render(1), CONTROL_COPY.barsLess)).toContain('disabled=""');
    expect(attr(render(1), CONTROL_COPY.barsMore)).not.toContain('disabled=""');
    expect(attr(render(32), CONTROL_COPY.barsMore)).toContain('disabled=""');
    expect(attr(render(32), CONTROL_COPY.barsLess)).not.toContain('disabled=""');
    expect(mid).toContain("8 bars");
    // Label in name (WCAG 2.5.3): the visible «−1 bar» / «+1 bar» starts the accessible name.
    expect(CONTROL_COPY.barsLess.startsWith("−1 bar")).toBe(true);
    expect(CONTROL_COPY.barsMore.startsWith("+1 bar")).toBe(true);
    expect(mid).toContain(">−1 bar</button>");
    expect(mid).toContain(">+1 bar</button>");
    expect(attr(mid, CONTROL_COPY.bars)).not.toBeNull();
    for (const group of [CONTROL_COPY.length, CONTROL_COPY.window, CONTROL_COPY.incoming]) expect(mid).toContain(`role="group" aria-label="${group}"`);
  });

  test("EntryNudges sends a bar, a beat, a beat, a bar, in lane directions", () => {
    const calls: [number, string][] = [];
    const tree = EntryNudges({ onNudge: (dir, unit) => calls.push([dir, unit]) });
    const nudges = elements(tree).filter(e => typeof e.props.onClick === "function");
    expect(nudges.map(e => e.props.label)).toEqual([
      "Μετακίνηση εισόδου 1 bar αριστερά", CONTROL_COPY.inBeatBack, CONTROL_COPY.inBeatFwd, "Μετακίνηση εισόδου 1 bar δεξιά",
    ]);
    for (const nudge of nudges) nudge.props.onClick!();
    expect(calls).toEqual([[-1, "bar"], [-1, "beat"], [1, "beat"], [1, "bar"]]);
  });

  test("IntroLead: all three choices, compact current values and a per-track callback", () => {
    const changes: (16 | 32 | null)[] = [];
    const tree = IntroLead({ bars: null, onChange: bars => changes.push(bars) });
    const nodes = elements(tree);
    const select = nodes.find(e => typeof e.props.onValueChange === "function")!;
    const items = nodes.filter(e => ["0", "16", "32"].includes(e.props.value) && typeof e.props.children === "string");
    expect(items.map(e => [e.props.value, e.props.children])).toEqual([["0", "Χωρίς"], ["16", "16 bars"], ["32", "32 bars"]]);
    for (const value of ["16", "32", "0"]) select.props.onValueChange!(value);
    expect(changes).toEqual([16, 32, null]);
    for (const bars of [null, 16, 32] as const) {
      const html = renderToStaticMarkup(<IntroLead bars={bars} onChange={noop} />);
      expect(html).toContain('aria-label="Εισαγωγή πριν το μπάσο για αυτό το track (bars)"');
      expect(html).toContain(`>${bars ?? "—"}</span>`);
      expect(html).toContain("@max-[900px]/stage:hidden");
      expect(html).not.toContain('disabled=""');
      expect(html).not.toContain("Δεν ισχύει σε αυτή τη μετάβαση");
    }
    const own = renderToStaticMarkup(<IntroLead bars={16} onChange={noop} ownWindow />);
    expect(own).toContain("opacity-50");
    expect(own).toContain('data-tip="Δεν ισχύει σε αυτή τη μετάβαση: έχει δικό της παράθυρο.');
    expect(own).toContain("Ισχύει σε κάθε μετάβαση προς αυτό το track που δεν έχει δικό της παράθυρο.");
    expect(own).not.toContain('disabled=""');
  });

  test("TempoMatch: a labelled switch that shows the rate", () => {
    const html = renderToStaticMarkup(<TempoMatch on onChange={noop} rateText="95,2 %" />);
    expect(html).toMatch(/<label[^>]*for="[^"]+"[^>]*>Ταίριασμα tempo<\/label>/);
    expect(html).toContain('role="switch"');
    expect(html).toContain('aria-checked="true"');
    expect(html).toContain("95,2 %");
    expect(html).toContain(`data-tip="${CONTROL_COPY.rate}"`);
    expect(renderToStaticMarkup(<TempoMatch on={false} onChange={noop} rateText="—" />)).toContain('aria-checked="false"');
    expect(renderToStaticMarkup(<TempoMatch on onChange={noop} rateText="—" disabled />)).toMatch(/role="switch"[^>]*disabled=""/);
  });
});

describe("TransitionWarnings: the stretch chip in the strip", () => {
  const render = (stretch: ReturnType<typeof stretchChip>) => renderToStaticMarkup(<TransitionWarnings stretch={stretch} />);
  test("shown with its tooltip when the pair has one, absent otherwise", () => {
    const html = render(stretchChip(0.12, { preset: "blend", tempo_match: true }));
    expect(html).toContain("Stretch 12%");
    expect(html).toContain('data-tip="Το επόμενο κομμάτι αλλάζει tempo κατά 12% για να ταιριάξει"');
    expect(render(null)).not.toContain("Stretch");
  });
});
