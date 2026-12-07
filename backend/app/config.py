"""Application configuration (local-first, env-driven)."""
from __future__ import annotations

import shutil
import os
from functools import lru_cache
from pathlib import Path
from urllib.parse import urlsplit

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        # The un-prefixed flag survives subprocess CRATEMIND_* scrubbing; the
        # test suite sets it so no child process reads the developer's .env.
        env_file=None if os.environ.get("NO_CRATEMIND_ENV_FILE") else str(BACKEND_DIR / ".env"),
        env_prefix="CRATEMIND_",
        extra="ignore",
    )

    library_roots: str = ""
    scan_roots: list[str] = []
    dataset_root: str = ""
    path_mappings_file: str = ""
    output_dir: str = "./data/exports"
    db_path: str = "./data/cratemind.sqlite"
    backup_dir: str = "./data/backups"
    backup_keep: int = 3
    ffprobe_path: str = ""
    fpcalc_path: str = ""
    ffmpeg_path: str = ""
    llm1_base_url: str = ""
    llm1_api_key: str = Field("", repr=False)
    llm1_model: str = ""
    llm1_model_effort: str = "high"
    artist_intelligence_batch_size: int = 25
    bpm_disagreement_percent: float = 3.0
    essentia_enabled: bool = False
    reccobeats_enabled: bool = True
    reccobeats_api_url: str = "https://api.reccobeats.com/v1/analysis/audio-features"
    reccobeats_timeout_seconds: float = 60.0
    reccobeats_clip_start_seconds: float = 60.0
    getsongbpm_enabled: bool = True
    getsongbpm_bulk_enabled: bool = False
    getsongbpm_api_url: str = "https://api.getsong.co"
    getsongbpm_api_key: str = ""
    getsongbpm_timeout_seconds: float = 30.0
    cyanite_enabled: bool = False
    cyanite_api_url: str = "https://api.cyanite.ai/graphql"
    cyanite_access_token: str = ""
    cyanite_timeout_seconds: float = 60.0
    cyanite_analysis_credit_limit: int = 5
    cors_origins: str = "http://localhost:5173"
    allowed_hosts: str = ""
    djay_library: str = ""
    djay_metadata: str = ""
    # Traktor's collection.nml; empty = the newest "Traktor <version>" folder under ~/Documents/Native Instruments.
    traktor_collection: str = ""
    # The album tag (exact text) of the files a SoundCloud Likes download wrote. In identity matching a local
    # file with that album gets a small provenance bonus against a SoundCloud record; empty = no bonus.
    # Desktop reads no .env: there it is the "likes_album" key of desktop-config.json
    # (desktop_runtime.config.configure_environment).
    likes_album: str = ""
    # The SoundCloud account id the offline script reconciliation/preview.py labels that account's
    # collections with (or its --soundcloud-account-id); the app itself never reads it.
    soundcloud_account_id: str = ""

    # ----- derived helpers -----

    def _resolve(self, p: str) -> Path:
        path = Path(p).expanduser()
        if not path.is_absolute():
            path = (BACKEND_DIR / path).resolve()
        return path

    @property
    def db_file(self) -> Path:
        return self._resolve(self.db_path)

    @property
    def backup_path(self) -> Path:
        return self._resolve(self.backup_dir)

    @property
    def output_path(self) -> Path:
        return self._resolve(self.output_dir)

    @property
    def roots(self) -> list[Path]:
        if self.dataset_root or self.path_mappings_file:
            from .services.library_paths import connected_library_roots, load_path_mappings, resolve_source_path
            if self.scan_roots:
                mappings = load_path_mappings(self)
                selected = []
                for logical in self.scan_roots:
                    try:
                        path = resolve_source_path(logical, mappings)
                        if path.is_dir() and path not in selected:
                            selected.append(path)
                    except OSError:
                        continue
                return selected
            return connected_library_roots(self)
        out: list[Path] = []
        for chunk in self.library_roots.split(","):
            chunk = chunk.strip()
            if chunk:
                out.append(Path(chunk).expanduser())
        return out

    @property
    def away_roots(self) -> list[str]:
        """Music folders that are set and switched on but not reachable now (drive not connected, no folder
        given on this device), as the device names them: the ones `roots` leaves out, so a scan can say which.
        Empty without folder mappings, where `roots` keeps every folder and the scanner reports it itself."""
        if not (self.dataset_root or self.path_mappings_file):
            return []
        from .services.library_paths import PathResolutionError, _connected, load_path_mappings, resolve_source_path
        mappings = load_path_mappings(self)
        if self.scan_roots:
            away = []
            for logical in self.scan_roots:
                try:
                    if not resolve_source_path(logical, mappings).is_dir():
                        away.append(logical)
                except PathResolutionError as error:
                    if error.state != "disabled":
                        away.append(logical)
                except OSError:
                    away.append(logical)
            return away
        away = []
        for mapping in mappings:
            try:
                _connected(mapping)
            except PathResolutionError as error:
                if error.state != "disabled":
                    away.append(mapping.local_prefix or mapping.logical_prefix)
        return away

    @property
    def cors_list(self) -> list[str]:
        return [c.strip() for c in self.cors_origins.split(",") if c.strip()]

    @property
    def allowed_hostnames(self) -> set[str]:
        """Exact hostnames the web backend answers to and accepts writes from (see `web_guard.py`)."""
        names = {"localhost", "127.0.0.1", "::1"}
        names.update(h.strip().strip("[]").lower() for h in self.allowed_hosts.split(",") if h.strip())
        names.update(urlsplit(origin).hostname or "" for origin in self.cors_list)
        return names - {""}

    @property
    def ffprobe(self) -> str | None:
        return self.ffprobe_path or shutil.which("ffprobe")

    @property
    def fpcalc(self) -> str | None:
        return self.fpcalc_path or shutil.which("fpcalc")

    @property
    def ffmpeg(self) -> str | None:
        return self.ffmpeg_path or shutil.which("ffmpeg")

    def ensure_dirs(self) -> None:
        self.db_file.parent.mkdir(parents=True, exist_ok=True)
        self.backup_path.mkdir(parents=True, exist_ok=True)
        self.output_path.mkdir(parents=True, exist_ok=True)


