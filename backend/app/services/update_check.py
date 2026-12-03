"""The Mac app's check for a newer release (v1.0 decision: a quiet daily check with an off switch).

One GET to GitHub's "latest release" of this repository, made only when the page asks for it: once a day
while the setting is on, or on «Έλεγχος τώρα». The request carries no body, no query and a fixed User-Agent,
so nothing about the library or the machine is sent. A redirect is never followed. The answer's own links are
never used: the page gets a version and the release page's address as built here. Nothing is downloaded or
installed. Listed in docs/PRIVACY.md.
"""
from __future__ import annotations

import json
import re
from urllib import error, request

REPO = "silver-gr/CrateMind"
LATEST_URL = f"https://api.github.com/repos/{REPO}/releases/latest"
TIMEOUT_S = 10
MAX_BYTES = 1_000_000
# A stable release's tag, exactly: v1.2.3. A release candidate (v1.0.0-rc.1) is a pre-release, which the
# "latest" answer never names, and is refused here too.
_PART = r"(0|[1-9]\d{0,3})"
_TAG = re.compile(rf"v{_PART}\.{_PART}\.{_PART}")


class CheckFailed(Exception):
    """The latest release could not be read (no network, a refusal, an answer that is not a release)."""


class _NoRedirect(request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


_OPENER = request.build_opener(_NoRedirect)


def _fetch() -> bytes:
    req = request.Request(LATEST_URL, headers={"Accept": "application/vnd.github+json", "User-Agent": "CrateMind"})
    with _OPENER.open(req, timeout=TIMEOUT_S) as resp:
        return resp.read(MAX_BYTES + 1)


def release_from(raw: bytes) -> dict:
    """The version and the release page out of GitHub's answer; CheckFailed for anything else."""
    if len(raw) > MAX_BYTES:
        raise CheckFailed
    try:
        answer = json.loads(raw)
    except ValueError as exc:
        raise CheckFailed from exc
    tag = answer.get("tag_name") if isinstance(answer, dict) else None
    if not isinstance(tag, str) or not _TAG.fullmatch(tag):
        raise CheckFailed
    return {"version": tag[1:], "url": f"https://github.com/{REPO}/releases/tag/{tag}"}


def latest_release() -> dict:
    try:
        raw = _fetch()
    except (error.URLError, OSError, ValueError) as exc:  # HTTPError, a timeout and a refused redirect included
        raise CheckFailed from exc
    return release_from(raw)
