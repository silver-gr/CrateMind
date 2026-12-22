"""keychain: the two entries of a service, over a made-up password store. The system's own is never asked (conftest)."""
import json
import logging

import pytest

from app.services import llm_config
from app.services.streaming_sync import keychain
from app.services.streaming_sync.keychain import KeychainError, SignIn

ENTRY = SignIn("made-up-refresh-token", "conn-1", "made-up-secret")


class StoreError(Exception):
    """As a Windows error: no KeyringError, and its text could say anything."""


class Vault:
    """A password store with the manners of the real ones, to stand in for `keychain.backend`. `refuse` holds the calls
    that raise (get, set, delete); `events` is what was asked, in order."""

    def __init__(self, events=None):
        self.kept, self.refuse, self.events = {}, set(), [] if events is None else events

    def _turn(self, call, name):
        self.events.append((call, name.split("/", 2)[2]))
        if call in self.refuse:
            raise StoreError("made-up-refresh-token made-up-secret")

    def get_password(self, name, user):
        self._turn("get", name)
        return self.kept.get((name, user))

    def set_password(self, name, user, text):
        self.kept.pop((name, user), None)   # the Mac's store deletes first, then adds
        self._turn("set", name)
        self.kept[name, user] = text

    def delete_password(self, name, user):
        self._turn("delete", name)
        if self.kept.pop((name, user), None) is None:
            raise StoreError("not there")

    def names(self):
        return sorted(name.split("/", 2)[2] for name, _user in self.kept)


@pytest.fixture
def vault(monkeypatch):
    fake = Vault()
    monkeypatch.setattr(keychain, "backend", lambda: fake)
    monkeypatch.setattr(keychain, "supported", lambda: True)
    return fake


def test_an_entry_comes_back_as_it_was_saved(vault):
    assert keychain.read_sign_in("youtube") is None
    keychain.save_sign_in("youtube", ENTRY)
    keychain.save_sign_in("spotify", SignIn("another-made-up-token", "conn-2"))
    assert keychain.read_sign_in("youtube") == ENTRY
    assert keychain.read_sign_in("spotify") == SignIn("another-made-up-token", "conn-2", "")
    keychain.delete_sign_in("youtube")
    assert keychain.read_sign_in("youtube") is None and vault.names() == ["spotify/sign-in"]
    keychain.delete_sign_in("youtube")   # nothing stored is what a delete is for


def test_entries_are_named_after_the_data_folder(vault, monkeypatch, tmp_path):
    for folder in ("his", "copy"):
        (tmp_path / folder).mkdir()
        monkeypatch.setattr(llm_config, "data_dir", lambda folder=folder: tmp_path / folder)
        assert keychain.read_sign_in("youtube") is None
        keychain.save_sign_in("youtube", ENTRY)
    names = {name for name, _user in vault.kept}
    assert len(names) == 2 and {user for _name, user in vault.kept} == {"CrateMind"}
    for name in names:
        app, folder, service, entry = name.split("/")
        assert (app, service, entry) == ("CrateMind", "youtube", "sign-in")
        assert len(folder) == 12 and int(folder, 16) >= 0
    assert str(tmp_path) not in str(names)


def test_a_denied_read_is_not_empty(vault):
    keychain.save_sign_in("youtube", ENTRY)
    vault.refuse = {"get"}
    for read in (keychain.read_sign_in, keychain.answers_key, lambda service: keychain.answers_key(service, create=True)):
        with pytest.raises(KeychainError):
            read("youtube")
    vault.refuse = set()
    assert vault.names() == ["youtube/sign-in"]   # no key was made
    for text in ("null", "[]", "not json", '{"key": 5}', '{"refresh_token": "a"}'):   # something is there, not ours
        vault.kept = dict.fromkeys(vault.kept, text)
        with pytest.raises(KeychainError):
            keychain.read_sign_in("youtube")


