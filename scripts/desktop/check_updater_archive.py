#!/usr/bin/env python3
"""CI proof that the Mac updater archive is the app the DMG holds, signed for the version latest.json names.

    check_updater_archive.py --archive build/upload/CrateMind-mac-arm64.app.tar.gz \
        --signature build/updater/CrateMind-mac-arm64.app.tar.gz.sig --manifest build/upload/latest.json \
        --app build/dmg/CrateMind.app --work "$RUNNER_TEMP/updater-proof" \
        [--config native/src-tauri/tauri.preview.conf.json]

What tauri-plugin-updater 2.14.1 does with the archive, checked here before it is published:
- it verifies the `.sig` (base64 of a minisign signature) with the public key in the app's config and,
  with `requireSignedVersion`, refuses an archive whose trusted comment's `version:` is not the version
  latest.json announces: `minisign -V` with the committed public key, then the same field compared;
- it drops the first path part of every tar entry and swaps what is left in for the app: one top-level
  `CrateMind.app` and no AppleDouble `._*` entries (they would land in the bundle as files and break its
  seal), and the same names, kinds, modes, symlink targets and file bytes as the app the DMG was made from;
- the unpacked app must still pass `codesign --verify --deep --strict`, Gatekeeper's online assessment
  (`spctl --assess --type execute`), the hidden-ids check and carry the same version in its Info.plist.

Every check runs and reports; nothing is installed or written outside --work.

Exit codes: 0 every check passed, 1 a check failed, 2 UNKNOWN (an input or a tool is missing, so a check
could not measure). The CI step fails on 1 and on 2.
"""
from __future__ import annotations

import argparse
import base64
import binascii
import hashlib
import importlib.util
import json
import os
import plistlib
import shutil
import stat
import subprocess
import sys
import tarfile
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
CONFIG = ROOT / "native/src-tauri/tauri.preview.conf.json"
APP = "CrateMind.app"
UNKNOWN = 2

_spec = importlib.util.spec_from_file_location("updater_manifest_for_proof", HERE / "updater_manifest.py")
manifest_module = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(manifest_module)
_spec = importlib.util.spec_from_file_location("check_hidden_ids_for_proof", HERE / "check_hidden_ids.py")
hidden_ids = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(hidden_ids)


class CannotMeasure(Exception):
    """A check that could not run: never a pass."""


class Report:
    def __init__(self) -> None:
        self.failed: list[str] = []
        self.unknown: list[str] = []
        self.passed: list[str] = []

    def run(self, name: str, check, *args) -> object:
        try:
            result = check(*args)
        except CannotMeasure as error:
            self.unknown.append(f"{name}: {error}")
            return None
        problems = result[0] if isinstance(result, tuple) else result
        if problems:
            self.failed.extend(f"{name}: {problem}" for problem in problems)
        else:
            self.passed.append(name)
        return result

    def code(self) -> int:
        return 1 if self.failed else UNKNOWN if self.unknown else 0


# -- inputs ---------------------------------------------------------------------------------------------------

def public_key(config: Path) -> str:
    """The minisign public key text (two lines) committed in the app's config."""
    try:
        encoded = json.loads(config.read_text(encoding="utf-8"))["plugins"]["updater"]["pubkey"]
        text = base64.b64decode(encoded, validate=True).decode("utf-8")
    except (OSError, ValueError, KeyError, TypeError, binascii.Error) as error:
        raise CannotMeasure(f"no updater public key in {config}: {error}") from error
    if not text.startswith("untrusted comment:") or len(text.splitlines()) < 2:
        raise CannotMeasure(f"the public key in {config} is not a minisign public key")
    return text


def read_manifest(path: Path) -> dict:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise CannotMeasure(f"cannot read {path}: {error}") from error
    if not isinstance(data, dict):
        raise CannotMeasure(f"{path} holds no object")
    return data


def signed_version(trusted_comment: str) -> str | None:
    """The plugin's own reading: tab separated fields, the first that starts with `version:`."""
    for field in trusted_comment.split("\t"):
        if field.startswith("version:"):
            return field[len("version:"):]
    return None


# -- the checks -----------------------------------------------------------------------------------------------

