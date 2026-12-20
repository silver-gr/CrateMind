"""Hand-made deck observations and isolated local bundles only."""
from __future__ import annotations

import json

import pytest

from app.config import get_settings
from app.library_exchange import operations
from app.services import backup, mix_backup, mix_log, restore
from app.services.active_dataset import resolve_active_dataset

URL = "/api/mix-debrief"
RUN = "1" * 32


def frame(t, a=None, b=None):
    return dict(t=t, clock=t / 1000, sync=None, fold=None, cross=0, curve="smooth", master=1, a=a, b=b)


def batch(first=0, t=1000, **kwargs):
    return dict(run=RUN, first=first, frames=[frame(t)], contexts=[], links=[], **kwargs)


def test_append_and_loss(client):
    folder = mix_log.home(get_settings().db_file)
    assert not folder.exists()
    assert client.post(URL + "/samples", json={**batch(), "run": "../bad"}).status_code == 422
    assert not folder.exists()
    post = lambda b: client.post(URL + "/samples", json=b)
    assert post(batch()).json() == {"log": RUN, "next": 1}
    mix_log._cache.clear()  # a lost first reply and process restart
    assert post(batch()).json()["next"] == 1
    assert post(batch(1, 1050, lost="post")).json()["next"] == 2
    assert post(batch(4, 1200, lost="queue", log=RUN)).json()["next"] == 5
    assert post(batch(2, 1100, log=RUN)).status_code == 409
    path = mix_log.log_path(folder, RUN)
    rows = [json.loads(line) for line in path.read_text().splitlines()]
    assert [r["seq"] for r in rows if r["kind"] == "sample"] == [0, 1, 4]
    assert [(r["reason"], r["count"]) for r in rows if r["kind"] == "gap"] == [("queue", 2)]
    with path.open("ab") as f:
        f.write(b'{"kind":"sa')
    assert post(batch(5, 1250, log=RUN, closed=True)).is_success
    assert list(mix_log.records(path, path.stat().st_size))[-1]["closed"]
    assert b'"reason":"damaged"' in path.read_bytes()


def test_log_only_changes_and_legacy_restore(tmp_path, monkeypatch):
    root = tmp_path / "synthetic"
    dataset = operations.initialize_empty(root)
    catalog = dataset.catalog_path
    folder = mix_log.home(catalog)
    def keep():
        return backup.create_backup(catalog, root / "backups", identity_path=dataset.identity_path,
                                    origin="removal", keep=None)
    legacy = keep()
    assert not folder.exists()
    path = mix_log.log_path(folder, RUN)
    path.parent.mkdir(parents=True)
    path.write_text('{"v":1}\n')
    first = keep()
    assert first != legacy and first == keep()
    path.write_text('{"v":1}\n{"v":1}\n')
    full = keep()
    assert first != full
    external = backup.create_backup(catalog, root / "other", identity_path=dataset.identity_path)
    assert mix_backup.MEMBER not in backup.verify_backup(external)
    path.unlink()
    assert mix_backup.MEMBER not in backup.verify_backup(keep())
    restore.request(root, full.name)
    original = mix_backup.recover
    with monkeypatch.context() as m:
        m.setattr(mix_backup, "recover", lambda d: (_ for _ in ()).throw(OSError("busy")))
        assert restore.carry_out_pending(root)["ok"]
    restore.clear_outcome(root)
    assert mix_backup.recover is original
    assert (resolve_active_dataset(root).generation_dir / mix_backup.MARKER).exists()
    assert restore.carry_out_pending(root)["ok"]
    assert path.read_text().count("\n") == 2
    path.write_text("newer\n")
    restore.request(root, first.name)
    assert restore.carry_out_pending(root)["ok"]
    assert path.read_text() == "newer\n"
    restore.request(root, legacy.name)
    assert restore.carry_out_pending(root)["ok"]
    assert path.read_text() == "newer\n"


def test_invalid_backup_paths_and_companion_failures(tmp_path, monkeypatch):
    dataset = operations.initialize_empty(tmp_path / "app")
    catalog = dataset.catalog_path
    folder = mix_log.home(catalog)
    path = mix_log.log_path(folder, RUN)
    path.parent.mkdir(parents=True)
    path.write_text("synthetic\n")
    root = tmp_path / "copies"
    kept = backup.create_backup(catalog, root, origin="launch")
    (kept / mix_backup.MEMBER / (RUN + ".jsonl")).write_text("different\n")
    with pytest.raises(ValueError):
        backup.verify_backup(kept)
    with pytest.raises(ValueError):
        mix_log.log_path(folder, "../bad")
    monkeypatch.setattr(mix_backup, "snapshot", lambda *_: (_ for _ in ()).throw(OSError("unreadable")))
    timings = {}
    new = backup.create_backup(catalog, root, origin="launch", keep=1, timings=timings)
    assert backup.verify_backup(new)["mix_incomplete"] and timings["backup_warning"]
    assert kept.is_dir()
