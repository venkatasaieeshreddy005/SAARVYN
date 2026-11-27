from __future__ import annotations

import os
from datetime import date
from pathlib import Path

import pytest

os.environ.setdefault("SIE_KEY", "test-key")
os.environ["OSRM_URL"] = "http://127.0.0.1:9"  # unreachable: forces the haversine fallback
os.environ.setdefault("REDIS_URL", "")

ANCHOR = date(2026, 11, 13)


@pytest.fixture(scope="session")
def gen():
    from sie.datagen import generate

    return generate(seed=7, days=45, anchor=ANCHOR)


@pytest.fixture(scope="session")
def frames(gen):
    from sie.datagen import training_frames

    return training_frames(gen)


@pytest.fixture()
def empty_store(tmp_path: Path):
    from sie.registry import ModelStore, set_store

    s = ModelStore(tmp_path / "models")
    set_store(s)
    yield s


@pytest.fixture(scope="session")
def trained_store(tmp_path_factory, frames):
    from sie.models.ml import train_all
    from sie.registry import ModelStore

    s = ModelStore(tmp_path_factory.mktemp("trained"))
    train_all(frames, s, fast=True)
    return s


@pytest.fixture()
def client():
    from fastapi.testclient import TestClient

    from sie.api.app import app

    return TestClient(app, headers={"X-SIE-Key": "test-key"})
