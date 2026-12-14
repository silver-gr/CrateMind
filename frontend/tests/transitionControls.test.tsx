import { afterEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { DurationPicker, EntryNudges, IntroLead, TempoMatch, TransitionWarnings, WindowNudges, formatRate } from "../src/components/transitions/TransitionLength";
import { TransitionOverview, overviewLayout, overviewViewport, clampViewCenter } from "../src/components/transitions/TransitionOverview";
import { TransitionParams, PARAM_FIELDS, loopOptions } from "../src/components/transitions/TransitionParams";
import { TransitionPresets, presetColor } from "../src/components/transitions/TransitionPresets";
import { TransitionStructureTiming } from "../src/components/transitions/TransitionStructureTiming";
import type { BeatGrid } from "../src/lib/beatGrid";
import { resetFxRack, setAvailable } from "../src/lib/fxRack";
import { readFileSync } from "node:fs";
import { STRUCTURE_COPY, stretchChip } from "../src/lib/transitions/copy";
import { CONTROL_COPY, EQ_LABELS, FILTER_LABELS, PRESET_BLURBS, PRESET_LABELS, VOLUME_LABELS } from "../src/lib/transitions/copy";
import type { LaneSpec } from "../src/lib/transitions/dualWaveform";
import { GRID_GAP, GRID_ROW_HEIGHT, LEGEND_HEIGHT, PRESET_GRID, PRESET_GROUPS, PRESET_PICKER_HEIGHT, presetHue, presetInk } from "../src/lib/transitions/presetGroups";
import { EQ_CURVES, FILTER_CURVES, LOOP_BEATS, PRESET_KEYS, VOLUME_CURVES, type Preset, type TransitionParams as Params } from "../src/lib/transitions/types";

const noop = () => {};
const greek = /[Ͱ-Ͽἀ-῿]/;

const params = (over: Partial<Params> = {}): Params => ({
  preset: "blend", bars: 8, volume_curve: "overlap", eq_curve: "three_band", filter_curve: "none", loop_beats: null,
  out_anchor_s: null, in_anchor_s: null, tempo_match: true, ...over,
});

const attr = (html: string, label: string) => {
  const at = html.indexOf(`aria-label="${label}"`);
  if (at < 0) return null;
  const start = html.lastIndexOf("<", at);
  return html.slice(start, html.indexOf(">", at) + 1);
};

const presetButton = (html: string, preset: Preset) => {
  const at = html.indexOf(`data-preset="${preset}"`);
  if (at < 0) throw new Error(`Missing preset button: ${preset}`);
  return html.slice(html.lastIndexOf("<button", at), html.indexOf("</button>", at) + "</button>".length);
};

const LEGEND_CLASS = "grid h-5 grid-cols-5 gap-1.5";

describe("TransitionPresets", () => {
  test("15 named and described cells run down five columns, Auto first and None last", () => {
    const html = renderToStaticMarkup(<TransitionPresets value="blend" onChange={noop} />);
    expect(PRESET_GRID).toEqual([
      ["auto", "fade", "afterglow"], ["blend", "band_by_band", "long_blend"], ["rise", "wave", "melt"],
      ["dissolve", "surge", "lull_drop"], ["slam", "echo_out", "none"],
    ]);
    const cells = [...html.matchAll(/data-preset="([^"]+)"/g)].map(match => match[1]);
    expect(cells).toEqual(PRESET_GRID.flat());
    const keys = PRESET_KEYS.filter(k => k !== "custom");
    expect(cells.toSorted()).toEqual(keys.toSorted());
    for (const key of keys) {
      const cell = presetButton(html, key);
      expect(cell).toContain(PRESET_LABELS[key]);
      expect(cell).toContain(PRESET_BLURBS[key]);
    }
    expect(presetButton(html, "fade")).toContain(`data-tip="${PRESET_BLURBS.fade}"`);
    expect(presetButton(html, "auto")).toContain(`data-tip="${PRESET_BLURBS.auto}"`);
    expect(html).not.toMatch(/>(blend|auto|slam|none)</);
    expect(html).toContain('role="group"');
    expect(html).toContain(`aria-label="${CONTROL_COPY.presets}"`);
    expect(html).toContain('data-transition-presets="true" class="flex h-full flex-col gap-1.5" style="height:212px"');
    expect(html).toContain(`class="grid min-h-0 grid-flow-col grid-cols-5 grid-rows-[repeat(3,${GRID_ROW_HEIGHT}px)] gap-1.5"`);
    expect([GRID_ROW_HEIGHT, GRID_GAP, LEGEND_HEIGHT, PRESET_PICKER_HEIGHT]).toEqual([58, 6, 20, 212]);
  });

  test("each group's adjacent members share its hue family and keep clear of the other groups and deck accents", () => {
    expect(PRESET_GROUPS.map(({ hue }) => hue)).toEqual([262, 74, 340, 300, 112]);
    const gap = (a: number, b: number) => { const d = Math.abs(a - b) % 360; return Math.min(d, 360 - d); };
    for (const [column, { hue, members }] of PRESET_GROUPS.entries()) {
      expect(PRESET_GRID[column].filter(p => p !== "auto" && p !== "none")).toEqual(members);
      const offsets = members.length === 2 ? [-4, 4] : [-8, 0, 8];
      for (const [i, member] of members.entries()) {
        const memberHue = presetHue(member)!;
        expect(memberHue).toBe(hue + offsets[i]);
        expect(presetInk(member)).toBe(i === 1 ? "--cm-preset-ink-alt" : "--cm-substyle-ink");
        for (const reserved of [205, 232, 18, 142, 145]) expect(gap(memberHue, reserved)).toBeGreaterThanOrEqual(20);
        for (const other of PRESET_GROUPS.slice(column + 1).flatMap(group => group.members)) {
          expect(gap(memberHue, presetHue(other)!)).toBeGreaterThanOrEqual(20);
        }
      }
    }
    expect(presetColor("blend")).toBe("oklch(var(--cm-substyle-ink) 66)");
    expect(presetColor("surge")).toBe("oklch(var(--cm-preset-ink-alt) 300)");
    expect(presetColor("fade")).toBe("oklch(var(--cm-substyle-ink) 258)");
    expect(presetColor("echo_out")).toBe("oklch(var(--cm-preset-ink-alt) 116)");
    for (const neutral of ["auto", "none", "custom"] as const) {
      expect(presetHue(neutral)).toBeUndefined();
      expect(presetColor(neutral)).toBe("var(--cm-text)");
    }
  });

  test("pressed and hovered cells use the main text colour, including the neutral cells", () => {
    for (const value of ["blend", "auto", "none"] as const) {
      const html = renderToStaticMarkup(<TransitionPresets value={value} onChange={noop} />);
      expect(html.match(/aria-pressed="true"/g)?.length).toBe(1);
      const pressed = presetButton(html, value);
      expect(pressed).toContain('aria-pressed="true"');
      expect(pressed).toContain(PRESET_LABELS[value]);
      expect(pressed).toContain("border-(--preset) bg-(--preset)/22");
      expect(pressed).toContain("text-xs font-semibold");
      expect(pressed).toContain('class="line-clamp-2 text-2xs text-cm-text"');
      for (const key of PRESET_GRID.flat().filter(p => p !== value)) {
        const resting = presetButton(html, key);
        expect(resting).toContain("bg-(--preset)/12");
        expect(resting).toContain("hover:bg-(--preset)/18");
        expect(resting).toContain("text-cm-muted group-hover/preset:text-cm-text");
      }
    }
  });

  test("the five groups have a legend dot and «Προσαρμογή» appears pressed at its end only for custom", () => {
    const normal = renderToStaticMarkup(<TransitionPresets value="blend" onChange={noop} />);
    expect(normal).not.toContain('data-preset="custom"');
    expect(normal).not.toContain(PRESET_LABELS.custom);
    const html = renderToStaticMarkup(<TransitionPresets value="custom" onChange={noop} />);
    const legendAt = html.indexOf(`class="${LEGEND_CLASS}"`);
    expect(legendAt).toBeGreaterThan(0);
    expect(html.slice(0, legendAt).match(/data-preset=/g)?.length).toBe(15);
    const legend = html.slice(legendAt);
    expect([...legend.matchAll(/class="micro-caption truncate text-cm-muted">([^<]+)</g)].map(match => match[1]))
      .toEqual(PRESET_GROUPS.map(group => group.label));
    for (const { hue } of PRESET_GROUPS) expect(legend).toContain(`background-color:oklch(var(--cm-substyle-ink) ${hue})`);
    const custom = presetButton(legend, "custom");
    expect(legend.indexOf(custom)).toBeGreaterThan(legend.indexOf(PRESET_GROUPS[4].label));
    expect(html.match(/aria-pressed="true"/g)?.length).toBe(1);
    expect(custom).toContain('aria-pressed="true"');
    expect(custom).toContain(PRESET_LABELS.custom);
    expect(custom).not.toContain("data-tip");
  });
});

describe("TransitionPresets: the hand presets", () => {
  const cell = (preset: Preset) => presetButton(renderToStaticMarkup(<TransitionPresets value="blend" onChange={noop} />), preset);
  afterEach(() => resetFxRack());

  test("each says what it does; without the FX rack «Έξοδος με echo» says it plays as a plain cut", () => {
    setAvailable(true);
    expect(cell("echo_out")).toContain(`data-tip="${CONTROL_COPY.echoOut}"`);
    expect(cell("long_blend")).toContain(`data-tip="${CONTROL_COPY.longBlend}"`);
    expect(cell("lull_drop")).toContain(`data-tip="${CONTROL_COPY.lullDrop}"`);
    expect(cell("band_by_band")).toContain(`data-tip="${CONTROL_COPY.bandByBand}"`);
    setAvailable(false);
    expect(cell("echo_out")).toContain(`data-tip="${CONTROL_COPY.echoNoFx}"`);
    expect(cell("echo_out")).not.toContain("disabled");
    expect(CONTROL_COPY.echoNoFx).toContain("απλό cut");
  });
});

describe("TransitionPresets: Auto on a saved row", () => {
  test("the Auto cell stays focusable but is aria-disabled and points to «Επαναφορά σε Αυτόματο»", () => {
    const locked = presetButton(renderToStaticMarkup(<TransitionPresets value="melt" onChange={noop} autoLocked />), "auto");
    expect(locked).toContain('aria-disabled="true"');
    expect(locked).toContain(`data-tip="${CONTROL_COPY.autoLocked}"`);
    expect(locked).not.toContain('disabled=""');
    expect(CONTROL_COPY.autoLocked).toContain("«Επαναφορά σε Αυτόματο»");
    expect(presetButton(renderToStaticMarkup(<TransitionPresets value="melt" onChange={noop} />), "auto")).not.toContain("aria-disabled");
  });
});

describe("TransitionParams", () => {
  test("option arrays map every curve to its Greek label and never show keys", () => {
    const byKey = Object.fromEntries(PARAM_FIELDS.map(f => [f.key, f]));
    expect(byKey.volume_curve.options.map(o => o.value)).toEqual([...VOLUME_CURVES]);
    expect(byKey.eq_curve.options.map(o => o.value)).toEqual([...EQ_CURVES]);
    expect(byKey.filter_curve.options.map(o => o.value)).toEqual([...FILTER_CURVES]);
    for (const o of byKey.volume_curve.options) expect(o.label).toBe(VOLUME_LABELS[o.value as keyof typeof VOLUME_LABELS]);
    for (const o of byKey.eq_curve.options) expect(o.label).toBe(EQ_LABELS[o.value as keyof typeof EQ_LABELS]);
    for (const o of byKey.filter_curve.options) expect(o.label).toBe(FILTER_LABELS[o.value as keyof typeof FILTER_LABELS]);
    expect(PARAM_FIELDS.map(f => f.label)).toEqual(["Ένταση", "EQ", "Φίλτρο"]);
  });

  test("loop options: «Χωρίς loop» plus 1..16 beats, longer than the window disabled", () => {
    const opts = loopOptions(2);
    expect(opts.map(o => o.value)).toEqual(["none", ...LOOP_BEATS.map(String)]);
    expect(opts[0].label).toBe("Χωρίς loop");
    expect(opts.find(o => o.value === "8")?.disabled).toBe(false);
    expect(opts.find(o => o.value === "16")?.disabled).toBe(true);
    expect(loopOptions(1).filter(o => o.disabled).map(o => o.value)).toEqual(["8", "16"]);
  });

  test("SSR: the four labelled selects with their current Greek values", () => {
    const html = renderToStaticMarkup(<TransitionParams value={params({ loop_beats: 4 })} onChange={noop} />);
    for (const label of ["Ένταση", "EQ", "Φίλτρο", "Loop"]) expect(html).toMatch(new RegExp(`<label[^>]*for="[^"]+"[^>]*>(<span[^>]*></span>)?${label}</label>`));
    expect(html).toContain(VOLUME_LABELS.overlap);
    expect(html).toContain(EQ_LABELS.three_band);
    expect(html).toContain(FILTER_LABELS.none);
    expect(html).toContain("4 beat loop");
    expect(html).not.toContain('disabled=""');
  });

  test("a cut (preset none) disables the curve selects", () => {
    const html = renderToStaticMarkup(<TransitionParams value={params({ preset: "none", bars: 0 })} onChange={noop} />);
    expect(html.match(/<button[^>]*disabled=""/g)?.length).toBe(4);
  });
});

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

/** Inspect the controls' public element props without mounting Radix or introducing a DOM test dependency. */
interface ControlProps {
  onClick?: () => void; onValueChange?: (value: string) => void; value?: string; label?: string; children?: ReactNode;
}
function elements(node: ReactNode): ReactElement<ControlProps>[] {
  return Children.toArray(node).flatMap(child => isValidElement<ControlProps>(child)
    ? [child, ...elements(child.props.children)] : []);
}

describe("TransitionOverview", () => {
  const grid: BeatGrid = { kind: "straight", anchor: 0, period: 0.5, estimated: false, overridden: false };
  const out: LaneSpec = { trackId: 1, revision: 1, grid, duration: 300, rate: 1, anchorS: 240 };
  const inn: LaneSpec = { trackId: 2, revision: 1, grid, duration: 200, rate: 1, anchorS: 16 };

  test("layout: both tracks on the audio axis, incoming offset to the window start", () => {
    const l = overviewLayout(out, inn);
    expect(l.t0).toBe(-240);
    expect(l.t1).toBe(184);
    expect(l.out.left).toBeCloseTo(0);
    expect(l.out.width).toBeCloseTo(300 / 424);
    expect(l.in.left).toBeCloseTo((240 - 16) / 424);
    expect(l.in.width).toBeCloseTo(200 / 424);
    const slow = overviewLayout(out, { ...inn, rate: 0.8 });
    expect(slow.t1).toBeCloseTo(-16 / 0.8 + 200 / 0.8);
  });

  test("viewport: the view's bars around its centre, clamped to the axis", () => {
    const l = overviewLayout(out, inn);
    const v = overviewViewport(l, { centerAudioS: 0, bars: 8 }, 2);
    expect(v.left).toBeCloseTo((240 - 8) / 424);
    expect(v.width).toBeCloseTo(16 / 424);
    expect(clampViewCenter(l, 1000)).toBe(184);
    expect(clampViewCenter(l, -1000)).toBe(-240);
  });

  test("SSR: a labelled group with a keyboard-operable viewport", () => {
    const html = renderToStaticMarkup(
      <TransitionOverview out={out} in={inn} window={{ outStartS: 240, bars: 8 }} view={{ centerAudioS: 0, bars: 8 }} onViewChange={noop} />,
    );
    expect(html).toContain(`aria-label="${CONTROL_COPY.overview}"`);
    expect(html).toContain('role="slider"');
    expect(html).toContain(`aria-label="${CONTROL_COPY.viewport}"`);
    expect(html).toContain('tabindex="0"');
  });
});

describe("TransitionStructureTiming: «Χρονισμός από τη δομή»", () => {
  test("a labelled switch; that it is for every transition and the pair's hint are in its tooltip and description", () => {
    const hint = "Έξοδος: σε γραμμή φράσης · Είσοδος: όπως πριν";
    const html = renderToStaticMarkup(<TransitionStructureTiming on onChange={noop} hint={hint} />);
    expect(html).toContain(STRUCTURE_COPY.toggle);
    expect(html).toContain('role="switch"');
    expect(html).toContain('aria-checked="true"');
    const tip = html.match(/data-tip="([^"]*)"/)?.[1] ?? "";
    expect(tip).toContain("για όλες τις μεταβάσεις");
    expect(tip).toContain(hint);
    const describedBy = html.match(/aria-describedby="([^"]+)"/)?.[1];
    expect(describedBy).toBeTruthy();
    const sr = html.slice(html.indexOf(`id="${describedBy}"`));
    expect(sr.slice(0, sr.indexOf("</span>"))).toContain("για όλες τις μεταβάσεις");
    expect(sr.slice(0, sr.indexOf("</span>"))).toContain(hint);
    expect(html).not.toMatch(/<p[\s>]/);
    const off = renderToStaticMarkup(<TransitionStructureTiming on={false} onChange={noop} hint={null} />);
    expect(off).toContain('aria-checked="false"');
    expect(off).not.toMatch(/<p[\s>]/);
  });
  test("it stays enabled on a «Χωρίς μετάβαση» pair: only «Ταίριασμα tempo» takes the cut", () => {
    const dialog = readFileSync(new URL("../src/components/transitions/TransitionEditorDialog.tsx", import.meta.url), "utf8");
    expect(dialog).toMatch(/<TempoMatch on=\{p\.tempo_match\} disabled=\{cut\}/);
    const own = dialog.slice(dialog.indexOf("<TransitionStructureTiming"), dialog.indexOf("/>", dialog.indexOf("<TransitionStructureTiming")));
    expect(own).not.toContain("disabled");
    expect(dialog).not.toContain("<fieldset");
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
