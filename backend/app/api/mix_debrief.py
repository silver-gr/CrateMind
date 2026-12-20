"""Local mix journal. Paths and catalog scope always come from the backend."""
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import Field, ValidationError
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
def debrief(play_id: int, response: Response, session: Session = Depends(get_session)):
    from ..services import mix_reports, mix_written

    try:
        directory = folder()
        answer = mix_reports.report(session, directory, play_id)
    except (OSError, ValueError, TypeError, KeyError, IndexError, ArithmeticError):
        raise HTTPException(409, "Η καταγραφή δεν διαβάζεται ολόκληρη.") from None
    if answer is None:
        raise HTTPException(404, "Δεν βρέθηκε καταγραφή για αυτό το session.")
    response.headers["Cache-Control"] = "no-store"
    return {**answer, **mix_written.details(directory, answer)}


class PreviewRequest(mix_log.Record):
    revision: str = Field(pattern=r"^[a-f0-9]{64}$")


class Confirmation(mix_log.Record):
    token: str = Field(pattern=r"^[A-Za-z0-9_-]{43}$")


async def _written_request(request, response, model):
    # Never echo an invalid token, extra fields or provider-supplied content in an error.
    response.headers["Cache-Control"] = "no-store"
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > 1024:
            raise HTTPException(413, "Το αίτημα είναι πολύ μεγάλο.")
        data.extend(chunk)
    try:
        return model.model_validate_json(data)
    except ValidationError:
        raise HTTPException(422, "Μη έγκυρο αίτημα γραπτού απολογισμού.") from None


def _written(call, *args):
    from ..services import llm_client, mix_written
    from ..services.dataset_access import DatasetBusyError

    try:
        return call(*args)
    except mix_written.Unavailable as exc:
        raise HTTPException(409, str(exc)) from None
    except DatasetBusyError:
        raise HTTPException(409, "Η συλλογή είναι απασχολημένη. Δοκίμασε ξανά σε λίγο.") from None
    except llm_client.LLMClientError:
        raise HTTPException(502, "Δεν ελήφθη έγκυρη απάντηση από το μοντέλο AI. Δεν αποθηκεύτηκε κείμενο.") from None
    except (OSError, ValueError, TypeError, KeyError, IndexError, ArithmeticError, RecursionError):
        raise HTTPException(409, "Δεν ολοκληρώθηκε ο γραπτός απολογισμός. Άνοιξε ξανά την αναφορά.") from None


@router.post("/preview/{play_id}")
async def preview(play_id: int, request: Request, response: Response, session: Session = Depends(get_session)):
    from ..services import mix_written

    req = await _written_request(request, response, PreviewRequest)
    return await run_in_threadpool(_written, mix_written.preview, session, folder(), play_id, req.revision)


@router.post("/write")
async def write(request: Request, response: Response):
    from ..services import mix_written

    req = await _written_request(request, response, Confirmation)
    return await run_in_threadpool(_written, mix_written.write, req.token)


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
