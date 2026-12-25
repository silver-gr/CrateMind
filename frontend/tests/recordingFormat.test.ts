// Set recording's format (lib/recordingCore.ts): «AAC 128 kbps» is gone, AAC is written live (no conversion at stop).
import { describe, expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  backendFormat, normalizeRecordingFormat, RECORDING_FORMAT_HELP, RECORDING_FORMAT_LABELS, RECORDING_FORMAT_OPTIONS,
  savedDescription,
} from "../src/lib/recordingCore";

const SRC = fileURLToPath(new URL("../src/", import.meta.url));
const read = (path: string) => readFileSync(join(SRC, path), "utf8");

function sources(dir = SRC): string[] {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

describe("recording format", () => {
  test("a stored 128 kbps choice reads as 256 kbps, anything else as WAV", () => {
    expect(normalizeRecordingFormat("aac128")).toBe("aac256");
    expect(normalizeRecordingFormat("aac256")).toBe("aac256");
    for (const value of ["wav", undefined, null, 42, "flac"]) expect(normalizeRecordingFormat(value)).toBe("wav");
    expect(backendFormat("wav")).toBe("wav");
    expect(backendFormat("aac256")).toBe("aac");
  });

  test("two choices: WAV and «AAC 256 kbps», with the same labels everywhere", () => {
    expect(RECORDING_FORMAT_OPTIONS).toEqual([{ value: "wav", label: "WAV" }, { value: "aac256", label: "AAC 256 kbps" }]);
    for (const option of RECORDING_FORMAT_OPTIONS) expect(RECORDING_FORMAT_LABELS[option.value]).toBe(option.label);
  });

  test("the help says AAC is written live and a WAV goes on in a new file", () => {
    expect(RECORDING_FORMAT_HELP).not.toContain("πρώτα ως WAV");
    expect(RECORDING_FORMAT_HELP).not.toContain("128");
    expect(RECORDING_FORMAT_HELP).toContain("AAC 256 kbps");
    expect(RECORDING_FORMAT_HELP).toContain("4 ώρες");
  });

  test("the saved toast names every file, then what is missing, then the clipping hint", () => {
    expect(savedDescription(["a.m4a"], null, null)).toBe("a.m4a");
    expect(savedDescription(["a.wav", "b.wav"], null, null)).toBe("a.wav · b.wav");
    expect(savedDescription(["a.m4a"], "λείπουν", "ψαλίδισμα")).toBe("a.m4a · λείπουν · ψαλίδισμα");
    expect(savedDescription(["a.wav", "b.wav"], null, "ψαλίδισμα")).toBe("a.wav · b.wav · ψαλίδισμα");
  });

  test("the sources: no 128 kbps choice and no conversion call are left", () => {
    for (const path of sources()) {
      const text = readFileSync(path, "utf8");
      if (!path.endsWith("recordingCore.ts")) expect(text.includes("aac128"), path).toBe(false);
      expect(text.includes("recordingConvert") || text.includes("/recordings/convert"), path).toBe(false);
    }
    const recorder = read("lib/recorder.ts");
    expect(recorder).toContain('const format = backendFormat(getPref("recordingFormat"));');
    expect(recorder).toContain("api.recordingStart(Math.round(ctx.sampleRate), format,");
    const settings = read("pages/Settings.tsx");
    expect(settings).toContain("options={RECORDING_FORMAT_OPTIONS}");
    expect(settings).toContain("help={RECORDING_FORMAT_HELP}");
    expect(settings).not.toContain("γράφεται πρώτα ως WAV");
    expect(read("components/RecordingControls.tsx")).toContain("RECORDING_FORMAT_LABELS");
    expect(read("lib/prefs.ts")).toContain("normalizeRecordingFormat(");
  });
});
