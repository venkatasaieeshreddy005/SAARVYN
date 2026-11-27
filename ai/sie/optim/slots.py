"""AI-07 dynamic slot capacity (CP-SAT) with the rule based fallback (08 §4, §7)."""
from __future__ import annotations

import math
from collections import defaultdict
from typing import Any

from sie.contracts import SlotPlanRequest
from sie.timeutil import WINDOW_IDS, hm_to_min, window_bounds_min

DEFAULT_PREF = {"W1": 0.18, "W2": 0.16, "W3": 0.24, "W4": 0.30}
STOPS_PER_AGENT_WINDOW = 7
UNITS_FACTOR = 1.5  # average units per stop


def agent_window_minutes(req: SlotPlanRequest) -> dict[str, float]:
    """Expected agent minutes inside each window (shift overlap × (1 − no show probability))."""
    out = {w: 0.0 for w in WINDOW_IDS}
    for a in req.agents:
        s, e = hm_to_min(a.shift[0]), hm_to_min(a.shift[1])
        for w in WINDOW_IDS:
            ws, we = window_bounds_min(w)
            overlap = max(0, min(e, we) - max(s, ws))
            out[w] += overlap * (1 - a.noShowProb)
    return out


def agents_in_window(req: SlotPlanRequest) -> dict[str, float]:
    out = {w: 0.0 for w in WINDOW_IDS}
    for a in req.agents:
        s, e = hm_to_min(a.shift[0]), hm_to_min(a.shift[1])
        for w in WINDOW_IDS:
            ws, we = window_bounds_min(w)
            overlap = max(0, min(e, we) - max(s, ws))
            out[w] += (overlap / (we - ws)) * (1 - a.noShowProb) * (1.6 if a.vehicle == "VAN" else 1.0)
    return out


def pin_demand_units(req: SlotPlanRequest, forecast: dict[str, float] | None) -> dict[str, float]:
    """Known parcels (MANIFESTED weighted by arrival probability) or the AI-01 forecast, whichever is larger."""
    known: dict[str, float] = defaultdict(float)
    for p in req.parcels:
        w = p.arrivalProb if p.status == "MANIFESTED" and p.arrivalProb is not None else 1.0
        known[p.pin] += p.units * w
    pins = set(known) | {pp.pin for pp in req.pins} | set(forecast or {})
    out = {}
    for pin in pins:
        f = (forecast or {}).get(pin, 0.0) * UNITS_FACTOR
        out[pin] = max(known.get(pin, 0.0) * 1.1, f)
    return out


def pref_shares(req: SlotPlanRequest) -> dict[str, dict[str, float]]:
    per_pin: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
    for p in req.parcels:
        if p.prefWindows:
            for i, w in enumerate(p.prefWindows):
                per_pin[p.pin][w] += 1.0 / (i + 1)
    out: dict[str, dict[str, float]] = {}
    enabled = [w for w in WINDOW_IDS if w in req.settings.windows]
    for pin in {p.pin for p in req.parcels} | {pp.pin for pp in req.pins}:
        mix = {w: DEFAULT_PREF[w] + 2 * per_pin[pin].get(w, 0.0) / max(1.0, sum(per_pin[pin].values()) or 1.0) * 0.2 for w in enabled}
        tot = sum(mix.values()) or 1.0
        out[pin] = {w: v / tot for w, v in mix.items()}
    return out


def reserved_map(req: SlotPlanRequest) -> dict[tuple[str, str], int]:
    r: dict[tuple[str, str], int] = defaultdict(int)
    for x in req.reservations:
        r[(x.window, x.pin)] += x.units
    return r


def fallback_capacity(req: SlotPlanRequest, demand: dict[str, float]) -> dict[tuple[str, str], int]:
    """agents × 7 stops per window × units factor, split across PINs by parcel share, minus buffer. Never below reserved."""
    agents = agents_in_window(req)
    total = sum(demand.values()) or 1.0
    reserved = reserved_map(req)
    out: dict[tuple[str, str], int] = {}
    for w in WINDOW_IDS:
        if w not in req.settings.windows:
            continue
        window_cap = agents[w] * STOPS_PER_AGENT_WINDOW * UNITS_FACTOR * (1 - req.settings.bufferPct / 100)
        for pin, d in demand.items():
            share = d / total if total else 1 / max(1, len(demand))
            out[(w, pin)] = max(reserved.get((w, pin), 0), int(math.floor(window_cap * share + 0.5)))
    return out


