// The Mac app's quiet daily check for a newer release (v1.0 decision): when it asks, what it remembers, what it says.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { DEFAULT_PREFS } from "../src/lib/prefs";
import {
  CHECK_EVERY_MS, checkDue, isNewer, parseRecord, updateStatusText, updateWaiting, type UpdateRecord,
} from "../src/lib/updateCheck";

const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const record = (over: Partial<UpdateRecord> = {}): UpdateRecord => ({
  at: Date.UTC(2026, 11, 3, 13, 5), version: "1.0.1", url: "https://github.com/silver-gr/CrateMind/releases/tag/v1.0.1", announced: null, ...over,
});

describe("which release is newer", () => {
  test("numbers are compared part by part, never as text", () => {
    expect(isNewer("1.0.1", "1.0.0")).toBe(true);
    expect(isNewer("0.10.0", "0.9.0")).toBe(true);
    expect(isNewer("1.0.0", "0.10.0")).toBe(true);
    expect(isNewer("1.0.0", "1.0.0")).toBe(false);
    expect(isNewer("0.9.0", "0.10.0")).toBe(false);
  });

  test("a stable release is newer than its own candidate, and an older one is not", () => {
    expect(isNewer("1.0.0", "1.0.0-rc.1")).toBe(true);
    expect(isNewer("0.10.0", "1.0.0-rc.1")).toBe(false);
  });

  test("a text that is no version is never newer", () => {
    for (const odd of ["", "v1.0.1", "1.0", "latest", "1.0.1 "]) {
      expect(isNewer(odd, "1.0.0")).toBe(false);
      expect(isNewer("1.0.1", odd)).toBe(false);
    }
  });
});

describe("when a check is due", () => {
  test("with no answer yet, a day after the last one, and after the clock went backwards", () => {
    const at = record().at;
    expect(checkDue(null, at)).toBe(true);
    expect(checkDue(record(), at + CHECK_EVERY_MS - 1)).toBe(false);
    expect(checkDue(record(), at + CHECK_EVERY_MS)).toBe(true);
    expect(checkDue(record(), at - 1)).toBe(true);
  });
});

describe("what is remembered", () => {
  test("a stored answer reads back; anything else is no answer", () => {
    expect(parseRecord(JSON.stringify(record({ announced: "1.0.1" })))).toEqual(record({ announced: "1.0.1" }));
    expect(parseRecord(JSON.stringify({ ...record(), announced: 7 }))?.announced).toBeNull();
    for (const bad of [null, "", "{", "[]", "7", JSON.stringify({ ...record(), version: "1.0.0-rc.1" }),
      JSON.stringify({ ...record(), at: "now" }), JSON.stringify({ ...record(), url: "https://example.invalid/x" })]) {
      expect(parseRecord(bad)).toBeNull();
    }
  });

  test("the status line says what the last check found, with its time", () => {
    expect(updateStatusText(null, "1.0.0")).toBe("Δεν έχει γίνει έλεγχος ακόμη.");
    expect(updateStatusText(record(), "1.0.0", "UTC")).toBe("Έχεις την 1.0.0. Τελευταίος έλεγχος: 3 Δεκεμβρίου στις 13:05.");
    expect(updateStatusText(record(), "1.0.1", "UTC")).toBe("Έχεις την τελευταία έκδοση. Τελευταίος έλεγχος: 3 Δεκεμβρίου στις 13:05.");
    expect(updateWaiting(record(), "1.0.0")).toBe(true);
    expect(updateWaiting(record(), "1.0.1")).toBe(false);
    expect(updateWaiting(null, "1.0.0")).toBe(false);
  });
});

describe("the contract", () => {
  test("the check is on by default and only the Mac app makes it", () => {
    expect(DEFAULT_PREFS.updateCheck).toBe(true);
    const lib = source("src/lib/updateCheck.ts");
    expect(lib).toContain('return APP_VERSION !== "" && isDesktopRuntime() && isMacPlatform();');
    expect(lib).toMatch(/useEffect\(\(\) => \{\s*if \(!updateCheckSupported\(\)\) return;/);
    expect(lib).toContain("if (!getPrefs().updateCheck || !checkDue(readRecord(), Date.now())) return;");
  });

  test("the answer is announced once per version and nothing is downloaded", () => {
    const lib = source("src/lib/updateCheck.ts");
    expect(lib).toContain("if (!updateWaiting(record) || record.announced === record.version) return;");
    expect(lib).toContain('nativeAction("open_external", { url: record.url })');
    expect(lib).not.toMatch(/\bfetch\(/);
  });

  test("Settings has the switch and the shell mounts the check", () => {
    expect(source("src/pages/Settings.tsx")).toContain("<UpdateSettings />");
    expect(source("src/components/layout/AppShell.tsx")).toContain("useUpdateCheck();");
    const card = source("src/components/UpdateSettings.tsx");
    expect(card).toContain('usePref("updateCheck")');
    expect(card).toContain("if (!updateCheckSupported()) return null;");
  });

  test("the privacy page names the Mac check and its switch", () => {
    const privacy = source("../docs/PRIVACY.md");
    expect(privacy).toContain("api.github.com");
    expect(privacy).toContain("«Έλεγχος για νέα έκδοση κάθε μέρα»");
    expect(privacy).not.toContain("Στο Mac δεν γίνεται έλεγχος ενημερώσεων");
  });
});
