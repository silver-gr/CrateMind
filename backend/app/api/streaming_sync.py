"""Music services in «Πηγές»: accounts (list, create, rename) and «Εισαγωγή αρχείου…» (services/streaming_sync).

Both runtime profiles. GET and POST only (the desktop parity validator rejects PATCH); the handlers are sync, so the
check runs in the threadpool, and an apply runs on its own thread (`imports.start`) and is followed by its GET. Every
refusal is `{"detail": <Greek>, "code": <allowlisted code>}` and never repeats the file's content or an account id.
"""
from __future__ import annotations

import json
import logging

from fastapi import APIRouter, File, Form, UploadFile
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from ..services.streaming_sync import accounts, imports, readers

router = APIRouter(prefix="/streaming", tags=["streaming"])
logger = logging.getLogger(__name__)


def _refusal(exc: Exception) -> JSONResponse:
    if isinstance(exc, imports.ImportError_):
        status, code, message = exc.status, exc.code, exc.message
    elif isinstance(exc, readers.FileError):
        status, code, message = (413 if exc.code == "too_large" else 422), exc.code, str(exc)
    elif isinstance(exc, accounts.SettingsError):
        status, code, message = 409, "settings", str(exc)
    else:
        logger.error("streaming route failed: %s", type(exc).__name__)
        status, message = imports.MESSAGES["failed"]
        code = "failed"
    return JSONResponse(status_code=status, content={"detail": message, "code": code})


def _answer(call):
    try:
        return call()
    except Exception as exc:  # noqa: BLE001 - every refusal leaves as an allowlisted code
        return _refusal(exc)


class NewAccount(BaseModel):
    service: str = Field(max_length=32)
    label: str = Field(max_length=200)


class AccountLabel(BaseModel):
    label: str = Field(max_length=200)


class ImportApply(BaseModel):
    preview_id: str = Field(max_length=64)
    answers: dict[str, str] = Field(default_factory=dict, max_length=5000)
    confirm_older: bool = False


@router.get("/accounts")
def list_accounts():
    return _answer(lambda: {"accounts": accounts.read()})


@router.post("/accounts")
def create_account(req: NewAccount):
    return _answer(lambda: accounts.create(req.service, req.label))


@router.post("/accounts/{account_id}")
def rename_account(account_id: str, req: AccountLabel):
    return _answer(lambda: accounts.rename(account_id, req.label))


@router.get("/likes-snapshots")
def likes_snapshots(service: str):
    return _answer(lambda: {"items": imports.snapshots(service)})


def _upload(file: UploadFile) -> bytes:
    """The uploaded file in 1 MiB chunks, refused past the cap (the desktop exchange upload's way)."""
    chunks, size = [], 0
    try:
        while chunk := file.file.read(1024 * 1024):
            size += len(chunk)
            if size > readers.MAX_UPLOAD:
                raise readers.TOO_LARGE
            chunks.append(chunk)
    finally:
        file.file.close()
    return b"".join(chunks)


@router.post("/imports/check")
def check_import(file: UploadFile = File(...), service: str = Form(..., max_length=32),
                 account_id: str = Form("", max_length=64), new_label: str = Form("", max_length=200),
                 likes: bool = Form(False), lists: bool = Form(False), supersedes: str = Form("[]", max_length=20000),
                 continues: str = Form("", max_length=8)):
    def run():
        try:
            chosen = json.loads(supersedes)
        except ValueError:
            chosen = None
        if not isinstance(chosen, list) or not all(isinstance(c, str) for c in chosen) or len(chosen) > 100:
            raise imports.ImportError_("bad_snapshot")
        request = imports.Request(service, account_id or None, None if account_id else new_label, likes, lists, tuple(chosen),
                                  continues)
        return imports.check(request, file.filename or "", _upload(file))
    return _answer(run)


def _applied(preview_id: str, report: dict | None):
    """The report, or 202 while the import still runs: the dialog then asks GET /imports/apply/{preview_id}."""
    return report if report is not None else JSONResponse(status_code=202, content={"running": True, "preview_id": preview_id})


@router.post("/imports/apply")
def apply_import(req: ImportApply):
    return _answer(lambda: _applied(req.preview_id, imports.start(req.preview_id, req.answers, req.confirm_older)))


@router.get("/imports/apply/{preview_id}")
def import_outcome(preview_id: str):
    return _answer(lambda: _applied(preview_id, imports.outcome(preview_id)))
