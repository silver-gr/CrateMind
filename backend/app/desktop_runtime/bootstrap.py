"""Frozen executable entry. Only explicit parent paths can select application data."""
from __future__ import annotations

import argparse
import contextlib
import json
import logging
import os
import sys
import threading
import time
from pathlib import Path

from .protocol import ParentProtocol, load_desktop_init, read_record, speak_utf8


def run_helper(init: dict, args, protocol) -> int:
    from ..library_exchange.operations import apply_import, load_import_preview
    root = Path(init["paths"]["app_data"]).resolve()
    preview = load_import_preview(root, args.preview_id)
    metadata = json.loads((root / "exchange/previews" / args.preview_id / "desktop.json").read_text(encoding="utf-8"))
    if metadata["expires_at_unix"] <= time.time() or metadata["decision"] != args.decision:
        raise ValueError("Η προεπισκόπηση έληξε ή άλλαξε.")
    if args.decision == "replace" and args.local_digest != metadata["local_digest"]:
        raise ValueError("Μη έγκυρη επιβεβαίωση αντικατάστασης.")
    apply_import(preview, root, decision=args.decision, confirmation_digest=args.local_digest)
    protocol.emit("HELPER_RESULT", ok=True)
    return 0


def run_server(init: dict, protocol) -> int:
    from .config import configure_environment, resolve_desktop_paths
    from .preferences import recover_oversize_preferences
    from ..services.dataset_access import DatasetLease
    from ..library_exchange.operations import initialize_empty, recover_exchange_intent

    paths = resolve_desktop_paths(init)
    with DatasetLease.acquire(paths.app_data, "desktop-service") as lease:
        recover_oversize_preferences(paths.app_data)
        recover_exchange_intent(paths.app_data)
        # A requested backup restore is made here: under the lease, before anything opens a database.
        from ..services.restore import carry_out_pending
        carry_out_pending(paths.app_data)
        initialize_empty(paths.app_data, lease=lease)
        configure_environment(init, paths)
        from .server import bind_loopback, create_desktop_app
        import uvicorn
        with contextlib.closing(bind_loopback()) as sock:
            port = sock.getsockname()[1]
            app = create_desktop_app(init, paths, protocol, lease, port)
            server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port,
                access_log=False, proxy_headers=False, timeout_graceful_shutdown=4,
                log_level="warning", ws="none"))
            finished = threading.Event()

            def shutdown():
                server.should_exit = True
                from ..services.media_tools import media_tools
                media_tools.stop_all()
                if not finished.wait(6):
                    os._exit(1)  # parent EOF must not leave an orphan writer

            def watch_parent():
                try:
                    while record := read_record(sys.stdin):
                        if record.get("type") == "SHUTDOWN":
                            if record.get("launch_id") != init["launch_id"]:
                                raise ValueError("Μη έγκυρο κλείσιμο συνεδρίας.")
                            break
                        protocol.receive(record)
                except (ValueError, OSError):
                    logging.getLogger(__name__).warning("parent_protocol_closed")
                finally:
                    protocol.close()
                    shutdown()

            threading.Thread(target=watch_parent, daemon=True, name="desktop-parent").start()
            protocol.emit("BOUND", launch_id=init["launch_id"], port=port)
            try:
                server.run(sockets=[sock])
            finally:
                from ..services.media_tools import media_tools
                media_tools.stop_all()
                try:
                    # A set video under way: its ffmpeg ends and its .part.mp4 goes, never an orphan left behind.
                    from ..services import set_video
                    set_video.stop()
                except Exception:  # never block shutdown
                    logging.getLogger(__name__).exception("set_video_stop_failed")
                try:
                    # Analysis children must not outlive the dataset lease.
                    from ..jobs import worker
                    worker.stop_analysis_processes(2)
                except Exception:  # never block shutdown
                    logging.getLogger(__name__).exception("analysis_stop_failed")
                from ..db import get_engine
                get_engine().dispose()
                from ..services.dataset_access import maintenance_coordinator
                if maintenance_coordinator.active_operations:
                    # Do not release the dataset lease while daemon jobs can
                    # still write. Rust reaps the whole owned process tree.
                    os._exit(1)
                finished.set()
            protocol.emit("SHUTDOWN_COMPLETE")
    return 0


