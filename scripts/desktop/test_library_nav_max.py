#!/usr/bin/env python3
"""Run the real Library navigation regression in a private macOS WKWebView."""
from __future__ import annotations

import argparse
import array
import errno
import json
import math
import os
import platform
import secrets
import shutil
import signal
import socket
import sqlite3
import subprocess
import sys
import tarfile
import tempfile
import time
import wave
from contextlib import contextmanager
from hashlib import file_digest, sha256
from hmac import compare_digest
from http.client import HTTPConnection
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
TITLE = "NavMaxFixture"
TRACKS, SET_SIZE, TRACK_ID, SET_ID = 4512, 150, 1, 1
RATE, DURATION = 44_100, 360
EXIT = {"PASS": 0, "FAIL": 1, "UNKNOWN": 2}
SANDBOX = ["/usr/bin/sandbox-exec", "-p", '''(version 1)
(allow default)
(deny network-outbound)
(allow network-outbound (remote ip "localhost:*"))''']
COOKIE = "cratemind_nav_run"


def require(condition, reason):
    if not condition:
        raise RuntimeError(reason)


def digest(path):
    with path.open("rb") as stream:
        return file_digest(stream, "sha256").hexdigest()


def progress(message):
    print(message, file=sys.stderr, flush=True)


@contextmanager
def child(command, *, cwd, env, stdout=None):
    with subprocess.Popen(command, cwd=cwd, env=env, stdin=subprocess.DEVNULL, stdout=stdout,
                          start_new_session=True) as process:
        try:
            yield process
        finally:
            if process.poll() is None:
                os.killpg(process.pid, signal.SIGTERM)
                try:
                    process.wait(timeout=6)
                except subprocess.TimeoutExpired:
                    os.killpg(process.pid, signal.SIGKILL)
                    process.wait()


def run(command, *, cwd, env, timeout=120, capture=False, check=True):
    with child(command, cwd=cwd, env=env, stdout=subprocess.PIPE if capture else sys.stderr) as process:
        output, _ = process.communicate(timeout=timeout)
        if check:
            require(process.returncode == 0, f"{Path(command[0]).name} exited {process.returncode}: {command[1]}")
        return process.returncode, output.decode() if output is not None else ""


def archived_source(args, scratch, env, provenance):
    spec = args.ref if args.ref is not None else "HEAD"
    _, output = run(["git", "rev-parse", "--verify", "--end-of-options", spec + "^{commit}"],
                    cwd=ROOT, env=env, capture=True)
    sha = output.strip()
    provenance["sha"] = sha
    if args.dist is not None:
        provenance["frontend_backend_diff_stat"] = run(
            ["git", "diff", "--stat", sha, "--", "frontend", "backend"], cwd=ROOT, env=env, capture=True,
        )[1].strip()
    archive = scratch / "source.tar"
    source = scratch / "source"
    run(["git", "archive", "--format=tar", f"--output={archive}", sha], cwd=ROOT, env=env)
    with tarfile.open(archive) as tar:
        tar.extractall(source, filter="data")
    archive.unlink()
    return source


def backend_python(source, env, provenance):
    local = ROOT / "backend"
    backend = source / "backend"
    metadata = ("uv.lock", "pyproject.toml")
    provenance["backend_inputs"] = {name: digest(backend / name) for name in metadata}
    # The editable local app itself is never loaded. Only reuse verified third-party packages.
    python = local / ".venv/bin/python"
    if python.is_file() and all(provenance["backend_inputs"][name] == digest(local / name) for name in metadata):
        locked = run(["uv", "sync", "--locked", "--check", "--offline", "--inexact", "--no-install-project"],
                     cwd=local, env={**env, "UV_PROJECT_ENVIRONMENT": str(python.parent.parent)}, check=False)[0] == 0
        if locked:
            provenance["backend_environment"] = {"mode": "verified-local-lock", "python": str(python)}
            return python
    python = backend / ".venv/bin/python"
    build_env = {**env, "UV_PROJECT_ENVIRONMENT": str(python.parent.parent)}
    run(["uv", "sync", "--locked"], cwd=backend, env=build_env, timeout=600)
    provenance["backend_environment"] = {"mode": "uv-sync-locked", "source": "registry or uv cache"}
    return python


