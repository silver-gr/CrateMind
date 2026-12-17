from __future__ import annotations

import asyncio
import hashlib
import shutil
import subprocess
from concurrent.futures import ThreadPoolExecutor
from threading import Event
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from starlette.requests import ClientDisconnect

from app.services import recorder, set_video_art as art


@pytest.fixture
def store(tmp_path, monkeypatch):
    root = tmp_path / "app-data"
    root.mkdir()
    monkeypatch.setattr(art.llm_config, "data_dir", lambda: root)
    monkeypatch.setattr(recorder, "_free_bytes", lambda _folder: 10 * 1024**3)
    return root / "set-video-art"


@pytest.fixture
def tools():
    ffmpeg, ffprobe = shutil.which("ffmpeg"), shutil.which("ffprobe")
    if not (ffmpeg and ffprobe):
        pytest.skip("ffmpeg and ffprobe are required for synthetic artwork fixtures")
    return ffmpeg, ffprobe


def _media(tools, path, source="testsrc=size=32x24:rate=5:duration=1", options=()):
    subprocess.run([tools[0], "-v", "error", "-f", "lavfi", "-i", source, *options, str(path)],
                   capture_output=True, check=True, timeout=30)
    return path.read_bytes()


async def _chunks(*values):
    for data in values:
        yield data


def _upload(data, tools, name="synthetic", **kwargs):
    return asyncio.run(art.upload(name, _chunks(data[:5], data[5:]), *tools, **kwargs))


@pytest.mark.parametrize(("ext", "options", "kind"), [
    ("png", ("-frames:v", "1"), "image"), ("jpg", ("-frames:v", "1"), "image"),
    ("gif", (), "loop"), ("mp4", ("-c:v", "mpeg4"), "loop"), ("mov", ("-c:v", "mpeg4"), "loop"),
])
def test_decoded_art_and_sha256_dedupe(store, tmp_path, tools, ext, options, kind):
    raw = _media(tools, tmp_path / f"synthetic.{ext}", options=options)
    item = _upload(raw, tools, "folder\\test\x00.png" if ext != "png" else "folder/test\x00.gif")
    assert item["kind"] == kind and (item["width"], item["height"]) == (32, 24)
    assert item["label"] == ("test.gif" if ext == "png" else "test.png")
    assert item["sha256"] == hashlib.sha256(raw).hexdigest()
    assert (store / f"{item['id']}.{ext}").read_bytes() == raw
    assert _upload(raw, tools, "another-name") == item
    assert art.list_art() == {"items": [item], "bytes": sum(p.stat().st_size for p in store.iterdir()),
                              "limit": art.STORE_LIMIT}
    if kind == "loop":
        loop = art.loop(item["id"])
        assert loop.frames == 5 and loop.seconds == 1 and loop.fps == 5
        assert loop.poster.read_bytes().startswith(b"\x89PNG\r\n\x1a\n")
        assert loop.input_args[:3] == ["-protocol_whitelist", "file", "-f"]
        if ext in {"mp4", "mov"}:
            assert loop.input_args[-2:] == ["-enable_drefs", "0"]
    else:
        with pytest.raises(recorder.RecordingError) as error:
            art.loop(item["id"])
        assert error.value.status == 422
    art.delete(item["id"], lambda: False)
    assert not list(store.iterdir())
    with pytest.raises(recorder.RecordingError) as error:
        art.loop(item["id"])
    assert error.value.status == 422


