import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { TRACK_DRAG_TYPE, acceptsTrackDrag } from "../src/lib/trackDrag";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("a drop zone takes a track's drag unless it started where the zone ignores", () => {
  const types = [TRACK_DRAG_TYPE, "text/plain"];
  expect(acceptsTrackDrag(types, null)).toBe(true);
  expect(acceptsTrackDrag(types, null, "set")).toBe(true);
  expect(acceptsTrackDrag(types, "table", "set")).toBe(true);
  expect(acceptsTrackDrag(types, "set")).toBe(true); // a deck ignores nothing
  expect(acceptsTrackDrag(types, "set", "set")).toBe(false);
  expect(acceptsTrackDrag(["text/plain", "Files"], null)).toBe(false);
  expect(acceptsTrackDrag([], "set", "set")).toBe(false);
});

test("a set row's drag names its source, and the source is cleared with the drag", () => {
  expect(read("../src/components/SetTimeline.tsx")).toContain('startTrackDrag(event, row.track, "set")');
  const drag = read("../src/lib/trackDrag.ts");
  expect(drag).toContain("draggedSource = source ?? null;");
  const end = drag.slice(drag.indexOf("export function endTrackDrag"), drag.indexOf("export function acceptsTrackDrag"));
  expect(end).toContain("draggedSource = null;");
  const drop = drag.slice(drag.indexOf("onDrop:"));
  expect(drop).toContain("draggedSource = null;");
  expect(drag).toContain("acceptsTrackDrag(Array.from(e.dataTransfer.types), draggedSource, options?.ignoreSource)");
});
