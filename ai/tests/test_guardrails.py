"""Acceptance 08 §11.4: no AI path can change an ACTIVE reservation; property tests with random SIE outputs."""
from hypothesis import given, settings
from hypothesis import strategies as st

from sie.orchestrator.guardrails import validate_dispatch, validate_slot_plan

WIN = st.sampled_from(["W1", "W2", "W3", "W4"])


@settings(max_examples=200, deadline=None)
@given(st.lists(st.tuples(WIN, st.integers(0, 60)), min_size=1, max_size=20), st.integers(0, 30), st.integers(1, 30))
def test_slot_plan_guardrail(cells, reserved_units, fb_units):
    capacity = [{"window": w, "pin": "500084", "units": u} for w, u in cells]
    reserved = {(w, "500084"): reserved_units for w, _ in cells}
    fallback = {(w, "500084"): fb_units for w, _ in cells}
    errors = validate_slot_plan(capacity, reserved, fallback, 1.5)
    for c in capacity:
        bad = c["units"] < reserved_units or c["units"] > fb_units * 1.5
        if bad:
            assert errors
    if not errors:
        assert all(reserved_units <= c["units"] <= fb_units * 1.5 for c in capacity)


@settings(max_examples=200, deadline=None)
@given(st.lists(st.tuples(st.integers(0, 9), st.sampled_from(["A1", "A2", "B1"]), WIN), min_size=1, max_size=10))
def test_dispatch_guardrail_never_moves_reservations(assign):
    parcels = {f"P{i}": {"branch": "HYD", "units": 1, "status": "OUT_FOR_DELIVERY" if i == 0 else "SCHEDULED", "agentId": "A1" if i == 0 else None}
               for i in range(10)}
    agents = {"A1": {"branch": "HYD", "capacityUnits": 40, "maxStops": 32, "shiftEnd": "18:00"},
              "A2": {"branch": "HYD", "capacityUnits": 40, "maxStops": 32, "shiftEnd": "21:00"},
              "B1": {"branch": "BLR", "capacityUnits": 40, "maxStops": 32, "shiftEnd": "21:00"}}
    reservations = {f"P{i}": "W2" for i in range(10)}
    decision = {"assignments": [{"parcelId": f"P{i}", "agentId": a, "window": w} for i, a, w in assign], "routes": []}
    errors = validate_dispatch(decision, agents, parcels, reservations, "HYD")
    for i, a, w in assign:
        if w != "W2" or a == "B1" or (i == 0 and a != "A1"):
            assert errors
