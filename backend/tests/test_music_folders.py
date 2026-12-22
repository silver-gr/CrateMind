"""The music folders of the desktop app (Settings › «Συλλογή» › «Φάκελοι μουσικής», desktop_runtime/config.py): one that
holds no track leaves for good, one that holds tracks never does, and the view says what a scan really reads."""
import json

import pytest
from sqlmodel import Session, create_engine

from app.desktop_runtime import config as desktop_config
from app.library_exchange import operations as exchange
from app.library_exchange.state import atomic_json, load_state
from app.models import Track

DRIVE = {"root_key": "D", "logical_prefix": "/Volumes/Demo", "logical_flavor": "posix"}
OLD = {"root_key": "O", "logical_prefix": "/Users/dj/Downloads", "logical_flavor": "posix"}


@pytest.fixture
def desktop(tmp_path):
    """A data folder with a drive that is scanned in part and a switched-off folder; returns it with its state file."""
    root = tmp_path / "app-data"
    dataset = exchange.initialize_empty(root)
    drive = tmp_path / "drive"
    (drive / "Media" / "Music").mkdir(parents=True)
    atomic_json(dataset.exchange_state_path, {**load_state(dataset.exchange_state_path), "logical_roots": [OLD, DRIVE]})
    atomic_json(root / "desktop-config.json", {
        "version": 1, "revision": "fixture", "likes_album": "kept",
        "library_roots": [{**OLD, "local_prefix": str(tmp_path / "gone"), "enabled": False},
                          {**DRIVE, "local_prefix": str(drive), "enabled": True}],
        "scan_roots": ["/Volumes/Demo/Media/Music", "/Users/dj/Downloads"],
        "scan_skips": {"O": ["Old"], "D": ["Media/Music/Skip"]}})

    def track(path):
        engine = create_engine(f"sqlite:///{dataset.catalog_path}")
        with Session(engine) as db:
            db.add(Track(absolute_path=path, file_name="x.mp3"))
            db.commit()
        engine.dispose()

    return root, dataset, track, drive


def _roots(root):
    return desktop_config.read_config(root)["library_roots"]


def test_the_view_says_which_part_of_a_drive_is_scanned(desktop):
    root, _dataset, _track, drive = desktop
    assert desktop_config.view(desktop_config.read_config(root))["scanned"] == {"D": [str(drive / "Media" / "Music")]}


def test_a_folder_without_tracks_leaves_for_good(desktop):
    root, dataset, track, _drive = desktop
    track("/Volumes/Demo/Media/Music/a.mp3")
    track("/Users/dj/Downloads-old/b.mp3")                                 # only starts with the same letters
    value = desktop_config.patch_config(root, {"library_roots": [r for r in _roots(root) if r["root_key"] != "O"]})
    assert [r["root_key"] for r in value["library_roots"]] == ["D"]
    stored = json.loads((root / "desktop-config.json").read_text())
    assert stored["scan_roots"] == ["/Volumes/Demo/Media/Music"] and stored["scan_skips"] == {"D": ["Media/Music/Skip"]}
    assert stored["likes_album"] == "kept"
    assert load_state(dataset.exchange_state_path)["logical_roots"] == [DRIVE]
    assert [r["root_key"] for r in _roots(root)] == ["D"]                  # nothing brings it back at the next read
    # The same place can be added again, as a folder of its own.
    again = {**OLD, "root_key": "N", "local_prefix": str(root.parent / "gone"), "enabled": True}
    assert [r["root_key"] for r in desktop_config.patch_config(root, {"library_roots": [*_roots(root), again]})["library_roots"]] == ["D", "N"]


def test_a_folder_that_still_holds_tracks_is_refused_and_nothing_is_written(desktop):
    root, dataset, track, _drive = desktop
    track("/Users/dj/Downloads/a.mp3")
    before = (root / "desktop-config.json").read_bytes(), dataset.exchange_state_path.read_bytes()
    with pytest.raises(ValueError, match="έχει ακόμη 1 κομμάτι στη συλλογή"):
        desktop_config.patch_config(root, {"library_roots": [r for r in _roots(root) if r["root_key"] != "O"]})
    assert ((root / "desktop-config.json").read_bytes(), dataset.exchange_state_path.read_bytes()) == before
