import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { DurationPicker, EntryNudges, IntroLead, TempoMatch, TransitionWarnings, WindowNudges, ZoomControls, chipsThatFit, formatRate, gridChip, overflowChip } from "../src/components/transitions/TransitionLength";
import { CONTROL_COPY, EDITOR_COPY, flagChips, stretchChip } from "../src/lib/transitions/copy";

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

  test("DurationPicker, WindowNudges, EntryNudges: ten Greek-labelled buttons; −1 bar disabled at 1, +1 bar at 64", () => {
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
    expect(attr(render(64), CONTROL_COPY.barsMore)).toContain('disabled=""');
    expect(attr(render(64), CONTROL_COPY.barsLess)).not.toContain('disabled=""');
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
      expect(html).toMatch(/<span[^>]*class="text-2xs [^"]*">Εισαγωγή<\/span>/);
      expect(attr(html, "Εισαγωγή πριν το μπάσο για αυτό το track (bars)")).toContain("w-[104px]");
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

  test("zoom has a visible scale readout and length has a slot for live seconds", () => {
    const zoom = renderToStaticMarkup(<ZoomControls bars={5.7} max={64} onZoom={noop} onReset={noop} canReset />);
    expect(zoom).toContain("w-[84px]");
    expect(zoom).toContain(">5,7 bars</span>");
    expect(attr(zoom, CONTROL_COPY.zoomReset)).not.toContain('disabled=""');
    expect(render(16)).toMatch(/<span data-rail-seconds="true"[^>]*><\/span>/);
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

  test("grid warnings explain the affected side", () => {
    expect(gridChip(false, false)).toBeNull();
    for (const [out, inn, title] of [
      [true, false, EDITOR_COPY.gridTipOut], [false, true, EDITOR_COPY.gridTipIn], [true, true, EDITOR_COPY.gridTipBoth],
    ] as const) {
      expect(gridChip(out, inn)).toEqual({ tone: "amber", label: EDITOR_COPY.gridChip, title });
    }
  });

  test("the rail's priority order is independent of the order the checker sends", () => {
    const flags = flagChips({ offPhrase: true, bassBars: 4, keyBars: 3 }).reverse();
    const stretch = stretchChip(0.12, { preset: "blend", tempo_match: true });
    const html = renderToStaticMarkup(<TransitionWarnings unmixable grid={gridChip(true, true)} stretch={stretch} flags={flags} />);
    const buttons = html.match(/<button[^>]*>[\s\S]*?<\/button>/g) ?? [];
    expect(buttons.map(button => button.match(/<\/svg>([^<]+)<\/button>/)?.[1])).toEqual([
      "Εκτός φράσης", "Αβέβαιο beatgrid", "Χωρίς μίξη", "Stretch 12%", "Δύο μπάσα μαζί", "Απότομη αλλαγή τονικότητας",
    ]);
    for (const button of buttons) {
      expect(button).toContain('type="button"');
      expect(button).toContain("data-tip=");
      expect(button).not.toContain('tabindex="-1"');
    }
    expect(buttons[2]).toContain("ring-cm-rose/55");
    expect(html).toContain("data-natural-width");
  });

  test("a narrower row keeps the highest-priority prefix plus a chip with the hidden tips", () => {
    const widths = [48, 36, 20], plus = 24;
    expect(chipsThatFit(widths, 112, plus)).toBe(3);
    expect(chipsThatFit(widths, 111, plus)).toBe(1);
    expect(chipsThatFit(widths, 76, plus)).toBe(1);
    expect(chipsThatFit(widths, 75, plus)).toBe(0);
    expect(chipsThatFit(widths, 0, plus)).toBe(0);
    expect(chipsThatFit([], 0, plus)).toBe(0);

    const hidden = flagChips({ bassBars: 4, keyBars: 3 });
    const html = renderToStaticMarkup(<TransitionWarnings flags={[overflowChip(hidden)]} />);
    expect(html).toMatch(/<button[^>]*>\+2<\/button>/);
    for (const chip of hidden) expect(html).toContain(`${chip.label} · ${chip.title}`);
  });
});
