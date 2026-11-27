import json
from datetime import date

import pytest

from sie.models import ml, predict
from sie.registry import ModelStore, set_store


def test_train_all_and_metrics(trained_store):
    for cap in ml.SPECS:
        v = trained_store.champion_version(cap)
        assert v, cap
        meta = next(m for m in trained_store.versions(cap) if m["version"] == v)
        assert meta["metrics"] and meta["comparison"]
        assert (trained_store.root / cap / v / "model_card.md").exists()


def test_demand_beats_naive(trained_store):
    meta = next(m for m in trained_store.versions("AI-01") if m["status"] == "CHAMPION")
    naive = next(c for c in meta["comparison"] if c["candidate"] == "seasonal_naive")
    assert meta["metrics"]["branch_mape"] < naive["branch_mape"]


def test_champion_not_replaced_by_worse():
    spec = ml.SPECS["AI-04"]
    assert ml.should_promote(spec, {"auc": 0.70, "brier": 0.06}, {"auc": 0.80, "brier": 0.06})[0] is False
    assert ml.should_promote(spec, {"auc": 0.83, "brier": 0.06}, {"auc": 0.80, "brier": 0.06})[0] is True
    assert ml.should_promote(spec, {"auc": 0.83, "brier": 0.09}, {"auc": 0.80, "brier": 0.06})[0] is False
    assert ml.should_promote(spec, {"auc": 0.81, "brier": 0.06}, {"auc": 0.80, "brier": 0.06})[0] is False
    assert ml.should_promote(ml.SPECS["AI-02"], {"mae": 1.0}, {"mae": 1.2})[0] is True
    assert ml.should_promote(ml.SPECS["AI-02"], {"mae": 1.0}, None) == (True, "no champion yet")


def test_retrain_keeps_champion_when_not_better(tmp_path, frames):
    s = ModelStore(tmp_path)
    r1 = ml.train_capability("AI-02", frames, s, fast=True)
    r2 = ml.train_capability("AI-02", frames, s, fast=True)
    assert r1.promoted and not r2.promoted
    assert s.champion_version("AI-02") == r1.version
    statuses = {m["version"]: m["status"] for m in s.versions("AI-02")}
    assert statuses[r2.version] == "RETIRED"


def test_rollback(tmp_path, frames):
    s = ModelStore(tmp_path)
    r1 = ml.train_capability("AI-06", frames, s, fast=True)
    # Force a second champion then roll back to the first.
    r2 = ml.train_capability("AI-06", frames, s, fast=True)
    s.set_champion("AI-06", r2.version)
    assert s.rollback("AI-06") == r1.version
    assert s.champion_version("AI-06") == r1.version
    with pytest.raises(ValueError):
        ModelStore(tmp_path / "empty").rollback("AI-06")


def test_feature_mismatch_is_skipped(tmp_path, frames):
    s = ModelStore(tmp_path)
    r = ml.train_capability("AI-02", frames, s, fast=True)
    p = tmp_path / "AI-02" / r.version / "meta.json"
    meta = json.loads(p.read_text())
    meta["featurePipeline"] = "old"
    p.write_text(json.dumps(meta))
    s.reload()
    assert s.load("AI-02") is None


def test_predictions_with_models(trained_store):
    set_store(trained_store)
    risks, ver, fb = predict.failure_risk([{"id": "a", "window": "W1", "firstTimeCustomer": True, "codAmount": 100, "class": "S"}], date(2026, 11, 14))
    assert not fb and ver and 0 <= risks[0]["prob"] <= 1 and len(risks[0]["factors"]) == 3
    mins, ver, fb = predict.service_minutes([{"cls": "M", "units": 2, "cod": True}])
    assert not fb and 2 <= mins[0] <= 30
    ns, ver, fb = predict.no_show([{"id": "x"}], date(2026, 11, 16))
    assert not fb and 0 <= ns[0]["prob"] <= 1
    mult, ver, fb = predict.travel_multiplier([{"osrm_min": 10, "km": 5, "hour": 9}], date(2026, 11, 14))
    assert not fb and 0.8 <= mult[0] <= 3
    anomalies, ver, fb = predict.anomalies([{"agentId": "a", "success_rate": 0.5, "gps_far_m": 900, "manual_entries": 6, "min_per_stop": 30, "cod_variance": 4000}])
    assert anomalies and anomalies[0]["severity"] == "HIGH"


def test_fallbacks_without_models(empty_store):
    hist = [{"date": f"2026-11-{d:02d}", "pin": "500084", "parcels": 10 + d % 3} for d in range(1, 13)]
    fc, ver, fb = predict.forecast_demand("HYD-001", hist, ["500084", "500032"], ["2026-11-14"])
    assert fb and ver is None and fc["500084"]["2026-11-14"]["p50"] > 0 and fc["500032"]["2026-11-14"]["p50"] == 0
    assert predict.service_minutes([{"cls": "L", "cod": True}])[0] == [12.0]
    r, _, fb = predict.failure_risk([{"id": "a", "attempts": 2, "codAmount": 1, "window": "W1", "firstTimeCustomer": True}])
    assert fb and r[0]["prob"] > 0.15 and r[0]["factors"]
    ns, _, fb = predict.no_show([{"id": "a"}], date(2026, 11, 16))
    assert fb and ns[0]["prob"] in (0.04, 0.09, 0.12)
    rf, _, fb = predict.returns_forecast([{"date": "2026-11-10", "pin": "500084", "parcels": 20, "returns": 2}], ["500084"], date(2026, 11, 14))
    assert fb and len(rf["500084"]) == 7
    an, _, fb = predict.anomalies([{"agentId": "a", "manual_entries": 4}])
    assert fb and an[0]["rule"]
    w = predict.workforce(2400, 570, [0.04] * 5, 4)
    assert w["requiredAgents"] >= 5 and "agents" in w["recommendation"]
    t, fb = predict.travel_minutes((17.44, 78.35), (17.46, 78.36), 9)
    assert fb and t > 0
