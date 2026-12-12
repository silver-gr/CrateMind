import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  FPS_DEFAULT, MILKDROP_MAX_AREA, PCM_SAMPLES, PROBE_FRAMES, RESOLUTIONS, SECONDS_DEFAULT, SPARE_WARM_S, bytesToPcm,
  eligibleFavourites, favouritesFrom, fpsOf, pcmMessages, playlist, presetAnswer, renderSize, resolutionOf, secondsOf,
  onMilkdropStep, playlistOf, shuffle, stepIndex, stepMilkdrop,
  UNCATEGORIZED, catalogFrom, folderOrder, milkdropFavourites, milkdropTarget, onMilkdropPick, pickMilkdrop,
  publishMilkdropView, setMilkdropFavourites, setMilkdropRemote, stepMilkdropTarget, writeMilkdropFavourite,
  announceMilkdropFolder, onMilkdropFolder, pickMilkdropHere, readMilkdropFavourites,
  type MilkdropRemote,
} from "../src/lib/projectm";
import { WAVE_FRAMES } from "../src/lib/audio/masterBus";

const root = join(import.meta.dir, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");

describe("the order", () => {
  const names = Array.from({ length: 40 }, (_, i) => `p${i}.milk`);

  test("a seeded shuffle is a permutation, the same for the same seed", () => {
    const a = shuffle(names, 7);
    expect([...a].sort()).toEqual([...names].sort());
    expect(shuffle(names, 7)).toEqual(a);
    expect(shuffle(names, 8)).not.toEqual(a);
  });

  test("the preset picked by hand last time comes first; one not in the folder is ignored", () => {
    expect(playlist(names, "p17.milk", 3).order[0]).toBe("p17.milk");
    expect(playlist(names, "gone.milk", 3).order).toEqual(shuffle(names, 3));
    expect(playlist(names, "", 3).at).toBe(-1);
  });

  test("folder order keeps the order it is given (the scene's folderOrder) and starts on the remembered preset", () => {
    const names = ["alpha.milk", "Preset 1.milk", "preset 2.milk", "Preset 10.milk"];
    const p = playlistOf(names, "preset 2.milk", 3, "folder");
    expect(p.order).toEqual(names);
    expect(p.order).not.toBe(names);
    expect(p.at).toBe(1);
    expect(p.order[stepIndex(p, 1, () => true)!]).toBe("preset 2.milk");
    expect(playlistOf(names, "gone", 3, "folder").at).toBe(-1);
  });

  test("absent order and explicit random are byte-for-byte today's playlist, for every remembered position", () => {
    for (const remembered of ["", "gone", ...names]) {
      for (const seed of [0, 1, 7, 42]) {
        const old = JSON.stringify(playlist(names, remembered, seed));
        expect(JSON.stringify(playlistOf(names, remembered, seed))).toBe(old);
        expect(JSON.stringify(playlistOf(names, remembered, seed, "random"))).toBe(old);
      }
    }
  });

  test("a step skips refused names, wraps, and never returns the current one", () => {
    const p = { order: ["a", "b", "c", "d"], at: -1 };
    expect(stepIndex(p, 1, () => true)).toBe(0);
    expect(stepIndex(p, -1, () => true)).toBe(3);
    expect(stepIndex({ ...p, at: 3 }, 1, () => true)).toBe(0);
    expect(stepIndex({ ...p, at: 0 }, 1, name => name !== "b")).toBe(2);
    expect(stepIndex({ ...p, at: 0 }, -1, name => name !== "d")).toBe(2);
    expect(stepIndex({ ...p, at: 1 }, 1, name => name === "b")).toBeNull(); // only the current one is eligible: it stays
    expect(stepIndex({ order: [], at: -1 }, 1, () => true)).toBeNull();
  });

  test("eligible favourites are the listed presets that are starred; a star on a gone file does not count", () => {
    const fav = new Set(["b", "gone"]);
    expect(eligibleFavourites(["a", "b", "c"], fav)).toEqual(["b"]);
    expect(eligibleFavourites(["a", "c"], fav)).toEqual([]);
  });
});

describe("the drawing buffer", () => {
  test("«Πλήρης» is the box in device pixels, capped at the 1920×1080 area with the aspect kept", () => {
    expect(renderSize(800, 450, 1, "full")).toEqual({ width: 800, height: 450 });
    expect(renderSize(800, 450, 2, "full")).toEqual({ width: 1600, height: 900 });
    const big = renderSize(2560, 1440, 2, "full");
    expect(big.width * big.height).toBeLessThanOrEqual(MILKDROP_MAX_AREA);
    expect(Math.abs(big.width / big.height - 16 / 9)).toBeLessThan(0.01);
  });

  test("«Μισή» and «Ένα τέταρτο» halve and quarter each side of that", () => {
    const full = renderSize(2560, 1440, 2, "full");
    expect(renderSize(2560, 1440, 2, "half")).toEqual({ width: Math.floor(full.width / 2), height: Math.floor(full.height / 2) });
    expect(renderSize(2560, 1440, 2, "quarter")).toEqual({ width: Math.floor(full.width / 4), height: Math.floor(full.height / 4) });
    expect(renderSize(0, 0, 0, "quarter")).toEqual({ width: 1, height: 1 });
    expect(RESOLUTIONS.map(item => item.label)).toEqual(["Ένα τέταρτο", "Μισή", "Πλήρης"]);
  });

  test("stored settings read defensively, 60 fps and 30 s by default", () => {
    expect(FPS_DEFAULT).toBe(60);
    expect(fpsOf(30)).toBe(30);
    expect(fpsOf(45)).toBe(60);
    expect(fpsOf("30")).toBe(60);
    expect(secondsOf(5)).toBe(10);
    expect(secondsOf(1000)).toBe(300);
    expect(secondsOf(Number.NaN)).toBe(SECONDS_DEFAULT);
    expect(resolutionOf("half")).toBe("half");
    expect(resolutionOf("4k")).toBe("full");
  });
});

describe("answers and sound", () => {
  test("the hand-step bridge carries a cut and retains omitted fade behavior", () => {
    const calls: unknown[] = [];
    const off = onMilkdropStep((dir, how) => calls.push([dir, how]));
    stepMilkdrop(1, "cut");
    stepMilkdrop(-1);
    off();
    stepMilkdrop(1, "fade");
    expect(calls).toEqual([[1, "cut"], [-1, undefined]]);
  });
  test("a preset fetch: 2xx bytes, 404/410 a file that went, anything else the host's trouble", () => {
    expect(presetAnswer(200)).toBe("ok");
    expect(presetAnswer(404)).toBe("missing");
    expect(presetAnswer(410)).toBe("missing");
    for (const status of [0, 401, 403, 409, 500, 502, 503]) expect(presetAnswer(status)).toBe("host");
  });

  test("the favourites answer, bare or wrapped", () => {
    expect(favouritesFrom(["a"])).toEqual(["a"]);
    expect(favouritesFrom({ favourites: ["a", "b"] })).toEqual(["a", "b"]);
    expect(favouritesFrom({ favourites: [1] })).toBeNull();
    expect(favouritesFrom(null)).toBeNull();
  });

  test("the tap's bytes become floats; silence is zeros", () => {
    const out = new Float32Array(PCM_SAMPLES);
    const bytes = new Uint8Array(PCM_SAMPLES).fill(128);
    bytes[0] = 0;
    bytes[1] = 255;
    bytesToPcm(bytes, out);
    expect(out[0]).toBe(-1);
    expect(out[1]).toBeCloseTo(127 / 128);
    expect(out[2]).toBe(0);
    expect(bytesToPcm(null, out).every(v => v === 0)).toBe(true);
    expect(PCM_SAMPLES).toBe(WAVE_FRAMES);
  });

  test("each running worker gets its own copy of the samples; none is shared or the source", () => {
    const samples = new Float32Array(PCM_SAMPLES).fill(0.5);
    const two = pcmMessages(samples, 2);
    expect(two).toHaveLength(2);
    const [a, b] = two.map(item => (item.message as { samples: Float32Array }).samples);
    expect(a.buffer).not.toBe(b.buffer);
    expect(a.buffer).not.toBe(samples.buffer);
    expect(two[0].transfer[0]).toBe(a.buffer);
    expect(two[1].transfer[0]).toBe(b.buffer);
    expect(Array.from(a)).toEqual(Array.from(samples));
    expect(pcmMessages(samples, 0)).toEqual([]);
    const silent = pcmMessages(new Float32Array(PCM_SAMPLES), 1);
    expect((silent[0].message as { samples: Float32Array }).samples.every(v => v === 0)).toBe(true);
  });

  test("the step-0 numbers the scene stands on", () => {
    expect(PROBE_FRAMES).toBe(10);
    expect(SPARE_WARM_S).toBe(1);
  });
});

describe("Butterchurn is gone", () => {
  test("no import of butterchurn anywhere in src/, and no dependency on it", () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.(ts|tsx)$/.test(name)) files.push(path);
      }
    };
    walk(join(root, "src"));
    for (const file of files) expect(readFileSync(file, "utf8")).not.toMatch(/from ["']butterchurn|import\(["']butterchurn/);
    const pkg = JSON.parse(read("package.json")) as { dependencies?: Record<string, string> };
    expect(Object.keys(pkg.dependencies ?? {}).some(name => name.startsWith("butterchurn"))).toBe(false);
  });
});

