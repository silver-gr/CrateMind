// «Οπτικά»'s MilkDrop scene: the classic MilkDrop presets through Butterchurn (WebGL 2), fed the master's waveform. The only
// importer of `butterchurn` and `butterchurn-presets`, reached only through VisualsMode's `lazy(() => import(…))`, so with the
// mode closed or on another scene nothing of them loads.
//
// Butterchurn gets no AudioContext (`createVisualizer(null, …)`) and no audio node to listen to: it then builds no audio node
// at all, and each frame is handed the waveform VisualsMode reads from its own read-only tap (openMasterWave). `onlyUseWASM`
// keeps the presets' equations in WebAssembly, the one way they run under the desktop page's CSP (no 'unsafe-eval'). Never
// pass its reproducible or test options: they replace `Math.random` for the whole app (see AGENTS.md).
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import butterchurn from "butterchurn";
import presetsModule from "butterchurn-presets";
import {
  MILKDROP_BLEND_AUTO_S, MILKDROP_BLEND_HAND_S, MILKDROP_CYCLE_S, MILKDROP_FPS, MILKDROP_MAX_DT_S, MILKDROP_MAX_FAILURES,
  MILKDROP_RESIZE_SETTLE_MS, MILKDROP_STEP_GAP_MS, MILKDROP_STILL_FRAMES, MILKDROP_STILL_PER_FRAME, onMilkdropStep, playableNames, playlist, presetAt, publishMilkdropView,
  renderSize, stepPlaylist, type Playlist,
} from "../../lib/milkdrop";
import { getPref, setPref, usePref } from "../../lib/prefs";
import { silentWave, type WaveFrame } from "../../lib/visualsAudio";

const pack = ((presetsModule as { default?: Record<string, object> }).default ?? presetsModule) as Record<string, object>;

