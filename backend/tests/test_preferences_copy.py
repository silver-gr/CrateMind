"""Launch copies of the desktop preferences.json in <backups>/preferences/ (2026-12-14: a startup race saved the
defaults over the owner's settings, and no copy of the file existed anywhere)."""
import pytest

from app.desktop_runtime.preferences import PREFERENCE_COPIES, keep_preferences_copy
from app.library_exchange.operations import initialize_empty


@pytest.fixture
def launch(db, tmp_path, monkeypatch):
    import app.db as dbmod
    dataset = tmp_path / "dataset"
    initialize_empty(dataset)
    monkeypatch.setattr(dbmod._settings, "dataset_root", str(dataset))
    return dbmod, dataset, tmp_path / "bk"


def _copies(backups):
    return sorted((backups / "preferences").glob("preferences-*.json"))


def test_each_launch_copies_changed_preferences_and_leaves_the_bundles_alone(launch):
    dbmod, dataset, backups = launch
    (dataset / "preferences.json").write_bytes(b'{"cratemind:prefs:v1": "{\\"background\\":\\"projectm\\"}"}')
    bundle = dbmod.backup_on_launch()
    assert [p.read_bytes() for p in _copies(backups)] == [(dataset / "preferences.json").read_bytes()]
    assert dbmod.backup_on_launch() == bundle  # unchanged file: no second copy
    assert len(_copies(backups)) == 1
    (dataset / "preferences.json").write_bytes(b'{"cratemind:prefs:v1": "{}"}')
    dbmod.backup_on_launch()
    copies = _copies(backups)
    assert len(copies) == 2 and copies[-1].read_bytes() == b'{"cratemind:prefs:v1": "{}"}'
    assert copies[0].read_bytes().startswith(b'{"cratemind:prefs:v1": "{\\"background')
    assert sorted(p.name for p in backups.glob("cratemind-*")) == [bundle.name]


def test_only_the_newest_copies_are_kept(tmp_path):
    root, backups = tmp_path / "dataset", tmp_path / "backups"
    (backups / "preferences").mkdir(parents=True)
    for day in range(1, PREFERENCE_COPIES + 3):
        (backups / "preferences" / f"preferences-202001{day:02d}T000000000000Z.json").write_text(str(day))
    root.mkdir()
    (root / "preferences.json").write_text("now")
    newest = keep_preferences_copy(root, backups)
    copies = _copies(backups)
    assert len(copies) == PREFERENCE_COPIES and copies[-1] == newest and newest.read_text() == "now"
    assert copies[0].read_text() == "4"  # the three oldest went


def test_no_file_no_copy_and_a_failed_copy_still_opens_the_library(launch):
    dbmod, dataset, backups = launch
    assert keep_preferences_copy(dataset, backups) is None and not (backups / "preferences").exists()
    (dataset / "preferences.json").write_text("{}")
    backups.mkdir(exist_ok=True)
    (backups / "preferences").write_text("in the way")  # the copies' folder cannot be made
    assert dbmod.backup_on_launch() is not None
