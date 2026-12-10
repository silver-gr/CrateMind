"""«Οπτικά» › MilkDrop and Settings › «MilkDrop»: the presets folder, a preset's bytes, favourites, the downloads.

GET `/milkdrop` tells the folder, the preset count, the favourites and the download job; GET `/milkdrop/presets` lists
the eligible names; GET `/milkdrop/presets/{name}` gives one preset's raw bytes (projectM reads them; nothing here
decodes them). GET `/milkdrop/textures` and `/milkdrop/textures/{name}` do the same for the images presets may name.
POST `/milkdrop/favourites` adds or removes one favourite. POST `/milkdrop/download` starts one pack's
download (the only outbound request), GET `/milkdrop/job` follows it and DELETE `/milkdrop/job` stops it. Nothing
here touches the catalog, an audio file, a tag or a DJ app's files (see services/milkdrop_presets.py).
"""
from __future__ import annotations

from fastapi import APIRouter, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel, Field, StrictBool

from ..services import milkdrop_presets

router = APIRouter(prefix="/milkdrop", tags=["milkdrop"])


class FavouriteRequest(BaseModel):
    name: str = Field(max_length=1024)
    favourite: StrictBool


class DownloadRequest(BaseModel):
    pack: str = Field(max_length=32)  # checked by the service, so an unknown pack gets its Greek reason


def _run(fn, *args):
    try:
        return fn(*args)
    except milkdrop_presets.MilkdropError as error:
        raise HTTPException(error.status, error.detail) from error


@router.get("")
def read_milkdrop():
    return _run(milkdrop_presets.describe)


@router.get("/presets")
def list_presets():
    return {"names": _run(milkdrop_presets.names)}


@router.get("/presets/{name}")
def read_preset(name: str):
    data = _run(milkdrop_presets.read_preset, name)
    return Response(content=data, media_type="application/octet-stream", headers={"Cache-Control": "no-store"})


@router.get("/textures")
def list_textures():
    return {"names": _run(milkdrop_presets.textures)}


@router.get("/textures/{name}")
def read_texture(name: str):
    data = _run(milkdrop_presets.read_texture, name)
    return Response(content=data, media_type="application/octet-stream", headers={"Cache-Control": "no-store"})


@router.post("/favourites")
def set_favourite(body: FavouriteRequest):
    return {"favourites": _run(milkdrop_presets.set_favourite, body.name, body.favourite)}


@router.post("/download")
def start_download(body: DownloadRequest):
    return _run(milkdrop_presets.start, body.pack)


@router.get("/job")
def read_job():
    return milkdrop_presets.status()


@router.delete("/job")
def stop_job():
    return milkdrop_presets.stop()