def minutes_per_unit(req: SlotPlanRequest, service_avg: float, travel_avg: float) -> float:
    units: list[float] = [float(p.units) for p in req.parcels] or [1.5]
    avg_units = sum(units) / len(units)
    return (service_avg + travel_avg) / max(1.0, avg_units)


def solve_cpsat(req: SlotPlanRequest, demand: dict[str, float], fb: dict[tuple[str, str], int], mpu: float, time_limit: float = 20.0) -> dict[tuple[str, str], int]:
    from ortools.sat.python import cp_model

    m = cp_model.CpModel()
    avail = agent_window_minutes(req)
    shares = pref_shares(req)
    reserved = reserved_map(req)
    mult = req.settings.capacityMultiplierMax
    buffer = 1 - req.settings.bufferPct / 100
    windows = [w for w in WINDOW_IDS if w in req.settings.windows]
    c: dict[tuple[str, str], Any] = {}
    y: dict[tuple[str, str], Any] = {}
    for w in windows:
        for pin in demand:
            lo = reserved.get((w, pin), 0)
            hi = max(lo, int(math.floor(mult * max(fb.get((w, pin), 0), 1))))
            c[(w, pin)] = m.new_int_var(lo, hi, f"c_{w}_{pin}")
            want = int(math.ceil(demand[pin] * shares.get(pin, DEFAULT_PREF).get(w, 0.0) * 1.15))
            y[(w, pin)] = m.new_int_var(0, max(0, want), f"y_{w}_{pin}")
            m.add(y[(w, pin)] <= c[(w, pin)])
        # Σ stop minutes in window ≤ available agent minutes × (1 − buffer); scaled to integers.
        cap_minutes = int(avail[w] * buffer)
        reserved_w = sum(reserved.get((w, p), 0) for p in demand)
        limit = max(cap_minutes, int(math.ceil(reserved_w * mpu)))
        m.add(sum(c[(w, p)] for p in demand) * int(round(mpu * 10)) <= limit * 10)
    z = {}
    for pin in demand:
        z[pin] = m.new_int_var(0, int(math.ceil(demand[pin] * 1.2)) + 1, f"z_{pin}")
        m.add(z[pin] <= sum(c[(w, pin)] for w in windows))
    # Expected failure cost: W1 has higher failure rates for first time customers.
    fail_cost = {"W1": 3, "W2": 1, "W3": 0, "W4": 1}
    m.maximize(100 * sum(y.values()) + 60 * sum(z.values()) + sum(c.values()) * 2 - sum(fail_cost[w] * c[(w, p)] for (w, p) in c))
    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = time_limit
    solver.parameters.num_workers = 4
    solver.parameters.random_seed = 2026
    status = solver.solve(m)
    if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        raise RuntimeError("CP-SAT found no feasible slot plan")
    return {k: int(solver.value(v)) for k, v in c.items()}


def plan_summary(req: SlotPlanRequest, cap: dict[tuple[str, str], int], demand: dict[str, float], mpu: float) -> dict[str, Any]:
    avail = agent_window_minutes(req)
    buffer = 1 - req.settings.bufferPct / 100
    shares = pref_shares(req)
    warnings: list[dict[str, Any]] = []
    needed_total = 0.0
    for w in WINDOW_IDS:
        if w not in req.settings.windows:
            continue
        needed = sum(demand[p] * shares.get(p, DEFAULT_PREF).get(w, 0) for p in demand) * mpu
        needed_total += needed
        load = needed / max(1.0, avail[w] * buffer)
        if load > 0.9:
            warnings.append({"code": "WINDOW_TIGHT", "window": w, "load": round(load, 2),
                             "message": f"{w} needs {needed / 60:.1f} agent hours against {avail[w] * buffer / 60:.1f} available"})
        for pin in demand:
            want = demand[pin] * shares.get(pin, DEFAULT_PREF).get(w, 0)
            have = cap.get((w, pin), 0)
            if want > 2 and have < want * 0.8:
                warnings.append({"code": "PIN_SHORT", "window": w, "pin": pin, "load": round(want / max(1, have), 2),
                                 "message": f"{pin} {w}: capacity {have} units for about {want:.0f} wanted"})
    total_cap = sum(cap.values())
    total_dem = sum(demand.values())
    if total_cap < total_dem:
        warnings.append({"code": "CAPACITY_SHORT", "message": f"Total capacity {total_cap} units below expected {total_dem:.0f}"})
    avail_total = sum(avail.values()) * buffer
    return {"agentMinutesAvailable": round(avail_total, 1), "agentMinutesNeeded": round(needed_total, 1),
            "utilisation": round(needed_total / max(1.0, avail_total), 3), "warnings": warnings}
