"""Small authenticated HTTP bridge to fixed native actions; no generic shell."""
from __future__ import annotations

import re
from pathlib import Path
from urllib.parse import urlsplit

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

router = APIRouter(prefix="/api/desktop")

# The VST3 host's slots; the native shell keeps the same three names.
HOST_SLOTS = ("deck_a", "deck_b", "master")


def _host_slot(value) -> bool:
    return type(value) is str and value in HOST_SLOTS


def _plugin_path(value) -> bool:
    return type(value) is str and 0 < len(value) <= 4096 and value.lower().endswith(".vst3")


MAX_MENU_SCREENS = 40
_MENU_ROUTE = re.compile(r"[a-z0-9-]{1,32}")


def _menu_screen(value) -> bool:
    return (type(value) is dict and set(value) == {"route", "label"} and type(value["route"]) is str
            and _MENU_ROUTE.fullmatch(value["route"]) is not None and type(value["label"]) is str
            and 0 < len(value["label"]) <= 64 and value["label"].isprintable())


INSTALL_WHILE_RECORDING = "Η εγκατάσταση γίνεται όταν τελειώσει η εγγραφή. Σταμάτησε πρώτα το REC."


def _work_running() -> bool:
    """A job (scan, analysis, research…) waits or runs, a names run waits or runs, a stopped recording's file is being closed, a set
    video is being made, a gig copy («Αντιγραφή σε φάκελο / USB») runs, «Αντίγραφο μουσικής» copies or verifies, or
    a MilkDrop preset pack downloads (the last two have no job row).
    Any doubt counts as work (a locked database while an analysis writes, say): the shell then asks before it closes,
    where an error here would leave «Εγκατάσταση τώρα» doing nothing."""
    try:
        from sqlmodel import Session, select
        from ..db import get_engine
        from ..models import Job
        from ..jobs import worker
        from ..services import gig_copy, milkdrop_presets, music_mirror, names_store, recorder, set_video
        if (recorder.finishing() or set_video.rendering() or gig_copy.running() or music_mirror._running()
                or milkdrop_presets.running()
                or names_store.run_state()["state"] != "idle"):
            return True
        with Session(get_engine()) as session:
            worker.recover_orphan_jobs(session)  # a job left "running" by a crash is not work
            return session.exec(select(Job.id).where(Job.status.in_(("pending", "running")))).first() is not None
    except Exception:
        return True


class NativeAction(BaseModel):
    action: str
    arguments: dict = Field(default_factory=dict)


