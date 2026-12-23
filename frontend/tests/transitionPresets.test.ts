import { afterEach, describe, expect, test } from "bun:test";
import { HAND_PRESETS, HAND_RECIPES, PRESETS, applyPreset, presetFor, recipeMotion, swapBars } from "../src/lib/transitions/presets";
import { RECIPES, isRecipe, pairKey, type Preset, type TransitionParams } from "../src/lib/transitions/types";
import { readFileSync } from "node:fs";
import { isMixable } from "../src/lib/transitions/mixable";
import { api } from "../src/lib/api";

const base: TransitionParams = {
  preset: "custom", bars: 2, volume_curve: "linear", eq_curve: "bass_cut_long", filter_curve: "lpf_out",
  loop_beats: null, out_anchor_s: 120.5, in_anchor_s: 3.25, tempo_match: false,
};
const NAMED = ["fade", "rise", "blend", "wave", "melt", "slam", "dissolve", "surge", "afterglow", "none"] as const;
/** The recipes «Αυτόματο» resolves to: in the mirrored table with the older types. */
const AUTO = ["bass_swap", "cut_on_one", "echo_tail"] as const;

describe("presets", () => {
  test("presets.json holds the Appendix B table and Auto's recipes", () => {
    expect(Object.keys(PRESETS).sort()).toEqual([...NAMED, ...AUTO].sort());
    expect(PRESETS.blend).toEqual({ volume_curve: "overlap", eq_curve: "three_band", filter_curve: "none", bars: 8, loop_beats: null });
    expect(PRESETS.surge).toEqual({ volume_curve: "overlap", eq_curve: "bass_swap_start", filter_curve: "hpf_in", bars: 4, loop_beats: 4 });
    expect(PRESETS.slam.bars).toBe(1);
    expect(PRESETS.none.bars).toBe(0);
  });

  test("every named preset round-trips through presetFor(applyPreset(p, base))", () => {
    for (const p of NAMED) expect(presetFor(applyPreset(p, base))).toBe(p);
  });

  test("a recipe brings its own place, length by tempo and tempo match, and answers to its name", () => {
    expect([...Object.keys(HAND_RECIPES), ...AUTO].sort()).toEqual([...RECIPES].sort());
    for (const p of RECIPES) {
      const next = applyPreset(p, base, 138);
      expect(next).toMatchObject({ preset: p, out_anchor_s: null, in_anchor_s: null, tempo_match: p !== "echo_tail", curve_points: null });
      expect(presetFor(next)).toBe(p);
      expect(isRecipe(p)).toBe(true);
    }
    expect(applyPreset("bass_swap", base, 138).bars).toBe(48);
    expect(applyPreset("journey", base, 138).bars).toBe(32);
    expect([118, 125, 142.9, 143, 172.9, 173, 190, null, undefined, 0].map(swapBars)).toEqual([16, 48, 48, 24, 24, 16, 16, 24, 24, 24]);
    for (const p of [...NAMED, ...Object.keys(HAND_PRESETS)] as Preset[]) expect(isRecipe(p)).toBe(false);
  });

  test("a recipe's motion is known by its curves, so «Προσαρμογή» made from one still has it; no older type does", () => {
    for (const p of RECIPES) {
      expect([p, recipeMotion(applyPreset(p, base))]).toEqual([p, true]);
      expect(recipeMotion({ ...applyPreset(p, base), filter_curve: "hpf_in" })).toBe(true);
    }
    for (const p of [...NAMED, ...Object.keys(HAND_PRESETS)] as Preset[]) expect([p, recipeMotion(applyPreset(p, base))]).toEqual([p, false]);
  });

  test("every type differs in curves + loop, so the round trip is unambiguous", () => {
    const sigs = Object.entries({ ...PRESETS, ...HAND_PRESETS, ...HAND_RECIPES }).filter(([p]) => p !== "none").map(([, s]) => {
      return `${s.volume_curve}|${s.eq_curve}|${s.filter_curve}|${s.loop_beats}`;
    });
    expect(new Set(sigs).size).toBe(sigs.length);
  });

  test("the hand presets: outside Auto's table, round trip, and unlike every other preset", () => {
    expect(Object.keys(HAND_PRESETS).sort()).toEqual(["band_by_band", "echo_out", "long_blend", "lull_drop"]);
    for (const p of ["echo_out", "long_blend", "lull_drop", "band_by_band"] as const) {
      expect(p in PRESETS).toBe(false);
      expect(applyPreset(p, base)).toEqual({ ...base, ...HAND_PRESETS[p], preset: p, curve_points: null });
      expect(presetFor(applyPreset(p, base))).toBe(p);
    }
    expect(HAND_PRESETS.echo_out).toMatchObject({ volume_curve: "echo_out", bars: 16 });
    expect(HAND_PRESETS.long_blend).toMatchObject({ eq_curve: "bass_swap_staged", bars: 32 });
    // An edit away from the echo's volume curve is «Προσαρμογή»; the named presets still round-trip beside the new two.
    expect(presetFor({ ...applyPreset("echo_out", base), volume_curve: "center_cut" })).toBe("custom");
    for (const p of NAMED) expect(presetFor(applyPreset(p, base))).toBe(p);
  });

  test("applyPreset keeps the anchors and tempo match and sets the preset's bars and loop", () => {
    const next = applyPreset("surge", base);
    expect(next).toEqual({ ...base, preset: "surge", volume_curve: "overlap", eq_curve: "bass_swap_start", filter_curve: "hpf_in", bars: 4, loop_beats: 4, curve_points: null });
    expect(applyPreset("none", base)).toMatchObject({ preset: "none", bars: 0, loop_beats: null, out_anchor_s: 120.5 });
  });

  test("auto and custom keep the current parameters and only change the preset", () => {
    const blend = applyPreset("blend", base);
    expect(applyPreset("auto", blend)).toEqual({ ...blend, preset: "auto" });
    expect(applyPreset("custom", blend)).toEqual({ ...blend, preset: "custom" });
  });

  test("a changed volume curve becomes custom", () => {
    const wave = applyPreset("wave", base);
    expect(presetFor({ ...wave, volume_curve: "smooth" })).toBe("custom");
    expect(presetFor({ ...applyPreset("surge", base), loop_beats: 8 })).toBe("custom");
  });

  test("stored lines make matched names custom and choosing Auto clears the lines", () => {
    const shaped: TransitionParams = {
      ...applyPreset("blend", base), curve_points: { volume: { out: [[0, 1], [1, 0]] } },
    };
    expect(presetFor(shaped)).toBe("custom");
    expect(applyPreset("custom", shaped).curve_points).toEqual(shaped.curve_points);
    expect(applyPreset("blend", shaped).curve_points).toBeNull();
    expect(applyPreset("auto", shaped).curve_points).toBeNull();
  });

  test("a bars change keeps the preset; zero bars is always «Χωρίς μετάβαση»", () => {
    const melt = applyPreset("melt", base);
    expect(presetFor({ ...melt, bars: 16 })).toBe("melt");
    expect(presetFor({ ...melt, bars: 1 })).toBe("melt");
    expect(presetFor({ ...melt, bars: 0 })).toBe("none");
  });

  test("presetFor never answers auto", () => {
    const seen = new Set<Preset>(NAMED.map(p => presetFor(applyPreset(p, base))));
    expect(seen.has("auto")).toBe(false);
  });

  test("pairKey is the ordered pair", () => {
    expect(pairKey(4, 9)).toBe("4-9");
    expect(pairKey(9, 4)).not.toBe(pairKey(4, 9));
  });
});