# Settings «Αντίγραφα ασφαλείας που κρατιούνται», a per-device preference.
BACKUP_KEEP_PREFERENCE = "cratemind-backup-keep"


def _apply_desktop_backup_keep(settings: "Settings") -> None:
    """Exactly "1" to "7" keeps that many launch backups; anything else (missing,
    unreadable, another value) keeps the default, so a bad file never prunes more."""
    from .desktop_runtime.preferences import read_preferences
    try:
        value = read_preferences(Path(settings.dataset_root).expanduser()).get(BACKUP_KEEP_PREFERENCE)
    except (OSError, ValueError):
        return
    if value in {"1", "2", "3", "4", "5", "6", "7"}:
        settings.backup_keep = int(value)


@lru_cache
def get_settings() -> Settings:
    from .runtime_profile import RuntimeProfile, get_runtime_profile
    from .services.active_dataset import resolve_active_dataset, reject_retired_source

    desktop = get_runtime_profile() is RuntimeProfile.DESKTOP_CORE
    settings = Settings(_env_file=None) if desktop else Settings()
    if desktop and settings.dataset_root:
        _apply_desktop_backup_keep(settings)
    if settings.dataset_root:
        explicit = {key: os.environ[key] for key in (
            "CRATEMIND_DB_PATH", "CRATEMIND_IDENTITY_DB_PATH") if os.environ.get(key)}
        active = resolve_active_dataset(settings.dataset_root, explicit)
        settings.db_path = str(active.catalog_path)
        settings.backup_dir = str(active.dataset_root / "backups")
        settings.output_dir = str(active.exports_path)
    else:
        reject_retired_source(settings.db_file)
    return settings


def likes_album() -> str:
    """The `likes_album` setting, looked up per call (identity matching's provenance bonus; empty = off)."""
    return get_settings().likes_album
