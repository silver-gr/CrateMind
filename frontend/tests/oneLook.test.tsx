// The see-through look of «Μία οθόνη» (src/one/look/): its numbers, what it starts from, and what it puts on the page and takes away.
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { act, type ComponentType } from "react";
import { readFileSync } from "node:fs";
import * as backdrop from "../src/components/layout/SoftAuroraBackground";
import * as stage from "../src/lib/backgroundMusic";
import { PlayerProvider } from "../src/lib/player";
import * as mixer from "../src/lib/mixer";
import { setOne } from "../src/lib/onePrefs";
import { getPref, resetPrefs, setPref } from "../src/lib/prefs";
import * as see from "../src/lib/seeThrough";
import { setTheme } from "../src/lib/theme";
import * as visuals from "../src/lib/visuals";
import * as pop from "../src/one/blocks/pop";
import { geometry } from "../src/one/layout";
import { edgePath } from "../src/one/look/DeckEdges";
import { DIMS, firstLook, isQuietScene, lookVars, moodOf, readLook, SCENES, through, WHITE_FROM, type OneLook } from "../src/one/look/levels";
import { LookWord } from "../src/one/look/LookPop";
import { Scene } from "../src/one/look/Scene";
import { setLook, tellListUsed, useListUsed, useLook, useOneLook } from "../src/one/look/useLook";
import { OneLayoutContext, useDecksMode } from "../src/one/useLayout";
import { onePage } from "./onePage";

const at = onePage();
let undo: (() => void)[] = [];
beforeEach(() => { resetPrefs(); setTheme("dark"); });
afterEach(() => { undo.splice(0).forEach(run => run()); resetPrefs(); setTheme("dark"); tellListUsed(0); });

test("one value moves every surface: as tuned by hand at 50, nothing through at 0, and the dark under what is read follows it", () => {
  expect(through(50)).toEqual({ title: 65, head: 55, deck: 40, list: 15, card: 40, lane: 15 });
  expect(through(0)).toEqual({ title: 0, head: 0, deck: 0, list: 0, card: 0, lane: 0 });
  expect(through(100)).toEqual({ title: 100, head: 96, deck: 78, list: 48, card: 62, lane: 42 });
  expect(lookVars({ lv: 50 })).toMatchObject({ "--one-fill-list": "0.85", "--one-fill-title": "0.35", "--one-dim-list": "0.55", "--one-dim-deck": "0.48", "--one-dim-head": "0.48", "--one-dim-title": "0.3" } as object);
  let last = Infinity;
  for (let lv = 0; lv <= 100; lv += 5) {
    const vars = lookVars({ lv }) as Record<string, string>, dark = Number(vars["--one-dim-list"]);
    for (const value of Object.values(vars)) expect(Number(value)).toBeWithin(0, 1.0001);
    expect(dark).toBeLessThanOrEqual(last);
    last = dark;
  }
  for (const corners of Object.values(DIMS)) expect([corners[0][0], corners.at(-1)![0]]).toEqual([0, 100]);
});

