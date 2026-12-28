import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { TransitionOverview, overviewLayout, overviewViewport, clampViewCenter } from "../src/components/transitions/TransitionOverview";
import { TransitionParams, PARAM_FIELDS, loopOptions } from "../src/components/transitions/TransitionParams";
import { TransitionPresets, type PresetGuide } from "../src/components/transitions/TransitionPresets";
import { TransitionStructureTiming } from "../src/components/transitions/TransitionStructureTiming";
import type { BeatGrid } from "../src/lib/beatGrid";
import { resetFxRack, setAvailable } from "../src/lib/fxRack";
import { readFileSync } from "node:fs";
import { STRUCTURE_COPY } from "../src/lib/transitions/copy";
import { CONTROL_COPY, EDITOR_COPY, EQ_LABELS, FILTER_LABELS, GUIDE_COPY, PRESET_BLURBS, PRESET_GROUP_LABELS, PRESET_LABELS, VOLUME_LABELS } from "../src/lib/transitions/copy";
import type { LaneSpec } from "../src/lib/transitions/dualWaveform";
import { OPTIONS_HEIGHT } from "../src/lib/transitions/editorLayout";
import type { Verdict } from "../src/lib/transitions/presetGuide";
import { GRID_GAP, GRID_ROW_HEIGHT, PRESET_COLUMNS, PRESET_GRID, PRESET_GROUPS, PRESET_PICKER_HEIGHT, PRESET_SKETCH } from "../src/lib/transitions/presetGroups";
import { EQ_CURVES, FILTER_CURVES, LOOP_BEATS, VOLUME_CURVES, type Preset, type TransitionParams as Params } from "../src/lib/transitions/types";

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

/** A guidance in which every type has its own verdict, as `presetGuide.ts` gives it. */
const judged = (verdict: Verdict, why: string) => ({ verdict, why });
const verdicts = {
  bass_swap: judged("good", "Γιατί 1."), journey: judged("good", "Γιατί 2."), top_first: judged("avoid", "Γιατί 3."), borrowed_drop: judged("ok", "Γιατί 4."),
  cut_on_one: judged("avoid", "Γιατί 5."), short_lull: judged("ok", "Γιατί 6."), echo_tail: judged("ok", "Γιατί 7."), fade: judged("unknown", "Γιατί 8."), afterglow: judged("ok", "Γιατί 9."),
};
const guide = (over: Partial<PresetGuide["card"]> = {}): PresetGuide => ({
  verdicts, suggested: "bass_swap",
  card: { verdict: "good", suggested: true, why: "Γιατί 1.", rows: [{ label: GUIDE_COPY.where, text: "Στο 5:06." }, { label: GUIDE_COPY.listen, text: "Ένα μπάσο." }], ...over },
});

