"""Model store: local `models/` folder with optional Hugging Face Hub sync (D-46).

Layout: {capability}/{version}/model.joblib + meta.json + model_card.md, and {capability}/CHAMPION (version name).
"""
from __future__ import annotations

import hashlib
import json
import logging
import shutil
import threading
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import joblib

from sie.config import get_settings

log = logging.getLogger("sie.registry")
FEATURE_PIPELINE_VERSION = "fp-1"


class ModelStore:
    def __init__(self, root: Path | None = None) -> None:
        self.root = Path(root or get_settings().models_dir)
        self.root.mkdir(parents=True, exist_ok=True)
        self._loaded: dict[str, tuple[str, Any, dict[str, Any]]] = {}
        self._lock = threading.Lock()

    # ----- versions -----
    def next_version(self, capability: str, algo: str) -> str:
        day = datetime.now(UTC).strftime("%Y%m%d")
        cap = self.root / capability
        n = 1
        while (cap / f"{algo}-{day}-{n}").exists():
            n += 1
        return f"{algo}-{day}-{n}"

    def save(self, capability: str, version: str, model: Any, meta: dict[str, Any], card: str = "") -> Path:
        d = self.root / capability / version
        d.mkdir(parents=True, exist_ok=True)
        joblib.dump(model, d / "model.joblib")
        sha = hashlib.sha256((d / "model.joblib").read_bytes()).hexdigest()
        meta = {**meta, "capability": capability, "version": version, "sha256": sha, "featurePipeline": FEATURE_PIPELINE_VERSION}
        (d / "meta.json").write_text(json.dumps(meta, indent=2, default=str))
        (d / "model_card.md").write_text(card or default_card(meta))
        return d

    def versions(self, capability: str) -> list[dict[str, Any]]:
        cap = self.root / capability
        if not cap.exists():
            return []
        out = []
        champion = self.champion_version(capability)
        for d in sorted(p for p in cap.iterdir() if p.is_dir()):
            try:
                meta = json.loads((d / "meta.json").read_text())
            except Exception:
                continue
            meta["status"] = "CHAMPION" if d.name == champion else meta.get("status", "RETIRED")
            out.append(meta)
        return out

    def champion_version(self, capability: str) -> str | None:
        f = self.root / capability / "CHAMPION"
        return f.read_text().strip() if f.exists() else None

    def set_champion(self, capability: str, version: str) -> None:
        if not (self.root / capability / version / "model.joblib").exists():
            raise FileNotFoundError(f"{capability} {version} not found")
        (self.root / capability / "CHAMPION").write_text(version)
        with self._lock:
            self._loaded.pop(capability, None)
        self.push_to_hub(capability, version)

    def mark(self, capability: str, version: str, status: str) -> None:
        p = self.root / capability / version / "meta.json"
        if p.exists():
            meta = json.loads(p.read_text())
            meta["status"] = status
            p.write_text(json.dumps(meta, indent=2, default=str))

    def rollback(self, capability: str) -> str:
        versions = [v["version"] for v in self.versions(capability) if v.get("status") != "FAILED"]
        current = self.champion_version(capability)
        if not current or current not in versions or versions.index(current) == 0:
            previous = [v for v in versions if v != current]
            if not previous:
                raise ValueError("No previous version to roll back to")
            target = previous[-1]
        else:
            target = versions[versions.index(current) - 1]
        if current:
            self.mark(capability, current, "RETIRED")
        self.mark(capability, target, "CHAMPION")
        self.set_champion(capability, target)
        return target

    # ----- loading -----
    def load(self, capability: str) -> tuple[str, Any, dict[str, Any]] | None:
        with self._lock:
            if capability in self._loaded:
                return self._loaded[capability]
        version = self.champion_version(capability)
        if not version:
            return None
        d = self.root / capability / version
        try:
            meta = json.loads((d / "meta.json").read_text())
            if meta.get("featurePipeline") != FEATURE_PIPELINE_VERSION:
                log.warning("skipping %s %s: feature pipeline mismatch", capability, version)
                return None
            model = joblib.load(d / "model.joblib")
        except Exception as e:  # pragma: no cover - corrupt files
            log.warning("could not load %s %s: %s", capability, version, e)
            return None
        with self._lock:
            self._loaded[capability] = (version, model, meta)
        return self._loaded[capability]

    def reload(self) -> None:
        with self._lock:
            self._loaded.clear()

    def wipe(self) -> None:
        shutil.rmtree(self.root, ignore_errors=True)
        self.root.mkdir(parents=True, exist_ok=True)
        self.reload()

    # ----- Hugging Face Hub -----
    def pull_from_hub(self) -> bool:
        s = get_settings()
        if not (s.hf_token and s.hf_repo):
            return False
        try:
            from huggingface_hub import snapshot_download

            snapshot_download(repo_id=s.hf_repo, token=s.hf_token, local_dir=str(self.root), repo_type="model")
            self.reload()
            return True
        except Exception as e:
            log.warning("hub pull failed, using local models: %s", e)
            return False

    def push_to_hub(self, capability: str, version: str) -> bool:
        s = get_settings()
        if not (s.hf_token and s.hf_repo):
            return False
        try:
            from huggingface_hub import HfApi

            api = HfApi(token=s.hf_token)
            api.create_repo(s.hf_repo, private=True, exist_ok=True, repo_type="model")
            api.upload_folder(folder_path=str(self.root / capability / version), path_in_repo=f"{capability}/{version}", repo_id=s.hf_repo)
            api.upload_file(path_or_fileobj=str(self.root / capability / "CHAMPION"), path_in_repo=f"{capability}/CHAMPION", repo_id=s.hf_repo)
            return True
        except Exception as e:
            log.warning("hub push failed: %s", e)
            return False


def default_card(meta: dict[str, Any]) -> str:
    metrics = "\n".join(f"| {k} | {v} |" for k, v in (meta.get("metrics") or {}).items())
    return f"""# Model card: {meta.get('capability')} {meta.get('version')}

**Algorithm:** {meta.get('algorithm')}
**Trained at:** {meta.get('trainedAt')}
**Data window:** {meta.get('dataWindow')}
**Features:** {', '.join(meta.get('features', []))}

| Metric | Value |
|---|---|
{metrics}

**Intended use:** operational decisions inside SAARVYN (planning, dispatch, risk). Always paired with a rule based fallback.
**Limits:** trained on simulated operational data produced by `sie.datagen`. Not validated on real deliveries.
"""


_store: ModelStore | None = None


def store() -> ModelStore:
    global _store
    if _store is None:
        _store = ModelStore()
    return _store


def set_store(s: ModelStore) -> None:
    global _store
    _store = s
