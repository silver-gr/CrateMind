// «FILTER με εφέ» (Settings › Decks › «Mixer»): the amount curve, the choice, the presets it plays, the knob's names and the
// settings row. The host's wiring is tested in tests/fxRackHost.test.ts.
import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { FilterFxSettings } from "../src/components/FilterFxSettings";
import {
  FILTER_FX_ARIA, FILTER_FX_CHOICES, FILTER_FX_KNOB, FILTER_FX_MAX, FILTER_FX_OPTIONS, FILTER_FX_PRESET, filterFxAmount, filterFxChoice,
} from "../src/lib/filterFx";
import { beatsIndex, needsBpm, presetById } from "../src/lib/fxRack/presets";
import { filterParams } from "../src/lib/mixer";
import { DEFAULT_PREFS, resetPrefs, setPref } from "../src/lib/prefs";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

afterEach(() => resetPrefs());

describe("amount", () => {
  test("0 in the filter's dead zone, then rising to FILTER_FX_MAX, the same both ways", () => {
    let prev = 0;
    for (let i = 0; i <= 1000; i++) {
      const x = i / 1000;
      for (const v of [x, -x]) {
        const amount = filterFxAmount(v);
        if (filterParams(v, 48000).neutral) expect(amount, `${v}`).toBe(0);
        if (Math.abs(v) >= 0.031) expect(amount, `${v}`).toBeGreaterThan(0);
        expect(amount, `${v}`).toBeGreaterThanOrEqual(0);
        expect(amount, `${v}`).toBeLessThanOrEqual(FILTER_FX_MAX);
      }
      expect(filterFxAmount(x)).toBe(filterFxAmount(-x));
      expect(filterFxAmount(x), `${x}`).toBeGreaterThanOrEqual(prev);
      prev = filterFxAmount(x);
    }
  });

  test("exact at the ends and at the dead zone's edge; safe for values outside the knob", () => {
    expect(FILTER_FX_MAX).toBe(0.7);
    expect(filterFxAmount(1)).toBe(FILTER_FX_MAX);
    expect(filterFxAmount(-1)).toBe(FILTER_FX_MAX);
    expect(filterFxAmount(0.03)).toBe(0);
    expect(filterFxAmount(0.515)).toBeCloseTo(0.35, 9);
    expect(filterFxAmount(Number.NaN)).toBe(0);
    expect(filterFxAmount(Number.POSITIVE_INFINITY)).toBe(0);
    expect(filterFxAmount(Number.NEGATIVE_INFINITY)).toBe(0);
    expect(filterFxAmount(2)).toBe(FILTER_FX_MAX);
  });
});

describe("choice", () => {
  test("anything unknown reads as none; the defaults are none", () => {
    for (const raw of [undefined, null, "", "delay", 1]) expect(filterFxChoice(raw)).toBe("none");
    for (const choice of FILTER_FX_CHOICES) expect(filterFxChoice(choice)).toBe(choice);
    expect(DEFAULT_PREFS.filterFxA).toBe("none");
    expect(DEFAULT_PREFS.filterFxB).toBe("none");
    expect(FILTER_FX_OPTIONS.map(o => o.value)).toEqual([...FILTER_FX_CHOICES]);
  });
});

describe("presets", () => {
  test("Echo and Reverb are tempo presets with a T release and no insert, generator or exit", () => {
    for (const id of Object.values(FILTER_FX_PRESET)) {
      const p = presetById(id);
      expect(p, id).toBeDefined();
      expect(needsBpm(p!)).toBe(true);
      expect(p!.release.kind).toBe("T");
      expect(p!.gens).toBeUndefined();
      expect(p!.ins).toBeUndefined();
      expect(p!.exit).toBeUndefined();
      expect(p!.beats).toBeDefined();
    }
    expect(beatsIndex(presetById("echo")!, undefined)).toBe(3);
    expect(beatsIndex(presetById("reverb")!, undefined)).toBe(1);
  });
});

describe("knob names", () => {
  test("six characters at most, and the plain knob is as it was", () => {
    expect(FILTER_FX_KNOB.none).toBe("FILTER");
    for (const name of Object.values(FILTER_FX_KNOB)) expect(name.length, name).toBeLessThanOrEqual(6);
    expect(FILTER_FX_ARIA.none).toBeUndefined();
    const dock = read("../src/components/DeckDock.tsx");
    const start = dock.indexOf("function KnobColumn(");
    const end = dock.indexOf("\n}\n", start);
    expect(start).toBeGreaterThan(-1);
    const column = dock.slice(start, end);
    expect(column).toContain("label={FILTER_FX_KNOB[filterFx]}");
    expect(column).toContain("valueText={filterText}");
    expect(dock).toContain('const filterText = (v: number) => Math.abs(v) < 0.03 ? "Κλειστό" : `${v < 0 ? "LP" : "HP"} ${Math.round(Math.abs(v) * 100)}%`;');
  });
});

describe("settings row", () => {
  const pressed = (html: string) => [...html.matchAll(/<button[^>]*aria-pressed="(true|false)"/g)].map(m => m[1]).join(",");

  test("one group per deck, «Μόνο φίλτρο» chosen by default", () => {
    const html = renderToString(<FilterFxSettings />);
    expect(html).toContain("data-setting-row");
    expect(html).toContain('aria-label="FILTER με εφέ, Deck A"');
    expect(html).toContain('aria-label="FILTER με εφέ, Deck B"');
    expect(pressed(html)).toBe("true,false,false,true,false,false");
    expect(html).toContain(">Μόνο φίλτρο</button>");
    expect(html).toContain(">+ Echo</button>");
    expect(html).toContain(">+ Reverb</button>");
    expect(html).toContain("Deck A");
    expect(html).toContain("Deck B");
  });

  test("follows the stored choice, and reads an unknown one as «Μόνο φίλτρο»", () => {
    setPref("filterFxB", "reverb");
    expect(pressed(renderToString(<FilterFxSettings />))).toBe("true,false,false,false,false,true");
    setPref("filterFxA", "zzz" as never);
    expect(pressed(renderToString(<FilterFxSettings />)).split(",")[0]).toBe("true");
  });
});

describe("source", () => {
  test("Settings mounts the row once, between «Crossfader» and «Εύρος pitch fader»", () => {
    const settings = read("../src/pages/Settings.tsx");
    expect(settings.split("<FilterFxSettings />")).toHaveLength(2);
    const at = settings.indexOf("<FilterFxSettings />");
    expect(at).toBeGreaterThan(settings.indexOf('label="Crossfader"'));
    expect(at).toBeLessThan(settings.indexOf('label="Εύρος pitch fader"'));
  });

  test("filterFx.ts takes only types from prefs", () => {
    const source = read("../src/lib/filterFx.ts");
    expect(source).toContain('import type { Prefs } from "./prefs";');
    expect(source).not.toMatch(/^import \{[^}]*\} from "\.\/prefs"/m);
  });
});
