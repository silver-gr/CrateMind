import { expect, test } from "bun:test";
import { WAVE_FRAMES } from "../src/lib/audio/masterBus";
import { DEFAULT_PREFS } from "../src/lib/prefs";
import {
  VISUALS_PREF_KEYS, parseVisualsMessage, readVisualsPref, visualsMessage, visualsPrefs,
} from "../src/lib/visualsLink";

test("each versioned message round trips through a structured clone", () => {
  const values: Parameters<typeof visualsMessage>[1][] = [
    { t: "hello", scene: "milkdrop", wave: true, drive: false, preset: "Ένα.milk" },
    { t: "hello", scene: "milkdrop", wave: false, drive: false, preset: null },
    { t: "hello", scene: "line-spiral", wave: false, drive: true, preset: null },
    { t: "hello", scene: "prismatic-burst", wave: false, drive: false, preset: null },
    { t: "bye" },
    { t: "settings" },
    { t: "folder" },
    { t: "pick", name: "Ένα.milk" },
    { t: "step", dir: 1 },
    { t: "step", dir: -1 },
    { t: "pref", key: "visualsMilkdropName", value: true },
    { t: "state", prefs: visualsPrefs(DEFAULT_PREFS), names: ["Ένα.milk"], playing: null },
    { t: "frame", at: 123, beat: { beat: -1.5, bars: false }, drive: null, wave: new Uint8Array(WAVE_FRAMES) },
    { t: "frame", at: 123, beat: null, drive: { bass: 0.1, mid: 0.2, high: 0.3, kick: 1 }, wave: null },
    { t: "track", playing: "Καλλιτέχνης – Τίτλος", started: true },
    { t: "track", playing: null, started: false },
    { t: "favourites", names: [] },
  ];
  for (const payload of values) {
    const message = visualsMessage("test-generation", payload);
    expect(parseVisualsMessage(structuredClone(message))).toEqual(message);
  }
  expect(VISUALS_PREF_KEYS.toSorted()).toEqual(Object.keys(DEFAULT_PREFS).filter(key => key.startsWith("visuals")).sort());
});

test("rejects malformed or unknown messages rather than guessing an action", () => {
  const hello = visualsMessage("g", { t: "hello", scene: "milkdrop", wave: true, drive: false, preset: "Ένα.milk" });
  const state = visualsMessage("g", { t: "state", prefs: visualsPrefs(DEFAULT_PREFS), names: [], playing: null });
  const frame = visualsMessage("g", { t: "frame", at: 123, beat: null, wave: null, drive: null });
  for (const message of [
    null, [], "hello", { ...hello, v: 2 }, { ...hello, g: "" }, { ...hello, g: "a b" }, { ...hello, t: "other" },
    { ...hello, scene: "other" }, { ...hello, drive: true }, { ...hello, scene: "line-spiral" }, { ...hello, wave: 1 },
    { ...hello, scene: "line-spiral", wave: false }, { ...hello, preset: "../x.milk" }, { ...hello, preset: "" },
    { v: 1, g: "g", t: "hello", scene: "milkdrop", wave: true, drive: false },
    { ...hello, session: "unwanted" }, { v: 1, g: "g", t: "bye", extra: true },
    { ...state, prefs: { ...visualsPrefs(DEFAULT_PREFS), autoGain: true } },
    { ...state, prefs: { ...visualsPrefs(DEFAULT_PREFS), reduceMotion: 1 } }, { ...state, prefs: {} },
    { ...state, names: ["../x.milk"] }, { ...state, playing: 1 },
    { ...frame, wave: new Uint8Array(WAVE_FRAMES - 1) }, { ...frame, wave: new Int8Array(WAVE_FRAMES) },
    { ...frame, at: Infinity }, { ...frame, at: -1 }, { ...frame, beat: { beat: NaN, bars: false } },
    { ...frame, drive: { bass: 0, mid: 0, high: 0, kick: 9 } },
    { ...frame, drive: { bass: 0, mid: 0, high: 0, kick: 0, extra: true } },
    { v: 1, g: "g", t: "pref", key: "autoGain", value: true },
    { v: 1, g: "g", t: "pref", key: "reduceMotion", value: true },
    { v: 1, g: "g", t: "pref", key: "visualsMilkdropAuto", value: {} },
    { v: 1, g: "g", t: "track", playing: null, started: true },
    { v: 1, g: "g", t: "favourites", names: [null] },
    { v: 1, g: "g", t: "pick", name: "CON.milk" },
    { v: 1, g: "g", t: "pick", name: "../x.milk" },
    { v: 1, g: "g", t: "pick", name: "x.milk", extra: true },
    { v: 1, g: "g", t: "step", dir: "1" },
    { v: 1, g: "g", t: "step", dir: 0 },
    { v: 1, g: "g", t: "step", dir: 1, how: "cut" },
    { v: 1, g: "g", t: "folder", name: "x.milk" },
  ]) expect(parseVisualsMessage(message)).toBeNull();
});

test("sanitises recognised preferences using the scene and MilkDrop readers", () => {
  expect(readVisualsPref("visualsScene", "missing")).toBe("line-spiral");
  expect(readVisualsPref("visualsMilkdropSeconds", 999)).toBe(300);
  expect(readVisualsPref("visualsMilkdropSeconds", 16.8)).toBe(17);
  expect(readVisualsPref("visualsMilkdropFps", "30")).toBe(60);
  expect(readVisualsPref("visualsMilkdropResolution", "huge")).toBe("full");
  expect(readVisualsPref("visualsMilkdropPreset", "folder/x.milk")).toBe("");
  expect(readVisualsPref("visualsMilkdropPreset", "Test + χ.milk")).toBe("Test + χ.milk");
  expect(readVisualsPref("visualsMilkdropAuto", "false")).toBe(true);
  expect(readVisualsPref("visualsTrackNameMode", "missing")).toBe("change");
});
