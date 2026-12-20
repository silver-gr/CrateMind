"""Local mix journal. Paths and catalog scope always come from the backend."""
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import ValidationError
from sqlmodel import Session
from starlette.concurrency import run_in_threadpool

from ..config import get_settings
from ..db import get_session
from ..services import mix_log

router = APIRouter(prefix="/mix-debrief", tags=["mix-debrief"])


def folder():
    return mix_log.home(get_settings().db_file)


@router.post("/samples")
async def samples(request: Request, session: Session = Depends(get_session)):
    payload = bytearray()
    async for chunk in request.stream():
        if len(payload) + len(chunk) > 4_000_000:
            raise HTTPException(413, "Η παρτίδα καταγραφής είναι πολύ μεγάλη.")
        payload.extend(chunk)
    try:
        batch = mix_log.Batch.model_validate_json(payload)
        return await run_in_threadpool(mix_log.append, session, folder(), batch)
    except ValidationError:
        raise HTTPException(422, "Μη έγκυρα δείγματα μίξης.") from None
    except (KeyError, ValueError, TypeError, OSError):
        raise HTTPException(409, "Δεν αποθηκεύτηκαν τα δείγματα μίξης.") from None
