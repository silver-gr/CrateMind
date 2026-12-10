import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { WAVE_FRAMES } from "../src/lib/audio/masterBus";
import {
  MILKDROP_MAX_AREA, MILKDROP_SKIPPED, milkdropView, onMilkdropStep, onMilkdropView, playableNames, playlist, presetAt,
  publishMilkdropView, renderSize, shuffle, stepMilkdrop, stepPlaylist,
} from "../src/lib/milkdrop";

const root = new URL("..", import.meta.url).pathname;
const read = (path: string) => readFileSync(join(root, path), "utf8");

describe("the packages", () => {
  test("both are pinned exactly", () => {
    const deps = JSON.parse(read("package.json")).dependencies as Record<string, string>;
    expect(deps.butterchurn).toBe("3.0.0-beta.5");
    expect(deps["butterchurn-presets"]).toBe("3.0.0-beta.4");
  });

  const packText = read("node_modules/butterchurn-presets/base.js");
  const names = [...packText.matchAll(/^presets\[("(?:[^"\\]|\\.)*")\]/gm)].map(m => JSON.parse(m[1]) as string);

  test("the base pack holds 107 presets; every skipped one is among them; 99 play (a version bump fails here on purpose)", () => {
    expect(names.length).toBe(107);
    const dist = read("node_modules/butterchurn-presets/dist/base.js");
    for (const name of Object.keys(MILKDROP_SKIPPED)) {
      expect(names).toContain(name);
      expect(dist).toContain(JSON.stringify(name).slice(1, -1));
    }
    expect(playableNames(names).length).toBe(99);
    expect(playableNames(names)).toEqual(names.filter(name => !(name in MILKDROP_SKIPPED)));
  });

  test("the wave tap's size is Butterchurn's fftSize", () => {
    const dist = read("node_modules/butterchurn/dist/butterchurn.js");
    expect(dist).toContain("this.numSamps = 512;");
    expect(dist).toContain("this.fftSize = this.numSamps * 2;");
    expect(WAVE_FRAMES).toBe(1024);
  });

  test("the internals the scene reads are where it reads them (setCanvas, the shaders' programs, the WebGL context)", () => {
    const dist = read("node_modules/butterchurn/dist/butterchurn.js");
    for (const piece of ["setCanvas(canvas) {", "this.outputGl.drawImage(this.internalCanvas, 0, 0);",
      "this.warpShader.updateShader(warpText);", "this.compShader.updateShader(compText);",
      "this.shaderProgram = this.gl.createProgram();", "this.gl = this.internalCanvas.getContext(\"webgl2\""])
      expect(dist).toContain(piece);
  });
});

describe("the playlist", () => {
  const names = ["a", "b", "c", "d", "e", "f", "g"];

  test("a shuffle is a permutation, the same for the same seed", () => {
    const one = shuffle(names, 42);
    expect([...one].sort()).toEqual(names);
    expect(shuffle(names, 42)).toEqual(one);
    expect(names).toEqual(["a", "b", "c", "d", "e", "f", "g"]); // the input stays
    const orders = new Set([1, 2, 3, 4, 5].map(seed => shuffle(names, seed).join("")));
    expect(orders.size).toBeGreaterThan(1);
  });

  test("the preset picked by hand last time comes first; an unknown one is ignored", () => {
    const list = playlist(names, "e", 9);
    expect(presetAt(list)).toBe("e");
    expect([...list.order].sort()).toEqual(names);
    expect(playlist(names, "zzz", 9).order).toEqual(shuffle(names, 9));
    expect(playlist(names, "", 9).order).toEqual(shuffle(names, 9));
  });

  test("steps both ways, wrapping, past the broken ones; null when every one is broken", () => {
    const list = { order: ["a", "b", "c", "d"], at: 0 };
    expect(stepPlaylist(list, 1, new Set())).toEqual({ order: list.order, at: 1 });
    expect(stepPlaylist(list, -1, new Set())).toEqual({ order: list.order, at: 3 });
    expect(stepPlaylist({ ...list, at: 3 }, 1, new Set())!.at).toBe(0);
    expect(stepPlaylist(list, 1, new Set(["b", "c"]))!.at).toBe(3);
    expect(stepPlaylist(list, -1, new Set(["d"]))!.at).toBe(2);
    // Only the present one is left: the step comes back to it.
    expect(stepPlaylist(list, 1, new Set(["b", "c", "d"]))!.at).toBe(0);
    expect(stepPlaylist(list, 1, new Set(["a", "b", "c", "d"]))).toBeNull();
  });
});

describe("the drawing size", () => {
  test("kept up to 1920×1080, scaled down with its aspect above it, never below 1×1", () => {
    expect(renderSize(1280, 720)).toEqual({ width: 1280, height: 720 });
    expect(renderSize(2560, 1440)).toEqual({ width: 1920, height: 1080 });
    const wide = renderSize(3840, 1600);
    expect(wide.width * wide.height).toBeLessThanOrEqual(MILKDROP_MAX_AREA);
    expect(Math.abs(wide.width / wide.height - 3840 / 1600) * wide.height).toBeLessThanOrEqual(1);
    expect(Number.isInteger(wide.width) && Number.isInteger(wide.height)).toBe(true);
    expect(renderSize(0, 0)).toEqual({ width: 1, height: 1 });
  });
});

describe("the view store and the step channel", () => {
  test("a published view reaches the store's subscribers once per change, and only while subscribed", () => {
    const seen: string[] = [];
    const off = onMilkdropView(() => seen.push(milkdropView().state));
    publishMilkdropView({ preset: "x", state: "ready" });
    publishMilkdropView({ preset: "x", state: "ready" }); // the same view: no call
    publishMilkdropView({ preset: null, state: "failed" });
    off();
    publishMilkdropView({ preset: null, state: "loading" }); // unsubscribed: no call
    expect(seen).toEqual(["ready", "failed"]);
    expect(milkdropView()).toEqual({ preset: null, state: "loading" });
  });

  test("a step reaches its subscriber only while subscribed", () => {
    const steps: number[] = [];
    stepMilkdrop(1); // no subscriber: dropped
    const off = onMilkdropStep(dir => steps.push(dir));
    stepMilkdrop(-1);
    stepMilkdrop(1);
    off();
    stepMilkdrop(1);
    expect(steps).toEqual([-1, 1]);
  });
});

describe("the scene's source", () => {
  const scene = read("src/components/visuals/MilkDropScene.tsx");

  test("no audio context, WebAssembly only, a 30 fps loop on a visible page, and a clean teardown", () => {
    for (const piece of ["createVisualizer(null,", "onlyUseWASM: true", "loseGLContext()", "elapsedTime", "document.hidden",
      "cancelAnimationFrame", "MILKDROP_FPS", "MILKDROP_CYCLE_S"]) expect(scene).toContain(piece);
    for (const piece of ["connectAudio", "deterministic", "testMode", "seed:", "new AudioContext"]) expect(scene).not.toContain(piece);
  });

  test("the main effect's cleanup publishes nothing (a failed state must survive the unmount)", () => {
    const start = scene.lastIndexOf("    return () => {");
    const cleanup = scene.slice(start, scene.indexOf("\n    };", start));
    expect(cleanup).toContain("loseGLContext()");
    expect(cleanup).not.toContain("publishMilkdropView(");
  });

  test("only the scene and its declarations name Butterchurn; lib/milkdrop.ts imports none of it", () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir)) {
        const path = join(dir, entry);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.(ts|tsx)$/.test(entry)) files.push(path);
      }
    };
    walk(join(root, "src"));
    const naming = files.filter(path => /from "butterchurn|import\("butterchurn/.test(readFileSync(path, "utf8")))
      .map(path => path.slice(join(root, "src").length + 1)).sort();
    expect(naming).toEqual(["components/visuals/MilkDropScene.tsx"]);
    expect(read("src/lib/milkdrop.ts")).not.toContain("butterchurn\"");
  });
});

describe("the licence of the code Butterchurn inlines", () => {
  test("names the inlined code and holds the Apache License 2.0 and BSD-3-Clause texts", () => {
    const text = read("public/licenses/butterchurn-bundled.txt");
    for (const name of ["eel-wasm", "@assemblyscript/loader", "ecma-proposal-math-extensions", "ieee754"]) expect(text).toContain(name);
    expect(text).toContain("Copyright 2008 Fair Oaks Labs, Inc.");
    expect(text).toContain("Apache License");
    expect(text).toContain("Version 2.0, January 2004");
    expect(text).toContain("TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION");
  });
});
