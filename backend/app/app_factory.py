"""Application construction. Importing this module does not open a database."""
from __future__ import annotations

import sys
import time
from contextlib import ExitStack, asynccontextmanager
from contextvars import copy_context
from threading import Thread, Timer

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from .runtime_profile import DEFERRED_ROUTES, RuntimeProfile, runtime_profile


def unavailable():
    return JSONResponse(status_code=501, content={
        "detail": "Αυτή η λειτουργία είναι διαθέσιμη στη web εφαρμογή. Τα αποθηκευμένα αποτελέσματα παραμένουν διαθέσιμα εδώ.",
        "code": "web_workflow_required",
    })


def _tell_parent_start_failed(app: FastAPI, message: str) -> None:
    """The desktop shell shows `message` on its splash instead of an exit code (protocol START_FAILED)."""
    protocol = getattr(app.state, "parent_protocol", None)
    if protocol is not None:
        try:
            protocol.emit("START_FAILED", message=message)
        except (OSError, ValueError):
            pass


@asynccontextmanager
async def lifespan(app: FastAPI):
    from .config import get_settings
    from .db import (LaunchBackupFailed, LaunchRefused, backup_on_launch, get_engine, init_db, launch_backup_decision,
                     launch_phase, migrate_fts_index)
    from .jobs.worker import recover_orphan_jobs
    from .services import names_store, names_switch
    from .services.dataset_access import DatasetLease
    from sqlmodel import Session

    with ExitStack() as stack:
        if getattr(app.state, "owns_dataset_lease", False):
            from .services.dataset_access import maintenance_coordinator
            def release_when_idle():
                # A daemon job can outlive ASGI shutdown. Keep OS ownership
                # until it finishes or the process exits, never expose its pair.
                if not maintenance_coordinator.active_operations:
                    app.state.dataset_lease.release()
                else:
                    import threading
                    def drain():
                        from .services.dataset_access import MaintenanceBusyError
                        while True:
                            try:
                                with maintenance_coordinator.enter_maintenance(timeout_s=5):
                                    app.state.dataset_lease.release()
                                return
                            except MaintenanceBusyError:
                                continue
                    threading.Thread(target=drain, daemon=True, name="dataset-shutdown-drain").start()
            stack.callback(release_when_idle)
        stack.enter_context(runtime_profile(app.state.runtime_profile))
        settings = get_settings()
        launch_phase.clear()
        init_seconds = 0.0
        if settings.dataset_root:
            lease = getattr(app.state, "dataset_lease", None)
            if lease is None:
                lease = stack.enter_context(DatasetLease.acquire(settings.dataset_root, "service"))
                app.state.dataset_lease = lease
            if settings.db_file.is_file():
                try:
                    backup_on_launch()  # before additive startup migrations
                except LaunchBackupFailed as failed:
                    # db.OPEN_WITHOUT_DAILY_BACKUP: open with a warning, or refuse with the reason in words.
                    print(f"CrateMind: {failed}", file=sys.stderr, flush=True)
                    try:
                        launch_phase["backup_warning"] = launch_backup_decision(failed, settings.db_file)
                    except LaunchRefused as refused:
                        _tell_parent_start_failed(app, str(refused))
                        raise
                    launch_phase["backup"] = f"failed:{failed.reason}"
        mark = time.perf_counter()
        init_db()
        if settings.dataset_root:
            from .services.identity_library import database_path
            from .services.schema_contract import initialize_known_identity_schema
            import sqlite3
            identity = database_path(settings.db_file)
            if identity.is_file():
                with sqlite3.connect(identity) as connection:
                    initialize_known_identity_schema(connection)
        init_seconds = time.perf_counter() - mark
        if not settings.dataset_root:
            backup_on_launch()
        migrate_fts_index()  # after the launch backup in both branches
        print(f"CrateMind backend phase: backup={launch_phase.get('backup', 'none')} "
              + " ".join(f"{key}={launch_phase.get(key, 0.0):.2f}s"
                         for key in ('decide', 'copy', 'verify', 'prune'))
              + f" init_db={init_seconds:.2f}s"
              + f" fts_rebuild={launch_phase.get('fts_rebuild', 0.0):.2f}s", file=sys.stderr, flush=True)
        with Session(get_engine()) as session:
            recover_orphan_jobs(session)
            names_on = names_switch.is_on(session)
        # Finish an open set recording before the runtime profile ends and before either lease is released.
        # Within ~2.5 s (bootstrap gives the shutdown 6 s).
        stack.callback(_close_recording)
        if app.state.runtime_profile is RuntimeProfile.DESKTOP_CORE:
            # The live connections: what has expired goes now, and a pull or a comparison ends before the lease does.
            from .services.streaming_sync import live_run
            live_run.launch()
            stack.callback(live_run.close)
        if names_on:
            # Give the first Library reads time to finish. request_run rechecks the switch when the timer fires.
            names_check = Timer(60, copy_context().run, (names_store.request_run, "launch"))
            names_check.daemon = True
            names_check.start()
            stack.callback(names_check.join)
            stack.callback(names_check.cancel)
        if app.state.runtime_profile is RuntimeProfile.DESKTOP_CORE:
            # The Library's first list, built while the window loads its page instead of after the page has asked for it.
            from .api import tracks
            first_list = Thread(target=copy_context().run, args=(tracks.build_first_list,), daemon=True,
                                name=tracks.FIRST_LIST_THREAD)
            first_list.start()
            # Closed again within its few seconds: a short wait, so that a quit is not held up. It only reads, and the
            # process ends right after.
            stack.callback(first_list.join, 1)
        yield


