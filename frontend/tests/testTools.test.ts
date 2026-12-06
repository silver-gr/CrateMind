import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { DEFAULT_PREFS } from "../src/lib/prefs";
import { matchSettingsAnchor, matchSettingsSections, resolveSettingsTarget, SETTINGS_SECTIONS } from "../src/lib/settingsSections";

const source = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");

describe("«Εργαλεία δοκιμών»: the headphone output check behind a switch", () => {
  test("the switch is off by default, so nobody who never touches it sees the check", () => {
    expect(DEFAULT_PREFS.testTools).toBe(false);
  });

  test("the check is rendered only while the switch is on, under the switch, in «Σύστημα»", () => {
    const tools = source("components/TestToolsSettings.tsx");
    expect(tools).toContain('const [on, setOn] = usePref("testTools");');
    expect(tools).toContain("{on && <CueProbeSection />}");
    expect(tools).toContain('<SettingsCard id={anchorDomId("test-tools")} title="Εργαλεία δοκιμών">');
    const settings = source("pages/Settings.tsx");
    expect(settings).not.toContain("CueProbeSection");
    const system = settings.slice(settings.indexOf('case "system":'));
    expect(system).toContain("<TestToolsSettings />");
    expect(settings.match(/<TestToolsSettings \/>/g)?.length).toBe(1);
  });

  test("the switch shows only where the check can run (the macOS desktop app)", () => {
    expect(source("components/TestToolsSettings.tsx")).toContain(
      "if (!cueProbeSupported(isDesktopRuntime(), document.documentElement.dataset.nativeHost)) return null;");
  });

  test("the Settings search leads to the switch", () => {
    for (const query of ["εργαλεία δοκιμών", "developer", "ακουστικά", "mixtrack", "διαγνωστικό"]) {
      expect(matchSettingsSections(SETTINGS_SECTIONS, query).map(section => section.id)).toEqual(["system"]);
    }
    expect(matchSettingsAnchor("system", "εργαλεια δοκιμων")?.id).toBe("test-tools");
    expect(resolveSettingsTarget("test-tools")).toEqual({ section: "system", anchor: "test-tools" });
  });
});
