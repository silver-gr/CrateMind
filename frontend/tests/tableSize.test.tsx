// The Library table's text size and row height (the owner, 2026-12-10: "a font size and row size setting would also
// be cool, in settings and as a popup in library tools"). The popup moved into the table head on 2026-12-12.
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { renderToString } from "react-dom/server";
import * as virtual from "@tanstack/react-virtual";
import { readFileSync } from "node:fs";
import TrackTable from "../src/components/TrackTable";
import { TableSizeButton } from "../src/components/library/TableSizeButton";
import { preferenceStorage } from "../src/lib/preferenceStorage";
import { DEFAULT_PREFS, resetPrefs, setPref } from "../src/lib/prefs";
import { FONT_SIZE_OPTIONS, ROW_SIZE_OPTIONS, fontSizeOf, rowSizeOf, tableCoverPx, tableRowHeight, tableTextVars } from "../src/lib/tableLook";
import type { Track } from "../src/lib/types";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("the sizes", () => {
  test("normal and normal are the 52 px rows, the 32 px cover and no scaled text", () => {
    expect(DEFAULT_PREFS.libraryFontSize).toBe("normal");
    expect(DEFAULT_PREFS.libraryRowSize).toBe("normal");
    expect(tableRowHeight("normal", "normal")).toBe(52);
    expect(tableCoverPx(52)).toBe(32);
    expect(tableTextVars("normal")).toBeUndefined();
  });
  test("the chosen row height, raised only where larger text needs it", () => {
    expect(tableRowHeight("compact", "normal")).toBe(44);
    expect(tableRowHeight("compact", "small")).toBe(44);
    expect(tableRowHeight("roomy", "normal")).toBe(64);
    expect(tableRowHeight("compact", "large")).toBe(49);
    expect(tableRowHeight("compact", "xlarge")).toBe(53);
    expect(tableRowHeight("normal", "xlarge")).toBe(53);
    expect(tableRowHeight("roomy", "xlarge")).toBe(64);
    expect([tableCoverPx(44), tableCoverPx(64), tableCoverPx(100)]).toEqual([24, 44, 44]);
  });
  test("the text sizes scale every step of the type scale the table uses", () => {
    const vars = tableTextVars("xlarge") as Record<string, string>;
    expect(vars["--text-sm"]).toBe("1.0938rem");
    expect(vars["--text-2xs"]).toBe("0.8594rem");
    expect(vars["--text-ui--line-height"]).toBe("1.5625rem");
    expect(Object.keys(vars).sort()).toEqual(["--text-2xs", "--text-2xs--line-height", "--text-base", "--text-sm", "--text-ui", "--text-ui--line-height", "--text-xs"]);
  });
  test("a stored value this build does not know reads as normal", () => {
    expect([fontSizeOf("huge"), fontSizeOf(undefined), rowSizeOf(3), rowSizeOf("roomy")]).toEqual(["normal", "normal", "normal", "roomy"]);
    expect(FONT_SIZE_OPTIONS.map(o => o.label)).toEqual(["Μικρά", "Κανονικά", "Μεγάλα", "Πολύ μεγάλα"]);
    expect(ROW_SIZE_OPTIONS.map(o => o.label)).toEqual(["Πυκνές", "Κανονικές", "Άνετες"]);
  });
});

describe("the table and the two places to choose", () => {
  const track: Track = { id: 31, file_name: "a.wav", absolute_path: "/a.wav", extension: "wav", title: "Α", artist: "Β", play_count: 0, missing: false };
  let spies: ReturnType<typeof spyOn>[] = [];
  afterEach(() => { spies.forEach(spy => spy.mockRestore()); spies = []; resetPrefs(); });
  function render(variant: "full" | "compact" = "full") {
    let size = 0;
    spies.push(spyOn(virtual, "useVirtualizer").mockImplementation((options: any) => {
      size = options.estimateSize();
      return {
        getTotalSize: () => options.count * size,
        getVirtualItems: () => Array.from({ length: options.count }, (_, index) => ({ index, size, start: options.scrollMargin + index * size })),
        scrollToIndex: () => {}, measure: () => {},
      } as any;
    }));
    spies.push(spyOn(preferenceStorage, "getItem").mockImplementation(() => null));
    const html = renderToString(<TrackTable tracks={[track]} variant={variant} onSelect={() => {}} sortKey="key" sortDir="asc" onSort={() => {}} />);
    return { html, size };
  }

  test("normal: the table from before, with no style on its scroller", () => {
    const { html, size } = render();
    expect(size).toBe(52);
    expect(html).not.toContain("--text-sm");
    expect(html).toContain('data-row-cover="true" class="relative size-8 shrink-0"><');
  });
  test("large text and roomy rows reach the scroller, the rows and the cover", () => {
    setPref("libraryFontSize", "large");
    setPref("libraryRowSize", "roomy");
    const { html, size } = render();
    expect(size).toBe(64);
    expect(html).toContain("--text-sm:0.98rem");
    expect(html).toContain('style="width:44px;height:44px"');
  });
  test("the compact tables keep their own size", () => {
    setPref("libraryFontSize", "xlarge");
    setPref("libraryRowSize", "roomy");
    const { html, size } = render("compact");
    expect(size).toBe(40);
    expect(html).not.toContain("--text-sm");
  });
  test("the table head's size button and Settings offer the same two choices", () => {
    const button = renderToString(<TableSizeButton />);
    expect(button).toContain('aria-label="Μέγεθος γραμμάτων και ύψος γραμμών"');
    expect(button).toContain('data-head-tool="true"');
    expect(button).toContain("opacity-0");
    expect(button).toContain("aria-expanded:opacity-100");
    const settings = read("../src/pages/Settings.tsx");
    const card = settings.indexOf('<SettingsCard title="Πίνακας των Αρχείων">');
    expect(settings.indexOf("options={FONT_SIZE_OPTIONS}", card)).toBeGreaterThan(card);
    expect(settings.indexOf("options={ROW_SIZE_OPTIONS}", card)).toBeGreaterThan(card);
    expect(settings.lastIndexOf("{!therapy && (", card)).toBeLessThan(settings.lastIndexOf("<SettingsCard", card - 1));
    const sizing = read("../src/components/library/TableSizeButton.tsx");
    expect(sizing).toContain('<PopoverContent side="bottom" align="end"');
    expect(sizing).toContain("options={FONT_SIZE_OPTIONS}");
    expect(sizing).toContain("options={ROW_SIZE_OPTIONS}");
    const library = read("../src/pages/Library.tsx");
    expect(library).toMatch(/const groupingTool = \(\s*<>\s*<TableSizeButton \/>\s*<Select /);
    expect(library).toContain("headTools={groupingTool}");
  });
});
