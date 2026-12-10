# projectM for «Οπτικά» › MilkDrop: source and build

`build.sh` compiles projectM 4.1.8 and CrateMind's wrapper (`projectm_wrapper.cpp`) to WebAssembly for a Web Worker. The
workflow `.github/workflows/projectm-wasm.yml` runs it on a push to the branch `projectm-wasm` and uploads `projectm.js`,
`projectm.wasm`, `projectm-4.1.8-source.tar.gz` and `SHA256SUMS`.

- projectM: <https://github.com/projectM-visualizer/projectm>, tag `v4.1.8`, commit
  `4967dc003e5206d7df3ff447287f7609c47d2343`, LGPL-2.1-or-later (`build.sh` changes one flag in its `CMakeLists.txt`), with its submodule `vendor/projectm-eval` at
  `e8c311e86f4d8c082e96e02b6a33525034eee6d4` (MIT).
- The wrapper and `build.sh` derive from koel's (<https://github.com/koel/projectm-wasm>, commit
  `e138270f36a5584220248ec9906b7726b79bf513`), LGPL-2.1-only; `COPYING` is the licence text.
- Toolchain: `emscripten/emsdk:3.1.53`, pinned by digest in `build.sh`.

## The files the app ships

`frontend/public/projectm/4.1.8-1/` holds the output of GitHub Actions run 48532348239 (commit `4ecb3fc1` of the branch
`projectm-wasm`, 2026-12-10), byte for byte. `frontend/tests/projectmWorker.test.ts` pins both:

| file | SHA-256 |
|---|---|
| `projectm.wasm` | `0c9dc8e4389d6bb6df39c7c812a9ef160e479e5317fc3ffd17d9f6212755f81a` |
| `projectm.js` | `b6b7378094ceafaa98f1d4ec66475784158a09014cf1bb3d310809ccd5a4cf82` |

`projectm-worker.js` beside them is CrateMind's own (GPL-3.0-only). A new build gets a new folder name
(`PROJECTM_BASE` in `frontend/src/lib/projectm.ts`), so no browser keeps the old one. The licence texts and the notices of
everything linked in are in `frontend/public/licenses/projectm.txt`; every release that ships the binary attaches the run's
`projectm-4.1.8-source.tar.gz`.

Against koel's published package: native WebAssembly exceptions (a preset projectM refuses is an error code, not an abort
of the module), texture files, the presets' `fps`, a 1 MB stack and a worker-only glue.

To use your own projectM: run `PROJECTM_DIR=/path/to/projectm ./build.sh` (Docker needed), copy `projectm.js` and
`projectm.wasm` from `dist/` over the two files above, update the two checksums here and in the test, and build the app as
usual.