def prepare_dist(args, source, scratch, env, provenance):
    if args.dist is None:
        frontend = source / "frontend"
        run(["bun", "install", "--frozen-lockfile"], cwd=frontend, env=env, timeout=600)
        run([*SANDBOX, "bun", "run", "build:desktop"], cwd=frontend, env=env, timeout=300)
        dist = frontend / "dist-desktop"
        provenance["frontend_source"] = "git archive; frozen Bun install from registry or Bun cache"
        provenance["frontend_lock_sha256"] = digest(frontend / "bun.lock")
    else:
        original = args.dist.resolve(strict=True)
        require(original.is_dir() and not any(path.is_symlink() for path in original.rglob("*")),
                "--dist needs a built directory without symlinked assets")
        dist = scratch / "dist"
        shutil.copytree(original, dist)
        provenance["frontend_source"] = str(original)
    index = (dist / "index.html").read_text(encoding="utf-8")
    require("data-web-theme" not in index and any((dist / "assets").glob("master_me-*.wasm")),
            "Expected a desktop build with Maximizer assets")
    manifest = [[path.relative_to(dist).as_posix(), digest(path)]
                for path in sorted(dist.rglob("*")) if path.is_file()]
    provenance["dist_sha256"] = sha256(json.dumps(manifest).encode()).hexdigest()
    return dist


def prove_loopback():
    # UDP connect chooses a peer without sending a packet. Check each available IP family.
    for family, allowed, denied in ((socket.AF_INET, "127.0.0.1", "192.0.2.1"),
                                    (socket.AF_INET6, "::1", "2001:db8::1")):
        try:
            probe = socket.socket(family, socket.SOCK_DGRAM)
        except OSError as error:
            if family == socket.AF_INET6 and error.errno in {errno.EAFNOSUPPORT, errno.EPROTONOSUPPORT}:
                continue
            raise
        with probe:
            probe.connect((allowed, 9))
            try:
                probe.connect((denied, 9))
            except OSError as error:
                if error.errno in {errno.EPERM, errno.EACCES}:
                    continue
                raise
            raise RuntimeError(f"Fixture process was able to open a socket to {denied}")


def fixture_paths(folder):
    # Import the archived generator; the caller sets sys.path before any application import.
    from synthetic_library import env_for
    os.environ.update(env_for(folder))
    return env_for(folder)


def check_paths(folder):
    from app.config import get_settings
    settings = get_settings()
    require(not (settings.dataset_root or settings.scan_roots or settings.path_mappings_file),
            "Unexpected dataset or scan mapping")
    bindings = {
        settings.db_file: "cratemind.sqlite", settings.backup_path: "backups", settings.output_path: "exports",
        Path(settings.djay_library): "no-djay/MediaLibrary.db", Path(settings.djay_metadata): "no-djay/Metadata",
        Path(settings.traktor_collection): "no-traktor/collection.nml",
    }
    require(len(bindings) == 6 and all(path.resolve() == folder / name for path, name in bindings.items())
            and [path.resolve() for path in settings.roots] == [folder / "Music"],
            "Resolved application paths do not match the disposable fixture")


