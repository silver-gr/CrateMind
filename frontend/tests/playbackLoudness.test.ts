import { afterEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  AUTO_GAIN_TARGET_DEFAULT, AUTO_GAIN_TARGET_MAX, AUTO_GAIN_TARGET_MIN,
  autoGainDb, fetchPlaybackLoudness, normalizeAutoGainTarget, type PlaybackLoudness,
} from "../src/lib/playbackLoudness";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

test("loudness fetch preserves the track ID and abort signal", async () => {
  const controller = new AbortController();
  globalThis.fetch = (async (url, init) => {
    expect(url).toBe("/api/tracks/17/playback-loudness");
    expect(init?.signal).toBe(controller.signal);
    return Response.json({ status: "ready", gain_db: -6, integrated_lufs: -12, true_peak_dbfs: -1, target_lufs: -18 });
  }) as typeof fetch;
  expect((await fetchPlaybackLoudness(17, controller.signal)).gain_db).toBe(-6);
});

test("aborting a busy request stops retrying an old selection", async () => {
  const controller = new AbortController();
  let calls = 0;
  globalThis.fetch = (async () => { calls++; controller.abort(); return new Response(null, { status: 503 }); }) as typeof fetch;
  await expect(fetchPlaybackLoudness(1, controller.signal)).rejects.toThrow("Aborted");
  expect(calls).toBe(1);
});

test("unsafe or malformed gain responses are rejected", async () => {
  for (const value of [null, { status: "ready", gain_db: 30 }, { status: "ready", gain_db: -25 }, { status: "ready", gain_db: "5" },
    { status: "silent", gain_db: 5 }, { status: "invalid", gain_db: 0 }]) {
    globalThis.fetch = (async () => Response.json(value)) as typeof fetch;
    await expect(fetchPlaybackLoudness(1, new AbortController().signal)).rejects.toThrow("Invalid loudness response");
  }
});

const loudTrack: PlaybackLoudness = {
  status: "ready", gain_db: -10.7, integrated_lufs: -7.3, true_peak_dbfs: -0.5, target_lufs: -18,
};

test("the Auto Gain target takes whole LUFS steps and defaults to -12", () => {
  expect(AUTO_GAIN_TARGET_DEFAULT).toBe(-12);
  for (let target = AUTO_GAIN_TARGET_MIN; target <= AUTO_GAIN_TARGET_MAX; target++) {
    expect(normalizeAutoGainTarget(target)).toBe(target);
  }
  for (const invalid of [undefined, null, "-18", -20, -8, -12.5, NaN, -Infinity, true]) {
    expect(normalizeAutoGainTarget(invalid)).toBe(-12);
  }
});

test("Auto Gain shares the server's target, headroom thresholds and gain limits", () => {
  const backend = readFileSync(new URL("../../backend/app/services/playback_loudness.py", import.meta.url), "utf8");
  const frontend = readFileSync(new URL("../src/lib/playbackLoudness.ts", import.meta.url), "utf8");
  const numberLiteral = "([+-]?\\d+(?:\\.\\d+)?)";
  const constant = (source: string, name: string) => {
    const assignment = new RegExp(
      "^(?:export )?(?:const )?" + name + "[ \t]*=[ \t]*" + numberLiteral + "[ \t]*;?[ \t]*(?:(?:#|//)[^\r\n]*)?\r?$",
      "m",
    );
    const value = source.match(assignment)?.[1];
    if (value === undefined) throw new Error("UNKNOWN: could not read Auto Gain constant " + name);
    return Number(value);
  };

  expect(AUTO_GAIN_TARGET_MIN).toBe(constant(backend, "TARGET_LUFS"));
  expect(constant(frontend, "TRUE_PEAK_CEILING_DBFS")).toBe(constant(backend, "TRUE_PEAK_CEILING"));
  expect(constant(frontend, "MAX_TRUSTED_PEAK_DBFS")).toBe(constant(backend, "MAX_TRUSTED_PEAK_DBTP"));
  expect(constant(frontend, "SILENCE_LUFS")).toBe(constant(backend, "SILENCE_LUFS"));

  const clamp = new RegExp(
    "^[ \t]+gain\\s*=\\s*max\\(\\s*" + numberLiteral + "\\s*,\\s*min\\(\\s*" + numberLiteral +
      "\\s*,\\s*gain\\s*\\)\\s*\\)[ \t]*(?:#[^\r\n]*)?\r?$",
    "gm",
  );
  const [gainLimits, extraClamp] = [...backend.matchAll(clamp)];
  if (!gainLimits || extraClamp) throw new Error("UNKNOWN: expected one Auto Gain clamp in playback_loudness.py");
  expect(constant(frontend, "MIN_GAIN_DB")).toBe(Number(gainLimits[1]));
  expect(constant(frontend, "MAX_GAIN_DB")).toBe(Number(gainLimits[2]));
});

