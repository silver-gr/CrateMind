// The title bar of «Μία οθόνη» (src/one/bar/OneBar.tsx): what it says, where it stands on each host, and the keys it tells of.
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { act } from "react";
import * as automix from "../src/components/AutomixBarButton";
import * as top from "../src/components/layout/TopBar";
import * as meter from "../src/components/MasterMeter";
import * as recording from "../src/components/RecordingControls";
import * as update from "../src/lib/appUpdate";
import * as analysisWindow from "../src/lib/analysisWindow";
import * as capabilities from "../src/lib/capabilities";
import * as controllerUi from "../src/lib/controllerUi";
import * as desktop from "../src/lib/desktopRuntime";
import { designSwitchEntry } from "../src/lib/design";
import { setRunningJob } from "../src/lib/jobRun";
import { resetMixer } from "../src/lib/mixer";
import { normalizeOne } from "../src/lib/onePrefs";
import * as player from "../src/lib/player";
import { preferenceStorage } from "../src/lib/preferenceStorage";
import { getPref, resetPrefs, setPref } from "../src/lib/prefs";
import * as recorder from "../src/lib/recorder";
import * as settings from "../src/lib/settingsWindow";
import { shortcutSections, type ShortcutsContext } from "../src/lib/shortcuts";
import { OneBar } from "../src/one/bar/OneBar";
import * as pop from "../src/one/blocks/pop";
import * as word from "../src/one/blocks/word";
import { geometry } from "../src/one/layout";
import * as layout from "../src/one/useLayout";
import { onePage } from "./onePage";

const at = onePage();
const g = (W: number) => geometry(W, 1300, { decks: "mouse", setOpen: true, fit: false, wide: false, gap: 0, playhead: 1 / 3, hide: [] });
let chips: ReturnType<typeof top.useRunningJobChips>, waiting: string | null, newer: update.UpdateState | null;
let modes: ReturnType<typeof layout.useDecksMode>;
let menu: ReturnType<Parameters<typeof word.WordMenu>[0]["entries"]>;
let went: string[];

beforeEach(() => {
  resetPrefs(); resetMixer(); setRunningJob(null);
  chips = { analysis: null, scan: null }; waiting = null; newer = null; went = []; modes = { mode: "mouse", waits: null, apply: () => { went.push("apply"); } };
  spyOn(automix, "AutomixBarButton").mockImplementation((() => <button>Automix</button>) as never);
  spyOn(recording, "TopBarRecord").mockImplementation((() => <button>REC</button>) as never);
  spyOn(meter, "MasterMeterBar").mockImplementation((() => null) as never);
  spyOn(top, "useRunningJobChips").mockImplementation(() => chips);
  spyOn(top, "useAnalysisWaiting").mockImplementation(() => waiting);
  spyOn(update, "useAppUpdate").mockImplementation(() => newer);
  spyOn(update, "upgrade").mockImplementation(async () => { went.push("upgrade"); });
  spyOn(capabilities, "useCapabilities").mockReturnValue({ analysis: true } as never);
  spyOn(player, "useTwoDeck").mockReturnValue(true);
  spyOn(recorder, "useOutsideMaster").mockReturnValue(false);
  spyOn(layout, "useDecksMode").mockImplementation(() => modes);
  spyOn(settings, "openSettings").mockImplementation((section => { went.push(`settings ${section}`); }) as never);
  spyOn(analysisWindow, "openAnalysis").mockImplementation((() => { went.push("analysis"); }) as never);
  spyOn(word, "WordMenu").mockImplementation((({ entries, children }: Parameters<typeof word.WordMenu>[0]) => { menu = entries(); return children; }) as never);
});
afterEach(() => { mock.restore(); pop.closePop(); resetPrefs(); resetMixer(); setRunningJob(null); });
const show = (W = 2300) => at.render(<layout.OneLayoutContext value={g(W)}><OneBar /></layout.OneLayoutContext>);
const press = async (text: string) => at.press(at.all("button").find(button => button.textContent.includes(text))!);

test("it says the running job, else what waits for one, and an update beside either; each opens its own place", async () => {
  waiting = "Περιμένουν ανάλυση: 29 νέα κομμάτια.";
  await show();
  expect(at.text()).toContain("Περιμένουν ανάλυση: 29 νέα κομμάτια");
  await press("Περιμένουν");
  // A job a window has just started is known before the next question.
  await act(async () => setRunningJob({ id: 1, kind: "analyze", status: "running" } as never));
  expect(at.text()).not.toContain("Περιμένουν");
  chips = { analysis: { percent: 41, waiting: false }, scan: null };
  newer = { phase: "found", version: "1.4.0", percent: null } as never;
  await show();
  expect(at.text()).toContain("Ανάλυση 41%");
  await press("Ανάλυση 41%");
  chips = { analysis: null, scan: { files: 1204, percent: null, waiting: false } };
  await show();
  expect(at.text()).toContain("Σάρωση 1.204");
  await press("Σάρωση");
  const text = update.updateChipText(newer)!.full;
  expect(at.text()).toContain(text);
  await press(text);
  expect(went).toEqual(["analysis", "settings analysis", "settings scan", "upgrade"]);
  expect(at.all('[role="status"]')).toHaveLength(1);
});

