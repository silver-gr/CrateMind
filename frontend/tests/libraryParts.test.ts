import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { isLibraryDrawerPart } from "../src/lib/libraryParts";
import { SETTINGS_FALLBACK_PATH } from "../src/lib/settingsWindow";

const source = (file: string) => readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");
const library = source("pages/Library.tsx");

test("the Library is home and the legacy Dashboard route opens only the status drawer", () => {
  const app = source("app/App.tsx");
  expect(app).toContain('<Route path="/" element={<Navigate to="/library" replace />} />');
  expect(app).toContain('<Route path="/dashboard" element={<Navigate to="/library?drawer=status" replace />} />');
  expect(SETTINGS_FALLBACK_PATH).toBe("/library");
  for (const id of ["status", "continue"]) expect(isLibraryDrawerPart(id)).toBe(true);
  for (const id of [null, "", "tag", "set", "tags", "flow", "sound", "unknown"]) expect(isLibraryDrawerPart(id)).toBe(false);
});

test("a status row returns from the energy view to the mounted table and closes the drawer", () => {
  expect(library).toContain("onQuery={q => { queryFromView(q); closeStatusForTable(); }}");
  expect(library).toContain("onDuplicates={() => { showView(\"duplicates\"); closeStatusForTable(); }}");
  expect(library).toContain("const queryFromView = useCallback((q: string) => setParams(searchParams(q, false))");
  expect(library).toContain('if (!keepView) { next.delete("view"); next.delete("section"); }');
  expect(library).toMatch(/function closeStatusForTable\(\) \{\s*setDrawer\(null\);/);
});

test("a successful JSON import refreshes the applied query and selected detail under Settings", () => {
  const settings = source("pages/Settings.tsx");
  const panel = source("components/MetadataImportSettings.tsx");
  expect(settings).toMatch(/label=\{JSON_EXPORT_LABEL\}[\s\S]*?<\/SettingRow>\s*<MetadataImportSettings \/>/);
  expect(panel).toMatch(/await api\.importBackup\(payload\);[\s\S]*?window\.dispatchEvent\(new Event\(METADATA_IMPORTED\)\);\s*\} catch/);
  expect(panel).toContain("if (!capabilities.backup_import) return null;");
  expect(library).toMatch(/const onMetadataImported = \(\) => \{\s*bumpMembership\(\);\s*void load\(appliedQuery, true\);\s*const id = selectedIdRef\.current;\s*if \(id !== null\) void select\(id\);\s*\};\s*window\.addEventListener\(METADATA_IMPORTED, onMetadataImported\)/);
});