def test_invalid_container_dimensions_and_gif_limits(store, tmp_path, tools, monkeypatch):
    with pytest.raises(recorder.RecordingError, match=art.INVALID_ART):
        _upload(b"GIF89a" + b"\x00" * 32, tools)
    with pytest.raises(recorder.RecordingError, match=art.INVALID_ART):
        _upload(b"\x00\x00\x00\x20ftypisom" + b"\x00" * 28, tools)
    still_gif = _media(tools, tmp_path / "single.gif", options=("-frames:v", "1"))
    long_gif = _media(tools, tmp_path / "long.gif", source="testsrc=size=16x16:rate=1:duration=70")
    for data in (still_gif, long_gif):
        with pytest.raises(recorder.RecordingError, match="τουλάχιστον δύο καρέ"):
            _upload(data, tools)
    variable = _media(tools, tmp_path / "variable.gif", options=("-vf", "select=not(eq(n\\,2))", "-fps_mode", "passthrough"))
    monkeypatch.setattr(art, "MAX_LOOP_FRAMES", 3)
    with pytest.raises(recorder.RecordingError, match="7.200 καρέ"):
        _upload(variable, tools)
    monkeypatch.setattr(art, "MAX_LOOP_FRAMES", 7200)
    result = _upload(variable, tools)
    assert result["frames"] == 4 and result["seconds"] == 1
    too_wide = _media(tools, tmp_path / "wide.png", source="testsrc=size=8193x1:rate=1:duration=1",
                      options=("-frames:v", "1",))
    with pytest.raises(recorder.RecordingError, match="8.192 px"):
        _upload(too_wide, tools)
    assert not any(p.name.startswith(".") for p in store.iterdir())


@pytest.mark.parametrize(("encoder", "decoder"), [("libvpx", "libvpx"), ("libvpx-vp9", "libvpx-vp9")])
@pytest.mark.parametrize("fallback", [False, True])
def test_webm_selects_alpha_decoder_for_the_actual_codec(store, tmp_path, tools, monkeypatch, encoder, decoder, fallback):
    available = subprocess.check_output([tools[0], "-hide_banner", "-encoders"], text=True)
    if not any(line.split()[1:2] == [encoder] for line in available.splitlines()):
        pytest.skip(f"synthetic alpha WebM requires the {encoder} encoder")
    raw = _media(tools, tmp_path / "alpha.webm", source="color=red@0.25:size=32x24:rate=5:duration=1,format=yuva420p",
                 options=("-c:v", encoder, "-auto-alt-ref", "0"))
    if fallback:
        monkeypatch.setattr(art, "_has_decoder", lambda _ffmpeg, _decoder: False)
    elif not art._has_decoder(tools[0], decoder):
        pytest.skip(f"{decoder} decoding is unavailable on this ffmpeg build")
    item = _upload(raw, tools)
    loop = art.loop(item["id"])
    alpha = subprocess.check_output([tools[0], "-v", "error", "-i", str(loop.poster), "-vf", "alphaextract",
                                     "-pix_fmt", "gray", "-f", "rawvideo", "pipe:1"])
    assert item["alpha"] is not fallback and item["note"] == (art.ALPHA_LOST if fallback else None)
    assert ("-c:v" in loop.input_args) is not fallback
    assert loop.decoder == (None if fallback else decoder)
    assert 0 < min(alpha) <= max(alpha) <= 64 if not fallback else set(alpha) == {255}


def test_gif_poster_retains_transparency_and_thumb_is_320_wide(store, tmp_path, tools):
    gif = _media(tools, tmp_path / "transparent.gif", source="color=red@0:size=32x24:rate=5:duration=1,format=rgba",
                 options=("-filter_complex", "split[a][b];[a]palettegen=reserve_transparent=1[p];[b][p]paletteuse"))
    item = _upload(gif, tools)
    assert item["alpha"]
    loop = art.loop(item["id"])
    alpha = subprocess.check_output([tools[0], "-v", "error", "-i", str(loop.poster), "-vf", "alphaextract",
                                     "-pix_fmt", "gray", "-f", "rawvideo", "pipe:1"])
    assert len(alpha) == 32 * 24 and set(alpha) == {0}
    thumb = store / f"{item['id']}.thumb.jpg"
    width = subprocess.check_output([tools[1], "-v", "error", "-show_entries", "stream=width", "-of", "csv=p=0",
                                     str(thumb)])
    assert width.strip() == b"320"


