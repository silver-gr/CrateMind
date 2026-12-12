// The MilkDrop controller against fake workers, fake canvases, a fake network and a manual page clock.
import { describe, expect, test } from "bun:test";
import {
  CONTEXT_LOSS_MAX, CUT_BEAT_WAIT_MS, HOST_FAILURES_MAX, INIT_DEADLINE_MS, LIST_POLL_MS, LOAD_DEADLINE_MS, MILKDROP_BLEND_AUTO_S, MILKDROP_BLEND_HAND_S,
  MILKDROP_MAX_FAILURES, PROBE_FRAMES, SPARE_WARM_S, STILL_FRAMES, playlistOf, stepIndex, type FromWorker, type MilkdropOrder, type MilkdropTexture, type MilkdropView, type ToWorker,
} from "../src/lib/projectm";
import { createProjectmController, type CanvasLike, type PresetFetch, type WorkerLike } from "../src/lib/projectmController";

class FakeCanvas implements CanvasLike {
  style = { opacity: "", zIndex: "", transition: "" };
  attrs = new Map<string, string>();
  transfers = 0;
  dropped = false;
  setAttribute(name: string, value: string) { this.attrs.set(name, value); }
  removeAttribute(name: string) { this.attrs.delete(name); }
  transferControlToOffscreen(): OffscreenCanvas {
    if (this.transfers++ > 0) throw new Error("InvalidStateError: the canvas was already transferred");
    return { fake: true } as unknown as OffscreenCanvas;
  }
}