test("everything at the right counts from the window's edge, 150 px off on Windows; the app's name clears the Mac's lights", async () => {
  const rights = () => at.all("[data-one-bar] > *").flatMap(box => (box.style.right === undefined ? [] : [Number(box.style.right.replace("px", ""))]));
  await show();
  const web = rights();
  expect(web.at(-1)).toBe(0);
  await at.unmount();
  at.document.documentElement.dataset.nativeTitlebar = "custom";
  await show();
  expect(rights()).toEqual(web.map(right => right + 150));
  await at.unmount();
  at.document.documentElement.dataset.nativeTitlebar = "overlay";
  await show(1440);
  expect(at.all("button").find(button => button.textContent === "CrateMind")!.style.left).toBe("86px");
  expect(rights().every(Number.isInteger)).toBe(true);
  expect(at.all("[data-one-clock]")).toHaveLength(0);
  await at.unmount();
  at.document.documentElement.dataset.nativeTitlebar = "fullscreen";
  await show();
  expect(at.all("[data-one-clock]")).toHaveLength(1);
});

test("the controller's word, and in its place the one that changes the decks' size at once", async () => {
  spyOn(desktop, "isDesktopRuntime").mockReturnValue(true);
  await show();
  await press("Χωρίς controller");
  modes = { ...modes, waits: "mouse" };
  await show();
  expect(at.text()).not.toContain("Χωρίς controller");
  await press("Δείξε τα χειριστήρια");
  modes = { ...modes, waits: "hands" };
  await show();
  await press("Κρύψε τα χειριστήρια");
  expect(went).toEqual(["settings controller", "apply", "apply"]);
});

test("with a controller its name opens a menu: whether the decks keep their buttons on the screen, and its settings", async () => {
  spyOn(desktop, "isDesktopRuntime").mockReturnValue(true);
  // The app writes no preference before its own are read, and here there are none to read.
  spyOn(preferenceStorage, "isLoaded").mockReturnValue(true);
  spyOn(controllerUi, "controllerStatusName").mockReturnValue({ short: "Mixtrack", rest: " Platinum FX" });
  await show();
  expect(at.text()).toContain("Mixtrack Platinum FX");
  const entry = (label: string) => menu.find(one => "label" in one && one.label === label) as { checked?: boolean; onSelect(): void };
  const checked = () => ["Μόνο ενδείξεις", "Όλα τα κουμπιά"].map(label => entry(label).checked);
  expect(checked()).toEqual([true, false]);
  await act(async () => entry("Όλα τα κουμπιά").onSelect());
  expect(checked()).toEqual([false, true]);
  expect(normalizeOne(getPref("one")).controls).toBe("always");
  entry("Ρυθμίσεις controller").onSelect();
  expect(went).toEqual(["settings controller"]);
});

test("Master opens the loudness as a pop-up, so the keys go on; the app's menu begins with the way back", async () => {
  const opened = spyOn(pop, "openPop");
  setPref("design", "one"); setPref("profileChosen", true);
  await show();
  await press("Master");
  expect(opened.mock.calls[0][0]).toMatchObject({ id: "master", label: "Ένταση ακρόασης", w: 780 });
  const labels = menu.flatMap(entry => ("label" in entry ? [entry.label] : []));
  expect([labels[0], menu[0]]).toEqual(["Μία οθόνη", expect.objectContaining({ type: "check", checked: true })]);
  expect(labels.slice(1, -1)).toEqual(["Οπτικά σε όλο το παράθυρο", "Ρυθμίσεις", "Συντομεύσεις πληκτρολογίου", expect.stringMatching(/^Τι νέο/), "Πρώτα βήματα", "Automix και μεταβάσεις", "Λεξικό όρων", "Ιστορικό εκδόσεων", "Σχετικά με το CrateMind"]);
  expect(labels.at(-1)).toStartWith("CrateMind ");
  expect(designSwitchEntry({ shown: false, design: "one", toggle() {} }, true)).toBe(false);
});

test("while it stands the shortcuts window tells its keys; quick preparation keeps its own, and so does today's design afterwards", async () => {
  const here: ShortcutsContext = { pathname: "/library", search: "", profile: "dj", mac: true, option: "Option", hasDeckTrack: true, shownSplit: null, panels: { left: null, right: null, split: null } };
  const title = (context = here) => shortcutSections(context)[0].title;
  const before = title();
  await show();
  expect([title(), title({ ...here, pathname: "/prep" })]).toEqual(["Εδώ: Μία οθόνη", "Εδώ: Γρήγορη προετοιμασία"]);
  const rows = shortcutSections(here).flatMap(section => section.groups.flatMap(group => group.rows));
  // A rating key without ⌥ is the deck's while one holds a track, so every row that rates shows ⌥; M rates nothing here.
  expect(rows.filter(row => row.keys.includes("Option")).length).toBe(11);
  expect(rows.some(row => row.keys.includes("M"))).toBe(false);
  await at.unmount();
  expect(title()).toBe(before);
});