def test_upload_byte_limits_space_and_failed_staging(store, tmp_path, tools, monkeypatch):
    raw = _media(tools, tmp_path / "still.png", options=("-frames:v", "1"))
    with pytest.raises(recorder.RecordingError, match=art.NO_FFMPEG):
        _upload(raw, (None, tools[1]))
    with pytest.raises(recorder.RecordingError) as error:
        _upload(raw, tools, content_length=art.MAX_UPLOAD_BYTES + 1)
    assert error.value.status == 413 and not store.exists()
    with monkeypatch.context() as patch:
        patch.setattr(art, "MAX_IMAGE_BYTES", len(raw) - 1)
        with pytest.raises(recorder.RecordingError) as error:
            _upload(raw, tools, content_length=12)
        assert error.value.status == 413
    with monkeypatch.context() as patch:
        patch.setattr(recorder, "_free_bytes", lambda _folder: recorder.MIN_FREE_TO_START + len(raw) - 1)
        with pytest.raises(recorder.RecordingError) as error:
            _upload(raw, tools)
        assert error.value.status == 507
    monkeypatch.setattr(art, "STORE_LIMIT", len(raw))  # body fits, derivatives do not
    with pytest.raises(recorder.RecordingError) as error:
        _upload(raw, tools)
    assert error.value.status == 507 and not list(store.iterdir())


def test_concurrent_uploads_charge_staged_bytes_and_clean_disconnect(store, tmp_path, tools, monkeypatch):
    raw = _media(tools, tmp_path / "still.png", options=("-frames:v", "1"))
    monkeypatch.setattr(art, "STORE_LIMIT", len(raw) * 2 - 1)

    async def upload_pair():
        first_received = asyncio.Event()
        disconnect = asyncio.Event()

        async def first_body():
            yield raw
            first_received.set()
            await disconnect.wait()
            raise ClientDisconnect()

        first = asyncio.create_task(art.upload("first.png", first_body(), *tools))
        await first_received.wait()
        try:
            assert art.list_art()["bytes"] == len(raw)
            with pytest.raises(recorder.RecordingError) as error:
                await art.upload("second.png", _chunks(raw), *tools)
            assert error.value.status == 507
        finally:
            disconnect.set()
            with pytest.raises(ClientDisconnect):
                await first

    asyncio.run(upload_pair())
    assert not list(store.iterdir())


def test_linked_folder_and_entries_and_invalid_ids(store, tmp_path, tools):
    outside = tmp_path / "outside"
    outside.mkdir()
    try:
        store.symlink_to(outside, target_is_directory=True)
    except OSError as error:
        pytest.skip(f"test filesystem cannot create links: {error}")
    with pytest.raises(recorder.RecordingError) as error:
        art.list_art()
    assert error.value.status == 409 and not list(outside.iterdir())
    store.unlink()
    raw = _media(tools, tmp_path / "still.png", options=("-frames:v", "1"))
    item = _upload(raw, tools)
    for invalid in ("../escape", "a" * 15, "A" * 16, "a" * 16 + "\n"):
        with pytest.raises(recorder.RecordingError) as error:
            art.picture(invalid, "picture")
        assert error.value.status == 404
    for index, entry in enumerate(store.iterdir()):
        moved = outside / str(index)
        entry.rename(moved)
        entry.symlink_to(moved)
        with pytest.raises(recorder.RecordingError) as error:
            art.delete(item["id"], lambda: False)
        assert error.value.status == 404 and moved.is_file()
        assert art.list_art()["items"] == []
        entry.unlink()
        moved.rename(entry)


