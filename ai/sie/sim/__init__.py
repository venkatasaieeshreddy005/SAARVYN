"""AI-20 city digital twin: SimPy discrete event simulation of a branch day, Monte Carlo over runs (08 §7)."""
from __future__ import annotations

import math
from typing import Any

import numpy as np
import simpy

from sie.geo import haversine_km
from sie.timeutil import WINDOW_IDS, hm_to_min, window_bounds_min

WINDOW_SHARE = {"W1": 0.18, "W2": 0.18, "W3": 0.28, "W4": 0.36}


def _one_run(params: dict[str, Any], rng: np.random.Generator, record: bool) -> dict[str, Any]:
    env = simpy.Environment(initial_time=8 * 60)
    depot = tuple(params["depot"])
    pins = params["pins"]  # [{pin, lat, lng, share}]
    demand = params["demand"] * (1 + params.get("demandChangePct", 0) / 100)
    n = int(rng.poisson(max(1.0, demand)))
    traffic = 1 + params.get("trafficSlowdownPct", 0) / 100
    fail_p = params.get("failProb", 0.065)
    service_mean = params.get("serviceMean", 6.5)
    shares = np.array([p.get("share", 1.0) for p in pins], dtype=float)
    shares = shares / shares.sum()
    stops: list[dict[str, Any]] = []
    for _ in range(n):
        p = pins[int(rng.choice(len(pins), p=shares))]
        w = WINDOW_IDS[int(rng.choice(4, p=[WINDOW_SHARE[x] for x in WINDOW_IDS]))]
        ang, r = rng.uniform(0, 2 * math.pi), abs(rng.normal(0, 0.8))
        stops.append({"lat": p["lat"] + r * math.sin(ang) / 111, "lng": p["lng"] + r * math.cos(ang) / 111, "window": w})
    agents = []
    for a in params["agents"]:
        if rng.random() < a.get("noShowProb", 0.04):
            continue
        agents.append(a)
    absent = params.get("agentsAbsent", 0)
    agents = agents[: max(0, len(agents) - absent)] if absent else agents
    for i in range(params.get("extraAgents", 0)):
        agents.append({"id": f"EXTRA-{i + 1}", "shift": ["08:30", "18:00"] if i % 2 == 0 else ["11:30", "21:00"], "vehicle": "BIKE"})
    result = {"delivered": 0, "late": 0, "failed": 0, "overtime": 0.0, "stops": n, "km": 0.0, "notServed": 0}
    timeline: list[dict[str, Any]] = []
    positions: dict[str, tuple[float, float]] = {}
    if not agents:
        result["notServed"] = n
        return {**result, "timeline": timeline, "agents": 0}
    # Split stops by window then sweep across agents available in the window.
    queues: dict[str, list[dict[str, Any]]] = {a.get("id", str(i)): [] for i, a in enumerate(agents)}
    for w in WINDOW_IDS:
        ws, we = window_bounds_min(w)
        avail = [a for a in agents if min(hm_to_min(a["shift"][1]), we) - max(hm_to_min(a["shift"][0]), ws) >= 45]
        if not avail:
            result["notServed"] += sum(1 for s in stops if s["window"] == w)
            continue
        ws_stops = sorted([s for s in stops if s["window"] == w], key=lambda s: math.atan2(s["lat"] - depot[0], s["lng"] - depot[1]))
        k = len(avail)
        for i, s in enumerate(ws_stops):
            queues[avail[min(k - 1, i * k // max(1, len(ws_stops)))]["id"]].append(s)

    def agent_proc(a: dict[str, Any]) -> Any:
        start = hm_to_min(a["shift"][0])
        end = hm_to_min(a["shift"][1])
        yield env.timeout(max(0, start - env.now))
        pos = depot
        speed = 18.0 if a.get("vehicle") == "VAN" else 22.0
        for s in sorted(queues[a["id"]], key=lambda s: WINDOW_IDS.index(s["window"])):
            ws, we = window_bounds_min(s["window"])
            km = haversine_km(pos, (s["lat"], s["lng"])) * 1.35
            travel = km / speed * 60 * traffic * float(rng.lognormal(0, 0.15))
            yield env.timeout(travel)
            if env.now < ws:
                yield env.timeout(ws - env.now)
            service = service_mean * float(rng.lognormal(0, 0.3))
            yield env.timeout(service)
            result["km"] += km
            pos = (s["lat"], s["lng"])
            positions[a["id"]] = pos
            if rng.random() < fail_p:
                result["failed"] += 1
            else:
                result["delivered"] += 1
                if env.now > we:
                    result["late"] += 1
        result["overtime"] += max(0.0, env.now - end)

    def snapshot() -> Any:
        while env.now < 22 * 60:
            if record:
                timeline.append({"t": int(env.now), "delivered": result["delivered"], "failed": result["failed"], "late": result["late"],
                                 "agents": [{"id": k, "lat": round(v[0], 5), "lng": round(v[1], 5)} for k, v in positions.items()]})
            yield env.timeout(15)

    for a in agents:
        env.process(agent_proc(a))
    env.process(snapshot())
    env.run(until=24 * 60)
    return {**result, "timeline": timeline, "agents": len(agents)}


def simulate(params: dict[str, Any], runs: int = 50, seed: int = 2026) -> dict[str, Any]:
    rng = np.random.default_rng(seed)
    outs = [_one_run(params, rng, record=(i == 0)) for i in range(runs)]

    def stat(key: str, fn: Any = None) -> dict[str, float]:
        vals = np.array([fn(o) if fn else o[key] for o in outs], dtype=float)
        return {"mean": round(float(vals.mean()), 3), "p90": round(float(np.percentile(vals, 90)), 3)}

    on_time = stat("onTime", lambda o: (o["delivered"] - o["late"]) / max(1, o["delivered"]))
    cost_per_agent = params.get("agentDailyCostPaise", 71154 + 1200 * 20)
    cost = stat("cost", lambda o: o["agents"] * cost_per_agent + o["overtime"] / 60 * 15000 + o["km"] * 300)
    full = stat("slotsFull", lambda o: max(0.0, (o["stops"] - o["delivered"] - o["failed"]) / max(1, o["stops"])))
    needed = math.ceil(np.mean([o["stops"] for o in outs]) * (params.get("serviceMean", 6.5) + 9) / (570 * 0.82))
    return {
        "runs": runs,
        "capacityStops": int(np.mean([o["delivered"] + o["failed"] for o in outs])),
        "expectedOnTimeRate": on_time,
        "lateStops": stat("late"),
        "failedAttempts": stat("failed"),
        "overtimeMinutes": stat("overtime"),
        "costPaise": cost,
        "unservedShare": full,
        "recommendedAgents": needed,
        "agentsUsed": round(float(np.mean([o["agents"] for o in outs])), 1),
        "timeline": outs[0]["timeline"],
    }
