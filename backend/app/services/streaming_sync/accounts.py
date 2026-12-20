"""The music-service accounts of this user: `streaming-settings.json` in CrateMind's per-user data folder.

The llm_config pattern: never inside a dataset generation, so no backup or exchange bundle contains it; written
atomically with user-only permissions (`llm_config.write_file`); read on every call. Unlike the LLM file, content that
cannot be read is an error (`SettingsError`), never an empty configuration, so a damaged file is never written over.
An account is `{id, service, label}`: the id is a uuid minted here and never shown; lists and responses show the label.
"""
from __future__ import annotations

import json
import re
import threading
import uuid

from ..identity_library import PROVIDERS
from ..llm_config import data_dir, write_file

FILE_NAME = "streaming-settings.json"
MAX_FILE_BYTES = 256 * 1024
MAX_LABEL = 80
_CONTROL = re.compile(r"[\x00-\x1f\x7f]")
_lock = threading.Lock()

UNREADABLE = ("Το αρχείο ρυθμίσεων των υπηρεσιών μουσικής δεν διαβάζεται, οπότε δεν άλλαξε τίποτα. "
              "Δες το streaming-settings.json στον φάκελο δεδομένων του CrateMind.")


class SettingsError(ValueError):
    """A Greek message for the user; it never repeats what the file or the request held."""


def file_path(settings=None):
    return data_dir(settings) / FILE_NAME


def _clean_label(value) -> str | None:
    if not isinstance(value, str):
        return None
    value = " ".join(value.split())
    return value if 0 < len(value) <= MAX_LABEL and not _CONTROL.search(value) else None


def _valid(account) -> bool:
    if not isinstance(account, dict) or set(account) != {"id", "service", "label"}:
        return False
    try:
        canonical = str(uuid.UUID(str(account["id"])))
    except ValueError:
        return False
    return canonical == account["id"] and account["service"] in PROVIDERS and _clean_label(account["label"]) == account["label"]


def read(settings=None) -> list[dict]:
    """Every account, in the order they were added. No file is no account; anything else unreadable raises."""
    path = file_path(settings)
    try:
        if not path.exists():
            return []
        if not path.is_file() or path.stat().st_size > MAX_FILE_BYTES:
            raise SettingsError(UNREADABLE)
        value = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise SettingsError(UNREADABLE) from exc
    if not isinstance(value, dict) or value.get("version") != 1 or not isinstance(accounts := value.get("accounts"), list) \
            or not all(_valid(a) for a in accounts) or len({a["id"] for a in accounts}) != len(accounts):
        raise SettingsError(UNREADABLE)
    return [dict(a) for a in accounts]


def _write(accounts: list[dict], settings=None) -> None:
    write_file(file_path(settings), {"accounts": accounts})


def _label_or_refuse(service: str, label, accounts: list[dict], account_id: str | None = None) -> str:
    cleaned = _clean_label(label)
    if cleaned is None:
        raise SettingsError(f"Γράψε ένα όνομα για τον λογαριασμό (έως {MAX_LABEL} χαρακτήρες).")
    if any(a["service"] == service and a["id"] != account_id and a["label"].casefold() == cleaned.casefold() for a in accounts):
        raise SettingsError(f"Υπάρχει ήδη λογαριασμός {PROVIDERS[service]['label']} με αυτό το όνομα· διάλεξέ τον από τη λίστα.")
    return cleaned


def check_new(service: str, label, accounts: list[dict] | None = None) -> str:
    """The cleaned label a new account of `service` would get, or the Greek refusal; writes nothing."""
    if service not in PROVIDERS:
        raise SettingsError("Άγνωστη υπηρεσία μουσικής.")
    return _label_or_refuse(service, label, read() if accounts is None else accounts)


def create(service: str, label) -> dict:
    with _lock:
        accounts = read()
        account = {"id": str(uuid.uuid4()), "service": service, "label": check_new(service, label, accounts)}
        _write([*accounts, account])
    return account


def rename(account_id: str, label) -> dict:
    with _lock:
        accounts = read()
        account = next((a for a in accounts if a["id"] == account_id), None)
        if account is None:
            raise SettingsError("Ο λογαριασμός δεν βρέθηκε.")
        account["label"] = _label_or_refuse(account["service"], label, accounts, account_id)
        _write(accounts)
    return account


def get(account_id: str) -> dict | None:
    return next((a for a in read() if a["id"] == account_id), None)


# --- what a response shows -------------------------------------------------------------------------------------------

def labels() -> dict[str, str]:
    """account id -> current label, for the readers. An unreadable file gives none here, so a list falls back to the
    label stored with it (`account_label`); the settings routes are where the error is shown."""
    try:
        return {a["id"]: a["label"] for a in read()}
    except SettingsError:
        return {}


def shown(provenance: dict, names: dict[str, str]) -> dict:
    """A list's provenance as a response carries it: a file import's `account` is its current label (else the label
    stored at import), never the id. Every other list's provenance is returned as it is."""
    if provenance.get("route") != "file-import":
        return provenance
    value = {k: v for k, v in provenance.items() if k != "account_label"}
    value["account"] = names.get(provenance.get("account")) or provenance.get("account_label") or ""
    return value


def shown_json(provenance_json: str, names: dict[str, str]) -> str:
    """`shown` for a stored provenance string; other lists' strings stay byte for byte as stored."""
    value = json.loads(provenance_json)
    return provenance_json if value.get("route") != "file-import" else json.dumps(shown(value, names), ensure_ascii=False)
