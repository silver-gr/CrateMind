import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import PairNoteField from "../src/components/PairNoteField";
import SetTimeline from "../src/components/SetTimeline";
import { noteBody, noteEdit } from "../src/lib/transitionNote";
import { carryRowKeys } from "../src/lib/setTimelineKeys";
import type { PairNote, SetTrackRow } from "../src/lib/types";

const noop = () => {};

describe("the pair row's note, edited in place", () => {
  test("Escape cancels; Enter or a blur saves the trimmed text; an emptied field clears it; no change saves nothing", () => {
    expect(noteEdit("old", "new text", true)).toEqual({ save: false });
    expect(noteEdit("old", "  new text ", false)).toEqual({ save: true, notes: "new text" });
    expect(noteEdit(null, "first", false)).toEqual({ save: true, notes: "first" });
    expect(noteEdit("old", "   ", false)).toEqual({ save: true, notes: null });
    expect(noteEdit("old", " old ", false)).toEqual({ save: false });
    expect(noteEdit(null, "", false)).toEqual({ save: false });
    expect(noteEdit(undefined, "  ", false)).toEqual({ save: false });
  });

  test("the save sends the text alone, so the note keeps its rating and type", () => {
    expect(noteBody(3, 4, "x")).toEqual({ from_track_id: 3, to_track_id: 4, notes: "x" });
    expect(Object.keys(noteBody(3, 4, null)).sort()).toEqual(["from_track_id", "notes", "to_track_id"]);
  });

  test("a note shows its text, lit with a pencil and a text cursor under the pointer, wrapping to three lines at most", () => {
    const html = renderToString(<PairNoteField text="Μπάσα έξω στο 16ο" editing={false} onEdit={noop} onDone={noop} pairName="1 → 2" />);
    expect(html).toContain("data-pair-note");
    expect(html).toContain("Μπάσα έξω στο 16ο");
    expect(html).toContain("cursor-text");
    expect(html).toContain("group-hover/note:line-clamp-3");
    expect(html).toContain("truncate");
    expect(html).toContain("tabler-icon-pencil");
    expect(html).toContain('aria-label="Σημείωση μετάβασης: Μπάσα έξω στο 16ο. Επεξεργασία"');
  });

  test("editing is one text field holding the note; without a note, a «σημείωση» button that shows with the row's hover", () => {
    const editing = renderToString(<PairNoteField text="abc" editing onEdit={noop} onDone={noop} pairName="1 → 2" />);
    expect(editing).toMatch(/<input[^>]*type="text"[^>]*value="abc"/);
    expect(editing).toContain('aria-label="Σημείωση μετάβασης 1 → 2"');
    const empty = renderToString(<PairNoteField text={null} editing={false} onEdit={noop} onDone={noop} pairName="1 → 2" />);
    expect(empty).toContain("data-pair-note-add");
    expect(empty).toContain(">σημείωση<");
    expect(empty).toContain("opacity-0");
    expect(empty).toContain("group-hover/connector:opacity-100");
    expect(empty).toContain("group-focus-within/connector:opacity-100");
  });

  test("the field's keys: Enter saves, Escape cancels and stops there, F2 opens; one close per field", () => {
    const source = readFileSync(new URL("../src/components/PairNoteField.tsx", import.meta.url), "utf8");
    expect(source).toContain('if (event.key === "Enter") { event.preventDefault(); close(event.currentTarget.value, false); }');
    expect(source).toContain('else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(event.currentTarget.value, true); }');
    expect(source).toContain("onBlur={event => close(event.currentTarget.value, false)}");
    expect(source).toContain('if (event.key === "F2")');
    expect(source).toContain("if (closed.current) return;");
  });
});

const row = (id: number, position: number): SetTrackRow => ({
  position, profile: null,
  track: { id, file_name: `${id}.mp3`, absolute_path: `/x/${id}.mp3`, extension: ".mp3", title: `T${id}`, play_count: 0, missing: false },
}) as SetTrackRow;

