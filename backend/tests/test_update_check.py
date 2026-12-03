"""«Έλεγχος για νέα έκδοση»: the Mac app's one outbound request for the latest release. No test here reaches
the network: `_fetch` is replaced in each."""
import json
from urllib import error

import pytest

from app.api import updates
from app.services import update_check


def _answer(tag, **more):
    return json.dumps({"tag_name": tag, "html_url": "https://example.invalid/elsewhere", **more}).encode()


def test_a_stable_tag_gives_the_version_and_a_release_page_built_here():
    found = update_check.release_from(_answer("v1.2.3"))
    assert found == {"version": "1.2.3", "url": "https://github.com/silver-gr/CrateMind/releases/tag/v1.2.3"}
    assert "example.invalid" not in json.dumps(found)  # the answer's own links are never passed on


@pytest.mark.parametrize("raw", [
    _answer("v1.0.0-rc.1"), _answer("1.2.3"), _answer("v1.2"), _answer("v01.2.3"), _answer("v1.2.3\n"),
    _answer("v1.2.3/../../x"), _answer(None), _answer(7), b"[]", b"not json", b"",
    b" " * (update_check.MAX_BYTES + 1),
])
def test_anything_that_is_not_a_stable_release_fails(raw):
    with pytest.raises(update_check.CheckFailed):
        update_check.release_from(raw)


@pytest.mark.parametrize("failure", [
    error.URLError("no route"), TimeoutError(), ConnectionRefusedError(),
    error.HTTPError(update_check.LATEST_URL, 404, "Not Found", None, None),
    error.HTTPError(update_check.LATEST_URL, 301, "Moved", None, None),  # a redirect is refused, never followed
])
def test_a_failed_request_is_one_quiet_failure(monkeypatch, failure):
    def fail():
        raise failure
    monkeypatch.setattr(update_check, "_fetch", fail)
    with pytest.raises(update_check.CheckFailed):
        update_check.latest_release()


def test_the_request_sends_nothing_about_the_library():
    seen = {}

    class _Resp:
        def __enter__(self): return self
        def __exit__(self, *_): return False
        def read(self, _n): return _answer("v2.0.0")

    class _Opener:
        def open(self, req, timeout):
            seen.update(url=req.full_url, method=req.get_method(), body=req.data, headers=dict(req.header_items()),
                        timeout=timeout)
            return _Resp()

    original = update_check._OPENER
    update_check._OPENER = _Opener()
    try:
        assert update_check.latest_release()["version"] == "2.0.0"
    finally:
        update_check._OPENER = original
    assert seen["url"] == "https://api.github.com/repos/silver-gr/CrateMind/releases/latest"
    assert seen["method"] == "GET" and seen["body"] is None and seen["timeout"] == update_check.TIMEOUT_S
    assert seen["headers"] == {"Accept": "application/vnd.github+json", "User-agent": "CrateMind"}


def test_the_opener_never_follows_a_redirect():
    handler = update_check._NoRedirect()
    assert handler.redirect_request(None, None, 302, "Found", {}, "https://example.invalid/") is None
    assert any(isinstance(h, update_check._NoRedirect) for h in update_check._OPENER.handlers)


def test_the_route_answers_only_in_the_mac_app(client, monkeypatch):
    def never():
        raise AssertionError("the web runner must make no request")
    monkeypatch.setattr(update_check, "_fetch", never)
    refused = client.get("/api/updates/latest")  # the web runner
    assert refused.status_code == 501 and refused.json()["detail"] == updates.MAC_ONLY

    monkeypatch.setattr(updates, "supported", lambda: True)
    monkeypatch.setattr(update_check, "_fetch", lambda: _answer("v1.0.1"))
    found = client.get("/api/updates/latest")
    assert found.status_code == 200
    assert found.json() == {"version": "1.0.1", "url": "https://github.com/silver-gr/CrateMind/releases/tag/v1.0.1"}

    def offline():
        raise error.URLError("offline")
    monkeypatch.setattr(update_check, "_fetch", offline)
    failed = client.get("/api/updates/latest")
    assert failed.status_code == 502 and failed.json()["detail"] == updates.FAILED


def test_only_the_mac_desktop_profile_is_supported(monkeypatch):
    from app.runtime_profile import RuntimeProfile
    for profile, platform, expected in ((RuntimeProfile.DESKTOP_CORE, "darwin", True),
                                        (RuntimeProfile.DESKTOP_CORE, "win32", False),
                                        (RuntimeProfile.WEB, "darwin", False)):
        monkeypatch.setattr(updates, "get_runtime_profile", lambda profile=profile: profile)
        monkeypatch.setattr(updates.sys, "platform", platform)
        assert updates.supported() is expected
