"""The Mac updater pipeline in CI (stage 2 of .omc/plans/2026-12-08-title-bar-updates.md):
scripts/desktop/updater_manifest.py, which writes latest.json, and scripts/desktop/check_updater_archive.py,
which proves the archive before it is published, fed hand-made apps, tarballs and signatures; the public
key and endpoint committed in the preview config; and the steps' place in windows.yml.

Signatures are made with the minisign CLI and a key generated in tmp_path (the format `tauri signer sign`
writes: base64 of a minisign signature whose trusted comment carries `version:`). Without minisign those
tests skip with their reason, and the proof itself reports UNKNOWN."""
from __future__ import annotations

import base64
import importlib.util
import io
import json
import os
import plistlib
import re
import shutil
import subprocess
import sys
import tarfile
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
SCRIPTS = ROOT / "scripts/desktop"


def _load(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


manifest = _load("updater_manifest_under_test", SCRIPTS / "updater_manifest.py")
proof = _load("check_updater_archive_under_test", SCRIPTS / "check_updater_archive.py")
version_py = _load("version_for_updater", ROOT / "scripts/version.py")

WORKFLOW = (ROOT / ".github/workflows/windows.yml").read_text(encoding="utf-8")
PREVIEW_CONF = json.loads((ROOT / "native/src-tauri/tauri.preview.conf.json").read_text(encoding="utf-8"))
VERSION = "1.0.0-rc.2"
MINISIGN = shutil.which("minisign")
needs_minisign = pytest.mark.skipif(MINISIGN is None, reason="minisign is not installed (brew install minisign)")
needs_codesign = pytest.mark.skipif(shutil.which("codesign") is None, reason="codesign exists only on macOS")
# A minisign signature as tauri writes it (from the plugin's own tests), for checks that never verify it.
SIG_TEXT = ("untrusted comment: signature from tauri secret key\n"
            "RUTX5qZvdPSepPF2zsjvP/L/TQtBLRnWRvaq+4omK1UEugtQp/USrGiI1v762sDy3id3aor7bRC9ETyeot6lMHHrWoZ5hjUM1Qc=\n"
            "trusted comment: timestamp:1791649051\tfile:payload\tversion:2.0.0\n"
            "DDq2CLOEl5cQmC2eJRHlnZPVViOZsu1CjpPKQoei4A/XBfkDqGO0B+QMrcrHgEQ5qV3mne75tdFWhJpqUXh9AA==\n")
SIG = base64.b64encode(SIG_TEXT.encode()).decode()


# -- hand-made inputs ---------------------------------------------------------------------------------------

def make_app(root: Path, version: str = VERSION, **plist) -> Path:
    app = root / "CrateMind.app"
    (app / "Contents/MacOS").mkdir(parents=True)
    (app / "Contents/Resources/lib").mkdir(parents=True)
    info = {"CFBundleIdentifier": "gr.x3lixi.cratemind.preview", "CFBundleExecutable": "cratemind-native",
            "CFBundleName": "CrateMind", "CFBundleDisplayName": "CrateMind", "CFBundleShortVersionString": version}
    info.update(plist)
    (app / "Contents/Info.plist").write_bytes(plistlib.dumps(info))
    exe = app / "Contents/MacOS/cratemind-native"
    exe.write_bytes(b"\xcf\xfa\xed\xfe not really a binary")
    exe.chmod(0o755)
    (app / "Contents/Resources/lib/libthing.1.dylib").write_bytes(b"library")
    os.symlink("libthing.1.dylib", app / "Contents/Resources/lib/libthing.dylib")
    for path in app.rglob("*"):
        if path.is_dir() and not path.is_symlink():
            path.chmod(0o755)
    return app


def pack(app: Path, archive: Path, edit=None, extra: list[tuple[tarfile.TarInfo, bytes | None]] = ()) -> Path:
    """The CI's `tar -czf … -C build/dmg CrateMind.app`, with `edit(info)` applied to each entry first."""
    archive.parent.mkdir(parents=True, exist_ok=True)
    with tarfile.open(archive, "w:gz", format=tarfile.PAX_FORMAT) as tar:
        def add(info: tarfile.TarInfo):
            info = edit(info) if edit else info
            return info
        tar.add(app, arcname="CrateMind.app", filter=add)
        for info, data in extra:
            tar.addfile(info, io.BytesIO(data) if data is not None else None)
    return archive


def entry(name: str, data: bytes | None = b"x", kind=tarfile.REGTYPE) -> tuple[tarfile.TarInfo, bytes | None]:
    info = tarfile.TarInfo(name)
    info.type = kind
    info.mode = 0o644 if kind == tarfile.REGTYPE else 0o755
    info.size = len(data) if data is not None and kind == tarfile.REGTYPE else 0
    return info, data if kind == tarfile.REGTYPE else None


def archive_problems(app: Path, archive: Path) -> list[str]:
    problems, tree = proof.tree_of_archive(archive)
    return problems + proof.compare_trees(tree, proof.tree_of_app(app))


# -- the committed key and endpoint -------------------------------------------------------------------------

def test_the_preview_config_carries_the_owner_s_public_key_and_the_github_endpoint():
    updater = PREVIEW_CONF["plugins"]["updater"]
    key = base64.b64decode(updater["pubkey"]).decode()
    # The owner's key pair of 2026-12-08: a new key id means installed apps can no longer update.
    assert key.splitlines()[0] == "untrusted comment: minisign public key: ABAFEA1418468D18"
    assert key.splitlines()[1].startswith("RWQ") and len(key.splitlines()) == 2
    assert updater["requireSignedVersion"] is True
    assert updater["endpoints"] == [f"https://github.com/{manifest.REPOSITORY}/releases/latest/download/latest.json"]
    assert proof.public_key(proof.CONFIG) == key
    # The rest of the preview config is unchanged: the identifier is the library, the name the app's.
    assert PREVIEW_CONF["identifier"] == "gr.x3lixi.cratemind.preview" and PREVIEW_CONF["productName"] == "CrateMind"


def test_the_manifest_takes_the_versions_scripts_version_py_writes():
    assert manifest.SEMVER == version_py.SEMVER


# -- latest.json --------------------------------------------------------------------------------------------

def test_the_manifest_is_what_the_plugin_reads(tmp_path):
    sig = tmp_path / "a.sig"
    sig.write_text(SIG + "\n", encoding="utf-8")
    out = tmp_path / "upload/latest.json"
    code = manifest.main(["--version", VERSION, "--signature", str(sig), "--out", str(out), "--pub-date", "2026-12-08T10:00:00Z"])
    assert code == 0
    data = json.loads(out.read_text(encoding="utf-8"))
    assert data == {"version": VERSION, "pub_date": "2026-12-08T10:00:00Z", "platforms": {"darwin-aarch64": {
        "signature": SIG,
        "url": f"https://github.com/silver-gr/CrateMind/releases/download/v{VERSION}/CrateMind-mac-arm64.app.tar.gz"}}}
    assert proof.check_manifest(data, sig.read_text()) == []


def test_the_manifest_s_own_date_is_rfc_3339_utc():
    stamp = manifest.manifest(VERSION, SIG)["pub_date"]
    assert re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ", stamp)


@pytest.mark.parametrize("args,why", [(["--version", "1.0"], "version"), (["--version", "v1.0.0"], "version"),
                                      (["--pub-date", "2026-12-08 10:00"], "time zone"),
                                      (["--pub-date", "yesterday"], "RFC 3339"),
                                      # fromisoformat takes these; the plugin's Rfc3339 parser refuses them.
                                      (["--pub-date", "20261208T100000Z"], "RFC 3339"),
                                      (["--pub-date", "2026-12-08 10:00:00Z"], "RFC 3339"),
                                      (["--pub-date", "2026-12-08T10:00Z"], "RFC 3339"),
                                      (["--repository", "not a repo"], "repository")])
def test_a_bad_value_writes_nothing(tmp_path, capsys, args, why):
    sig = tmp_path / "a.sig"
    sig.write_text(SIG, encoding="utf-8")
    out = tmp_path / "latest.json"
    base = {"--version": VERSION}
    base.update(dict(zip(args[::2], args[1::2])))
    flat = [item for pair in base.items() for item in pair]
    assert manifest.main([*flat, "--signature", str(sig), "--out", str(out)]) == 1
    assert why in capsys.readouterr().err and not out.exists()


@pytest.mark.parametrize("text", ["not base64 !", base64.b64encode(b"just text").decode()])
def test_a_signature_that_is_not_minisign_is_refused(tmp_path, text):
    sig = tmp_path / "a.sig"
    sig.write_text(text, encoding="utf-8")
    assert manifest.main(["--version", VERSION, "--signature", str(sig), "--out", str(tmp_path / "l.json")]) == 1


def test_a_missing_signature_is_unknown(tmp_path, capsys):
    code = manifest.main(["--version", VERSION, "--signature", str(tmp_path / "none.sig"), "--out", str(tmp_path / "l.json")])
    assert code == manifest.UNKNOWN and "UNKNOWN" in capsys.readouterr().err


@pytest.mark.parametrize("change,needle", [
    (lambda d: d.update(version=None), "no version"),
    (lambda d: d.pop("pub_date"), "pub_date"),
    (lambda d: d["platforms"].clear(), "darwin-aarch64"),
    (lambda d: d["platforms"]["darwin-aarch64"].update(url="https://example.com/x.tar.gz"), "url"),
    (lambda d: d["platforms"]["darwin-aarch64"].update(
        url=manifest.archive_url("silver-gr/CrateMind", "1.0.0-rc.1")), "url"),
    (lambda d: d["platforms"]["darwin-aarch64"].update(signature="other"), "signature"),
])
def test_the_proof_refuses_a_manifest_that_misleads(change, needle):
    data = manifest.manifest(VERSION, SIG)
    change(data)
    problems = proof.check_manifest(data, SIG)
    assert problems and any(needle in problem for problem in problems)


def test_the_signed_version_is_read_as_the_plugin_reads_it():
    assert proof.signed_version("timestamp:1\tfile:app.tar.gz\tversion:1.2.3") == "1.2.3"
    assert proof.signed_version("timestamp:1\tfile:app-version:2.zip") is None
    assert proof.signed_version("timestamp:1\tfile:app.tar.gz") is None


# -- the archive against the DMG's app ----------------------------------------------------------------------

def test_the_archive_ci_makes_matches_its_app(tmp_path):
    app = make_app(tmp_path / "dmg")
    assert archive_problems(app, pack(app, tmp_path / "a.tar.gz")) == []


@needs_codesign
def test_the_ci_s_tar_command_writes_no_apple_double_entries(tmp_path):
    app = make_app(tmp_path / "dmg")
    subprocess.run(["xattr", "-w", "com.example.note", "hello", str(app / "Contents/Resources/lib/libthing.1.dylib")], check=True)
    archive = tmp_path / "ci.tar.gz"
    command = re.search(r"COPYFILE_DISABLE=1 (tar [^\n]+)", WORKFLOW).group(1).split()
    command = [str(archive) if part.endswith(".app.tar.gz") else str(tmp_path / "dmg") if part == "build/dmg" else part
               for part in command]
    subprocess.run(command, env=dict(os.environ, COPYFILE_DISABLE="1"), check=True)
    assert archive_problems(app, archive) == []
    # Without the flags macOS tar would have written the attribute as a ._ entry.
    plain = tmp_path / "plain.tar.gz"
    subprocess.run(["tar", "-czf", str(plain), "-C", str(tmp_path / "dmg"), "CrateMind.app"],
                   env={k: v for k, v in os.environ.items() if k != "COPYFILE_DISABLE"}, check=True)
    assert any("AppleDouble" in problem for problem in proof.tree_of_archive(plain)[0])


@pytest.mark.parametrize("extra,needle", [
    (entry("Other.app/Contents/Info.plist"), "one top-level"),
    (entry("CrateMind.app/Contents/._Info.plist"), "AppleDouble"),
    (entry("._CrateMind.app"), "one top-level"),
    (entry("CrateMind.app/../../evil"), "unsafe"),
    (entry("CrateMind.app/Contents/fifo", kind=tarfile.FIFOTYPE), "neither"),
    # The plugin's entry.unpack resolves a hard link's target from the current folder, not the bundle.
    (entry("CrateMind.app/Contents/hard", kind=tarfile.LNKTYPE), "neither"),
])
def test_an_entry_the_plugin_would_misplace_is_refused(tmp_path, extra, needle):
    app = make_app(tmp_path / "dmg")
    problems = archive_problems(app, pack(app, tmp_path / "a.tar.gz", extra=[extra]))
    assert any(needle in problem for problem in problems), problems


@needs_codesign
def test_a_sparse_file_is_packed_plainly_by_the_ci_s_command_and_refused_from_plain_tar(tmp_path):
    """bsdtar reads holes by default and writes a PAX GNU sparse 1.0 entry, which the plugin's tar crate
    would unpack as GNUSparseFile.0/<file> holding the sparse map. The CI's command must write a plain entry,
    and the proof must refuse a sparse one whatever tar wrote."""
    app = make_app(tmp_path / "dmg")
    with open(app / "Contents/Resources/holey", "wb") as handle:
        handle.write(b"a")
        handle.seek(8 * 1024 * 1024)
        handle.write(b"b")
    command = re.search(r"COPYFILE_DISABLE=1 (tar [^\n]+)", WORKFLOW).group(1).split()
    archive = tmp_path / "ci.tar.gz"
    command = [str(archive) if part.endswith(".app.tar.gz") else str(tmp_path / "dmg") if part == "build/dmg" else part
               for part in command]
    subprocess.run(command, env=dict(os.environ, COPYFILE_DISABLE="1"), check=True)
    assert archive_problems(app, archive) == []
    plain = tmp_path / "plain.tar.gz"
    subprocess.run(["tar", "--no-xattrs", "--no-mac-metadata", "-czf", str(plain), "-C", str(tmp_path / "dmg"),
                    "CrateMind.app"], env=dict(os.environ, COPYFILE_DISABLE="1"), check=True)
    with tarfile.open(plain) as tar:
        if not any(member.issparse() for member in tar):
            pytest.skip("this file system or tar wrote no sparse entry, so the refusal cannot be measured here")
    assert any("sparse entry" in problem for problem in proof.tree_of_archive(plain)[0])


def test_a_leading_dot_folder_is_refused(tmp_path):
    app = make_app(tmp_path / "dmg")
    archive = tmp_path / "dot.tar.gz"
    with tarfile.open(archive, "w:gz") as tar:
        tar.add(app, arcname="./CrateMind.app")
    problems, _ = proof.tree_of_archive(archive)
    assert problems and all("unsafe" in problem for problem in problems)


def _mode(info: tarfile.TarInfo) -> tarfile.TarInfo:
    if info.name.endswith("MacOS/cratemind-native"):
        info.mode = 0o644
    return info


def _link(info: tarfile.TarInfo) -> tarfile.TarInfo:
    if info.issym():
        info.linkname = "libother.dylib"
    return info


def _drop(info: tarfile.TarInfo) -> tarfile.TarInfo | None:
    return None if info.name.endswith("libthing.1.dylib") else info


@pytest.mark.parametrize("edit,needle", [(_mode, "mode 644"), (_link, "points at 'libother.dylib'"),
                                         (_drop, "missing from the archive")])
def test_an_archive_that_differs_from_the_app_is_refused(tmp_path, edit, needle):
    app = make_app(tmp_path / "dmg")
    problems = archive_problems(app, pack(app, tmp_path / "a.tar.gz", edit=edit))
    assert any(needle in problem for problem in problems), problems


def test_other_bytes_and_an_extra_file_are_refused(tmp_path):
    app = make_app(tmp_path / "dmg")
    archive = pack(app, tmp_path / "a.tar.gz")
    (app / "Contents/Resources/lib/libthing.1.dylib").write_bytes(b"changed")
    (app / "Contents/Resources/new.txt").write_bytes(b"new")
    problems = archive_problems(app, archive)
    assert any("other bytes" in p for p in problems) and any("missing from the archive: Contents/Resources/new.txt" in p for p in problems)


def test_an_unreadable_archive_or_app_is_unknown(tmp_path):
    bad = tmp_path / "bad.tar.gz"
    bad.write_bytes(b"not gzip")
    with pytest.raises(proof.CannotMeasure):
        proof.tree_of_archive(bad)
    with pytest.raises(proof.CannotMeasure):
        proof.tree_of_app(tmp_path / "nowhere.app")


# -- the unpacked app ---------------------------------------------------------------------------------------

def test_the_unpacked_app_keeps_its_version_and_hidden_ids(tmp_path):
    app = make_app(tmp_path / "dmg")
    unpacked = proof.unpack(pack(app, tmp_path / "a.tar.gz"), tmp_path / "work")
    assert proof.check_plist(unpacked, VERSION) == []
    assert any("CFBundleShortVersionString" in p for p in proof.check_plist(unpacked, "1.0.0"))
    assert os.readlink(unpacked / "Contents/Resources/lib/libthing.dylib") == "libthing.1.dylib"
    assert (unpacked / "Contents/MacOS/cratemind-native").stat().st_mode & 0o777 == 0o755


def test_an_unpacked_app_with_other_ids_fails_and_one_without_a_name_is_unknown(tmp_path):
    other = make_app(tmp_path / "a", CFBundleIdentifier="gr.x3lixi.cratemind")
    assert any("CFBundleIdentifier" in p for p in proof.check_plist(other, VERSION))
    nameless = make_app(tmp_path / "b")
    info = plistlib.loads((nameless / "Contents/Info.plist").read_bytes())
    del info["CFBundleDisplayName"]
    (nameless / "Contents/Info.plist").write_bytes(plistlib.dumps(info))
    with pytest.raises(proof.CannotMeasure):
        proof.check_plist(nameless, VERSION)


# -- the signature (minisign, as the plugin's minisign-verify reads it) -------------------------------------

def ed25519_flag() -> list[str]:
    """minisign 2 makes SLH-DSA keys unless given -E; 0.12 (the CI runner's Homebrew bottle) makes Ed25519 keys and has
    no -E. The plugin reads Ed25519 only."""
    shown = subprocess.run([MINISIGN, "-h"], capture_output=True, text=True)
    return ["-E"] if "Ed25519 key instead" in shown.stdout + shown.stderr else []


def minisign_key(folder: Path) -> tuple[Path, Path]:
    folder.mkdir(parents=True, exist_ok=True)
    public, secret = folder / "key.pub", folder / "key.sec"
    subprocess.run([MINISIGN, "-G", *ed25519_flag(), "-W", "-p", str(public), "-s", str(secret)],
                   check=True, capture_output=True)
    return public, secret


def tauri_signature(secret: Path, file: Path, comment: str) -> str:
    """What `tauri signer sign --app-version` writes: base64 of the minisign signature."""
    sig = file.with_name(file.name + ".minisig")
    subprocess.run([MINISIGN, "-S", "-s", str(secret), "-m", str(file), "-x", str(sig), "-t", comment],
                   check=True, capture_output=True)
    return base64.b64encode(sig.read_bytes()).decode()


@needs_minisign
def test_a_signature_for_this_version_by_this_key_passes(tmp_path):
    public, secret = minisign_key(tmp_path / "keys")
    archive = tmp_path / "a.tar.gz"
    archive.write_bytes(b"payload")
    sig = tauri_signature(secret, archive, f"timestamp:1\tfile:a.tar.gz\tversion:{VERSION}")
    assert proof.check_signature(archive, sig, public.read_text(), VERSION, tmp_path / "w") == ([], VERSION)


@needs_minisign
@pytest.mark.parametrize("case", ["other version", "no version", "changed archive", "other key"])
def test_a_signature_the_app_would_refuse_is_refused(tmp_path, case):
    public, secret = minisign_key(tmp_path / "keys")
    other_public, other_secret = minisign_key(tmp_path / "other")
    archive = tmp_path / "a.tar.gz"
    archive.write_bytes(b"payload")
    comment = {"other version": "timestamp:1\tfile:a.tar.gz\tversion:1.0.0-rc.1",
               "no version": "timestamp:1\tfile:a.tar.gz"}.get(case, f"timestamp:1\tfile:a.tar.gz\tversion:{VERSION}")
    sig = tauri_signature(other_secret if case == "other key" else secret, archive, comment)
    if case == "changed archive":
        archive.write_bytes(b"payload!")
    problems, _ = proof.check_signature(archive, sig, public.read_text(), VERSION, tmp_path / "w")
    assert len(problems) == 1
    assert {"other version": "1.0.0-rc.1", "no version": "--app-version",
            "changed archive": "minisign refused", "other key": "minisign refused"}[case] in problems[0]


def test_without_minisign_the_signature_is_unknown(tmp_path, monkeypatch):
    monkeypatch.setattr(proof.shutil, "which", lambda name: None)
    with pytest.raises(proof.CannotMeasure, match="minisign"):
        proof.check_signature(tmp_path / "a", SIG, "key", VERSION, tmp_path / "w")


def test_with_gatekeeper_off_the_assessment_is_unknown(tmp_path, monkeypatch):
    monkeypatch.setattr(proof.shutil, "which", lambda name: "/usr/sbin/spctl")
    monkeypatch.setattr(proof.subprocess, "run", lambda *a, **k: subprocess.CompletedProcess(a, 0, "assessments disabled\n", ""))
    with pytest.raises(proof.CannotMeasure, match="disabled"):
        proof.check_gatekeeper(tmp_path)


# -- the whole proof ----------------------------------------------------------------------------------------

def run_proof(tmp_path: Path, archive: Path, sig: Path, latest: Path, app: Path, path_env: str | None = None,
              config: Path | None = None) -> subprocess.CompletedProcess:
    env = dict(os.environ)
    if path_env is not None:
        env["PATH"] = path_env
    command = [sys.executable, str(SCRIPTS / "check_updater_archive.py"), "--archive", str(archive),
               "--signature", str(sig), "--manifest", str(latest), "--app", str(app), "--work", str(tmp_path / "work")]
    if config:
        command += ["--config", str(config)]
    return subprocess.run(command, capture_output=True, text=True, env=env, check=False)


def test_missing_inputs_are_unknown_never_a_pass(tmp_path):
    app = make_app(tmp_path / "dmg")
    result = run_proof(tmp_path, tmp_path / "none.tar.gz", tmp_path / "none.sig", tmp_path / "none.json", app)
    assert result.returncode == proof.UNKNOWN and "UNKNOWN" in result.stderr


def test_without_the_tools_a_good_archive_is_unknown_never_a_pass(tmp_path):
    app = make_app(tmp_path / "dmg")
    archive = pack(app, tmp_path / "upload/CrateMind-mac-arm64.app.tar.gz")
    sig = tmp_path / "a.sig"
    sig.write_text(SIG, encoding="utf-8")
    latest = tmp_path / "latest.json"
    latest.write_text(json.dumps(manifest.manifest(VERSION, SIG)), encoding="utf-8")
    result = run_proof(tmp_path, archive, sig, latest, app, path_env=str(tmp_path / "empty"))
    assert result.returncode == proof.UNKNOWN, result.stdout + result.stderr
    for name in ("minisign", "codesign", "spctl"):
        assert f"{name} is not" in result.stderr
    assert "ok: archive against the DMG's app" in result.stdout and "ok: unpacked Info.plist" in result.stdout


@needs_minisign
def test_a_failed_check_beats_an_unknown_one(tmp_path):
    public, secret = minisign_key(tmp_path / "keys")
    config = tmp_path / "conf.json"
    config.write_text(json.dumps({"plugins": {"updater": {"pubkey": base64.b64encode(public.read_bytes()).decode()}}}))
    app = make_app(tmp_path / "dmg")
    archive = pack(app, tmp_path / "upload/CrateMind-mac-arm64.app.tar.gz")
    sig_text = tauri_signature(secret, archive, "timestamp:1\tfile:x\tversion:1.0.0-rc.1")
    sig = tmp_path / "a.sig"
    sig.write_text(sig_text, encoding="utf-8")
    latest = tmp_path / "latest.json"
    latest.write_text(json.dumps(manifest.manifest(VERSION, sig_text)), encoding="utf-8")
    minisign_only = tmp_path / "bin"
    minisign_only.mkdir()
    os.symlink(MINISIGN, minisign_only / "minisign")
    result = run_proof(tmp_path, archive, sig, latest, app, path_env=str(minisign_only), config=config)
    assert result.returncode == 1, result.stdout + result.stderr
    assert "signed for version '1.0.0-rc.1'" in result.stderr


# -- the steps in windows.yml -------------------------------------------------------------------------------

def _mac_job() -> str:
    return WORKFLOW.split("  macos-arm64:\n", 1)[1].split("\n  release:\n", 1)[0]


def _step(job: str, name: str) -> str:
    return job.split(f"- name: {name}\n", 1)[1].split("\n      - ", 1)[0]


def test_the_mac_job_builds_signs_writes_and_proves_the_archive_after_the_dmg_and_uploads_it():
    job = _mac_job()
    order = ["xcrun stapler staple", "- name: Updater archive\n", "- name: Sign the updater archive",
             "- name: Updater manifest", "- name: Updater archive proof", "- name: Files to upload",
             "name: cratemind-macos-arm64"]
    places = [job.index(marker) for marker in order]
    assert places == sorted(places)
    archive = _step(job, "Updater archive")
    assert "COPYFILE_DISABLE=1 tar --no-xattrs --no-mac-metadata --no-read-sparse -czf build/upload/CrateMind-mac-arm64.app.tar.gz -C build/dmg CrateMind.app" in archive
    sign = _step(job, "Sign the updater archive")
    assert '--app-version "$(python3 ../scripts/version.py show)"' in sign
    assert "mv ../build/upload/CrateMind-mac-arm64.app.tar.gz.sig ../build/updater/" in sign
    assert "scripts/desktop/updater_manifest.py" in _step(job, "Updater manifest")
    check = _step(job, "Updater archive proof")
    assert "brew install minisign" in check and "scripts/desktop/check_updater_archive.py" in check
    assert "--app build/dmg/CrateMind.app" in check
    upload = job.split("name: cratemind-macos-arm64", 1)[1]
    assert "if-no-files-found: error" in upload and "path: build/upload/" in upload
    files = _step(job, "Files to upload")
    assert "cp build/CrateMind-mac-arm64.dmg build/upload/" in files and "test ! -e build/upload/CrateMind-mac-arm64.app.tar.gz.sig" in files
    gate = "if: env.CRATEMIND_MACOS_SIGN_IDENTITY != '' && steps.signing.outputs.updater == 'true'"
    for name in ("Updater archive", "Sign the updater archive", "Updater manifest", "Updater archive proof"):
        assert gate in _step(job, name), name


def test_the_updater_key_reaches_only_the_signing_step_and_a_tag_needs_it():
    job = _mac_job()
    for secret in ("TAURI_SIGNING_PRIVATE_KEY", "TAURI_SIGNING_PRIVATE_KEY_PASSWORD"):
        values = [m.start() for m in re.finditer(rf"\$\{{\{{ secrets\.{secret} \}}\}}", WORKFLOW)]
        assert len(values) == 1, secret
        assert f"{secret}: ${{{{ secrets.{secret} }}}}" in _step(job, "Sign the updater archive")
    # No job-level env anywhere carries a secret (AGENTS: never put a secret in a job's env).
    for block in re.findall(r"\n    env:\n((?:      .*\n)+)", WORKFLOW):
        assert "secrets." not in block
    present = _step(job, "Signing secrets present")
    assert "HAS_UPDATER_KEY: ${{ secrets.TAURI_SIGNING_PRIVATE_KEY != '' && secrets.TAURI_SIGNING_PRIVATE_KEY_PASSWORD != '' }}" in present
    assert 'echo "updater=$HAS_UPDATER_KEY" >> "$GITHUB_OUTPUT"' in present
    assert '[[ "$GITHUB_REF" == refs/tags/v* ]] && [ "$HAS_UPDATER_KEY" != true ]' in present


def test_only_the_release_workflow_s_mac_build_is_a_release_build():
    job = _mac_job()
    assert 'CRATEMIND_RELEASE_BUILD: "1"' in _step(job, "Preview app")
    assert WORKFLOW.count('CRATEMIND_RELEASE_BUILD: "1"') == 2


def test_the_release_publishes_every_cratemind_artifact_so_the_archive_and_latest_json_too():
    release = WORKFLOW.split("\n  release:\n", 1)[1]
    assert "pattern: cratemind-*" in release and "merge-multiple: true" in release
    assert 'gh release create "$GITHUB_REF_NAME" dist/*' in release
    assert "macos-arm64" in release.split("needs:", 1)[1].split("\n", 1)[0]
