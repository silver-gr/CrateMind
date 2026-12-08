// Settings › «Σύστημα» › «Ενημερώσεις» on Windows: the switch, the row and its buttons (lib/appUpdate.ts has the words).
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { AppUpdateSettings } from "../src/components/UpdateSettings";
import { UPDATE_AUTO_HELP, UPDATE_NEVER } from "../src/lib/appUpdate";
import { SETTINGS_ANCHORS } from "../src/lib/settingsSections";

const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

describe("the Windows updates card", () => {
  test("has the switch with its help, a neutral first row, and its own anchor in «Σύστημα»", () => {
    const html = renderToString(createElement(AppUpdateSettings));
    expect(html).toContain("Αυτόματες ενημερώσεις");
    expect(html).toContain(UPDATE_AUTO_HELP.slice(0, 40));
    expect(html).toContain(UPDATE_NEVER);
    expect(html).toContain('id="settings-updates"');
    // No state from the shell yet: nothing to check or install.
    expect(html).not.toContain("Έλεγχος τώρα</button>");
    expect(html).not.toMatch(/Εγκατάσταση τώρα<\/button>/);
    expect(SETTINGS_ANCHORS.find(anchor => anchor.id === "updates")?.section).toBe("system");
  });
  test("asks the shell for everything, and the Mac keeps its own card until its updater lands", () => {
    const card = source("src/components/UpdateSettings.tsx");
    expect(card).toContain("void installNow();");
    expect(card).toContain("disabled={pressed || !mayCheckNow(state, now)}");
    expect(card).toContain('srText=""');
    // The live region says the phase; the percent stays in the visible words, out of it.
    expect(card).toContain('const announce = state?.phase === "downloading" ? updateAnnouncement(state) : row.label;');
    expect(card).toContain('<span role="status" className="sr-only">{announce}</span>');
    expect(card).toContain("aria-hidden={announce === row.label || undefined}");
    expect(card).toContain("if (isDesktopRuntime() && !isMacPlatform()) return <AppUpdateSettings />;");
  });
});
