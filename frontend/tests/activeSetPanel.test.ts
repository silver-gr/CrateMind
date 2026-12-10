import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

// The panel imports the player, which does not load under bun: its wiring is checked by reading the source. This proves
// the wiring is written, not that it works (the load, the stale mark, the debounce and the three body states are not run).
const panel = readFileSync(new URL("../src/components/library/ActiveSetPanel.tsx", import.meta.url), "utf8");
const library = readFileSync(new URL("../src/pages/Library.tsx", import.meta.url), "utf8");

test("the panel reloads its set on every change that moves its rows, analysis or tracks, and stops listening", () => {
  for (const event of ["SET_CHANGED", "TRACKS_REMOVED", '"cratemind:pair-note"', "ANALYSIS_FINISHED", "PROFILE_UPDATED", "BPM_UPDATED"]) {
    expect(panel).toContain(`window.addEventListener(${event},`);
    expect(panel).toContain(`window.removeEventListener(${event},`);
  }
  expect(panel).toContain("const RELOAD_AFTER_MS = 200;");
});

test("it shows Set Builder's cards for the active set, with its head card, menu and dialogs", () => {
  for (const part of ["<LoadingLine", "Δοκίμασε ξανά", "<SetInfoCards", "<SetKeyWheelCard", "<SetSelect", "<SetActions", "<ManageSetsDialog",
    "<GigPrepDialog", "<DeleteSetDialog", "<RenameSetDialog"]) {
    expect(panel).toContain(part);
  }
  // No drift timer, and the planner stays in «Χτίσιμο set».
  expect(panel).not.toContain("useSetClockDrift");
  expect(panel).not.toContain("setInterval");
  expect(panel).not.toContain("onAutoSet=");
  expect(panel).toContain('<Tip text="Άνοιγμα στο Χτίσιμο set">');
});

test("the Library mounts it for the «Sets» tab and loads it only while the tab shows", () => {
  expect(library).toContain('shown={tab === "sets" && !inspectorHidden}');
  expect(library).not.toContain("LibrarySets");
});