def _close_recording() -> None:
    try:
        from .services import recorder
        recorder.shutdown()
    except Exception as error:  # never stop the rest of the shutdown
        print(f"CrateMind: the open recording was not closed cleanly: {error!r}", file=sys.stderr, flush=True)


# POST routes that touch neither the catalog nor any file: not dataset operations, so they never hold maintenance
# back and are never answered dataset_busy. «Έξοδος OSC» posts once a second (api/osc_out.py).
NO_DATASET_WRITES = frozenset({"/api/osc-out"})
# Routes that enter maintenance themselves (an operation could not): «Ενεργοποίηση» of «Πηγές» (api/identity.py).
MAINTENANCE_ROUTES = frozenset({"/api/identity/activate"})
# Prefixes that admit themselves: the library transfer and the shell's own routes, and the live connections, which write
# only their own cache and take a short admission round each read of the identity library, so that «Διακοπή» and
# «Αποσύνδεση» work during an activation (api/streaming_live.py).
OWN_ADMISSION = ("/api/exchange/", "/api/desktop/", "/api/streaming/live/")


class RuntimeBoundary:
    """Track complete HTTP mutations, including their final identity update."""

    def __init__(self, app, profile: RuntimeProfile):
        self.app, self.profile = app, profile

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        from .services.dataset_access import maintenance_coordinator, DatasetBusyError

        path = scope.get("path", "")
        exchange = path.startswith(OWN_ADMISSION) or path in MAINTENANCE_ROUTES
        mutation = scope.get("method") not in {"GET", "HEAD", "OPTIONS"} and path not in NO_DATASET_WRITES
        mutation |= path == "/api/scan/status" or path.startswith("/api/identity/")
        with runtime_profile(self.profile), ExitStack() as stack:
            try:
                # The written debrief admits its own two short operations around the provider wait.
                split_admission = scope.get("method") == "POST" and path == "/api/mix-debrief/write"
                if mutation and not exchange and not split_admission:
                    stack.enter_context(maintenance_coordinator.operation(path))
            except DatasetBusyError:
                return await JSONResponse(status_code=409, content={
                    "detail": "Η συλλογή ετοιμάζεται για μεταφορά. Δοκίμασε ξανά σε λίγο.",
                    "code": "dataset_busy",
                })(scope, receive, send)
            await self.app(scope, receive, send)


def create_app(profile: RuntimeProfile | None = None, *, dataset_lease=None) -> FastAPI:
    """Select/recover an enrolled dataset under its lease before router/db imports."""
    from .config import Settings, get_settings
    from .runtime_profile import get_runtime_profile
    profile = RuntimeProfile(profile or get_runtime_profile())
    own_lease = False
    with runtime_profile(profile):
        raw = Settings(_env_file=None) if profile is RuntimeProfile.DESKTOP_CORE else Settings()
        if raw.dataset_root and dataset_lease is None:
            from .services.dataset_access import DatasetLease
            from .library_exchange.operations import recover_exchange_intent
            dataset_lease = DatasetLease.acquire(raw.dataset_root, "web-service")
            own_lease = True
            try:
                recover_exchange_intent(raw.dataset_root)
                # A restore asked for in the desktop app is made by whichever runner opens the dataset next.
                from .services.restore import carry_out_pending
                carry_out_pending(raw.dataset_root)
                get_settings.cache_clear()
            except BaseException:
                dataset_lease.release()
                raise
        try:
            app = _build_app(profile)
        except BaseException:
            if own_lease:
                dataset_lease.release()
            raise
        app.state.dataset_lease = dataset_lease
        app.state.owns_dataset_lease = own_lease
        if profile is RuntimeProfile.WEB and raw.dataset_root:
            from types import SimpleNamespace
            from pathlib import Path
            from .desktop_runtime.exchange_control import install_exchange_routes
            install_exchange_routes(app, SimpleNamespace(app_data=Path(raw.dataset_root).resolve()),
                                    None, dataset_lease)
        return app


