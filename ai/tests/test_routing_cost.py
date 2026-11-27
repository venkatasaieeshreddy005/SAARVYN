"""AI-09 cost routing: the optimiser's order is never worse than nearest first, costs are directional, and the result
reports distance, minutes, money and the saving against the baseline."""
from __future__ import annotations

import random

from sie.contracts import SnapshotAgent, SnapshotParcel
from sie.datagen.generator import HYD_PINS
from sie.optim.dispatch import DEFAULT_COSTS, Stop, build_stops, cost_matrix, leg_matrices, route_agent

DEPOT = (17.471, 78.444)


def _stops(n: int, seed: int) -> list[Stop]:
    rng = random.Random(seed)
    ps = []
    for i in range(n):
        pin = rng.choice(HYD_PINS)
        ps.append(SnapshotParcel.model_validate({
            "id": f"P{seed}-{i}", "pin": pin[0], "lat": pin[2] + rng.uniform(-0.01, 0.01), "lng": pin[3] + rng.uniform(-0.01, 0.01),
            "class": "S", "units": 1, "promisedBy": "2026-11-14", "status": "ASSIGNED",
            "window": rng.choice(["W1", "W2", "W3", "W4"]), "prefWindows": [], "codAmount": 0, "customerId": f"C{seed}{i}"}))
    return build_stops(ps)


AGENT = SnapshotAgent(id="A1", shift=("08:30", "21:00"), vehicle="BIKE", capacityUnits=400, maxStops=80)


def test_cost_matrix_uses_vehicle_rates() -> None:
    mins = [[0.0, 10.0], [12.0, 0.0]]
    kms = [[0.0, 2.0], [2.0, 0.0]]
    bike = cost_matrix(mins, kms, "BIKE", DEFAULT_COSTS)
    van = cost_matrix(mins, kms, "VAN", DEFAULT_COSTS)
    assert bike[0][1] == 2 * 300 + 10 * 200
    assert van[0][1] == 2 * 800 + 10 * 200
    # Directional: the same pair can cost differently each way.
    assert bike[0][1] != bike[1][0]


def test_matrix_is_square_and_starts_at_depot() -> None:
    run = _stops(6, 1)
    mins, kms, _ = leg_matrices(run, DEPOT, "BIKE", "2026-11-14")
    assert len(mins) == len(kms) == 7 and all(len(r) == 7 for r in mins)
    assert all(mins[i][i] == 0 for i in range(7))


def test_optimiser_is_never_worse_than_nearest_first() -> None:
    savings = []
    for seed in range(12):
        run = _stops(8 + seed, seed)
        routes = route_agent(AGENT, run, DEPOT, "2026-11-14", True, 1.0)
        for r in routes:
            # Windows first (fewer late minutes), then money.
            assert (r["lateMin"], r["costPaise"]) <= (r["baselineLateMin"], r["baselineCostPaise"])
            assert r["distanceKm"] > 0 and r["durationMin"] > 0
            savings.append(r["savingPct"])
            # Every stop is in the route exactly once.
        assert sum(len(r["stops"]) for r in routes) == len(run)
    assert sum(savings) / len(savings) >= 0
