import { afterEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { TransitionLength, BAR_PRESETS, barOptions, formatRate } from "../src/components/transitions/TransitionLength";
import { TransitionOverview, overviewLayout, overviewViewport, clampViewCenter } from "../src/components/transitions/TransitionOverview";
import { TransitionParams, PARAM_FIELDS, loopOptions } from "../src/components/transitions/TransitionParams";
import { TransitionPresets, PRESET_ORDER } from "../src/components/transitions/TransitionPresets";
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
  test("Greek chip labels, the active chip is pressed, Auto first after Custom", () => {
    const html = renderToStaticMarkup(<TransitionPresets value="blend" onChange={noop} />);
    for (const key of PRESET_KEYS.filter(k => k !== "custom")) expect(html).toContain(PRESET_LABELS[key]);
    expect(html).not.toContain(PRESET_LABELS.custom);
    expect(html).not.toMatch(/>(blend|auto|slam|none)</);
    expect(html.match(/aria-pressed="true"/g)?.length).toBe(1);
    const pressed = html.slice(html.indexOf('aria-pressed="true"'));
    expect(pressed.slice(0, pressed.indexOf("</button>"))).toContain(PRESET_LABELS.blend);
    expect(html).toContain(`aria-label="${CONTROL_COPY.presets}"`);
    expect(PRESET_ORDER[0]).toBe("custom");
    expect(PRESET_ORDER[1]).toBe("auto");
    expect(PRESET_ORDER.at(-1)).toBe("none");
    expect(new Set(PRESET_ORDER)).toEqual(new Set(PRESET_KEYS));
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
    const at = html.indexOf(`${label}</button>`);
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
      const label = html.indexOf(`${PRESET_LABELS.auto}</button>`);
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

describe("TransitionLength", () => {
  test("bar presets and options keep a non-preset length selectable", () => {
    expect([...BAR_PRESETS]).toEqual([1, 2, 4, 8, 16, 32]);
    expect(barOptions(8)).toEqual([1, 2, 4, 8, 16, 32]);
    expect(barOptions(5)).toEqual([1, 2, 4, 5, 8, 16, 32]);
    expect(formatRate(0.9524)).toBe("95,2 %");
    expect(formatRate(1)).toBe("100,0 %");
    expect(formatRate(null)).toBe("—");
  });

  const render = (bars: number, tempoMatch = true) => renderToStaticMarkup(
    <TransitionLength bars={bars} onBars={noop} onNudgeWindow={noop} onNudgeIn={noop}
      tempoMatch={tempoMatch} onTempoMatch={noop} rateText="95,2 %" />,
  );

  test("eight Greek-labelled buttons; −1 bar disabled at 1, +1 bar at 32", () => {
    const labels = [
      CONTROL_COPY.barsLess, CONTROL_COPY.barsMore,
      CONTROL_COPY.windowBarBack, CONTROL_COPY.windowBeatBack, CONTROL_COPY.windowBeatFwd, CONTROL_COPY.windowBarFwd,
      CONTROL_COPY.inBeatBack, CONTROL_COPY.inBeatFwd,
    ];
    expect(new Set(labels).size).toBe(8);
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
  });

  test("tempo-match switch is labelled and shows the rate", () => {
    const html = render(8);
    expect(html).toMatch(/<label[^>]*for="[^"]+"[^>]*>Ταίριασμα tempo<\/label>/);
    expect(html).toContain('role="switch"');
    expect(html).toContain('aria-checked="true"');
    expect(html).toContain("95,2 %");
    expect(render(8, false)).toContain('aria-checked="false"');
  });
});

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
  test("a labelled switch that says it is for every transition, with the pair's hint", () => {
    const html = renderToStaticMarkup(<TransitionStructureTiming on onChange={noop} hint="Έξοδος: σε γραμμή φράσης · Είσοδος: όπως πριν" />);
    expect(html).toContain(STRUCTURE_COPY.toggle);
    expect(html).toContain("για όλες τις μεταβάσεις");
    expect(html).toContain('role="switch"');
    expect(html).toContain('aria-checked="true"');
    expect(html).toContain("Έξοδος: σε γραμμή φράσης · Είσοδος: όπως πριν");
    const off = renderToStaticMarkup(<TransitionStructureTiming on={false} onChange={noop} hint={null} />);
    expect(off).toContain('aria-checked="false"');
    expect(off).not.toContain("<p");
  });
  test("it stays enabled on a «Χωρίς μετάβαση» pair: outside the length controls' disabled fieldset", () => {
    const html = renderToStaticMarkup(
      <>
        <fieldset disabled>
          <TransitionLength bars={8} onBars={noop} onNudgeWindow={noop} onNudgeIn={noop} tempoMatch onTempoMatch={noop} rateText="—" />
        </fieldset>
        <TransitionStructureTiming on={false} onChange={noop} hint={null} />
      </>,
    );
    const own = html.slice(html.indexOf("</fieldset>"));
    expect(own).toContain(STRUCTURE_COPY.toggle);
    expect(own).not.toMatch(/ disabled(=|\s|>|\/)/);   // the attribute, not the `disabled:` classes
    // The dialog renders it the same way: after the fieldset closes.
    const dialog = readFileSync(new URL("../src/components/transitions/TransitionEditorDialog.tsx", import.meta.url), "utf8");
    const fieldset = dialog.indexOf("<fieldset disabled={cut}");
    expect(fieldset).toBeGreaterThan(0);
    expect(dialog.indexOf("<TransitionStructureTiming")).toBeGreaterThan(dialog.indexOf("</fieldset>", fieldset));
  });
});

describe("TransitionLength: the stretch chip beside the rate", () => {
  const render = (stretch: ReturnType<typeof stretchChip>) =>
    renderToStaticMarkup(<TransitionLength bars={8} onBars={noop} onNudgeWindow={noop} onNudgeIn={noop} tempoMatch onTempoMatch={noop} rateText="88,0 %" stretch={stretch} />);
  test("shown with its tooltip when the pair has one, absent otherwise", () => {
    const html = render(stretchChip(0.12, { preset: "blend", tempo_match: true }));
    expect(html).toContain("Stretch 12 %");
    expect(html).toContain('data-tip="Το επόμενο track αλλάζει tempo κατά 12 % για να ταιριάξει"');
    expect(render(null)).not.toContain("Stretch");
  });
});
