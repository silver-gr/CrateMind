"""The system's password store (macOS Keychain, Windows Credential Manager) for the live connections: two entries per
service, both under the user name CrateMind.

    CrateMind/<folder>/<service>/sign-in   the refresh token, Google's secret and `conn`: written at every sign-in and
                                           whenever the service gives a new refresh token; without a refresh token
                                           once the service has ended the sign-in
    CrateMind/<folder>/<service>/answers   the key that hides which items his answers are about: written once

`<folder>` stands for the data folder, so a test copy never meets his entries.

A read gives the entry, None for "nothing stored", or raises KeychainError for "could not look". The third is never the
second: because of it nothing may be deleted, signed out or created. A save or a delete that cannot be shown to have
worked raises it too. It carries no text of the system's, and neither the store nor this module logs a value.
"""
from __future__ import annotations

import hashlib
import json
import secrets
import sys
import threading
from dataclasses import asdict, dataclass, field

from .. import llm_config

USER = "CrateMind"
MAX_CHARS = 1200    # Windows holds 2,560 bytes of UTF-16, about 1,280 characters (the JSON is ASCII)
_creating = threading.Lock()


class KeychainError(Exception):
    """The password store refused, is not there, or could not be looked at."""

    def __init__(self):
        super().__init__("the password store is not available")


@dataclass(frozen=True)
class SignIn:
    refresh_token: str = field(repr=False)
    conn: str
    client_secret: str = field(default="", repr=False)   # Google's; '' for a service without one


def supported() -> bool:
    """Whether this system has a store we use. On any other one a service cannot be connected."""
    return sys.platform in ("darwin", "win32")


def backend():
    """The system's own store, made by name: `keyring.get_keyring()` would take whatever an environment variable or a
    file in his home folder names. Everything goes through here; tests/conftest.py stands in for it."""
    if sys.platform == "darwin":
        from keyring.backends.macOS import Keyring

        store = Keyring()
    elif sys.platform == "win32":
        from keyring.backends.Windows import WinVaultKeyring

        store = WinVaultKeyring()
        store.persist = "local machine"   # its default may travel with a company's roaming profile
    else:
        raise KeychainError
    store.priority  # noqa: B018 - raises when the system's library behind it did not load
    return store


def read_sign_in(service: str) -> SignIn | None:
    entry = _read(service, "sign-in")
    if entry is None:
        return None
    try:
        return SignIn(**entry)
    except TypeError:
        raise KeychainError from None


def save_sign_in(service: str, entry: SignIn) -> None:
    _save(service, "sign-in", asdict(entry))


def delete_sign_in(service: str) -> None:
    _delete(service, "sign-in")


def answers_key(service: str, create: bool = False) -> bytes | None:
    """The key of his answers. `create` makes one, only when the store says that there is none."""
    with _creating:
        entry = _read(service, "answers")
        if entry is None and create:
            entry = {"key": secrets.token_hex(32)}
            _save(service, "answers", entry)
    try:
        return bytes.fromhex(entry["key"]) if entry is not None else None
    except (KeyError, TypeError, ValueError):
        raise KeychainError from None


def delete_answers_key(service: str) -> None:
    _delete(service, "answers")


def _name(service: str, entry: str) -> str:
    folder = hashlib.sha256(str(llm_config.data_dir().resolve()).encode("utf-8", "surrogatepass")).hexdigest()[:12]
    return f"CrateMind/{folder}/{service}/{entry}"


# Every call catches Exception: the Windows store lets errors through that are no KeyringError. `from None` keeps the
# system's text out of a traceback.

def _read(service: str, entry: str) -> dict | None:
    try:
        text = backend().get_password(_name(service, entry), USER)
        value = {} if text is None else json.loads(text)
    except Exception:
        raise KeychainError from None
    if not isinstance(value, dict):
        raise KeychainError   # not an entry of ours
    return None if text is None else value


def _save(service: str, entry: str, value: dict) -> None:
    text = json.dumps(value)
    if len(text) > MAX_CHARS:
        raise KeychainError
    try:   # the Mac's store deletes the old value before it adds the new one, so a failure can leave neither
        backend().set_password(_name(service, entry), USER, text)
    except Exception:
        raise KeychainError from None
    if _read(service, entry) != value:
        raise KeychainError


def _delete(service: str, entry: str) -> None:
    """Success is only a store that says "nothing stored" afterwards: "not there" and "not allowed" are the same error
    on a Mac. On Windows one delete also takes the old value that an overwrite left under a second name."""
    try:
        backend().delete_password(_name(service, entry), USER)
    except Exception:
        pass   # the read below tells what it meant
    if _read(service, entry) is not None:
        raise KeychainError
