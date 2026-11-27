"""Every SIE endpoint returns a valid envelope, with no model files (fallback) and with the optimisers."""
import time

import pytest

from tests import payloads as P


def ok(resp):
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert set(body) == {"decision", "modelVersions", "fallbackUsed", "explanation", "latencyMs"}
    assert isinstance(body["explanation"], str) and body["explanation"]
    return body


def test_auth_required(client):
    from fastapi.testclient import TestClient

    from sie.api.app import app

    assert TestClient(app).get("/sie/v1/health").status_code == 401


def test_health(client, empty_store):
    body = client.get("/sie/v1/health").json()
    assert body["routing"] == "fallback"
    assert len(body["capabilities"]) == 25
    assert body["capabilities"]["AI-01"]["mode"] == "FALLBACK_ONLY"
    body = client.get("/sie/v1/health", headers={"X-SIE-Disabled": "AI-07"}).json()
    assert body["capabilities"]["AI-07"]["mode"] == "DISABLED"


def test_slot_plan_respects_reservations_and_multiplier(client, empty_store):
    req = P.slot_plan(60, 4)
    body = ok(client.post("/sie/v1/slots/plan", json=req))
    cap = {(c["window"], c["pin"]): c["units"] for c in body["decision"]["capacity"]}
    assert cap[("W3", "500084")] >= 6
    assert body["modelVersions"]["AI-07"] == "cpsat-v1"
    assert body["fallbackUsed"] is True  # AI-01/05 fall back without model files
    assert "agent hours" in body["explanation"]


def test_slot_plan_fallback_when_disabled(client, empty_store):
    body = ok(client.post("/sie/v1/slots/plan", json=P.slot_plan(30, 3), headers={"X-SIE-Disabled": "AI-07"}))
    assert body["modelVersions"]["AI-07"] == "fallback"


def test_slot_plan_performance(client, empty_store):
    t = time.time()
    ok(client.post("/sie/v1/slots/plan", json=P.slot_plan(300, 6)))
    assert time.time() - t < 20


def test_dispatch_and_recompute_and_rebalance(client, empty_store):
    body = ok(client.post("/sie/v1/dispatch/plan", json=P.dispatch(60, 4)))
    d = body["decision"]
    assert len(d["assignments"]) + len(d["unassigned"]) == 60
    assert d["routes"] and all(r["stops"] for r in d["routes"])
    fixed = [{"parcelId": a["parcelId"], "agentId": a["agentId"]} for a in d["assignments"]]
    req = P.dispatch(60, 4)
    req["fixed"] = fixed
    body = ok(client.post("/sie/v1/routes/recompute", json=req))
    assert {a["agentId"] for a in body["decision"]["assignments"]} <= {f["agentId"] for f in fixed}
    body = ok(client.post("/sie/v1/dispatch/rebalance", json=req))
    assert "moves" in body["decision"]


def test_dispatch_fallback(client, empty_store):
    body = ok(client.post("/sie/v1/dispatch/plan", json=P.dispatch(30, 3), headers={"X-SIE-Disabled": "AI-08,AI-09"}))
    assert body["modelVersions"]["AI-08"] == "fallback" and body["decision"]["assignments"]


@pytest.mark.slow
def test_dispatch_performance(client, empty_store):
    t = time.time()
    req = P.dispatch(200, 6)
    req["timeLimitSec"] = 30
    ok(client.post("/sie/v1/dispatch/plan", json=req))
    assert time.time() - t < 40


