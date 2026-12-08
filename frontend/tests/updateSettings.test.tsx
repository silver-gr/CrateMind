// Settings › «Σύστημα» › «Ενημερώσεις» on Windows and on the Mac: the switch, the row and its buttons (lib/appUpdate.ts
// has the words). It replaces the Mac's old daily notice of a newer release (lib/updateCheck.ts, gone with stage 3).
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { AppUpdateSettings, MIN_CHECK_MS, updateAutoHelp } from "../src/components/UpdateSettings";
import {
  PASSWORD_LINE, UPDATE_AUTO_HELP, UPDATE_FAILURES, UPDATE_FAILURE_TEXT, UPDATE_MAC_PASSWORD_HELP, UPDATE_NEVER, UPDATE_UNAVAILABLE,
  updateRow, type UpdateState,
} from "../src/lib/appUpdate";
import { DEFAULT_PREFS } from "../src/lib/prefs";
import { SETTINGS_ANCHORS } from "../src/lib/settingsSections";

const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const state = (over: Partial<UpdateState> = {}): UpdateState => ({
  phase: "idle", version: null, percent: null, error: null, needs_password: false, checked_at: null, ...over,
});
const render = (props: { mac?: boolean; state?: UpdateState | null }) => renderToString(createElement(AppUpdateSettings, props));
// The text a reader sees: tags dropped, entities read back.
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&quot;/g, "\"").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");

describe("the updates card", () => {
  test("has the switch with its help, a neutral first row, and its own anchor in «Σύστημα»", () => {
    const html = render({ mac: false });
    expect(html).toContain("Αυτόματες ενημερώσεις");
    expect(html).toContain(UPDATE_AUTO_HELP.slice(0, 40));
    expect(html).toContain(UPDATE_NEVER);
    expect(html).toContain('id="settings-updates"');
    // No state from the shell yet: nothing to check or install.
    expect(html).not.toContain("Έλεγχος τώρα</button>");
    expect(html).not.toMatch(/Εγκατάσταση τώρα<\/button>/);
    expect(SETTINGS_ANCHORS.find(anchor => anchor.id === "updates")?.section).toBe("system");
    expect(DEFAULT_PREFS.updateCheck).toBe(true);
  });

  test("the Mac's help adds that an install needing the password waits for «Εγκατάσταση τώρα»; Windows' does not", () => {
    expect(updateAutoHelp(true)).toBe(`${UPDATE_AUTO_HELP} ${UPDATE_MAC_PASSWORD_HELP}`);
    expect(updateAutoHelp(false)).toBe(UPDATE_AUTO_HELP);
    expect(text(render({ mac: true }))).toContain(UPDATE_MAC_PASSWORD_HELP);
    expect(text(render({ mac: false }))).not.toContain(UPDATE_MAC_PASSWORD_HELP);
  });

  test("a Mac copy run from the DMG or a temporary place says where to move it, and offers no check", () => {
    const raw = render({ mac: true, state: state({ phase: "unavailable", error: "location" }) });
    expect(text(raw)).toContain(UPDATE_FAILURE_TEXT.location);
    expect(raw).not.toContain("Έλεγχος τώρα</button>");
    const plain = text(render({ mac: true, state: state({ phase: "unavailable" }) }));
    expect(plain).toContain(UPDATE_UNAVAILABLE);
    expect(plain).not.toContain(UPDATE_FAILURE_TEXT.location);
  });

  test("a ready update that needs the password says so, and still offers «Εγκατάσταση τώρα»", () => {
    const html = text(render({ mac: true, state: state({ phase: "ready", version: "1.0.1", needs_password: true, checked_at: 1 }) }));
    expect(html).toContain("Ενημέρωση v1.0.1 έτοιμη");
    expect(html).toContain(PASSWORD_LINE);
    expect(render({ mac: true, state: state({ phase: "ready", version: "1.0.1", needs_password: true, checked_at: 1 }) })).toMatch(/Εγκατάσταση τώρα<\/button>/);
    const plain = text(render({ mac: true, state: state({ phase: "ready", version: "1.0.1", checked_at: 1 }) }));
    expect(plain).toContain("Εγκαθίσταται όταν κλείσεις το CrateMind.");
    expect(plain).not.toContain(PASSWORD_LINE);
    // While it downloads, the row already says when it installs.
    expect(updateRow(state({ phase: "downloading", version: "1.0.1", percent: 40, needs_password: true }), false).help).toContain("μόνο με το «Εγκατάσταση τώρα»");
    expect(updateRow(state({ phase: "downloading", version: "1.0.1", percent: 40 }), false).help).toBe("Εγκαθίσταται όταν κλείσεις το CrateMind.");
  });

  test("every failure has its line in the row, and «Έλεγχος τώρα» shows once the shell answers", () => {
    for (const code of UPDATE_FAILURES) {
      const raw = render({ mac: true, state: state({ error: code, checked_at: 1 }) });
      expect(text(raw)).toContain(UPDATE_FAILURE_TEXT[code]);
      expect(raw).toContain("Έλεγχος τώρα</button>");
    }
  });

  test("asks the shell for everything, on both platforms, and the old daily notice is gone", () => {
    const card = source("src/components/UpdateSettings.tsx");
    expect(card).toContain("void installNow();");
    expect(card).toContain("disabled={pressed || !mayCheckNow(state, now)}");
    expect(card).toContain('srText=""');
    // The live region says the phase; the percent stays in the visible words, out of it.
    expect(card).toContain('const announce = state?.phase === "downloading" ? updateAnnouncement(state) : row.label;');
    expect(card).toContain('<span role="status" className="sr-only">{announce}</span>');
    expect(card).toContain("aria-hidden={announce === row.label || undefined}");
    expect(card).toContain("if (isDesktopRuntime()) return <AppUpdateSettings />;");
    expect(card).toContain("window.setTimeout(() => setPressed(false), MIN_CHECK_MS);");
    expect(MIN_CHECK_MS).toBeGreaterThanOrEqual(500);
    expect(source("src/pages/Settings.tsx")).toContain("<UpdateSettings />");
    expect(existsSync(new URL("../src/lib/updateCheck.ts", import.meta.url))).toBe(false);
    expect(source("src/components/layout/AppShell.tsx")).not.toContain("useUpdateCheck");
    expect(source("src/lib/api.ts")).not.toContain("/updates/latest");
  });
});
