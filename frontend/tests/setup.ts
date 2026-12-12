import { afterEach, mock } from "bun:test";
import { REAL_DROP_GAP_BEATS, setDropGapBeats } from "../src/lib/trackStructure";

/* Loaded before every test file (bunfig.toml). Vite's worklet, worker and virtual imports do not load under bun, and the
   files that import the audio engine must not depend on another file having faked them first: the order of the files is
   the file system's, so it differs from one machine to the next. A file may still fake one its own way. */
const url = (path: string) => () => ({ default: path });
mock.module("../src/lib/audio/peak-limiter.worklet.js?worker&url", url("/test/peak-limiter.worklet.js"));
mock.module("../src/lib/audio/master-tap.worklet.js?worker&url", url("/test/master-tap.worklet.js"));
mock.module("../src/lib/audio/masterTap.worker.ts?worker&url", url("/test/masterTap.worker.js"));
mock.module("../src/lib/visualsTick.worker.ts?worker&url", url("/test/visualsTick.worker.js"));
mock.module("../src/lib/fxRack/fx-rack.worklet.js?worker&url", url("/test/fx-rack.worklet.js"));
// Read once, when lib/audio/maximizer.ts first loads: it must be set before any file imports it.
(globalThis as { __MAXIMIZER__?: boolean }).__MAXIMIZER__ = true;
mock.module("virtual:maximizer-engine", () => ({ loadMaximizer: async () => new ArrayBuffer(8), createMaximizer: () => { throw new Error("not stubbed"); } }));
// «Drop μετά από παύση μπάσου» is a module-level value: a test that changes it never reaches the next one.
afterEach(() => setDropGapBeats(REAL_DROP_GAP_BEATS));
