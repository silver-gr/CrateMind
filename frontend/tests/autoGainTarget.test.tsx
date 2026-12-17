import { expect, spyOn, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { PlaybackOptions } from "../src/components/PlaybackOptions";
import { preferenceStorage } from "../src/lib/preferenceStorage";
import { applyRemotePrefs, getPref } from "../src/lib/prefs";

const PREFS_KEY = "cratemind:prefs:v1";

test("an older snapshot uses -12 LUFS and a selected target survives reloading", async () => {
  let stored = JSON.stringify({ autoGain: false, maximizerTargetDb: -10 });
  const getItem = spyOn(preferenceStorage, "getItem").mockImplementation(key => key === PREFS_KEY ? stored : null);
  const setItem = spyOn(preferenceStorage, "setItem").mockImplementation((key, value) => {
    expect(key).toBe(PREFS_KEY);
    stored = value;
  });
  try {
    const prefs = await import("../src/lib/prefs.ts?auto-gain-older");
    expect(prefs.getPref("autoGainTargetLufs")).toBe(-12);
    expect(prefs.getPref("autoGain")).toBe(false);
    expect(setItem).not.toHaveBeenCalled();
    prefs.setPref("autoGainTargetLufs", -15);
    expect(JSON.parse(stored)).toMatchObject({ autoGain: false, autoGainTargetLufs: -15, maximizerTargetDb: -10 });

    const reloaded = await import("../src/lib/prefs.ts?auto-gain-reloaded");
    expect(reloaded.getPref("autoGainTargetLufs")).toBe(-15);
  } finally {
    setItem.mockRestore();
    getItem.mockRestore();
  }
});

test("invalid saved and remote targets fall back to -12 LUFS", async () => {
  const getItem = spyOn(preferenceStorage, "getItem").mockImplementation(key =>
    key === PREFS_KEY ? JSON.stringify({ autoGainTargetLufs: "-15" }) : null);
  const setItem = spyOn(preferenceStorage, "setItem").mockImplementation(() => {});
  try {
    const prefs = await import("../src/lib/prefs.ts?auto-gain-invalid");
    expect(prefs.getPref("autoGainTargetLufs")).toBe(-12);
    prefs.applyRemotePrefs({ autoGainTargetLufs: -18 });
    expect(prefs.getPref("autoGainTargetLufs")).toBe(-18);
    prefs.applyRemotePrefs({ autoGain: false });
    expect(prefs.getPref("autoGainTargetLufs")).toBe(-18);
    prefs.applyRemotePrefs({ autoGainTargetLufs: -8 });
    expect(prefs.getPref("autoGainTargetLufs")).toBe(-12);
    expect(setItem).not.toHaveBeenCalled();

    prefs.setPref("autoGainTargetLufs", -14.5);
    expect(JSON.parse(setItem.mock.calls[0][1])).toMatchObject({ autoGainTargetLufs: -12 });
  } finally {
    setItem.mockRestore();
    getItem.mockRestore();
  }
});

for (const wide of [true, false]) {
  test(`the ${wide ? "top-bar popup" : "Settings audio"} slider exposes its LUFS value and follows the Auto Gain switch`, () => {
    const previous = { autoGain: getPref("autoGain"), autoGainTargetLufs: getPref("autoGainTargetLufs") };
    try {
      applyRemotePrefs({ autoGain: true, autoGainTargetLufs: -13 });
      const render = () => renderToStaticMarkup(<PlaybackOptions wide={wide} />);
      const thumb = (html: string) => html.match(/<span[^>]*aria-label="Στόχος Auto Gain"[^>]*>/)?.[0] ?? "";
      const sliderRoot = (html: string) => html.match(/<span[^>]*data-slot="slider"[^>]*>/)?.[0] ?? "";
      const enabled = render();
      expect(enabled).toContain(">Στόχος Auto Gain</span>");
      expect(enabled).toContain(">-13 LUFS</span>");
      expect(sliderRoot(enabled)).toContain('role="group"');
      expect(sliderRoot(enabled)).toContain('aria-disabled="false"');
      // Radix attaches aria-valuenow once the thumb joins the collection at mount.
      for (const attr of ['role="slider"', 'aria-valuemin="-18"', 'aria-valuemax="-9"', 'aria-valuetext="-13 LUFS"', 'tabindex="0"']) {
        expect(thumb(enabled)).toContain(attr);
      }

      applyRemotePrefs({ autoGain: false });
      const disabled = render();
      expect(sliderRoot(disabled)).toContain('aria-disabled="true"');
      expect(thumb(disabled)).toContain("data-disabled");
      expect(thumb(disabled)).not.toContain("tabindex");
      expect(thumb(disabled)).toContain('aria-valuetext="-13 LUFS"');

      applyRemotePrefs({ autoGain: true });
      expect(thumb(render())).toContain('aria-valuetext="-13 LUFS"');
    } finally {
      applyRemotePrefs(previous);
    }
  });
}