describe("TransitionPresets", () => {
  test("11 named cells run down five columns of at most three: «Γενικά» (Auto, None) first, then the four families", () => {
    const html = renderToStaticMarkup(<TransitionPresets value="bass_swap" onChange={noop} />);
    expect(PRESET_GRID).toEqual([
      ["auto", "none"], ["bass_swap", "journey", "top_first"], ["borrowed_drop", "cut_on_one", "short_lull"], ["echo_tail"], ["fade", "afterglow"],
    ]);
    expect(PRESET_COLUMNS.map(c => c.label)).toEqual([PRESET_GROUP_LABELS.general, ...PRESET_GROUPS.map(g => g.label)]);
    const cells = [...html.matchAll(/data-preset="([^"]+)"/g)].map(match => match[1]);
    expect(cells).toEqual(PRESET_GRID.flat());
    for (const key of PRESET_GRID.flat()) expect(presetButton(html, key)).toContain(`>${PRESET_LABELS[key]}</span>`);
    expect(presetButton(html, "fade")).toContain(`data-tip="${PRESET_BLURBS.fade}"`);
    expect(presetButton(html, "auto")).toContain(`data-tip="${PRESET_BLURBS.auto}"`);
    expect(html).not.toMatch(/>(bass_swap|auto|journey|none)</);
    expect(html).toContain(`role="group" aria-label="${CONTROL_COPY.presets}" data-transition-presets="true"`);
    expect(html).toMatch(new RegExp(`^<div class="flex min-w-0 gap-4" style="height:${PRESET_PICKER_HEIGHT}px">`));
    expect(html.match(/data-preset-column/g)).toHaveLength(5);
    // As tall as the options column beside it, so the band keeps its height.
    expect([GRID_ROW_HEIGHT, GRID_GAP, PRESET_PICKER_HEIGHT]).toEqual([52, 6, OPTIONS_HEIGHT]);
    expect(PRESET_PICKER_HEIGHT).toBe(20 + 8 + 20 + Math.max(...PRESET_GRID.map(c => c.length)) * (GRID_ROW_HEIGHT + GRID_GAP));
  });

  test("the columns are whole pixels wide at any width", () => {
    const html = renderToStaticMarkup(<TransitionPresets value="auto" onChange={noop} />);
    expect(html).toContain("grid-cols-[repeat(5,round(down,calc((100%-64px)/5),1px))] gap-4");
    expect(html).toContain("editor:grid-cols-[repeat(5,round(down,calc((100%-24px)/5),1px))]");
  });

  test("each column is headed by a dot and a dividing line in its group's token", () => {
    expect(PRESET_GROUPS.map(({ token }) => token)).toEqual(["--cm-amber", "--cm-chartreuse", "--cm-violet", "--cm-blue"]);
    expect(PRESET_COLUMNS[0].token).toBe("--cm-faint");
    const html = renderToStaticMarkup(<TransitionPresets value="fade" onChange={noop} />);
    for (const { label, token } of PRESET_COLUMNS) {
      const at = html.indexOf(`style="--group:var(${token})"`);
      expect(at).toBeGreaterThan(0);
      const column = html.slice(at, html.indexOf("data-preset=", at));
      expect(column).toContain('class="size-1.5 shrink-0 rounded-full bg-(--group)"');
      expect(column).toContain(`<span class="truncate">${label}</span>`);
      // 16 px of text + 3 + the 1 px line = the head's 20 px, so the text keeps a whole pixel.
      expect(column).toContain("h-5 min-w-0 items-center gap-1.5 border-b border-(color:--group)/50 pb-[3px]");
    }
  });

  test("each type has a 24 × 12 sketch: outgoing faint, incoming in the group's colour, Auto dashed", () => {
    for (const cell of PRESET_GRID.flat()) expect(PRESET_SKETCH[cell]).toBeDefined();
    for (const [preset, { out, in: inn, dashed }] of Object.entries(PRESET_SKETCH)) {
      for (const line of [out, inn]) {
        for (const point of line.split(" ")) {
          const [x, y] = point.split(",").map(Number);
          expect([preset, x >= 0 && x <= 24 && y >= 0 && y <= 12]).toEqual([preset, true]);
        }
      }
      expect([preset, !!dashed]).toEqual([preset, preset === "auto"]);
    }
    const html = renderToStaticMarkup(<TransitionPresets value="fade" onChange={noop} />);
    const auto = presetButton(html, "auto");
    expect(auto).toContain('<svg width="24" height="12" viewBox="0 0 24 12" aria-hidden="true"');
    expect(auto).toContain(`<polyline points="${PRESET_SKETCH.auto.out}" stroke-width="1.5" stroke-dasharray="2 2" class="stroke-cm-faint">`);
    expect(auto).toContain(`<polyline points="${PRESET_SKETCH.auto.in}" stroke-width="1.5" stroke-dasharray="2 2" class="stroke-(--group)">`);
    expect(presetButton(html, "fade")).not.toContain("stroke-dasharray");
    // From 1,900 px: with the card at 560 px from 1,700, a sketch before that cut the names.
    expect(auto).toContain("@max-[1900px]/editor:hidden");
    expect(auto).toContain("@max-[1900px]/editor:px-1.5");
  });

  test("every type is a tile with its own edge; the pressed one has a cyan edge and is set semibold", () => {
    for (const value of ["bass_swap", "auto", "none"] as const) {
      const html = renderToStaticMarkup(<TransitionPresets value={value} onChange={noop} />);
      expect(html.match(/aria-pressed="true"/g)?.length).toBe(1);
      const pressed = presetButton(html, value);
      expect(pressed).toContain('aria-pressed="true"');
      expect(pressed).toContain("h-13");
      expect(pressed).toMatch(/ inset-ring .*bg-\(--cm-selected\) font-semibold inset-ring-cm-cyan/);
      for (const key of PRESET_GRID.flat().filter(p => p !== value)) {
        const resting = presetButton(html, key);
        expect(resting).toMatch(/ inset-ring .*bg-\(--cm-field\) inset-ring-cm-border hover:/);
        expect(resting).not.toContain("inset-ring-cm-cyan");
      }
    }
  });

  test("one heading line: the label, the chosen type's name and description, and «Προσαρμογή» only while custom", () => {
    const swap = heading(renderToStaticMarkup(<TransitionPresets value="bass_swap" onChange={noop} />));
    expect(swap).toContain(`<span class="micro-label w-25 shrink-0 text-cm-muted">${CONTROL_COPY.presets}</span>`);
    expect(swap).toContain(`<span class="font-semibold text-cm-text">${PRESET_LABELS.bass_swap}</span>`);
    expect(swap).toContain(`<span class="ml-2.5">${PRESET_BLURBS.bass_swap}</span>`);
    expect(swap).not.toContain('data-preset="custom"');
    expect(swap).not.toContain(GUIDE_COPY.oldType);
    const auto = heading(renderToStaticMarkup(<TransitionPresets value="auto" resolved="bass_swap" onChange={noop} />));
    expect(auto).toContain(">Αυτόματο → Αλλαγή μπάσου</span>");
    expect(heading(renderToStaticMarkup(<TransitionPresets value="auto" onChange={noop} />))).toContain(`>${PRESET_LABELS.auto}</span>`);
    const html = renderToStaticMarkup(<TransitionPresets value="custom" onChange={noop} />);
    const custom = heading(html);
    expect(custom).toContain(`>${PRESET_LABELS.custom}</span>`);
    expect(custom).toContain(`>${EDITOR_COPY.customBlurb}</span>`);
    const chip = presetButton(custom, "custom");
    expect(chip).toContain('aria-pressed="true"');
    expect(chip).not.toContain("data-tip");
    expect(html.match(/aria-pressed="true"/g)?.length).toBe(1);
    expect(html.match(/data-preset=/g)?.length).toBe(12);
  });

  test("a saved older type is named «παλιός τύπος» with no cell pressed, also as Auto's stored choice", () => {
    const html = renderToStaticMarkup(<TransitionPresets value="blend" onChange={noop} />);
    expect(heading(html)).toMatch(new RegExp(`>${PRESET_LABELS.blend}</span><span data-old-type="true"[^>]*>${GUIDE_COPY.oldType}</span>`));
    expect(html).not.toContain('aria-pressed="true"');
    const auto = renderToStaticMarkup(<TransitionPresets value="auto" resolved="blend" onChange={noop} />);
    expect(heading(auto)).toContain(GUIDE_COPY.oldType);
    expect(presetButton(auto, "auto")).toContain('aria-pressed="true"');
  });
});