export default function MilkDropScene({ paused, wave }: { paused: boolean; wave: () => WaveFrame }) {
  const box = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);
  const [autoOn] = usePref("visualsMilkdropAuto");
  const auto = useRef(autoOn);
  auto.current = autoOn;
  const waveRef = useRef(wave);
  waveRef.current = wave;

  // A remount never paints the last session's name or failed state.
  useLayoutEffect(() => { publishMilkdropView({ preset: null, state: "loading" }); }, []);

  useEffect(() => {
    const el = box.current;
    const canvas = canvasRef.current;
    if (!el || !canvas) return;
    let alive = true;
    let raf = 0;
    // The scene gives up where it notices (never during render): its own render then throws and the boundary takes it.
    const fail = () => {
      if (!alive) return;
      alive = false;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      publishMilkdropView({ preset: null, state: "failed" });
      setFailed(true);
    };
    const names = playableNames(Object.keys(pack));
    if (names.length === 0) { fail(); return; }

    let size = renderSize(el.clientWidth, el.clientHeight);
    canvas.width = size.width;
    canvas.height = size.height;
    let viz: ReturnType<typeof butterchurn.createVisualizer>;
    try {
      // Without WebGL 2 the renderer gets no context and this throws.
      viz = butterchurn.createVisualizer(null, canvas, { ...size, pixelRatio: 1, textureRatio: 1, onlyUseWASM: true });
    } catch {
      fail();
      return;
    }
    // Under reduced motion the still is built on a detached canvas and only the finished frame is copied onto the visible
    // one (Butterchurn copies every render onto its output canvas, so the still would otherwise play fast in plain view).
    const shown = canvas.getContext("2d");
    if (paused) viz.setCanvas(document.createElement("canvas"));
    const showStill = () => { shown?.drawImage(viz.internalCanvas, 0, 0); };
    // Butterchurn links each preset's warp and composition programs without checking them: a rejected shader throws nowhere.
    const linked = () => {
      const gl = viz.gl;
      if (!gl || gl.isContextLost()) return true; // a lost context is onLost's to report
      const r = viz.renderer;
      return [r?.warpShader?.shaderProgram, r?.compShader?.shaderProgram]
        .every(p => !p || gl.getProgramParameter(p, gl.LINK_STATUS));
    };

    const silent = silentWave();
    const broken = new Set<string>();
    let list: Playlist = playlist(names, getPref("visualsMilkdropPreset"), Date.now() >>> 0);
    let failures = 0;
    // A preset that landed and has not drawn yet: it counts as working (and a hand pick is remembered) only once it draws.
    let landed: { name: string; hand: boolean } | null = null;
    let loading = false;
    // A hand step pressed during a load or inside MILKDROP_STEP_GAP_MS of the last landing: the latest wins, and it runs
    // once both have passed (`release` is the gap's timer).
    let queued: 1 | -1 | null = null;
    let lastChange = -Infinity;
    let release = 0;
    // Something to draw: a preset landed and its render has not thrown since.
    let drawable = false;
    // Drawn seconds since the last change (the automatic change counts drawn time only).
    let sinceChange = 0;
    // Renders of silence left for the still frame (reduced motion).
    let still = 0;
    let lastDrawn = 0;

    const wake = () => {
      if (alive && !raf && !document.hidden) raf = requestAnimationFrame(frame);
    };

    const load = (target: Playlist, blend: number, hand: boolean) => {
      loading = true;
      const name = presetAt(target);
      let landing: Promise<void>;
      try { landing = viz.loadPreset(pack[name], blend); } catch (error) { landing = Promise.reject(error); }
      landing.then(() => {
        if (!alive) return;
        loading = false;
        if (!linked()) { drawable = false; breakPreset(name, target); return; }
        lastChange = performance.now();
        list = target;
        drawable = true;
        sinceChange = 0;
        publishMilkdropView({ preset: name, state: "ready" });
        landed = { name, hand };
        if (paused) still = MILKDROP_STILL_FRAMES;
        if (queued !== null) {
          const dir = queued;
          queued = null;
          step(dir);
        }
        wake();
      }, () => {
        if (!alive) return;
        loading = false;
        breakPreset(name, target);
      });
    };

    // A preset whose load rejects or whose render throws is out for the session, and the next one loads without a blend.
    const breakPreset = (name: string, at: Playlist) => {
      broken.add(name);
      failures++;
      if (failures >= MILKDROP_MAX_FAILURES) { fail(); return; }
      if (loading) return; // the load under way takes over
      const next = stepPlaylist(at, 1, broken);
      if (!next) { fail(); return; }
      load(next, 0, false);
    };

    const step = (dir: 1 | -1) => {
      if (!alive) return;
      const wait = lastChange + MILKDROP_STEP_GAP_MS - performance.now();
      if (loading || wait > 0) {
        queued = dir;
        if (!loading && !release) {
          release = window.setTimeout(() => {
            release = 0;
            const held = queued;
            queued = null;
            if (held !== null) step(held);
          }, wait);
        }
        return;
      }
      const next = stepPlaylist(list, dir, broken);
      if (next) load(next, paused ? 0 : MILKDROP_BLEND_HAND_S, true);
    };

    const draw = (elapsedTime: number, audioLevels: WaveFrame) => {
      try {
        viz.render({ audioLevels, elapsedTime });
        if (landed) {
          failures = 0;
          if (landed.hand) setPref("visualsMilkdropPreset", landed.name);
          landed = null;
        }
        return true;
      } catch {
        drawable = false; // until the next load lands
        breakPreset(presetAt(list), list);
        return false;
      }
    };

    function frame(t: number) {
      raf = 0;
      if (!alive || document.hidden) return;
      if (paused) {
        // A still frame: a few renders of silence an animation frame, then the loop stops.
        if (!drawable || still <= 0) return;
        for (let i = 0; i < MILKDROP_STILL_PER_FRAME && still > 0 && drawable; i++, still--) draw(1 / MILKDROP_FPS, silent);
        if (still > 0) raf = requestAnimationFrame(frame);
        else if (drawable) showStill();
        return;
      }
      raf = requestAnimationFrame(frame);
      if (lastDrawn && t - lastDrawn < 1000 / MILKDROP_FPS - 1) return;
      const elapsedTime = lastDrawn ? Math.min(MILKDROP_MAX_DT_S, (t - lastDrawn) / 1000) : 1 / MILKDROP_FPS;
      lastDrawn = t;
      if (!drawable) return;
      if (auto.current && !loading && sinceChange >= MILKDROP_CYCLE_S) {
        const next = stepPlaylist(list, 1, broken);
        if (next) load(next, MILKDROP_BLEND_AUTO_S, false);
      }
      if (draw(elapsedTime, waveRef.current())) sinceChange += elapsedTime;
    }

    const offStep = onMilkdropStep(step);
    const onVisibility = () => {
      if (document.hidden) return;
      lastDrawn = 0;
      wake();
    };
    document.addEventListener("visibilitychange", onVisibility);
    let resizeTimer = 0;
    const applySize = () => {
      resizeTimer = 0;
      if (!alive) return;
      const next = renderSize(el.clientWidth, el.clientHeight);
      if (next.width === size.width && next.height === size.height) return;
      size = next;
      canvas.width = next.width;
      canvas.height = next.height;
      try { viz.setRendererSize(next.width, next.height); } catch { fail(); return; }
      // setRendererSize draws the current frame again at the new size: a finished still is shown as it is.
      if (paused && drawable && still <= 0) showStill();
    };
    const resize = new ResizeObserver(() => {
      if (!alive) return;
      clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(applySize, MILKDROP_RESIZE_SETTLE_MS);
    });
    resize.observe(el);
    const internal = viz.internalCanvas;
    const onLost = () => fail();
    const watchesLoss = "addEventListener" in internal;
    if (watchesLoss) internal.addEventListener("webglcontextlost", onLost);

    load(list, 0, false);

    return () => {
      alive = false;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      clearTimeout(release);
      clearTimeout(resizeTimer);
      offStep();
      document.removeEventListener("visibilitychange", onVisibility);
      resize.disconnect();
      if (watchesLoss) internal.removeEventListener("webglcontextlost", onLost);
      try { viz.loseGLContext(); } catch { /* already lost */ }
    };
  }, [paused]);

  if (failed) throw new Error("MilkDrop failed");
  return (
    <div ref={box} className="absolute inset-0">
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />
    </div>
  );
}
