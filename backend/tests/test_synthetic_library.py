import json
import math
import sqlite3
import subprocess
import sys
from contextlib import closing
from pathlib import Path


def test_synthetic_library_writes_measured_sections(tmp_path):
    script = Path(__file__).resolve().parents[2] / "scripts" / "synthetic_library.py"
    library = tmp_path / "synthetic"
    subprocess.run([sys.executable, str(script), str(library), "8"], check=True, capture_output=True, text=True)

    with closing(sqlite3.connect(library / "cratemind.sqlite")) as db:
        rows = db.execute("SELECT data FROM track_structures").fetchall()
    assert rows
    for (data,) in rows:
        sections = json.loads(data)["sections"]
        assert sections and {section["bass"] for section in sections} == {True, False}
        for section in sections:
            assert math.isfinite(section["start_s"]) and section["start_s"] >= 0
            assert math.isfinite(section["beats"]) and section["beats"] > 0
            assert math.isfinite(section["level"])
