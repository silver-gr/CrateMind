import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

// The panel imports the player, which does not load under bun: its wiring is checked by reading the source. This proves
// the wiring is written, not that it works (the load, the stale mark, the debounce and the three body states are not run).
const panel = readFileSync(new URL("../src/components/library/ActiveSetPanel.tsx", import.meta.url), "utf8");
const column = readFileSync(new URL("../src/components/library/SetSplitColumn.tsx", import.meta.url), "utf8");
const library = readFileSync(new URL("../src/pages/Library.tsx", import.meta.url), "utf8");
const builder = readFileSync(new URL("../src/pages/SetBuilder.tsx", import.meta.url), "utf8");

test("the panel reloads its set on every change that moves its rows, analysis or tracks, and stops listening", () => {
  for (const event of ["SET_CHANGED", "TRACKS_REMOVED", '"cratemind:pair-note"', "ANALYSIS_FINISHED", "PROFILE_UPDATED", "BPM_UPDATED", "PLAY_LOGGED"]) {
    expect(panel).toContain(`window.addEventListener(${event},`);
    expect(panel).toContain(`window.removeEventListener(${event},`);
  }
  expect(panel).toContain("const RELOAD_AFTER_MS = 200;");
  expect(builder).toMatch(/await api\.logSetPlay\(setId, \{\}\);\s+window\.dispatchEvent\(new Event\(PLAY_LOGGED\)\);/);
  expect(column).not.toContain("logSetPlay");
});

test("the analysis starts with cards, while the split head owns the picker, stats, actions and set dialogs", () => {
  for (const part of ["<LoadingLine", "Δοκίμασε ξανά", "<SetInfoCards", "<SetKeyWheelCard", "showStatTiles={false}"]) {
    expect(panel).toContain(part);
  }
  expect(panel).not.toContain("data-active-set-title");
  for (const part of ["<SetPicker", "<SetStatsLine", "<SetSplitActions", "<SetRenameField", "<GigPrepDialog", "<DeleteSetDialog"]) {
    expect(panel).not.toContain(part);
    expect(column).toContain(part);
  }
  expect(column).not.toMatch(/<SetActions|ManageSetsDialog|RenameSetDialog|markPlayed|Διαχείριση sets/);
  expect(column).not.toContain("onCreateSet");
  expect(column).toMatch(/<SetPicker[\s\S]*?onCreated=\{onSetUpsert\}/);
  for (const part of ["<SetActions onNew={newSet}", "<ManageSetsDialog", "<RenameSetDialog"]) expect(builder).toContain(part);
  expect(column).toContain("const loaded = activeSetId !== null && editor.loadedSetId === activeSetId;");
  expect(column).toMatch(/async function withSavedTitle[^\n]*\n\s*if \(activeSetId === null \|\| !loaded\) return;/);
  expect(column).toContain("remove: () => void withSavedTitle(requestDelete)");
  expect(column).toContain("setDeleting({ id, title: savedTitle, trackCount: editor.rows.length });");
  expect(panel).toMatch(/<EmptyState icon=\{ListMusic\} title="Δεν υπάρχουν DJ sets">\s*Φτιάξε το πρώτο με «Νέο set»\./);
  expect(panel).not.toMatch(/onCreateSet|action=\{/);
  // No drift timer, and the planner stays in «Χτίσιμο set».
  expect(panel).not.toContain("useSetClockDrift");
  expect(panel).not.toContain("setInterval");
  expect(panel).not.toContain("onAutoSet=");
  expect(column).not.toContain("onAutoSet=");
});

test("the Library mounts and loads analysis only while its set pane drawer is open", () => {
  expect(library).toMatch(/\{ id: "analysis", body: \([\s\S]*?<ActiveSetPanel shown\b/);
  expect(library).not.toMatch(/id: "analysis", keepMounted|<TabsContent\b/);
  expect(library).toContain("if (!open && !(keepMounted && cratesMounted)) return null;");
  expect(library).not.toContain("LibrarySets");
  expect(library).not.toContain("data-sets-head");
  expect(panel).not.toContain("createPortal");
});
