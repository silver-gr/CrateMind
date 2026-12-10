// The export toast and the two ways into the export folder (v1.0 audit, should 12).
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { exportFileName } from "../src/lib/exportDone";

const source = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");

describe("the export's file name", () => {
  test("is the last part of a Mac or a Windows path", () => {
    expect(exportFileName("/Users/x/Library/Application Support/app/exports/set-12.m3u8")).toBe("set-12.m3u8");
    expect(exportFileName("C:\\Users\\x\\AppData\\Roaming\\app\\exports\\cratemind.csv")).toBe("cratemind.csv");
    expect(exportFileName("cratemind-backup.json")).toBe("cratemind-backup.json");
    expect(exportFileName("")).toBe("");
  });
});

describe("where the export folder opens from", () => {
  test("the page sends a name or `true`, never a path", () => {
    const lib = source("lib/exportDone.ts");
    expect(lib).toContain('nativeAction("reveal_path", { export: exportFileName(path) })');
    expect(lib).toContain('nativeAction("reveal_path", { export: true })');
    expect(lib).not.toMatch(/reveal_path", \{ path/);
  });

  test("every export announces through the one toast, so each has «Εμφάνιση στον φάκελο» on desktop", () => {
    for (const file of ["pages/SetBuilder.tsx", "pages/Dashboard.tsx", "components/library/ActiveSetPanel.tsx", "pages/Settings.tsx"]) {
      const text = source(file);
      expect(text).toContain("announceExport(");
      expect(text).not.toMatch(/toast\.success\(`[^`]*(Εξαγωγή ολοκληρώθηκε|Η εξαγωγή γράφτηκε)/);
    }
    expect(source("lib/exportDone.ts")).toContain('label: "Εμφάνιση στον φάκελο"');
  });

  test("Settings offers the folder itself, on desktop only", () => {
    expect(source("pages/Settings.tsx")).toContain("{isDesktopRuntime() && <ExportFolderSettings onChanged={load} />}");
    expect(source("components/ExportFolderSettings.tsx")).toContain("onOpen={openExportFolder}");
  });
});
