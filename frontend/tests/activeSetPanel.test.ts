import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

// The panel imports the player, which does not load under bun: its wiring is checked by reading the source. This proves
// the wiring is written, not that it works (the load, the stale mark, the debounce and the three body states are not run).
const panel = readFileSync(new URL("../src/components/library/ActiveSetPanel.tsx", import.meta.url), "utf8");
const column = readFileSync(new URL("../src/components/library/SetSplitColumn.tsx", import.meta.url), "utf8");
const library = readFileSync(new URL("../src/pages/Library.tsx", import.meta.url), "utf8");

test("the panel reloads its set on every change that moves its rows, analysis or tracks, and stops listening", () => {
  for (const event of ["SET_CHANGED", "TRACKS_REMOVED", '"cratemind:pair-note"', "ANALYSIS_FINISHED", "PROFILE_UPDATED", "BPM_UPDATED", "PLAY_LOGGED"]) {
    expect(panel).toContain(`window.addEventListener(${event},`);
    expect(panel).toContain(`window.removeEventListener(${event},`);
  }
  expect(panel).toContain("const RELOAD_AFTER_MS = 200;");
  expect(column).toMatch(/await api\.logSetPlay\(id, \{\}\);\s+window\.dispatchEvent\(new Event\(PLAY_LOGGED\)\);/);
});

test("the tab starts with cards, while the split owns the select, stats, menu and dialogs", () => {
  for (const part of ["<LoadingLine", "Δοκίμασε ξανά", "<SetInfoCards", "<SetKeyWheelCard", "showStatTiles={false}"]) {
    expect(panel).toContain(part);
  }
  expect(panel).not.toContain("data-active-set-title");
  for (const part of ["<SetSelect", "<SetStatsLine", "<SetActions", "<ManageSetsDialog", "<GigPrepDialog", "<DeleteSetDialog", "<RenameSetDialog"]) {
    expect(panel).not.toContain(part);
    expect(column).toContain(part);
  }
  expect(column).toContain("<SetActions onNew={onCreateSet} onManage={() => setManaging(true)} entries={entries} tooltip />");
  expect(column).toContain("const loaded = activeSetId !== null && editor.loadedSetId === activeSetId;");
  expect(column).toContain("if (activeSetId === null || !loaded) return;\n    setDeleting({ id: activeSetId, title, trackCount: editor.rows.length });");
  expect(panel).toContain('action={<Button type="button" size="sm" onClick={onCreateSet}>Νέο set</Button>}');
  // No drift timer, and the planner stays in «Χτίσιμο set».
  expect(panel).not.toContain("useSetClockDrift");
  expect(panel).not.toContain("setInterval");
  expect(panel).not.toContain("onAutoSet=");
  expect(column).not.toContain("onAutoSet=");
});

test("the Library mounts it for the «Set» tab and loads it only while the tab shows", () => {
  expect(library).toContain('{ value: "sets", label: "Set", icon: ListMusic }');
  expect(library).toContain('shown={tab === "sets" && !inspectorHidden}');
  expect(library).not.toContain("LibrarySets");
  expect(library).not.toContain("data-sets-head");
  expect(panel).not.toContain("createPortal");
});
