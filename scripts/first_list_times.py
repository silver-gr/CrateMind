#!/usr/bin/env python3
"""How long the Library waits for its first list after the desktop app starts, on a made-up library.

    backend/.venv/bin/python scripts/first_list_times.py [tracks] [--starts 3] [--page-after 0.8]

It makes a library with scripts/synthetic_library.py in a new temporary folder and deletes it at the end; every start is a
fresh process tied to that folder alone (`env_for`), without a port. Starts that build the list themselves (api/tracks.py
`build_first_list`) take turns with starts that leave it to the page. In ms: `ready`, from the process start to the first
answered health request; `first`, what the page waits when it asks `--page-after` seconds later; `kept`, the same request
again; `after_write`, once more after a write. Compare numbers of one run only: another machine or load moves them all."""
from __future__ import annotations

import argparse
import json
import os
import statistics
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from synthetic_library import ROOT, env_for

KINDS = {"page builds it": False, "start builds it": True}


def one_start(folder: Path, page_after: float, at_start: bool) -> dict[str, int]:
    begun = time.perf_counter()
    for key in [k for k in os.environ if k.startswith("CRATEMIND_")]:
        del os.environ[key]
    os.environ.update(env_for(folder), CRATEMIND_ALLOWED_HOSTS="testserver")
    sys.path.insert(0, str(ROOT / "backend"))
    from app.api import tracks
    from app.app_factory import create_app
    from app.runtime_profile import RuntimeProfile
    from fastapi.testclient import TestClient

    if not at_start:
        tracks.build_first_list = lambda: None
    spent = {}

    def ask(name: str, since: float | None = None, path: str = f"/api/tracks?limit={tracks.LIST_LIMIT_MAX}") -> None:
        mark = since or time.perf_counter()
        assert client.get(path).status_code == 200
        spent[name] = round((time.perf_counter() - mark) * 1000)

    with TestClient(create_app(RuntimeProfile.DESKTOP_CORE)) as client:
        ask("ready", begun, "/api/health")
        time.sleep(page_after)
        ask("first")
        ask("kept")
        assert client.patch("/api/tracks/1/profile", json={"energy": 6}).status_code == 200
        ask("after_write")
    return spent


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("tracks", type=int, nargs="?", default=4800)
    parser.add_argument("--starts", type=int, default=3)
    parser.add_argument("--page-after", type=float, default=0.8)
    parser.add_argument("--one", nargs=2, metavar=("FOLDER", "KIND"), help=argparse.SUPPRESS)  # one start, in its own process
    args = parser.parse_args()
    if args.one:
        print(json.dumps(one_start(Path(args.one[0]), args.page_after, KINDS[args.one[1]])))
        return
    with tempfile.TemporaryDirectory(prefix="cratemind-first-list-") as temporary:
        folder = str(Path(temporary).resolve() / "library")

        def run(*command: str) -> str:
            return subprocess.run([sys.executable, *command], check=True, stdout=subprocess.PIPE, text=True).stdout

        run(str(ROOT / "scripts/synthetic_library.py"), folder, str(args.tracks), "--identity")
        start = lambda kind: json.loads(run(__file__, "--page-after", str(args.page_after), "--one", folder, kind))  # noqa: E731
        start("start builds it")  # the day's launch backup and the files' first read, for neither kind
        found: dict[str, list[dict]] = {kind: [] for kind in KINDS}
        for _ in range(args.starts):
            for kind in KINDS:
                found[kind].append(start(kind))
    for kind, starts in found.items():
        print(f"{kind:16}", "  ".join(f"{name} {statistics.median(s[name] for s in starts):.0f} ({min(s[name] for s in starts)}-"
                                      f"{max(s[name] for s in starts)})" for name in starts[0]))


if __name__ == "__main__":
    main()
