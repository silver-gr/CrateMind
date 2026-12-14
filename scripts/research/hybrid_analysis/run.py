"""Compare a frozen CrateMind v6 manifest with cached local MLX results."""

import argparse
import json
import os
import re
import sys
from collections import Counter
from math import isfinite
from pathlib import Path
from tempfile import NamedTemporaryFile

from .allin1 import events as challenger_events
from .allin1 import latest, load_manifest
from .compare import aggregate, compare, review_queue
from .native import events as native_events
from .report import markdown

_OUTPUTS = ("comparison.jsonl", "review.json", "report.md", "summary.json")
_STATUSES = ("ok", "failed", "ineligible", "not_run")
_METRIC_KEYS = (
    "wall_s",
    "warning_samples",
    "paused_s",
    "load_s",
    "inference_s",
    "peak_rss_bytes",
    "mlx_peak_bytes",
    "swap_growth_bytes",
    "pressure_min_free_pct",
    "result_bytes",
)


def _token(value):
    return isinstance(value, str) and re.fullmatch(r"[A-Za-z0-9._+!:-]+", value) is not None


def _config(path):
    try:
        config = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return None
    if not isinstance(config, dict) or not all(
        _token(config.get(k)) for k in ("provider", "model")
    ):
        raise ValueError("invalid model configuration")
    for key in ("packages", "weights"):
        items = config.get(key)
        if not isinstance(items, dict) or not all(
            _token(k) and _token(v) for k, v in items.items()
        ):
            raise ValueError("invalid model provenance")
    return config


def _provenance(config):
    if config is None:
        return None
    provenance = {key: config[key] for key in ("provider", "model", "packages", "weights")}
    for key in ("python", "worker_sha256"):
        if _token(config.get(key)):
            provenance[key] = config[key]
    if type(config.get("seed")) is int:
        provenance["seed"] = config["seed"]
    return provenance


def _metrics(values):
    if not isinstance(values, dict):
        raise TypeError("invalid metrics")
    metrics = {}
    for key in _METRIC_KEYS:
        value = values.get(key)
        if type(value) in (float, int) and isfinite(value):
            metrics[key] = value
    if type(values.get("cold")) is bool:
        metrics["cold"] = values["cold"]
    return metrics


def _record(out, record, config):
    try:
        baseline = native_events(record)
        if not any(event["kind"] == "section" for event in baseline):
            baseline = None
    except (ValueError, TypeError, KeyError):
        baseline = None
    row = {
        "id": record["id"],
        "audio_sha256": record["audio_sha256"],
        "duration_s": record["duration_s"],
        "bpm": record["bpm"],
        "grid_revision": record["grid_revision"] if _token(record["grid_revision"]) else None,
        "status": "not_run",
        "reason": "no_result",
        "metrics": {},
        "model": config["model"] if config else None,
        "native_quality": record["structure"]["quality"] if baseline else None,
        "grid_confidence": record.get("grid_confidence"),
        "downbeat_confidence": record.get("downbeat_confidence"),
        "native_events": baseline,
        "challenger_events": None,
        "comparison": None,
    }
    if config is None:
        if baseline is None:
            row.update(status="ineligible", reason="baseline")
        return row
    try:
        # Keep a valid independent observation even on an unusable native clock.
        # Its seconds remain meaningful, while its projected beat positions do not.
        projection = record if baseline else {**record, "beat_times_s": []}
        result = latest(out, projection, config)
        if result is None:
            if baseline is None:
                row.update(status="ineligible", reason="baseline")
            return row
        status, reason = result["status"], result.get("reason")
        if status not in _STATUSES or (reason is not None and not _token(reason)):
            raise ValueError("invalid ledger status")
        row.update(status=status, reason=reason, metrics=_metrics(result.get("metrics", {})))
        key = result["key"]
        if not isinstance(key, str) or re.fullmatch(r"[a-f0-9]{64}", key) is None:
            raise ValueError("invalid ledger key")
        row["key"] = key
        if status != "ok":
            return row
        challenger = challenger_events(result["raw"], projection)
        # Segment labels are original observations; any path-like label is invalid input.
        if any("/" in event["label"] or "\\" in event["label"] for event in challenger):
            raise ValueError("invalid segment label")
        row["challenger_events"] = challenger
        if baseline is None:
            row.update(status="ineligible", reason="baseline")
        else:
            # A native map can start on the first beat slightly after zero. Its
            # first section is still the opening edge, not an internal boundary.
            first = next(event for event in baseline if event["kind"] == "section")
            segments = challenger[1:]  # Skip the opening edge.
            if challenger[0]["label"] == "start":
                segments = segments[1:]  # First musical segment after start padding.
            if segments and segments[-1]["label"] == "end":
                segments = segments[:-1]
            row["comparison"] = compare(
                (event for event in baseline if event is not first),
                segments,
                record["duration_s"],
                beat_times_s=record["beat_times_s"],
            )
    except (OSError, ValueError, TypeError, KeyError):
        row.update(status="failed", reason="invalid_result")
    return row


