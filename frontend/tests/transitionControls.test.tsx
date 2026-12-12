import { afterEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { DurationPicker, EntryNudges, IntroLead, TempoMatch, TransitionWarnings, WindowNudges, formatRate } from "../src/components/transitions/TransitionLength";
import { TransitionOverview, overviewLayout, overviewViewport, clampViewCenter } from "../src/components/transitions/TransitionOverview";
import { TransitionParams, PARAM_FIELDS, loopOptions } from "../src/components/transitions/TransitionParams";
import { TransitionPresets, PRESET_HUE, PRESET_ORDER, presetColor } from "../src/components/transitions/TransitionPresets";
import { TransitionStructureTiming } from "../src/components/transitions/TransitionStructureTiming";
import type { BeatGrid } from "../src/lib/beatGrid";
import { resetFxRack, setAvailable } from "../src/lib/fxRack";
import { readFileSync } from "node:fs";
import { STRUCTURE_COPY, stretchChip } from "../src/lib/transitions/copy";
import { CONTROL_COPY, EQ_LABELS, FILTER_LABELS, PRESET_LABELS, VOLUME_LABELS } from "../src/lib/transitions/copy";
import type { LaneSpec } from "../src/lib/transitions/dualWaveform";
import { EQ_CURVES, FILTER_CURVES, LOOP_BEATS, PRESET_KEYS, VOLUME_CURVES, type TransitionParams as Params } from "../src/lib/transitions/types";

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

describe("TransitionPresets", () => {
  test("Greek chip labels, the active chip is pressed, Auto first, Custom last", () => {
    const html = renderToStaticMarkup(<TransitionPresets value="blend" onChange={noop} />);
    for (const key of PRESET_KEYS.filter(k => k !== "custom")) expect(html).toContain(PRESET_LABELS[key]);
    expect(html).not.toContain(PRESET_LABELS.custom);
    expect(html).not.toMatch(/>(blend|auto|slam|none)</);
    expect(html.match(/aria-pressed="true"/g)?.length).toBe(1);
    const pressed = html.slice(html.indexOf('aria-pressed="true"'));
    expect(pressed.slice(0, pressed.indexOf("</button>"))).toContain(PRESET_LABELS.blend);
    expect(html).toContain(`aria-label="${CONTROL_COPY.presets}"`);
    expect(PRESET_ORDER[0]).toBe("auto");
    expect(PRESET_ORDER.at(-2)).toBe("none");
    expect(PRESET_ORDER.at(-1)).toBe("custom");
    expect(new Set(PRESET_ORDER)).toEqual(new Set(PRESET_KEYS));
    // Two columns: 15 chips and 16 both make eight rows, so «Προσαρμογή» appearing last moves no other chip.
    expect(html).toContain('data-transition-presets="true" class="grid grid-cols-2');
  });

  test("each preset its own colour: 14 hues apart from each other, from the playhead's cyan and from rose", () => {
    const named = PRESET_ORDER.filter(p => p !== "none" && p !== "custom");
    const hues = named.map(p => PRESET_HUE[p]);
    expect(hues.every(h => typeof h === "number")).toBe(true);
    expect(new Set(hues).size).toBe(14);
    const gap = (a: number, b: number) => { const d = Math.abs(a - b) % 360; return Math.min(d, 360 - d); };
    for (const [i, a] of hues.entries()) {
      for (const b of hues.slice(i + 1)) expect(gap(a!, b!)).toBeGreaterThanOrEqual(18);
      for (const banned of [205, 232, 18]) expect(gap(a!, banned)).toBeGreaterThanOrEqual(20);
    }
    for (const p of PRESET_ORDER) expect(presetColor(p)).toBeTruthy();
    expect(presetColor("blend")).toBe("oklch(var(--cm-substyle-ink) 327)");
    // Neighbouring hues alternate between the two inks, so 18° apart still reads apart.
    expect(presetColor("dissolve")).toBe("oklch(var(--cm-preset-ink-alt) 345)");
    expect(presetColor("fade")).toBe("oklch(var(--cm-substyle-ink) 255)");
    expect(presetColor("melt")).toBe("oklch(var(--cm-preset-ink-alt) 273)");
    expect(presetColor("none")).toBe("var(--cm-faint)");
    expect(presetColor("custom")).toBe("var(--cm-text)");
    const html = renderToStaticMarkup(<TransitionPresets value="blend" onChange={noop} />);
    const pressed = html.slice(html.lastIndexOf("<button", html.indexOf('aria-pressed="true"')));
    expect(pressed.slice(0, pressed.indexOf(">"))).toContain("bg-(--preset)/22");
  });

  test("«Προσαρμογή» appears only (and pressed) for custom", () => {
    const html = renderToStaticMarkup(<TransitionPresets value="custom" onChange={noop} />);
    expect(html).toContain(PRESET_LABELS.custom);
    const pressed = html.slice(html.indexOf('aria-pressed="true"'));
    expect(pressed.slice(0, pressed.indexOf("</button>"))).toContain(PRESET_LABELS.custom);
  });
});

describe("TransitionPresets: the hand presets", () => {
  const chip = (label: string) => {
    const html = renderToStaticMarkup(<TransitionPresets value="blend" onChange={noop} />);
    const at = html.indexOf(`>${label}</span></button>`);
    return html.slice(html.lastIndexOf("<button", at), at);
  };
  afterEach(() => resetFxRack());

  test("each says what it does; without the FX rack «Έξοδος με echo» says it plays as a plain cut", () => {
    expect(chip(PRESET_LABELS.echo_out)).toContain(`data-tip="${CONTROL_COPY.echoOut}"`);
    expect(chip(PRESET_LABELS.long_blend)).toContain(`data-tip="${CONTROL_COPY.longBlend}"`);
    expect(chip(PRESET_LABELS.lull_drop)).toContain(`data-tip="${CONTROL_COPY.lullDrop}"`);
    expect(chip(PRESET_LABELS.band_by_band)).toContain(`data-tip="${CONTROL_COPY.bandByBand}"`);
    setAvailable(false);
    expect(chip(PRESET_LABELS.echo_out)).toContain(`data-tip="${CONTROL_COPY.echoNoFx}"`);
    expect(chip(PRESET_LABELS.echo_out)).not.toContain("disabled");
    expect(CONTROL_COPY.echoNoFx).toContain("απλό cut");
  });
});

describe("TransitionPresets: Auto on a saved row", () => {
  test("the Auto chip stays focusable but is aria-disabled and points to «Επαναφορά σε Αυτόματο»", () => {
    const chip = (html: string) => {
      const label = html.indexOf(`>${PRESET_LABELS.auto}</span></button>`);
      return html.slice(html.lastIndexOf("<button", label), label);
    };
    const locked = chip(renderToStaticMarkup(<TransitionPresets value="melt" onChange={noop} autoLocked />));
    expect(locked).toContain('aria-disabled="true"');
    expect(locked).toContain(`data-tip="${CONTROL_COPY.autoLocked}"`);
    expect(locked).not.toContain('disabled=""');
    expect(CONTROL_COPY.autoLocked).toContain("«Επαναφορά σε Αυτόματο»");
    expect(chip(renderToStaticMarkup(<TransitionPresets value="melt" onChange={noop} />))).not.toContain("aria-disabled");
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
