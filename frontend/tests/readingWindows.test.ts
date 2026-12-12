import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import type { MouseEvent } from "react";
import { openGlossaryFromLink } from "../src/components/GlossaryLink";
import { onReleaseHistoryRequest, openReleaseHistory } from "../src/lib/appInfo";
import { onGlossaryRequest, openGlossary } from "../src/lib/glossary";

const src = (file: string) => readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");

test("plain and targeted opens send independent page events, and listeners can unsubscribe", () => {
  const saved = globalThis.window;
  globalThis.window = new EventTarget() as unknown as typeof window;
  try {
    const glossary: (string | undefined)[] = [];
    const releases: (string | undefined)[] = [];
    const offGlossary = onGlossaryRequest(term => glossary.push(term));
    const offReleases = onReleaseHistoryRequest(version => releases.push(version));
    openGlossary();
    openGlossary("lufs");
    openReleaseHistory();
    openReleaseHistory("1.0.0-rc.3");
    offGlossary();
    offReleases();
    openGlossary("sync");
    openReleaseHistory("0.10.0");
    expect(glossary).toEqual([undefined, "lufs"]);
    expect(releases).toEqual([undefined, "1.0.0-rc.3"]);
  } finally {
    globalThis.window = saved;
  }
});

test("glossary links intercept ordinary clicks and preserve modified clicks on the alias", () => {
  const saved = globalThis.window;
  globalThis.window = new EventTarget() as unknown as typeof window;
  try {
    const terms: (string | undefined)[] = [];
    onGlossaryRequest(term => terms.push(term));
    let beforeOpen = 0;
    const event = { button: 0, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
    openGlossaryFromLink({ ...event, metaKey: true } as MouseEvent<HTMLAnchorElement>, "lufs");
    expect(terms).toEqual([]);
    openGlossaryFromLink(event as MouseEvent<HTMLAnchorElement>, "lufs", () => beforeOpen++);
    expect(event.defaultPrevented).toBe(true);
    expect(beforeOpen).toBe(1);
    expect(terms).toEqual(["lufs"]);
  } finally {
    globalThis.window = saved;
  }
});

test("the shell mounts both windows once and registers them with the tour and open-window state", () => {
  const shell = src("components/layout/AppShell.tsx");
  expect(shell).toMatch(/<FirstStepsDialog \/>\s*<GlossaryDialog \/>\s*<ReleaseHistoryDialog \/>/);
  for (const [component, id, listener] of [
    ["GlossaryDialog", "glossary", "onGlossaryRequest"],
    ["ReleaseHistoryDialog", "release-history", "onReleaseHistoryRequest"],
  ]) {
    expect(shell.split(`<${component} />`)).toHaveLength(2);
    const dialog = src(`components/${component}.tsx`);
    expect(dialog).toContain(`noteWindowOpen("${id}", open)`);
    expect(dialog).toContain(listener);
    expect(dialog).toContain("overflow-clip");
    expect(src("components/TourCoach.tsx")).toMatch(new RegExp(`OTHER_WINDOWS[^\\n]*"${id}"`));
  }
});

test("the glossary and history aliases pass through the bookmark target and replace the address", () => {
  const app = src("app/App.tsx");
  expect(app).toContain('<Route path="/glossary" element={<GlossaryRoute />} />');
  expect(app).toContain("<Route path={CHANGELOG_PATH} element={<ReleaseHistoryRoute />} />");
  const glossary = src("pages/Glossary.tsx");
  const changelog = src("pages/Changelog.tsx");
  expect(glossary).toContain("glossaryTermFromHash(useLocation().hash)");
  expect(glossary).toContain("openGlossary(term)");
  expect(changelog).toContain('params.get("version")');
  expect(changelog).toContain("openReleaseHistory(version)");
  for (const route of [glossary, changelog]) expect(route).toContain('<Navigate to="/library" replace />');
});

test("the guide, glossary link, About window, and palette open the dialogs over the current page", () => {
  expect(src("components/FirstStepsDialog.tsx")).toContain("openGlossaryFromLink(event, id)");
  expect(src("components/GlossaryLink.tsx")).toContain("openGlossaryFromLink(event, id, onClick)");
  expect(src("components/AboutDialog.tsx")).toContain("onClick={() => openReleaseHistory()}");
  const palette = src("components/CommandPalette.tsx");
  expect(palette).toMatch(/value=\{CHANGELOG_TITLE\}[^\n]*openReleaseHistory\(\)/);
  expect(palette).toMatch(/value="Λεξικό όρων"[^\n]*openGlossary\(\)/);
});
