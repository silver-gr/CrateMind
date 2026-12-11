// CrateMind's small C interface to projectM for the MilkDrop worker. SPDX-License-Identifier: LGPL-2.1-only
//
// Derived from koel's wrapper (https://github.com/koel/projectm-wasm, src/koel_projectm.cpp, commit
// e138270f36a5584220248ec9906b7726b79bf513, LGPL-2.1-only, text in COPYING). Changed by CrateMind on 2026-12-10:
// new names, C++ exceptions end here as return codes, textures from the in-memory file system, the presets' fps, and no
// preset change of projectM's own.
#include <emscripten.h>
#include <emscripten/html5.h>
#include <projectM-4/projectM.h>

#include <cstdio>
#include <exception>
#include <string>
#include <sys/stat.h>

namespace {

constexpr const char* TEXTURES = "/textures";

projectm_handle instance = nullptr;
EMSCRIPTEN_WEBGL_CONTEXT_HANDLE context = 0;
bool failed = false;
std::string message;

void onFailed(const char*, const char* text, void*)
{
    failed = true;
    message = text ? text : "";
}

/** Runs `body`; 0, or -1 with the message kept when it threw. */
template <typename Body>
int guarded(Body body)
{
    try {
        body();
        return 0;
    } catch (const std::exception& error) {
        message = error.what();
    } catch (...) {
        message = "unknown exception";
    }
    return -1;
}

}  // namespace

extern "C" {

/** 0; -1 without a WebGL 2 context; -2 when projectM could not start. */
EMSCRIPTEN_KEEPALIVE int pm_init(const char* selector, int width, int height)
{
    EmscriptenWebGLContextAttributes attributes;
    emscripten_webgl_init_context_attributes(&attributes);
    attributes.majorVersion = 2;
    attributes.alpha = false;
    attributes.depth = false;
    context = emscripten_webgl_create_context(selector, &attributes);
    if (context <= 0) {
        return -1;
    }
    emscripten_webgl_make_context_current(context);
    emscripten_webgl_enable_extension(context, "OES_texture_float");
    emscripten_webgl_enable_extension(context, "EXT_color_buffer_float");

    mkdir(TEXTURES, 0777);
    const int result = guarded([&] {
        instance = projectm_create();
        if (!instance) {
            return;
        }
        projectm_set_window_size(instance, width, height);
        projectm_set_texture_search_paths(instance, const_cast<const char**>(&TEXTURES), 1);
        projectm_set_preset_locked(instance, true);
        projectm_set_hard_cut_enabled(instance, false);
        projectm_set_preset_switch_failed_event_callback(instance, onFailed, nullptr);
    });
    return result == 0 && instance ? 0 : -2;
}

/** One texture file for the presets loaded from now on: a bare file name (worms.jpg) and its bytes. 0, or -1. */
EMSCRIPTEN_KEEPALIVE int pm_texture(const char* name, const void* bytes, size_t size)
{
    const std::string file(name);
    if (file.empty() || file[0] == '.' || file.find('/') != std::string::npos) {
        return -1;
    }
    FILE* out = std::fopen((std::string(TEXTURES) + "/" + file).c_str(), "wb");
    if (!out) {
        return -1;
    }
    const bool whole = std::fwrite(bytes, 1, size, out) == size;
    return std::fclose(out) == 0 && whole ? 0 : -1;
}

/** 0; 1 when projectM refused the preset (it keeps the one before; pm_error says why); -1 on any other exception. */
EMSCRIPTEN_KEEPALIVE int pm_load(const char* data)
{
    emscripten_webgl_make_context_current(context);
    failed = false;
    message.clear();
    if (guarded([&] { projectm_load_preset_data(instance, data, false); }) != 0) {
        return -1;
    }
    return failed ? 1 : 0;
}

/** Mono samples, newest last. */
EMSCRIPTEN_KEEPALIVE void pm_pcm(const float* samples, unsigned int count)
{
    projectm_pcm_add_float(instance, samples, count, PROJECTM_MONO);
}

/** 0, or -1 when the frame threw. */
EMSCRIPTEN_KEEPALIVE int pm_render(void)
{
    emscripten_webgl_make_context_current(context);
    return guarded([] { projectm_opengl_render_frame(instance); });
}

/** The presets' `fps` variable: the rate their per-frame equations may correct for. It paces nothing. */
EMSCRIPTEN_KEEPALIVE void pm_fps(int fps)
{
    projectm_set_fps(instance, fps);
}

EMSCRIPTEN_KEEPALIVE int pm_resize(int width, int height)
{
    emscripten_webgl_make_context_current(context);
    return guarded([&] { projectm_set_window_size(instance, width, height); });
}

/** The last failure in projectM's words, valid until the next call. */
EMSCRIPTEN_KEEPALIVE const char* pm_error(void)
{
    return message.c_str();
}

EMSCRIPTEN_KEEPALIVE void pm_destroy(void)
{
    if (instance) {
        projectm_destroy(instance);
        instance = nullptr;
    }
    if (context > 0) {
        emscripten_webgl_destroy_context(context);
        context = 0;
    }
}

}
