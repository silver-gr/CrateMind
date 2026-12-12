import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { MUSIC_FADE_MS, MUSIC_HOLD_MS, musicStages } from "../src/lib/backgroundMusic";
import { DEFAULT_PREFS, setPref } from "../src/lib/prefs";
import { BACKGROUND_OPTIONS, VIVID_BACKGROUNDS } from "../src/components/backgrounds/backgrounds";
import BackgroundPicker, { projectmLine } from "../src/components/backgrounds/BackgroundPicker";

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
const picker = (props = {}) => renderToStaticMarkup(<MemoryRouter><BackgroundPicker {...props} /></MemoryRouter>);
const shell = read("../src/components/layout/SoftAuroraBackground.tsx");
const css = read("../src/components/backgrounds/Backgrounds.css");

describe("the ProjectM background", () => {
  beforeEach(() => { setPref("background", "quiet"); setPref("backgroundOnlyPlaying", false); });
  afterEach(() => {
    setPref("background", DEFAULT_PREFS.background);
    setPref("backgroundOnlyPlaying", DEFAULT_PREFS.backgroundOnlyPlaying);
  });

  test("is a choice like the others, strong in colour, and its engine loads only when it is chosen", () => {
    expect(BACKGROUND_OPTIONS.some(option => option.value === "projectm" && option.label === "ProjectM")).toBe(true);
    expect(VIVID_BACKGROUNDS).toContain("projectm");
    expect(shell).toContain('const ProjectM = lazy(() => import("../backgrounds/ProjectM"));');
    expect(shell).toContain('case "projectm": return <ProjectM />;');
    for (const rule of ['.cm-background[data-background="projectm"] .cm-background-static {', '[data-theme="light"] .cm-background[data-background="projectm"] .cm-background-renderer {']) expect(css).toContain(rule);
  });

  test("runs on the other backgrounds' budget: 30 frames a second, one drawn pixel per CSS pixel", () => {
    const scene = read("../src/components/visuals/MilkDropScene.tsx");
    expect(scene).toContain("background ? 1 : window.devicePixelRatio || 1");
    expect(scene).toContain('fps: background ? 30 : fpsOf(getPref("visualsMilkdropFps"))');
    expect(read("../src/components/backgrounds/ProjectM.tsx")).toContain("<MilkDropScene background ");
    expect(read("../src/components/visuals/VisualsMode.tsx")).not.toContain("<MilkDrop background");
  });

  test("the background uses the saved order and the guarded favourites read", () => {
    const background = read("../src/components/backgrounds/ProjectM.tsx");
    expect(background).toContain('order: getPref("visualsMilkdropOrder")');
    expect(background).toContain("readMilkdropFavourites(() => api.milkdrop().then(overview => overview.favourites))");
  });

  test("both scenes listen for picks and folder changes, and the background still ignores cuts", () => {
    const scene = read("../src/components/visuals/MilkDropScene.tsx");
    expect(scene).toContain('if (!background || how !== "cut") controller.step(dir, how);');
    expect(scene).toContain("const offPick = onMilkdropPick(name => controller.pick(name));");
    expect(scene).toContain("const offFolder = onMilkdropFolder(() => controller.reread());");
    expect(scene).toContain("offPick();");
    expect(scene).toContain("offFolder();");
  });

  test("«Μόνο όταν παίζει μουσική»: it stays through a gap between tracks, fades, then goes; off, it always shows", () => {
    expect(DEFAULT_PREFS.backgroundOnlyPlaying).toBe(false);
    expect(musicStages(false, false)).toEqual([[0, "on"]]);
    expect(musicStages(true, true)).toEqual([[0, "on"]]);
    expect(musicStages(true, false)).toEqual([[MUSIC_HOLD_MS, "leaving"], [MUSIC_HOLD_MS + MUSIC_FADE_MS, "off"]]);
    expect(css).toContain(`.cm-background-renderer[data-leaving] { opacity: 0; transition-duration: ${MUSIC_FADE_MS}ms; }`);
  });

  test("the popup shows the switch for ProjectM alone, and Settings' compact picker stays one row", () => {
    expect(picker()).not.toContain("data-projectm-options");
    setPref("background", "projectm");
    const html = picker();
    expect(html).toContain("Μόνο όταν παίζει μουσική");
    expect(html).toContain('href="/settings?section=milkdrop"');
    expect(picker({ compact: true, hideLabel: true })).not.toContain("data-projectm-options");
  });

  test("its line says when there is nothing to play", () => {
    expect(projectmLine("ready")).toBe("Τα presets δεν έχουν ελεγχθεί για αναλαμπές.");
    expect(projectmLine("empty")).toBe("Δεν υπάρχουν presets ακόμη.");
    expect(projectmLine("failed")).toBe("Το ProjectM δεν λειτουργεί εδώ.");
  });
});