def _json(value, *, indent=None):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, indent=indent) + "\n"


def _write(path, content):
    with NamedTemporaryFile("w", encoding="utf-8", dir=path.parent, delete=False) as file:
        temporary = Path(file.name)
        try:
            file.write(content)
            file.close()
            temporary.replace(path)
        finally:
            temporary.unlink(missing_ok=True)


def run(manifest: Path, out: Path) -> int:
    """Publish an offline snapshot and return failure for unknown or failed comparisons."""
    if manifest.resolve() in {(out / name).resolve() for name in _OUTPUTS}:
        raise ValueError("manifest overlaps output")
    errors = []
    try:
        records = load_manifest(manifest)
    except (OSError, ValueError, TypeError, KeyError):
        records = []
        errors.append("manifest")
    try:
        config = _config(out / "config.json")
    except (OSError, ValueError):
        config = None
        errors.append("config")

    rows = [_record(out, record, config) for record in records]
    comparisons = {
        str(row["id"]): row["comparison"] for row in rows if row["comparison"] is not None
    }
    pooled = aggregate(comparisons.values())
    queue = review_queue(comparisons)
    measured = sum(
        item["section_and_change"]["half_second"]["f1_denominator"] > 0
        for item in comparisons.values()
    )
    counts = Counter(row["status"] for row in rows)
    failed = bool(errors or counts["failed"])
    summary = {
        "schema_version": 1,
        "baseline_version": 6,
        "scope": "full_recording",
        "configuration": _provenance(config),
        "status": "UNKNOWN" if not measured else "failed" if failed else "ok",
        "input_errors": errors,
        "records": len(rows),
        "compared_records": len(comparisons),
        "measurable_records": measured,
        "counts": {status: counts[status] for status in _STATUSES},
        "aggregate": pooled,
    }
    report = markdown(rows, pooled, queue)
    if not measured:
        report += "\n**UNKNOWN** · Δεν υπάρχουν μετρήσιμα όρια για σύγκριση.\n"
    if "manifest" in errors:
        report += "\nΤο αρχείο δείγματος δεν ήταν αναγνώσιμο ή είχε μη έγκυρα στοιχεία.\n"
    if "config" in errors:
        report += "\nΗ ρύθμιση του μοντέλου δεν ήταν αναγνώσιμη ή είχε μη έγκυρα στοιχεία.\n"

    previous_umask = os.umask(0o077)
    try:
        out.mkdir(mode=0o700, parents=True, exist_ok=True)
        for name, content in zip(
            _OUTPUTS,
            (
                "".join(_json(row) for row in rows),
                _json(queue, indent=2),
                report,
                _json(summary, indent=2),
            ),
            strict=True,
        ):
            _write(out / name, content)
    finally:
        os.umask(previous_umask)
    return int(failed or not measured)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", required=True, type=Path, help="Private sample manifest JSON")
    parser.add_argument("--out", required=True, type=Path, help="Local cache and report directory")
    args = parser.parse_args(argv)
    try:
        code = run(args.manifest, args.out)
    except (OSError, ValueError):
        print(
            "Αποτυχία εγγραφής της αναφοράς. Ελέγξτε τους φακέλους εισόδου και εξόδου.",
            file=sys.stderr,
        )
        return 1
    if code:
        print("Η αναφορά καταγράφει ελλιπείς μετρήσεις ή αποτυχίες.", file=sys.stderr)
    return code


if __name__ == "__main__":
    sys.exit(main())
