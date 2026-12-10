// CrateMind «Οπτικά» › MilkDrop: projectM 4.1.8 (our own WebAssembly build, frontend/projectm-source/) in a classic
// worker, drawing on the OffscreenCanvas its page transferred. The protocol is frontend/src/lib/projectm.ts; every decision
// (what to load, when to fade, what failed) is the page's. This file only carries out messages.
//
// The glue is not an ES module, so it is loaded with importScripts (same origin; the page's CSP allows 'self' and
// 'wasm-unsafe-eval'). Preset and texture bytes go through the module's heap (_malloc, HEAPU8, _free), never through a
// string argument on the stack. A call that fails answers a code; a trap still throws, and both end this worker.
"use strict";
importScripts("projectm.js");

/** Samples handed to projectM per frame (the page's analyser reads; projectM keeps its own 576-sample ring). */
const SAMPLES = 1024;

// projectM 4.1.8 reads time only through performance.now(). Frames drawn inside one message (a probe, a still) advance a
// virtual clock by 1/fps each; afterwards the clock keeps running from there, never backwards.
const realNow = performance.now.bind(performance);
let offset = 0;
let virtual = null;
performance.now = () => (virtual === null ? realNow() + offset : virtual);

let M = null;
let canvas = null;
let pcmPtr = 0;
let fps = 30;
let dead = false;
let loop = null;
/** The newest samples from the page; silence until the first. */
const live = new Float32Array(SAMPLES);
const quiet = new Float32Array(SAMPLES);

const post = (message) => self.postMessage(message);

/** Bytes into the heap with a NUL after them; the pointer is the caller's to free. */
function inHeap(bytes) {
  const ptr = M._malloc(bytes.length + 1);
  if (!ptr) throw new Error("out of memory");
  const heap = M.HEAPU8; // read after _malloc: the memory may have grown
  heap.set(bytes, ptr);
  heap[ptr + bytes.length] = 0;
  return ptr;
}

function render(samples) {
  new Float32Array(M.HEAPU8.buffer, pcmPtr, SAMPLES).set(samples);
  M._pm_pcm(pcmPtr, SAMPLES);
  if (M._pm_render() !== 0) throw new Error("render");
}

/** `frames` frames now, inside this message, each 1/rate s after the last on the virtual clock. */
function drawNow(frames, rate, samples) {
  M._pm_fps(rate);
  let t = performance.now();
  try {
    for (let i = 0; i < frames; i++) {
      t += 1000 / rate;
      virtual = t;
      render(samples);
    }
  } finally {
    virtual = null;
    offset = Math.max(offset, t - realNow());
  }
}

function stop() {
  if (!loop) return;
  if (loop.raf && typeof self.cancelAnimationFrame === "function") self.cancelAnimationFrame(loop.raf);
  clearTimeout(loop.timer);
  loop = null;
}

/** The module aborted (or the context went): nothing more is drawn; the page replaces this worker. */
function die() {
  dead = true;
  stop();
}

function run(rate) {
  stop();
  fps = rate;
  M._pm_fps(rate);
  const L = { last: -Infinity, raf: 0, timer: 0 };
  loop = L;
  const schedule = () => {
    if (typeof self.requestAnimationFrame === "function") L.raf = self.requestAnimationFrame(tick);
    else L.timer = setTimeout(tick, Math.max(0, 1000 / fps - (realNow() - L.last) - 1));
  };
  const tick = () => {
    if (loop !== L || dead) return;
    const now = realNow();
    if (now - L.last >= 1000 / fps - 3) {
      L.last = now;
      try {
        render(live);
      } catch {
        die();
        post({ type: "aborted", during: "render" });
        return;
      }
    }
    schedule();
  };
  schedule();
}

async function init(m) {
  if (!m.canvas) { post({ type: "fatal", reason: "offscreen" }); return; }
  canvas = m.canvas;
  canvas.width = m.width;
  canvas.height = m.height;
  fps = m.fps;
  if (typeof canvas.addEventListener === "function") {
    canvas.addEventListener("webglcontextlost", (event) => {
      event.preventDefault();
      if (dead) return;
      die();
      post({ type: "contextlost" });
    });
  }
  try {
    M = await CrateMindProjectM({ locateFile: (file) => file, print() {}, printErr() {} });
  } catch {
    post({ type: "fatal", reason: "module" });
    return;
  }
  // The build looks its canvas up with document.querySelector(selector); a worker has no document: lend one for this call.
  self.document = { querySelector: () => canvas };
  let rc;
  try {
    const selector = inHeap(new TextEncoder().encode("#c"));
    rc = M._pm_init(selector, m.width, m.height);
    M._free(selector);
  } catch {
    rc = -3;
  } finally {
    delete self.document;
  }
  if (rc !== 0) {
    die();
    post({ type: "fatal", reason: rc === -1 ? "webgl2" : "projectm" });
    return;
  }
  pcmPtr = M._malloc(SAMPLES * 4);
  post({ type: "ready" });
}

/** Image files for the presets loaded from now on. One that does not fit is left out: its presets draw a blank. */
function textures(m) {
  for (const { name, bytes } of m.textures) {
    let at = 0, data = 0;
    try {
      at = inHeap(new TextEncoder().encode(name));
      data = inHeap(new Uint8Array(bytes));
      M._pm_texture(at, data, bytes.byteLength);
    } catch { /* out of memory: the rest may still fit */ }
    if (at) M._free(at);
    if (data) M._free(data);
  }
}

function load(m) {
  let ptr = 0;
  try {
    ptr = inHeap(new Uint8Array(m.bytes));
    const rc = M._pm_load(ptr);
    M._free(ptr);
    ptr = 0;
    if (rc !== 0) throw new Error("load");
    drawNow(m.probeFrames, fps, live);
  } catch {
    die();
    post({ type: "aborted", id: m.id, during: "load" });
    return;
  }
  post({ type: "loaded", id: m.id });
}

function still(m) {
  try {
    drawNow(m.frames, m.fps, quiet);
  } catch {
    die();
    post({ type: "aborted", id: m.id, during: "render" });
    return;
  }
  post({ type: "drawn", id: m.id });
}

self.onmessage = (event) => {
  const m = event.data;
  if (m.type === "dispose") {
    stop();
    if (M && !dead) try { M._pm_destroy(); } catch { /* already gone */ }
    dead = true;
    self.close();
    return;
  }
  if (m.type === "init") { void init(m); return; }
  if (dead || !M || !pcmPtr) return;
  switch (m.type) {
    case "pcm": live.set(m.samples.length === SAMPLES ? m.samples : m.samples.subarray(0, SAMPLES)); break;
    case "textures": textures(m); break;
    case "load": load(m); break;
    case "still": still(m); break;
    case "run": run(m.fps); break;
    case "pause": stop(); break;
    case "size":
      canvas.width = m.width;
      canvas.height = m.height;
      try { if (M._pm_resize(m.width, m.height) !== 0) throw new Error("resize"); } catch { die(); post({ type: "aborted", during: "render" }); }
      break;
  }
};
