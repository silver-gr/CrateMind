import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { shortVersion, WORDMARK_VERSION, WORDMARK_VERSION_OVERRIDE } from "../src/lib/appInfo";

const root = path.join(import.meta.dir, "..");

describe("the version beside the top bar's wordmark", () => {
  test("is the version cut to major.minor, with a pre-release tag kept", () => {
    expect(shortVersion("0.10.0")).toBe("v0.10");
    expect(shortVersion("1.0.0")).toBe("v1.0");
    expect(shortVersion("1.2.3")).toBe("v1.2");
    expect(shortVersion("1.0.0-rc.1")).toBe("v1.0 rc.1");
    expect(shortVersion("")).toBe("");
    expect(shortVersion("dev")).toBe("");
  });

  test("the screenshot exception is gone by the stable 1.0.0 release", () => {
    // The owner, 2026-12-07: «v1.0 rc.1» now, for the release screenshots; the release shows the real version.
    const version: string = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).version;
    const stableOneOrLater = /^\d+\.\d+\.\d+$/.test(version) && Number(version.split(".")[0]) >= 1;
    if (stableOneOrLater) expect(WORDMARK_VERSION_OVERRIDE).toBeNull();
    if (WORDMARK_VERSION_OVERRIDE !== null) expect(WORDMARK_VERSION).toBe(shortVersion(WORDMARK_VERSION_OVERRIDE));
  });

  test("stands beside the large wordmark only, on its baseline, in the mono", () => {
    const bar = readFileSync(path.join(root, "src/components/layout/TopBar.tsx"), "utf8");
    const large = bar.indexOf('data-wordmark-size="large"');
    const small = bar.indexOf('data-wordmark-size="small"');
    const label = bar.indexOf("data-wordmark-version");
    expect(large).toBeGreaterThan(-1);
    expect(label).toBeGreaterThan(large);
    expect(label).toBeLessThan(small);
    expect(bar.split("data-wordmark-version").length - 1).toBe(1);
    expect(bar.slice(label, label + 200)).toContain("font-mono");
  });
});
