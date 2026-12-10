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

Against koel's published package: native WebAssembly exceptions (a preset projectM refuses is an error code, not an abort
of the module), texture files, the presets' `fps`, a 1 MB stack and a worker-only glue.

To use your own projectM, run `PROJECTM_DIR=/path/to/projectm ./build.sh` (Docker needed); the two files in `dist/` are
the ones the app loads.
