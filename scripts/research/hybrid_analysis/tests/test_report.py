import unittest

from scripts.research.hybrid_analysis.compare import aggregate, compare, review_queue
from scripts.research.hybrid_analysis.report import markdown


def _boundary(time_s, kind="section"):
    return {"time_s": time_s, "beat": time_s * 2, "kind": kind, "label": "synthetic"}


def _row(track_id, status, *, comparison=None, metrics=None, reason=None, model="harmonix-fold0"):
    return {
        "id": track_id,
        "duration_s": 60,
        "bpm": 120,
        "status": status,
        "reason": reason,
        "metrics": metrics or {},
        "comparison": comparison,
        "model": model,
        "path": "/private/sample.wav",
    }


class ReportTest(unittest.TestCase):
    def test_comparison_results_include_coverage_resources_and_listening_times(self):
        result = compare(
            [_boundary(8), _boundary(25), _boundary(40, "change")],
            [_boundary(8.375), _boundary(53)],
            60,
            beat_times_s=[index / 2 for index in range(121)],
        )
        rows = [
            _row(
                31,
                "ok",
                comparison=result,
                metrics={
                    "wall_s": 15,
                    "peak_rss_bytes": 512 * 1024**2,
                    "mlx_peak_bytes": 128 * 1024**2,
                    "swap_growth_bytes": 0,
                    "pressure_min_free_pct": 67,
                    "result_bytes": 4096,
                    "cold": True,
                },
            ),
            _row(32, "ok", metrics={"wall_s": 6, "cold": False}),
            _row(33, "failed", reason="timeout", metrics={"wall_s": 90, "cold": False}),
            _row(34, "not_run", reason="not_selected"),
            _row(35, "ineligible", reason="baseline"),
        ]
        report = markdown(rows, aggregate([result]), review_queue({"31": result}))

        self.assertIn("Σύγκριση δομής σε 1 από 5 εγγραφές. Χωρίς σύγκριση 4.", report)
        self.assertIn("| Ολοκληρώθηκε | 2 |", report)
        self.assertIn("| Απέτυχε | 1 |", report)
        self.assertIn("| Δεν εκτελέστηκε | 1 |", report)
        self.assertIn("| Εκτός κριτηρίων | 1 |", report)
        self.assertIn("Λήξη χρονικού ορίου", report)
        self.assertIn("| harmonix-fold0 | Πρώτη εκτέλεση | 1 | 15,00 | 15,00 | 0,250 |", report)
        self.assertIn("| harmonix-fold0 | Επόμενη εκτέλεση | 1 | 6,00 | 6,00 | 0,100 |", report)
        self.assertIn("| Μέγιστο RSS (MiB) | 1 | 512,00 |", report)
        self.assertIn("| Μέγιστη δέσμευση MLX (MiB) | 1 | 128,00 |", report)
        self.assertIn("| Μέγιστη αύξηση swap (MiB) | 1 | 0,00 |", report)
        self.assertIn("| Ελάχιστη ελεύθερη μνήμη συστήματος (%) | 1 | 67,00 |", report)
        self.assertIn("| 512,00 | 128,00 | 0,00 | 67,00 | 4096 |", report)
        self.assertIn(
            "| Όρια ενοτήτων | 0,5 s | 1 | 0 | 0 | 0 | 1 | 50,0% | 50,0% | 50,0% |", report
        )
        self.assertIn("| Όρια ενοτήτων και εσωτερικές αλλαγές | 1 μέτρο |", report)
        self.assertIn("μετρούν συμφωνία μεταξύ των αναλύσεων", report)
        self.assertIn("| 31 | Μόνο CrateMind | 00:25.000 | — | — | 00:09.000–00:41.000 |", report)
        self.assertIn("| 31 | Δείγμα συμφωνίας | 00:08.000 | 00:08.375 | 0,375 |", report)
        self.assertNotIn("/private/", report)
        self.assertNotIn("not_selected", report)
        self.assertNotIn("synthetic", report)

    def test_absence_remains_unknown_and_untrusted_text_stays_private(self):
        rows = [
            _row(
                51,
                "failed",
                reason="error opening /private/failure.wav",
                model="/private/model",
                metrics={"mlx_peak_bytes": None, "pressure_min_free_pct": float("nan")},
            )
        ]
        report = markdown(rows, aggregate([]), [])

        self.assertIn("Σύγκριση δομής σε 0 από 1 εγγραφές.", report)
        self.assertIn("Άγνωστο. Δεν υπάρχουν χρόνοι επιτυχών εκτελέσεων.", report)
        self.assertIn("| Μέγιστη δέσμευση MLX (MiB) | 0 | — |", report)
        self.assertIn("| Ελάχιστη ελεύθερη μνήμη συστήματος (%) | 0 | — |", report)
        self.assertIn("| Όρια ενοτήτων | 1 beat | 0 | 0 | 0 | 0 | 0 | — | — | — |", report)
        self.assertIn("Η ουρά ακρόασης είναι κενή.", report)
        self.assertNotIn("/private/", report)
        self.assertNotIn("nan", report)


if __name__ == "__main__":
    unittest.main()