describe("TransitionPresets: the guidance", () => {
  const render = (value: Preset, g = guide()) => renderToStaticMarkup(<TransitionPresets value={value} onChange={noop} guide={g} />);
  beforeEach(() => setAvailable(true));
  afterEach(() => resetFxRack());

  test("each guided type shows its verdict in words with its own shape; one is «Προτείνεται»", () => {
    const html = render("journey");
    const mark = (p: Preset) => presetButton(html, p).match(/data-verdict="(\w+)"[\s\S]*?<svg[^>]*tabler-icon-([\w-]+)[\s\S]*?<span[^>]*>([^<]+)</)?.slice(1, 4);
    expect(mark("bass_swap")).toEqual(["suggested", "thumb-up", "Προτείνεται"]);
    expect(mark("journey")).toEqual(["good", "check", "Ταιριάζει"]);
    expect(mark("borrowed_drop")).toEqual(["ok", "circle-dot", "Γίνεται"]);
    expect(mark("top_first")).toEqual(["avoid", "alert-triangle", "Όχι εδώ"]);
    expect(mark("fade")).toEqual(["unknown", "help", "Άγνωστο"]);
    expect(html.match(/data-verdict="suggested"/g)).toHaveLength(2); // its cell, and here the card's title
    for (const p of ["auto", "none"] as const) expect(presetButton(html, p)).not.toContain("data-verdict");
    expect(presetButton(html, "top_first")).toContain(`data-tip="${PRESET_BLURBS.top_first}. Γιατί 3."`);
  });

  test("the card stands beside the types, or opens from «Οδηγίες» in an editor under 1,400 px", () => {
    const html = render("bass_swap");
    const card = html.slice(html.lastIndexOf("<section"));
    expect(card).toContain(`aria-label="${GUIDE_COPY.card}"`);
    expect(card).toContain("@max-[1400px]/editor:hidden");
    expect(card).toContain(GUIDE_COPY.title.suggested);
    expect(card.indexOf("Γιατί 1.")).toBeLessThan(card.indexOf("Στο 5:06."));
    // Each caption highlighted over its text; in an editor under 1,700 px at the head of the text's own line.
    expect(card).toMatch(new RegExp(`<dt class="flex [^"]*editor:inline-flex"><span class="[^"]*font-semibold[^"]*">${GUIDE_COPY.listen}</span></dt><dd class="[^"]*editor:inline">Ένα μπάσο.</dd>`));
    expect(card).not.toContain("grid-cols-");
    const button = html.slice(html.lastIndexOf("<button", html.indexOf("data-guide-button")), html.indexOf("</button>", html.indexOf("data-guide-button")));
    expect(button).toContain("@min-[1400px]/editor:hidden");
    expect(button).toContain(GUIDE_COPY.open);
    expect(renderToStaticMarkup(<TransitionPresets value="bass_swap" onChange={noop} />)).not.toContain("data-guide");
  });

  test("without the FX rack «Έξοδος με echo» says it plays as a plain cut, in its tooltip and on its card", () => {
    expect(presetButton(render("echo_tail"), "echo_tail")).toContain("Γιατί 7.");
    setAvailable(false);
    const html = render("echo_tail");
    expect(presetButton(html, "echo_tail")).toContain(`data-tip="${CONTROL_COPY.echoNoFx}"`);
    expect(html.slice(html.lastIndexOf("<section"))).toContain(CONTROL_COPY.echoNoFx);
    expect(presetButton(html, "echo_tail")).not.toContain("disabled");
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
