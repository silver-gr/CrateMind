#!/usr/bin/env python3
"""Render background.html into the DMG window's background, at 1x and 2x (background.png, background@2x.png).

A one-off: the two PNGs are committed, so the release job needs neither Chrome nor the fonts; run this again only
after changing background.html. It needs Google Chrome and frontend/node_modules (the app's fonts).

    python3 scripts/desktop/dmg/make_background.py
"""

from __future__ import annotations

import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
CHROME = Path("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")
WIDTH, HEIGHT = 680, 420  # background.html's size, in points


def render(scale: int, out: Path) -> None:
    with tempfile.TemporaryDirectory() as profile:
        subprocess.run([str(CHROME), "--headless=new", f"--user-data-dir={profile}", "--hide-scrollbars",
                        "--disable-gpu", f"--window-size={WIDTH},{HEIGHT}", f"--force-device-scale-factor={scale}",
                        "--virtual-time-budget=2000", f"--screenshot={out}", (HERE / "background.html").as_uri()],
                       check=True, capture_output=True)


def main() -> int:
    if not CHROME.exists():
        print(f"UNKNOWN: Google Chrome is not at {CHROME}", file=sys.stderr)
        return 2
    fonts = HERE.parents[2] / "frontend/node_modules/@fontsource-variable"
    if not (fonts / "geist").is_dir() or not (fonts / "ibm-plex-sans").is_dir():
        print("UNKNOWN: the app's fonts are missing; run `bun install` in frontend/", file=sys.stderr)
        return 2
    with tempfile.TemporaryDirectory() as work:
        for scale, name in ((1, "background.png"), (2, "background@2x.png")):
            shot = Path(work) / name
            render(scale, shot)
            shutil.copyfile(shot, HERE / name)
            print(f"wrote {HERE / name}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