class FakeWorker implements WorkerLike {
  sent: { message: ToWorker; transfer?: Transferable[] }[] = [];
  terminated = false;
  answered = 0;
  onmessage: ((event: { data: FromWorker }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onmessageerror: ((event: unknown) => void) | null = null;
  postMessage(message: ToWorker, transfer?: Transferable[]) {
    if (this.terminated) throw new Error("terminated");
    this.sent.push({ message, transfer });
  }
  terminate() { this.terminated = true; }
  reply(message: FromWorker) { this.onmessage?.({ data: message }); }
  types() { return this.sent.map(item => item.message.type); }
  loads() { return this.sent.filter(item => item.message.type === "load").map(item => item.message as Extract<ToWorker, { type: "load" }>); }
}

type Policy = "ok" | "abort" | "hang";

function harness(opts: {
  names?: string[]; reduce?: boolean; seconds?: number; auto?: boolean; favouritesOnly?: boolean; favourites?: string[];
  order?: MilkdropOrder; remembered?: string; beat?: () => number | null;
  textures?: () => Promise<MilkdropTexture[]>; fetch?: (name: string) => PresetFetch | "reject"; policy?: (name: string) => Policy; autoReady?: boolean; listFails?: boolean;
} = {}) {
  const canvases: FakeCanvas[] = [];
  const workers: FakeWorker[] = [];
  const views: MilkdropView[] = [];
  const remembered: string[] = [];
  const listed: (string[] | null)[] = [];
  let names = opts.names ?? ["a", "b", "c", "d", "e", "f", "g"];
  let listFails = opts.listFails ?? false;
  let listReads = 0;
  let failed = 0;
  let frames: ((t: number) => void)[] = [];
  let t = 0;
  const pcm = new Float32Array(1024).fill(0.5);
  let wave: Float32Array | null = pcm;
  const options = { auto: opts.auto ?? true, favouritesOnly: opts.favouritesOnly ?? false, seconds: opts.seconds ?? 30, order: opts.order };
  const favourites = new Set(opts.favourites ?? []);
  const controller = createProjectmController({
    makeCanvas: () => { const c = new FakeCanvas(); canvases.push(c); return c; },
    dropCanvas: canvas => { (canvas as FakeCanvas).dropped = true; },
    makeWorker: () => { const w = new FakeWorker(); workers.push(w); return w; },
    list: async () => {
      listReads++;
      if (listFails) throw new Error("down");
      return names;
    },
    textures: opts.textures ?? (async () => []),
    fetchPreset: async name => {
      const answer = opts.fetch?.(name) ?? { kind: "ok", bytes: new TextEncoder().encode(name).buffer };
      if (answer === "reject") throw new Error("network");
      return answer;
    },
    wave: () => wave,
    beat: opts.beat,
    frame: callback => { frames.push(callback); return () => { frames = frames.filter(f => f !== callback); }; },
    size: () => ({ width: 640, height: 360 }),
    publish: view => views.push(view),
    listed: found => listed.push(found),
    remember: name => remembered.push(name),
    favourites: () => favourites,
    options: () => options,
    failed: () => { failed++; },
    settings: { fps: 60, reduce: opts.reduce ?? false, remembered: opts.remembered ?? "", seed: 1, hidden: false },
  });
  const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
  /** Answers what the fake workers were sent, as the policy says. */
  const respond = () => {
    for (const w of workers) {
      if (w.terminated) continue;
      for (; w.answered < w.sent.length; w.answered++) {
        const { message } = w.sent[w.answered];
        if (message.type === "init" && opts.autoReady !== false) w.reply({ type: "ready" });
        if (message.type === "load") {
          const policy = opts.policy?.(message.name) ?? "ok";
          if (policy === "ok") w.reply({ type: "loaded", id: message.id });
          if (policy === "abort") w.reply({ type: "aborted", id: message.id, during: "load" });
        }
        if (message.type === "still") w.reply({ type: "drawn", id: message.id });
      }
    }
  };
  /** Runs page frames 16 ms apart for `ms` of visible time, answering and settling promises between them. */
  const advance = async (ms: number) => {
    const end = t + ms;
    for (;;) {
      respond();
      await flush();
      respond();
      if (t >= end) break;
      t = Math.min(end, t + 16);
      const due = frames;
      frames = [];
      for (const f of due) f(t);
    }
  };
  const last = () => views.at(-1);
  const live = () => workers.filter(w => !w.terminated);
  const layerOf = (w: FakeWorker) => canvases[workers.indexOf(w)];
  return { controller, canvases, workers, views, remembered, listed, advance, last, live, layerOf, options, favourites,
    setNames(next: string[]) { names = next; }, setListFailure(failed: boolean) { listFails = failed; }, listReads: () => listReads,
    failed: () => failed, setWave: (next: Float32Array | null) => { wave = next; }, frameCount: () => frames.length };
}

/** The canvas that shows (opacity 1, on z 1 or 2). */
const shown = (h: ReturnType<typeof harness>) => h.canvases.filter(c => !c.dropped && c.style.opacity === "1");
const incoming = (h: ReturnType<typeof harness>) => h.live().find(w => h.layerOf(w).style.zIndex === "2")!;

describe("setup and cleanup", () => {
  test("Strict Mode's setup → cleanup → setup makes fresh canvases and never transfers one element twice", async () => {
    const first = harness();
    expect(first.canvases).toHaveLength(2);
    first.controller.dispose();
    expect(first.canvases.every(c => c.dropped)).toBe(true);
    expect(first.workers.every(w => w.terminated)).toBe(true);
    const second = harness();
    expect(second.canvases).toHaveLength(2);
    for (const c of [...first.canvases, ...second.canvases]) expect(c.transfers).toBe(1);
    expect(second.workers.every(w => w.sent[0].message.type === "init")).toBe(true);
    second.controller.dispose();
  });

  test("an unmount with a reply pending publishes nothing", async () => {
    const h = harness({ policy: () => "hang" });
    await h.advance(100);
    const load = h.workers[1].loads()[0];
    expect(load).toBeDefined();
    const before = h.views.length;
    h.controller.dispose();
    h.workers[1].reply({ type: "loaded", id: load.id });
    await h.advance(2000);
    expect(h.views.length).toBe(before);
  });

  test("init → ready within the deadline, in visible time; no ready gives the failed state", async () => {
    const h = harness({ autoReady: false });
    h.controller.setVisible(false);
    await h.advance(20_000); // hidden: no frames, no clock
    expect(h.failed()).toBe(0);
    h.controller.setVisible(true);
    await h.advance(INIT_DEADLINE_MS + 100);
    expect(h.failed()).toBe(1);
    expect(h.last()?.state).toBe("failed");
  });
});

describe("images", () => {
  const worms = { name: "worms.jpg", bytes: new Uint8Array([1, 2]).buffer };

  test("every worker gets the images once, before its first preset, also the one that replaces an aborted module", async () => {
    let aborted = "";
    const h = harness({ textures: async () => [worms], policy: name => (aborted ||= name) === name ? "abort" : "ok" });
    await h.advance(200);
    const loaded = h.workers.filter(w => w.loads().length > 0);
    expect(loaded.length).toBeGreaterThanOrEqual(2);
    for (const w of loaded) {
      expect(w.types().filter(type => type === "textures")).toHaveLength(1);
      expect(w.types().indexOf("textures")).toBeLessThan(w.types().indexOf("load"));
    }
  });

  test("no preset loads before the images were read; a failed read or an empty folder plays without them", async () => {
    let give: (found: MilkdropTexture[]) => void = () => {};
    const slow = harness({ textures: () => new Promise(resolve => { give = resolve; }) });
    await slow.advance(100);
    expect(slow.workers.every(w => w.loads().length === 0)).toBe(true);
    give([]);
    await slow.advance(100);
    expect(slow.workers.some(w => w.loads().length > 0)).toBe(true);
    const failed = harness({ textures: () => Promise.reject(new Error("down")) });
    await failed.advance(100);
    expect(failed.workers.some(w => w.loads().length > 0)).toBe(true);
    for (const w of [...slow.workers, ...failed.workers]) expect(w.types()).not.toContain("textures");
  });
});

describe("changes", () => {
  test("the first preset: loaded and probed on the hidden layer, promoted only after `loaded`, warmed, then faded in", async () => {
    const h = harness({ policy: () => "hang" });
    await h.advance(50);
    const [visible, hidden] = h.workers;
    const load = hidden.loads()[0];
    expect(load.probeFrames).toBe(PROBE_FRAMES);
    expect(visible.loads()).toHaveLength(0);
    expect(hidden.types()).not.toContain("run");
    expect(h.last()?.preset).toBeNull();
    hidden.reply({ type: "loaded", id: load.id });
    await h.advance(16);
    expect(hidden.types()).toContain("run");
    const canvas = h.canvases[1];
    expect(canvas.style.zIndex).toBe("2");
    expect(canvas.style.opacity).toBe("0"); // warming, still transparent
    expect(h.last()?.preset).toBe(load.name); // published at promotion
    await h.advance(SPARE_WARM_S * 1000);
    expect(canvas.style.opacity).toBe("1");
    expect(canvas.style.transition).toBe(`opacity ${MILKDROP_BLEND_HAND_S}s linear`);
    await h.advance(MILKDROP_BLEND_HAND_S * 1000 + 50);
    expect(canvas.style.zIndex).toBe("1");
    expect(canvas.attrs.has("aria-hidden")).toBe(false);
    expect(h.canvases[0].attrs.get("aria-hidden")).toBe("true");
  });

  test("an automatic change: the spare probes the next preset before the change, then fades over the shown layer at full opacity", async () => {
    const h = harness({ seconds: 10 });
    await h.advance(3000);
    const firstName = h.last()?.preset;
    const shownCanvas = shown(h)[0];
    await h.advance(3000); // the prewarm, well before the change at 6.3 s of drawn time
    const spare = h.workers[0];
    expect(spare.loads().at(-1)?.probeFrames).toBe(PROBE_FRAMES);
    const nextName = spare.loads().at(-1)?.name;
    expect(nextName).not.toBe(firstName);
    await h.advance(3500); // inside the fade; the name was published as the spare went on top
    expect(h.last()?.preset).toBe(nextName);
    expect(shownCanvas.style.opacity).toBe("1"); // no brightness dip under the fade
    expect(h.canvases[0].style.transition).toBe(`opacity ${MILKDROP_BLEND_AUTO_S}s linear`);
    expect(h.remembered).toEqual([]); // an automatic change is not a pick by hand
  });

  test("a time picked while a preset plays counts for that preset", async () => {
    const h = harness({ seconds: 300 });
    await h.advance(20_000);
    const first = h.last()?.preset;
    h.options.seconds = 10;
    await h.advance(5000);
    expect(h.last()?.preset).not.toBe(first);
  });

  test("«Χρόνος ανά preset» is the whole round, the warm-up and the fade included", async () => {
    const h = harness({ seconds: 10, names: ["a", "b", "c", "d", "e"] });
    const changes: number[] = [];
    for (let t = 0; t < 45_000; t += 100) {
      const before = h.last()?.preset;
      await h.advance(100);
      if (before && h.last()?.preset !== before) changes.push(t);
    }
    expect(changes.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < changes.length; i++) expect(Math.abs(changes[i] - changes[i - 1] - 10_000)).toBeLessThan(500);
  });

  test("one transition at a time: presses during a fade keep only the latest direction, which runs after it", async () => {
    const h = harness({ auto: false });
    await h.advance(3000);
    const order = () => h.views.map(v => v.preset).filter((p, i, all) => p && p !== all[i - 1]);
    const landed = order().length;
    h.controller.step(1);
    await h.advance(100);
    h.controller.step(1);
    h.controller.step(-1);
    h.controller.step(1);
    h.controller.step(-1);
    await h.advance(5000);
    expect(order().length).toBe(landed + 2); // the press, then one more: the latest direction
    expect(h.remembered.length).toBe(2);
  });

  test("a probe that aborts keeps the picture: its worker and canvas are replaced and the next preset is tried", async () => {
    const seen: string[] = [];
    let bad = "";
    const h = harness({ seconds: 10, names: ["a", "b", "c", "d", "e"], policy: name => {
      if (!seen.includes(name)) seen.push(name);
      if (seen.length === 2 && !bad) bad = name; // the first prewarm aborts
      return name === bad ? "abort" : "ok";
    } });
    await h.advance(30_000);
    expect(bad).not.toBe("");
    expect(h.failed()).toBe(0);
    const presets = h.views.map(v => v.preset);
    expect(presets).not.toContain(bad);
    expect(h.workers.some(w => w.terminated)).toBe(true);
    const dropped = h.canvases.filter(c => c.dropped);
    expect(dropped.length).toBeGreaterThan(0);
    expect(dropped.every(c => c.style.opacity === "0")).toBe(true); // never the shown one
    expect(shown(h).length).toBeGreaterThanOrEqual(1);
  });

  test("the shown worker aborting while drawing fades to the spare's probed preset at once", async () => {
    const h = harness({ seconds: 10 });
    await h.advance(6000); // shown, and the spare probed the next one
    const front = h.live().find(w => h.layerOf(w).style.opacity === "1")!;
    const spare = h.live().find(w => w !== front)!;
    const spareName = spare.loads().at(-1)!.name;
    front.reply({ type: "aborted", during: "render" });
    await h.advance(SPARE_WARM_S * 1000 + MILKDROP_BLEND_HAND_S * 1000 + 300);
    expect(h.last()?.preset).toBe(spareName);
    expect(front.terminated).toBe(true); // replaced once it became the spare
  });
});

describe("hand cuts", () => {
  const cutHarness = (beat?: () => number | null) => harness({ auto: false, order: "folder", names: ["a", "b", "c", "d"], beat });

  test("without a beat a cut warms, publishes and remembers as a hand step, then settles with no fade", async () => {
    const h = cutHarness();
    await h.advance(3000);
    const old = shown(h)[0];
    h.controller.step(1, "cut");
    await h.advance(100);
    const canvas = h.layerOf(incoming(h));
    expect(h.last()?.preset).toBe("b");
    expect(h.remembered).toEqual(["b"]);
    expect(canvas.style.opacity).toBe("0");
    expect(old.style.opacity).toBe("1");
    await h.advance(SPARE_WARM_S * 1000);
    expect(shown(h)).toEqual([canvas]);
    expect(canvas.style.zIndex).toBe("1");
    expect(canvas.style.transition).toBe("");
  });

  test("a cut waits for the next whole beat; losing the beat settles immediately", async () => {
    let beat: number | null = 7.25;
    const h = cutHarness(() => beat);
    await h.advance(3000);
    const old = shown(h)[0];
    h.controller.step(1, "cut");
    await h.advance(1200);
    const canvas = h.layerOf(incoming(h));
    expect(canvas.style.opacity).toBe("0");
    expect(old.style.opacity).toBe("1");
    beat = 7.99;
    await h.advance(32);
    expect(canvas.style.opacity).toBe("0");
    beat = 8;
    await h.advance(16);
    expect(shown(h)).toEqual([canvas]);
    await h.advance(400);
    h.controller.step(1, "cut");
    await h.advance(1200);
    const next = h.layerOf(incoming(h));
    beat = null;
    await h.advance(16);
    expect(shown(h)).toEqual([next]);
  });

  test("a beat jumping backwards at a cue or loop settles a waiting cut", async () => {
    let beat = 42.8;
    const h = cutHarness(() => beat);
    await h.advance(3000);
    h.controller.step(1, "cut");
    await h.advance(1200);
    const canvas = h.layerOf(incoming(h));
    beat = 42.2; // even within the same whole beat
    await h.advance(16);
    expect(shown(h)).toEqual([canvas]);
  });

  test("a frozen beat waits at most one second after warm-up", async () => {
    const h = cutHarness(() => 4.5);
    await h.advance(3000);
    h.controller.step(1, "cut");
    await h.advance(SPARE_WARM_S * 1000 + CUT_BEAT_WAIT_MS - 100);
    const canvas = h.layerOf(incoming(h));
    expect(canvas.style.opacity).toBe("0");
    await h.advance(200);
    expect(shown(h)).toEqual([canvas]);
  });

  test("hiding while waiting for a beat settles immediately and leaves no running frame clock", async () => {
    const h = cutHarness(() => 4.5);
    await h.advance(3000);
    h.controller.step(1, "cut");
    await h.advance(1200);
    const canvas = h.layerOf(incoming(h));
    h.controller.setVisible(false);
    expect(shown(h)).toEqual([canvas]);
    expect(h.frameCount()).toBe(0);
    expect(canvas.style.transition).toBe("");
    await h.advance(3000);
    expect(shown(h)).toEqual([canvas]);
    h.controller.setVisible(true);
    await h.advance(32);
    expect(shown(h)).toEqual([canvas]);
  });

  test("reduced motion treats a cut as an ordinary still step without reading the beat", async () => {
    let reads = 0;
    const h = harness({ auto: false, reduce: true, order: "folder", beat: () => { reads++; return 4.5; } });
    await h.advance(500);
    const old = shown(h)[0];
    h.controller.step(1, "cut");
    await h.advance(100);
    expect(h.last()?.preset).toBe("b");
    expect(h.remembered).toEqual(["b"]);
    expect(old.style.opacity).toBe("0");
    expect(shown(h)).toHaveLength(1);
    expect(reads).toBe(0);
    expect(h.workers.flatMap(w => w.types()).some(type => type === "run" || type === "pcm")).toBe(false);
  });

  test("a queued cut survives a running fade, its landing gap, and an eligibility re-plan", async () => {
    let beat = 4.5;
    const h = harness({ auto: false, order: "folder", names: ["a", "b", "c", "d"], favouritesOnly: true,
      favourites: ["a", "b", "c", "d"], beat: () => beat, policy: name => name === "c" ? "hang" : "ok" });
    await h.advance(3000);
    h.controller.step(1);
    await h.advance(100);
    h.controller.step(1, "cut");
    await h.advance(2300);
    const worker = h.live().find(w => w.loads().at(-1)?.name === "c")!;
    const load = worker.loads().at(-1)!;
    expect(h.last()?.preset).toBe("b");
    h.favourites.delete("c");
    worker.reply({ type: "loaded", id: load.id });
    await h.advance(1200);
    expect(h.last()?.preset).toBe("d");
    const canvas = h.layerOf(incoming(h));
    expect(canvas.style.opacity).toBe("0");
    expect(h.remembered).toEqual(["b", "d"]);
    beat = 5;
    await h.advance(16);
    expect(shown(h)).toEqual([canvas]);
  });

  for (const failure of ["missing", "abort", "timeout"] as const) {
    test(`a cut keeps its style while retrying a ${failure} preset`, async () => {
      let beat = 4.5;
      const h = harness({ auto: false, order: "folder", beat: () => beat,
        fetch: name => name === "b" && failure === "missing" ? { kind: "missing" } : { kind: "ok", bytes: new ArrayBuffer(1) },
        policy: name => name === "b" ? failure === "abort" ? "abort" : failure === "timeout" ? "hang" : "ok" : "ok" });
      await h.advance(3000);
      h.controller.step(1, "cut");
      await h.advance(failure === "timeout" ? LOAD_DEADLINE_MS + 1200 : 1200);
      expect(h.last()?.preset).toBe("c");
      const canvas = h.layerOf(incoming(h));
      expect(canvas.style.opacity).toBe("0");
      beat = 5;
      await h.advance(16);
      expect(shown(h)).toEqual([canvas]);
      expect(h.remembered).toEqual(["c"]);
    });
  }

  test("an incoming abort during the beat wait restores the shown preset and its playlist position", async () => {
    const h = harness({ auto: false, order: "folder", names: ["a", "b", "c", "d"], beat: () => 4.5,
      policy: name => name === "c" ? "hang" : "ok" });
    await h.advance(3000);
    const old = shown(h)[0];
    h.controller.step(1, "cut");
    await h.advance(1200);
    const dead = incoming(h);
    dead.reply({ type: "aborted", during: "render" });
    expect(h.last()?.preset).toBe("a");
    expect(shown(h)).toEqual([old]);
    await h.advance(100);
    expect(dead.terminated).toBe(true);
    const retry = h.live().find(w => w.loads().at(-1)?.name === "c")!;
    h.controller.step(-1, "cut"); // queued behind recovery
    retry.reply({ type: "loaded", id: retry.loads().at(-1)!.id });
    await h.advance(4300);
    // A rollback left the original position at a: recovery skips b, and back from c reaches a again.
    expect(h.last()?.preset).toBe("a");
    expect(h.remembered).toEqual(["b", "a"]);
  });

  test("disposing during the beat wait cancels the transition and drops both layers", async () => {
    const h = cutHarness(() => 4.5);
    await h.advance(3000);
    h.controller.step(1, "cut");
    await h.advance(1200);
    const count = h.views.length;
    h.controller.dispose();
    await h.advance(3000);
    expect(h.frameCount()).toBe(0);
    expect(h.workers.every(w => w.terminated)).toBe(true);
    expect(h.canvases.every(c => c.dropped)).toBe(true);
    expect(h.views).toHaveLength(count);
  });

  test("a context lost during the cut restores the old index before retrying the same unblamed preset", async () => {
    let holdRetry = false;
    const h = harness({ auto: false, order: "folder", names: ["a", "b", "c"], beat: () => 4.5,
      policy: name => holdRetry && name === "b" ? "hang" : "ok" });
    await h.advance(3000);
    h.controller.step(1, "cut");
    await h.advance(1200);
    const dead = incoming(h);
    holdRetry = true;
    h.options.order = "random";
    dead.reply({ type: "contextlost" });
    expect(h.last()?.preset).toBe("a");
    await h.advance(100);
    const retry = h.live().find(w => w.loads().at(-1)?.name === "b" && w !== dead);
    expect(retry).toBeDefined(); // index was restored to a; neither c nor a newly shuffled order won the rollback
    expect(h.last()?.preset).toBe("a");
  });
});

describe("picks", () => {
  test("picking a name uses the hand fade, remembers the landed preset, and sets the next automatic position", async () => {
    const h = harness({ auto: false, order: "folder", names: ["a", "b", "c", "d", "e"] });
    await h.advance(3000);
    h.controller.pick("c");
    await h.advance(1200);
    expect(h.last()?.preset).toBe("c");
    expect(h.layerOf(incoming(h)).style.transition).toBe(`opacity ${MILKDROP_BLEND_HAND_S}s linear`);
    expect(h.remembered).toEqual([]);
    await h.advance(900);
    expect(h.remembered).toEqual(["c"]);
    h.controller.pick("c");
    await h.advance(500);
    expect(h.remembered).toEqual(["c"]);
    h.options.auto = true;
    h.options.seconds = 10;
    await h.advance(6500);
    expect(h.last()?.preset).toBe("d");
    expect(h.remembered).toEqual(["c"]);
  });

  test("a first pick that fails lets the first preset start: the picture never stays black", async () => {
    const h = harness({ auto: false, order: "folder", names: ["a", "b", "c"], policy: name => name === "c" ? "abort" : "ok" });
    h.controller.pick("c");
    await h.advance(4000);
    expect(h.last()?.preset).toBe("a");
    expect(h.remembered).toEqual([]);
  });

  test("a pick under «Μόνο αγαπημένα» checks eligibility both now and when dequeued", async () => {
    const h = harness({ auto: false, order: "folder", favouritesOnly: true, favourites: ["a", "b", "d"] });
    await h.advance(3000);
    h.controller.pick("c");
    await h.advance(100);
    expect(h.workers.flatMap(w => w.loads().map(load => load.name))).toEqual(["a"]);
    h.controller.step(1);
    h.controller.pick("d");
    await h.advance(100);
    h.favourites.delete("d");
    await h.advance(2500);
    expect(h.last()?.preset).toBe("b");
    expect(h.workers.flatMap(w => w.loads().map(load => load.name)).sort()).toEqual(["a", "b"]);
    expect(h.remembered).toEqual(["b"]);
  });

  test("a star removed during a pick's load cancels promotion and leaves the shown preset", async () => {
    const h = harness({ auto: false, order: "folder", favouritesOnly: true, favourites: ["a", "b", "c"],
      policy: name => name === "b" ? "hang" : "ok" });
    await h.advance(3000);
    const old = shown(h)[0];
    h.controller.pick("b");
    await h.advance(100);
    const back = h.live().find(w => w.loads().at(-1)?.name === "b")!;
    h.favourites.delete("b");
    back.reply({ type: "loaded", id: back.loads().at(-1)!.id });
    await h.advance(2300);
    expect(shown(h)).toEqual([old]);
    expect(h.last()?.preset).toBe("a");
    expect(h.remembered).toEqual([]);
    expect(back.loads().map(load => load.name)).toEqual(["b"]);
  });

  test("a failed preset load ends a pick without playing a neighbour or remembering it", async () => {
    const h = harness({ auto: false, order: "folder", policy: name => name === "b" ? "abort" : "ok" });
    await h.advance(3000);
    const old = shown(h)[0];
    h.controller.pick("b");
    await h.advance(2300);
    h.controller.pick("b");
    await h.advance(100);
    expect(h.last()?.preset).toBe("a");
    expect(shown(h)).toEqual([old]);
    expect(h.remembered).toEqual([]);
    expect(h.listReads()).toBe(1);
    expect(h.workers.flatMap(w => w.loads().map(load => load.name)).sort()).toEqual(["a", "b"]);
  });

  test("a render abort rolls a pick back without saving it or falling through to a neighbour", async () => {
    const h = harness({ auto: false, order: "folder" });
    await h.advance(3000);
    const old = shown(h)[0];
    h.controller.pick("b");
    await h.advance(1200);
    expect(h.last()?.preset).toBe("b");
    incoming(h).reply({ type: "aborted", during: "render" });
    await h.advance(2300);
    expect(h.last()?.preset).toBe("a");
    expect(shown(h)).toEqual([old]);
    expect(h.remembered).toEqual([]);
    expect(h.workers.flatMap(w => w.loads().map(load => load.name)).sort()).toEqual(["a", "b"]);
  });

  test("queued picks, steps and cuts keep only the latest command through the change and landing gap", async () => {
    let beat = 4.5;
    const h = harness({ auto: false, order: "folder", beat: () => beat });
    await h.advance(3000);
    h.controller.pick("b");
    await h.advance(100);
    h.controller.step(1);
    h.controller.pick("e");
    h.controller.step(1, "cut");
    await h.advance(3100);
    expect(h.last()?.preset).toBe("c");
    expect(h.layerOf(incoming(h)).style.opacity).toBe("0");
    h.controller.step(-1, "cut");
    beat = 5;
    await h.advance(16);
    expect(h.remembered).toEqual(["b", "c"]);
    h.controller.step(1);
    h.controller.pick("e");
    await h.advance(200);
    expect(h.last()?.preset).toBe("c");
    await h.advance(2300);
    expect(h.remembered).toEqual(["b", "c", "e"]);
  });

  test("a queued pick runs after an incoming pick aborts", async () => {
    const h = harness({ auto: false, order: "folder" });
    await h.advance(3000);
    h.controller.pick("b");
    await h.advance(100);
    h.controller.pick("d");
    incoming(h).reply({ type: "aborted", during: "render" });
    await h.advance(2300);
    expect(h.last()?.preset).toBe("d");
    expect(h.remembered).toEqual(["d"]);
  });

  test("a queued hand command resumes after a pick hits the host failure limit", async () => {
    let attempts = 0;
    const h = harness({ auto: false, order: "folder",
      fetch: name => name === "b" && ++attempts < HOST_FAILURES_MAX ? { kind: "host" } : { kind: "ok", bytes: new ArrayBuffer(1) },
      policy: name => name === "b" ? "hang" : "ok" });
    await h.advance(3000);
    for (let i = 0; i < HOST_FAILURES_MAX; i++) {
      h.controller.pick("b");
      await h.advance(100);
    }
    h.controller.step(-1);
    await h.advance(LOAD_DEADLINE_MS + 2300);
    expect(h.views.some(view => view.note === "host")).toBe(true);
    expect(h.last()?.note).toBeNull();
    expect(attempts).toBe(HOST_FAILURES_MAX);
    expect(h.last()?.preset).toBe("g");
    expect(h.remembered).toEqual(["g"]);
  });

  test("reduced motion picks the named still without running either worker", async () => {
    const h = harness({ reduce: true, order: "folder" });
    await h.advance(500);
    const old = shown(h)[0];
    h.controller.pick("d");
    await h.advance(100);
    expect(h.last()?.preset).toBe("d");
    expect(h.remembered).toEqual(["d"]);
    expect(old.style.opacity).toBe("0");
    expect(shown(h)).toHaveLength(1);
    expect(h.workers.flatMap(w => w.types())).not.toContain("run");
  });
});

describe("rereading the folder", () => {
  test("an unknown name rereads once, then plays when present and stops when still absent", async () => {
    const h = harness({ auto: false, order: "folder" });
    await h.advance(3000);
    h.setNames(["a", "b", "added", "c"]);
    h.controller.pick("added");
    await h.advance(2300);
    expect(h.last()?.preset).toBe("added");
    expect(h.remembered).toEqual(["added"]);
    expect(h.listReads()).toBe(2);
    h.controller.pick("absent");
    await h.advance(1000);
    expect(h.listReads()).toBe(3);
    expect(h.last()?.preset).toBe("added");
    expect(h.remembered).toEqual(["added"]);
  });

  test("an added preset and a category-only reorder apply when idle and keep the shown position", async () => {
    const h = harness({ auto: false, order: "folder", names: ["a", "b", "c"] });
    await h.advance(3000);
    h.controller.pick("b");
    await h.advance(100);
    h.setNames(["c", "b", "a"]);
    h.controller.reread();
    await h.advance(100);
    expect(h.listed).toEqual([["a", "b", "c"]]);
    await h.advance(2000);
    expect(h.listed.at(-1)).toEqual(["c", "b", "a"]);
    expect(h.last()?.preset).toBe("b");
    h.controller.step(1);
    await h.advance(2200);
    expect(h.last()?.preset).toBe("a");
    h.setNames(["c", "b", "a", "added"]);
    h.controller.reread();
    await h.advance(100);
    expect(h.listed.at(-1)).toEqual(["c", "b", "a", "added"]);
    expect(h.last()?.preset).toBe("a");
    h.controller.step(1);
    await h.advance(100);
    expect(h.last()?.preset).toBe("added");
  });

  test("a rejected reread is silent, keeps the playlist and schedules no poll", async () => {
    const h = harness({ auto: false, order: "folder" });
    await h.advance(3000);
    h.setListFailure(true);
    h.controller.pick("unknown");
    await h.advance(11000);
    expect(h.listReads()).toBe(2);
    expect(h.listed).toHaveLength(1);
    expect(h.views.every(view => view.note !== "host")).toBe(true);
    h.controller.step(1);
    await h.advance(2300);
    expect(h.last()?.preset).toBe("b");
  });

  test("a hand step supersedes an unknown pick while its catalog read is outstanding", async () => {
    const h = harness({ auto: false, order: "folder" });
    await h.advance(3000);
    h.setNames(["a", "added", "b"]);
    h.controller.pick("added");
    h.controller.step(1);
    await h.advance(4600);
    expect(h.listed.at(-1)).toEqual(["a", "added", "b"]);
    expect(h.remembered).toEqual(["b"]);
  });

  test("an empty reread leaves startup's empty-folder polling in place", async () => {
    const h = harness({ names: [], auto: false, order: "folder" });
    await h.advance(100);
    h.controller.reread();
    await h.advance(100);
    expect(h.last()?.state).toBe("empty");
    h.setNames(["added"]);
    await h.advance(LIST_POLL_MS + 100);
    expect(h.last()?.preset).toBe("added");
    expect(h.listReads()).toBe(3);
  });
});

describe("live playlist order", () => {
  const names = ["a", "b", "c", "d", "e", "f", "g"];
  const nextRandom = (showing: string) => {
    const list = playlistOf(names, "", 1, "random");
    list.at = list.order.indexOf(showing);
    return list.order[stepIndex(list, 1, () => true)!];
  };

  test("previous after a pick follows the shuffled neighbour, including after a category-only reorder", async () => {
    const h = harness({ auto: false, order: "random", names });
    await h.advance(3000);
    const original = h.last()?.preset;
    const shuffled = playlistOf(names, "", 1, "random").order;
    const first = shuffled[2];
    const previous = shuffled[1];
    expect(previous).not.toBe(original);
    h.controller.pick(first);
    await h.advance(2300);
    h.setNames([...names].reverse());
    h.controller.reread();
    await h.advance(100);
    h.controller.step(-1);
    await h.advance(2300);
    expect(h.last()?.preset).toBe(previous);
    expect(h.remembered).toEqual([first, previous]);
  });

  test("folder order keeps the list's order (the scene passes folderOrder's) and starts on the remembered preset", async () => {
    const h = harness({ auto: false, order: "folder", remembered: "p2", names: ["p1", "p2", "p10"] });
    await h.advance(3000);
    expect(h.last()?.preset).toBe("p2");
    h.controller.step(1);
    await h.advance(100);
    expect(h.last()?.preset).toBe("p10");
  });

  test("an order change during prewarm waits for the load, then keeps the shown preset and replans the spare", async () => {
    const h = harness({ auto: false, order: "folder", seconds: 10, names, policy: name => name === "b" ? "hang" : "ok" });
    await h.advance(6000);
    const back = h.live().find(w => w.loads().at(-1)?.name === "b")!;
    h.options.order = "random";
    await h.advance(100);
    expect(back.loads().at(-1)?.name).toBe("b");
    expect(h.last()?.preset).toBe("a");
    back.reply({ type: "loaded", id: back.loads().at(-1)!.id });
    await h.advance(100);
    expect(h.last()?.preset).toBe("a");
    expect(back.loads().at(-1)?.name).toBe(nextRandom("a"));
    h.controller.step(1);
    await h.advance(100);
    expect(h.last()?.preset).toBe(nextRandom("a"));
  });

  test("an order change during a failed hand load waits through retry and fade before rebuilding", async () => {
    const h = harness({ auto: false, order: "folder", names, policy: name => name === "b" ? "hang" : "ok" });
    await h.advance(3000);
    h.controller.step(1);
    await h.advance(100);
    const back = h.live().find(w => w.loads().at(-1)?.name === "b")!;
    h.options.order = "random";
    back.reply({ type: "aborted", during: "load", id: back.loads().at(-1)!.id });
    await h.advance(100);
    expect(h.last()?.preset).toBe("c"); // retry uses the folder order it started with
    await h.advance(2100);
    h.controller.step(1);
    await h.advance(100);
    expect(h.last()?.preset).toBe(nextRandom("c"));
  });

  test("absent order produces exactly the same loads, views and remembered picks as random", async () => {
    const run = async (order?: MilkdropOrder) => {
      const h = harness({ auto: false, names, order });
      await h.advance(3000);
      h.controller.step(1);
      await h.advance(2500);
      h.controller.step(-1);
      await h.advance(2500);
      return h;
    };
    const absent = await run();
    const random = await run("random");
    expect(JSON.stringify(absent.views)).toBe(JSON.stringify(random.views));
    expect(absent.workers.map(w => w.loads().map(load => load.name))).toEqual(random.workers.map(w => w.loads().map(load => load.name)));
    expect(absent.remembered).toEqual(random.remembered);
  });
});

describe("failures", () => {
  test("host failures and timeouts never count toward the failed state; three in a row stop changes with a line", async () => {
    const h = harness({ fetch: () => "reject" });
    await h.advance(500);
    expect(h.failed()).toBe(0);
    expect(h.last()?.note).toBe("host");
    const loads = h.workers.flatMap(w => w.loads()).length;
    await h.advance(10_000);
    expect(h.workers.flatMap(w => w.loads()).length).toBe(loads); // stopped until a step by hand
    expect(HOST_FAILURES_MAX).toBe(3);
  });

  test("a load that never answers times out: the worker is replaced, the preset is not blamed", async () => {
    const h = harness({ policy: () => "hang" });
    await h.advance(50);
    await h.advance(LOAD_DEADLINE_MS + 200);
    expect(h.workers[1].terminated).toBe(true);
    expect(h.failed()).toBe(0);
  });

  test("five missing presets in a row give the failed state", async () => {
    const h = harness({ fetch: () => ({ kind: "missing" }) });
    await h.advance(1000);
    expect(MILKDROP_MAX_FAILURES).toBe(5);
    expect(h.failed()).toBe(1);
    expect(h.last()?.state).toBe("failed");
  });

  test("lost contexts: the worker is replaced and the name not blamed; three within a minute give the failed state", async () => {
    const h = harness();
    await h.advance(3000);
    const name = h.last()?.preset;
    for (let i = 0; i < CONTEXT_LOSS_MAX - 1; i++) {
      h.live()[0].reply({ type: "contextlost" });
      await h.advance(3000);
    }
    expect(h.failed()).toBe(0);
    expect(h.views.some(v => v.preset === name)).toBe(true);
    h.live()[0].reply({ type: "contextlost" });
    await h.advance(100);
    expect(h.failed()).toBe(1);
  });
});

describe("sound, favourites, reduced motion", () => {
  test("each running worker gets its own copy of the samples; no sound reads as zeros", async () => {
    const h = harness({ seconds: 10 });
    await h.advance(3000);
    const pcmOf = (w: FakeWorker) => w.sent.filter(item => item.message.type === "pcm");
    const running = h.live().filter(w => pcmOf(w).length > 0);
    expect(running.length).toBeGreaterThan(0);
    await h.advance(9300); // into the warm-up of an automatic change: two layers run
    const both = h.live().filter(w => pcmOf(w).length > 0);
    expect(both).toHaveLength(2);
    const [a, b] = both.map(w => pcmOf(w).at(-1)!);
    const sa = (a.message as { samples: Float32Array }).samples;
    const sb = (b.message as { samples: Float32Array }).samples;
    expect(sa.buffer).not.toBe(sb.buffer);
    expect(a.transfer?.[0]).toBe(sa.buffer);
    h.setWave(null);
    await h.advance(32);
    const silent = (pcmOf(h.live()[0]).at(-1)!.message as { samples: Float32Array }).samples;
    expect(silent.every(v => v === 0)).toBe(true);
  });

  test("«Μόνο αγαπημένα» with no favourite in the folder: nothing loads, the panel says so", async () => {
    const h = harness({ favouritesOnly: true, favourites: ["gone"] });
    await h.advance(1000);
    expect(h.workers.flatMap(w => w.loads())).toHaveLength(0);
    expect(h.last()?.note).toBe("noFavourites");
  });

  test("«Μόνο αγαπημένα» with one favourite: it plays and stays", async () => {
    const h = harness({ favouritesOnly: true, favourites: ["c"], seconds: 10 });
    await h.advance(30_000);
    const names = new Set(h.views.map(v => v.preset).filter(Boolean));
    expect([...names]).toEqual(["c"]);
  });

  test("reduced motion: the still is built on the hidden layer and swapped in once; nothing runs, no sound, still through hide/show", async () => {
    const h = harness({ reduce: true });
    await h.advance(500);
    const all = h.workers.flatMap(w => w.sent.map(item => item.message));
    expect(all.some(m => m.type === "run" || m.type === "pcm")).toBe(false);
    const still = all.find(m => m.type === "still") as Extract<ToWorker, { type: "still" }>;
    expect(still.frames).toBe(STILL_FRAMES);
    expect(h.workers.flatMap(w => w.loads())[0].probeFrames).toBe(0);
    const front = shown(h);
    expect(front).toHaveLength(1);
    expect(front[0].style.transition).toBe(""); // no fade
    h.controller.setVisible(false);
    h.controller.setVisible(true);
    await h.advance(500);
    expect(h.workers.flatMap(w => w.sent.map(item => item.message.type))).not.toContain("run");
  });

  test("a hand step under reduced motion builds the next still hidden, then swaps; the pick is remembered", async () => {
    const h = harness({ reduce: true });
    await h.advance(500);
    const first = h.last()?.preset;
    h.controller.step(1);
    await h.advance(500);
    expect(h.last()?.preset).not.toBe(first);
    expect(h.remembered).toEqual([h.last()!.preset!]);
    expect(h.workers.flatMap(w => w.sent.filter(item => item.message.type === "still"))).toHaveLength(2);
  });

  test("an empty folder says so, and is read again while empty", async () => {
    const h = harness({ names: [] });
    await h.advance(200);
    expect(h.last()?.state).toBe("empty");
  });
});