@router.post("/native-actions")
def native_action(req: NativeAction, request: Request):
    arguments = req.arguments
    if req.action in {"pick_library_roots", "pick_export_dir"}:
        if arguments:
            raise HTTPException(422, "Μη έγκυρες παράμετροι επιλογής φακέλου.")
    elif req.action == "open_external":
        url = arguments.get("url", "")
        if set(arguments) != {"url"} or not isinstance(url, str) or len(url) > 4096:
            raise HTTPException(422, "Μη έγκυρος σύνδεσμος.")
        parsed = urlsplit(url)
        if parsed.scheme not in {"http", "https"} or not parsed.hostname or parsed.username or parsed.password:
            raise HTTPException(422, "Επιτρέπονται μόνο σύνδεσμοι http/https.")
    elif req.action == "reveal_path" and set(arguments) == {"recording"}:
        # A set recording, by its file name in the export folder; never a path from the renderer.
        from ..services import export_folder
        name = arguments["recording"]
        from ..services.recorder import RECORDING_NAME
        if type(name) is not str or not RECORDING_NAME.fullmatch(name):
            raise HTTPException(422, "Μη έγκυρο όνομα εγγραφής.")
        path = export_folder.current().resolve() / name
        if path.is_symlink() or not path.is_file():
            raise HTTPException(404, "Δεν βρέθηκε το αρχείο της εγγραφής.")
        arguments = {"path": str(path)}
    elif req.action == "reveal_path" and set(arguments) == {"backup"}:
        # A kept backup bundle, by its directory name in the backups folder; never a path from the renderer.
        from ..config import get_settings
        from ..services.restore import BUNDLE_NAME
        name = arguments["backup"]
        if type(name) is not str or not BUNDLE_NAME.fullmatch(name):
            raise HTTPException(422, "Μη έγκυρο όνομα αντιγράφου ασφαλείας.")
        path = get_settings().backup_path.resolve() / name
        if path.is_symlink() or not path.is_dir():
            raise HTTPException(404, "Δεν βρέθηκε ο φάκελος του αντιγράφου ασφαλείας.")
        arguments = {"path": str(path)}
    elif req.action == "reveal_path" and set(arguments) == {"export"}:
        # «Άνοιγμα φακέλου» (True: the export folder itself) and an export toast's «Εμφάνιση στον φάκελο» (a file of that
        # folder, by its plain name); never a path from the renderer. The folder is the one set in Settings now.
        from ..services import export_folder
        folder = export_folder.current().resolve()
        name = arguments["export"]
        if name is True:
            try:  # the app's own folder is made here (the first export makes it otherwise); a chosen one never is
                arguments = {"path": str(export_folder.for_writing())}
            except export_folder.ExportFolderError as error:
                raise HTTPException(error.status, error.detail) from error
        else:
            if (type(name) is not str or not name or name in {".", ".."} or Path(name).name != name
                    or any(c in name for c in ("/", "\\", ":", "\x00"))):
                raise HTTPException(422, "Μη έγκυρο όνομα αρχείου εξαγωγής.")
            path = folder / name
            if path.is_symlink() or not path.is_file():
                raise HTTPException(404, "Δεν βρέθηκε το αρχείο της εξαγωγής.")
            arguments = {"path": str(path)}
    elif req.action == "reveal_path" and set(arguments) == {"gig_copy"}:
        # «Εμφάνιση φακέλου» after «Αντιγραφή σε φάκελο / USB»: the folder the last copy made; never a path from the
        # renderer (services/gig_copy.py keeps it).
        from ..services import gig_copy
        job = gig_copy.status()
        if arguments["gig_copy"] is not True:
            raise HTTPException(422, "Μη έγκυρες παράμετροι.")
        if job is None or not Path(job["folder"]).is_dir():
            raise HTTPException(404, "Δεν βρέθηκε ο φάκελος της αντιγραφής.")
        arguments = {"path": job["folder"]}
    elif req.action == "reveal_path" and set(arguments) == {"milkdrop"}:
        # Settings › «MilkDrop» › «Άνοιγμα φακέλου»: CrateMind's presets folder, made here if missing; never a path
        # from the renderer (services/milkdrop_presets.py names it).
        from ..services import milkdrop_presets
        if arguments["milkdrop"] is not True:
            raise HTTPException(422, "Μη έγκυρες παράμετροι.")
        try:
            arguments = {"path": str(milkdrop_presets.ensure_root())}
        except milkdrop_presets.MilkdropError as error:
            raise HTTPException(error.status, error.detail) from error
        except OSError as error:
            raise HTTPException(409, "Δεν ήταν δυνατή η δημιουργία του φακέλου των presets.") from error
    elif req.action == "reveal_path" and set(arguments) == {"logs"}:
        # «Άνοιγμα φακέλου logs»: the app's own log folder, with the main log selected once it exists.
        if arguments["logs"] is not True:
            raise HTTPException(422, "Μη έγκυρες παράμετροι.")
        logs = request.app.state.desktop_paths.app_data / "logs"
        arguments = {"path": str((logs / "cratemind.log") if (logs / "cratemind.log").is_file() else logs)}
    elif req.action == "reveal_path":
        # The renderer identifies a library asset; it cannot supply an OS path.
        if set(arguments) != {"track_id"} or type(arguments["track_id"]) is not int:
            raise HTTPException(422, "Απαιτείται αναγνωριστικό κομματιού.")
        from sqlmodel import Session
        from ..db import get_engine
        from ..models import Track
        from ..services.library_paths import resolve_source_path
        with Session(get_engine()) as session:
            track = session.get(Track, arguments["track_id"])
            if track is None:
                raise HTTPException(404, "Δεν βρέθηκε το κομμάτι.")
            try:
                path = resolve_source_path(track.absolute_path)
                if not path.is_file():
                    raise OSError("missing")
            except OSError as exc:
                raise HTTPException(409, "Ο φάκελος του κομματιού δεν είναι διαθέσιμος.") from exc
        arguments = {"path": str(Path(path).resolve())}
    elif req.action == "set_menu_screens":
        # The macOS «Οθόνες» menu: the sidebar's pages (frontend lib/nativeMenu.ts); the shell checks them again.
        screens = arguments.get("screens")
        if (set(arguments) != {"screens"} or type(screens) is not list or len(screens) > MAX_MENU_SCREENS
                or not all(_menu_screen(screen) for screen in screens)):
            raise HTTPException(422, "Μη έγκυρες οθόνες μενού.")
    elif req.action == "set_window_material":
        # The macOS sidebar blur behind the page, for the see-through nav strip (frontend lib/seeThrough.ts).
        if set(arguments) != {"sidebar"} or type(arguments["sidebar"]) is not bool:
            raise HTTPException(422, "Μη έγκυρο υλικό παραθύρου.")
    elif req.action == "set_window_theme":
        # The app's theme choice as the Mac window's appearance, which its material follows (frontend lib/seeThrough.ts).
        if set(arguments) != {"theme"} or arguments["theme"] not in ("light", "dark", "system"):
            raise HTTPException(422, "Μη έγκυρο θέμα παραθύρου.")
    elif req.action == "visuals_window":
        # «Οπτικά» in a window of its own (frontend lib/visualsWindow.ts): open it, close it, or set its full screen.
        # Exactly one of the three; the shell checks it again and builds the window itself (the page names no address).
        if not (arguments == {"open": True} or arguments == {"close": True}
                or (set(arguments) == {"fullscreen"} and type(arguments["fullscreen"]) is bool)) \
                or any(type(value) is not bool for value in arguments.values()):
            raise HTTPException(422, "Μη έγκυρη ενέργεια παραθύρου οπτικών.")
    elif req.action in {"master_host_scan", "master_host_stop"}:
        if arguments:
            raise HTTPException(422, "Μη έγκυρες παράμετροι plugin.")
    elif req.action == "master_host_editor":
        if set(arguments) != {"slot"} or not _host_slot(arguments["slot"]):
            raise HTTPException(422, "Μη έγκυρες παράμετροι plugin.")
    elif req.action == "master_host_bypass":
        if (set(arguments) != {"slot", "bypassed"} or not _host_slot(arguments["slot"])
                or type(arguments["bypassed"]) is not bool):
            raise HTTPException(422, "Μη έγκυρες παράμετροι plugin.")
    elif req.action == "master_host_start":
        # The native shell re-validates each path against the two VST3 folders before loading anything.
        slots, rate = arguments.get("slots"), arguments.get("sample_rate")
        if (set(arguments) != {"slots", "sample_rate"} or type(rate) is not int or not 8000 <= rate <= 384000
                or type(slots) is not dict or set(slots) != set(HOST_SLOTS)
                or not all(path is None or _plugin_path(path) for path in slots.values())
                or all(path is None for path in slots.values())):
            raise HTTPException(422, "Μη έγκυρες παράμετροι plugin.")
    elif req.action in {"update_check_now", "update_download_now"}:
        # The updater owns the feed and version. Checking and downloading can run during a recording.
        if arguments:
            raise HTTPException(422, "Μη έγκυρες παράμετροι ενημέρωσης.")
    elif req.action == "update_install_now":
        # «Εγκατάσταση τώρα»: never while a set is recorded; the shell asks first while a job runs, which only the
        # backend knows, so it adds `busy` itself (the page sends nothing).
        if arguments:
            raise HTTPException(422, "Μη έγκυρες παράμετροι ενημέρωσης.")
        from ..services import recorder
        if recorder.active():
            raise HTTPException(409, INSTALL_WHILE_RECORDING)
        arguments = {"busy": _work_running()}
    else:
        raise HTTPException(422, "Μη διαθέσιμη ενέργεια εφαρμογής.")
    try:
        return request.app.state.parent_protocol.request(req.action, arguments)
    except (ValueError, TimeoutError) as exc:
        raise HTTPException(503, str(exc)) from exc