def test_simple_endpoints(client, empty_store):
    hist = [{"date": f"2026-11-{d:02d}", "pin": "500084", "parcels": 10} for d in range(1, 13)]
    ok(client.post("/sie/v1/forecast/demand", json={"branchCode": "HYD-001", "history": hist, "dates": ["2026-11-14"]}))
    ok(client.post("/sie/v1/predict/service-time", json={"stops": [{"cls": "S"}]}))
    ok(client.post("/sie/v1/predict/travel-time", json={"legs": [{"from": {"lat": 17.44, "lng": 78.35}, "to": {"lat": 17.46, "lng": 78.36}, "hour": 9}]}))
    ok(client.post("/sie/v1/predict/failure-risk", json={"items": [{"id": "a", "window": "W1"}]}))
    ok(client.post("/sie/v1/predict/no-show", json={"agents": [{"id": "a"}], "date": "2026-11-14"}))
    ok(client.post("/sie/v1/predict/returns", json={"history": [{"date": "2026-11-10", "pin": "500084", "parcels": 20, "returns": 1}], "start": "2026-11-14"}))
    ok(client.post("/sie/v1/workforce", json={"date": "2026-11-14", "agents": [{"id": "a"}, {"id": "b"}], "expectedStops": 120}))
    slots = [{"window": w, "pin": "500084", "capacityUnits": 10, "reservedUnits": 9 if w == "W4" else 0} for w in ["W1", "W2", "W3", "W4"]]
    body = ok(client.post("/sie/v1/slots/auto-assign", json={"date": "2026-11-14", "slots": slots,
                                                               "parcels": [{"id": "p1", "pin": "500084", "units": 2, "prefWindows": ["W4", "W3"]}]}))
    assert body["decision"]["assignments"][0]["window"] == "W3"  # W4 has only 1 unit left
    ok(client.post("/sie/v1/consolidate", json={"parcels": [{"id": "a", "customerId": "c", "date": "2026-11-14", "optIn": True, "lat": 1, "lng": 1},
                                                            {"id": "b", "customerId": "c", "date": "2026-11-14", "optIn": True, "lat": 1, "lng": 1}]}))
    ok(client.post("/sie/v1/warehouse/load", json={"capacityUnits": 100, "inboundByHour": {"19": 95}, "startUnits": 10}))
    ok(client.post("/sie/v1/risk/check", json={"date": "2026-11-14", "nowMin": 700, "stops": [
        {"id": "s1", "agentId": "A1", "window": "W1", "etaMin": 760, "lat": 17.44, "lng": 78.35, "units": 1}],
        "agents": [{"id": "A2", "position": {"lat": 17.441, "lng": 78.351}, "slackMin": 60, "unitsFree": 10}],
        "branches": [{"code": "HYD-001", "requiredAgents": 6, "rosteredAgents": 4, "expectedAbsent": 0.5, "planUtilisation": 0.97}]}))
    ok(client.post("/sie/v1/shifts/suggest", json={"agents": [{"id": "a"}, {"id": "b"}, {"id": "c"}], "weekStart": "2026-11-16",
                                                   "demand": {"2026-11-16": {"W1": 14, "W2": 14, "W3": 20, "W4": 21}}, "leave": {"a": ["2026-11-17"]}}))
    ok(client.post("/sie/v1/anomalies", json={"agentDays": [{"agentId": "a", "manual_entries": 4, "success_rate": 0.9, "gps_far_m": 50, "min_per_stop": 12, "cod_variance": 0}]}))
    ok(client.post("/sie/v1/branch/health", json={"branches": [{"code": "HYD-001", "metrics": {"onTimeRate": 0.94, "firstAttemptSuccess": 0.92, "failedRate": 0.06, "utilisation": 0.8, "costPerDelivery": 4000}}]}))
    ok(client.post("/sie/v1/cost/insights", json={"agents": [{"id": "a", "name": "A", "utilisation": 0.5}], "repeatAttempts": 30}))
    ok(client.post("/sie/v1/whatif", json={"depot": [17.47, 78.44], "pins": [{"pin": "500084", "lat": 17.46, "lng": 78.35, "share": 1}],
                                           "demand": 60, "agents": P.agents(3), "runs": 5}))
    ok(client.post("/sie/v1/exceptions/recommend", json={"items": [{"id": "x", "type": "WRONG_ADDRESS"}]}))
    ok(client.post("/sie/v1/returns/recommend", json={"prefWindows": ["W4"], "parcelsWaitingForPartner": 25}))
    ok(client.post("/sie/v1/partners/monitor", json={"partners": [{"code": "FKP", "current": {"successRate": 0.4, "p95Ms": 900, "consecutiveFailures": 6, "manifestErrorRate": 0.01},
                                                                   "baseline": [{"successRate": 0.99, "p95Ms": 300, "manifestErrorRate": 0.01}] * 7}]}))
    ok(client.post("/sie/v1/reports/daily", json={"branchCode": "HYD-001", "date": "2026-11-14", "kpis": {"delivered": 100, "planned": 110}}))
    body = ok(client.post("/sie/v1/support/classify", json={"text": "My OTP did not arrive", "customerName": "Priya"}))
    assert body["decision"]["category"] == "OTP"


def test_models_and_train_endpoints(client, tmp_path, gen):
    from sie.datagen import write
    from sie.registry import ModelStore, set_store

    set_store(ModelStore(tmp_path / "m"))
    write(gen, tmp_path / "data")
    r = client.post("/sie/v1/train", json={"capability": "AI-02", "dataUri": str(tmp_path / "data"), "fast": True}).json()
    assert r["results"][0]["promoted"]
    assert client.get("/sie/v1/models").json()["champions"]["AI-02"]
    assert client.post("/sie/v1/models/reload", json={}).json()["reloaded"]
    assert client.post("/sie/v1/models/rollback", json={"capability": "AI-02"}).status_code == 409
    assert client.post("/sie/v1/train", json={"capability": "AI-09", "dataUri": str(tmp_path / "data")}).status_code == 400
