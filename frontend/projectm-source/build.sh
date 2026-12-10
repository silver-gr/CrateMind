#!/usr/bin/env bash
# Builds projectm.js, projectm.wasm and the matching source tarball into dist/. Needs Docker, git and tar.
# Derived from koel's build.sh (https://github.com/koel/projectm-wasm, commit e138270f, LGPL-2.1-only).
# To build with your own projectM: PROJECTM_DIR=/path/to/projectm ./build.sh
set -euo pipefail

PROJECTM_TAG="v4.1.8"
PROJECTM_COMMIT="4967dc003e5206d7df3ff447287f7609c47d2343"
EVAL_COMMIT="e8c311e86f4d8c082e96e02b6a33525034eee6d4"
# emscripten/emsdk:3.1.53
EMSDK_IMAGE="emscripten/emsdk@sha256:98ccf7de458614e8f719a63ea694e2e6cc29fef2c5031e6c98d8181e444f6fa3"

cd "$(dirname "$0")"
rm -rf build dist
mkdir -p build dist

if [ -n "${PROJECTM_DIR:-}" ]; then
  cp -R "$PROJECTM_DIR" build/projectm
else
  git clone --quiet --depth 1 --branch "$PROJECTM_TAG" --recurse-submodules \
    https://github.com/projectM-visualizer/projectm.git build/projectm
  [ "$(git -C build/projectm rev-parse HEAD)" = "$PROJECTM_COMMIT" ]
  [ "$(git -C build/projectm/vendor/projectm-eval rev-parse HEAD)" = "$EVAL_COMMIT" ]
fi

# The corresponding source of the two binaries, for the release that ships them.
mkdir -p build/source/projectm-4.1.8-source
cp -R build/projectm build/source/projectm-4.1.8-source/projectm
find build/source -name .git -prune -exec rm -rf {} +
mkdir build/source/projectm-4.1.8-source/cratemind
cp build.sh projectm_wrapper.cpp COPYING README.md build/source/projectm-4.1.8-source/cratemind/
tar -czf dist/projectm-4.1.8-source.tar.gz -C build/source projectm-4.1.8-source

# projectM's CMake file asks for Emscripten's JavaScript exceptions, which cannot be mixed with native ones: its two lines
# (compile and link) take the native flag. This is the only change to projectM, made after its source was packed above.
[ "$(grep -c '"SHELL:-s NO_DISABLE_EXCEPTION_CATCHING"' build/projectm/CMakeLists.txt)" = 2 ]
sed -i.orig 's/"SHELL:-s NO_DISABLE_EXCEPTION_CATCHING"/"-fwasm-exceptions"/' build/projectm/CMakeLists.txt

docker run --rm --platform linux/amd64 -u "$(id -u):$(id -g)" -e EM_CACHE=/src/build/em-cache \
  -v "$PWD":/src -w /src "$EMSDK_IMAGE" bash -lc '
  set -euo pipefail

  emcmake cmake -G "Unix Makefiles" -S build/projectm -B build/projectm-build \
    -DCMAKE_BUILD_TYPE=Release \
    -DCMAKE_INSTALL_PREFIX=/src/build/install \
    -DBUILD_SHARED_LIBS=OFF \
    -DBUILD_TESTING=NO \
    -DENABLE_PLAYLIST=NO
  emmake cmake --build build/projectm-build --parallel
  emmake cmake --install build/projectm-build

  # Native WebAssembly exceptions here too: projectM throws on a preset it cannot compile and catches that itself; without
  # them on the link each throw aborts the whole module.
  em++ -O3 -std=c++17 -fwasm-exceptions projectm_wrapper.cpp \
    -Ibuild/install/include \
    build/projectm-build/src/libprojectM/libprojectM-4.a \
    build/projectm-build/vendor/projectm-eval/projectm-eval/libprojectM_eval.a \
    -o dist/projectm.js \
    -sMIN_WEBGL_VERSION=2 -sMAX_WEBGL_VERSION=2 -sFULL_ES3=1 \
    -sALLOW_MEMORY_GROWTH=1 -sSTACK_SIZE=1MB \
    -sENVIRONMENT=worker -sMODULARIZE=1 -sEXPORT_NAME=CrateMindProjectM \
    -sEXPORTED_FUNCTIONS=_malloc,_free,_pm_init,_pm_texture,_pm_load,_pm_pcm,_pm_render,_pm_fps,_pm_resize,_pm_error,_pm_destroy
'

(cd dist && sha256sum projectm.js projectm.wasm projectm-4.1.8-source.tar.gz | tee SHA256SUMS)
ls -l dist