def _build_app(profile: RuntimeProfile) -> FastAPI:
    with runtime_profile(profile):
        from .config import get_settings
        from .api import (artists, backups, deck_rescue, djay, drop_learning, duplicates, export, export_folder, facets,
                          gig_prep, history, mix_debrief,
                          identity, library_removal, milkdrop, music_mirror, now_playing, osc_out,
                          llm_settings, names_decisions, names_status, playlist_import, recordings, replace_list, scan, searches,
                          set_plan, set_reorder, set_transitions, sets, sound_families, streaming_sync, tags, taste_conversions,
                          tracks, traktor)

        app = FastAPI(title="CrateMind", version="1.4.0", lifespan=lifespan)
        app.state.runtime_profile = profile
        from .runtime_errors import WebWorkflowRequired

        @app.exception_handler(WebWorkflowRequired)
        async def web_workflow_required(_request, _error):
            return unavailable()
        app.add_middleware(RuntimeBoundary, profile=profile)
        if profile is RuntimeProfile.WEB:
            app.add_middleware(CORSMiddleware, allow_origins=get_settings().cors_list,
                               allow_credentials=True, allow_methods=["*"], allow_headers=["*"])
            from .web_guard import WebRequestGuard
            app.add_middleware(WebRequestGuard)  # added last: it runs first, before CORS and every route
            from .api import analysis, soundcloud
            app.include_router(analysis.router, prefix="/api")
            app.include_router(soundcloud.router, prefix="/api")
        else:
            from .api import legacy_import, streaming_live
            app.include_router(legacy_import.router, prefix="/api")
            app.include_router(streaming_live.router, prefix="/api")
            for method, path in DEFERRED_ROUTES:
                app.add_api_route(path, unavailable, methods=[method])
        for module in (scan, tracks, tags, facets, duplicates, sets, set_plan, set_transitions, set_reorder, searches,
                       export, artists, playlist_import,
                       identity, djay, history, mix_debrief, recordings, deck_rescue, llm_settings, names_status, names_decisions,
                       taste_conversions, library_removal, backups, traktor, export_folder, replace_list,
                       sound_families, gig_prep, now_playing, music_mirror, osc_out, milkdrop, drop_learning, streaming_sync):
            if profile is RuntimeProfile.DESKTOP_CORE:
                from fastapi import APIRouter
                router = APIRouter()
                router.routes = [r for r in module.router.routes if not any(
                    path == "/api" + r.path and method in r.methods
                    for method, path in DEFERRED_ROUTES)]
                app.include_router(router, prefix="/api")
            else:
                app.include_router(module.router, prefix="/api")

        @app.get("/api/health")
        def health():
            s = get_settings()
            from .db import launch_phase
            return {"status": "ok", "library_roots": [str(r) for r in s.roots],
                    "ffprobe": bool(s.ffprobe), "fpcalc": bool(s.fpcalc),
                    "ffmpeg": bool(s.ffmpeg), "db": str(s.db_file),
                    # Greek: why this launch opened without its daily backup (db.launch_backup_decision), else null.
                    "launch_backup_warning": launch_phase.get("backup_warning")}

        @app.get("/api/settings")
        def read_settings():
            s = get_settings()
            from .services.export_folder import current
            return {"library_roots": [str(r) for r in s.roots], "output_dir": str(current(s)),
                    "db_path": str(s.db_file), "backup_dir": str(s.backup_path),
                    "ffprobe": s.ffprobe, "fpcalc": s.fpcalc, "ffmpeg": s.ffmpeg}

        @app.get("/api/capabilities")
        def capabilities():
            from .services.identity_library import database_path
            desktop = profile is RuntimeProfile.DESKTOP_CORE
            return {
                # Only a file that exists: «Πηγές» offers «Ενεργοποίηση» until then.
                "identity": database_path(get_settings().db_file).is_file(),
                "analysis": True, "artist_enrichment": True,
                "backup_import": desktop, "complete_backup": True,
                "provider_workflows": not desktop, "library_exchange": bool(get_settings().dataset_root),
                "native_dialogs": desktop, "live_connections": desktop,
            }
        return app
