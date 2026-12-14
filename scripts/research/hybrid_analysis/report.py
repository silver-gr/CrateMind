"""Render a path-free Markdown summary of a local structure comparison."""

import math
import re
from collections import Counter
from statistics import median

_MISSING = "—"
_STATUSES = {
    "ok": "Ολοκληρώθηκε",
    "failed": "Απέτυχε",
    "not_run": "Δεν εκτελέστηκε",
    "ineligible": "Εκτός κριτηρίων",
}
_REASONS = {
    "not_selected": "Εκτός δείγματος εκτέλεσης",
    "no_result": "Απουσία αποτελέσματος",
    "invalid_result": "Μη έγκυρο αποτέλεσμα",
    "identity": "Ανεπιβεβαίωτη ταυτότητα αρχείου",
    "timeout": "Λήξη χρονικού ορίου",
    "worker_error": "Σφάλμα διεργασίας",
    "memory_pressure": "Πίεση μνήμης",
    "interrupted": "Διακοπή εκτέλεσης",
    "low_disk": "Ανεπαρκής χώρος δίσκου",
    "playback": "Ανοιχτή εφαρμογή DJ",
    "baseline": "Μη διαθέσιμη δομή CrateMind",
}
_GROUPS = {
    "section_only": "Όρια ενοτήτων",
    "section_and_change": "Όρια ενοτήτων και εσωτερικές αλλαγές",
}
_TOLERANCES = {
    "half_second": "0,5 s",
    "three_seconds": "3 s",
    "one_beat": "1 beat",
    "one_bar": "1 μέτρο",
}
_QUEUE_CATEGORIES = {
    "unmatched_native": "Μόνο CrateMind",
    "unmatched_challenger": "Μόνο All-In-One MLX",
    "sampled_agreement": "Δείγμα συμφωνίας",
}
_MIB = 1024**2


def _table(headers, rows):
    return [
        "| " + " | ".join(headers) + " |",
        "| " + " | ".join("---" for _ in headers) + " |",
        *("| " + " | ".join(map(str, row)) + " |" for row in rows),
        "",
    ]


def _number(value):
    if type(value) in (float, int) and math.isfinite(value):
        return value
    return None


def _decimal(value, digits=2, *, divisor=1):
    value = _number(value)
    if value is None:
        return _MISSING
    return f"{value / divisor:.{digits}f}".replace(".", ",")


def _percent(value):
    number = _number(value)
    return _MISSING if number is None else _decimal(number * 100, 1) + "%"


def _timestamp(value):
    number = _number(value)
    if number is None or number < 0:
        return _MISSING
    minutes, millis = divmod(round(number * 1000), 60_000)
    return f"{minutes:02d}:{millis / 1000:06.3f}"


def _model(row):
    model = row.get("model")
    if isinstance(model, str) and re.fullmatch(r"harmonix-(?:fold[0-9]|all)", model):
        return model
    return _MISSING


def _phase(cold):
    if cold is True:
        return "Πρώτη εκτέλεση"
    if cold is False:
        return "Επόμενη εκτέλεση"
    return _MISSING


def _rtf(row):
    if row["status"] != "ok":
        return None
    wall = _number(row["metrics"].get("wall_s"))
    duration = _number(row["duration_s"])
    return wall / duration if wall is not None and duration is not None and duration > 0 else None


def _runtime_rows(rows):
    by_model_phase = {}
    for row in rows:
        metrics = row["metrics"]
        if row["status"] == "ok" and _number(metrics.get("wall_s")) is not None:
            key = (_model(row), _phase(metrics.get("cold")))
            by_model_phase.setdefault(key, []).append(row)
    for (model, phase), group in by_model_phase.items():
        times = [row["metrics"]["wall_s"] for row in group]
        factors = [factor for row in group if (factor := _rtf(row)) is not None]
        rtf = median(factors) if factors else None
        yield (
            model,
            phase,
            len(group),
            _decimal(median(times)),
            _decimal(max(times)),
            _decimal(rtf, 3),
        )


