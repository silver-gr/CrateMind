import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import SetTimeline from "../src/components/SetTimeline";
import type { SetTrackRow } from "../src/lib/types";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const noop = () => {};
const rows: SetTrackRow[] = [0, 1].map(position => ({
  position, note: null, profile: null,
  track: { id: 20 + position, file_name: `t${position}.mp3`, absolute_path: `/f/t${position}.mp3`, extension: ".mp3", title: `T${position}`, bpm: 140, key_text: "8A", duration: 300, play_count: 0, missing: false },
}));
const render = (extra: Record<string, unknown>, profile: "dj" | "therapy" = "dj") => renderToString(
  <SetTimeline rows={rows} pairNotes={{}} profile={profile} onReorder={noop} onMove={noop} onRemove={noop} onPlay={noop} {...extra} />);
const columnTag = (html: string, name: string) => html.match(new RegExp(`<div class="[^"]*"[^>]*data-set-column="${name}"`, "g")) ?? [];

describe("SetTimeline's shared options", () => {
  test("«γέφυρα» shows only with `onBridge`", () => {
    expect(render({ onBridge: noop })).toContain("data-pair-bridge");
    expect(render({})).not.toContain("data-pair-bridge");
  });
  test("`fit=\"container\"` follows the set column's width, never the window's, on the five fitted columns", () => {
    for (const profile of ["dj", "therapy"] as const) {
      const html = render({ fit: "container" }, profile);
      const tags = ["energy", "darkness", "melody", "tempo-duration", "key"].flatMap(name => columnTag(html, name));
      expect(tags.length).toBeGreaterThan(0);
      for (const tag of tags) {
        expect(tag).toMatch(/@min-\[(40|48|60)rem\]\/set-rows:(flex|block)/);
        expect(tag).not.toMatch(/ (sm|md|lg):(flex|block)/);
      }
    }
    const viewport = render({});
    for (const tag of columnTag(viewport, "energy")) expect(tag).toContain("md:flex");
    expect(viewport).not.toContain("/set-rows:");
  });
  test("an empty set shows the given hint, today's text by default", () => {
    const empty = (extra: Record<string, unknown>) => renderToString(
      <SetTimeline rows={[]} pairNotes={{}} onReorder={noop} onMove={noop} onRemove={noop} onPlay={noop} {...extra} />);
    expect(empty({})).toContain("Πρόσθεσε κομμάτια από τα «Αρχεία»");
    expect(empty({ emptyHint: "Σύρε εδώ κομμάτια" })).toContain("Σύρε εδώ κομμάτια");
  });
});

describe("the shared set column (read from source: SetColumn renders the transition editor, which does not load under bun)", () => {
  const column = read("../src/components/SetColumn.tsx");
  const page = read("../src/pages/SetBuilder.tsx");
  const hook = read("../src/lib/useSetEditor.ts");
  test("SetColumn hands SetTimeline every prop Set Builder passed", () => {
    const timeline = column.slice(column.indexOf("<SetTimeline"), column.indexOf("/>", column.indexOf("<SetTimeline")));
    for (const prop of ["key={editor.setId}", "rows={editor.loadedSetId === editor.setId ? editor.rows : []}", "disabled={savingOrder}",
      "playingTrackId={playingTrackId}", "clockPlan={clockPlan}", "clockDrift={clockDrift}", "selectedTrackId={selectedTrackId}",
      "onSelect={onSelect}", "pairNotes={pairNotes}", "onReorder={commitOrder}", "onMove={reorder}", "onRemove={remove}",
      "onPlay={onPlay}", "onBridge={onBridge}", "onSaveNote=", "editingNote={editingNote}", "onEditingNote={setEditingNote}",
      'warnings={libraryProfile === "dj" ? warningsByPair : undefined}', "transitions={transitions}", "mixable={mixable}",
      "onEditTransition={editTransition}", "onPreviewTransition={previewTransition}", "elsewhere={elsewhere}", "onUseCarried=",
      "onRateEnergy=", "rowAction={rowAction}", "fit={fit}", "emptyHint={emptyHint}"]) expect(timeline).toContain(prop);
    expect(column).toContain("aria-busy={editor.savingOrder}");
    expect(column).toContain("note: () => { const position = rows[i].position; window.setTimeout(() => setEditingNote(position), MENU_CLOSE_MS); },");
    expect(column).toContain("clearNote: () => void saveNote(from.id, to.id, null),");
    expect(column).toContain("bridge: onBridge && (() => onBridge(i)),");
  });
  test("Set Builder renders it once, with its own bridge, browse list, scroller and row action, and no outside-write listener", () => {
    expect(page.match(/<SetColumn /g)?.length).toBe(1);
    const use = page.slice(page.indexOf("<SetColumn "), page.indexOf(")} />", page.indexOf("<SetColumn ")));
    for (const prop of ["onBridge={bridgeBetween}", "browseBind={setBrowse.bind}", "scrollRef={timelineRef}", "rowAction="]) expect(use).toContain(prop);
    expect(use).not.toContain("fit=");
    expect(use).not.toContain("emptyHint=");
    expect(page).toContain("const editor = useSetEditor(setId);");
    expect(page).toContain("function newSet() { editor.closeEditor();");
  });
  test("the hook: a drag dropped under an outside reload re-syncs; outside writes only when asked, keyed per set", () => {
    expect(hook).toContain("{ setRows(current => [...current]); return; }");
    const outside = hook.slice(hook.indexOf("if (!followOutsideWrites || setId === null) return;"), hook.indexOf("}, [followOutsideWrites, setId, loadSet]);"));
    expect(outside.length).toBeGreaterThan(100);
    const onSetChanged = outside.slice(outside.indexOf("const onSetChanged"), outside.indexOf("const onBpm"));
    expect(onSetChanged).not.toContain("orderPending");
    expect(outside).toContain("if (orderPending.current) { arm(); return; }");
    expect(outside).toContain('toast.error("Δεν ήταν δυνατή η ανανέωση του set", { id: "set-split-reload" })');
  });
});