@pytest.mark.parametrize("profile", ["web", "desktop-core"])
def test_art_routes_and_guards(store, tmp_path, tools, monkeypatch, profile):
    from app.app_factory import create_app
    from app.config import get_settings
    from app.desktop_runtime.server import create_desktop_app

    monkeypatch.setenv("CRATEMIND_DB_PATH", str(tmp_path / "db.sqlite"))
    monkeypatch.setenv("CRATEMIND_FFMPEG_PATH", tools[0])
    monkeypatch.setenv("CRATEMIND_FFPROBE_PATH", tools[1])
    get_settings.cache_clear()
    if profile == "desktop-core":
        init = {"launch_id": "a" * 32, "session_secret": "temporary-test-session"}
        app = create_desktop_app(init, SimpleNamespace(app_data=store.parent), None, None, 4567)
        origin = "http://127.0.0.1:4567"
        headers = {"Origin": origin, "Cookie": f"cratemind_{init['launch_id']}={init['session_secret']}"}
    else:
        app = create_app("web")
        origin = "http://testserver"
        headers = {"Origin": origin}

    gif = _media(tools, tmp_path / "synthetic.gif")
    endpoint = "/api/recordings/art"
    with TestClient(app, base_url=origin, headers=headers) as client:
        assert client.get(endpoint, headers={"Host": "foreign.invalid"}).status_code == 403
        assert client.post(endpoint, content=gif, headers={"Origin": "http://foreign.invalid"}).status_code == 403
        assert client.get(endpoint).json()["items"] == []
        if profile == "desktop-core":
            assert client.post(endpoint, content=gif, headers={"Cookie": ""}).status_code == 403
        added = client.post(endpoint, content=gif, params={"name": "synthetic.gif"})
        assert added.status_code == 200, added.text
        item = added.json()
        assert client.get(endpoint).json()["items"] == [item]
        url = f"{endpoint}/{item['id']}"
        for part, mime, magic in (("thumb", "image/jpeg", b"\xff\xd8"), ("picture", "image/png", b"\x89PNG")):
            response = client.get(url, params={"part": part})
            assert response.headers["content-type"] == mime
            assert response.headers["x-content-type-options"].split(", ")[0] == "nosniff"
            assert response.headers["cache-control"].split(", ")[0] == "no-store"
            assert response.content.startswith(magic)
        assert client.delete(url, headers={"Origin": "http://foreign.invalid"}).status_code == 403
        assert client.delete(url).status_code == 204
        assert client.get(url).status_code == 404
    get_settings.cache_clear()


def test_delete_waits_for_art_lookup_and_render_registration(store, tmp_path, tools, monkeypatch):
    from app.services import set_video

    gif = _media(tools, tmp_path / "synthetic.gif")
    item = _upload(gif, tools)
    source = tmp_path / "synthetic.wav"
    _media(tools, source, source="sine=frequency=440:sample_rate=8000:duration=0.3")
    animation = set_video.Animation(back=b"fake-for-this-test", front=b"fake-for-this-test", ground=item["id"], every=300)
    monkeypatch.setattr(set_video, "_job", None)
    monkeypatch.setattr(set_video, "_validate_image", lambda *_args, **_kwargs: None)
    monkeypatch.setattr(set_video, "_check_room", lambda *_args: None)
    monkeypatch.setattr(set_video, "video_codec", lambda _ffmpeg: ["-c:v", "libx264"])
    monkeypatch.setattr(set_video, "_run", lambda *_args: None)
    looked_up, register, deleting = Event(), Event(), Event()
    original_loop = art.loop

    def wait_in_lookup(art_id):
        value = original_loop(art_id)
        looked_up.set()
        assert register.wait(10)
        return value

    def try_delete():
        deleting.set()
        art.delete(item["id"], set_video.rendering)

    monkeypatch.setattr(art, "loop", wait_in_lookup)
    with ThreadPoolExecutor(max_workers=2) as pool:
        start = pool.submit(set_video.start, source.parent, source.name, animation, *tools)
        try:
            assert looked_up.wait(10)
            removal = pool.submit(try_delete)
            assert deleting.wait(10) and not removal.done()
        finally:
            register.set()
        assert start.result(timeout=10)["state"] == "running"
        with pytest.raises(recorder.RecordingError) as error:
            removal.result(timeout=10)
        assert error.value.status == 409
    assert art.list_art()["items"] == [item]