def test_a_denied_delete_is_not_a_disconnect(vault):
    keychain.save_sign_in("youtube", ENTRY)
    for refused in ({"delete"}, {"delete", "get"}, {"get"}):
        vault.refuse = refused
        with pytest.raises(KeychainError):
            keychain.delete_sign_in("youtube")
        vault.refuse = set()
        keychain.save_sign_in("youtube", ENTRY)
    vault.refuse = {"delete"}
    keychain.delete_sign_in("spotify")   # it refuses, and there is nothing: that is enough


def test_a_failed_add_after_the_macs_delete_is_told(vault):
    keychain.save_sign_in("youtube", ENTRY)
    vault.refuse = {"set"}
    with pytest.raises(KeychainError):
        keychain.save_sign_in("youtube", SignIn("a-newer-made-up-token", "conn-1", "made-up-secret"))
    vault.refuse = set()
    assert keychain.read_sign_in("youtube") is None   # the old one is gone too, and it says so


def test_a_save_is_believed_only_when_it_reads_back(vault, monkeypatch):
    monkeypatch.setattr(vault, "set_password", lambda name, user, text: vault.kept.update({(name, user): text[:-3] + '."}'}))
    with pytest.raises(KeychainError):
        keychain.save_sign_in("youtube", ENTRY)
    monkeypatch.setattr(vault, "set_password", lambda *_args: None)
    vault.kept = {}
    with pytest.raises(KeychainError):
        keychain.answers_key("youtube", create=True)


def test_an_entry_too_long_for_windows_is_not_tried(vault):
    room = keychain.MAX_CHARS - len(json.dumps({"refresh_token": "", "conn": "c", "client_secret": ""}))
    keychain.save_sign_in("youtube", SignIn("x" * room, "c"))
    vault.events.clear()
    with pytest.raises(KeychainError):
        keychain.save_sign_in("youtube", SignIn("x" * (room + 1), "c"))
    with pytest.raises(KeychainError):
        keychain.save_sign_in("youtube", SignIn("ά" * (room // 6 + 1), "c"))
    assert vault.events == [] and keychain.read_sign_in("youtube").refresh_token == "x" * room
    assert (keychain.MAX_CHARS * 2) <= 2560   # what Windows holds, in UTF-16


def test_a_windows_error_that_is_no_keyring_error(vault, caplog, capfd):
    caplog.set_level(logging.DEBUG)
    vault.refuse = {"get", "set", "delete"}
    for call in (lambda: keychain.read_sign_in("youtube"), lambda: keychain.save_sign_in("youtube", ENTRY),
                 lambda: keychain.delete_sign_in("youtube"), lambda: keychain.answers_key("youtube", create=True)):
        with pytest.raises(KeychainError) as refused:
            call()
        assert "made-up" not in str(refused.value) and refused.value.__suppress_context__
    out, err = capfd.readouterr()
    assert out + err + caplog.text == ""
    assert "made-up" not in repr(ENTRY)


def test_a_refresh_never_rewrites_the_answers_key(vault):
    assert keychain.answers_key("youtube") is None and vault.names() == []
    key = keychain.answers_key("youtube", create=True)
    assert len(key) == 32
    vault.events.clear()
    for token in ("a-newer-made-up-token", "the-newest-made-up-token"):
        keychain.save_sign_in("youtube", SignIn(token, "conn-1", "made-up-secret"))
    keychain.delete_sign_in("youtube")
    assert not [event for event in vault.events if event[1] == "youtube/answers"]
    assert keychain.answers_key("youtube") == keychain.answers_key("youtube", create=True) == key
    assert keychain.answers_key("spotify", create=True) != key
    assert ("set", "youtube/answers") not in vault.events
    keychain.delete_answers_key("youtube")
    assert vault.names() == ["spotify/answers"]


def test_only_a_mac_and_windows_have_a_store(monkeypatch):
    from tests.test_live_http import REAL_BACKEND

    for system, has in (("darwin", True), ("win32", True), ("linux", False)):
        monkeypatch.setattr(keychain.sys, "platform", system)
        assert keychain.supported() is has
    with pytest.raises(KeychainError):
        REAL_BACKEND()