def check_manifest(data: dict, signature_file_text: str) -> list[str]:
    problems = []
    version = data.get("version")
    if not isinstance(version, str) or not version:
        return [f"no version in latest.json: {version!r}"]
    pub_date = data.get("pub_date")
    if not isinstance(pub_date, str):
        problems.append("pub_date is missing")
    else:
        try:
            manifest_module.rfc3339(pub_date)
        except manifest_module.BadValue as error:
            problems.append(str(error))
    platform = (data.get("platforms") or {}).get(manifest_module.TARGET) if isinstance(data.get("platforms"), dict) else None
    if not isinstance(platform, dict):
        return problems + [f"latest.json has no platforms[{manifest_module.TARGET!r}]"]
    url = platform.get("url")
    suffix = f"/releases/download/v{version}/{manifest_module.ARCHIVE}"
    if not isinstance(url, str) or not url.startswith("https://github.com/") or not url.endswith(suffix):
        problems.append(f"url {url!r} is not this release's archive (…{suffix})")
    if platform.get("signature") != signature_file_text.strip():
        problems.append("the signature in latest.json is not the .sig file's text")
    return problems


def check_signature(archive: Path, signature_file_text: str, key: str, version: str, work: Path) -> tuple[list[str], str | None]:
    """minisign -V with the committed public key; then the trusted comment's version against latest.json's."""
    minisign = shutil.which("minisign")
    if not minisign:
        raise CannotMeasure("minisign is not installed (brew install minisign)")
    try:
        decoded = base64.b64decode(signature_file_text.strip(), validate=True).decode("utf-8")
    except (binascii.Error, UnicodeDecodeError) as error:
        return [f"the .sig is not base64 text: {error}"], None
    work.mkdir(parents=True, exist_ok=True)
    (work / "minisign.pub").write_text(key if key.endswith("\n") else key + "\n", encoding="utf-8")
    (work / "archive.minisig").write_text(decoded if decoded.endswith("\n") else decoded + "\n", encoding="utf-8")
    result = subprocess.run([minisign, "-V", "-p", str(work / "minisign.pub"), "-x", str(work / "archive.minisig"),
                             "-m", str(archive)], capture_output=True, text=True, check=False)
    if result.returncode != 0:
        return [f"minisign refused the signature: {(result.stderr or result.stdout).strip()}"], None
    # Read only after minisign verified the global signature, which covers the trusted comment.
    comment = next((line[len("trusted comment:"):].strip() for line in decoded.splitlines()
                    if line.startswith("trusted comment:")), "")
    signed = signed_version(comment)
    if signed is None:
        return ["the signature carries no version (sign with --app-version; requireSignedVersion refuses it)"], None
    if signed != version:
        return [f"signed for version {signed!r}, latest.json announces {version!r}"], signed
    return [], signed


def tree_of_archive(archive: Path) -> tuple[list[str], dict[str, tuple]]:
    """The archive as the plugin unpacks it: (problems, {path without its first part: entry})."""
    problems: list[str] = []
    tree: dict[str, tuple] = {}
    try:
        with tarfile.open(archive, "r:gz") as tar:
            for member in tar:
                # Split as written: the plugin drops the first component Rust's Path::iter gives, which for
                # "./CrateMind.app/…" is ".", so any ".", "..", empty or absolute part is refused here.
                parts = member.name.split("/")
                if member.name.startswith("/") or any(part in ("", ".", "..") for part in parts):
                    problems.append(f"unsafe entry {member.name!r}")
                    continue
                if parts[0] != APP:
                    problems.append(f"entry {member.name!r} is not inside one top-level {APP}")
                    continue
                if any(part.startswith("._") for part in parts):
                    problems.append(f"AppleDouble entry {member.name!r}")
                    continue
                rel = "/".join(parts[1:])
                mode = member.mode & 0o7777
                if member.isdir():
                    entry = ("dir", mode, None)
                elif member.issym():
                    entry = ("link", mode, member.linkname)
                elif member.issparse():
                    # The plugin's tar crate cannot read a PAX sparse entry: it would write the file under
                    # GNUSparseFile.0/ with the sparse map as its bytes, and the bundle's seal would break.
                    problems.append(f"sparse entry {member.name!r} (the plugin cannot unpack it)")
                    continue
                elif member.isreg():
                    digest = hashlib.sha256()
                    with tar.extractfile(member) as handle:
                        for chunk in iter(lambda: handle.read(1 << 20), b""):
                            digest.update(chunk)
                    entry = ("file", mode, digest.hexdigest())
                else:
                    problems.append(f"entry {member.name!r} is neither a folder, a file nor a symlink")
                    continue
                if rel in tree:
                    problems.append(f"entry {member.name!r} appears twice")
                tree[rel] = entry
    except (OSError, tarfile.TarError, EOFError) as error:
        raise CannotMeasure(f"cannot read {archive}: {error}") from error
    if "" not in tree and tree:
        problems.append(f"the archive has no {APP}/ folder entry")
    return problems, tree


