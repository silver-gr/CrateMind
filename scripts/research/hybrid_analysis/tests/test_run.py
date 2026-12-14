import hashlib
import json
import stat
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from scripts.research.hybrid_analysis.allin1 import key
from scripts.research.hybrid_analysis.run import run

_CONFIG = {
    "provider": "all-in-one-mlx",
    "model": "harmonix-fold0",
    "packages": {"all-in-one-mlx": "1.0.14"},
    "weights": {"harmonix-fold0_mlx.npz": "f" * 64},
}


def _record(track_id, *, internal=True):
    sections = [{"start_s": 0, "bass": False, "beats": 16 if internal else 120}]
    if internal:
        sections.append({"start_s": 8, "bass": True, "beats": 104})
    return {
        "id": track_id,
        "path": f"/private/synthetic-{track_id}.wav",
        "audio_sha256": f"{track_id:064x}",
        "duration_s": 60,
        "bpm": 120,
        "grid_revision": "e" * 64,
        "grid_confidence": 0.95,
        "downbeat_confidence": 0.9,
        "beat_times_s": [index / 2 for index in range(121)],
        "structure": {
            "track_id": track_id,
            "version": 6,
            "quality": 0.9,
            "sections": sections,
            "anchors": [8] if internal else [],
            "phrases": [],
            "fills": [],
        },
    }


