import { describe, expect, jest, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { shortVersion, versionParts, WORDMARK_VERSION, WORDMARK_VERSION_OVERRIDE, WORDMARK_VERSION_PARTS } from "../src/lib/appInfo";

const root = path.join(import.meta.dir, "..");

describe("the wordmark's glint", () => {
  test("is one 1.8 s animation, started every 9 s by a timer, never on a hidden page or after the bar is gone", async () => {
    const { watchWordmarkGlint } = await import("../src/components/layout/TopBar");
    const g = globalThis as Record<string, unknown>;
    const had = Object.getOwnPropertyDescriptor(g, "document"), page = { hidden: false };
    g.document = page;
    jest.useFakeTimers();
    try {
      const word = Object.assign(new EventTarget(), { dataset: {} as Record<string, string> });
      const ended = (animationName: string) => word.dispatchEvent(Object.assign(new Event("animationend"), { animationName }));
      const stop = watchWordmarkGlint(word as unknown as HTMLElement)!;
      jest.advanceTimersByTime(8999);
      expect("glint" in word.dataset).toBe(false);
      jest.advanceTimersByTime(1);
      expect("glint" in word.dataset).toBe(true);
      ended("another");
      expect("glint" in word.dataset).toBe(true);
      ended("cm-wordmark-glint");
      expect("glint" in word.dataset).toBe(false);
      page.hidden = true;
      jest.advanceTimersByTime(9000);
      expect("glint" in word.dataset).toBe(false);
      page.hidden = false;
      jest.advanceTimersByTime(9000);
      expect("glint" in word.dataset).toBe(true);
      stop();
      expect("glint" in word.dataset).toBe(false);
      jest.advanceTimersByTime(20000);
      expect("glint" in word.dataset).toBe(false);
    } finally {
      jest.useRealTimers();
      if (had) Object.defineProperty(g, "document", had); else delete g.document;
    }
    const css = readFileSync(path.join(root, "src/index.css"), "utf8");
    // Finite, so nothing animates between glints; only while the mark is set, and none under either reduced motion.
    expect(css).toMatch(/@media \(prefers-reduced-motion: no-preference\) \{\s*:root:not\(\[data-reduce-motion\]\) \[data-glint\] \.cm-wordmark \{ animation: cm-wordmark-glint 1\.8s ease-in-out; \}/);
    expect(css.match(/animation: cm-wordmark-glint/g)).toHaveLength(1);
    expect(readFileSync(path.join(root, "src/components/layout/TopBar.tsx"), "utf8"))
      .toContain("useEffect(() => (reduceMotion ? undefined : watchWordmarkGlint(word.current)), [reduceMotion]);");
  });
});

describe("the version beside the top bar's wordmark", () => {
  test("is the version cut to major.minor, with a pre-release tag kept", () => {
    expect(shortVersion("0.10.0")).toBe("v0.10");
    expect(shortVersion("1.0.0")).toBe("v1.0");
    expect(shortVersion("1.2.3")).toBe("v1.2");
    expect(shortVersion("1.0.0-rc.1")).toBe("v1.0-rc.1");
    expect(shortVersion("")).toBe("");
    expect(shortVersion("dev")).toBe("");
  });

  test("the screenshot exception is gone by the stable 1.0.0 release", () => {
    // The owner, 2026-12-07: «v1.0-rc.1» now, for the release screenshots; the release shows the real version.
    const version: string = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).version;
    const stableOneOrLater = /^\d+\.\d+\.\d+$/.test(version) && Number(version.split(".")[0]) >= 1;
    if (stableOneOrLater) expect(WORDMARK_VERSION_OVERRIDE).toBeNull();
    if (WORDMARK_VERSION_OVERRIDE !== null) expect(WORDMARK_VERSION).toBe(shortVersion(WORDMARK_VERSION_OVERRIDE));
  });

  test("splits into the version and its pre-release tag", () => {
    expect(versionParts("v1.0-rc.1")).toEqual({ base: "v1.0", tag: "RC1" });
    expect(versionParts("v2.1-beta.2")).toEqual({ base: "v2.1", tag: "BETA2" });
    expect(versionParts("v0.10")).toEqual({ base: "v0.10", tag: "" });
    expect(versionParts("")).toEqual({ base: "", tag: "" });
    expect(WORDMARK_VERSION_PARTS).toEqual(versionParts(WORDMARK_VERSION));
  });

  test("stands beside the large wordmark only, in the word's own font and spacing, one colour, no box", () => {
    const bar = readFileSync(path.join(root, "src/components/layout/TopBar.tsx"), "utf8");
    const large = bar.indexOf('data-wordmark-size="large"');
    const small = bar.indexOf('data-wordmark-size="small"');
    const label = bar.indexOf("data-wordmark-version");
    expect(large).toBeGreaterThan(-1);
    expect(label).toBeGreaterThan(large);
    expect(label).toBeLessThan(small);
    expect(bar.split("data-wordmark-version").length - 1).toBe(1);
    expect(bar.slice(label, label + 200)).toContain('className="cm-wordmark-version"');
    expect(bar.slice(label, label + 700)).toContain('effect="flip"');
    // The owner, 2026-12-07 evening: "bold like the wordmark (a little less) and one color, not bordered outlines".
    const css = readFileSync(path.join(root, "src/index.css"), "utf8");
    const rule = css.slice(css.indexOf(".cm-wordmark-version {"), css.indexOf(".cm-wordmark-version-tag {"));
    // The owner, 2026-12-20: the mono was "too wide and aery compared to the wordmark", so the word's font and tracking.
    expect(rule).toContain('font: 700 20px/1 "Geist Variable", var(--font-sans); letter-spacing: -0.02em;');
    expect(css).toMatch(/\.cm-wordmark \{[^}]*letter-spacing: -0\.02em;/);
    expect(rule).toContain("color: var(--cm-violet);");
    expect(rule).not.toMatch(/border|background|gradient/);
  });
});