describe("the catalog and the folder order", () => {
  test("the route's answer is checked; a category for a name not listed is dropped", () => {
    const catalog = catalogFrom({ names: ["a.milk", "b.milk"], categories: { "a.milk": "Dancer/Aurora", "gone.milk": "X", "b.milk": 3 } });
    expect(catalog?.names).toEqual(["a.milk", "b.milk"]);
    expect([...catalog!.categories]).toEqual([["a.milk", "Dancer/Aurora"]]);
    expect(catalogFrom({ names: ["a.milk"] })?.categories.size).toBe(0);
    for (const bad of [null, [], { names: "a" }, { names: [1] }, { names: [], categories: [] }, { names: [], categories: "x" }]) {
      expect(catalogFrom(bad)).toBeNull();
    }
  });

  test("by category part by part (numeric, no case), categorised first, then by name; a total order", () => {
    const categories = new Map([
      ["z.milk", "Dancer/Aurora"], ["a.milk", "Dancer/Aurora"], ["top.milk", "Dancer"], ["m.milk", "Fractal/Loops 10"],
      ["n.milk", "Fractal/Loops 2"], ["x.milk", "! Transition"], ["k.milk", "dancer/blobby"],
    ]);
    const names = ["own 10.milk", "own 2.milk", "z.milk", "m.milk", "a.milk", "n.milk", "top.milk", "x.milk", "k.milk", "Own 2.milk"];
    expect(folderOrder(names, categories)).toEqual([
      "x.milk", "top.milk", "a.milk", "z.milk", "k.milk", "n.milk", "m.milk", "Own 2.milk", "own 2.milk", "own 10.milk",
    ]);
    expect(folderOrder([...names].reverse(), categories)).toEqual(folderOrder(names, categories));
    expect(UNCATEGORIZED).toBe("Χωρίς κατηγορία");
  });

  test("with no categories it is today's natural sort", () => {
    const names = ["Preset 10.milk", "preset 2.milk", "alpha.milk", "Preset 1.milk"];
    expect(folderOrder(names, new Map())).toEqual(["alpha.milk", "Preset 1.milk", "preset 2.milk", "Preset 10.milk"]);
  });

  test("10,184 names, most with a category, keep every name (the time is measured in QA, not here)", () => {
    const names = Array.from({ length: 10_184 }, (_, i) => `preset ${(i * 7919) % 10_184}.milk`);
    const categories = new Map(names.slice(0, 9_795).map((name, i) => [name, `Group ${i % 17}/Sub ${i % 5}`]));
    expect(new Set(folderOrder(names, categories)).size).toBe(10_184);
  });
});

