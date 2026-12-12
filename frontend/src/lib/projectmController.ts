// «Οπτικά» › MilkDrop: the controller of two projectM layers (A/B), with its canvases, workers, network and clock injected,
// so every rule here runs under bun test against fakes (tests/projectmController.test.ts). The scene
// (components/visuals/MilkDropScene.tsx) is a thin shell over it.
//
// One layer shows (opacity 1), the other waits under it (opacity 0): the spare. The spare loads the next preset a few
// seconds early and draws its probe frames inside the load message (a preset that aborts the module does so there, off
// screen), then waits paused. A change moves the spare on top, runs it on live sound for SPARE_WARM_S while it is still
// transparent (projectM's bass jumps on the first frames of sound), then fades it in over the shown layer, which stays at
// full opacity under it. The old layer is then paused, cleared to 0 and sent under: it is the next spare. Every timer
// counts visible time only (the page clock stops while the page is hidden).
import {
  CONTEXT_LOSS_MAX, CONTEXT_LOSS_WINDOW_MS, CUT_BEAT_WAIT_MS, HOST_FAILURES_MAX, INIT_DEADLINE_MS, LIST_POLL_MS, LOAD_DEADLINE_MS,
  MILKDROP_BLEND_AUTO_S, MILKDROP_BLEND_HAND_S, MILKDROP_MAX_FAILURES, MILKDROP_STEP_GAP_MS, PCM_SAMPLES, PREWARM_S,
  PROBE_FRAMES, SPARE_WARM_S, STILL_FPS, STILL_FRAMES, eligibleFavourites, pcmMessages, playlistOf, stepIndex,
  type FromWorker, type MilkdropNote, type MilkdropOrder, type MilkdropStep, type MilkdropTexture, type MilkdropView, type Playlist, type PresetFailure, type ToWorker,
} from "./projectm";