def _resource_rows(rows):
    metrics = (
        ("peak_rss_bytes", "Μέγιστο RSS (MiB)", max, _MIB),
        ("mlx_peak_bytes", "Μέγιστη δέσμευση MLX (MiB)", max, _MIB),
        ("swap_growth_bytes", "Μέγιστη αύξηση swap (MiB)", max, _MIB),
        ("pressure_min_free_pct", "Ελάχιστη ελεύθερη μνήμη συστήματος (%)", min, 1),
    )
    for key, label, summarize, divisor in metrics:
        values = [value for row in rows if (value := _number(row["metrics"].get(key))) is not None]
        yield label, len(values), _decimal(summarize(values) if values else None, divisor=divisor)


def _track_metrics(row):
    metrics = row["metrics"]
    reason = row.get("reason")
    return (
        row["id"],
        _model(row),
        _STATUSES.get(row["status"], "Άγνωστη κατάσταση"),
        _REASONS.get(reason, "Άλλη αιτία") if reason else _MISSING,
        _decimal(row["duration_s"], 1),
        _decimal(row.get("bpm"), 1),
        _phase(metrics.get("cold")),
        _decimal(metrics.get("wall_s")),
        _decimal(_rtf(row), 3),
        _decimal(metrics.get("peak_rss_bytes"), divisor=_MIB),
        _decimal(metrics.get("mlx_peak_bytes"), divisor=_MIB),
        _decimal(metrics.get("swap_growth_bytes"), divisor=_MIB),
        _decimal(metrics.get("pressure_min_free_pct")),
        _decimal(metrics.get("result_bytes"), 0),
    )


def _agreement_rows(aggregate):
    for group, group_label in _GROUPS.items():
        for tolerance, tolerance_label in _TOLERANCES.items():
            cell = aggregate.get(group, {}).get(tolerance, {})
            statuses = cell.get("tracks_by_status", {})
            yield (
                group_label,
                tolerance_label,
                statuses.get("measured", 0),
                statuses.get("partial", 0),
                statuses.get("unmeasurable", 0),
                statuses.get("no_boundaries", 0),
                cell.get("matched_count", 0),
                _percent(cell.get("precision")),
                _percent(cell.get("recall")),
                _percent(cell.get("f1")),
                cell.get("precision_denominator", 0),
                cell.get("recall_denominator", 0),
            )


def _track_f1(row):
    comparison = row["comparison"]
    return (
        row["id"],
        _model(row),
        *(
            " · ".join(
                _percent(comparison.get(group, {}).get(tolerance, {}).get("f1"))
                for tolerance in _TOLERANCES
            )
            for group in _GROUPS
        ),
    )


def _review_row(entry):
    track_id = str(entry["track_id"])
    start = _timestamp(entry.get("clip_start_s"))
    end = _timestamp(entry.get("clip_end_s"))
    return (
        track_id if track_id.isascii() and track_id.isdecimal() else _MISSING,
        _QUEUE_CATEGORIES.get(entry["category"], "Άγνωστη κατηγορία"),
        _timestamp((entry.get("native") or {}).get("time_s")),
        _timestamp((entry.get("challenger") or {}).get("time_s")),
        _decimal(entry.get("delta_s"), 3),
        f"{start}–{end}" if _MISSING not in (start, end) else _MISSING,
    )