class OfflineRunTest(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.manifest = self.root / "manifest.json"
        self.out = self.root / "results"

    def _manifest(self, *records):
        self.manifest.write_text(json.dumps(records), encoding="utf-8")

    def _cache(self, record, *, internal=True, corrupt=False, padding=False):
        self.out.mkdir(exist_ok=True)
        (self.out / "config.json").write_text(json.dumps(_CONFIG), encoding="utf-8")
        cache_key = key(record, _CONFIG)
        root = self.out / "ledger" / cache_key
        root.mkdir(parents=True)
        segments = [{"start": 0, "end": 8.25 if internal else 60, "label": "intro"}]
        if internal:
            segments.append({"start": 8.25, "end": 60, "label": "chorus"})
        if padding:
            segments[0]["start"] = 0.01
            segments[-1]["end"] = 59.9
            segments = [
                {"start": 0, "end": 0.01, "label": "start"},
                *segments,
                {"start": 59.9, "end": 60, "label": "end"},
            ]
        result = {
            "status": "ok",
            "reason": None,
            "audio_sha256": record["audio_sha256"],
            "key": cache_key,
            "metrics": {"wall_s": 10.0, "cold": True, "result_bytes": 205},
            "raw": {"decoded_s": 60, "segments": segments},
        }
        data = json.dumps(result).encode()
        digest = hashlib.sha256(data).hexdigest()
        path = root / f"1-{digest}.json"
        path.write_bytes(data + b" " if corrupt else data)

    def _json(self, name):
        return json.loads((self.out / name).read_text(encoding="utf-8"))

    def _rows(self):
        text = (self.out / "comparison.jsonl").read_text(encoding="utf-8")
        return [json.loads(line) for line in text.splitlines()]

    def test_cached_comparison_succeeds_alongside_unrun_record(self):
        measured = _record(11)
        self._manifest(measured, _record(12))
        self._cache(measured)
        original_manifest = self.manifest.read_bytes()

        self.assertEqual(run(self.manifest, self.out), 0)

        summary = self._json("summary.json")
        self.assertEqual(summary["status"], "ok")
        self.assertEqual(summary["counts"], {"ok": 1, "failed": 0, "ineligible": 0, "not_run": 1})
        self.assertEqual(summary["measurable_records"], 1)
        self.assertEqual(summary["configuration"], _CONFIG)
        measured_row, unrun_row = self._rows()
        self.assertEqual(measured_row["comparison"]["section_only"]["half_second"]["f1"], 1.0)
        self.assertEqual(measured_row["challenger_events"][1]["label"], "chorus")
        self.assertEqual(unrun_row["status"], "not_run")
        self.assertIsNone(unrun_row["comparison"])
        self.assertEqual(self._json("review.json")[0]["track_id"], "11")
        for name in ("comparison.jsonl", "review.json", "report.md", "summary.json"):
            output = self.out / name
            self.assertNotIn("/private/", output.read_text(encoding="utf-8"))
            self.assertEqual(stat.S_IMODE(output.stat().st_mode), 0o600)
        self.assertEqual(self.manifest.read_bytes(), original_manifest)

    def test_corrupt_cached_result_does_not_hide_valid_comparisons(self):
        measured, corrupt = _record(21), _record(22)
        self._manifest(measured, corrupt)
        self._cache(measured)
        self._cache(corrupt, corrupt=True)

        self.assertEqual(run(self.manifest, self.out), 1)

        summary = self._json("summary.json")
        self.assertEqual(summary["status"], "failed")
        self.assertEqual(summary["measurable_records"], 1)
        self.assertEqual(summary["counts"]["failed"], 1)
        self.assertEqual(self._rows()[1]["reason"], "invalid_result")

    def test_baseline_only_still_exports_events_and_reports_unknown(self):
        self._manifest(_record(31))

        self.assertEqual(run(self.manifest, self.out), 1)

        row = self._rows()[0]
        self.assertEqual(row["status"], "not_run")
        self.assertEqual(row["native_events"][0]["kind"], "section")
        self.assertIsNone(row["challenger_events"])
        self.assertEqual(self._json("summary.json")["status"], "UNKNOWN")
        self.assertIn("UNKNOWN", (self.out / "report.md").read_text(encoding="utf-8"))

    def test_no_internal_boundaries_is_unknown_even_with_completed_model(self):
        track = _record(41, internal=False)
        self._manifest(track)
        self._cache(track, internal=False)

        self.assertEqual(run(self.manifest, self.out), 1)

        summary = self._json("summary.json")
        self.assertEqual(summary["status"], "UNKNOWN")
        self.assertEqual(summary["compared_records"], 1)
        self.assertEqual(summary["measurable_records"], 0)
        self.assertEqual(summary["counts"]["ok"], 1)
        self.assertEqual(self._json("review.json"), [])

    def test_opening_grid_offset_is_not_an_internal_boundary(self):
        track = _record(47)
        track["structure"]["sections"][0]["start_s"] = 0.21
        self._manifest(track)
        self._cache(track)
        self.assertEqual(run(self.manifest, self.out), 0)
        row = self._rows()[0]
        self.assertEqual(row["native_events"][0]["time_s"], 0.21)
        self.assertEqual(row["comparison"]["section_only"]["one_bar"]["recall_denominator"], 1)

    def test_model_padding_is_kept_as_evidence_without_counting_edges(self):
        track = _record(45)
        self._manifest(track)
        self._cache(track, padding=True)
        self.assertEqual(run(self.manifest, self.out), 0)
        row = self._rows()[0]
        self.assertEqual(len(row["challenger_events"]), 4)
        self.assertEqual(row["comparison"]["section_only"]["one_bar"]["precision_denominator"], 1)

    def test_a_duplicate_beat_timestamp_cannot_abort_other_comparisons(self):
        bad, good = _record(72), _record(73)
        bad["beat_times_s"] = [0.0, 0.0]
        self._manifest(bad, good)
        self._cache(bad)
        self._cache(good)
        self.assertEqual(run(self.manifest, self.out), 0)
        first, second = self._rows()
        self.assertEqual(first["status"], "ineligible")
        self.assertIsNone(first["challenger_events"][0]["beat"])
        self.assertEqual(second["status"], "ok")

    def test_invalid_baseline_is_reasoned_ineligibility(self):
        track = _record(51)
        track["structure"]["version"] = 5
        self._manifest(track)
        self._cache(track)

        self.assertEqual(run(self.manifest, self.out), 1)

        row = self._rows()[0]
        self.assertEqual(row["status"], "ineligible")
        self.assertEqual(row["reason"], "baseline")
        self.assertIsNone(row["native_events"])
        self.assertTrue(row["challenger_events"])


if __name__ == "__main__":
    unittest.main()