export interface WorkerLike {
  postMessage(message: ToWorker, transfer?: Transferable[]): void;
  terminate(): void;
  onmessage: ((event: { data: FromWorker }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onmessageerror: ((event: unknown) => void) | null;
}

export interface CanvasLike {
  style: { opacity: string; zIndex: string; transition: string };
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  transferControlToOffscreen(): OffscreenCanvas;
}

export type PresetFetch = { kind: "ok"; bytes: ArrayBuffer } | { kind: "missing" } | { kind: "host" };

export interface ControllerDeps {
  /** A new `<canvas>` element, already in the scene's box (an element hands its OffscreenCanvas over once). */
  makeCanvas(): CanvasLike;
  /** Takes a canvas out of the box. */
  dropCanvas(canvas: CanvasLike): void;
  makeWorker(): WorkerLike;
  /** The folder's preset names (GET /api/milkdrop/presets); rejects when the backend does not answer. */
  list(): Promise<string[]>;
  /** The images presets may name, read once before the first load; none when they cannot be read. */
  textures(): Promise<MilkdropTexture[]>;
  fetchPreset(name: string): Promise<PresetFetch>;
  /** The master's newest samples as floats (−1..1), or null for silence. */
  wave(): Float32Array | null;
  /** The playing transport's beat, or null when no beat is known. */
  beat?(): number | null;
  /** One page frame (requestAnimationFrame); returns its cancel. */
  frame(callback: (t: number) => void): () => void;
  /** The drawing buffer's size now. */
  size(): { width: number; height: number };
  publish(view: MilkdropView): void;
  /** A preset picked by hand reached the screen. */
  remember(name: string): void;
  favourites(): ReadonlySet<string>;
  /** The panel's switches, read live. */
  options(): { auto: boolean; favouritesOnly: boolean; seconds: number; order?: MilkdropOrder };
  /** The scene gave up: the shell throws to its error boundary. */
  failed(): void;
  /** The names the folder holds, for the panel; null while unknown. */
  listed?(names: string[] | null): void;
  settings: { fps: number; reduce: boolean; remembered: string; seed: number; hidden: boolean };
}

export interface Controller {
  step(dir: 1 | -1, how?: MilkdropStep): void;
  pick(name: string): void;
  reread(): void;
  resize(): void;
  setVisible(visible: boolean): void;
  dispose(): void;
}

interface Pending { id: number; kind: "load" | "still"; name: string; timer: number }
interface Layer {
  canvas: CanvasLike;
  worker: WorkerLike;
  ready: boolean;
  dead: boolean;
  /** The preset loaded and probed on this layer. */
  preset: string | null;
  /** The images were handed to this layer's worker. */
  textured: boolean;
  /** A still of `preset` at `size` is drawn (reduced motion). */
  stilled: boolean;
  running: boolean;
  pending: Pending | null;
  size: { width: number; height: number };
  initTimer: number;
}
interface Want { index: number; dir: 1 | -1; hand: boolean; how: MilkdropStep; skip: Set<string>; pick?: boolean; /** The shown picture froze: the short fade. */ quick?: boolean }
type Command = { kind: "step"; dir: 1 | -1; how: MilkdropStep } | { kind: "pick"; name: string };

export function createProjectmController(deps: ControllerDeps): Controller {
  const { fps, reduce } = deps.settings;
  // «Χρόνος ανά preset» is the whole round: the clock starts when a fade ends, so the next change's warm-up and fade come
  // out of it (10 s measured 13.7 s before). The shortest choice, 10 s, leaves 6.3.
  const roundSeconds = () => deps.options().seconds - SPARE_WARM_S - MILKDROP_BLEND_AUTO_S;
  let alive = true;
  let sceneFailed = false;
  let visible = !deps.settings.hidden;
  let visibleMs = 0;
  let lastT: number | null = null;
  let cancelFrame: (() => void) | null = null;
  let nextId = 1;

  // Visible-time timers.
  let timers: { id: number; at: number; fn: () => void }[] = [];
  const after = (ms: number, fn: () => void): number => {
    const id = nextId++;
    timers.push({ id, at: visibleMs + ms, fn });
    return id;
  };
  const cancel = (id: number) => { timers = timers.filter(timer => timer.id !== id); };

  let names: string[] | null = null;
  let textures: MilkdropTexture[] = [];
  const texturesRead = deps.textures().then(found => { textures = found; }, () => { /* the presets play without them */ });
  let list: Playlist = { order: [], at: -1 };
  let order = deps.options().order ?? "random";
  const broken = new Set<string>();
  let failures = 0;
  let hostStreak = 0;
  let hostStop = false;
  const losses: number[] = [];

  let want: Want | null = null;
  let queued: Command | null = null;
  let gapTimer = 0;
  let lastLanding = -Infinity;
  let phase: "idle" | "warming" | "fading" | "cutting" = "idle";
  let cutBeat: number | null = null;
  let cutStarted = 0;
  let incoming: Layer | null = null;
  let incomingName: string | null = null;
  let incomingPick = false;
  /** What showed before the change under way, put back when the incoming layer fails. */
  let before: { at: number; showing: string | null } = { at: -1, showing: null };
  let changeTimer = 0;
  let showing: string | null = null;
  let drawn = 0;
  let pollTimer = 0;
  let rereadId = 0;
  let startupReadSuperseded = false;
  let pickAfterRead: string | null = null;
  let pendingList: { names: string[]; pick: string | null } | null = null;

  const layers: Layer[] = [];
  let front: Layer;

  const spare = () => (layers[0] === front ? layers[1] : layers[0]);

  // ---- views ----
  const note = (): MilkdropNote => {
    if (hostStop) return "host";
    if (names && names.length > 0 && deps.options().favouritesOnly && eligibleFavourites(names, deps.favourites()).length === 0) return "noFavourites";
    return null;
  };
  const publish = () => {
    if (!alive || sceneFailed) return;
    if (!showing && names?.length === 0) { deps.publish({ preset: null, state: "empty", note: null }); return; }
    deps.publish({ preset: showing, state: showing || (names && note()) ? "ready" : "loading", note: note() });
  };
  const fail = () => {
    if (!alive || sceneFailed) return;
    sceneFailed = true;
    deps.publish({ preset: null, state: "failed", note: null });
    stopAll();
    deps.failed();
  };

  const eligible = (name: string) =>
    !broken.has(name) && (!deps.options().favouritesOnly || deps.favourites().has(name));

  // ---- layers ----
  const post = (layer: Layer, message: ToWorker, transfer: Transferable[] = []) => {
    if (layer.dead) return;
    try { layer.worker.postMessage(message, transfer); } catch { /* the worker went */ }
  };

  function makeLayer(z: string): Layer {
    const canvas = deps.makeCanvas();
    canvas.style.opacity = "0";
    canvas.style.zIndex = z;
    canvas.style.transition = "";
    canvas.setAttribute("aria-hidden", "true");
    const worker = deps.makeWorker();
    const size = deps.size();
    const layer: Layer = { canvas, worker, ready: false, dead: false, preset: null, textured: false, stilled: false, running: false, pending: null, size, initTimer: 0 };
    worker.onmessage = event => onMessage(layer, event.data);
    worker.onerror = () => onBroken(layer);
    worker.onmessageerror = () => onBroken(layer);
    layer.initTimer = after(INIT_DEADLINE_MS, () => { if (current(layer) && !layer.ready) fail(); });
    let offscreen: OffscreenCanvas;
    try {
      offscreen = canvas.transferControlToOffscreen();
    } catch {
      queueMicrotask(fail);
      return layer;
    }
    worker.postMessage({ type: "init", canvas: offscreen, width: size.width, height: size.height, fps }, [offscreen as unknown as Transferable]);
    return layer;
  }

  const current = (layer: Layer) => alive && layers.includes(layer);

  function destroy(layer: Layer) {
    cancel(layer.initTimer);
    if (layer.pending) cancel(layer.pending.timer);
    layer.pending = null;
    layer.dead = true;
    layer.worker.onmessage = null;
    layer.worker.onerror = null;
    layer.worker.onmessageerror = null;
    try { layer.worker.postMessage({ type: "dispose" }); } catch { /* gone */ }
    layer.worker.terminate();
    deps.dropCanvas(layer.canvas);
  }

  /** A new canvas and worker in this layer's place (an aborted module or a lost context). */
  function replace(layer: Layer) {
    const i = layers.indexOf(layer);
    if (i < 0) return;
    const z = layer.canvas.style.zIndex === "1" ? "1" : "0";
    const wasFront = front === layer;
    destroy(layer);
    const fresh = makeLayer(z);
    layers[i] = fresh;
    if (wasFront) front = fresh;
  }

  function onBroken(layer: Layer) {
    if (!current(layer)) return;
    if (!layer.ready) { fail(); return; }
    lost(layer, false);
  }

  function onMessage(layer: Layer, message: FromWorker) {
    if (!current(layer) || sceneFailed) return;
    switch (message.type) {
      case "ready":
        layer.ready = true;
        cancel(layer.initTimer);
        drive();
        return;
      case "fatal":
        fail();
        return;
      case "contextlost":
        lost(layer, true);
        return;
      case "loaded":
      case "drawn": {
        const pending = layer.pending;
        if (!pending || pending.id !== message.id) return;
        cancel(pending.timer);
        layer.pending = null;
        if (message.type === "loaded") {
          layer.preset = pending.name;
          layer.stilled = false;
          failures = 0;
          hostStreak = 0;
        } else {
          layer.stilled = true;
        }
        drive();
        return;
      }
      case "aborted": {
        if (message.during === "load" || (layer.pending && layer.pending.id === message.id)) {
          const name = layer.pending?.name ?? layer.preset;
          replace(layer);
          if (name) failedPreset(name, "aborted");
          drive();
          return;
        }
        rendering(layer, true);
        return;
      }
    }
  }

  /** A running layer stopped drawing: its module aborted (blamed on its preset) or its context went (not blamed). */
  function rendering(layer: Layer, blamed: boolean) {
    const name = layer === incoming ? incomingName : layer.preset;
    layer.dead = true;
    layer.running = false;
    if (layer === incoming) {
      // The change it was carrying is off: the shown layer stays.
      const wasPick = incomingPick;
      cancel(changeTimer);
      incoming = null;
      incomingName = null;
      incomingPick = false;
      phase = "idle";
      list = { order: list.order, at: before.at };
      showing = before.showing;
      replace(layer);
      if (name && blamed) failedPreset(name, "aborted");
      if (!sceneFailed && !wasPick) wantNext(1, false);
      drive();
      return;
    }
    if (layer === front) {
      if (name && blamed) failedPreset(name, "aborted");
      if (sceneFailed) return;
      // The picture is frozen: change now, to the spare's probed preset when it holds one.
      if (phase === "idle" && !want) {
        const back = spare();
        const ready = back.ready && !back.dead && !back.pending && back.preset !== null && eligible(back.preset);
        const index = ready ? list.order.indexOf(back.preset as string) : -1;
        want = index >= 0 ? { index, dir: 1, hand: false, how: "fade", skip: new Set(), quick: true } : null;
        if (!want) wantNext(1, false);
        if (want) want.quick = true;
      }
      drive();
      return;
    }
    replace(layer);
    if (name && blamed) failedPreset(name, "aborted");
    drive();
  }

  function lost(layer: Layer, counted: boolean) {
    if (counted) {
      losses.push(visibleMs);
      while (losses.length && visibleMs - losses[0] > CONTEXT_LOSS_WINDOW_MS) losses.shift();
      if (losses.length >= CONTEXT_LOSS_MAX) { fail(); return; }
    }
    if (layer.running || layer === incoming || layer === front) { rendering(layer, false); return; }
    replace(layer);
    drive();
  }

  // ---- failures ----
  function failedPreset(name: string, kind: PresetFailure) {
    if (kind === "missing" || kind === "aborted") {
      broken.add(name);
      failures++;
      if (failures >= MILKDROP_MAX_FAILURES) { fail(); return; }
    } else {
      hostStreak++;
      if (hostStreak >= HOST_FAILURES_MAX) {
        hostStop = true;
        want = null;
        publish();
        return;
      }
    }
    if (want && list.order[want.index] === name) {
      if (want.pick) want = null;
      else {
        want.skip.add(name);
        const index = stepIndex(list, want.dir, n => eligible(n) && !want!.skip.has(n));
        if (index === null) want = null;
        else want.index = index;
      }
    }
    publish();
  }

  // ---- what happens next ----
  /** A load or rollback owns indices in the current order until its change has finished. */
  function refreshOrder() {
    if (phase !== "idle" || want || queued || layers.some(layer => !layer.ready || layer.dead || layer.pending)) return;
    const next = deps.options().order ?? "random";
    let rebuild = next !== order;
    const found = pendingList;
    if (!found && !rebuild) return;
    if (found) {
      pendingList = null;
      const previous = names;
      names = found.names;
      if (previous?.length || names.length) {
        startupReadSuperseded = true;
        cancel(pollTimer);
      }
      if (previous === null) hostStop = false;
      if (!rebuild) {
        if (!previous || previous.length !== names.length) rebuild = true;
        else if (next === "folder") rebuild = names.some((name, i) => name !== previous[i]);
        else {
          const members = new Set(previous);
          rebuild = names.some(name => !members.has(name));
        }
      }
      if (found.pick !== null && names.includes(found.pick)) queued = { kind: "pick", name: found.pick };
      deps.listed?.(names);
    }
    if (!names) return;
    if (rebuild) {
      order = next;
      list = playlistOf(names, deps.settings.remembered, deps.settings.seed, order);
    }
    if (showing) list.at = list.order.indexOf(showing);
  }

  function wantNext(dir: 1 | -1, hand: boolean, how: MilkdropStep = "fade") {
    if (!names || names.length === 0) return;
    refreshOrder();
    const index = stepIndex(list, dir, eligible);
    want = index === null ? null : { index, dir, hand, how, skip: new Set() };
  }

  function load(layer: Layer, name: string, probe: boolean) {
    const id = nextId++;
    const timer = after(LOAD_DEADLINE_MS, () => {
      if (!current(layer) || layer.pending?.id !== id) return;
      replace(layer);
      failedPreset(name, "timeout");
      drive();
    });
    layer.pending = { id, kind: "load", name, timer };
    layer.preset = null;
    layer.stilled = false;
    if (!layer.textured && textures.length) post(layer, { type: "textures", textures }); // copied: every worker gets its own
    layer.textured = true;
    const size = deps.size();
    if (size.width !== layer.size.width || size.height !== layer.size.height) {
      layer.size = size;
      post(layer, { type: "size", ...size });
    }
    deps.fetchPreset(name).then(answer => {
      if (!current(layer) || layer.pending?.id !== id || sceneFailed) return;
      if (answer.kind !== "ok") {
        cancel(timer);
        layer.pending = null;
        failedPreset(name, answer.kind);
        drive();
        return;
      }
      post(layer, { type: "load", id, name, bytes: answer.bytes, probeFrames: probe ? PROBE_FRAMES : 0 }, [answer.bytes]);
    }, () => {
      if (!current(layer) || layer.pending?.id !== id) return;
      cancel(timer);
      layer.pending = null;
      failedPreset(name, "host");
      drive();
    });
  }

  function still(layer: Layer, name: string) {
    const id = nextId++;
    const timer = after(LOAD_DEADLINE_MS, () => {
      if (!current(layer) || layer.pending?.id !== id) return;
      replace(layer);
      failedPreset(name, "timeout");
      drive();
    });
    layer.pending = { id, kind: "still", name, timer };
    post(layer, { type: "still", id, frames: STILL_FRAMES, fps: STILL_FPS });
  }

  /** Looks at the state and takes the next step; called whenever something changed. */
  function drive() {
    if (!alive || sceneFailed) return;
    refreshOrder();
    if (names === null) return;
    publish();
    if (phase !== "idle") return;
    if (!want && !gapTimer) drain();
    // A pick waiting for the folder's reread holds back the automatic first preset; once it lands or fails, the first
    // preset starts as usual (a failed first pick never leaves the picture black).
    const pickWaiting = pickAfterRead !== null || (pendingList?.pick ?? null) !== null;
    if (!want && !queued && !hostStop && !showing && !pickWaiting && names.length > 0) wantNext(1, false);
    const back = spare();
    if (back.dead) { replace(back); return; }
    if (!back.ready || back.pending) return;
    if (!want) {
      prewarm(back);
      return;
    }
    const name = list.order[want.index];
    if (!eligible(name)) {
      const rejected = want;
      want = null;
      if (!rejected.pick) wantNext(rejected.dir, rejected.hand, rejected.how);
      drive();
      return;
    }
    if (back.preset !== name) { load(back, name, !reduce); return; }
    if (reduce) {
      if (!back.stilled) { still(back, name); return; }
      swap(back, name);
      return;
    }
    promote(back, name);
  }

  function prewarm(back: Layer) {
    if (reduce || hostStop || !showing || !visible) return;
    if (drawn < Math.max(1, roundSeconds() - PREWARM_S) * 1000) return;
    const index = stepIndex(list, 1, eligible);
    if (index === null) return;
    const name = list.order[index];
    if (back.preset !== name) load(back, name, true);
  }

  /** Reduced motion: the still drawn on the hidden layer takes the shown one's place at once. */
  function swap(back: Layer, name: string) {
    const old = front;
    land(name);
    back.canvas.style.opacity = "1";
    back.canvas.style.zIndex = "1";
    back.canvas.removeAttribute("aria-hidden");
    old.canvas.style.opacity = "0";
    old.canvas.style.zIndex = "0";
    old.canvas.setAttribute("aria-hidden", "true");
    front = back;
    settled();
  }

  function land(name: string, deferRemember = false) {
    const hand = want?.hand ?? false;
    list = { order: list.order, at: want ? want.index : list.at };
    want = null;
    showing = name;
    if (hand && !deferRemember) deps.remember(name);
    publish();
  }

  function promote(back: Layer, name: string) {
    const cut = want?.hand && want.how === "cut";
    const blend = want?.hand || want?.quick || !showing ? MILKDROP_BLEND_HAND_S : MILKDROP_BLEND_AUTO_S;
    before = { at: list.at, showing };
    incoming = back;
    incomingName = name;
    incomingPick = want?.pick === true;
    phase = "warming";
    land(name, incomingPick);
    back.canvas.style.transition = "";
    back.canvas.style.zIndex = "2";
    back.running = true;
    post(back, { type: "run", fps });
    changeTimer = after(SPARE_WARM_S * 1000, () => {
      if (cut) {
        phase = "cutting";
        cutBeat = null;
        cutStarted = visibleMs;
      } else fade(back, blend);
    });
  }

  function cutFrame() {
    if (phase !== "cutting" || !incoming) return;
    const beat = deps.beat?.() ?? null;
    const crossed = beat !== null && cutBeat !== null && (beat < cutBeat || Math.floor(beat) > Math.floor(cutBeat));
    if (beat === null || crossed || visibleMs - cutStarted >= CUT_BEAT_WAIT_MS) {
      const layer = incoming;
      fade(layer, 0);
      settle(layer);
    } else cutBeat = beat;
  }

  function fade(layer: Layer, blend: number) {
    if (!current(layer) || incoming !== layer) return;
    phase = "fading";
    layer.canvas.removeAttribute("aria-hidden");
    layer.canvas.style.transition = `opacity ${blend}s linear`;
    layer.canvas.style.opacity = "1";
    changeTimer = after(blend * 1000, () => settle(layer));
  }

  /** The fade ended (or the page hid during it): the incoming layer is the shown one. */
  function settle(layer: Layer) {
    if (!current(layer) || incoming !== layer) return;
    cancel(changeTimer);
    const old = front;
    layer.canvas.style.transition = "";
    layer.canvas.style.opacity = "1";
    layer.canvas.style.zIndex = "1";
    layer.canvas.removeAttribute("aria-hidden");
    if (old !== layer) {
      old.running = false;
      post(old, { type: "pause" });
      old.canvas.style.transition = "";
      old.canvas.style.opacity = "0";
      old.canvas.style.zIndex = "0";
      old.canvas.setAttribute("aria-hidden", "true");
    }
    front = layer;
    if (incomingPick && incomingName !== null) deps.remember(incomingName);
    incoming = null;
    incomingName = null;
    incomingPick = false;
    phase = "idle";
    settled();
  }

  function settled() {
    lastLanding = visibleMs;
    drawn = 0;
    drain();
    drive();
  }

  // ---- hand commands ----
  function submit(command: Command) {
    if (!alive || sceneFailed || (command.kind === "step" && !names?.length)) return;
    pickAfterRead = null;
    if (pendingList) pendingList.pick = null;
    refreshOrder();
    queued = null;
    dispatch(command);
    drive();
  }

  function drain() {
    const command = queued;
    queued = null;
    if (command) dispatch(command);
  }

  function dispatch(command: Command) {
    if (hostStop) { hostStop = false; hostStreak = 0; publish(); }
    if (want || phase !== "idle") { queued = command; return; }
    const wait = lastLanding + MILKDROP_STEP_GAP_MS - visibleMs;
    if (wait > 0) {
      queued = command;
      if (!gapTimer) {
        gapTimer = after(wait, () => {
          gapTimer = 0;
          if (!want && phase === "idle") drive();
        });
      }
      return;
    }
    if (command.kind === "step") {
      wantNext(command.dir, true, command.how);
      return;
    }
    const { name } = command;
    if (!eligible(name) || name === showing) return;
    const index = list.order.indexOf(name);
    if (index < 0) {
      pickAfterRead = name;
      reread();
      return;
    }
    want = { index, dir: 1, hand: true, how: "fade", skip: new Set(), pick: true };
  }

  // ---- the page frame ----
  const pcm = new Float32Array(PCM_SAMPLES);
  function tick(t: number) {
    cancelFrame = null;
    if (!alive || sceneFailed || !visible) return;
    const dt = lastT === null ? 0 : Math.min(1000, Math.max(0, t - lastT));
    lastT = t;
    visibleMs += dt;
    if (!reduce && showing && phase === "idle") drawn += dt;
    // Timers that are due, in order.
    for (;;) {
      const due = timers.filter(timer => timer.at <= visibleMs).sort((a, b) => a.at - b.at)[0];
      if (!due || !alive || sceneFailed) break;
      cancel(due.id);
      due.fn();
    }
    if (!alive || sceneFailed) return;
    cutFrame();
    if (!reduce) {
      const running = layers.filter(layer => layer.running && layer.ready && !layer.dead);
      if (running.length) {
        const samples = deps.wave() ?? pcm.fill(0);
        const messages = pcmMessages(samples, running.length);
        running.forEach((layer, i) => post(layer, messages[i].message, messages[i].transfer));
      }
      if (deps.options().auto && !hostStop && showing && phase === "idle" && !want && !queued && drawn >= roundSeconds() * 1000) {
        wantNext(1, false);
        if (!want) drawn = 0; // nothing else to play: look again after another period
      }
    }
    drive();
    cancelFrame = deps.frame(tick);
  }

  function startFrames() {
    if (cancelFrame || !alive || sceneFailed || !visible) return;
    lastT = null;
    cancelFrame = deps.frame(tick);
  }

  function stopAll() {
    cancelFrame?.();
    cancelFrame = null;
    timers = [];
  }

  // ---- the folder ----
  function reread() {
    if (!alive || sceneFailed) return;
    const id = ++rereadId;
    Promise.all([deps.list(), texturesRead]).then(([found]) => {
      if (!alive || sceneFailed || id !== rereadId) return;
      pendingList = { names: found, pick: pickAfterRead };
      pickAfterRead = null;
      drive();
    }, () => {
      if (id === rereadId) pickAfterRead = null;
    });
  }

  function readList() {
    Promise.all([deps.list(), texturesRead]).then(([found]) => {
      if (!alive || sceneFailed || startupReadSuperseded || pendingList?.names.length) return;
      deps.listed?.(found);
      if (found.length === 0) {
        names = [];
        publish();
        pollTimer = after(LIST_POLL_MS, readList);
        return;
      }
      names = found;
      order = deps.options().order ?? "random";
      list = playlistOf(found, deps.settings.remembered, deps.settings.seed, order);
      drive();
    }, () => {
      if (!alive || sceneFailed || startupReadSuperseded || pendingList?.names.length) return;
      hostStop = true;
      names = names ?? null;
      deps.publish({ preset: showing, state: showing ? "ready" : "loading", note: "host" });
      pollTimer = after(LIST_POLL_MS, () => { hostStop = false; readList(); });
    });
  }

  // ---- start ----
  layers.push(makeLayer("1"), makeLayer("0"));
  front = layers[0];
  deps.publish({ preset: null, state: "loading", note: null });
  readList();
  startFrames();

  return {
    step(dir, how = "fade") { submit({ kind: "step", dir, how }); },
    pick(name) { submit({ kind: "pick", name }); },
    reread,
    resize() {
      if (!alive || sceneFailed) return;
      const size = deps.size();
      if (reduce) {
        // The shown still keeps its size (CSS stretches it); a new still is built on the hidden layer, then swapped in.
        const back = spare();
        if (back.ready && !back.dead) { back.size = size; back.preset = null; post(back, { type: "size", ...size }); }
        if (showing && !want) {
          const index = list.order.indexOf(showing);
          if (index >= 0) want = { index, dir: 1, hand: false, how: "fade", skip: new Set() };
        }
        drive();
        return;
      }
      for (const layer of layers) {
        if (!layer.ready || layer.dead) continue;
        if (layer.size.width === size.width && layer.size.height === size.height) continue;
        layer.size = size;
        post(layer, { type: "size", ...size });
      }
    },
    setVisible(next) {
      if (!alive || sceneFailed || next === visible) return;
      visible = next;
      if (!next) {
        cancelFrame?.();
        cancelFrame = null;
        if (incoming) {
          const layer = incoming;
          if (phase === "warming") {
            layer.canvas.removeAttribute("aria-hidden");
          }
          settle(layer);
        }
        for (const layer of layers) if (layer.running) post(layer, { type: "pause" });
        return;
      }
      if (!reduce && front.running) post(front, { type: "run", fps });
      startFrames();
    },
    dispose() {
      if (!alive) return;
      alive = false;
      stopAll();
      incoming = null;
      incomingName = null;
      want = null;
      queued = null;
      phase = "idle";
      cancel(pollTimer);
      for (const layer of layers) destroy(layer);
      layers.length = 0;
    },
  };
}