def markdown(rows: list[dict], aggregate: dict, queue: list[dict]) -> str:
    """Use recording IDs and controlled labels so paths stay out of the report."""
    counts = Counter(row["status"] for row in rows)
    compared = [row for row in rows if row.get("comparison") is not None]
    runtimes = list(_runtime_rows(rows))
    lines = [
        "# Σύγκριση δομής CrateMind v6 και All-In-One MLX",
        "",
        (
            "Το All-In-One MLX παρέχει ανεξάρτητες ενδείξεις για τα όρια της δομής. "
            "Οι δείκτες μετρούν συμφωνία μεταξύ των αναλύσεων. Η ορθότητα των ορίων και "
            "η αναγνώριση Drop χρειάζονται ξεχωριστή αξιολόγηση με ακρόαση."
        ),
        "",
        "## Κάλυψη",
        "",
        (
            f"Σύγκριση δομής σε {len(compared)} από {len(rows)} εγγραφές. "
            f"Χωρίς σύγκριση {len(rows) - len(compared)}."
        ),
        "",
        *_table(
            ("Κατάσταση", "Εγγραφές"), ((label, counts[key]) for key, label in _STATUSES.items())
        ),
        "## Χρόνος και μνήμη",
        "",
        (
            "Ο RTF είναι ο χρόνος εκτέλεσης διαιρεμένος με τη διάρκεια του ήχου. "
            "Η παύλα δηλώνει μη διαθέσιμη μέτρηση. Το RSS είναι το μέγιστο της διεργασίας "
            "μέχρι το συγκεκριμένο track. Το MLX μετριέται ανά track. Το swap αφορά όλο το σύστημα."
        ),
        "",
        "### Χρόνοι επιτυχών εκτελέσεων",
        "",
    ]
    if runtimes:
        lines += _table(
            ("Μοντέλο", "Φάση", "Μετρήσεις", "Διάμεσος (s)", "Μέγιστος (s)", "Διάμεσος RTF"),
            runtimes,
        )
    else:
        lines += ["Άγνωστο. Δεν υπάρχουν χρόνοι επιτυχών εκτελέσεων.", ""]
    lines += [
        *_table(("Μέτρηση μνήμης", "Εγγραφές με μέτρηση", "Τιμή"), _resource_rows(rows)),
        "### Μετρήσεις ανά εγγραφή",
        "",
        *_table(
            (
                "ID",
                "Μοντέλο",
                "Κατάσταση",
                "Αιτία",
                "Διάρκεια (s)",
                "BPM",
                "Φάση",
                "Χρόνος (s)",
                "RTF",
                "RSS (MiB)",
                "MLX (MiB)",
                "Αύξηση swap (MiB)",
                "Ελάχ. ελεύθερη μνήμη (%)",
                "Μέγεθος εξόδου (B)",
            ),
            map(_track_metrics, rows),
        ),
        "## Συμφωνία ορίων",
        "",
        (
            "Τα όρια αντιστοιχίζονται ένα προς ένα. Οι δείκτες υπολογίζονται στο σύνολο των "
            "μετρήσιμων ορίων. Το precision χρησιμοποιεί ως παρονομαστή τα όρια του MLX και "
            "το recall τα όρια του CrateMind."
        ),
        "",
        *_table(
            (
                "Πεδίο",
                "Ανοχή",
                "Πλήρεις",
                "Μερικές",
                "Μη μετρήσιμες",
                "Χωρίς όρια",
                "Αντιστοιχίες",
                "Precision",
                "Recall",
                "F1",
                "Όρια MLX",
                "Όρια CrateMind",
            ),
            _agreement_rows(aggregate),
        ),
    ]
    if compared:
        lines += [
            "Οι τιμές F1 ανά εγγραφή ακολουθούν τη σειρά " + " · ".join(_TOLERANCES.values()) + ".",
            "",
            *_table(("ID", "Μοντέλο", *_GROUPS.values()), map(_track_f1, compared)),
        ]
    lines += ["## Ουρά ακρόασης", ""]
    if queue:
        lines += [
            "Η διαφορά χρόνου είναι το όριο του MLX μείον το όριο του CrateMind.",
            "",
            *_table(
                ("ID", "Εύρημα", "CrateMind", "All-In-One MLX", "Διαφορά (s)", "Απόσπασμα"),
                map(_review_row, queue),
            ),
        ]
    else:
        lines += ["Η ουρά ακρόασης είναι κενή.", ""]
    return "\n".join(lines)
