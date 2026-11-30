import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { DEFAULT_FX_BUTTON_PRESETS, fxButtonPresets, setFxButtonPreset } from "../src/lib/fxButtons";
import { fxButtonMenuEntries } from "../src/lib/menus/fxButtonMenu";
import type { MenuEntry } from "../src/lib/menus/entries";
import { resetPrefs } from "../src/lib/prefs";

beforeEach(resetPrefs);
afterEach(resetPrefs);

const checks = (entries: MenuEntry[]) => entries.flatMap(e => (e.type === "check" ? [e] : []));

describe("«Βάλε στο κουμπί FX»", () => {
  test("a label, then the six buttons in printed order with the effect each holds; the check marks this effect's button", () => {
    const entries = fxButtonMenuEntries("echo", DEFAULT_FX_BUTTON_PRESETS, () => {});
    expect(entries).toHaveLength(7);
    expect(entries[0]).toEqual({ type: "label", label: "Βάλε στο κουμπί FX" });
    expect(checks(entries).map(e => e.label)).toEqual([
      "HPF · Highpass", "LPF · Lowpass", "FLANGER · Flanger", "ECHO · Echo", "REVERB · Reverb", "PHASER · Phaser",
    ]);
    expect(checks(entries).map(e => e.checked)).toEqual([false, false, false, true, false, false]);
  });

  test("an effect on several buttons is checked on each", () => {
    const entries = fxButtonMenuEntries("echo", ["echo", "echo", "flanger", "echo", "reverb", "phaser"], () => {});
    expect(checks(entries).map(e => e.checked)).toEqual([true, true, false, true, false, false]);
    expect(checks(entries)[0].label).toBe("HPF · Echo");
  });

  test("choosing a button puts the effect on it", () => {
    const calls: [number, string][] = [];
    checks(fxButtonMenuEntries("echo", DEFAULT_FX_BUTTON_PRESETS, (b, id) => calls.push([b, id])))[4].onSelect();
    expect(calls).toEqual([[4, "echo"]]);
    checks(fxButtonMenuEntries("roll", fxButtonPresets(), setFxButtonPreset))[4].onSelect();
    expect(fxButtonPresets()).toEqual(["highpass", "lowpass", "flanger", "echo", "roll", "phaser"]);
  });
});
