#!/usr/bin/env python3
"""A Windows update test kit for the owner's own machine.

The same app this build made, packed one pre-release above the build's version with a marker file, as a local
Velopack feed for the shell's test hook `CRATEMIND_UPDATE_TEST_DIR` (updates.rs). With the hook set, the installed
build finds the kit's version and shows «v… διαθέσιμη · αναβάθμιση;» in the title bar. The update can download
automatically, or one click on the available update can download, install and restart the app. Built only on pushes to windows-build (.github/workflows/windows.yml) and uploaded
as `windows-update-test-kit`, never named `cratemind-*`, so a release never publishes it.

The version is one pre-release above the build and below the next real release, so the next real release still
reaches an install the kit moved: 1.0.0-rc.2 gives 1.0.0-rc.3, 1.0.0 gives 1.0.1-rc.1. A test hook lets `-rc.N`
through (`update_flow::stable_version`).
"""

from __future__ import annotations

import argparse
import re
import shutil
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import windows_proof as proof  # noqa: E402  (the proof's own pack call and feed reader)

MARKER = "ci-test-kit.txt"

STEPS = """CrateMind: Windows update test kit ({kit})

This folder is a local update feed: the app of this CI run packed as version {kit},
with a marker file (ci-test-kit.txt). It is a test, never a release.

1. Close CrateMind.
2. Settings > Apps > CrateMind > Uninstall. Your library stays: it lives in
   %APPDATA%\\gr.x3lixi.cratemind.preview, which the uninstall does not touch.
3. Run CrateMind-win-Setup.exe from this run's cratemind-windows-x64 artifact
   (version {version}). Close CrateMind when it opens.
4. Unzip this kit to a folder, for example C:\\cm-feed, and start CrateMind from
   PowerShell with the hook set (only that PowerShell window has it; never use setx):

     $env:CRATEMIND_UPDATE_TEST_DIR = "C:\\cm-feed"
     & "$env:LOCALAPPDATA\\CrateMind.Preview\\current\\CrateMindPreview.exe"

5. About ten seconds later (or at once with Settings > «Σύστημα» > «Ενημερώσεις» >
   «Έλεγχος τώρα») the title bar shows «v… διαθέσιμη · αναβάθμιση;». With
   «Αυτόματη λήψη ενημερώσεων» on, it shows «λήψη» (the local feed reports 50% and
   100%), then the available label again. Turn the switch off before the check to
   try an available update that waits for your click.
6. Click the update in the title bar, or use «Λήψη και εγκατάσταση» for a waiting
   update or «Εγκατάσταση τώρα» for a ready update in Settings. CrateMind downloads
   if needed, closes, installs and reopens. With a loaded deck it asks before closing,
   and with REC recording at install time it refuses. A downloaded update also
   installs on an ordinary close.
   The app's own version (splash, title bar, «Σχετικά με το CrateMind») stays
   {version}: the kit is this same build, packed under {kit}. The update shows in
   %LOCALAPPDATA%\\CrateMind.Preview\\current: sq.version names {kit}, and
   ci-test-kit.txt is there.
7. The log: %APPDATA%\\gr.x3lixi.cratemind.preview\\logs\\updates.log (this session)
   and updates.prev.log (the one before): the install line is
   «applying {kit} now, then restarting» or «applying {kit} on exit».

Afterwards Velopack counts your install as {kit}. Before installing a real release by hand,
uninstall again (step 2); your library stays.
"""


def kit_version(version: str) -> str:
    """One pre-release above `version` and below the next real release."""
    match = re.fullmatch(r"(\d+)\.(\d+)\.(\d+)(?:-rc\.(\d+))?", version)
    if not match:
        raise ValueError(f"Not a version the updater offers (1.2.3 or 1.2.3-rc.N): {version!r}")
    major, minor, patch, rc = match.groups()
    if rc is None:
        return f"{major}.{minor}.{int(patch) + 1}-rc.1"
    if int(rc) + 1 > 999:
        raise ValueError(f"rc.{int(rc) + 1} is past what the updater reads (update_flow::stable_version: 1-3 digits)")
    return f"{major}.{minor}.{patch}-rc.{int(rc) + 1}"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--exe", type=Path, required=True, help="the built cratemind-native.exe")
    parser.add_argument("--version", required=True, help="this build's version (scripts/version.py show)")
    parser.add_argument("--out", type=Path, required=True, help="an empty or missing folder for the kit")
    parser.add_argument("--vpk", default="vpk")
    args = parser.parse_args()
    vpk = shutil.which(args.vpk)
    if not vpk:
        print(f"UNKNOWN: vpk not found on PATH ({args.vpk})", file=sys.stderr)
        return 2
    kit = kit_version(args.version)
    out = args.out.resolve()
    if out.exists() and any(out.iterdir()):
        print(f"UNKNOWN: {out} is not empty", file=sys.stderr)
        return 2
    stage = out.parent / (out.name + "-app")
    shutil.rmtree(stage, ignore_errors=True)
    subprocess.run([sys.executable, str(proof.ROOT / "scripts/desktop/velopack_stage.py"), "--exe", str(args.exe),
                    "--name", proof.MAIN_EXE, "--out", str(stage)], check=True, timeout=900)
    (stage / MARKER).write_text(kit + "\n", encoding="utf-8")
    result = subprocess.run(proof.pack_command(vpk, stage, kit, out), capture_output=True, text=True, timeout=1800,
                            check=False)
    shutil.rmtree(stage, ignore_errors=True)
    if result.returncode != 0:
        print(f"vpk pack {kit} failed: {(result.stdout + result.stderr)[-800:]}", file=sys.stderr)
        return 1
    listed = proof.feed_versions(proof.read_json(out / "releases.win.json") or {})
    if listed != [kit]:
        print(f"the kit's feed lists {listed}, expected [{kit}]", file=sys.stderr)
        return 1
    # Only the feed stays: its installer would install the test version itself, which is not the test.
    for extra in [*out.glob("*-Setup.exe"), *out.glob("*-Portable.zip")]:
        extra.unlink()
    (out / "README.txt").write_text(STEPS.format(kit=kit, version=args.version), encoding="utf-8")
    print(f"test kit {kit} in {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
