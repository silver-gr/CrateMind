import { afterEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { TransitionOverview, overviewLayout, overviewViewport, clampViewCenter } from "../src/components/transitions/TransitionOverview";
import { TransitionParams, PARAM_FIELDS, loopOptions } from "../src/components/transitions/TransitionParams";
import { TransitionPresets } from "../src/components/transitions/TransitionPresets";
import { TransitionStructureTiming } from "../src/components/transitions/TransitionStructureTiming";
import type { BeatGrid } from "../src/lib/beatGrid";
import { resetFxRack, setAvailable } from "../src/lib/fxRack";
import { readFileSync } from "node:fs";
import { STRUCTURE_COPY } from "../src/lib/transitions/copy";
import { CONTROL_COPY, EDITOR_COPY, EQ_LABELS, FILTER_LABELS, PRESET_BLURBS, PRESET_GROUP_LABELS, PRESET_LABELS, VOLUME_LABELS } from "../src/lib/transitions/copy";
import type { LaneSpec } from "../src/lib/transitions/dualWaveform";
import * as presetGroups from "../src/lib/transitions/presetGroups";
import { GRID_GAP, GRID_ROW_HEIGHT, PRESET_COLUMNS, PRESET_GRID, PRESET_GROUPS, PRESET_PICKER_HEIGHT, PRESET_SKETCH } from "../src/lib/transitions/presetGroups";
import { EQ_CURVES, FILTER_CURVES, LOOP_BEATS, PRESET_KEYS, VOLUME_CURVES, type Preset, type TransitionParams as Params } from "../src/lib/transitions/types";

const noop = () => {};

const params = (over: Partial<Params> = {}): Params => ({
  preset: "blend", bars: 8, volume_curve: "overlap", eq_curve: "three_band", filter_curve: "none", loop_beats: null,
  out_anchor_s: null, in_anchor_s: null, tempo_match: true, ...over,
});

const presetButton = (html: string, preset: Preset) => {
  const at = html.indexOf(`data-preset="${preset}"`);
  if (at < 0) throw new Error(`Missing preset button: ${preset}`);
  return html.slice(html.lastIndexOf("<button", at), html.indexOf("</button>", at) + "</button>".length);
};

const heading = (html: string) => html.slice(html.indexOf("data-preset-heading"), html.indexOf("data-preset-column"));

describe("TransitionPresets", () => {
  test("15 named cells run down six columns: «Γενικά» (Auto, None) first, then the five groups", () => {
    const html = renderToStaticMarkup(<TransitionPresets value="blend" onChange={noop} />);
    expect(PRESET_GRID).toEqual([
      ["auto", "none"], ["fade", "afterglow"], ["blend", "band_by_band", "long_blend"], ["rise", "wave", "melt"],
      ["dissolve", "surge", "lull_drop"], ["slam", "echo_out"],
    ]);
    expect(PRESET_COLUMNS.map(c => c.label)).toEqual([PRESET_GROUP_LABELS.general, ...PRESET_GROUPS.map(g => g.label)]);
    const cells = [...html.matchAll(/data-preset="([^"]+)"/g)].map(match => match[1]);
    expect(cells).toEqual(PRESET_GRID.flat());
    const keys = PRESET_KEYS.filter(k => k !== "custom");
    expect(cells.toSorted()).toEqual(keys.toSorted());
    for (const key of keys) expect(presetButton(html, key)).toContain(`>${PRESET_LABELS[key]}</span>`);
    expect(presetButton(html, "fade")).toContain(`data-tip="${PRESET_BLURBS.fade}"`);
    expect(presetButton(html, "auto")).toContain(`data-tip="${PRESET_BLURBS.auto}"`);
    expect(html).not.toMatch(/>(blend|auto|slam|none)</);
    expect(html).toContain('role="group"');
    expect(html).toContain(`aria-label="${CONTROL_COPY.presets}"`);
    expect(html).toContain(`data-transition-presets="true" class="flex min-w-0 flex-col" style="height:${PRESET_PICKER_HEIGHT}px;gap:8px"`);
    expect(html.match(/data-preset-column/g)).toHaveLength(6);
    expect([GRID_ROW_HEIGHT, GRID_GAP, PRESET_PICKER_HEIGHT]).toEqual([34, 2, 156]);
    expect(PRESET_PICKER_HEIGHT).toBe(20 + 8 + 20 + Math.max(...PRESET_GRID.map(c => c.length)) * (GRID_ROW_HEIGHT + GRID_GAP));
  });

  test("each column is headed by a dot in its group's token; the numeric hues are gone", () => {
    expect(PRESET_GROUPS.map(({ token }) => token)).toEqual(["--cm-blue", "--cm-amber", "--cm-magenta", "--cm-violet", "--cm-chartreuse"]);
    expect(PRESET_COLUMNS[0].token).toBe("--cm-faint");
    const html = renderToStaticMarkup(<TransitionPresets value="blend" onChange={noop} />);
    for (const { label, token } of PRESET_COLUMNS) {
      const at = html.indexOf(`style="--group:var(${token})"`);
      expect(at).toBeGreaterThan(0);
      const column = html.slice(at, html.indexOf("data-preset=", at));
      expect(column).toContain('class="size-1.5 shrink-0 rounded-full bg-(--group)"');
      expect(column).toContain(`<span class="truncate">${label}</span>`);
    }
    for (const gone of ["presetHue", "presetInk", "LEGEND_HEIGHT"]) expect(gone in presetGroups).toBe(false);
  });

  test("each type has a 24 × 12 sketch: outgoing faint, incoming in the group's colour, Auto dashed", () => {
    expect(Object.keys(PRESET_SKETCH).toSorted()).toEqual(PRESET_GRID.flat().toSorted());
    for (const [preset, { out, in: inn, dashed }] of Object.entries(PRESET_SKETCH)) {
      for (const line of [out, inn]) {
        for (const point of line.split(" ")) {
          const [x, y] = point.split(",").map(Number);
          expect([preset, x >= 0 && x <= 24 && y >= 0 && y <= 12]).toEqual([preset, true]);
        }
      }
      expect([preset, !!dashed]).toEqual([preset, preset === "auto"]);
    }
    const html = renderToStaticMarkup(<TransitionPresets value="blend" onChange={noop} />);
    const auto = presetButton(html, "auto");
    expect(auto).toContain('<svg width="24" height="12" viewBox="0 0 24 12" aria-hidden="true"');
    expect(auto).toContain(`<polyline points="${PRESET_SKETCH.auto.out}" stroke-width="1.5" stroke-dasharray="2 2" class="stroke-cm-faint">`);
    expect(auto).toContain(`<polyline points="${PRESET_SKETCH.auto.in}" stroke-width="1.5" stroke-dasharray="2 2" class="stroke-(--group)">`);
    expect(presetButton(html, "fade")).not.toContain("stroke-dasharray");
  });

  test("the pressed type is selected with a cyan inset ring and set semibold; the others are muted until hovered", () => {
    for (const value of ["blend", "auto", "none"] as const) {
      const html = renderToStaticMarkup(<TransitionPresets value={value} onChange={noop} />);
      expect(html.match(/aria-pressed="true"/g)?.length).toBe(1);
      const pressed = presetButton(html, value);
      expect(pressed).toContain('aria-pressed="true"');
      expect(pressed).toContain("h-8.5");
      expect(pressed).toContain("bg-(--cm-selected) font-semibold text-cm-text inset-ring inset-ring-cm-cyan");
      for (const key of PRESET_GRID.flat().filter(p => p !== value)) {
        const resting = presetButton(html, key);
        expect(resting).toContain("text-cm-muted hover:bg-(--cm-hover) hover:text-cm-text");
        expect(resting).not.toContain("inset-ring");
      }
    }
  });

  test("one heading line: the label, the chosen type's name and description, and «Προσαρμογή» only while custom", () => {
    const blend = heading(renderToStaticMarkup(<TransitionPresets value="blend" onChange={noop} />));
    expect(blend).toContain(`<span class="micro-label shrink-0 text-cm-muted">${CONTROL_COPY.presets}</span>`);
    expect(blend).toContain(`<span class="shrink-0 text-ui font-semibold text-cm-text">${PRESET_LABELS.blend}</span>`);
    expect(blend).toContain(`<span class="min-w-0 truncate text-ui text-cm-faint">${PRESET_BLURBS.blend}</span>`);
    expect(blend).not.toContain('data-preset="custom"');
    const auto = heading(renderToStaticMarkup(<TransitionPresets value="auto" resolved="blend" onChange={noop} />));
    expect(auto).toContain(">Αυτόματο → Ανάμειξη</span>");
    expect(heading(renderToStaticMarkup(<TransitionPresets value="auto" onChange={noop} />))).toContain(`>${PRESET_LABELS.auto}</span>`);
    const html = renderToStaticMarkup(<TransitionPresets value="custom" onChange={noop} />);
    const custom = heading(html);
    expect(custom).toContain(`>${PRESET_LABELS.custom}</span>`);
    expect(custom).toContain(`>${EDITOR_COPY.customBlurb}</span>`);
    const chip = presetButton(custom, "custom");
    expect(chip).toContain('aria-pressed="true"');
    expect(chip).toContain("ml-auto");
    expect(chip).not.toContain("data-tip");
    expect(html.match(/aria-pressed="true"/g)?.length).toBe(1);
    expect(html.match(/data-preset=/g)?.length).toBe(16);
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

  test("each row: a 72 px caption outside its select (3 × 16 bar, 13 px), the lit family in ink, Loop's bar chartreuse", () => {
    const html = renderToStaticMarkup(<TransitionParams value={params()} onChange={noop} lit="eq" />);
    const captions = [...html.matchAll(/<label for="[^"]+" class="([^"]+)"><span aria-hidden="true" class="([^"]+)"><\/span>([^<]+)<\/label>/g)]
      .map(([, label, bar, name]) => ({ label, bar, name }));
    expect(captions.map(c => c.name)).toEqual(["Ένταση", "EQ", "Φίλτρο", "Loop"]);
    for (const c of captions) {
      expect(c.label).toContain("flex w-18 shrink-0 items-center gap-2 text-ui");
      expect(c.bar).toContain("h-4 w-[3px] shrink-0 rounded-[2px]");
      expect(c.label).toContain(c.name === "EQ" ? "font-semibold text-cm-text" : "text-cm-muted");
    }
    expect(captions.map(c => c.bar.split(" ").at(-1))).toEqual(["bg-cm-blue", "bg-cm-amber", "bg-cm-magenta", "bg-cm-chartreuse"]);
    expect(html.match(/<button[^>]*data-size="sm"[^>]*>/g)?.every(trigger => trigger.includes("w-full"))).toBe(true);
    expect(html.match(/class="flex h-8 min-w-0 items-center gap-2.5"/g)).toHaveLength(4);
    const none = renderToStaticMarkup(<TransitionParams value={params()} onChange={noop} />);
    expect(none).not.toContain("font-semibold text-cm-text");
  });

  test("a cut (preset none) disables the curve selects", () => {
    const html = renderToStaticMarkup(<TransitionParams value={params({ preset: "none", bars: 0 })} onChange={noop} />);
    expect(html.match(/<button[^>]*disabled=""/g)?.length).toBe(4);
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
