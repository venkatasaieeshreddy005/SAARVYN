"""Route optimiser benchmark: OR-Tools cost routing against nearest first, on random Hyderabad days.

Run: uv run python scripts/route_benchmark.py
Prints the average and median money saving, distance saving and late minutes for both methods.
"""
from __future__ import annotations

import random
import statistics

from sie.contracts import SnapshotAgent, SnapshotParcel
from sie.datagen.generator import HYD_PINS
from sie.optim.dispatch import build_stops, route_agent

DEPOT = (17.471, 78.444)
AGENT = SnapshotAgent(id="A1", shift=("08:30", "21:00"), vehicle="BIKE", capacityUnits=400, maxStops=80)


def day(n: int, seed: int) -> list:
    rng = random.Random(seed)
    zone = rng.sample(HYD_PINS, 4)
    ps = []
    for i in range(n):
        pin = rng.choice(zone)
        ps.append(SnapshotParcel.model_validate({
            "id": f"P{seed}-{i}", "pin": pin[0], "lat": pin[2] + rng.uniform(-0.012, 0.012), "lng": pin[3] + rng.uniform(-0.012, 0.012),
            "class": "S", "units": 1, "promisedBy": "2026-11-14", "status": "ASSIGNED",
            "window": rng.choices(["W1", "W2", "W3", "W4"], weights=[18, 16, 24, 30])[0], "prefWindows": [], "codAmount": 0,
            "customerId": f"C{seed}{i}"}))
    return build_stops(ps)


def main() -> None:
    money, dist, late_opt, late_base = [], [], [], []
    for seed in range(40):
        for r in route_agent(AGENT, day(10 + seed % 21, seed), DEPOT, "2026-11-14", True, 3.0):
            money.append(r["savingPct"])
            dist.append(0 if not r["baselineDistanceKm"] else (r["baselineDistanceKm"] - r["distanceKm"]) / r["baselineDistanceKm"] * 100)
            late_opt.append(r["lateMin"])
            late_base.append(r["baselineLateMin"])
    print(f"routes: {len(money)}")
    print(f"money saving vs nearest first: mean {statistics.mean(money):.1f}%, median {statistics.median(money):.1f}%")
    print(f"distance saving: mean {statistics.mean(dist):.1f}%")
    print(f"late minutes per route: optimiser {statistics.mean(late_opt):.1f}, nearest first {statistics.mean(late_base):.1f}")


if __name__ == "__main__":
    main()
