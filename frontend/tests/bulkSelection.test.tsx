import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import * as virtual from "@tanstack/react-virtual";
import TrackTable from "../src/components/TrackTable";
import { preferenceStorage } from "../src/lib/preferenceStorage";
import { buildBatchRequest, clickSelect, confirmText, withDryRun } from "../src/lib/selection";
import type { Track } from "../src/lib/types";

const ids = [10, 11, 12, 13, 14];

describe("clickSelect: a file list's clicks", () => {
  const plain = { shift: false, toggle: false }, cmd = { shift: false, toggle: true }, shift = { shift: true, toggle: false };

  test("a plain click opens the row and drops any selection", () => {
    const click = clickSelect(ids, new Set([10, 12]), 10, 3, plain, 10);
    expect(click.selected.size).toBe(0);
    expect(click.open).toBe(true);
    expect(click.anchor).toBe(13);
  });

  test("the first Cmd + click keeps the open row in and adds the clicked one; another takes a row out", () => {
    const first = clickSelect(ids, new Set(), null, 3, cmd, 11);
    expect([...first.selected].sort()).toEqual([11, 13]);
    expect(first.open).toBe(false);
    const off = clickSelect(ids, first.selected, first.anchor, 3, cmd, 11);
    expect([...off.selected]).toEqual([11]);
    // With nothing open it starts from the clicked row alone.
    expect([...clickSelect(ids, new Set(), null, 2, cmd, null).selected]).toEqual([12]);
    // An open track that is not in the list (another query) is not pulled in.
    expect([...clickSelect(ids, new Set(), null, 2, cmd, 99).selected]).toEqual([12]);
  });

  test("Shift takes the range from the anchor, or from the open row, in place of the selection", () => {
    expect([...clickSelect(ids, new Set([14]), 11, 3, shift, 10).selected]).toEqual([11, 12, 13]);
    expect([...clickSelect(ids, new Set(), null, 3, shift, 11).selected]).toEqual([11, 12, 13]);
    // Upwards too, and the anchor stays where it was, so the next Shift + click re-draws the range from it.
    const up = clickSelect(ids, new Set(), 13, 1, shift, null);
    expect([...up.selected]).toEqual([11, 12, 13]);
    expect(up.anchor).toBe(13);
    expect(up.open).toBe(false);
  });

  test("the anchor is a track id: a re-sort keeps it on its track, and one that left the list counts for nothing", () => {
    expect([...clickSelect([14, 13, 12, 11, 10], new Set(), 11, 1, shift, null).selected].sort()).toEqual([11, 12, 13]);
    expect([...clickSelect([20, 21, 22, 23], new Set([99]), 99, 3, shift, null).selected]).toEqual([23]);
  });
});

describe("batch requests", () => {
  test("the selected scope sends sorted track ids and no query", () => {
    const req = buildBatchRequest({
      scope: "selected", selectedIds: new Set([3, 1]), query: "ambient", mode: "add", tagIds: [7], profile: {}, dryRun: true,
    });
    expect(req.track_ids).toEqual([1, 3]);
    expect("query" in req).toBe(false);
    expect(req.add_tag_ids).toEqual([7]);
    expect(req.dry_run).toBe(true);
  });

  test("the all scope sends the query and no track ids; remove fills remove_tag_ids", () => {
    const req = buildBatchRequest({
      scope: "all", selectedIds: new Set([3]), query: "ambient", mode: "remove", tagIds: [7, 8], profile: { energy: 4 }, dryRun: false,
    });
    expect(req.query).toBe("ambient");
    expect("track_ids" in req).toBe(false);
    expect(req.remove_tag_ids).toEqual([7, 8]);
    expect("add_tag_ids" in req).toBe(false);
    expect(req.profile).toEqual({ energy: 4 });
    expect(req.dry_run).toBe(false);
  });

  test("the all scope keeps an empty query (whole library)", () => {
    const req = buildBatchRequest({ scope: "all", selectedIds: new Set(), query: "", mode: "add", tagIds: [7], profile: {}, dryRun: true });
    expect(req.query).toBe("");
  });

  test("confirmText states the server's counts", () => {
    expect(confirmText({ matched: 120, replaced: 7 }))
      .toBe("Θα αλλάξουν 120 κομμάτια. Θα αντικατασταθούν 7 τιμές μονής επιλογής.");
    expect(confirmText({ matched: 120, replaced: 0 })).toBe("Θα αλλάξουν 120 κομμάτια.");
  });

  test("withDryRun only flips dry_run", () => {
    const req = { track_ids: [1, 2], query: undefined, add_tag_ids: [7], remove_tag_ids: [8], profile: { valence: 3 }, dry_run: true };
    expect(withDryRun(req, false)).toEqual({ ...req, dry_run: false });
  });
});