def tree_of_app(app: Path) -> dict[str, tuple]:
    if not (app / "Contents/Info.plist").is_file():
        raise CannotMeasure(f"{app} is not an app bundle")
    tree: dict[str, tuple] = {}

    def add(path: Path) -> None:
        rel = path.relative_to(app).as_posix()
        rel = "" if rel == "." else rel
        info = path.lstat()
        mode = stat.S_IMODE(info.st_mode)
        if stat.S_ISLNK(info.st_mode):
            tree[rel] = ("link", mode, os.readlink(path))
        elif stat.S_ISDIR(info.st_mode):
            tree[rel] = ("dir", mode, None)
        elif stat.S_ISREG(info.st_mode):
            digest = hashlib.sha256()
            with path.open("rb") as handle:
                for chunk in iter(lambda: handle.read(1 << 20), b""):
                    digest.update(chunk)
            tree[rel] = ("file", mode, digest.hexdigest())
        else:
            tree[rel] = ("other", mode, None)

    add(app)
    for folder, dirs, files in os.walk(app, followlinks=False):
        for name in dirs + files:
            add(Path(folder) / name)
    return tree


def compare_trees(archived: dict[str, tuple], built: dict[str, tuple], limit: int = 20) -> list[str]:
    problems = []
    for rel in sorted(built.keys() - archived.keys()):
        problems.append(f"missing from the archive: {rel or APP}")
    for rel in sorted(archived.keys() - built.keys()):
        problems.append(f"not in the app: {rel or APP}")
    for rel in sorted(built.keys() & archived.keys()):
        (kind, mode, extra), (got_kind, got_mode, got_extra) = built[rel], archived[rel]
        name = rel or APP
        if kind != got_kind:
            problems.append(f"{name} is a {got_kind} in the archive, a {kind} in the app")
        elif kind != "link" and mode != got_mode:
            # A symlink's own mode is not portable (macOS keeps one, tar and Linux another); its target is.
            problems.append(f"{name} has mode {got_mode:o} in the archive, {mode:o} in the app")
        elif kind == "link" and extra != got_extra:
            problems.append(f"{name} points at {got_extra!r} in the archive, {extra!r} in the app")
        elif kind == "file" and extra != got_extra:
            problems.append(f"{name} has other bytes in the archive")
    if len(problems) > limit:
        problems = problems[:limit] + [f"… and {len(problems) - limit} more"]
    return problems


def unpack(archive: Path, work: Path) -> Path:
    """Unpacks into work/unpacked/CrateMind.app, the place the plugin's first-part drop gives."""
    target = work / "unpacked"
    if target.exists():
        shutil.rmtree(target)
    target.mkdir(parents=True)
    with tarfile.open(archive, "r:gz") as tar:
        # Names were checked in tree_of_archive; "tar" keeps modes and refuses anything outside target.
        # (An interpreter without extraction filters, before 3.12, extracts the checked names as they are.)
        tar.extractall(target, **({"filter": "tar"} if hasattr(tarfile, "tar_filter") else {}))
    return target / APP


def check_plist(app: Path, version: str) -> list[str]:
    try:
        info = plistlib.loads((app / "Contents/Info.plist").read_bytes())
    except (OSError, plistlib.InvalidFileException, ValueError) as error:
        raise CannotMeasure(f"cannot read the unpacked Info.plist: {error}") from error
    try:
        problems = hidden_ids.plist_problems(info)
    except hidden_ids.CannotMeasure as error:
        raise CannotMeasure(str(error)) from error
    shown = info.get("CFBundleShortVersionString")
    if shown != version:
        problems.append(f"CFBundleShortVersionString is {shown!r}, latest.json announces {version!r}")
    return problems


