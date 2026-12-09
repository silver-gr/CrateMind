// «Καθαρή αναπαραγωγή στο 0%»: loaded into the AudioWorklet scope before the vendored Signalsmith module, so that the
// stretcher's processor is registered as `withPurePlay(stretcher)` (./purePlay.ts). The vendored file is never edited:
// this only wraps the class it hands to registerProcessor. Any other processor name passes through untouched.
import { STRETCH_PROCESSOR, withPurePlay } from "./purePlay";

const register = globalThis.registerProcessor;
if (typeof register === "function" && !globalThis.__cratemindPurePlay) {
  globalThis.__cratemindPurePlay = true;
  // WebKit's worklet scope may lack currentFrame; the quantum's first frame is then read from currentTime.
  const env = {
    sampleRate: () => sampleRate,
    frame: () => (typeof currentFrame === "number" ? currentFrame : Math.round(currentTime * sampleRate)),
  };
  globalThis.registerProcessor = function (name, processor) {
    return register.call(globalThis, name, name === STRETCH_PROCESSOR ? withPurePlay(processor, env) : processor);
  };
}