describe("TrackTable selection column", () => {
  let virtualizerSpy: ReturnType<typeof spyOn> | undefined;
  let storageSpy: ReturnType<typeof spyOn> | undefined;
  afterEach(() => {
    virtualizerSpy?.mockRestore();
    storageSpy?.mockRestore();
  });

  const tracks: Track[] = [1, 2].map(id => ({
    id, file_name: `t${id}.wav`, absolute_path: `/t${id}.wav`, extension: "wav", title: `T${id}`, play_count: 0, missing: false,
  }));

  function render(selection: boolean) {
    virtualizerSpy = spyOn(virtual, "useVirtualizer").mockImplementation((options: any) => ({
      getTotalSize: () => options.count * options.estimateSize(),
      getVirtualItems: () => Array.from({ length: options.count }, (_, index) => ({
        index, size: options.estimateSize(), start: options.scrollMargin + index * options.estimateSize(),
      })),
      scrollToIndex: () => {},
    }) as any);
    storageSpy = spyOn(preferenceStorage, "getItem").mockImplementation(() => null);
    return renderToString(<TrackTable tracks={tracks} variant="full" onSelect={() => {}} onPlay={() => {}}
      {...(selection ? { selectedIds: new Set([1]), onSelectionChange: () => {} } : {})} />);
  }

  test("no tick box and no overlay cell: the selection is the row's highlight, and the play button lies on the cover", () => {
    const html = render(true);
    expect(html).not.toContain('type="checkbox"');
    expect(html).not.toContain("data-row-lead");
    // The selected row carries the tint and says so to assistive tech; the other does not.
    const rows = [...html.matchAll(/<div[^>]*role="row"[^>]*>/g)].map(m => m[0]).filter(row => row.includes("group/row"));
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain('aria-selected="true"');
    expect(rows[0]).toContain("bg-cm-cyan/[0.12]");
    expect(rows[1]).toContain('aria-selected="false"');
    expect(rows[1]).not.toContain("bg-cm-cyan");
    // One play button per row, inside the cover's box, shown on row hover or keyboard focus (always where nothing hovers).
    const covers = [...html.matchAll(/<div data-row-cover[^>]*>[\s\S]*?<\/button>/g)].map(m => m[0]);
    expect(covers).toHaveLength(2);
    for (const cover of covers) {
      expect(cover).toContain('aria-label="Ακρόαση track"');
      for (const cls of ["opacity-0", "group-hover/row:opacity-100", "focus-visible:opacity-100", "[@media(hover:none)]:opacity-100"]) expect(cover).toContain(cls);
    }
    const grids = [...html.matchAll(/grid-template-columns:([^";]+)/g)].map(match => match[1]);
    for (const grid of grids) expect(grid.startsWith("32px ") || grid.startsWith("40px ")).toBe(false);
  });

  test("the row's clicks go through clickSelect: Cmd on the Mac and Ctrl elsewhere toggle, and a Mac's Control-click is left to the menu", () => {
    const source = readFileSync(new URL("../src/components/TrackTable.tsx", import.meta.url), "utf8");
    expect(source).toContain("{ shift: event.shiftKey, toggle: mac ? event.metaKey : event.ctrlKey }, selectedId ?? null);");
    expect(source).toContain("if (mac && event.ctrlKey) return;");
    expect(source).toContain("if (next.open) onSelect(t.id);");
    // A Shift + click must not select the page's text between the two rows.
    expect(source).toContain("onMouseDown={event => { if (event.shiftKey && onSelectionChange) event.preventDefault(); }}");
  });

  test("without the selection props a click only opens the row, and the play button is still on the cover", () => {
    const html = render(false);
    expect(html).not.toContain('type="checkbox"');
    expect(html).not.toContain("aria-selected");
    expect(html).toContain('aria-label="Ακρόαση track"');
  });
});
