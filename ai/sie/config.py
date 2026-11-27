from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path


def _load_root_env() -> None:
    """Reads the repo root .env (when running natively) without overriding variables already set."""
    parents = Path(__file__).resolve().parents
    if len(parents) < 4:  # installed in a container: settings come from the environment
        return
    env = parents[3] / ".env"
    if not env.is_file():
        return
    for line in env.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


_load_root_env()


@dataclass(frozen=True)
class Settings:
    sie_key: str = field(default_factory=lambda: os.environ.get("SIE_KEY", "change-me"))
    osrm_url: str = field(default_factory=lambda: os.environ.get("OSRM_URL", "http://localhost:5000"))
    redis_url: str = field(default_factory=lambda: os.environ.get("REDIS_URL", ""))
    models_dir: Path = field(default_factory=lambda: Path(os.environ.get("MODELS_DIR", Path(__file__).resolve().parents[1] / "models")))
    hf_token: str = field(default_factory=lambda: os.environ.get("HF_TOKEN", ""))
    hf_repo: str = field(default_factory=lambda: os.environ.get("HF_MODEL_REPO", ""))
    osrm_timeout: float = 2.0


def get_settings() -> Settings:
    return Settings()
