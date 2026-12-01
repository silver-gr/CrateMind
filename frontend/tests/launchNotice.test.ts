// The library opened without today's launch backup (v1.0 audit, should 28): the page says why.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { LAUNCH_BACKUP_TITLE, launchBackupWarning } from "../src/lib/launchNotice";

const source = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");

describe("launch backup warning", () => {
  test("only a Greek reason from /api/health is shown, under one title", () => {
    expect(launchBackupWarning({ status: "ok", launch_backup_warning: "Ο δίσκος δεν έχει αρκετό ελεύθερο χώρο." }))
      .toBe("Ο δίσκος δεν έχει αρκετό ελεύθερο χώρο.");
    for (const value of [{ status: "ok", launch_backup_warning: null }, { status: "ok" }, { launch_backup_warning: " " }, null, "x"]) {
      expect(launchBackupWarning(value)).toBeNull();
    }
    expect(LAUNCH_BACKUP_TITLE).toBe("Το σημερινό αντίγραφο ασφαλείας δεν έγινε");
    expect(source("components/layout/AppShell.tsx")).toContain("useLaunchBackupWarning();");
  });
});
