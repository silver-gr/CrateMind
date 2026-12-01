"""The first-run step carries «scan after the restart» in the per-device preferences.

Adding a music folder restarts the desktop backend (`PATCH /api/desktop/config` → `restart_for_config`), and the new
page has nothing but that file. So the key the frontend writes must be one the preference store accepts, and what was
written before the restart must be what a fresh read gives after it.
"""
import json
import re
from pathlib import Path

from app.desktop_runtime import preferences

FRONTEND = Path(__file__).resolve().parents[2] / "frontend" / "src" / "lib" / "firstRun.ts"


def _first_run_key() -> str:
    found = re.search(r'export const FIRST_RUN_KEY = "([^"]+)";', FRONTEND.read_text(encoding="utf-8"))
    assert found, "UNKNOWN: FIRST_RUN_KEY was not found in frontend/src/lib/firstRun.ts"
    return found.group(1)


def test_the_pending_scan_survives_a_backend_restart(tmp_path):
    key = _first_run_key()
    armed = json.dumps({"stage": "scan", "range": "mixed"})
    preferences.patch_preferences(tmp_path, {key: armed})
    # The restarted backend reads the file from disk; nothing is kept in the process.
    assert json.loads((tmp_path / "preferences.json").read_text(encoding="utf-8")) == {key: armed}
    assert preferences.read_preferences(tmp_path)[key] == armed
    # Once the scan has started the stage settles, and that is what the next launch reads.
    preferences.patch_preferences(tmp_path, {key: json.dumps({"stage": "closed"})})
    assert json.loads(preferences.read_preferences(tmp_path)[key]) == {"stage": "closed"}


def test_the_key_is_one_the_store_accepts_and_the_page_can_load():
    key = _first_run_key()
    assert preferences.validate_preferences({key: "{}"}) == {key: "{}"}
    # The page refuses the whole preference file when one key is outside this pattern (lib/preferenceStorage.ts).
    assert re.match(r"^(cratemind|cm:)", key)
