# projectM in CrateMind: where the WebAssembly comes from

«Οπτικά» › MilkDrop runs projectM in a Web Worker. The two binaries in `frontend/public/projectm/1.0.0/` are the npm package
`@koel-project/projectm-wasm@1.0.0`, unmodified, copied byte for byte from its tarball:

| file | SHA-256 |
|---|---|
| `koel_projectm.wasm` | `df27e5000d6454fee17e9ccd0e21500e5e428fb97b201b48f484dc04ec972385` |
| `koel_projectm.js` | `7cdd92b7bcfe4d3e3568ffa201846aa8e87094e57d3666af5c3f046dfff220a2` |

`frontend/tests/projectmWorker.test.ts` pins both hashes. `projectm-worker.js` beside them is CrateMind's own (GPL-3.0-only).

## Provenance

- npm: `@koel-project/projectm-wasm@1.0.0` (the only version, published 2026-10-11 from GitHub Actions), tarball
  `https://registry.npmjs.org/@koel-project/projectm-wasm/-/projectm-wasm-1.0.0.tgz`, integrity
  `sha512-0zV0cCnZe60Agvkk9tW4lA0wlBBeSkQZIAXxkWaGXuwvdEsiUkw1nfeDOpP3wLtMKzl/PV1dmtf91LgKw7aKJQ==`, shasum
  `7af9bb688a003437ff9d1894cd9d8aa3194f28a4`.
- Source of the wrapper and build script: `https://github.com/koel/projectm-wasm`, commit
  `e138270f36a5584220248ec9906b7726b79bf513` (the package's `gitHead`). `koel_projectm.cpp` and `build.sh` here are that
  commit's `src/koel_projectm.cpp` and `build.sh`, verbatim; `COPYING` is its `LICENSE` (the LGPL-2.1 text).
- projectM: `https://github.com/projectM-visualizer/projectm`, tag `v4.1.8`, commit
  `4967dc003e5206d7df3ff447287f7609c47d2343`, with its one submodule `vendor/projectm-eval` at commit
  `e8c311e86f4d8c082e96e02b6a33525034eee6d4` (`https://github.com/projectM-visualizer/projectm-eval`).
- Toolchain: the Docker image `emscripten/emsdk:3.1.53` (`build.sh` pins it). Link flags (from `build.sh`): `-O3
  -sMIN_WEBGL_VERSION=2 -sMAX_WEBGL_VERSION=2 -sFULL_ES3=1 -sALLOW_MEMORY_GROWTH=1 -sMODULARIZE=1
  -sEXPORT_NAME=KoelProjectM -sEXPORTED_RUNTIME_METHODS=cwrap` and the exports `_malloc`, `_free`, `_koel_projectm_init`,
  `_koel_projectm_load_preset`, `_koel_projectm_add_pcm`, `_koel_projectm_render`, `_koel_projectm_resize`,
  `_koel_projectm_destroy`; projectM configured with `-DENABLE_PLAYLIST=NO`.

## Licences

- projectM: LGPL-2.1-or-later. koel's wrapper: LGPL-2.1-only. Both notices are kept as they are; the texts and the notices
  of the code linked into the build (hlslparser, projectm-eval, SOIL2, stb_image, GLM, Emscripten's runtime, musl, libc++,
  libc++abi, dlmalloc) are in `frontend/public/licenses/projectm.txt`, which ships with the app.
- The complete corresponding source is offered from the same place as each release that ships the binary: the release
  checklist attaches `projectm-4.1.8-source.tar.gz` (the pinned tag with its submodule, plus this folder) to the GitHub
  Release.

## Rebuilding

You need Docker. From a copy of this folder:

```sh
./build.sh            # clones projectM v4.1.8 with submodules into build/, builds into dist/
```

`build.sh` expects `src/koel_projectm.cpp`; in this folder the file sits beside it, so either move it to `src/` or run the
script from a checkout of `koel/projectm-wasm` at the commit above. Set `PROJECTM_VERSION` for another projectM tag.

## Using a rebuilt module in a local CrateMind build

1. Replace `frontend/public/projectm/1.0.0/koel_projectm.wasm` and `koel_projectm.js` with your `dist/` files (keep the
   names; the worker loads `koel_projectm.js` with `importScripts` and the glue finds the `.wasm` beside it).
2. Update the two SHA-256 pins in `frontend/tests/projectmWorker.test.ts` and in the table above.
3. Keep the same exports (the worker calls `_malloc`, `_free`, `HEAPU8` and the six `_koel_projectm_*` functions).
4. Run `bun test` and `bun run build:desktop` in `frontend/`, then build the desktop app as usual.