describe("the pair row in the timeline", () => {
  const rows = [row(1, 0), row(2, 1), row(3, 2)];
  const note: PairNote = { id: 9, from_track_id: 1, to_track_id: 2, rating: 4, transition_type: "blend", notes: "κράτα το filter" };
  const html = renderToString(<SetTimeline rows={rows} pairNotes={{ "1-2": note, "2-3": { id: 10, from_track_id: 2, to_track_id: 3, rating: 2 } }}
    onReorder={noop} onMove={noop} onRemove={noop} onPlay={noop} onBridge={noop} onSaveNote={noop} />);
  const [first, second] = html.split("data-set-connector").slice(1);

  test("the note's text and its read-only rating mark; no dialog, no rating control", () => {
    expect(first).toContain("κράτα το filter");
    expect(first).toContain("blend · 4/5");
    expect(second).toContain("2/5");
    expect(second).toContain("data-pair-note-add"); // no text: the hover button
    expect(html).not.toContain("Βαθμός 1–5");
    expect(html).not.toContain("Τύπος μετάβασης");
  });

  test("one line: the transition, the note filling the row, «γέφυρα» on hover, then the pills at the right end (2026-12-17)", () => {
    for (const pair of [first, second]) {
      const at = (mark: string) => pair.indexOf(mark);
      expect(at("data-pair-note")).toBeGreaterThan(-1);
      expect(at("data-pair-bridge")).toBeGreaterThan(at("data-pair-note"));
      expect(at("data-pair-pills")).toBeGreaterThan(at("data-pair-bridge"));
      // It takes no room at rest, so the note reaches the pills.
      expect(pair.slice(at("data-pair-bridge"), at("data-pair-bridge") + 200)).toMatch(/class="hidden [^"]*group-hover\/connector:flex/);
      expect(pair.slice(at("data-pair-note"), at("data-pair-note") + 420)).toContain("flex-1");
      expect(pair).toContain("max-w-[450px]");
    }
  });

  test("the page sends no dialog for a note: the pair menu opens the field after the menu has closed", () => {
    // The set column (its menus) and the hook (its edits) are shared by «Χτίσιμο set» and the Library's set column.
    const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
    const page = read("../src/pages/SetBuilder.tsx"), column = read("../src/components/SetColumn.tsx"), hook = read("../src/lib/useSetEditor.ts");
    for (const source of [page, column, hook]) {
      expect(source).not.toContain('kind: "pair"');
      expect(source).not.toContain("Βαθμός 1–5");
    }
    expect(column).toContain("note: () => { const position = rows[i].position; window.setTimeout(() => setEditingNote(position), MENU_CLOSE_MS); },");
    expect(column).toContain("clearNote: () => void saveNote(from.id, to.id, null),");
    expect(hook).toContain("api.createPairNote(noteBody(fromId, toId, notes))");
    expect(hook).toContain('window.dispatchEvent(new Event("cratemind:pair-note"));');
  });
});

describe("row keys survive the server's renumbering", () => {
  test("the same objects keep their keys in a new order; renumbered or reloaded rows keep them by index and track", () => {
    let n = 0;
    const fresh = () => `k${++n}`;
    const [a, b, c] = [row(1, 0), row(2, 1), row(3, 2)];
    const first = carryRowKeys([], [a, b, c], fresh);
    expect(first).toEqual(["k1", "k2", "k3"]);
    const keyed = (rows: SetTrackRow[], keys: string[]) => rows.map((r, i) => ({ row: r, key: keys[i] }));
    // A chevron move: the same objects, swapped.
    const moved = carryRowKeys(keyed([a, b, c], first), [b, a, c], fresh);
    expect(moved).toEqual(["k2", "k1", "k3"]);
    // The server renumbers the positions: new objects, same tracks in the same order.
    const renumbered = [{ ...b, position: 0 }, { ...a, position: 1 }, c];
    expect(carryRowKeys(keyed([b, a, c], moved), renumbered, fresh)).toEqual(["k2", "k1", "k3"]);
    // A track added at the end gets a key of its own; a repeated track never shares one.
    const d = row(2, 3);
    expect(carryRowKeys(keyed([b, a, c], moved), [...renumbered, d], fresh)).toEqual(["k2", "k1", "k3", "k4"]);
  });

  test("a chevron move slides on the app's ease-out in 200 ms; reduced motion moves at once; a drag keeps its own", () => {
    const source = readFileSync(new URL("../src/components/SetTimeline.tsx", import.meta.url), "utf8");
    expect(source).toContain("const CHEVRON_MOVE: Transition = { layout: { duration: 0.2, ease: [0.23, 1, 0.32, 1] } };");
    expect(source).toContain("reduce ? { duration: 0 } : chevronMove ? CHEVRON_MOVE : undefined");
    expect(source).toContain("useReducedMotionConfig()");
    expect(source).toContain("const pairMotion = drawn.current && dragStartOrder.current === null && !reduce;");
    expect(source).toContain("key={rowKeys[i]}");
    expect(source).not.toContain("useListMotion");
    const css = readFileSync(new URL("../src/index.css", import.meta.url), "utf8");
    expect(css).toContain(".cm-pair-in { animation: cm-pair-in 200ms var(--ease-out) both; }");
    expect(css).toContain(":root[data-reduce-motion] .cm-pair-in { animation: none; }");
  });
});