describe("isMixable", () => {
  test("AIFF mixes like any other format (the audio route serves it as WAV)", () => {
    expect(isMixable({ extension: "aiff", duration: 200 }, 48000)).toBe(true);
    expect(isMixable({ extension: ".AIF", duration: 200 }, 48000)).toBe(true);
    expect(isMixable({ extension: "aiff", duration: 30 * 60 }, 48000)).toBe(false);
  });

  test("a 30-minute track at 48 kHz is over the decode budget", () => {
    expect(isMixable({ extension: "wav", duration: 30 * 60 }, 48000)).toBe(false);
  });

  test("an ordinary track mixes; an unknown duration is not refused up front", () => {
    expect(isMixable({ extension: "mp3", duration: 6 * 60 }, 48000)).toBe(true);
    expect(isMixable({ extension: "flac", duration: null }, 44100)).toBe(true);
  });
});

describe("formats on the decks", () => {
  test("no deck code refuses a format by its extension: an AIFF is loaded like any other track", () => {
    for (const file of ["components/MiniPlayer.tsx", "lib/transitions/mixable.ts", "lib/mix/mixStart.ts", "lib/mix/mixSession.ts"]) {
      const src = readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");
      expect(src).not.toMatch(/aiff?\b/i);
      expect(src).not.toContain("UNSUPPORTED");
    }
  });
});

describe("transition API client", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => { globalThis.fetch = realFetch; });

  const capture = (body: unknown) => {
    const calls: { url: string; init?: RequestInit }[] = [];
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
    }) as typeof fetch;
    return calls;
  };

  test("GET unwraps the transitions list", async () => {
    const calls = capture({ transitions: [{ from_track_id: 1, to_track_id: 2 }] });
    expect(await api.getSetTransitions(7)).toEqual([{ from_track_id: 1, to_track_id: 2 }] as never);
    expect(calls[0].url).toBe("/api/sets/7/transitions");
  });

  test("POST sends the pair with the parameters; DELETE names the ordered pair", async () => {
    const calls = capture({ removed: true });
    await api.saveSetTransition(7, { ...base, preset: "blend", from_track_id: 1, to_track_id: 2 });
    expect(calls[0].url).toBe("/api/sets/7/transitions");
    expect(calls[0].init?.method).toBe("POST");
    expect(JSON.parse(String(calls[0].init?.body))).toMatchObject({ from_track_id: 1, to_track_id: 2, preset: "blend", bars: 2 });
    expect(await api.deleteSetTransition(7, 1, 2)).toEqual({ removed: true });
    expect(calls[1].url).toBe("/api/sets/7/transitions/1/2");
    expect(calls[1].init?.method).toBe("DELETE");
  });
});
