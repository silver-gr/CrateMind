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


@router.get("/report/{play_id}")
def debrief(play_id: int, session: Session = Depends(get_session)):
    from ..services import mix_reports

    try:
        answer = mix_reports.report(session, folder(), play_id)
    except (OSError, ValueError, TypeError, KeyError, IndexError, ArithmeticError):
        raise HTTPException(409, "Η καταγραφή δεν διαβάζεται ολόκληρη.") from None
    if answer is None:
        raise HTTPException(404, "Δεν βρέθηκε καταγραφή για αυτό το session.")
    return answer


@router.get("/unlinked")
def unlinked(session: Session = Depends(get_session)):
    from ..services import mix_reports

    try:
        return mix_reports.orphaned(session, folder())
    except (OSError, ValueError, TypeError, KeyError):
        raise HTTPException(409, "Δεν διαβάστηκαν οι καταγραφές μίξης.") from None


class Deletion(mix_log.Record):
    revision: str
    sessions: list[int]


@router.delete("/logs/{log_id}")
def delete(log_id: str, req: Deletion, session: Session = Depends(get_session)):
    from ..services import mix_reports

    try:
        mix_reports.delete_log(session, folder(), log_id, req.revision, req.sessions)
    except FileNotFoundError:
        raise HTTPException(404, "Η καταγραφή δεν βρέθηκε.") from None
    except (ValueError, KeyError, TypeError):
        raise HTTPException(409, "Η καταγραφή άλλαξε. Άνοιξε ξανά το παράθυρο πριν τη διαγράψεις.") from None
    except OSError:
        raise HTTPException(409, "Η καταγραφή δεν διαγράφηκε.") from None
    return {"ok": True}