def check_tool(tool: str, arguments: list[str]) -> list[str]:
    path = shutil.which(tool)
    if not path:
        raise CannotMeasure(f"{tool} is not available here")
    result = subprocess.run([path, *arguments], capture_output=True, text=True, check=False)
    output = (result.stderr + result.stdout).strip()
    print(f"{tool}: {output}" if output else f"{tool}: exit {result.returncode}")
    return [] if result.returncode == 0 else [f"exit {result.returncode}: {output}"]


def check_gatekeeper(app: Path) -> list[str]:
    """spctl's online assessment; a machine with Gatekeeper turned off accepts anything, so that is UNKNOWN."""
    spctl = shutil.which("spctl")
    if not spctl:
        raise CannotMeasure("spctl is not available here")
    status = subprocess.run([spctl, "--status"], capture_output=True, text=True, check=False)
    if "disabled" in (status.stdout + status.stderr):
        raise CannotMeasure("Gatekeeper assessments are disabled on this machine")
    result = subprocess.run([spctl, "--assess", "--type", "execute", "-vv", str(app)], capture_output=True, text=True, check=False)
    output = (result.stderr + result.stdout).strip()
    print(f"spctl: {output}")
    if "override=security disabled" in output:
        raise CannotMeasure("Gatekeeper accepted only because security is turned off")
    return [] if result.returncode == 0 else [f"exit {result.returncode}: {output}"]


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--archive", required=True, type=Path)
    parser.add_argument("--signature", required=True, type=Path)
    parser.add_argument("--manifest", required=True, type=Path)
    parser.add_argument("--app", required=True, type=Path, help="the app the DMG was made from (build/dmg/CrateMind.app)")
    parser.add_argument("--work", type=Path, default=None, help="scratch folder for the unpacked app (a new temp folder by default)")
    parser.add_argument("--config", type=Path, default=CONFIG)
    args = parser.parse_args(argv)
    work = args.work or Path(tempfile.mkdtemp(prefix="updater-proof-"))
    report = Report()

    inputs_ok = True
    for name, path in (("archive", args.archive), ("signature", args.signature), ("manifest", args.manifest)):
        if not path.is_file():
            report.unknown.append(f"{name}: {path} does not exist")
            inputs_ok = False
    try:
        key = public_key(args.config)
    except CannotMeasure as error:
        report.unknown.append(f"public key: {error}")
        key = None
    data = None
    if inputs_ok:
        try:
            data = read_manifest(args.manifest)
        except CannotMeasure as error:
            report.unknown.append(f"manifest: {error}")
    signature_text = args.signature.read_text(encoding="utf-8") if args.signature.is_file() else ""
    version = data.get("version") if isinstance(data, dict) and isinstance(data.get("version"), str) else None

    if data is not None:
        report.run("manifest", check_manifest, data, signature_text)
    if data is not None and key and version:
        report.run("signature and signed version", check_signature, args.archive, signature_text, key, version, work)
    if args.archive.is_file():
        result = report.run("archive entries", tree_of_archive, args.archive)
        archived = result[1] if isinstance(result, tuple) else None
        if archived is not None:
            report.run("archive against the DMG's app", lambda: compare_trees(archived, tree_of_app(args.app)))
            if not any(problem.startswith("archive entries:") for problem in report.failed):
                try:
                    unpacked = unpack(args.archive, work)
                except (OSError, tarfile.TarError) as error:
                    report.unknown.append(f"unpack: {error}")
                    unpacked = None
                if unpacked is not None:
                    if version:
                        report.run("unpacked Info.plist", check_plist, unpacked, version)
                    report.run("codesign", check_tool, "codesign", ["--verify", "--deep", "--strict", "--verbose=2", str(unpacked)])
                    report.run("Gatekeeper", check_gatekeeper, unpacked)

    for line in report.passed:
        print(f"ok: {line}")
    for line in report.unknown:
        print(f"UNKNOWN: {line}", file=sys.stderr)
    for line in report.failed:
        print(f"::error::{line}", file=sys.stderr)
    code = report.code()
    print({0: "updater archive proven", 1: "updater archive refused", UNKNOWN: "UNKNOWN: the updater archive is not proven"}[code])
    return code


if __name__ == "__main__":
    raise SystemExit(main())
