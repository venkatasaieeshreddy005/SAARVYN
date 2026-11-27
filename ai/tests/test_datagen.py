from datetime import date

from sie.datagen import generate, sanity_checks, training_frames, write


def test_deterministic():
    a = generate(seed=11, days=10, anchor=date(2026, 11, 13))
    b = generate(seed=11, days=10, anchor=date(2026, 11, 13))
    assert [p["code"] for p in a.parcels] == [p["code"] for p in b.parcels]
    assert [c["email"] for c in a.customers] == [c["email"] for c in b.customers]


def test_sanity_and_shape(gen):
    assert sanity_checks(gen) == []
    statuses = {p["status"] for p in gen.parcels}
    assert {"DELIVERED", "SCHEDULED", "RECEIVED"} <= statuses
    assert len(gen.agents) == 10
    assert sum(1 for c in gen.customers if c["isDemoAccount"]) == 4
    assert all(c["email"].endswith("@saarvyn.test") for c in gen.customers)
    delivered = [p for p in gen.parcels if p["status"] == "DELIVERED"]
    on_time = sum(p["onTime"] for p in delivered) / len(delivered)
    assert 0.88 <= on_time <= 0.99
    f = training_frames(gen)
    assert 0.04 <= f["attempts"]["failed"].mean() <= 0.09
    assert set(f) == {"demand", "attempts", "travel", "attendance", "returns_daily", "agent_days"}


def test_write(tmp_path, gen):
    counts = write(gen, tmp_path)
    assert (tmp_path / "parcels.jsonl").exists() and (tmp_path / "training" / "demand.parquet").exists()
    assert counts["parcels"] == len(gen.parcels)


def test_cli(tmp_path):
    from sie.datagen.__main__ import main

    assert main(["--seed", "3", "--days", "8", "--anchor", "2026-11-13", "--out", str(tmp_path)]) == 0