describe("the list's target", () => {
  test("a pick and a step go to one place: the window while it shows MilkDrop, else the scene here", () => {
    publishMilkdropView({ preset: null, state: "loading", note: null });
    expect(milkdropTarget()).toEqual({ kind: "none", preset: null });
    expect(pickMilkdrop("a.milk")).toBe("none");
    const here: string[] = [];
    const steps: unknown[] = [];
    const off = onMilkdropPick(name => here.push(name));
    const offStep = onMilkdropStep(dir => steps.push(dir));
    publishMilkdropView({ preset: "b.milk", state: "ready", note: null });
    expect(milkdropTarget()).toEqual({ kind: "here", preset: "b.milk" });
    expect(pickMilkdrop("a.milk")).toBe("here");
    stepMilkdropTarget(1);
    const sent: unknown[] = [];
    const window: MilkdropRemote = { preset: "w.milk", pick: name => sent.push(["pick", name]), step: dir => sent.push(["step", dir]) };
    setMilkdropRemote(window);
    expect(milkdropTarget()).toEqual({ kind: "window", preset: "w.milk" });
    expect(pickMilkdrop("c.milk")).toBe("window");
    stepMilkdropTarget(-1);
    expect(here).toEqual(["a.milk"]);
    expect(steps).toEqual([1]);
    expect(sent).toEqual([["pick", "c.milk"], ["step", -1]]);
    setMilkdropRemote(null);
    off();
    offStep();
    expect(milkdropTarget()).toEqual({ kind: "none", preset: null });
  });

  test("«Οπτικά»'s own list picks the picture beside it, never the linked window", () => {
    const here: string[] = [];
    const sent: string[] = [];
    const off = onMilkdropPick(name => here.push(name));
    setMilkdropRemote({ preset: "w.milk", pick: name => sent.push(name), step: () => {} });
    pickMilkdropHere("a.milk");
    expect(here).toEqual(["a.milk"]);
    expect(sent).toEqual([]);
    setMilkdropRemote(null);
    off();
    pickMilkdropHere("b.milk");
    expect(here).toEqual(["a.milk"]);
  });

  test("a folder announcement reaches every listener until it unsubscribes", () => {
    let heard = 0;
    const off = onMilkdropFolder(() => heard++);
    announceMilkdropFolder();
    off();
    announceMilkdropFolder();
    expect(heard).toBe(1);
  });

  test("the snapshot is one object until something it shows changes", () => {
    const off = onMilkdropPick(() => {});
    publishMilkdropView({ preset: "b.milk", state: "ready", note: null });
    const first = milkdropTarget();
    publishMilkdropView({ preset: "b.milk", state: "ready", note: "host" });
    expect(milkdropTarget()).toBe(first);
    publishMilkdropView({ preset: "c.milk", state: "ready", note: null });
    expect(milkdropTarget()).not.toBe(first);
    off();
  });
});