def self_test() -> int:
    import sqlite3
    import tempfile
    from contextlib import closing
    from ..library_exchange.operations import initialize_empty
    from ..services.schema_contract import load_schema_contract
    with tempfile.TemporaryDirectory(prefix="cratemind-self-test-") as temporary:
        dataset = initialize_empty(temporary)
        # closing(): the sqlite3 context manager only commits; an open file blocks the temp-dir cleanup on Windows.
        with closing(sqlite3.connect(dataset.catalog_path)) as db:
            assert db.execute("SELECT json_extract('{\"v\":1}', '$.v')").fetchone()[0] == 1
            db.execute("SELECT * FROM track_search LIMIT 0")
            db.execute("PRAGMA foreign_keys=ON")
            assert db.execute("PRAGMA foreign_keys").fetchone()[0] == 1
            json_each = db.execute("SELECT count(*) FROM json_each('[1,2]')").fetchone()[0]
        from ..services.text_fold import fold_text
        fold = fold_text("Μάνος")
        if json_each != 2 or fold != "μανοσ":
            raise RuntimeError("SQLite json_each or text folding is unavailable")
        # The live connections' password store: its backend and the system library behind it load; nothing is read.
        from ..services.streaming_sync import keychain
        password_store = type(keychain.backend()).__module__ if keychain.supported() else None
        forbidden = [name for name in ("scipy", "librosa", "essentia", "app.services.audio_analysis") if name in sys.modules]
        if forbidden:
            raise RuntimeError("Unexpected analysis dependencies")
        # The analysis child's DSP stack must import and JIT-compile in the frozen app.
        started = time.monotonic()
        from .spawn_probe import analyze_synthetic_clip, run_probes
        analysis = {**analyze_synthetic_clip(), "seconds": round(time.monotonic() - started, 3)}
        # Then the same work in spawned children, waited on as the scan waits.
        with tempfile.TemporaryDirectory(prefix="cratemind-spawn-probe-", ignore_cleanup_errors=True) as logs:
            os.environ["CRATEMIND_CHILD_LOG_DIR"] = logs
            probes = run_probes(Path(logs))
        failed = [probe for probe in probes if not probe["ok"]]
        if failed:
            raise RuntimeError("Spawn probes failed:\n" + "\n".join(
                f"{probe['name']}: {probe['error']} (exit code {probe['exit_code']}, {probe['seconds']} s)\n"
                f"{probe.get('child_log_tail', '')}" for probe in failed))
        print(json.dumps({"ok": True, "sqlite": sqlite3.sqlite_version,
                          "schema": load_schema_contract()["fingerprint"], "forbidden_imports": forbidden,
                          "json_each": json_each, "fold": fold, "password_store": password_store, "analysis": analysis,
                          "analysis_therapy": next(probe["result"]["therapy"] for probe in probes
                                                   if probe["name"] == "spawn-analysis"),
                          "spawn_probes": probes, "executable": sys.executable,
                          "base_executable": getattr(sys, "_base_executable", None)}))
    return 0


def main(argv=None) -> int:
    arguments = list(sys.argv[1:] if argv is None else argv)
    if arguments[:1] == ["--exchange-cli"]:
        # Explicit local operator entry, never exposed through the WebView/native
        # action bridge. Allows first enrollment/adoption without system Python.
        from ..library_exchange.cli import main as exchange_main
        return exchange_main(arguments[1:])
    parser = argparse.ArgumentParser()
    parser.add_argument("--self-test", action="store_true")
    parser.add_argument("--desktop-helper", choices=["apply-exchange"])
    parser.add_argument("--preview-id")
    parser.add_argument("--decision", choices=["import", "replace"], default="import")
    parser.add_argument("--local-digest")
    args = parser.parse_args(arguments)
    if args.self_test:
        return self_test()
    speak_utf8(sys.stdin, sys.stdout, sys.stderr)  # before the first line is read; the shell copies stderr into the log
    protocol = ParentProtocol(sys.stdout)
    try:
        init = load_desktop_init(sys.stdin)
        # Windows children would otherwise inherit the protocol pipes and block
        # behind the pending stdin read before their first line of Python.
        from .std_handles import isolate_child_std_handles
        isolate_child_std_handles()
        # Domain diagnostics must not corrupt the framed stdout protocol.
        with contextlib.redirect_stdout(sys.stderr):
            if args.desktop_helper:
                return run_helper(init, args, protocol)
            return run_server(init, protocol)
    except Exception as exc:
        if args.desktop_helper:
            protocol.emit("HELPER_RESULT", ok=False, error=str(exc))
        else:
            print("Η υπηρεσία CrateMind δεν ξεκίνησε: " + str(exc), file=sys.stderr)
            # The splash shows this instead of an exit code; English text stays in the log only.
            import errno
            reason = ("ο δίσκος είναι γεμάτος" if isinstance(exc, OSError) and exc.errno == errno.ENOSPC
                      else str(exc).rstrip(". ") if any("\u0370" <= ch <= "\u03ff" for ch in str(exc)) else "")
            try:
                protocol.emit("START_FAILED", message=f"Η υπηρεσία CrateMind δεν ξεκίνησε: {reason}." if reason
                              else "Η υπηρεσία CrateMind δεν ξεκίνησε. Η αιτία είναι γραμμένη στο αρχείο καταγραφής.")
            except (OSError, ValueError):
                pass
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