def write_wav(path):
    # The DSP test's decaying 55 Hz kick over stereo pads, with a gentler bed and varied kick peaks.
    peaks = (0.82, 0.32, 0.67, 0.54, 0.79, 0.43, 0.66, 0.58)
    half_second = RATE // 2
    kick = [math.exp(-18 * i / RATE) * math.sin(math.tau * 55 * i / RATE) for i in range(half_second)]
    period = array.array("h")
    for amplitude in peaks:
        for i, sample in enumerate(kick):
            for frequency in (220, 330):
                period.append(round(32767 * (amplitude * sample + 0.11 * math.sin(math.tau * frequency * i / RATE))))
    if sys.byteorder != "little":
        period.byteswap()
    with wave.open(str(path), "wb") as writer:
        writer.setparams((2, 2, RATE, 0, "NONE", "not compressed"))
        for _ in range(DURATION // 4):
            writer.writeframesraw(period.tobytes())


def seed(folder, token):
    from synthetic_library import build
    fixture_paths(folder)
    check_paths(folder)
    build(folder, TRACKS, identity=False, seed=7)
    from app.db import get_engine, reindex_track
    from app.models import (
        DJSet,
        SetTrack,
        Track,
        TrackBeatgrid,
        TrackSound,
        TrackStructure,
    )
    from app.services.playback_loudness import measure_file, store
    from sqlmodel import Session, delete

    music = folder / "Music"
    music.mkdir(exist_ok=True)
    wav = music / (TITLE + ".wav")
    write_wav(wav)
    measurement = measure_file(str(wav))
    require(measurement is not None, "WAV has no usable loudness measurement")
    stat = wav.stat()
    with Session(get_engine()) as session:
        track = session.get(Track, TRACK_ID)
        track.absolute_path, track.normalized_path = str(wav), str(wav).lower()
        track.file_name, track.extension, track.title, track.raw_title = wav.name, ".wav", TITLE, TITLE
        track.file_size, track.modified_time, track.created_time = stat.st_size, stat.st_mtime, stat.st_birthtime
        track.duration, track.sample_rate, track.channels, track.bitrate = DURATION, RATE, 2, RATE * 16 * 2
        track.codec, track.container = "pcm_s16le", "wav"
        track.quick_hash, track.play_count, track.last_played_at = None, 0, None
        for column in ("bpm", "bpm_analyzed", "bpm_analyzed_raw", "bpm_analyzed_confidence", "bpm_analyzed_method",
                       "bpm_consensus", "bpm_consensus_sources", "bpm_grid", "key_text", "key_analyzed",
                       "key_analyzed_confidence", "key_analyzed_method", "analyzed_at", "quality", "quality_cutoff_hz",
                       "quality_kbps", "quality_clips", "quality_errors", "quality_method", "quality_measured_at"):
            setattr(track, column, None)
        for model in (TrackBeatgrid, TrackSound, TrackStructure):
            session.exec(delete(model).where(model.track_id == TRACK_ID))
        store(track, measurement)
        session.add(DJSet(id=SET_ID, title="NavMaxFixture Set"))
        session.flush()
        session.add_all(SetTrack(set_id=SET_ID, position=i, track_id=i + 1) for i in range(SET_SIZE))
        reindex_track(session, TRACK_ID)
    (folder / "fixture.json").write_text(json.dumps({
        "token": token, "wav_sha256": digest(wav), "wav_duration_s": DURATION, "wav_sample_rate": RATE,
        "integrated_lufs": measurement[0], "true_peak_dbfs": measurement[1],
        "track_id": TRACK_ID, "track_count": TRACKS, "set_id": SET_ID, "set_size": SET_SIZE,
    }), encoding="utf-8")


def initial_preferences():
    prefs = {
        "libraryProfile": "dj", "profileChosen": True,
        "whatsNew": {"tour": "1.1", "hints": False, "card": "done", "seen": []},
        "libraryGroupBy": "none", "librarySplit": True, "librarySplitPart": "set", "setsLastId": SET_ID,
        "deckViewLayout": "lanes", "deckViewPosition": "top", "background": "quiet", "maximizer": True,
        "maximizerTargetDb": -9, "maximizerCeilingDb": -1, "autoGain": True, "audioLimiter": True, "purePlay": True,
        "reduceMotion": False, "updateCheck": False, "updateDownload": False, "analyzeOnLoad": False,
        "seeThrough": {"solid": 90, **dict.fromkeys(("title", "columns", "bar", "cards", "lanes", "lanesClear"), 100)},
    }
    return {"cratemind:prefs:v1": json.dumps(prefs), "cratemind-theme": "dark",
            "cratemind:background-balatro": "1", "cratemind:background-grainient-neon": "1", "cratemind:background-quiet": "1"}


def serve(folder, dist, token, ready):
    fixture_paths(folder)
    os.environ.update({f"CRATEMIND_{name}_ENABLED": "false" for name in ("RECCOBEATS", "GETSONGBPM", "CYANITE", "ESSENTIA")})
    check_paths(folder)
    fixture = json.loads((folder / "fixture.json").read_text())
    wav = folder / "Music" / (TITLE + ".wav")
    require(compare_digest(fixture.pop("token"), token) and digest(wav) == fixture["wav_sha256"],
            "Wrong synthetic fixture")
    with sqlite3.connect((folder / "cratemind.sqlite").as_uri() + "?mode=ro", uri=True) as db:
        require(db.execute("SELECT count(*) FROM tracks").fetchone() == (TRACKS,)
                and db.execute("SELECT title, absolute_path FROM tracks WHERE id=?", (TRACK_ID,)).fetchone() == (TITLE, str(wav))
                and db.execute("SELECT count(DISTINCT track_id) FROM set_tracks WHERE set_id=?", (SET_ID,)).fetchone() == (SET_SIZE,),
                "Synthetic database has unexpected tracks or set")

    import uvicorn
    from app.desktop_runtime.auth import content_security_policy
    from app.desktop_runtime.server import ASSET_MEDIA_TYPES, bind_loopback
    from app.main import app
    from starlette.requests import Request
    from starlette.responses import FileResponse, JSONResponse

    prefs = initial_preferences()
    stats = dict.fromkeys(("tracks", "counts", "media", "history", "window_material"), 0)
    with bind_loopback() as listener:
        port = listener.getsockname()[1]
        authority = f"127.0.0.1:{port}"
        origin = f"http://{authority}"
        csp = content_security_policy()

        @app.middleware("http")
        async def route(request: Request, backend):
            method, path = request.method, request.url.path
            run_header = compare_digest(request.headers.get("x-cratemind-nav-run", "").encode(), token.encode())
            bootstrap = method == "GET" and path == "/library" and run_header
            control = method == "GET" and run_header
            session = compare_digest(request.cookies.get(COOKIE, "").encode(), token.encode())
            if (request.headers.get("host") != authority or request.headers.get("origin", origin) != origin
                    or not (bootstrap or control or session)
                    or (method not in {"GET", "HEAD"} and request.headers.get("origin") != origin)):
                return JSONResponse({"error": "isolated fixture session required"}, status_code=403)
            if path == "/__nav_max/status" and control:
                response = JSONResponse({"fixture": fixture, "requests": stats})
            elif path == "/__nav_max/stats" and method == "GET":
                response = JSONResponse({key: stats[key] for key in ("tracks", "counts")})
            elif path == "/api/desktop/preferences" and method in {"GET", "PATCH"}:
                if method == "PATCH":
                    patch = await request.json()
                    if not isinstance(patch, dict) or any(value is not None and not isinstance(value, str) for value in patch.values()):
                        return JSONResponse({"error": "preferences need a string map"}, status_code=422)
                    for key, value in patch.items():
                        if value is None:
                            prefs.pop(key, None)
                        else:
                            prefs[key] = value
                response = JSONResponse(prefs)
            elif path == "/api/desktop/config" and method == "GET":
                music = str(folder / "Music")
                response = JSONResponse({"version": 1, "revision": "nav-max", "scan_skips": {}, "library_roots": [{
                    "root_key": "nav-max", "logical_prefix": music, "logical_flavor": "posix", "local_prefix": music, "enabled": True,
                }]})
            elif path == "/api/desktop/native-actions" and method == "POST":
                action = (await request.json()).get("action")
                if action == "set_window_material":
                    stats["window_material"] += 1
                response = JSONResponse({"canceled": action not in {"set_window_material", "set_menu_screens"}, "value": {}})
            elif path.startswith("/api/"):
                if method == "GET" and path == "/api/tracks":
                    stats["tracks"] += 1
                elif method == "GET" and path == "/api/tracks/count":
                    stats["counts"] += 1
                elif method == "GET" and path == f"/api/tracks/{TRACK_ID}/audio":
                    stats["media"] += 1
                response = await backend(request)
                if method == "POST" and path.startswith("/api/history/plays") and response.status_code < 300:
                    stats["history"] += 1
            else:
                asset = (dist / path.lstrip("/")).resolve()
                if not asset.is_relative_to(dist) or method not in {"GET", "HEAD"}:
                    return JSONResponse({"error": "asset not found"}, status_code=404)
                if path in {"/", "/library"}:
                    asset = dist / "index.html"
                if not asset.is_file():
                    return JSONResponse({"error": "asset not found"}, status_code=404)
                response = FileResponse(asset, media_type=ASSET_MEDIA_TYPES.get(asset.suffix.lower()))
                if bootstrap:
                    response.set_cookie(COOKIE, token, httponly=True, samesite="strict")
            response.headers["Content-Security-Policy"] = csp
            response.headers["X-Content-Type-Options"] = "nosniff"
            response.headers["Cache-Control"] = "no-store"
            return response

        ready.write_text(str(port), encoding="ascii")
        uvicorn.Server(uvicorn.Config(app, access_log=False, proxy_headers=False)).run(sockets=[listener])


def local_request(port, path, token, *, cookie=False, method="GET", origin=None):
    conn = HTTPConnection("127.0.0.1", port, timeout=20)
    headers = ({"Cookie": f"{COOKIE}={token}"} if cookie else {"X-CrateMind-Nav-Run": token}) if token else {}
    if origin is not None:
        headers["Origin"] = origin
    try:
        conn.request(method, path, headers=headers)
        response = conn.getresponse()
        return response.status, response.read()
    finally:
        conn.close()


def get_json(port, path, token):
    status, body = local_request(port, path, token)
    require(status == 200, f"{path} returned HTTP {status}")
    return json.loads(body)


def start_port(process, ready, token):
    deadline = time.monotonic() + 40
    while process.poll() is None and time.monotonic() < deadline:
        try:
            port = int(ready.read_text())
            if local_request(port, "/__nav_max/status", token)[0] == 200:
                return port
        except (OSError, ValueError):
            pass
        time.sleep(0.1)
    raise RuntimeError("Private fixture backend failed to start")


def preflight(port, folder, token):
    require(local_request(port, "/api/health", None)[0] == 403, "Unauthenticated loopback read was allowed")
    require(local_request(port, "/api/desktop/preferences", token, cookie=True, method="PATCH",
                          origin="http://127.0.0.1:1")[0] == 403, "Cross-origin fixture write was allowed")
    health = get_json(port, "/api/health", token)
    require(Path(health["db"]).resolve() == folder / "cratemind.sqlite"
            and [Path(path).resolve() for path in health["library_roots"]] == [folder / "Music"],
            "Unexpected private backend paths in health response")
    tracks = get_json(port, f"/api/tracks?q={TITLE}", token)
    require(len(tracks) == 1 and tracks[0]["id"] == TRACK_ID and tracks[0]["title"] == TITLE,
            "Fixture search did not return its single WAV")
    count = get_json(port, "/api/tracks/count", token)
    require(count["count"] == TRACKS, "Fixture API track count differs from the seeded count")
    loudness = get_json(port, f"/api/tracks/{TRACK_ID}/playback-loudness", token)
    require(loudness["status"] == "ready" and math.isfinite(loudness["gain_db"]), "Fixture Auto Gain is unavailable")
    return loudness


def execute(args, scratch, provenance):
    require(sys.platform == "darwin", "A visible macOS WKWebView is required")
    env = {key: value for key, value in os.environ.items() if not key.upper().startswith(("CRATEMIND_", "PYTHON", "UV_", "VITE_"))}
    env["NO_CRATEMIND_ENV_FILE"] = "1"
    source = archived_source(args, scratch, env, provenance)
    python = backend_python(source, env, provenance)
    dist = prepare_dist(args, source, scratch, env, provenance)
    provenance["platform"] = {"macos": platform.mac_ver()[0], "architecture": platform.machine(),
                              "model": run(["/usr/sbin/sysctl", "-n", "hw.model"], cwd=scratch, env=env, capture=True)[1].strip()}
    provenance["harness"] = {name: digest(HERE / name) for name in (
        "test_library_nav_max.py", "library_nav_max.swift", "library_nav_max.js",
    )}
    swift = scratch / "nav-host"
    run([*SANDBOX, "swiftc", str(HERE / "library_nav_max.swift"), "-o", str(swift)], cwd=scratch, env=env)
    token = secrets.token_hex(32)
    folder = scratch / "fixture"
    home = scratch / "home"
    home.mkdir()
    isolated = {**env, "HOME": str(home), "XDG_CACHE_HOME": str(home / "cache"), "NAV_MAX_RUN_TOKEN": token}
    runner = [*SANDBOX, str(python), "-IB", str(Path(__file__).resolve())]
    progress("Seeding the disposable 4,512-track fixture and measuring its WAV")
    run([*runner, "_seed", str(source), str(folder)], cwd=scratch, env=isolated, timeout=180)
    ready = scratch / "port"
    with child([*runner, "_serve", str(source), str(folder), str(dist), str(ready)],
               cwd=scratch, env=isolated, stdout=sys.stderr) as server:
        port = start_port(server, ready, token)
        status = get_json(port, "/__nav_max/status", token)
        provenance["fixture"] = status["fixture"]
        provenance["fixture"]["playback_loudness"] = preflight(port, folder, token)
        provenance["fixture"]["preferences"] = json.loads(initial_preferences()["cratemind:prefs:v1"])
        provenance["fixture"]["network"] = "sandbox-exec loopback-only; denied IPv4/IPv6 socket probe"
        progress("Fixture paths, authenticated origin and Auto Gain verified; starting WKWebView")
        try:
            code, output = run([str(swift), f"http://127.0.0.1:{port}/library?q={TITLE}", str(HERE / "library_nav_max.js")],
                               cwd=scratch, env={**env, "NAV_MAX_RUN_TOKEN": token}, timeout=430, capture=True, check=False)
        finally:
            try:
                provenance["server_requests"] = get_json(port, "/__nav_max/status", token)["requests"]
            except (OSError, RuntimeError) as error:
                progress(f"Fixture server stats unavailable: {error}")
        report = json.loads(output)
        require(isinstance(report, dict) and EXIT.get(report.get("status")) == code
                and isinstance(report.get("reason"), str), "WKWebView output did not match its exit status")
        return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--ref", help="build frontend and backend from this Git commit")
    mode.add_argument("--dist", type=Path, help="use this desktop build with the archived HEAD backend")
    parser.add_argument("--report", type=Path, required=True, help="write the JSON evidence here")
    args = parser.parse_args()
    provenance = {"input_mode": "ref" if args.ref is not None else "dist"}
    try:
        with tempfile.TemporaryDirectory(prefix="cratemind-nav-max-") as temp:
            report = execute(args, Path(temp).resolve(), provenance)
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError, tarfile.TarError, KeyboardInterrupt) as error:
        report = {"status": "UNKNOWN", "reason": str(error) or type(error).__name__}
    report["provenance"] = provenance
    payload = json.dumps(report, indent=2, ensure_ascii=False) + "\n"
    try:
        args.report.write_text(payload, encoding="utf-8")
    except OSError as error:
        progress(f"UNKNOWN: could not write report: {error}")
        return EXIT["UNKNOWN"]
    print(payload, end="")
    return EXIT[report["status"]]


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] in {"_seed", "_serve"}:
        action, source, folder, *remaining = sys.argv[1:]
        require(os.environ.get("NO_CRATEMIND_ENV_FILE") == "1" and not any(
            key.upper().startswith("CRATEMIND_") for key in os.environ), "Inherited application settings were not cleared")
        prove_loopback()
        base = Path.cwd().resolve()
        folder = Path(folder)
        require(folder == base / "fixture" and Path(source) == base / "source", "Scratch paths are inconsistent")
        sys.path[:0] = [str(Path(source) / "scripts"), str(Path(source) / "backend")]
        token = os.environ["NAV_MAX_RUN_TOKEN"]
        if action == "_seed":
            seed(folder, token)
        else:
            serve(folder, Path(remaining[0]), token, Path(remaining[1]))
    else:
        sys.exit(main())