describe("a star for any preset", () => {
  test("the store changes at once and keeps the saved list", async () => {
    setMilkdropFavourites(["a.milk"]);
    let saved: string[] | null = null;
    const done = writeMilkdropFavourite("b.milk", true, async () => ["a.milk", "b.milk", "c.milk"], names => { saved = names; });
    expect([...milkdropFavourites()]).toEqual(["a.milk", "b.milk"]);
    expect(await done).toBe(true);
    expect([...milkdropFavourites()]).toEqual(["a.milk", "b.milk", "c.milk"]);
    expect(saved).toEqual(["a.milk", "b.milk", "c.milk"]);
  });

  test("a refused write puts the store back, unless it changed meanwhile", async () => {
    setMilkdropFavourites(["a.milk"]);
    expect(await writeMilkdropFavourite("a.milk", false, async () => { throw new Error("no"); })).toBe(false);
    expect([...milkdropFavourites()]).toEqual(["a.milk"]);
    let fail!: () => void;
    const pending = writeMilkdropFavourite("b.milk", true, () => new Promise((_, reject) => { fail = () => reject(new Error("no")); }));
    setMilkdropFavourites(["z.milk"], "remote");
    fail();
    expect(await pending).toBe(false);
    expect([...milkdropFavourites()]).toEqual(["z.milk"]);
  });
});

describe("reading the saved favourites", () => {
  test("a read lands unless the store changed meanwhile; a failed read keeps it", async () => {
    setMilkdropFavourites([]);
    await readMilkdropFavourites(async () => ["a.milk"]);
    expect([...milkdropFavourites()]).toEqual(["a.milk"]);
    let answer!: (names: string[]) => void;
    const late = readMilkdropFavourites(() => new Promise(resolve => { answer = resolve; }));
    setMilkdropFavourites(["b.milk"], "write");
    answer(["old.milk"]);
    await late;
    expect([...milkdropFavourites()]).toEqual(["b.milk"]);
    await readMilkdropFavourites(async () => { throw new Error("down"); });
    expect([...milkdropFavourites()]).toEqual(["b.milk"]);
  });
});
