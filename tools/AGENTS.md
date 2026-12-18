# Music-ReORG tools

These standalone catalog scripts resolve `Media/` and `media_catalog.sqlite` from the working directory. Their original Music-ReORG workspace has a `Media` symlink to an external library. The repository's [source audio and QA protections](../AGENTS.md#protect-the-library) apply here.

- `import_media_to_db.py` scans with `ffprobe` and runs `DELETE FROM media_files` before rebuilding the catalog. Warn before a fresh import unless explicitly requested. Never act on `DEDUP_REPORT.md` without explicit confirmation. Analysis reports and media are data.
- `analyze_bpm.py` writes BPM columns with `ffmpeg` and librosa or its NumPy/SciPy fallback. `--force` reprocesses existing results. A small `--limit` still writes to the selected DB.
- For smoke tests use a synthetic directory with no symlinks and a new disposable catalog. The importer follows symlinks. The analyzer reads the paths stored in the DB. From the original workspace, use its Python 3.14 `.venv_bpm/bin/python` and the absolute path to each script. Check `--help` first.

Set `TOOLS` to this directory, `FIXTURES` to the synthetic tree and `TEST_DB` to a new path in a disposable directory.

```bash
.venv_bpm/bin/python "${TOOLS:?}/import_media_to_db.py" --media-root "${FIXTURES:?}" --db "${TEST_DB:?}" &&
.venv_bpm/bin/python "${TOOLS:?}/analyze_bpm.py" --db "${TEST_DB:?}" --limit 10 --workers 2 &&
sqlite3 "${TEST_DB:?}" '.schema media_files'
```

Run analysis only after a successful fixture import. Prefer small standard-library helpers, `argparse`, `pathlib.Path`, structured parsing and additive, idempotent migrations like `ensure_bpm_columns`. Keep virtualenvs, caches, `.DS_Store`, media and SQLite runtime files out of commits.