test("Auto Gain switches to -12 and restores the server's gain at -18 on fetched measurements", async () => {
  const quietTrack: PlaybackLoudness = { ...loudTrack, integrated_lufs: -24, true_peak_dbfs: -9, gain_db: 6 };
  const tracks = [[loudTrack, -4.7], [quietTrack, 8]] as const;

  for (const [server, raised] of tracks) {
    globalThis.fetch = (async () => Response.json(server)) as typeof fetch;
    const track = await fetchPlaybackLoudness(17, new AbortController().signal);
    expect(autoGainDb(track, -18, true)).toBe(server.gain_db);
    expect(autoGainDb(track, -12, true)).toBeCloseTo(raised);
    expect(autoGainDb(track, -18, true)).toBe(server.gain_db);
  }
  expect(autoGainDb(loudTrack, -9, true)).toBeCloseTo(-1.7);
});

test("Auto Gain respects true peak headroom, the server's baseline and the boost cap", () => {
  expect(autoGainDb({ ...loudTrack, integrated_lufs: -16, gain_db: -2 }, -12, true)).toBe(-0.5);
  expect(autoGainDb({ ...loudTrack, integrated_lufs: -20, gain_db: 0 }, -12, true)).toBe(0);
  expect(autoGainDb({ ...loudTrack, integrated_lufs: -20, true_peak_dbfs: -5, gain_db: 2 }, -12, true)).toBe(4);
  expect(autoGainDb({ ...loudTrack, integrated_lufs: -27, true_peak_dbfs: -15, gain_db: 9 }, -12, true)).toBe(12);
  expect(autoGainDb({ ...loudTrack, true_peak_dbfs: 4, gain_db: -5 }, -12, true)).toBe(-5);
  expect(autoGainDb({ ...loudTrack, gain_db: -24 }, -18, true)).toBe(-24);
});

test("Auto Gain keeps the baseline when the measurement cannot bound added gain", () => {
  for (const invalid of [
    { integrated_lufs: null }, { integrated_lufs: NaN }, { integrated_lufs: -70 }, { integrated_lufs: 0.1 },
    { true_peak_dbfs: null }, { true_peak_dbfs: -Infinity }, { true_peak_dbfs: 6.1 }, { target_lufs: -14 },
    { true_peak_dbfs: -999 }, { true_peak_dbfs: -55 },
  ]) {
    expect(autoGainDb({ ...loudTrack, ...invalid }, -12, true)).toBe(-10.7);
  }
  expect(autoGainDb({ ...loudTrack, gain_db: NaN }, -12, true)).toBe(0);
});

test("Auto Gain applies no gain for missing, silent, unavailable or disabled measurements", () => {
  expect(autoGainDb(null, -12, true)).toBe(0);
  expect(autoGainDb({ ...loudTrack, status: "unavailable" }, -12, true)).toBe(0);
  expect(autoGainDb({ ...loudTrack, status: "silent" }, -12, true)).toBe(0);
  expect(autoGainDb(loudTrack, -12, false)).toBe(0);
});