test("a white window behind the Mac's material leaves every quiet word readable, up to where «Φόντο» warns", () => {
  const css = readFileSync(new URL("../src/one/look/look.css", import.meta.url), "utf8"), inks = [...css.matchAll(/--cm-muted: oklch\((\.\d+)/g)].map(hit => Number(hit[1]));
  expect(inks).toHaveLength(2);
  // Without colour the L of oklch is the cube root of the light, so grey is enough here. 160 of 255: measured on FullScreenUI, dark.
  const shown = (light: number) => (light <= .0031308 ? 12.92 * light : 1.055 * light ** (1 / 2.4) - .055), light = (value: number) => (value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
  const ground = shown(.17 ** 3), dark = shown(.16 ** 3), white = 160 / 255;
  for (let lv = 0; lv <= WHITE_FROM; lv++) {
    const vars = lookVars({ lv }) as Record<string, string>;
    for (const [zone, ink] of [["title", inks[1]], ["head", inks[1]], ["deck", inks[0]], ["list", inks[0]]] as const) {
      const fill = Number(vars[`--one-fill-${zone}`]), dim = Number(vars[`--one-dim-${zone}`]), under = (white * (1 - fill) + ground * fill) * (1 - dim) + dark * dim;
      expect((ink ** 3 + .05) / (light(under) + .05), `${zone} at ${lv}`).toBeGreaterThan(4.45);
    }
  }
});

test("until he chooses, it is what he has in today's design; rubbish falls back one by one", () => {
  expect(firstLook("threads", 15)).toEqual({ id: "glass", scene: "threads", lv: 50, mark: true, edge: true, music: true, move: "always" });
  expect(firstLook("threads", 30).lv).toBe(73);
  // A strong background would lie under the text, and a page at 90 % would leave nothing to read it on.
  expect(firstLook("heatwave", 90)).toMatchObject({ scene: "scanner", lv: 80 });
  expect(firstLook("quiet", 0).lv).toBe(20);
  const first = firstLook("quiet", 15);
  for (const junk of [null, undefined, 7, "glass", [], {}]) expect(readLook(junk, first)).toEqual(first);
  expect(readLook({ id: "mirror", scene: "threads", lv: 140, mark: "yes", edge: false, move: "never" }, first)).toEqual({ id: "glass", scene: "threads", lv: 100, mark: true, edge: false, music: true, move: "never" });
});

test("a first choice keeps the whole look, so that today's design changes nothing here from then on", async () => {
  let look: OneLook | null = null;
  function Read() { look = useOneLook(); return null; }
  setPref("background", "threads");
  await at.render(<Read />);
  await act(async () => setLook(look!, { lv: 40 }));
  await act(async () => { setPref("background", "quiet"); setPref("seeThrough", { ...getPref("seeThrough"), solid: 80 }); });
  expect(look!).toEqual({ id: "glass", scene: "threads", lv: 40, mark: true, edge: true, music: true, move: "always" });
  expect(getPref("background")).toBe("quiet");
});

test("glass stands on dark only, says so on <html> while it is there, and has the desktop when the Mac gives it", async () => {
  let seen: ReturnType<typeof useLook> | null = null, W = 2300, material = false;
  const on = spyOn(see, "useSeeThroughOn").mockImplementation(() => material);
  undo.push(() => on.mockRestore());
  const Read = () => { seen = useLook(W); return null; }, mark = () => at.document.documentElement.dataset.oneGlass;
  await at.render(<Read />);
  expect([seen!.glass, seen!.desktop, seen!.gap, mark()]).toEqual([true, false, 8, ""]);
  material = true;
  await act(async () => setLook(seen!.look, { mark: false }));
  expect([seen!.desktop, mark()]).toEqual([true, "desktop"]);
  await act(async () => setTheme("light"));
  expect([seen!.glass, seen!.gap, Object.keys(seen!.vars), mark()]).toEqual([false, 0, [], undefined]);
  await act(async () => setTheme("dark"));
  await act(async () => setLook(seen!.look, { id: "solid" }));
  expect([seen!.glass, mark()]).toEqual([false, undefined]);
  W = 1440;
  await act(async () => setLook(seen!.look, { id: "glass" }));
  expect([seen!.gap, (seen!.vars as Record<string, string>)["--one-r"]]).toEqual([4, "10px"]);
  await at.unmount();
  expect(mark()).toBeUndefined();
});

test("with the gaps every pane is whole, between 1280 and 2600 px, and the panes keep their distance", () => {
  for (let W = 1280; W <= 2600; W += 1) for (const decks of ["slim", "mouse", "hands"] as const) {
    const gap = W >= 1816 ? 8 : 4, g = geometry(W, 900, { decks, setOpen: true, fit: true, wide: false, gap, playhead: 1 / 3, hide: [] });
    for (const box of [g.decks, g.list, g.set!]) expect(Object.values(box).every(Number.isInteger)).toBe(true);
    expect([g.list.x, g.set!.x - g.list.x - g.list.w, W - g.set!.x - g.set!.w, g.list.y - g.decks.y - g.decks.h, 900 - g.list.y - g.list.h]).toEqual([gap, gap, gap, gap, gap]);
  }
});

test("where the list ends is told once per change", async () => {
  const seen: number[] = [];
  function Read() { seen.push(useListUsed()); return null; }
  await at.render(<Read />);
  await act(async () => { tellListUsed(400); tellListUsed(400); });
  expect(seen).toEqual([0, 400]);
});

test("«Όλα τα κουμπιά» gives the decks their buttons back beside a controller, at once also while a deck plays", async () => {
  const plugged = spyOn(mixer, "useMidiConnected").mockReturnValue(true);
  undo.push(() => plugged.mockRestore());
  let mode = "";
  function Read() { ({ mode } = useDecksMode()); return null; }
  const player = await import("../src/lib/player"), plays = await import("../src/lib/lastPlayingDeck");
  const slots = player.emptySlots();
  slots.A = { track: { id: 1 } as never, token: 1, autoPlay: false };
  const has = spyOn(player, "usePlayer").mockImplementation(() => ({ slots }) as never);
  undo.push(() => has.mockRestore(), () => plays.resetLastPlayingDeck());
  await at.render(<PlayerProvider><Read /></PlayerProvider>);
  expect(mode).toBe("hands");
  await act(async () => plays.noteDeckPlaying("A", true));
  await act(async () => setOne({ controls: "always" }));
  expect(mode).toBe("mouse");
  await act(async () => setOne({ controls: "auto" }));
  expect(mode).toBe("hands");
});

test("every scene is one of the app's own backgrounds, with a strength and a still picture there", () => {
  const css = readFileSync(new URL("../src/components/backgrounds/Backgrounds.css", import.meta.url), "utf8");
  const renderer = readFileSync(new URL("../src/components/layout/SoftAuroraBackground.tsx", import.meta.url), "utf8");
  for (const scene of SCENES.filter(one => !one.startsWith("quiet"))) {
    expect(renderer, scene).toContain(`case "${scene}":`);
    expect(css, scene).toContain(`.cm-background[data-background="${scene}"] .cm-background-static`);
  }
  // Only these two stand still at their own picture.
  expect(renderer.match(/still/g)!.length).toBeGreaterThan(4);
  expect(renderer).toMatch(/<Threads [^>]*paused=\{still\}/);
  expect(renderer).toMatch(/<Scanner [^>]*speed=\{still \? 0 : 0\.16\} sweepSpeed=\{still \? 0 : 0\.10\}/);
});

const g = geometry(2300, 1300, { decks: "mouse", setOpen: true, fit: false, wide: false, gap: 8, playhead: 1 / 3, hide: [] });
const show = (patch: Partial<Parameters<typeof Scene>[0]> = {}) => at.render(
  <PlayerProvider><OneLayoutContext value={g}><Scene scene="quiet-drift" move="always" mark={false} music desktop {...patch} /></OneLayoutContext></PlayerProvider>);

test("behind the panes: the grounds only over the desktop, and under the last row as little as under the head", async () => {
  tellListUsed(400);
  await show({ desktop: false });
  expect(at.all(".one-pane")).toHaveLength(0);
  await show();
  const list = at.all(".one-pane").find(pane => pane.children.length === 3)!, heights = () => list.children.map(part => parseInt((part as unknown as HTMLElement).style.height));
  expect(heights()).toEqual([g.head + g.cols, 400, g.body - 400]);
  await act(async () => tellListUsed(99_000));
  expect(heights()).toEqual([g.head + g.cols, g.body, 0]);
});

test("still: by his wish, by «Ποτέ» or with no music; only Threads and Scanner stand at their own picture", async () => {
  let on = "off", open = false;
  const drawn: string[] = [], moods: unknown[] = [];
  const seen = (name: string) => (props: Record<string, unknown>) => { moods.push(props.mood); drawn.push([name, ...["paused", "drift", "still", "reason"].filter(key => key in props).map(key => `${key} ${props[key]}`)].join(" · ")); return null; };
  const spies = [
    spyOn(stage, "useMusicStage").mockImplementation((asked => (asked ? on : "full")) as never), spyOn(visuals, "useVisualsOpen").mockImplementation(() => open),
    spyOn(backdrop, "QuietBackground").mockImplementation(seen("quiet") as never), spyOn(backdrop, "StaticBackground").mockImplementation(seen("picture") as never),
    spyOn(backdrop, "GuardedRenderer").mockImplementation(seen("drawn") as never),
  ];
  undo.push(() => spies.forEach(spy => spy.mockRestore()));
  const now = async (patch: Partial<Parameters<typeof Scene>[0]>) => { drawn.length = 0; await show(patch); return drawn.at(-1); };
  setPref("reduceMotion", false);
  expect(await now({ scene: "threads" })).toBe("drawn · still false");
  // In silence it sinks to its rest and stands; what must not move follows no music either.
  expect(await now({ scene: "threads", move: "playing" })).toBe("drawn · still true");
  expect(moods.at(-1)).toEqual({ ink: null, swell: moodOf(null).swell });
  expect(await now({ scene: "threads", move: "never" })).toBe("drawn · still true");
  expect(moods.at(-1)).toBeUndefined();
  expect(await now({ scene: "waves", move: "playing" })).toBe("picture · reason still");
  on = "full";
  expect(await now({ scene: "waves", move: "playing", music: false })).toBe("drawn · still false");
  expect(moods.at(-1)).toBeUndefined();
  expect(await now({ scene: "scanner", move: "never" })).toBe("drawn · still true");
  expect(await now({ scene: "quiet-drift", move: "never" })).toBe("quiet · paused false · drift false");
  await act(async () => setPref("reduceMotion", true));
  expect(await now({ scene: "quiet-drift" })).toBe("quiet · paused false · drift false");
  expect(await now({ scene: "aurora" })).toBe("picture · reason still");
  open = true;
  expect(await now({ scene: "threads" })).toBe("picture · reason visuals");
  expect(SCENES.filter(isQuietScene)).toEqual(["quiet-drift", "quiet"]);
});

test("the scene stands low and dim in a break and highest in a drop", () => {
  const drop = moodOf("drop"), rest = moodOf(null);
  for (const quiet of ["break", "breakdown"] as const) { expect(moodOf(quiet).swell).toBeLessThan(rest.swell); expect(moodOf(quiet).light).toBeLessThan(rest.light); }
  for (const part of ["intro", "outro", "groove", "main", "buildup", "break", "breakdown"] as const) { expect(moodOf(part).swell).toBeLessThan(drop.swell); expect(moodOf(part).light).toBeLessThanOrEqual(drop.light); }
});

test("the lit edge runs up one side, over the top and down the other, the same on both sides", () => {
  for (const [w, r] of [[2284, 14], [1432, 10]]) {
    const path = edgePath(w, r), first = path[0], last = path.at(-1)!;
    expect([first.x, last.x, first.y]).toEqual([0, w, last.y]);
    expect(path.every((point, i) => i === 0 || point.x >= path[i - 1].x)).toBe(true);
    // No jump: neither along the edge nor where the corner begins and ends.
    expect(Math.max(...path.slice(1).map((point, i) => Math.hypot(point.x - path[i].x, point.y - path[i].y)))).toBeLessThan(13);
    for (const { nx, ny } of path) expect(Math.hypot(nx, ny)).toBeCloseTo(1);
    expect(path.filter(point => point.y === 0 && point.ny !== -1)).toEqual([]);
  }
});

test("«Φόντο»: a scene is one press, also from the solid screen, whose own rows then rest", async () => {
  const opened = spyOn(pop, "openPop").mockImplementation(() => {});
  undo.push(() => opened.mockRestore());
  let look: OneLook | null = null;
  function Read() { look = useOneLook(); return null; }
  setPref("background", "threads");
  await at.render(<LookWord />);
  await at.press(at.get('[data-opens="look"]'));
  const { Body, title } = opened.mock.calls[0][0] as { Body: ComponentType; title: string };
  expect(title).toBe("Φόντο");
  await at.unmount();
  await at.render(<><Read /><Body /></>);
  const press = (text: string) => at.press(at.all("button").find(button => button.textContent === text)!);
  const scenes = () => at.all('[aria-label="Τι φαίνεται πίσω"] button').filter(button => button.getAttribute("aria-pressed") === "true").map(button => button.textContent);
  expect(scenes()).toEqual(["Threads"]);
  await press("Στέρεη");
  expect(look!.id).toBe("solid");
  expect(scenes()).toEqual([]);
  expect(at.get('[aria-label="Έμβλημα πίσω από τις λίστες"]').hasAttribute("disabled")).toBe(true);
  await press("Scanner");
  expect(look!).toMatchObject({ id: "glass", scene: "scanner" });
  await press("Ποτέ");
  expect(at.get('[aria-label="Ακολουθεί τη μουσική"]').hasAttribute("disabled")).toBe(true);
  await at.press(at.get('[aria-label="Φως στο deck που παίζει"]'));
  expect(look!).toMatchObject({ move: "never", edge: false, mark: true, music: true });
  // Today's design keeps its own.
  expect(getPref("background")).toBe("threads");
});
