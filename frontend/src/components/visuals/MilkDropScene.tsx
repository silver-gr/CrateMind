// «Οπτικά»'s MilkDrop scene: projectM 4.1.8 (our WebAssembly build) in two Web Workers, each drawing on an
// OffscreenCanvas this shell transfers to it; lib/projectmController.ts decides everything. Reached only through
// VisualsMode's `lazy(() => import(…))`, so with the mode closed or on another scene no worker starts.
//
// Every setup makes its own canvases (an element hands its OffscreenCanvas over once) and every cleanup removes them, so
// React Strict Mode's setup → cleanup → setup never transfers one element twice.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { api } from "../../lib/api";
import { getPref, setPref } from "../../lib/prefs";
import {
  MILKDROP_RESIZE_SETTLE_MS, PCM_SAMPLES, PROJECTM_WORKER_URL, bytesToPcm, folderOrder, fpsOf, milkdropFavourites, onMilkdropStep,
  onMilkdropFolder, onMilkdropPick, publishMilkdropView, renderSize, resolutionOf, setMilkdropListed, type MilkdropOrder,
} from "../../lib/projectm";
import { createProjectmController, type CanvasLike, type WorkerLike } from "../../lib/projectmController";
import type { WaveFrame } from "../../lib/visualsAudio";

export interface MilkDropSceneProps {
  paused: boolean;
  wave: () => WaveFrame;
  /** The panel's switches, read live. */
  options: () => { auto: boolean; favouritesOnly: boolean; seconds: number; order?: MilkdropOrder };
  beat?: () => number | null;
  /** Behind the app (backgrounds/ProjectM.tsx): the other moving backgrounds' budget, 30 frames a second at one drawn
   *  pixel per CSS pixel, since it runs for as long as the app is open. */
  background?: boolean;
}

export default function MilkDropScene({ paused, wave, options, beat, background = false }: MilkDropSceneProps) {
  const box = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const waveRef = useRef(wave);
  waveRef.current = wave;
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const beatRef = useRef(beat);
  beatRef.current = beat;

  // A remount never paints the last session's name or failed state.
  useLayoutEffect(() => { publishMilkdropView({ preset: null, state: "loading", note: null }); }, []);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const resolution = resolutionOf(getPref("visualsMilkdropResolution"));
    const floats = new Float32Array(PCM_SAMPLES);
    const controller = createProjectmController({
      makeCanvas: () => {
        const canvas = document.createElement("canvas");
        canvas.className = "absolute inset-0 h-full w-full";
        el.appendChild(canvas);
        return canvas as unknown as CanvasLike;
      },
      dropCanvas: canvas => { (canvas as unknown as HTMLCanvasElement).remove(); },
      makeWorker: () => new Worker(PROJECTM_WORKER_URL) as unknown as WorkerLike,
      // The folder order (categories, then names) is the list's tree and «Σειρά φακέλου» playback.
      list: () => api.milkdropPresets().then(catalog => folderOrder(catalog.names, catalog.categories)),
      textures: () => api.milkdropTextures(),
      fetchPreset: name => api.milkdropPreset(name),
      wave: () => bytesToPcm(waveRef.current().timeByteArray, floats),
      frame: callback => {
        const id = requestAnimationFrame(callback);
        return () => cancelAnimationFrame(id);
      },
      size: () => renderSize(el.clientWidth, el.clientHeight, background ? 1 : window.devicePixelRatio || 1, resolution),
      publish: publishMilkdropView,
      remember: name => setPref("visualsMilkdropPreset", name),
      favourites: milkdropFavourites,
      options: () => optionsRef.current(),
      ...(background ? {} : { beat: () => beatRef.current?.() ?? null }),
      failed: () => setFailed(true),
      listed: setMilkdropListed,
      settings: {
        fps: background ? 30 : fpsOf(getPref("visualsMilkdropFps")),
        reduce: paused,
        remembered: getPref("visualsMilkdropPreset"),
        seed: Date.now() >>> 0,
        hidden: document.hidden,
      },
    });
    const offStep = onMilkdropStep((dir, how) => {
      if (!background || how !== "cut") controller.step(dir, how);
    });
    const offPick = onMilkdropPick(name => controller.pick(name));
    const offFolder = onMilkdropFolder(() => controller.reread());
    const onVisibility = () => controller.setVisible(!document.hidden);
    document.addEventListener("visibilitychange", onVisibility);
    let resizeTimer = 0;
    const resize = new ResizeObserver(() => {
      clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(controller.resize, MILKDROP_RESIZE_SETTLE_MS);
    });
    resize.observe(el);
    return () => {
      clearTimeout(resizeTimer);
      resize.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      offStep();
      offPick();
      offFolder();
      controller.dispose();
      setMilkdropListed(null);
    };
  }, [paused, background]);

  if (failed) throw new Error("MilkDrop failed");
  return <div ref={box} className="absolute inset-0 bg-black" />;
}
