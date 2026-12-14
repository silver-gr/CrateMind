# Local structure comparison

This research CLI compares a frozen CrateMind v6 timeline with [All-In-One MLX](https://github.com/ssmall256/all-in-one-mlx). It runs outside the app. No provider receives songs or catalog metadata. The desktop and web builds do not import these scripts or their optional packages.

Run commands from the repository root. Keep the selection, private SQLite copy, manifest, observations and reports in an ignored directory. The private manifest contains absolute paths and SHA-256 digests. Machine-readable evidence can identify recordings even though the report omits file paths.

## Freeze native evidence

Use an independent, complete, offline copy of the catalog, with its own filename and no journal files. The exporter opens the copy read-only and immutable. Never point it at a live dataset. Create a private selection in the desired order. The first 12 entries make the default pilot.

```sh
umask 077
lab="$PWD/.omc/research/hybrid"
mkdir -p "$lab"
```

A synthetic selection entry looks like this. Use a track ID from the copy and the absolute path to the exact audio used for analysis. The file is opened for hashing only.

```json
[
  {
    "id": 1,
    "path": "/private/example.wav",
    "bpm_cohort": "180_199",
    "challenges": ["weak_bar"]
  }
]
```

```sh
python3 -B -m scripts.research.hybrid_analysis.freeze \
  --offline-db "$lab/offline.sqlite" --selection "$lab/selection.json" \
  --output "$lab/manifest.json"
```

Use Python 3.12 or newer. The selection can override the reporting BPM. Timing uses the native clock. The exporter checks the stored quick hash and size and uses the stored full hash when available. Otherwise it requires an unchanged scan timestamp. It records the current full SHA-256 of every input. With no prior full hash, a middle-only edit that preserves both file size and timestamp can escape the initial check. Select the original files. The exporter rejects duplicated recordings, structures older than the scanned file (including later tag edits), an ambiguous octave and clocks that disagree with the saved boundaries. A low bar-line vote is retained separately from tempo confidence and bass quality. Neither vote measures arrangement accuracy.

The complete native structure, including measured roles, changes, fills, phrase lines and true-only entrance markers, stays in the manifest. The comparison projects the displayed Drop rule at its eight-bar default. It leaves the original times intact, clamping tiny preroll values to playback zero in the projection only. The first section is an opening edge even if the beat grid starts just after zero. Model padding labeled `start` or `end` at the edges stays in the raw results and is excluded from the internal boundary score.

## Prepare a separate Apple Silicon worker

The optional setup below downloads public software and model checkpoints. Use a separate environment and a private model home with ample space for package caches, conversion and swap. The conversion tools include PyTorch. The frozen model files, private records and audio are outside the repository's distributable assets.

```sh
uv venv --python 3.13 "$lab/env"
uv pip install --python "$lab/env/bin/python" \
  'all-in-one-mlx==1.0.14' 'demucs-mlx[convert]==1.4.14' 'mlx==0.32.5'
mkdir -p "$lab/model-home"
HOME="$lab/model-home" "$lab/env/bin/python" -I -B \
  scripts/research/hybrid_analysis/inference.py --prepare
```

The default uses the first Harmonix fold with a single-member ensemble wrapper because the 1.0.14 inference helper passes an option the single-fold model does not accept directly. The worker uses one separator batch, a fixed shift seed, and no parallel tracks. It computes the spectrogram in overlapping blocks aligned to the separator stride and keeps each frame once. The entire recording's spectrogram goes through the structure model together. The waveform and model activations can still grow with duration. A fixed seed does not guarantee bit-identical GPU outputs.

## Run or resume

Keep decks and recording idle, including web playback. The desktop-process guard cannot detect a playing browser tab. Inference uses cached models and disables outgoing Python socket connections. The worker receives a verified anonymous copy in a private temporary directory. It never writes stems or embeddings to disk. A playback guard, memory pressure, rapid swap growth, limited disk space or a timeout can stop the run. The controller records incomplete attempts without treating them as predictions.

```sh
python3 -B -m scripts.research.hybrid_analysis.pilot \
  --manifest "$lab/manifest.json" --out "$lab/fold0" --limit 12 \
  --python "$lab/env/bin/python" --model-home "$lab/model-home"
```

Rerunning reuses intact successes and retries unfinished tracks. The ledger contains one checksummed file per attempt. Its key covers the entire recording's digest and duration, grid revision, scope, model files, worker source, runtime versions and seed. Use a new output directory if the worker configuration changes. To evaluate the full ensemble separately, prepare and run with `--model harmonix-all` only after measuring the single fold. Leave other apps and the live library alone.

## Compare offline

```sh
python3 -B -m scripts.research.hybrid_analysis.run \
  --manifest "$lab/manifest.json" --out "$lab/fold0"
```

This step reads only the frozen manifest and result cache. It requires no model environment. A baseline-only export is possible before inference. No measurable comparisons produce `UNKNOWN` and a nonzero exit. Failed records also make the command exit nonzero. Check the coverage counts even on success.

- `comparison.jsonl` contains per-track statuses, measured events, matched and unmatched times and signed differences in seconds and beats.
- `summary.json` contains model provenance, counts and pooled one-to-one boundary agreement.
- `review.json` contains selected disagreements in both directions plus a seeded sample of agreements with eight bars on either side when measurable.
- `report.md` presents the coverage, resource measurements, agreement and queue in Greek.

The matcher maximizes ordered one-to-one matches then minimizes timing error. Compare main section boundaries alone, then include internal display changes. Anchors and fills are contextual evidence. Beat comparisons interpolate on the actual native grid. Unmeasurable positions stay explicit. Agreement near a chorus says nothing by itself about whether a Drop occurred or whether the location suits a transition. The report never changes effective labels, cues, tastes or the playback clock.

The first track in a worker includes setup. Later tracks reuse the models. Wall time includes waiting under load. RSS is the running high-water mark of the worker, MLX peak allocation resets for each track, and swap and pressure are system-wide measures. Keep timings for incomplete attempts separate from throughput.

## Verify with synthetic data

```sh
backend/.venv/bin/python -B -m pytest -q scripts/research/hybrid_analysis/tests
```

Tests cover read-only export, identity and clock validation, version compatibility, anonymous copies, interruption and resume, unknown metrics and ordered matching. None requires MLX, real recordings or a live database.
