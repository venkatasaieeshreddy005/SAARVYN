"""Contract tests: Python payloads validate against the JSON Schemas exported from packages/shared."""
import json
from pathlib import Path

import jsonschema
import pytest

from tests import payloads as P

CONTRACTS = Path(__file__).resolve().parents[3] / "packages" / "shared" / "contracts"


def schema(name):
    p = CONTRACTS / f"{name}.json"
    if not p.exists():
        pytest.skip("run pnpm contracts:export first")
    s = json.loads(p.read_text())
    return s["definitions"][name] if "definitions" in s else s


def validate(instance, name):
    jsonschema.Draft7Validator(schema(name)).validate(instance)


def test_slot_plan_request_contract():
    validate(P.slot_plan(10, 2), "slotPlanRequest")


def test_dispatch_request_contract():
    validate(P.dispatch(10, 2), "dispatchPlanRequest")


def test_responses_match_contract(client, empty_store):
    body = client.post("/sie/v1/slots/plan", json=P.slot_plan(20, 2)).json()
    validate(body, "sieEnvelope")
    validate(body["decision"], "slotPlanDecision")
    body = client.post("/sie/v1/dispatch/plan", json=P.dispatch(20, 2)).json()
    validate(body["decision"], "dispatchPlanDecision")
